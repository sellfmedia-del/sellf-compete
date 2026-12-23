'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckoutEventNames, initializePaddle, type Paddle } from '@paddle/paddle-js';
import SubscriptionPlanPicker from '@/src/components/SubscriptionPlanPicker';
import { SUBSCRIPTION_PLANS, type SubscriptionTier } from '@/src/lib/payment-policy';

export default function PlanCheckout({ initialPlan, processing, planAvailable }: {
  initialPlan: SubscriptionTier;
  processing: boolean;
  planAvailable: Record<SubscriptionTier, boolean>;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState(initialPlan);
  const [paddle, setPaddle] = useState<Paddle>();
  const [loadingPaddle, setLoadingPaddle] = useState(!processing);
  const [opening, setOpening] = useState(false);
  const [waiting, setWaiting] = useState(processing);
  const [error, setError] = useState('');

  useEffect(() => {
    if (processing) return;
    const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
    let mounted = true;
    async function loadCheckout() {
      try {
        if (!token) throw new Error('Paddle token missing');
        const instance = await initializePaddle({
          token,
          environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
          eventCallback: (event) => {
            if (!mounted) return;
            if (event.name === CheckoutEventNames.CHECKOUT_CLOSED) setOpening(false);
            if (event.name === CheckoutEventNames.CHECKOUT_ERROR) {
              setOpening(false);
              setError('Checkout could not open. Please try again.');
            }
          },
        });
        if (!instance) throw new Error('Paddle instance missing');
        if (mounted) setPaddle(instance);
      } catch {
        if (mounted) setError('Checkout is temporarily unavailable. Reload this page to try again.');
      } finally {
        if (mounted) setLoadingPaddle(false);
      }
    }
    void loadCheckout();
    return () => { mounted = false; };
  }, [processing]);

  useEffect(() => {
    if (!waiting) return;
    const poll = window.setInterval(() => router.refresh(), 2500);
    const timeout = window.setTimeout(() => setWaiting(false), 30000);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    };
  }, [router, waiting]);

  async function openCheckout() {
    if (!paddle || opening || !planAvailable[plan]) return;
    setOpening(true);
    setError('');
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan }),
      });
      const data = await response.json();
      if (!response.ok || !data.priceId) throw new Error(data.error || 'Checkout is temporarily unavailable.');
      const successUrl = new URL('/subscribe', location.origin);
      successUrl.searchParams.set('plan', plan);
      successUrl.searchParams.set('status', 'processing');
      paddle.Checkout.open({
        items: [{ priceId: data.priceId, quantity: 1 }],
        customer: { email: data.email },
        customData: data.customData,
        settings: { successUrl: successUrl.href },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Checkout is temporarily unavailable. Please try again.');
      setOpening(false);
    }
  }

  if (processing) {
    return (
      <>
        <h1 className="text-2xl font-bold">Confirming your subscription</h1>
        <p role="status" className="mt-3 text-sm text-zinc-300">
          {waiting ? 'We’re waiting for Paddle to confirm your subscription. Your dashboard will open automatically.' : 'The subscription is still pending. You can check its status again here.'}
        </p>
        {!waiting && <button type="button" onClick={() => { setWaiting(true); router.refresh(); }} className="mt-5 rounded-full bg-orange-500 px-5 py-2 font-semibold text-black">Check status</button>}
      </>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Set up your subscription</h1>
        <p className="text-sm text-zinc-400">Your account is verified. Choose a plan and continue to Paddle checkout.</p>
      </div>
      <SubscriptionPlanPicker value={plan} onChange={setPlan} disabled={opening} />
      {!planAvailable[plan] && <p role="status" className="text-sm text-amber-300">{SUBSCRIPTION_PLANS[plan].title} checkout is temporarily unavailable.</p>}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <button type="button" disabled={!paddle || loadingPaddle || opening || !planAvailable[plan]} onClick={openCheckout}
        className="w-full rounded-full bg-orange-500 px-5 py-3 font-semibold text-black hover:bg-orange-400 disabled:bg-zinc-800 disabled:text-zinc-400">
        {opening ? 'Opening checkout…' : loadingPaddle ? 'Loading checkout…' : `Continue with ${SUBSCRIPTION_PLANS[plan].title}`}
      </button>
      <Link className="inline-block text-sm text-orange-400 underline" href="/pricing">Compare plans</Link>
    </div>
  );
}
