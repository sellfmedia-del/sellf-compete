import { Environment, Paddle } from '@paddle/paddle-node-sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { subscriptionTierForPrice } from './payment-policy';
import { AccessError } from './server-access';

type SubscriptionProfile = {
  paddle_subscription_id: string | null;
  paddle_customer_id: string | null;
  paddle_status: string | null;
  paddle_event_at: string | null;
};

export function paddleClient() {
  return new Paddle(process.env.PADDLE_API_KEY!, {
    environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? Environment.production : Environment.sandbox,
  });
}

export async function getLinkedSubscription(paddle: Paddle, subscriptionId: string, customerId: string | null) {
  const subscription = await paddle.subscriptions.get(subscriptionId).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'not_found') {
      throw new AccessError('Paddle could not find the subscription linked to this account. Contact support to verify the link.', 409, 'PADDLE_LINK_MISSING');
    }
    throw error;
  });
  if (subscription.id !== subscriptionId || (customerId && subscription.customerId !== customerId) ||
      !subscription.items.some(item => subscriptionTierForPrice(item.price.id))) {
    throw new AccessError('This account’s Paddle subscription could not be verified. Please contact support.', 409, 'PADDLE_LINK_MISMATCH');
  }
  return subscription;
}

export async function reconcileSubscription(admin: SupabaseClient, userId: string, profile: SubscriptionProfile, paddle: Paddle) {
  if (!profile.paddle_subscription_id?.startsWith('sub_')) return null;
  const subscription = await getLinkedSubscription(paddle, profile.paddle_subscription_id, profile.paddle_customer_id);
  if (profile.paddle_status === subscription.status && profile.paddle_customer_id === subscription.customerId) return subscription;

  let update = admin.from('profiles').update({
    paddle_status: subscription.status,
    paddle_customer_id: subscription.customerId,
    updated_at: new Date().toISOString(),
  }).eq('id', userId).eq('paddle_subscription_id', subscription.id);
  update = profile.paddle_status ? update.eq('paddle_status', profile.paddle_status) : update.is('paddle_status', null);
  update = profile.paddle_event_at ? update.eq('paddle_event_at', profile.paddle_event_at) : update.is('paddle_event_at', null);
  const { data, error } = await update.select('id').maybeSingle();
  if (error || !data) throw new AccessError('The subscription status is being updated. Please try again.', 409, 'PADDLE_SYNC_CONFLICT');
  return subscription;
}

export async function recordPaddleTrial(admin: SupabaseClient, input: { userId: string; subscriptionId: string; customerId: string; occurredAt: string }) {
  const { data, error } = await admin.from('profiles')
    .select('paddle_subscription_id,paddle_customer_id,paddle_status,paddle_event_at').eq('id', input.userId).single();
  if (error || !data) throw new Error('Trial profile could not be loaded.');
  const profile: SubscriptionProfile = data;
  const eventTime = Date.parse(input.occurredAt);
  if (!Number.isFinite(eventTime)) throw new Error('Invalid trial event time.');
  if (profile.paddle_event_at && Date.parse(profile.paddle_event_at) >= eventTime) return;
  if (profile.paddle_customer_id && profile.paddle_customer_id !== input.customerId) throw new Error('Trial customer does not match the profile.');
  if (profile.paddle_subscription_id && profile.paddle_subscription_id !== input.subscriptionId &&
      profile.paddle_status !== 'canceled' && profile.paddle_status !== 'inactive') {
    throw new Error('Another subscription is already linked to the profile.');
  }
  if (profile.paddle_subscription_id === input.subscriptionId && profile.paddle_status === 'active') return;

  let update = admin.from('profiles').update({
    paddle_subscription_id: input.subscriptionId,
    paddle_customer_id: input.customerId,
    paddle_status: 'trialing',
    paddle_event_at: input.occurredAt,
    updated_at: new Date().toISOString(),
  }).eq('id', input.userId);
  update = profile.paddle_event_at ? update.eq('paddle_event_at', profile.paddle_event_at) : update.is('paddle_event_at', null);
  update = profile.paddle_subscription_id ? update.eq('paddle_subscription_id', profile.paddle_subscription_id) : update.is('paddle_subscription_id', null);
  const { data: saved, error: saveError } = await update.select('id').maybeSingle();
  if (saveError || !saved) throw new Error('Trial subscription could not be linked.');
}
