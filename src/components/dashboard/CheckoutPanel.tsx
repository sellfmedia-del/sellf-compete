'use client';
import { useId, useRef, useState, useEffect } from 'react';
import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { CREDIT_PRICE_ID, SUBSCRIPTION_PRICE_ID } from '@/src/lib/payment-policy';

export default function CheckoutPanel({ onConfirmed }: { onConfirmed?: () => void }) {
  const frameClass = `compete-checkout-${useId().replace(/[^a-z0-9]/gi, '')}`;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [hasCheckout, setHasCheckout] = useState(false);
  const instance = useRef<Paddle | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearInterval(timer.current); instance.current?.Checkout.close(); }; }, []);

  const openCheckout = async (plan: 'credit' | 'subscription') => {
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan }) });
      const { email, customData, error } = await response.json();
      if (!response.ok) throw new Error(error || 'Checkout is unavailable.');
      const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
      if (!token) throw new Error('Checkout is temporarily unavailable. Please try again later.');
      const paddle = await initializePaddle({
        token, environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
        eventCallback: event => {
          if (!mounted.current) return;
          if (event.name === 'checkout.closed') { setHasCheckout(false); setBusy(false); return; }
          if (event.name !== 'checkout.completed') return;
          const transaction = event.data?.transaction_id;
          setMessage('Payment received. Waiting for your balance to be confirmed…');
          let checks = 0;
          clearInterval(timer.current);
          timer.current = setInterval(async () => {
            checks++;
            let confirmed = false;
            try {
              if (transaction) {
                const status = await fetch(`/api/checkout?transaction=${encodeURIComponent(transaction)}`, { cache: 'no-store' });
                confirmed = status.ok && (await status.json()).confirmed === true;
              }
            } catch { /* Poll again during a transient failure. */ }
            if (!mounted.current) return;
            if (confirmed) {
              clearInterval(timer.current); setMessage('Your balance is confirmed. You can continue.'); setBusy(false); setHasCheckout(false); onConfirmed?.();
            } else if (checks >= 15) {
              clearInterval(timer.current); setMessage('Payment confirmation is still processing. Please check your account shortly before paying again.'); setBusy(false);
            }
          }, 2000);
        },
      });
      if (!paddle) throw new Error('Checkout could not be loaded.');
      if (!mounted.current) return;
      instance.current = paddle;
      setHasCheckout(true);
      paddle.Checkout.open({
        items: [{ priceId: plan === 'subscription' ? SUBSCRIPTION_PRICE_ID : CREDIT_PRICE_ID, quantity: 1 }],
        customer: { email }, customData,
        settings: { displayMode: 'inline', theme: 'dark', variant: 'one-page', frameTarget: frameClass, frameInitialHeight: 450, frameStyle: 'width:100%;min-width:312px;background-color:transparent;border:none;' },
      });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Checkout is unavailable.'); setBusy(false); }
  };
  const manageBilling = async () => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: 'manage' }) });
      const { url, error } = await response.json();
      if (!response.ok || !url) throw new Error(error || 'Billing is temporarily unavailable.');
      window.location.assign(url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Billing is temporarily unavailable.');
      setBusy(false);
    }
  };
  return <section aria-label="Subscription and credits" className="space-y-4">
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <button type="button" onClick={() => openCheckout('credit')} disabled={busy} className="text-left rounded-2xl border border-zinc-700 p-4 hover:border-orange-500 disabled:opacity-50"><span className="block font-bold">Add 1 credit</span><span className="block text-xs text-zinc-400 mt-2">For an additional audit or update</span></button>
      <button type="button" onClick={() => openCheckout('subscription')} disabled={busy} className="text-left rounded-2xl border border-orange-500/50 bg-orange-500/10 p-4 hover:border-orange-500 disabled:opacity-50"><span className="block font-bold text-orange-400">Pro subscription</span><span className="block text-xs text-zinc-400 mt-2">5 credits per month · Arena access</span></button>
    </div>
    <button type="button" onClick={manageBilling} disabled={busy} className="text-xs text-zinc-400 underline disabled:opacity-50">Manage billing via Paddle</button>
    {hasCheckout && <p className="text-xs text-zinc-400">Review the price, billing interval and taxes in the secure checkout below before confirming.</p>}
    <div className={frameClass} />
    {message && <p role="status" className="text-sm text-orange-300 leading-relaxed">{message}</p>}
    {busy && <button type="button" onClick={() => { instance.current?.Checkout.close(); clearInterval(timer.current); setBusy(false); setHasCheckout(false); }} className="text-xs text-zinc-400 underline">Close checkout</button>}
  </section>;
}
