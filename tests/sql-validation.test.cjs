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

test('weekly reports enforce Pro ownership, 20 products and the shared retry budget without using Audit credits', async t => {
  const db = await migratedFixture(t);
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261223114742_brand_workspaces.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261224122805_compete_weekly_competition.sql'), 'utf8'));
  const brands = Array.from({ length: 4 }, (_, index) => 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(index+1).padStart(12, '0'));
  const [primary, second, third, essential] = brands;
  const products = brand => Array.from({ length: 21 }, (_, index) => ({
    name: 'Item ' + index, sku: 'SKU-' + index, url: 'https://brand.test/' + brand + '/item-' + index,
  }));
  for (let i = 0; i < brands.length; i++) {
    const brand = brands[i];
    const user = i === 3 ? other : owner;
    const tier = i === 3 ? 'essential' : 'pro';
    await db.query(`insert into compete_brands(id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id)
      values($1,$2,$3,$4,$5,'active',now(),$6)`,
      [brand,user,i === 0 || i === 3,{name:'Brand ' + i,market:'Türkiye',categories:['Home'],products:products(brand)},tier,'sub_weekly' + i]);
  }
  await db.query("update profiles set paddle_status='active',paddle_subscription_id='sub_weekly0' where id=$1", [owner]);
  await db.query("update profiles set paddle_status='active',paddle_subscription_id='sub_weekly3' where id=$1", [other]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from compete_weekly_budget'), error => error.code === '42501');
  await assert.rejects(db.query('select * from compete_weekly_claim(now(),20)'), error => error.code === '42501');
  await db.exec('reset role; set role service_role');
  const configure = (user, brand, sections, url, enabled) => db.query(
    'select compete_weekly_configure($1,$2,$3,$4,$5) as state', [user, brand, sections, url, enabled],
  ).then(result => result.rows[0].state);
  const stateOf = brand => db.query('select compete_weekly_state($1,$2) as state', [owner, brand]).then(result => result.rows[0].state);
  const claim = (time, number = 20) => db.query('select * from compete_weekly_claim($1,$2)', [time,number]).then(result => result.rows);
  const finish = (job, report) => db.query('select compete_weekly_finish($1,$2,$3,$4,$5) as status',
    [job.brand_id,job.product_url,job.week_start,job.claim_id,report]).then(result => result.rows[0].status);
  const allowed = job => db.query('select compete_weekly_run_allowed($1,$2,$3,$4) as allowed',
    [job.brand_id,job.product_url,job.week_start,job.claim_id]).then(result=>result.rows[0].allowed);
  const [first] = products(primary);
  await assert.rejects(configure(other, primary, null, first.url, true), error => error.code === '42501');
  await assert.rejects(configure(other, essential, null, products(essential)[0].url, true), error => error.code === '42501');
  await assert.rejects(configure(owner, primary, null, products(second)[0].url, true), error => error.code === '22023');
  await assert.rejects(configure(owner, primary, ['reviews','reviews'], null, null), error => error.code === '22023');
  assert.deepEqual((await configure(owner, primary, ['reviews','changes'], null, null)).sections, ['reviews','changes']);
  assert.notDeepEqual((await stateOf(second)).sections, ['reviews','changes']);

  for (const brand of [primary, second, third]) {
    for (const product of products(brand).slice(0, 20)) await configure(owner, brand, null, product.url, true);
  }
  assert.equal((await stateOf(primary)).tracked.length, 20);
  await assert.rejects(configure(owner, primary, null, products(primary).at(-1).url, true), error => error.code === '23514');
  assert.equal((await configure(owner, primary, null, first.url, true)).tracked.length, 20);

  const monday = '2026-12-28T06:00:00Z';
  const firstWave = await claim(monday);
  assert.equal(firstWave.length, 20);
  const job = firstWave.find(row => row.product_url === first.url);
  assert.ok(job);
  assert.deepEqual(job.sections, ['reviews','changes']);
  assert.equal(await allowed(job), true);
  const report = {market:'TR',observedAt:monday,product:{name:'Fixture'},competitors:[],changes:[],actions:[]};
  assert.equal(await finish(job, report), 'ready');
  assert.equal(await finish(job, report), null);
  const paused = firstWave.find(row => row.product_url !== first.url);
  await configure(owner, paused.brand_id, null, paused.product_url, false);
  assert.equal(await allowed(paused), false);
  assert.equal(await finish(paused, report), 'failed');
  await configure(owner, paused.brand_id, null, paused.product_url, true);

  const [secondWave, thirdWave] = await Promise.all([claim(monday),claim(monday)]);
  assert.equal(secondWave.length + thirdWave.length, 40);
  assert.equal(new Set([...firstWave,...secondWave,...thirdWave].map(row => row.brand_id + row.product_url)).size, 60);
  assert.deepEqual(await claim('2026-12-29T06:00:00Z'), []);
  assert.deepEqual((await db.query('select reserved_cents from compete_weekly_budget')).rows, [{reserved_cents:180}]);
  assert.equal((await stateOf(primary)).reports.find(entry=>entry.product_url===first.url).status, 'ready');

  await db.query("update compete_brands set billing_status='canceled' where id in ($1,$2)", [second,third]);
  await assert.rejects(configure(owner, second, ['changes'], null, null), error => error.code === '42501');
  const nextWeek = '2027-01-04T06:00:00Z';
  const nextJobs = await claim(nextWeek);
  const [failed] = nextJobs;
  assert.ok(failed);
  assert.equal(nextJobs.length, 20);
  assert.ok(nextJobs.every(row => row.brand_id === primary));
  assert.equal(nextJobs.find(row=>row.product_url===first.url).previous_report.market, 'TR');
  assert.equal(await finish(failed, null), 'failed');
  assert.deepEqual(await claim(nextWeek), []);
  const retryJobs = await claim('2027-01-05T06:00:00Z');
  assert.ok(retryJobs.some(row => row.product_url === failed.product_url));
  assert.notEqual(retryJobs.find(row => row.product_url === failed.product_url).claim_id, failed.claim_id);
  assert.equal(await finish(failed, report), null);
  assert.deepEqual((await db.query('select credits from profiles where id in ($1,$2) order by credits', [owner,other])).rows, [{credits:1},{credits:2}]);
  assert.equal((await db.query('select count(*)::int as total from credit_transactions')).rows[0].total, 0);
});

test('shared weekly sources leave room for twenty products and retries and reserve each claim once', async t => {
  const db = await migratedFixture(t);
  for (const name of ['20261223114742_brand_workspaces.sql','20261224122805_compete_weekly_competition.sql',
    '20261229123000_compete_shared_report_sources.sql']) {
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8'));
  }
  const brand = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
  const products = Array.from({length:20},(_,i)=>({name:`Product ${i}`,sku:`SKU-${i}`,url:`https://shop.example.test/p-${i}`}));
  await db.query(`insert into compete_brands(id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id)
    values($1,$2,true,$3,'pro','active',now(),'sub_shared_sources')`,[brand,owner,{name:'Brand',market:'Türkiye',categories:['Food'],products}]);
  await db.query("update profiles set paddle_status='active',paddle_subscription_id='sub_shared_sources' where id=$1",[owner]);
  await db.query("select public.compete_weekly_configure($1,$2,null,product->>'url',true) from jsonb_array_elements($3) product",
    [owner,brand,JSON.stringify(products)]);
  await db.exec('set role service_role');
  const first = (await db.query('select * from public.compete_weekly_claim(now(),20)')).rows;
  assert.equal(first.length,20);
  const reserve = (j,cents) => db.query('select public.compete_weekly_reserve_sources($1,$2,$3,$4,$5) as ok',
    [j.brand_id,j.product_url,j.week_start,j.claim_id,cents]).then(result=>result.rows[0].ok);
  assert.deepEqual((await Promise.all([reserve(first[0],15),reserve(first[0],15)])).sort(),[false,true]);
  for (const job of first.slice(1,4)) assert.equal(await reserve(job,15),true);
  assert.equal(await reserve(first[4],1),false);
  await db.exec("update compete_weekly_reports set claimed_at=now()-interval '7 hours'");
  assert.equal((await db.query('select * from public.compete_weekly_claim(now(),20)')).rows.length,20);
  assert.deepEqual((await db.query('select reserved_cents from public.compete_weekly_budget')).rows,[{reserved_cents:180}]);
  assert.deepEqual((await db.query('select sum(reserved_cents)::int as used from public.compete_weekly_source_reservations')).rows,[{used:60}]);
  assert.equal(await reserve(first[0],8),false);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.query('select * from public.compete_hepsiburada_review_observations'),error=>error.code === '42501');
  await assert.rejects(reserve(first[0],8),error=>error.code === '42501');
});

