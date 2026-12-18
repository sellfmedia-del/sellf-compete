-- SellfCompete only: yfighbxyrofdymnlizjf.
-- Prepared for review; do not run against SellfTask or another project.
-- Compatible with existing authenticated callers during a rolling release.
begin;
create or replace function public.decrement_credits(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or auth.uid() is distinct from target_user_id then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  update public.profiles set credits = credits - 1
  where id = target_user_id and credits > 0;
  if not found then
    raise exception 'Insufficient credits' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.decrement_credits(uuid) from public, anon;
grant execute on function public.decrement_credits(uuid) to authenticated;
-- Existing balances stay intact. New accounts earn credits after trial activation or payment.
alter table public.profiles alter column credits set default 0;
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, credits)
  values (new.id, new.email, 0);
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
-- Profile entitlements are written through the authenticated server flows.
revoke insert, update, delete on public.profiles from public, anon, authenticated;
revoke insert, update, delete on public.credit_transactions from public, anon, authenticated;

-- Apply credits and the audit record in the same transaction, once per payment.
alter table public.credit_transactions add column if not exists external_reference text;
create unique index if not exists credit_transactions_external_reference_idx
on public.credit_transactions(external_reference) where external_reference is not null;
alter table public.profiles add column if not exists paddle_event_at timestamptz;
alter table public.profiles add column if not exists paddle_customer_id text;
alter table public.profiles add column if not exists trial_activated_at timestamptz;

create or replace function public.activate_compete_trial(
  p_user_id uuid, p_full_name text, p_company_name text
) returns table(credits integer, trial_ends_at timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare profile public.profiles%rowtype;
declare company text := lower(btrim(p_company_name));
begin
  if p_full_name is null or p_company_name is null
    or char_length(btrim(p_full_name)) not between 1 and 200
    or char_length(company) not between 1 and 200 then
    raise exception 'Invalid trial request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(company, 0));
  select * into profile from public.profiles as p where p.id = p_user_id for update;
  if not found then raise exception 'Profile not found' using errcode = 'P0002'; end if;
  if profile.is_trial and profile.trial_ends_at is not null then
    return query select profile.credits, profile.trial_ends_at;
    return;
  end if;
  if profile.trial_activated_at is not null or profile.paddle_subscription_id is not null
    or coalesce(profile.paddle_status, 'inactive') <> 'inactive' then
    raise exception 'Trial unavailable' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.profiles as p where p.id <> p_user_id
    and (p.trial_activated_at is not null or p.trial_ends_at is not null)
    and lower(btrim(p.company_name)) = company) then
    raise exception 'Company already used a trial' using errcode = '23505';
  end if;
  return query update public.profiles as p set
    full_name = btrim(p_full_name), company_name = btrim(p_company_name),
    is_trial = true, trial_activated_at = now(), trial_ends_at = now() + interval '7 days',
    credits = greatest(coalesce(p.credits, 0), 3), updated_at = now()
  where p.id = p_user_id returning p.credits, p.trial_ends_at;
end; $$;
revoke all on function public.activate_compete_trial(uuid,text,text) from public, anon, authenticated;
grant execute on function public.activate_compete_trial(uuid,text,text) to service_role;

create or replace function public.apply_compete_payment(
  p_user_id uuid, p_transaction_id text, p_credits integer, p_plan text,
  p_price_paid numeric, p_subscription_id text, p_customer_id text, p_occurred_at timestamptz
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare inserted integer;
begin
  if p_transaction_id is null or p_transaction_id not like 'txn_%'
    or p_plan not in ('credit','subscription') or p_credits < 1 or p_credits > 500
    or p_price_paid < 0 or p_occurred_at is null then
    raise exception 'Invalid payment';
  end if;
  -- Serialize payment and consumption updates on this account row.
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then raise exception 'Profile not found'; end if;
  insert into public.credit_transactions(user_id,amount,type,price_paid,external_reference)
  values(p_user_id,p_credits,p_plan,p_price_paid,p_transaction_id)
  on conflict(external_reference) where external_reference is not null do nothing
  returning 1 into inserted;
  if inserted is null then return false; end if;
  update public.profiles set
    credits = coalesce(credits,0) + p_credits,
    paddle_status = case when p_plan='subscription' and (paddle_event_at is null or p_occurred_at >= paddle_event_at) then 'active' else paddle_status end,
    paddle_subscription_id = case when p_plan='subscription' and (paddle_event_at is null or p_occurred_at >= paddle_event_at) then p_subscription_id else paddle_subscription_id end,
    paddle_customer_id = coalesce(paddle_customer_id,p_customer_id),
    trial_activated_at = case when p_plan='subscription' then coalesce(trial_activated_at, trial_ends_at - interval '7 days') else trial_activated_at end,
    is_trial = case when p_plan='subscription' then false else is_trial end,
    trial_ends_at = case when p_plan='subscription' then null else trial_ends_at end,
    paddle_event_at = case when p_plan='subscription' then greatest(paddle_event_at,p_occurred_at) else paddle_event_at end,
    updated_at = now()
  where id=p_user_id;
  return true;
end; $$;
revoke all on function public.apply_compete_payment(uuid,text,integer,text,numeric,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.apply_compete_payment(uuid,text,integer,text,numeric,text,text,timestamptz) to service_role;

create or replace function public.apply_compete_subscription_status(p_subscription_id text,p_status text,p_occurred_at timestamptz)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_status not in ('active','canceled','paused','past_due','trialing') or p_occurred_at is null then raise exception 'Invalid subscription status'; end if;
  update public.profiles set paddle_status=p_status,paddle_event_at=p_occurred_at,updated_at=now()
  where paddle_subscription_id=p_subscription_id and (paddle_event_at is null or p_occurred_at >= paddle_event_at);
end; $$;
revoke all on function public.apply_compete_subscription_status(text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.apply_compete_subscription_status(text,text,timestamptz) to service_role;
commit;
