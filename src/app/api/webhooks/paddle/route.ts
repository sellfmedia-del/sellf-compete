import { NextResponse } from 'next/server';
import { Environment, LogLevel, Paddle } from '@paddle/paddle-node-sdk';
import { adminClient } from '@/src/lib/server-access';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import { verifiesCheckout } from '@/src/lib/checkout-authorization';
import { CREDIT_PRICE_ID, paymentEntitlement, startsFreePaddleTrial, subscriptionTierForPrice } from '@/src/lib/payment-policy';
import { recordPaddleTrial } from '@/src/lib/paddle-subscription';

export async function POST(request: Request) {
  if (previewIsReadOnly()) return NextResponse.json({ error: 'Preview is read-only.' }, { status: 503 });
  const signature = request.headers.get('paddle-signature');
  if (!signature || !process.env.PADDLE_WEBHOOK_SECRET) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 });
  const paddle = new Paddle(process.env.PADDLE_API_KEY!, { environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? Environment.production : Environment.sandbox, logLevel: LogLevel.error });
  let event;
  try { event = await paddle.webhooks.unmarshal(await request.text(), process.env.PADDLE_WEBHOOK_SECRET, signature); }
  catch { return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 }); }
  try {
    const admin = adminClient();
    if (event.eventType === 'transaction.completed') {
      const transaction = event.data;
      if (transaction.origin === 'subscription_payment_method_change') return NextResponse.json({ status: 'ignored' });
      const custom = transaction.customData;
      const tier = transaction.items.map(item => subscriptionTierForPrice(item.price?.id)).find(value => value !== null);
      const recognizedProduct = !!tier || transaction.items.some(item => item.price?.id === CREDIT_PRICE_ID);
      if (custom?.app !== 'sellfcompete' && !recognizedProduct) return NextResponse.json({ status: 'ignored' });
      const entitlement = paymentEntitlement(transaction.items);
      if (entitlement.plan === 'subscription' && !transaction.subscriptionId) throw new Error('Missing subscription ID.');
      let userId: string | undefined;
      if (custom?.app === 'sellfcompete' && typeof custom.userId === 'string' &&
          (verifiesCheckout(custom, tier ?? 'credit', event.occurredAt, process.env.PADDLE_WEBHOOK_SECRET) ||
           (tier === 'essential' && verifiesCheckout(custom, 'subscription', event.occurredAt, process.env.PADDLE_WEBHOOK_SECRET)))) {
        userId = custom.userId;
      } else if (transaction.subscriptionId) {
        // Paddle can carry old checkout metadata into renewal transactions.
        const { data: profile, error } = await admin.from('profiles').select('id,paddle_customer_id').eq('paddle_subscription_id', transaction.subscriptionId).maybeSingle();
        if (error) throw error;
        if (profile && (!profile.paddle_customer_id || profile.paddle_customer_id === transaction.customerId)) userId = profile.id;
      }
      if (!userId) throw new Error('Payment ownership requires reconciliation.');
      if (transaction.subscriptionId && startsFreePaddleTrial(transaction)) {
        if (!transaction.customerId) throw new Error('Trial customer ID is missing.');
        await recordPaddleTrial(admin, { userId, subscriptionId: transaction.subscriptionId, customerId: transaction.customerId, occurredAt: event.occurredAt });
        return NextResponse.json({ status: 'trialing' });
      }
      const { error } = await admin.rpc('apply_compete_payment', {
        p_user_id: userId, p_transaction_id: transaction.id, p_credits: entitlement.credits,
        p_plan: entitlement.plan, p_price_paid: Number(transaction.details?.totals?.grandTotal || '0') / 100,
        p_subscription_id: transaction.subscriptionId, p_customer_id: transaction.customerId, p_occurred_at: event.occurredAt,
      });
      if (error) throw new Error('Payment could not be recorded.');
    } else if (event.eventType === 'subscription.updated' || event.eventType === 'subscription.trialing' || event.eventType === 'subscription.canceled' || event.eventType === 'subscription.paused' || event.eventType === 'subscription.past_due' || event.eventType === 'subscription.resumed' || event.eventType === 'subscription.activated') {
      const { error } = await admin.rpc('apply_compete_subscription_status', { p_subscription_id: event.data.id, p_status: event.data.status, p_occurred_at: event.occurredAt });
      if (error) throw new Error('Subscription status could not be recorded.');
    }
    return NextResponse.json({ status: 'success' });
  } catch {
    console.error('[Paddle] Verified event could not be applied', { eventId: event.eventId });
    return NextResponse.json({ error: 'Webhook processing is temporarily unavailable.' }, { status: 500 });
  }
}