test('on-demand reports atomically save and consume one credit without using scheduled reservations', async t => {
  const db = await migratedFixture(t);
  for (const name of ['20261223114742_brand_workspaces', '20261224122805_compete_weekly_competition', '20261225084907_compete_on_demand_product_reports']) {
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/' + name + '.sql'), 'utf8'));
  }
  const brand = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  const item = { name: 'Karadut Özü', sku: 'ZHR-001', url: 'https://shop.example.test/karadut' };
  const anotherItem = { name: 'Enginar Macunu', sku: 'ZHR-002', url: 'https://shop.example.test/enginar' };
  const id = index => 'cccccccc-cccc-4ccc-8ccc-' + String(index).padStart(12, '0');
  await db.query(`insert into compete_brands(id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id)
    values($1,$2,true,$3,'pro','active',now(),'sub_reports')`, [brand, owner,
    { name: 'Pilot', market: 'Türkiye', categories: ['Food'], products: [item, anotherItem] }]);
  await db.query("update profiles set paddle_status='active',paddle_subscription_id='sub_reports' where id=$1", [owner]);
  const balance = async () => (await db.query('select credits from profiles where id=$1', [owner])).rows[0].credits;
  const result = async (sql, args) => (await db.query(sql, args)).rows[0].result;
  const configure = (enabled, target = item) => result(
    'select compete_weekly_configure($1,$2,null,$3,$4) result', [owner, brand, target.url, enabled]);
  const claim = (index, user = owner, product = item) => result(
    'select compete_on_demand_request($1,$2,$3,$4,$5) result', [user, brand, product.url, product.sku, id(index)]);
  const finish = (index, report) => result(
    'select compete_on_demand_finish($1,$2,$3) result', [owner, id(index), report]);
  const history = (user = owner) => result(
    'select compete_product_report_history($1,$2,array[$3::text],0) result', [user, brand, item.url]);

  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from compete_on_demand_product_reports'), error => error.code === '42501');
  await assert.rejects(claim(1), error => error.code === '42501');
  await db.exec('reset role; set role service_role');
  assert.equal((await claim(1)).state, 'forbidden');
  await configure(true);
  await result("select compete_weekly_configure($1,$2,array['competitors','changes'],null,null) result", [owner, brand]);
  assert.equal((await claim(1, other)).state, 'forbidden');
  await assert.rejects(history(other), error => error.code === '42501');

  const scheduledTime = '2026-12-21T06:00:00.000Z';
  const [job] = (await db.query('select * from compete_weekly_claim($1,1)', [scheduledTime])).rows;
  const weekly = {
    market:'TR', sku:item.sku, observedAt:scheduledTime, product:{ name:item.name, url:item.url, price:280, currency:'TRY' },
    competitors:[], previousAt:null, changes:[], actions:[],
  };
  assert.equal(await result('select compete_weekly_finish($1,$2,$3,$4,$5) result',
    [job.brand_id,job.product_url,job.week_start,job.claim_id,weekly]),'ready');
  const weeklyBudget = async () => (await db.query('select * from compete_weekly_budget')).rows;
  const reserved = await weeklyBudget();
  await configure(true, anotherItem);

  const queued = await claim(1);
  assert.equal(queued.state, 'claimed');
  assert.equal(queued.job.previous_report.observedAt, scheduledTime);
  assert.equal((await claim(1)).state, 'running');
  assert.equal((await claim(2, owner, anotherItem)).state, 'busy');
  assert.equal(await balance(), 1);
  assert.equal(await finish(1, null), 'failed');
  assert.equal(await balance(), 1);
  assert.equal((await claim(1)).state, 'failed');

  assert.equal((await claim(2)).state, 'claimed');
  await db.exec("reset role; alter table credit_transactions add constraint reject_usage_in_fixture check (type <> 'usage'); set role service_role");
  const manual = { ...weekly, observedAt:'2026-12-25T09:00:00.000Z', previousAt:weekly.observedAt, product:{...weekly.product, price:260} };
  await assert.rejects(finish(2, manual), error => error.code === '23514');
  assert.equal(await balance(), 1);
  assert.equal((await history()).reports.length, 1);
  await db.exec('reset role; alter table credit_transactions drop constraint reject_usage_in_fixture; set role service_role');

  assert.equal(await finish(2, manual), 'ready');
  assert.equal(await balance(), 0);
  assert.equal(await finish(2, manual), 'ready');
  assert.equal((await claim(2)).state, 'ready');
  assert.equal((await claim(3)).state, 'no_credit');
  assert.equal((await db.query("select count(*)::int as total from credit_transactions where type='usage'")).rows[0].total, 1);
  const page = await history();
  assert.deepEqual(page.reports.map(entry => entry.source), ['manual', 'scheduled']);
  assert.equal(page.reports[0].id, id(2));
  assert.equal(page.reports[0].report.product.price, 260);
  assert.deepEqual(page.reports[0].sections, ['competitors','changes']);
  assert.equal(page.next, null);

  assert.equal(await result("select apply_compete_payment($1,'txn_reportcredit',1,'credit',1.90,null,'ctm_test',now()) result", [owner]), true);
  assert.equal(await result("select apply_compete_payment($1,'txn_reportcredit',1,'credit',1.90,null,'ctm_test',now()) result", [owner]), false);
  assert.equal(await balance(), 1);
  const afterPurchase = await claim(3);
  assert.equal(afterPurchase.state, 'claimed');
  assert.equal(afterPurchase.job.previous_report.observedAt, manual.observedAt);
  await configure(false);
  assert.equal(await finish(3, manual), 'failed');
  assert.equal(await balance(), 1);
  assert.equal((await history()).reports.length, 2);
  assert.deepEqual(await weeklyBudget(), reserved);
});

