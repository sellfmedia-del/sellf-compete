export const CREDIT_PRICE_ID = 'pri_01kr1kcpmnjsqadxa8mpd3jhnp';
export const SUBSCRIPTION_PRICE_ID = 'pri_01kr1kb3qkfnhx7cyzz6h675h3';

export function paymentEntitlement(items: { price?: { id?: string } | null; quantity: number }[]) {
  if (!items.length) throw new Error('No purchased items.');
  let credits = 0;
  let plan: 'credit' | 'subscription' = 'credit';
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) throw new Error('Invalid quantity.');
    if (item.price?.id === CREDIT_PRICE_ID) credits += item.quantity;
    else if (item.price?.id === SUBSCRIPTION_PRICE_ID && item.quantity === 1) { credits += 5; plan = 'subscription'; }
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
    transaction.items.some(item => item.price?.id === SUBSCRIPTION_PRICE_ID && !!item.price.trialPeriod);
}
