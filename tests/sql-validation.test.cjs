/* eslint-disable @typescript-eslint/no-require-imports -- Standalone PostgreSQL test harness. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_PATH || '@electric-sql/pglite');

const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261026140124_secure_compete_credit_rpc.sql'), 'utf8');
const owner = '11111111-1111-1111-1111-111111111111';
const other = '22222222-2222-2222-2222-222222222222';
const trialUser = '33333333-3333-3333-3333-333333333333';
const secondSignup = '44444444-4444-4444-4444-444444444444';

async function migratedFixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create function auth.uid() returns uuid language sql stable
      as 'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    create table auth.users(id uuid primary key, email text not null);
    create table public.profiles(
      id uuid primary key references auth.users(id) on delete cascade, email text not null unique,
      credits integer default 1, full_name text, company_name text, is_trial boolean not null default false,
      trial_ends_at timestamptz, paddle_status text, paddle_subscription_id text, paddle_customer_id text,
      subscription_status text, updated_at timestamptz not null default timezone('utc',now())
    );
    create table public.credit_transactions(
      id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
      amount integer not null, type text check (type in ('subscription','credit','usage','refund')),
      price_paid numeric(10,2) default 0.00, created_at timestamptz not null default timezone('utc',now())
    );
    alter table public.profiles enable row level security;
    alter table public.credit_transactions enable row level security;
    create policy view_owned_profile on public.profiles for select using (auth.uid() = id);
    create policy view_owned_credits on public.credit_transactions for select using (auth.uid() = user_id);
    grant all on public.profiles, public.credit_transactions to service_role, authenticated, anon;
    create function public.handle_new_user() returns trigger language plpgsql security definer as $$
    begin
      insert into public.profiles(id,email,credits) values (new.id,new.email,3);
      return new;
    end; $$;
    create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
    insert into auth.users values ('${owner}','owner@example.test'), ('${other}','other@example.test');
    update public.profiles set credits=1 where id='${owner}';
    update public.profiles set credits=2 where id='${other}';
  `);
  await db.exec(migration);
  return db;
}

test('schema migration preserves balances, closes direct writes and gives new registrations zero credits', async t => {
  const db = await migratedFixture(t);
  await db.exec(`insert into auth.users values ('${trialUser}','trial@example.test')`);
  const balance = await db.query('select credits from profiles order by id');
  assert.deepEqual(balance.rows.map(row => row.credits), [1, 2, 0]);
  const config = await db.query("select proconfig from pg_proc where oid='public.handle_new_user()'::regprocedure");
  assert.ok(config.rows[0].proconfig.includes('search_path=""'));

  await db.exec('set role anon');
  await assert.rejects(db.query('select public.decrement_credits($1)', [owner]), error => error.code === '42501');
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('update public.profiles set credits=90'), error => error.code === '42501');
  await assert.rejects(db.query('select public.decrement_credits($1)', [other]), error => error.code === '42501');
  await db.query('select public.decrement_credits($1)', [owner]);
  await assert.rejects(db.query('select public.decrement_credits($1)', [owner]), error => error.code === 'P0001');
  await assert.rejects(db.query('select * from public.activate_compete_trial($1,$2,$3)', [trialUser, 'Example User', 'Example Company']), error => error.code === '42501');
  await db.exec('reset role');

  const final = await db.query('select credits from profiles order by id');
  assert.deepEqual(final.rows.map(row => row.credits), [0, 2, 0]);
  const grants = await db.query("select has_function_privilege('anon','public.handle_new_user()','execute') as anon, has_function_privilege('authenticated','public.handle_new_user()','execute') as authenticated");
  assert.deepEqual(grants.rows[0], { anon: false, authenticated: false });
});

test('verified trial and Paddle transitions preserve entitlement and book each payment once', async t => {
  const db = await migratedFixture(t);
  await db.exec(`insert into auth.users values ('${trialUser}','trial@example.test'), ('${secondSignup}','second@example.test')`);
  await db.exec('set role service_role');
  const startTrial = (id, company) => db.query('select * from public.activate_compete_trial($1,$2,$3)', [id, 'Example User', company]);
  const trial = (await startTrial(trialUser, 'Example Company')).rows[0];
  assert.equal(trial.credits, 3);
  assert.deepEqual((await startTrial(trialUser, 'Example Company')).rows[0], trial);
  await assert.rejects(startTrial(secondSignup, ' example Company '), error => error.code === '23505');

  const pay = (id, transaction, credits, plan, price, subscription, occurredAt) => db.query(
    'select public.apply_compete_payment($1,$2,$3,$4,$5,$6,$7,$8) as applied',
    [id, transaction, credits, plan, price, subscription, 'ctm_fixture', occurredAt],
  );
  const subscriptionArgs = [trialUser, 'txn_fixture_subscription', 5, 'subscription', 22, 'sub_fixture', '2026-12-18T12:00:00Z'];
  assert.equal((await pay(...subscriptionArgs)).rows[0].applied, true);
  assert.equal((await pay(...subscriptionArgs)).rows[0].applied, false);
  await assert.rejects(startTrial(trialUser, 'Example Company'), error => error.code === 'P0001');
  await assert.rejects(startTrial(secondSignup, 'Example Company'), error => error.code === '23505');
  await db.query('select public.apply_compete_subscription_status($1,$2,$3)', ['sub_fixture', 'canceled', '2026-12-18T14:00:00Z']);
  await db.query('select public.apply_compete_subscription_status($1,$2,$3)', ['sub_fixture', 'active', '2026-12-18T13:00:00Z']);
  await pay(trialUser, 'txn_fixture_credit', 1, 'credit', 1.9, null, '2026-12-18T15:00:00Z');
  await db.exec('reset role');
  const profile = (await db.query('select credits,is_trial,paddle_status,paddle_subscription_id from public.profiles where id=$1', [trialUser])).rows[0];
  assert.deepEqual(profile, { credits: 9, is_trial: false, paddle_status: 'canceled', paddle_subscription_id: 'sub_fixture' });
  assert.equal((await db.query('select count(*)::int as n from public.credit_transactions')).rows[0].n, 2);
  await db.exec('set role authenticated');
  await assert.rejects(pay(...subscriptionArgs), error => error.code === '42501');
});

test('brand subscriptions are isolated, grant credits once, and leave the first subscription linked', async t => {
  const db = await migratedFixture(t);
  const brandsMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261223114742_brand_workspaces.sql'), 'utf8');
  await db.exec(brandsMigration);
  const create = (id, primary, name, tier, sub = null) => db.query(
    'select public.create_compete_brand($1,$2,$3,$4,$5) as id', [id, primary, JSON.stringify({ name }), tier, sub],
  );
  const apply = (id, transaction, subscription, when, trial = false) => db.query(
    'select public.apply_compete_brand_payment($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id, transaction, subscription, 'ctm_organization', 'essential', 5, trial ? 0 : 22, when, trial],
  );

  await db.exec('set role service_role');
  await assert.rejects(create(owner, true, 'No subscription', 'essential'), error => error.code === 'P0001');
  await assert.rejects(create(owner, false, 'No primary workspace', 'essential'), error => error.code === 'P0001');
  await db.query('update public.profiles set paddle_status=$1, paddle_subscription_id=$2, credits=5 where id=$3', ['active', 'sub_primary', owner]);
  const primary = (await create(owner, true, 'Primary brand', 'pro', 'sub_primary')).rows[0].id;
  await assert.rejects(create(owner, true, 'Double first brand', 'pro', 'sub_primary'), error => error.code === '23505');
  const brand = (await create(owner, false, 'Second brand', 'essential')).rows[0].id;
  await assert.rejects(create(owner, false, 'Another draft', 'essential'), error => error.code === '23505');
  await db.query('update public.compete_brands set checkout_transaction_id=$1 where id=$2', ['txn_brandcheckout', brand]);

  await assert.rejects(apply(brand, 'txn_other', 'sub_second', '2026-12-18T10:00Z'), /could not be verified/);
  await apply(brand, 'txn_brandcheckout', 'sub_second', '2026-12-18T10:00Z', true);
  const records = () => db.query('select billing_status, first_payment_at, paddle_subscription_id from public.compete_brands where id=$1', [brand]);
  assert.deepEqual((await records()).rows[0], { billing_status: 'trialing', first_payment_at: null, paddle_subscription_id: 'sub_second' });
  assert.equal((await db.query('select credits from profiles where id=$1', [owner])).rows[0].credits, 5);
  await apply(brand, 'txn_brandpaid', 'sub_second', '2026-12-25T10:00Z');
  await apply(brand, 'txn_brandpaid', 'sub_second', '2026-12-25T10:00Z');
  await db.query('select public.apply_compete_brand_status($1,$2,$3)', ['sub_second', 'canceled', '2026-12-25T11:00Z']);
  await db.query('select public.apply_compete_brand_status($1,$2,$3)', ['sub_second', 'active', '2026-12-25T10:00Z']);
  assert.equal((await records()).rows[0].billing_status, 'canceled');
  assert.ok((await records()).rows[0].first_payment_at);
  assert.deepEqual((await db.query('select credits, paddle_subscription_id, paddle_status from profiles where id=$1', [owner])).rows[0],
    { credits: 10, paddle_subscription_id: 'sub_primary', paddle_status: 'active' });
  assert.equal((await db.query('select paddle_subscription_id from compete_brands where id=$1', [primary])).rows[0].paddle_subscription_id, 'sub_primary');

  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.compete_brands'), error => error.code === '42501');
  await assert.rejects(create(other, true, 'Unauthorized', 'pro', 'sub_primary'), error => error.code === '42501');
});