test('daily reports save the first verified observation without a credit and bill one completed comparison', async t => {
  const db = await migratedFixture(t);
  for (const name of ['20261223114742_brand_workspaces', '20261224122805_compete_weekly_competition',
    '20261225084907_compete_on_demand_product_reports', '20261226134634_compete_daily_observations']) {
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/' + name + '.sql'), 'utf8'));
  }
  const brand = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  const item = { name: 'Karadut Özü', sku: 'ZHR-001', url: 'https://shop.example.test/karadut' };
  const id = index => 'cccccccc-cccc-4ccc-8ccc-' + String(index).padStart(12, '0');
  const result = async (sql, args) => (await db.query(sql, args)).rows[0].result;
  const claim = (index, market = 'TR') => result('select compete_on_demand_request($1,$2,$3,$4,$5,$6) result',
    [owner, brand, item.url, item.sku, id(index), market]);
  const finish = (index, report) => result('select compete_on_demand_finish($1,$2,$3) result', [owner, id(index), report]);
  const balance = () => result('select credits result from profiles where id=$1', [owner]);
  const usage = () => result("select count(*)::int result from credit_transactions where type='usage'");
  const today = new Date().toISOString();
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  const observation = {
    market: 'TR', sku: item.sku, observedAt: today, previousAt: null, phase: 'observation',
    product: { ...item, price: 280, currency: 'TRY', rating: 4.5, reviewCount: 12, availability: 'in stock', promotions: [] },
    competitors: Array.from({ length: 5 }, (_, index) => ({ url: 'https://rival.example.test/karadut-' + index })),
    competition: { comparison: { ready: false } },
  };
  await db.query(`insert into compete_brands(id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id)
    values($1,$2,true,$3,'pro','active',now(),'sub_daily_reports')`,
    [brand, owner, { name: 'Pilot', market: 'Türkiye', categories: ['Food'], products: [item] }]);
  await db.query("update profiles set credits=0,paddle_status='active',paddle_subscription_id='sub_daily_reports' where id=$1", [owner]);
  await db.exec('set role authenticated');
  await assert.rejects(claim(1), error => error.code === '42501');
  await db.exec('reset role; set role service_role');
  await result('select compete_weekly_configure($1,$2,null,$3,true) result', [owner, brand, item.url]);

  assert.equal((await claim(1)).state, 'claimed');
  assert.equal(await finish(1, { ...observation, competitors: observation.competitors.slice(0, 4) }), 'failed');
  assert.equal((await claim(2)).job.previous_report, null);
  assert.equal(await finish(2, observation), 'observation');
  assert.equal(await finish(2, observation), 'observation');
  assert.equal((await claim(2)).state, 'observation');
  assert.equal((await claim(3)).state, 'observed_today');
  assert.equal((await claim(3, 'US')).state, 'observation_limit');
  assert.equal(await balance(), 0);
  assert.equal(await usage(), 0);

  await db.query(`insert into compete_on_demand_product_reports
    (user_id,request_id,brand_id,product_url,sku,sections,requested_at,saved_at,status,report)
    values($1,$2,$3,$4,$5,array['changes'],$6,$6,'ready',$7)`,
    [owner, id(4), brand, item.url, item.sku, yesterday, { ...observation, observedAt: yesterday }]);
  assert.equal((await claim(5)).state, 'no_credit');
  await db.query('update profiles set credits=1 where id=$1', [owner]);
  assert.equal((await claim(5)).job.previous_report.observedAt, yesterday);
  const report = { ...observation, phase: 'report', previousAt: yesterday, competition: { comparison: { ready: true } } };
  assert.equal(await finish(5, { ...report, previousAt: today }), 'failed');
  assert.equal(await balance(), 1);
  assert.equal((await claim(6)).state, 'claimed');
  assert.equal(await finish(6, report), 'ready');
  assert.equal(await finish(6, report), 'ready');
  assert.equal(await balance(), 0);
  assert.equal(await usage(), 1);
  assert.equal(await result('select count(*)::int result from compete_weekly_budget'), 0);
});

