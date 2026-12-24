import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { AccessError } from './server-access';
import { getLinkedSubscription, paddleClient } from './paddle-subscription';
import { readSubscriptionTier, SUBSCRIPTION_PLANS, subscriptionPriceId, subscriptionTierForPrice } from './payment-policy';
import { parseBrandDetails, type Brand, type BrandDetails, type BrandWorkspace } from './brand-workspace';

export const BRAND_COOKIE = 'sellfcompete_brand';
const brandFields = 'id,user_id,is_primary,details,tier,billing_status,first_payment_at,paddle_subscription_id,paddle_customer_id,checkout_transaction_id';
const profileFields = 'paddle_subscription_id,paddle_status,paddle_customer_id,is_trial,trial_ends_at';

type Profile = {
  paddle_subscription_id: string | null; paddle_status: Brand['status'] | null;
  paddle_customer_id: string | null; is_trial: boolean; trial_ends_at: string | null;
};

type BrandRow = {
  id: string; user_id: string; is_primary: boolean; details: BrandDetails; tier: Brand['tier'];
  billing_status: Brand['status']; first_payment_at: string | null; paddle_subscription_id: string | null;
  paddle_customer_id: string | null; checkout_transaction_id: string | null;
};

async function readProfile(admin: SupabaseClient, userId: string): Promise<Profile> {
  const { data, error } = await admin.from('profiles').select(profileFields).eq('id', userId).single();
  if (error || !data) throw new Error('Profile unavailable');
  return data;
}

function canStart(profile: Profile) {
  return profile.paddle_subscription_id
    ? profile.paddle_subscription_id.startsWith('sub_') && ['active', 'trialing'].includes(profile.paddle_status ?? '')
    : profile.is_trial && Date.parse(profile.trial_ends_at ?? '') > Date.now();
}

async function lookupTier(profile: Profile, requireActive = false) {
  if (!profile.paddle_subscription_id) return null;
  const subscription = await getLinkedSubscription(paddleClient(), profile.paddle_subscription_id, profile.paddle_customer_id);
  if (requireActive && !['active', 'trialing'].includes(subscription.status)) {
    throw new AccessError('Your current plan needs attention before you can set up the brand.', 409, 'SUBSCRIPTION_REQUIRED');
  }
  return subscription.items.map(item => subscriptionTierForPrice(item.price.id)).find(tier => tier !== null) ?? null;
}

export async function loadBrandWorkspace(admin: SupabaseClient, userId: string, preferred: string | undefined): Promise<BrandWorkspace> {
  const [profile, result] = await Promise.all([
    readProfile(admin, userId),
    admin.from('compete_brands').select(brandFields).eq('user_id', userId).order('created_at', { ascending: true }),
  ]);
  if (result.error) throw result.error;
  const rows: BrandRow[] = result.data;
  const primary = rows.find(row => row.is_primary);
  const associated = primary?.paddle_subscription_id === profile.paddle_subscription_id;
  let firstTier = associated ? primary?.tier ?? null : null;
  if (!associated && profile.paddle_subscription_id && canStart(profile)) {
    try { firstTier = await lookupTier(profile); }
    catch { /* A provider outage must not hide existing workspace details. */ }
    if (firstTier && primary) {
      await admin.from('compete_brands').update({ tier: firstTier, paddle_subscription_id: profile.paddle_subscription_id })
        .eq('id', primary.id).eq('user_id', userId);
    }
  }
  const brands: Brand[] = rows.map(row => ({
    id: row.id,
    primary: row.is_primary,
    details: row.details,
    tier: row.is_primary ? firstTier ?? row.tier : row.tier,
    status: row.is_primary ? (!profile.paddle_subscription_id && profile.is_trial && canStart(profile) ? 'trialing' : profile.paddle_status ?? 'inactive') : row.billing_status,
    selectable: row.is_primary || !!row.first_payment_at,
    canResumeCheckout: !row.is_primary && row.billing_status === 'pending',
    canManage: row.is_primary ? !!profile.paddle_subscription_id : !!row.paddle_subscription_id,
  }));
  const selectedId = brands.find(brand => brand.selectable && brand.id === preferred)?.id ?? primary?.id ?? null;
  return { brands, selectedId, canStart: canStart(profile), firstTier };
}

