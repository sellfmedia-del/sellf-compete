begin;

create or replace function public.compete_on_demand_request(
  p_user_id uuid, p_brand_id uuid, p_url text, p_sku text, p_request_id uuid, p_market text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  balance integer;
  target record;
  existing public.compete_on_demand_product_reports%rowtype;
  previous jsonb;
  today date := (now() at time zone 'Europe/Istanbul')::date;
  previous_day date;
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
    return jsonb_build_object('state', case when existing.report->>'phase' = 'observation'
      then 'observation' else existing.status end);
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
  -- Use the latest comparable local day even when today's report is the newest record.
  select observations.body, observations.day into previous, previous_day from (
    select ready.body, ready.saved, ((ready.body->>'observedAt')::timestamptz at time zone 'Europe/Istanbul')::date as day
    from (
      select report as body, claimed_at as saved from public.compete_weekly_reports
        where brand_id = p_brand_id and product_url = p_url and status = 'ready'
      union all
      select report, saved_at from public.compete_on_demand_product_reports
        where brand_id = p_brand_id and product_url = p_url and sku = p_sku and status = 'ready'
    ) ready
    where coalesce(ready.body->>'sku','') in ('',p_sku)
      and ready.body->>'market' = p_market
      and ready.body->>'phase' in ('observation','report')
      and jsonb_typeof(ready.body->'competition') = 'object'
  ) observations
    where observations.day between today - 31 and today
    order by (observations.day = today), observations.body->>'observedAt' desc, observations.saved desc
    limit 1;

  if previous_day = today then return jsonb_build_object('state', 'observed_today'); end if;
  if previous is not null and coalesce(balance,0) < 1 then return jsonb_build_object('state', 'no_credit'); end if;
  if previous is null and (
    select count(*) from public.compete_on_demand_product_reports
    where user_id = p_user_id and brand_id = p_brand_id and product_url = p_url and sku = p_sku
      and requested_at >= (today::timestamp at time zone 'Europe/Istanbul')
  ) >= 2 then return jsonb_build_object('state', 'observation_limit'); end if;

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

create or replace function public.compete_on_demand_finish(p_user_id uuid, p_request_id uuid, p_report jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  balance integer;
  job public.compete_on_demand_product_reports%rowtype;
begin
  select credits into balance from public.profiles where id = p_user_id for update;
  if not found then return 'forbidden'; end if;
  select * into job from public.compete_on_demand_product_reports where user_id = p_user_id and request_id = p_request_id;
  if not found then return 'forbidden'; end if;
  if job.status <> 'running' then
    return case when job.report->>'phase' = 'observation' then 'observation' else job.status end;
  end if;

  if job.requested_at <= now() - interval '2 minutes' or p_report is null or
    jsonb_typeof(p_report) is distinct from 'object' or jsonb_typeof(p_report->'product') is distinct from 'object' or
    p_report->>'market' is null or p_report->>'observedAt' is null or p_report->>'sku' is distinct from job.sku or
    not coalesce(p_report->>'phase' in ('observation', 'report'), false) or
    ((p_report->>'observedAt')::timestamptz at time zone 'Europe/Istanbul')::date <>
      (job.requested_at at time zone 'Europe/Istanbul')::date or
    not coalesce(jsonb_typeof(p_report#>'{product,price}') = 'number' and
      jsonb_typeof(p_report#>'{product,availability}') = 'string' and
      jsonb_typeof(p_report#>'{product,rating}') = 'number' and
      jsonb_typeof(p_report#>'{product,reviewCount}') = 'number' and
      jsonb_typeof(p_report#>'{product,promotions}') = 'array', false) or
    (case when jsonb_typeof(p_report->'competitors') = 'array'
      then jsonb_array_length(p_report->'competitors') < 5 else true end) or
    (p_report->>'phase' = 'report' and (
      p_report#>'{competition,comparison,ready}' is distinct from 'true'::jsonb or
      p_report->>'previousAt' is null or
      ((p_report->>'previousAt')::timestamptz at time zone 'Europe/Istanbul')::date not between
        (job.requested_at at time zone 'Europe/Istanbul')::date - 31 and
        (job.requested_at at time zone 'Europe/Istanbul')::date - 1
    )) or
    (p_report->>'phase' = 'observation' and (
      p_report#>'{competition,comparison,ready}' is distinct from 'false'::jsonb or p_report->>'previousAt' is not null
    )) or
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

  if p_report->>'phase' = 'observation' then
    update public.compete_on_demand_product_reports set status = 'ready', report = p_report, saved_at = now()
      where user_id = p_user_id and request_id = p_request_id;
    return 'observation';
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

revoke all on function public.compete_on_demand_request(uuid,uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.compete_on_demand_request(uuid,uuid,text,text,uuid,text) to service_role;

commit;
