import { NextResponse } from 'next/server';
import { isUnpaidTrial, readSubscriptionTier, SUBSCRIPTION_PLANS, subscriptionPriceId } from '@/src/lib/payment-policy';
import { checkoutAuthorization } from '@/src/lib/checkout-authorization';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import { paddleClient, reconcileSubscription } from '@/src/lib/paddle-subscription';

export async function GET(request: Request) {
  if (previewIsReadOnly()) return NextResponse.json({ readOnly: true, enabled: false });
  const transaction = new URL(request.url).searchParams.get('transaction');
  if (!transaction) return NextResponse.json({ readOnly: false, enabled: !!process.env.PADDLE_WEBHOOK_SECRET });
  if (!/^txn_[a-z0-9]+$/i.test(transaction)) return NextResponse.json({ error: 'Invalid transaction.' }, { status: 400 });
  try {
    const { user } = await authenticatedClient(request);
    const { data, error } = await adminClient().from('credit_transactions').select('external_reference').eq('external_reference', transaction).eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    return NextResponse.json({ confirmed: !!data });
  } catch (error) {
    return NextResponse.json({ error: 'Payment status unavailable.' }, { status: error instanceof AccessError ? error.status : 503 });
  }
}

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    if (!user.email_confirmed_at || !user.email) throw new AccessError('Verify your email before using checkout.', 403, 'EMAIL_UNVERIFIED');
    const { plan } = await request.json();
    const tier = readSubscriptionTier(plan);
    if (!tier && plan !== 'credit' && plan !== 'subscription' && plan !== 'manage' && plan !== 'sync') return NextResponse.json({ error: 'Invalid plan.' }, { status: 400 });
    const admin = adminClient();
    const { data: profile, error } = await admin.from('profiles').select('is_trial,paddle_status,paddle_customer_id,paddle_subscription_id,paddle_event_at').eq('id', user.id).single();
    if (error || !profile) throw new Error('Profile unavailable.');
    const paddle = plan === 'manage' || (plan !== 'credit' && profile.paddle_subscription_id) ? paddleClient() : null;
    const subscription = paddle ? await reconcileSubscription(admin, user.id, profile, paddle) : null;
    const status = subscription?.status ?? profile.paddle_status;
    if (plan === 'sync') return NextResponse.json({ status, trial: isUnpaidTrial({ ...profile, paddle_status: status }) });
    if (plan === 'manage' && paddle) {
      const customerId = subscription?.customerId ?? profile.paddle_customer_id;
      if (!customerId) return NextResponse.json({ error: 'No Paddle subscription was found for your account.' }, { status: 404 });
      const portal = await paddle.customerPortalSessions.create(customerId, subscription ? [subscription.id] : []);
      return NextResponse.json({ url: portal.urls.general.overview });
    }
    if (plan === 'credit' && isUnpaidTrial(profile)) return NextResponse.json({ error: 'Select a subscription to continue after your free trial.' }, { status: 409 });
    if ((tier || plan === 'subscription') && ['active', 'paused', 'past_due', 'trialing'].includes(status ?? '')) return NextResponse.json({ error: 'Manage your existing subscription through Paddle.' }, { status: 409 });
    const secret = process.env.PADDLE_WEBHOOK_SECRET;
    if (!secret) throw new Error('Checkout unavailable.');
    if (!tier) return NextResponse.json({ customData: checkoutAuthorization(user.id, plan, secret), email: user.email });

    const priceId = subscriptionPriceId(tier);
    if (!priceId) throw new AccessError('This plan is temporarily unavailable. Please try again later.', 503, 'PLAN_UNAVAILABLE');
    const price = await (paddle ?? paddleClient()).prices.get(priceId);
    if (price.id !== priceId || price.status !== 'active' || price.unitPrice.currencyCode !== 'USD' ||
        price.unitPrice.amount !== String(SUBSCRIPTION_PLANS[tier].monthlyPrice * 100) ||
        price.billingCycle?.interval !== 'month' || price.billingCycle.frequency !== 1) {
      throw new AccessError('This plan is temporarily unavailable. Please try again later.', 503, 'PLAN_UNAVAILABLE');
    }
    return NextResponse.json({ priceId, customData: checkoutAuthorization(user.id, tier, secret), email: user.email });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AccessError ? error.message : 'Checkout is temporarily unavailable.' }, { status: error instanceof AccessError ? error.status : 503 });
  }
}
