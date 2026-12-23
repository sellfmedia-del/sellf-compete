'use client';

import { Suspense, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { createClient } from '@/src/utils/supabase/client';
import { readSubscriptionTier } from '@/src/lib/payment-policy';

const deliveryUnavailable = 'Verification email is temporarily unavailable. Please try again.';

export default function VerifyPage() {
  return <Suspense><VerificationHelp /></Suspense>;
}

function VerificationHelp() {
  const params = useSearchParams();
  const expired = params.get('status') === 'expired';
  const plan = readSubscriptionTier(params.get('plan'));
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  async function resend(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setMessage('');
    try {
      const { error } = await createClient().auth.resend({ type: 'signup', email, options: { emailRedirectTo: `${location.origin}/api/auth/callback` } });
      if (error?.status === 429) {
        setMessage('Too many requests. Please try again later.');
      } else if (isAuthRetryableFetchError(error) || (error?.status ?? 0) >= 500) {
        setMessage(deliveryUnavailable);
      } else {
        setMessage('If your account is eligible, you’ll receive a new verification link.');
      }
    } catch {
      setMessage(deliveryUnavailable);
    } finally {
      setSending(false);
    }
  }
  return (
    <main className="min-h-screen grid place-items-center bg-zinc-950 text-white p-6">
      <section className="max-w-md w-full rounded-3xl border border-zinc-800 p-6 sm:p-10 space-y-5">
        <h1 className="text-2xl font-bold">Verify your email</h1>
        <p className="text-sm text-zinc-400">{expired ? 'This link has expired or was opened in a different browser. Request a fresh link and open it in the browser you signed up with.' : 'Open the verification link we sent to your email.'}</p>
        <form onSubmit={resend} className="space-y-3">
          <label htmlFor="verify-email" className="text-sm font-semibold">Email address</label>
          <input id="verify-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className="block w-full rounded-xl border border-zinc-700 bg-black p-3" />
          <button type="submit" disabled={sending} className="rounded-full bg-orange-500 px-5 py-3 font-bold text-black disabled:opacity-50">{sending ? 'Sending…' : 'Resend verification link'}</button>
        </form>
        {message && <p role="status" className="text-sm text-zinc-300">{message}</p>}
        <Link href={plan ? `/login?plan=${plan}` : '/login'} className="text-sm text-orange-400 underline">Back to sign in</Link>
      </section>
    </main>
  );
}
