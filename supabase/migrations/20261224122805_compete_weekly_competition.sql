begin;

create table public.compete_weekly_settings (
  brand_id uuid primary key references public.compete_brands(id) on delete cascade,
  tracked text[] not null default '{}' check (cardinality(tracked) <= 20),
  sections text[] not null default array['competitors', 'changes', 'reviews', 'actions']
    check (cardinality(sections) between 1 and 4 and sections <@ array['competitors', 'changes', 'reviews', 'actions'])
);

create table public.compete_weekly_reports (
  brand_id uuid not null references public.compete_brands(id) on delete cascade,
  product_url text not null check (length(product_url) between 1 and 500),
  week_start date not null,
  status text not null check (status in ('running', 'ready', 'failed')),
  attempts smallint not null check (attempts between 1 and 2),
  sections text[] not null,
  claim_id uuid,
  claimed_at timestamptz not null,
  report jsonb,
  primary key (brand_id, product_url, week_start)
);

-- Independent of brand retention. A deleted brand cannot free reservations for money already spent.
create table public.compete_weekly_budget (
  week_start date primary key,
  reserved_cents integer not null default 0 check (reserved_cents between 0 and 180)
);
create index compete_weekly_reports_running_idx on public.compete_weekly_reports(claimed_at) where status = 'running';

alter table public.compete_weekly_settings enable row level security;
alter table public.compete_weekly_reports enable row level security;
alter table public.compete_weekly_budget enable row level security;

revoke all on public.compete_weekly_settings, public.compete_weekly_reports, public.compete_weekly_budget from public, anon, authenticated;
grant select, insert, update on public.compete_weekly_settings, public.compete_weekly_reports, public.compete_weekly_budget to service_role;

create function public.compete_weekly_start(p_now timestamptz)
returns date language sql stable security invoker set search_path = '' as $$
  select date_trunc('week', p_now at time zone 'Europe/Istanbul')::date;
$$;

create function public.compete_weekly_pro(p_brand_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.compete_brands b
    join public.profiles p on p.id = b.user_id
    where b.id = p_brand_id and b.tier = 'pro' and b.paddle_subscription_id is not null
      and (
        (b.is_primary and p.paddle_subscription_id = b.paddle_subscription_id and p.paddle_status = 'active')
        or (not b.is_primary and b.billing_status = 'active' and b.first_payment_at is not null)
      )
  );
$$;