test('channel preferences are service-only and isolate weekly and Arena choices', async t => {
  const db = await migratedFixture(t);
  for (const name of ['20261223114742_brand_workspaces', '20261228112109_compete_channel_preferences']) {
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/' + name + '.sql'), 'utf8'));
  }
  const brand = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  await db.query(`insert into compete_brands(id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id)
    values($1,$2,true,$3,'pro','active',now(),'sub_channels')`,
    [brand, owner, { name: 'Pilot', market: 'Türkiye' }]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from compete_channel_preferences'), error => error.code === '42501');
  await db.exec('reset role; set role service_role');
  const save = (useCase, product, channels) => db.query(`insert into compete_channel_preferences
    (brand_id,use_case,product_key,selection) values($1,$2,$3,$4)
    on conflict (brand_id,use_case,product_key) do update set selection=excluded.selection`,
    [brand, useCase, product, { market:'TR', channels, locations:[] }]);
  await assert.rejects(save('products', '', ['trendyol']), error => error.code === '23514');
  await save('arena', 'SKU-1', ['trendyol']);
  await save('products', 'SKU-1', ['amazon.com.tr']);
  await save('products', 'SKU-1', ['hepsiburada']);
  await save('products', 'SKU-2', ['pazarama']);
  const { rows } = await db.query('select use_case,product_key,selection from compete_channel_preferences order by use_case,product_key');
  assert.deepEqual(rows.map(row => [row.use_case,row.product_key,row.selection.channels]), [
    ['arena','SKU-1',['trendyol']],
    ['products','SKU-1',['hepsiburada']],
    ['products','SKU-2',['pazarama']],
  ]);
});
