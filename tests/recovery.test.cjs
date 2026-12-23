/* eslint-disable @typescript-eslint/no-require-imports -- Native Node test harness for isolated route fixtures. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');

function load(relative, overrides = {}) {
  const filename = path.resolve(__dirname, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const original = mod.require.bind(mod);
  mod.require = id => id in overrides ? overrides[id] : original(id);
  const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: options }).outputText, filename);
  return mod.exports;
}

class AccessError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

const user = { id: 'verified-fixture', created_at: '2026-12-18T10:00:00Z', email_confirmed_at: '2026-12-18T11:00:00Z', user_metadata: { full_name: 'Demo Person', company_name: 'Demo Company', trial_requested: true } };

test('Paddle trial checkout is distinct from a discounted renewal and preserves existing free-trial rules', () => {
  const { startsFreePaddleTrial, isUnpaidTrial, SUBSCRIPTION_PRICE_ID } = require('../src/lib/payment-policy.ts');
  const trial = { origin: 'web', details: { totals: { grandTotal: '0' } }, items: [{ price: { id: SUBSCRIPTION_PRICE_ID, trialPeriod: { interval: 'week' } } }] };
  assert.equal(startsFreePaddleTrial(trial), true);
  assert.equal(startsFreePaddleTrial({ ...trial, origin: 'subscription_recurring' }), false);
  assert.equal(startsFreePaddleTrial({ ...trial, items: [{ price: { id: SUBSCRIPTION_PRICE_ID } }] }), false);
  assert.equal(isUnpaidTrial({ is_trial: true, paddle_subscription_id: 'sub_linked', paddle_status: 'trialing' }), true);
  assert.equal(isUnpaidTrial({ is_trial: true, paddle_subscription_id: 'sub_linked', paddle_status: 'active' }), false);
});

test('Paddle subscription reconciliation updates a confirmed cancellation and preserves a missing link', async () => {
  const { SUBSCRIPTION_PRICE_ID } = require('../src/lib/payment-policy.ts');
  const { reconcileSubscription } = load('../src/lib/paddle-subscription.ts', {
    './server-access': { AccessError },
    './payment-policy': { SUBSCRIPTION_PRICE_ID },
  });
  const profile = { paddle_subscription_id: 'sub_linked', paddle_customer_id: null, paddle_status: 'active', paddle_event_at: null };
  const changes = [];
  const builder = { eq: () => builder, is: () => builder, select: () => builder, maybeSingle: async () => ({ data: { id: user.id } }) };
  const admin = { from: () => ({ update: change => { changes.push(change); return builder; } }) };
  const subscription = { id: profile.paddle_subscription_id, customerId: 'ctm_verified', status: 'canceled', items: [{ price: { id: SUBSCRIPTION_PRICE_ID } }] };
  const paddle = { subscriptions: { get: async () => subscription } };
  await reconcileSubscription(admin, user.id, profile, paddle);
  assert.equal(changes[0].paddle_status, 'canceled');
  assert.equal(changes[0].paddle_customer_id, 'ctm_verified');
  paddle.subscriptions.get = async () => { throw Object.assign(new Error('missing'), { code: 'not_found' }); };
  await assert.rejects(reconcileSubscription(admin, user.id, profile, paddle), error => error.code === 'PADDLE_LINK_MISSING');
  assert.equal(changes.length, 1);
});

test('trial activation uses verified ownership and a single restricted RPC', async () => {
  const writes = [];
  const { activateTrial } = load('../src/lib/trial-activation.ts', {
    './trial-details': require('../src/lib/trial-details.ts'),
    './server-access': { AccessError, adminClient: () => ({ rpc(name, parameters) {
      assert.equal(name, 'activate_compete_trial');
      assert.equal(parameters.p_user_id, user.id);
      writes.push(parameters);
      return { single: async () => ({ data: { credits: 3, trial_ends_at: '2026-12-25T11:00:00Z' } }) };
    } }) },
  });
  await assert.rejects(activateTrial({ ...user, email_confirmed_at: null }), e => e.status === 403);
  assert.equal(writes.length, 0);
  assert.deepEqual(await activateTrial(user), { success: true, credits: 3, trialEndsAt: '2026-12-25T11:00:00Z' });
  assert.equal(writes.length, 1);

  const missingDetails = { ...user, user_metadata: { trial_requested: true, full_name: ' ', company_name: 'Demo Company' } };
  const correction = { full_name: ' Corrected Name ', company_name: ' Corrected Company ', p_user_id: 'unrelated-account' };
  await assert.rejects(activateTrial(missingDetails), error => error.code === 'TRIAL_DETAILS_REQUIRED');
  await assert.rejects(activateTrial(missingDetails, { ...correction, company_name: 'x'.repeat(201) }), error => error.code === 'TRIAL_DETAILS_REQUIRED');
  await assert.rejects(activateTrial({ ...missingDetails, email_confirmed_at: null }, correction), error => error.code === 'EMAIL_UNVERIFIED');
  await assert.rejects(activateTrial({ ...user, user_metadata: {} }, correction), error => error.code === 'TRIAL_REQUEST_MISSING');
  assert.equal(writes.length, 1);
  await activateTrial(missingDetails, correction);
  assert.deepEqual(writes[1], { p_user_id: user.id, p_full_name: 'Corrected Name', p_company_name: 'Corrected Company' });
});

test('confirmation callback handles invalid links, signup, recovery and safe destinations', async () => {
  let activated = 0;
  let otpChecked = false;
  const { GET } = load('../src/app/api/auth/callback/route.ts', {
    '@/src/utils/supabase/server': { createClient: async () => ({ auth: {
      exchangeCodeForSession: async code => ({ data: { user: code === 'fixture' ? user : null }, error: code !== 'fixture' }),
      verifyOtp: async ({ type, token_hash }) => {
        otpChecked = type === 'recovery';
        const valid = token_hash === 'fixture';
        return { data: { user: valid ? user : null }, error: !valid };
      },
    } }) },
    '@/src/lib/preview-safety': { previewIsReadOnly: () => false },
    '@/src/lib/trial-activation': { activateTrial: async () => { activated++; } },
  });
  const route = 'https://example.test/api/auth/callback';
  const location = async suffix => (await GET(new Request(`${route}${suffix}`))).headers.get('location');
  assert.equal(await location(''), 'https://example.test/verify?status=expired');
  assert.equal(await location('?code=invalid'), 'https://example.test/verify?status=expired');
  assert.equal(await location('?next=/update-password'), 'https://example.test/forgot-password?status=expired');
  assert.equal(await location('?code=invalid&next=/update-password'), 'https://example.test/forgot-password?status=expired');
  assert.equal(await location('?token_hash=expired&type=recovery'), 'https://example.test/forgot-password?status=expired');
  assert.equal(await location('?token_hash=expired&type=signup'), 'https://example.test/verify?status=expired');
  assert.equal(await location('?code=fixture&next=https://untrusted.test/'), 'https://example.test/dashboard');
  assert.equal(await location('?code=fixture&next=/update-password'), 'https://example.test/update-password');
  assert.equal(await location('?token_hash=fixture&type=recovery'), 'https://example.test/update-password');
  assert.ok(otpChecked);
  assert.equal(activated, 1);
});

test('checkout proof is bound to the verified account, catalog plan and event time', () => {
  const { checkoutAuthorization, verifiesCheckout } = load('../src/lib/checkout-authorization.ts');
  const secret = 'fixture-only';
  const now = Date.parse('2026-12-18T12:00:00Z');
  const checkout = checkoutAuthorization('fixture-user', 'subscription', secret, now);
  const event = '2026-12-18T12:30:00Z';
  assert.equal(verifiesCheckout(checkout, 'subscription', event, secret), true);
  assert.equal(verifiesCheckout(checkout, 'credit', event, secret), false);
  assert.equal(verifiesCheckout({ ...checkout, userId: 'different-fixture' }, 'subscription', event, secret), false);
  assert.equal(verifiesCheckout(checkout, 'subscription', '2026-12-18T15:00:00Z', secret), false);
});