export async function ownedBrand(admin: SupabaseClient, userId: string, id: string): Promise<BrandRow> {
  const { data, error } = await admin.from('compete_brands').select(brandFields).eq('user_id', userId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new AccessError('Brand not found.', 404, 'BRAND_NOT_FOUND');
  return data;
}

function validate(details: unknown, tier: Brand['tier'], previous?: BrandDetails) {
  try { return parseBrandDetails(details, tier, previous); }
  catch (error) { throw new AccessError((error as Error).message, 422, 'INVALID_BRAND'); }
}

export async function saveBrand(admin: SupabaseClient, userId: string, input: { id?: string; primary?: boolean; details?: unknown; tier?: unknown }) {
  const previous = input.id ? await ownedBrand(admin, userId, input.id) : null;
  if (previous) {
    let tier = previous.tier;
    if (previous.is_primary) {
      const profile = await readProfile(admin, userId);
      if (profile.paddle_subscription_id !== previous.paddle_subscription_id) tier = await lookupTier(profile);
    }
    const details = validate(input.details, tier, previous.details);
    if (tier !== 'pro') {
      details.assets = previous.details.assets;
      details.products = previous.details.products;
    }
    const { error } = await admin.from('compete_brands').update({ details }).eq('user_id', userId).eq('id', previous.id);
    if (error) throw error;
    return { id: previous.id, selected: false };
  }

  const primary = input.primary === true;
  const profile = primary ? await readProfile(admin, userId) : null;
  if (profile && !canStart(profile)) throw new AccessError('Choose a subscription before setting up your first brand.', 409, 'SUBSCRIPTION_REQUIRED');
  const tier = profile ? await lookupTier(profile, true) : readSubscriptionTier(input.tier);
  if (!primary && !tier) throw new AccessError('Choose a plan for this brand.', 422, 'PLAN_REQUIRED');
  const { data: id, error } = await admin.rpc('create_compete_brand', {
    p_user_id: userId, p_primary: primary, p_details: validate(input.details, tier),
    p_tier: tier, p_primary_subscription_id: profile?.paddle_subscription_id ?? null,
  });
  if (error?.code === '23505' || error?.code === 'P0001') throw new AccessError('This workspace already has a brand or an unfinished checkout. Refresh to see it.', 409, 'BRAND_EXISTS');
  if (error || !id) throw error ?? new Error('Brand was not created');
  return { id: id as string, selected: primary };
}

export async function startBrandCheckout(admin: SupabaseClient, userId: string, id: string) {
  const brand = await ownedBrand(admin, userId, id);
  if (brand.is_primary || brand.billing_status !== 'pending' || !brand.tier) {
    throw new AccessError('This brand already has a subscription.', 409, 'BRAND_ALREADY_BILLED');
  }
  const paddle = paddleClient();
  if (brand.checkout_transaction_id) {
    const current = await paddle.transactions.get(brand.checkout_transaction_id);
    if (current.status === 'draft' || current.status === 'ready') return { transactionId: current.id };
    if (current.status !== 'canceled') return { pending: true };
    const { error } = await admin.from('compete_brands').update({ checkout_transaction_id: null })
      .eq('id', id).eq('user_id', userId).eq('billing_status', 'pending').eq('checkout_transaction_id', current.id);
    if (error) throw error;
  }

  const priceId = subscriptionPriceId(brand.tier);
  if (!priceId) throw new AccessError('This plan is temporarily unavailable.', 503, 'PLAN_UNAVAILABLE');
  const price = await paddle.prices.get(priceId);
  if (price.id !== priceId || price.status !== 'active' || price.unitPrice.currencyCode !== 'USD' ||
      price.unitPrice.amount !== String(SUBSCRIPTION_PLANS[brand.tier].monthlyPrice * 100) ||
      price.billingCycle?.interval !== 'month' || price.billingCycle.frequency !== 1) {
    throw new AccessError('This plan is temporarily unavailable.', 503, 'PLAN_UNAVAILABLE');
  }

  const claim = randomUUID();
  const reclaimBefore = new Date(Date.now() - 120_000).toISOString();
  const { data: claimed, error: claimError } = await admin.from('compete_brands')
    .update({ checkout_claim_id: claim, checkout_claimed_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', userId).eq('billing_status', 'pending').is('checkout_transaction_id', null)
    .or(`checkout_claim_id.is.null,checkout_claimed_at.lt.${reclaimBefore}`).select('id').maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) throw new AccessError('Checkout is being prepared. Please try again shortly.', 409, 'CHECKOUT_BUSY');
  try {
    const transaction = await paddle.transactions.create({
      items: [{ priceId, quantity: 1 }],
      collectionMode: 'automatic',
      customData: { app: 'sellfcompete', brandWorkspace: true },
    });
    const { data: saved, error } = await admin.from('compete_brands')
      .update({ checkout_transaction_id: transaction.id, checkout_claim_id: null, checkout_claimed_at: null })
      .eq('id', id).eq('user_id', userId).eq('checkout_claim_id', claim).select('id').maybeSingle();
    if (error || !saved) throw error ?? new Error('Checkout claim was lost');
    return { transactionId: transaction.id };
  } catch (error) {
    await admin.from('compete_brands').update({ checkout_claim_id: null, checkout_claimed_at: null })
      .eq('id', id).eq('user_id', userId).eq('checkout_claim_id', claim);
    throw error;
  }
}

export async function brandBillingPortal(admin: SupabaseClient, userId: string, id: string) {
  const brand = await ownedBrand(admin, userId, id);
  const profile = brand.is_primary ? await readProfile(admin, userId) : brand;
  if (!profile.paddle_subscription_id) throw new AccessError('No subscription is linked to this brand.', 404, 'NO_SUBSCRIPTION');
  const paddle = paddleClient();
  const subscription = await getLinkedSubscription(paddle, profile.paddle_subscription_id, profile.paddle_customer_id);
  const portal = await paddle.customerPortalSessions.create(subscription.customerId, [subscription.id]);
  return portal.urls.general.overview;
}
