create table public.compete_weekly_source_reservations (
  claim_id uuid primary key,
  week_start date not null references public.compete_weekly_budget(week_start),
  reserved_cents integer not null check (reserved_cents between 1 and 15)
);

create index compete_weekly_source_reservations_week on public.compete_weekly_source_reservations(week_start);

create table public.compete_hepsiburada_review_observations (
  listing_key text primary key check (listing_key ~ '^hepsiburada\.com/[^/?#]+-p(m)?-HBC[A-Z0-9]+$'),
  review_url text not null check (review_url ~ '^https://(www\.)?hepsiburada\.com/[^/?#]+-p-HBCV[A-Z0-9]+-yorumlari$'),
  observed_at timestamptz not null,
  feedback jsonb not null check (jsonb_typeof(feedback) = 'object' and pg_column_size(feedback) <= 4096)
);

alter table public.compete_weekly_source_reservations enable row level security;
alter table public.compete_hepsiburada_review_observations enable row level security;
revoke all on public.compete_weekly_source_reservations, public.compete_hepsiburada_review_observations
  from public, anon, authenticated;
grant select, insert on public.compete_weekly_source_reservations to service_role;
grant select, insert, update on public.compete_hepsiburada_review_observations to service_role;

create function public.compete_weekly_reserve_sources(p_brand_id uuid, p_url text, p_week date, p_claim uuid, p_cents integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  already_reserved integer;
  source_reserved integer;
begin
  if p_week is distinct from public.compete_weekly_start(now()) or p_cents is null or p_cents not between 1 and 15 then
    return false;
  end if;

  select reserved_cents into already_reserved
  from public.compete_weekly_budget where week_start = p_week for update;
  if not found or already_reserved + p_cents > 180 then return false; end if;

  if not public.compete_weekly_run_allowed(p_brand_id, p_url, p_week, p_claim) then return false; end if;

  select coalesce(sum(reserved_cents), 0) into source_reserved
  from public.compete_weekly_source_reservations where week_start = p_week;
  -- Keep capacity for 20 products with two ordinary 3-cent attempts each.
  if source_reserved + p_cents > 60 then return false; end if;

  insert into public.compete_weekly_source_reservations(claim_id, week_start, reserved_cents)
  values (p_claim, p_week, p_cents) on conflict do nothing;
  if not found then return false; end if;

  update public.compete_weekly_budget set reserved_cents = already_reserved + p_cents where week_start = p_week;
  return true;
end;
$$;

create function public.compete_store_hepsiburada_reviews(p_key text, p_review_url text, p_observed_at timestamptz, p_feedback jsonb)
returns void language sql security invoker set search_path = '' as $$
  insert into public.compete_hepsiburada_review_observations as evidence(listing_key, review_url, observed_at, feedback)
  values(p_key, p_review_url, p_observed_at, p_feedback)
  on conflict(listing_key) do update
    set review_url = excluded.review_url, observed_at = excluded.observed_at, feedback = excluded.feedback
    where excluded.observed_at >= evidence.observed_at;
$$;

revoke all on function public.compete_weekly_reserve_sources(uuid,text,date,uuid,integer),
  public.compete_store_hepsiburada_reviews(text,text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.compete_weekly_reserve_sources(uuid,text,date,uuid,integer),
  public.compete_store_hepsiburada_reviews(text,text,timestamptz,jsonb) to service_role;
