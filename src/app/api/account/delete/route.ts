import { NextResponse } from 'next/server';
import { Environment, Paddle } from '@paddle/paddle-node-sdk';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';

export async function DELETE(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const admin = adminClient();
    const { data: profile, error: lookupError } = await admin.from('profiles').select('paddle_subscription_id,paddle_status').eq('id', user.id).single();
    if (lookupError || !profile) throw new Error('Account profile unavailable.');

    const subscriptionId = profile.paddle_subscription_id;
    const mayBeBilled = ['active', 'paused', 'past_due', 'trialing'].includes(profile.paddle_status);
    if (typeof subscriptionId === 'string' && subscriptionId.startsWith('sub_')) {
      const paddle = new Paddle(process.env.PADDLE_API_KEY!, { environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? Environment.production : Environment.sandbox });
      try {
        const subscription = await paddle.subscriptions.get(subscriptionId);
        if (subscription.status !== 'canceled') await paddle.subscriptions.cancel(subscriptionId, { effectiveFrom: 'immediately' });
      } catch {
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
