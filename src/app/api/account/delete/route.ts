import { NextResponse } from 'next/server';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { getLinkedSubscription, paddleClient } from '@/src/lib/paddle-subscription';

export async function DELETE(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const admin = adminClient();
    const { data: profile, error: lookupError } = await admin.from('profiles').select('paddle_subscription_id,paddle_status,paddle_customer_id').eq('id', user.id).single();
    if (lookupError || !profile) throw new Error('Account profile unavailable.');

    const { data: brands, error: brandError } = await admin.from('compete_brands')
      .select('billing_status,checkout_transaction_id,checkout_claim_id,paddle_subscription_id').eq('user_id', user.id).eq('is_primary', false);
    if (brandError) throw brandError;
    if (brands.some(brand => brand.paddle_subscription_id && brand.billing_status !== 'canceled')) {
      throw new AccessError('Cancel your additional brand subscriptions before deleting your account.', 409, 'BRAND_SUBSCRIPTIONS_ACTIVE');
    }
    for (const brand of brands) {
      if (brand.checkout_claim_id) throw new AccessError('A brand checkout is being opened. Please try again later.', 409, 'BRAND_CHECKOUT_PENDING');
      if (brand.billing_status !== 'pending' || !brand.checkout_transaction_id) continue;
      const paddle = paddleClient();
      const checkout = await paddle.transactions.get(brand.checkout_transaction_id);
      if (checkout.status === 'draft' || checkout.status === 'ready') {
        await paddle.transactions.update(checkout.id, { status: 'canceled' });
      } else if (checkout.status !== 'canceled') {
        throw new AccessError('A brand payment is being processed. Please try again later.', 409, 'BRAND_CHECKOUT_PENDING');
      }
    }

    const subscriptionId = profile.paddle_subscription_id;
    const mayBeBilled = ['active', 'paused', 'past_due', 'trialing'].includes(profile.paddle_status);
    if (typeof subscriptionId === 'string' && subscriptionId.startsWith('sub_')) {
      const paddle = paddleClient();
      try {
        const subscription = await getLinkedSubscription(paddle, subscriptionId, profile.paddle_customer_id);
        if (subscription.status !== 'canceled') await paddle.subscriptions.cancel(subscriptionId, { effectiveFrom: 'immediately' });
      } catch (error) {
        if (error instanceof AccessError) throw error;
        return NextResponse.json({ error: 'Subscription cancellation could not be confirmed. Your account is still available.' }, { status: 502 });
      }
    } else if (mayBeBilled) {
      return NextResponse.json({ error: 'We could not confirm the subscription linked to this account. Please contact support before deleting it.' }, { status: 409 });
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AccessError ? error.message : 'Account deletion could not be completed.' }, { status: error instanceof AccessError ? error.status : 503 });
  }
}