create function public.compete_weekly_state(p_user_id uuid, p_brand_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  config public.compete_weekly_settings%rowtype;
  catalog jsonb;
begin
  select details->'products' into catalog from public.compete_brands where id = p_brand_id and user_id = p_user_id;
  if not found or not public.compete_weekly_pro(p_brand_id) then
    raise exception 'This feature requires an active Pro brand' using errcode = '42501';
  end if;
  if jsonb_typeof(catalog) is distinct from 'array' then catalog := '[]'::jsonb; end if;
  select * into config from public.compete_weekly_settings where brand_id = p_brand_id;
  return jsonb_build_object(
    'tracked', coalesce((
      select jsonb_agg(target) from unnest(config.tracked) target
      where exists (
        select 1 from jsonb_array_elements(catalog) product where product->>'url' = target
      )
    ), '[]'::jsonb),
    'sections', coalesce(config.sections, array['competitors', 'changes', 'reviews', 'actions']),
    'budgetFull', coalesce((
      select reserved_cents >= 180 from public.compete_weekly_budget where week_start = public.compete_weekly_start(now())
    ), false),
    'reports', coalesce((
      select jsonb_agg(row_items order by row_items.week_start desc) from (
        select entries.* from unnest(config.tracked) url
        cross join lateral (
          (select r.product_url, r.week_start, r.status, r.sections, r.report from public.compete_weekly_reports r
           where r.brand_id = p_brand_id and r.product_url = url and r.status = 'ready' order by r.week_start desc limit 3)
          union all
          (select r.product_url, r.week_start, r.status, r.sections, r.report from public.compete_weekly_reports r
           where r.brand_id = p_brand_id and r.product_url = url and r.status <> 'ready' order by r.week_start desc limit 1)
        ) entries
      ) row_items
    ), '[]'::jsonb)
  );
end;
$$;

create function public.compete_weekly_configure(
  p_user_id uuid, p_brand_id uuid, p_sections text[], p_url text, p_enabled boolean
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  catalog jsonb;
  selected_urls text[];
begin
  select coalesce(details->'products', '[]'::jsonb) into catalog
  from public.compete_brands where id = p_brand_id and user_id = p_user_id for share;
  if not found or not public.compete_weekly_pro(p_brand_id) then
    raise exception 'This feature requires an active Pro brand' using errcode = '42501';
  end if;
  if jsonb_typeof(catalog) is distinct from 'array' then catalog := '[]'::jsonb; end if;
  insert into public.compete_weekly_settings(brand_id) values (p_brand_id) on conflict do nothing;
  perform 1 from public.compete_weekly_settings where brand_id = p_brand_id for update;

  if p_sections is not null and p_url is null and p_enabled is null then
    if cardinality(p_sections) not between 1 and 4
      or not (p_sections <@ array['competitors', 'changes', 'reviews', 'actions'])
      or cardinality(p_sections) <> (select count(distinct section) from unnest(p_sections) section) then
      raise exception 'Select at least one report section' using errcode = '22023';
    end if;
    update public.compete_weekly_settings set sections = p_sections where brand_id = p_brand_id;
  elsif p_sections is null and p_url is not null and p_enabled is not null then
    if p_enabled and not exists (
      select 1 from jsonb_array_elements(catalog) product where product->>'url' = p_url and p_url <> ''
    ) then
      raise exception 'Choose a product from this brand catalog' using errcode = '22023';
    end if;
    select coalesce(array_agg(url), '{}'::text[]) into selected_urls
    from public.compete_weekly_settings s cross join lateral unnest(s.tracked) url
    where s.brand_id = p_brand_id and exists (
      select 1 from jsonb_array_elements(catalog) product where product->>'url' = url
    );
    if not p_enabled then
      selected_urls := array_remove(selected_urls, p_url);
    elsif not (p_url = any(selected_urls)) then
      if cardinality(selected_urls) >= 20 then
        raise exception 'Track up to 20 products per Pro brand' using errcode = '23514';
      end if;
      selected_urls := array_append(selected_urls, p_url);
    end if;
    update public.compete_weekly_settings set tracked = selected_urls where brand_id = p_brand_id;
  else
    raise exception 'Choose one weekly settings action' using errcode = '22023';
  end if;

  return public.compete_weekly_state(p_user_id, p_brand_id);
end;
$$;

create function public.compete_weekly_claim(p_now timestamptz, p_limit integer)
returns table (
  brand_id uuid, product_url text, week_start date, claim_id uuid, sections text[],
  brand_name text, market text, categories jsonb, product jsonb, previous_report jsonb
) language plpgsql security invoker set search_path = '' as $$
declare
  current_week date := public.compete_weekly_start(p_now);
  cents_used integer;
  available integer;
  claimed integer;
begin
  if current_week is null or p_limit is null or p_limit < 1 then return; end if;
  update public.compete_weekly_reports set status = 'failed', claim_id = null
  where status = 'running' and claimed_at <= p_now - interval '6 hours';
  insert into public.compete_weekly_budget(week_start) values (current_week) on conflict do nothing;
  select budget.reserved_cents into cents_used from public.compete_weekly_budget budget
  where budget.week_start = current_week for update;

  -- $1.80 in job reservations + $0.20 scheduling/infrastructure headroom.
  -- Reserve $0.03 for every attempt, including failed and reclaimed attempts.
  available := least(p_limit, 20, (180 - cents_used) / 3);
  if available < 1 then return; end if;

  return query
  with candidates as materialized (
    select b.id as candidate_brand, url as candidate_url, s.sections as candidate_sections,
      b.details, item.product, previous.report as previous_report
    from public.compete_weekly_settings s
    join public.compete_brands b on b.id = s.brand_id
    cross join lateral unnest(s.tracked) url
    join lateral (
      select listing as product
      from jsonb_array_elements(case when jsonb_typeof(b.details->'products') = 'array' then b.details->'products' else '[]'::jsonb end) listing
      where listing->>'url' = url limit 1
    ) item on true
    left join public.compete_weekly_reports existing on existing.brand_id = b.id and existing.product_url = url
      and existing.week_start = current_week
    left join lateral (
      select prior.report, prior.week_start
      from public.compete_weekly_reports prior where prior.brand_id = b.id and prior.product_url = url
        and prior.week_start < current_week and prior.status = 'ready'
      order by prior.week_start desc limit 1
    ) previous on true
    left join lateral (
      select prior.week_start
      from public.compete_weekly_reports prior where prior.brand_id = b.id and prior.product_url = url
        and prior.week_start < current_week
      order by prior.week_start desc limit 1
    ) last_attempt on true
    where public.compete_weekly_pro(b.id) and (existing.brand_id is null or
      (existing.status <> 'ready' and existing.attempts < 2 and existing.claimed_at <= p_now - interval '6 hours'))
    order by coalesce(existing.attempts, 0), last_attempt.week_start nulls first, b.id, url
    limit available
  ), written as (
    insert into public.compete_weekly_reports as job
      (brand_id, product_url, week_start, status, attempts, sections, claim_id, claimed_at)
    select c.candidate_brand, c.candidate_url, current_week, 'running', 1, c.candidate_sections, gen_random_uuid(), p_now
    from candidates c
    on conflict on constraint compete_weekly_reports_pkey do update set
      attempts = job.attempts + 1, status = 'running', claim_id = excluded.claim_id,
      claimed_at = excluded.claimed_at, sections = excluded.sections
    where job.status <> 'ready' and job.attempts < 2 and job.claimed_at <= p_now - interval '6 hours'
    returning job.brand_id, job.product_url, job.week_start, job.claim_id, job.sections
  )
  select j.brand_id, j.product_url, j.week_start, j.claim_id, j.sections,
    c.details->>'name', c.details->>'market', c.details->'categories', c.product, c.previous_report
  from written j join candidates c on c.candidate_brand = j.brand_id and c.candidate_url = j.product_url;

  get diagnostics claimed = row_count;
  update public.compete_weekly_budget budget set reserved_cents = cents_used + claimed * 3
  where budget.week_start = current_week;
end;
$$;

create function public.compete_weekly_run_allowed(p_brand_id uuid, p_url text, p_week date, p_claim uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.compete_weekly_pro(p_brand_id) and exists (
    select 1 from public.compete_weekly_settings s join public.compete_brands b on b.id = s.brand_id
    join public.compete_weekly_reports r on r.brand_id = b.id and r.product_url = p_url
    where s.brand_id = p_brand_id and p_url = any(s.tracked) and r.week_start = p_week
      and r.claim_id = p_claim and r.status = 'running' and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(b.details->'products') = 'array' then b.details->'products' else '[]'::jsonb end) item
        where item->>'url' = p_url
      )
  );
$$;

create function public.compete_weekly_finish(
  p_brand_id uuid, p_url text, p_week date, p_claim uuid, p_report jsonb
)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  final_status text;
begin
  update public.compete_weekly_reports r
  set report = outcome.body, status = case when outcome.body is null then 'failed' else 'ready' end, claim_id = null
  from (
    select case when public.compete_weekly_run_allowed(p_brand_id, p_url, p_week, p_claim) then p_report end as body
  ) outcome
  where r.brand_id = p_brand_id and r.product_url = p_url and r.week_start = p_week
    and r.claim_id = p_claim and r.status = 'running'
  returning r.status into final_status;
  return final_status;
end;
$$;

revoke all on function public.compete_weekly_start(timestamptz), public.compete_weekly_pro(uuid),
  public.compete_weekly_state(uuid,uuid), public.compete_weekly_configure(uuid,uuid,text[],text,boolean),
  public.compete_weekly_claim(timestamptz,integer), public.compete_weekly_run_allowed(uuid,text,date,uuid),
  public.compete_weekly_finish(uuid,text,date,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.compete_weekly_start(timestamptz), public.compete_weekly_pro(uuid),
  public.compete_weekly_state(uuid,uuid), public.compete_weekly_configure(uuid,uuid,text[],text,boolean),
  public.compete_weekly_claim(timestamptz,integer), public.compete_weekly_run_allowed(uuid,text,date,uuid),
  public.compete_weekly_finish(uuid,text,date,uuid,jsonb)
  to service_role;

commit;
