begin;

create table public.compete_on_demand_product_reports (
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  brand_id uuid not null references public.compete_brands(id) on delete cascade,
  product_url text not null check (length(product_url) between 1 and 500),
  sku text not null check (length(sku) <= 100),
  sections text[] not null,
  requested_at timestamptz not null default now(),
  saved_at timestamptz,
  status text not null default 'running' check (status in ('running','failed','ready')),
  report jsonb,
  primary key (user_id, request_id),
  check ((status = 'ready' and saved_at is not null and report is not null)
      or (status <> 'ready' and saved_at is null and report is null))
);
create unique index compete_on_demand_one_pending_idx on public.compete_on_demand_product_reports(user_id) where status = 'running';
create index compete_on_demand_product_history_idx
  on public.compete_on_demand_product_reports(brand_id, product_url, saved_at desc) where status = 'ready';

alter table public.compete_on_demand_product_reports enable row level security;
revoke all on public.compete_on_demand_product_reports from public, anon, authenticated;
grant select, insert, update on public.compete_on_demand_product_reports to service_role;

create function public.compete_on_demand_request(
  p_user_id uuid, p_brand_id uuid, p_url text, p_sku text, p_request_id uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  balance integer;
  target record;
  existing public.compete_on_demand_product_reports%rowtype;
  previous jsonb;
begin
  select credits into balance from public.profiles where id = p_user_id for update;
  if not found then return jsonb_build_object('state', 'forbidden'); end if;
  update public.compete_on_demand_product_reports set status = 'failed'
    where user_id = p_user_id and status = 'running' and requested_at <= now() - interval '2 minutes';

  select * into existing from public.compete_on_demand_product_reports where user_id = p_user_id and request_id = p_request_id;
  if found then
    if existing.brand_id is distinct from p_brand_id or existing.product_url is distinct from p_url or existing.sku is distinct from p_sku then
      return jsonb_build_object('state', 'forbidden');
    end if;
    return jsonb_build_object('state', existing.status);
  end if;

  select b.details, s.sections, item.product into target
  from public.compete_brands b join public.compete_weekly_settings s on s.brand_id = b.id
  cross join lateral (
    select product from jsonb_array_elements(
      case when jsonb_typeof(b.details->'products') = 'array' then b.details->'products' else '[]'::jsonb end
    ) product where product->>'url' = p_url and coalesce(product->>'sku','') in ('',p_sku)
    order by (product->>'sku' = p_sku) desc nulls last limit 1
  ) item
  where b.id = p_brand_id and b.user_id = p_user_id and p_url = any(s.tracked) and public.compete_weekly_pro(b.id);
  if not found then return jsonb_build_object('state', 'forbidden'); end if;

  if exists (select 1 from public.compete_on_demand_product_reports where user_id = p_user_id and status = 'running') then
    return jsonb_build_object('state', 'busy');
  end if;
  if coalesce(balance,0) < 1 then return jsonb_build_object('state', 'no_credit'); end if;

  select observations.body into previous from (
    select report as body, claimed_at as collected_at from public.compete_weekly_reports
      where brand_id = p_brand_id and product_url = p_url and status = 'ready'
    union all
    select report as body, saved_at as collected_at from public.compete_on_demand_product_reports
      where brand_id = p_brand_id and product_url = p_url and sku = p_sku and status = 'ready'
  ) observations where coalesce(observations.body->>'sku','') in ('',p_sku)
    order by observations.body->>'observedAt' desc nulls last, observations.collected_at desc limit 1;

  insert into public.compete_on_demand_product_reports(user_id, request_id, brand_id, product_url, sku, sections)
    values (p_user_id, p_request_id, p_brand_id, p_url, p_sku, target.sections);
  return jsonb_build_object(
    'state', 'claimed',
    'job', jsonb_build_object(
      'product_url', p_url, 'brand_name', target.details->>'name', 'market', target.details->>'market',
      'categories', target.details->'categories', 'product', jsonb_set(target.product, '{sku}', to_jsonb(p_sku)),
      'previous_report', previous
    )
  );
end;
$$;

create function public.compete_on_demand_finish(p_user_id uuid, p_request_id uuid, p_report jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  balance integer;
  job public.compete_on_demand_product_reports%rowtype;
begin
  select credits into balance from public.profiles where id = p_user_id for update;
  if not found then return 'forbidden'; end if;
  select * into job from public.compete_on_demand_product_reports where user_id = p_user_id and request_id = p_request_id;
  if not found then return 'forbidden'; end if;
  if job.status <> 'running' then return job.status; end if;

  if job.requested_at <= now() - interval '2 minutes' or p_report is null or
    jsonb_typeof(p_report) is distinct from 'object' or jsonb_typeof(p_report->'product') is distinct from 'object' or
    p_report->>'market' is null or p_report->>'observedAt' is null or p_report->>'sku' is distinct from job.sku or
    not coalesce(jsonb_typeof(p_report#>'{product,price}') = 'number' or
      jsonb_typeof(p_report#>'{product,availability}') = 'string' or
      jsonb_typeof(p_report#>'{product,rating}') = 'number' or
      jsonb_typeof(p_report#>'{product,reviewCount}') = 'number', false) or
    not exists (
      select 1 from public.compete_brands b join public.compete_weekly_settings s on s.brand_id = b.id
      where b.id = job.brand_id and b.user_id = p_user_id and job.product_url = any(s.tracked) and public.compete_weekly_pro(b.id)
        and exists (
          select 1 from jsonb_array_elements(
            case when jsonb_typeof(b.details->'products') = 'array' then b.details->'products' else '[]'::jsonb end
          ) item where item->>'url' = job.product_url and coalesce(item->>'sku','') in ('',job.sku)
        )
    ) then
    update public.compete_on_demand_product_reports set status = 'failed' where user_id = p_user_id and request_id = p_request_id;
    return 'failed';
  end if;

  if coalesce(balance,0) < 1 then
    update public.compete_on_demand_product_reports set status = 'failed' where user_id = p_user_id and request_id = p_request_id;
    return 'no_credit';
  end if;
  -- Report, usage receipt and balance change commit together. No credit is held while sources are checked.
  update public.compete_on_demand_product_reports set status = 'ready', report = p_report, saved_at = now()
    where user_id = p_user_id and request_id = p_request_id;
  insert into public.credit_transactions(user_id, amount, type, price_paid, external_reference)
    values (p_user_id, -1, 'usage', 0, 'product-report:' || p_user_id || ':' || p_request_id);
  update public.profiles set credits = credits - 1, updated_at = now() where id = p_user_id;
  return 'ready';
end;
$$;

create function public.compete_product_report_history(p_user_id uuid, p_brand_id uuid, p_urls text[], p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  page jsonb;
begin
  if not public.compete_weekly_pro(p_brand_id) or not exists (
    select 1 from public.compete_brands where id = p_brand_id and user_id = p_user_id
  ) then raise exception 'Pro brand required' using errcode = '42501'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 1000000 or cardinality(p_urls) > 250 then
    raise exception 'Invalid report history query' using errcode = '22023';
  end if;

  with entries as (
    select product_url, week_start, status, sections, report, 'scheduled' as source, null::uuid as id, claimed_at as sort_at
      from public.compete_weekly_reports where brand_id = p_brand_id and product_url = any(p_urls)
    union all
    select product_url, public.compete_weekly_start(saved_at), status, sections, report, 'manual', request_id, saved_at
      from public.compete_on_demand_product_reports where brand_id = p_brand_id and product_url = any(p_urls) and status = 'ready'
  ), items as (
    select product_url, week_start, status, sections, report, source, id,
      row_number() over (order by sort_at desc, product_url, source, id) as row_index
    from entries order by sort_at desc, product_url, source, id limit 13 offset p_offset
  )
  select jsonb_build_object('reports', coalesce(jsonb_agg(to_jsonb(items) - 'row_index' order by row_index)
    filter (where row_index <= p_offset + 12), '[]'::jsonb),
    'next', case when count(*) > 12 then p_offset + 12 end) into page from items;
  return page;
end;
$$;

revoke all on function public.compete_on_demand_request(uuid,uuid,text,text,uuid),
  public.compete_on_demand_finish(uuid,uuid,jsonb), public.compete_product_report_history(uuid,uuid,text[],integer)
  from public, anon, authenticated;
grant execute on function public.compete_on_demand_request(uuid,uuid,text,text,uuid),
  public.compete_on_demand_finish(uuid,uuid,jsonb), public.compete_product_report_history(uuid,uuid,text[],integer)
  to service_role;

commit;
