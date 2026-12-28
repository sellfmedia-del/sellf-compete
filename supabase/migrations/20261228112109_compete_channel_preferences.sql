begin;

create table public.compete_channel_preferences (
  brand_id uuid not null references public.compete_brands(id) on delete cascade,
  use_case text not null check (use_case in ('arena', 'products', 'audit')),
  product_key text not null default '' check (octet_length(product_key) <= 1600),
  selection jsonb not null check (jsonb_typeof(selection) = 'object'),
  primary key (brand_id, use_case, product_key),
  check ((use_case <> 'products' or product_key <> '') and (use_case <> 'audit' or product_key = ''))
);

alter table public.compete_channel_preferences enable row level security;
revoke all on table public.compete_channel_preferences from public, anon, authenticated;
grant select, insert, update on table public.compete_channel_preferences to service_role;

commit;
