'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckoutEventNames, initializePaddle } from '@paddle/paddle-js';
import { readChannelSelection, type ChannelSelection } from '@/src/lib/channel-selection';
import { button } from './WeeklyProductReport';

type Intent = { requestId: string; transaction?: string; channels?: ChannelSelection };
type Status = 'idle' | 'running' | 'checkout' | 'payment' | 'purchase' | 'demo-checkout';
const api = '/api/product-reports';

function delay(ms: number) {
  return new Promise<void>(resolve => window.setTimeout(resolve, ms));
}

export default function RunProductReport({ brandId, productKey, demo, demoReady, onSaved, channels }: {
  brandId: string; productKey: string; demo: boolean; demoReady?: boolean; channels: ChannelSelection | null; onSaved: () => void;
}) {
  const [intent, setIntent] = useState<Intent | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  const [demoCredit, setDemoCredit] = useState(1);
  const busy = useRef(false);
  const key = 'product-report:' + brandId + ':' + productKey;

  useEffect(() => {
    if (demo) return;
    const restore = window.setTimeout(() => {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (stored && typeof stored.requestId === 'string') setIntent(stored);
      } catch { /* The current attempt can still work without session storage. */ }
    }, 0);
    return () => window.clearTimeout(restore);
  }, [demo, key]);

  function remember(value: Intent | null) {
    setIntent(value);
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch { /* Keep the current request ID in memory if storage is blocked. */ }
  }

  function post(action: 'run' | 'checkout', requestId: string, selection?: ChannelSelection) {
    return fetch(api, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandId, product: productKey, action, requestId, channels:selection }),
    });
  }

  async function run(next: Intent) {
    if (busy.current) return;
    if (demo) {
      if (!demoReady) {
        setFeedback({ error: true, message: 'Preview could not verify the five required rivals. No credit was used for this run.' });
        return;
      }
      if (!demoCredit) { setStatus('purchase'); return; }
      setDemoCredit(0);
      onSaved();
      setFeedback({ error: false, message: 'Demo report saved. One demo credit used.' });
      return;
    }
    busy.current = true;
    remember(next);
    setFeedback(null);
    setStatus(next.transaction ? 'payment' : 'running');
    try {
      if (next.transaction) {
        let confirmed = false;
        for (let attempt = 0; attempt < 10; attempt++) {
          if (attempt) await delay(1400);
          const response = await fetch('/api/checkout?transaction=' + encodeURIComponent(next.transaction), { cache: 'no-store' });
          if (!response.ok) throw new Error('Payment status is temporarily unavailable. Check payment and continue.');
          if ((await response.json()).confirmed) { confirmed = true; break; }
        }
        if (!confirmed) throw new Error('Waiting for Paddle to confirm payment. Check payment and continue.');
        // Recover an interrupted report run without reopening a paid checkout.
        remember({ requestId: next.requestId, channels:next.channels });
        setStatus('running');
      }

      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt) await delay(1600);
        const response = await post('run', next.requestId, next.channels);
        const result = await response.json();
        if (response.status === 202) continue;
        if (response.ok && ['ready', 'observation', 'observed_today'].includes(result.status)) {
          remember(null);
          onSaved();
          const messages = {
            ready: 'Report saved. One Audit credit used.',
            observation: 'First verified observation saved. No credit used. Run again on a later day to compare.',
            observed_today: 'Today’s observation is already saved. Run again on a later day to compare. No credit used.',
          };
          setFeedback({ error: false, message: messages[result.status as keyof typeof messages] });
          return;
        }
        if (result.code === 'CREDITS_EXHAUSTED') {
          remember(null);
          setStatus('purchase');
          setFeedback({ error: false, message: 'Add one Audit credit to run this report.' });
          return;
        }
        if (['REPORT_FAILED', 'REPORT_BUSY', 'TRACKED_PRO_REQUIRED', 'PRODUCT_NOT_FOUND', 'OBSERVATION_LIMIT'].includes(result.code)) remember(null);
        throw new Error(result.error || 'The report could not be confirmed. Check the result.');
      }
      throw new Error('The report is still running. Check its status shortly.');
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error ? error.message : 'The report is temporarily unavailable.' });
    } finally {
      busy.current = false;
      setStatus(value => value === 'purchase' ? value : 'idle');
    }
  }

  async function checkout() {
    if (busy.current) return;
    if (demo) { setStatus('demo-checkout'); return; }
    busy.current = true;
    setFeedback(null);
    setStatus('checkout');
    const requestId = crypto.randomUUID();
    const selection = channels ?? undefined;
    try {
      const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
      if (!token) throw new Error('Checkout is temporarily unavailable.');
      const response = await post('checkout', requestId);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Checkout is temporarily unavailable.');
      let finished = false;
      const paddle = await initializePaddle({
        token,
        environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
        eventCallback: event => {
          if (finished) return;
          if (event.name === CheckoutEventNames.CHECKOUT_COMPLETED) {
            finished = true;
            const transaction = event.data?.transaction_id;
            busy.current = false;
            paddle?.Checkout.close();
            if (transaction) void run({ requestId, transaction, channels:selection });
            else {
              remember({ requestId });
              setStatus('idle');
              setFeedback({ error: true, message: 'Wait for the credit to appear in your balance, then continue the report.' });
            }
          } else if (event.name === CheckoutEventNames.CHECKOUT_CLOSED || event.name === CheckoutEventNames.CHECKOUT_ERROR) {
            finished = true;
            busy.current = false;
            setStatus('purchase');
            if (event.name === CheckoutEventNames.CHECKOUT_ERROR) setFeedback({ error: true, message: 'Checkout could not open.' });
          }
        },
      });
      if (!paddle) throw new Error('Checkout is temporarily unavailable.');
      paddle.Checkout.open({
        items: [{ priceId: result.priceId, quantity: 1 }],
        customer: { email: result.email },
        customData: result.customData,
        settings: { allowLogout: false, showAddDiscounts: false },
      });
    } catch (error) {
      busy.current = false;
      setStatus('purchase');
      setFeedback({ error: true, message: error instanceof Error ? error.message : 'Checkout is temporarily unavailable.' });
    }
  }

  const working = status === 'running' || status === 'checkout' || status === 'payment';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <button type="button" className={button + ' border-orange-500/70 bg-orange-500/10'} disabled={working || (!intent && !!channels && !readChannelSelection(channels))}
          onClick={() => void run(intent ?? { requestId: crypto.randomUUID(), channels: channels ?? undefined })}>
          {status === 'running' ? 'Running report…' : status === 'payment' ? 'Confirming payment…' :
            intent?.transaction ? 'Check payment and continue' : intent ? 'Check report status' : 'Run report now'}
        </button>
        {status === 'purchase' && <button type="button" className={button} disabled={!!channels && !readChannelSelection(channels)} onClick={() => void checkout()}>Buy 1 credit and run · $1.90</button>}
        {status === 'demo-checkout' && (
          <button type="button" className={button} onClick={() => {
            onSaved();
            setStatus('idle');
            setFeedback({ error: false, message: 'Demo payment confirmed and report saved.' });
          }}>Confirm demo checkout</button>
        )}
      </div>
      {status === 'idle' && !feedback && <p className="text-xs text-zinc-400">First observation is free. A saved comparison uses 1 Audit credit.</p>}
      {status === 'checkout' && <p role="status" className="text-xs text-zinc-400">Complete payment in Paddle to run the report.</p>}
      {status === 'purchase' && <p className="text-xs text-zinc-400">Applicable taxes are shown at checkout. The credit stays in your balance if the report cannot be saved.</p>}
      {status === 'demo-checkout' && <p className="text-xs text-zinc-400">Preview checkout simulation.</p>}
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-xs text-red-300' : 'text-xs text-orange-300'}>{feedback.message}</p>}
    </div>
  );
}
