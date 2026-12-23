export const CREDIT_PRICE_ID = 'pri_01kr1kcpmnjsqadxa8mpd3jhnp';
export const SUBSCRIPTION_PRICE_ID = 'pri_01kr1kb3qkfnhx7cyzz6h675h3';
const LIVE_PRO_PRICE_ID = 'pri_01mah9y9xqe17es9cpbw2hgzea';
export const SUBSCRIPTION_AUDIT_CREDITS = 5;

export const SUBSCRIPTION_PLANS = {
  essential: { title: 'Essential', monthlyPrice: 22 },
  pro: { title: 'Pro', monthlyPrice: 49 },
} as const;

export type SubscriptionTier = keyof typeof SUBSCRIPTION_PLANS;

export function readSubscriptionTier(value: unknown): SubscriptionTier | null {
  return value === 'essential' || value === 'pro' ? value : null;
}

export function subscriptionPriceId(tier: SubscriptionTier): string | null {
  if (tier === 'essential') return SUBSCRIPTION_PRICE_ID;
  const priceId = process.env.PADDLE_PRO_PRICE_ID?.trim() ||
    (process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? LIVE_PRO_PRICE_ID : null);
  if (!priceId || !/^pri_[a-z0-9]+$/i.test(priceId) || priceId === SUBSCRIPTION_PRICE_ID || priceId === CREDIT_PRICE_ID) return null;
  return priceId;
}

export function subscriptionTierForPrice(priceId: unknown): SubscriptionTier | null {
  if (priceId === SUBSCRIPTION_PRICE_ID) return 'essential';
  return typeof priceId === 'string' && priceId === subscriptionPriceId('pro') ? 'pro' : null;
}

export function hasCurrentSubscription(profile: { paddle_status?: string | null; paddle_subscription_id?: string | null }) {
  return !!profile.paddle_subscription_id?.startsWith('sub_') &&
    ['active', 'paused', 'past_due', 'trialing'].includes(profile.paddle_status ?? '');
}

export function paymentEntitlement(items: { price?: { id?: string } | null; quantity: number }[]) {
  if (!items.length) throw new Error('No purchased items.');
  let credits = 0;
  let plan: 'credit' | 'subscription' = 'credit';
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) throw new Error('Invalid quantity.');
    if (item.price?.id === CREDIT_PRICE_ID) credits += item.quantity;
    else if (subscriptionTierForPrice(item.price?.id) && item.quantity === 1 && plan !== 'subscription') {
      credits += SUBSCRIPTION_AUDIT_CREDITS;
      plan = 'subscription';
    }
    else throw new Error('Unrecognized price.');
  }
  return { credits, plan };
}

export function isUnpaidTrial(profile: { is_trial: boolean; paddle_subscription_id?: string | null; paddle_status?: string | null }) {
  return profile.is_trial && (!profile.paddle_subscription_id?.startsWith('sub_') || profile.paddle_status === 'trialing');
}

export function startsFreePaddleTrial(transaction: {
  origin: string;
  details?: { totals?: { grandTotal?: string } | null } | null;
  items: { price?: { id?: string; trialPeriod?: unknown } | null }[];
}) {
  return ['web', 'api'].includes(transaction.origin) && transaction.details?.totals?.grandTotal === '0' &&
    transaction.items.some(item => subscriptionTierForPrice(item.price?.id) && !!item.price?.trialPeriod);
}
