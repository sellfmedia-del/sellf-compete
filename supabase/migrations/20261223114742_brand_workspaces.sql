begin;

create table public.compete_brands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_primary boolean not null,
  details jsonb not null check (jsonb_typeof(details) = 'object' and nullif(details->>'name', '') is not null),
  tier text check (tier in ('essential', 'pro')),
  billing_status text not null default 'pending' check (billing_status in ('pending', 'active', 'trialing', 'past_due', 'paused', 'canceled')),
  first_payment_at timestamptz,
  subscription_event_at timestamptz,
  paddle_subscription_id text unique,
  paddle_customer_id text,
  checkout_transaction_id text unique,
  checkout_claim_id uuid,
  checkout_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  check (is_primary or tier is not null)
);

create index compete_brands_owner_idx on public.compete_brands(user_id, created_at);
create unique index compete_brands_one_primary on public.compete_brands(user_id) where is_primary;
create unique index compete_brands_one_draft on public.compete_brands(user_id) where not is_primary and billing_status = 'pending';

alter table public.compete_brands enable row level security;
revoke all on public.compete_brands from public, anon, authenticated;
grant select, insert, update on public.compete_brands to service_role;

create function public.create_compete_brand(p_user_id uuid, p_primary boolean, p_details jsonb, p_tier text, p_primary_subscription_id text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  profile public.profiles%rowtype;
  brand_id uuid;
begin
  select * into strict profile from public.profiles where id = p_user_id for update;
  if p_primary then
    if profile.paddle_subscription_id is distinct from p_primary_subscription_id or not (
      coalesce(profile.paddle_subscription_id like 'sub_%' and profile.paddle_status in ('active','trialing') and p_tier is not null, false)
      or coalesce(profile.paddle_subscription_id is null and profile.is_trial and profile.trial_ends_at > now(), false)
    ) then raise exception 'The first brand requires an eligible subscription or trial' using errcode = 'P0001'; end if;
  elsif not exists (select 1 from public.compete_brands where user_id = p_user_id and is_primary) then
    raise exception 'Set up the first brand before adding another' using errcode = 'P0001';
  end if;
  insert into public.compete_brands(user_id, is_primary, details, tier, paddle_subscription_id)
  values (p_user_id, p_primary, p_details, p_tier, p_primary_subscription_id) returning id into brand_id;
  return brand_id;
end; $$;

create function public.apply_compete_brand_payment(
  p_brand_id uuid, p_transaction_id text, p_subscription_id text, p_customer_id text,
  p_tier text, p_credits integer, p_price_paid numeric, p_occurred_at timestamptz, p_trial boolean
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  brand public.compete_brands%rowtype;
  owner_id uuid;
  inserted integer;
begin
  if not coalesce(p_transaction_id ~ '^txn_[a-zA-Z0-9]+$', false) or not coalesce(p_subscription_id ~ '^sub_[a-zA-Z0-9]+$', false)
    or not coalesce(p_customer_id ~ '^ctm_[a-zA-Z0-9]+$', false) or p_occurred_at is null
    or p_price_paid is null or p_price_paid < 0 or p_credits is null or p_credits not between 1 and 100
    or p_trial is null or p_tier is null or p_tier not in ('essential', 'pro') then
    raise exception 'Invalid brand payment';
  end if;
  select user_id into strict owner_id from public.compete_brands where id = p_brand_id and not is_primary;
  perform 1 from public.profiles where id = owner_id for update;
  select * into strict brand from public.compete_brands where id = p_brand_id for update;
  if brand.tier is distinct from p_tier or not coalesce(
      (brand.paddle_subscription_id is null and brand.checkout_transaction_id = p_transaction_id)
      or (brand.paddle_subscription_id = p_subscription_id and brand.paddle_customer_id = p_customer_id), false
    ) then raise exception 'Brand subscription could not be verified'; end if;

  if not p_trial then
    insert into public.credit_transactions(user_id, amount, type, price_paid, external_reference)
    values (owner_id, p_credits, 'subscription', p_price_paid, p_transaction_id)
    on conflict(external_reference) where external_reference is not null do nothing returning 1 into inserted;
    if inserted is null then return; end if;
    update public.profiles set credits = coalesce(credits, 0) + p_credits, updated_at = now() where id = owner_id;
  end if;

  update public.compete_brands set
    paddle_subscription_id = p_subscription_id,
    paddle_customer_id = p_customer_id,
    first_payment_at = case when p_trial then first_payment_at else coalesce(first_payment_at, p_occurred_at) end,
    billing_status = case when subscription_event_at is not null and p_occurred_at < subscription_event_at then billing_status
                          when p_trial and first_payment_at is null then 'trialing'
                          when p_trial then billing_status else 'active' end,
    subscription_event_at = greatest(subscription_event_at, p_occurred_at)
  where id = p_brand_id;
end; $$;

create function public.apply_compete_brand_status(p_subscription_id text, p_status text, p_occurred_at timestamptz)
returns void language sql security invoker set search_path = '' as $$
  update public.compete_brands set billing_status = p_status, subscription_event_at = p_occurred_at
  where not is_primary and paddle_subscription_id = p_subscription_id and p_occurred_at is not null
    and (subscription_event_at is null or p_occurred_at >= subscription_event_at);
$$;

revoke all on function public.create_compete_brand(uuid,boolean,jsonb,text,text),
  public.apply_compete_brand_payment(uuid,text,text,text,text,integer,numeric,timestamptz,boolean),
  public.apply_compete_brand_status(text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.create_compete_brand(uuid,boolean,jsonb,text,text),
  public.apply_compete_brand_payment(uuid,text,text,text,text,integer,numeric,timestamptz,boolean),
  public.apply_compete_brand_status(text,text,timestamptz) to service_role;

commit;
