// Dosya Yolu: src/app/(auth)/trial-signup/page.tsx
'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, Mail, Lock, User, Building2, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { createClient } from '@/src/utils/supabase/client';
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_HINT } from '@/src/lib/password-policy';
import { readTrialDetails, TRIAL_DETAILS_MESSAGE, TRIAL_DETAILS_REQUIRED, TRIAL_NAME_MAX_LENGTH, type TrialDetails } from '@/src/lib/trial-details';

export default function TrialSignupPage() {
  return <Suspense><TrialSignupForm /></Suspense>;
}

function TrialSignupForm() {
  const completing = useSearchParams().get('finish') === '1';
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [awaitingVerification, setAwaitingVerification] = useState(false);
  const [needsDetails, setNeedsDetails] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const router = useRouter();
  const supabase = createClient();

  async function finishTrial(details?: TrialDetails) {
    const response = await fetch('/api/trial/activate', {
      method: 'POST',
      ...(details && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(details) }),
    });
    if (!response.ok) {
      const data = await response.json();
      if (data.code === TRIAL_DETAILS_REQUIRED) setNeedsDetails(true);
      setError(data.error || 'Could not start your trial.');
      return;
    }
    setSuccess(true);
    router.replace('/dashboard');
    router.refresh();
  }

  const handleTrialSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    const details = readTrialDetails({ full_name: fullName, company_name: companyName });
    if ((!completing || needsDetails) && !details) {
      setError(TRIAL_DETAILS_MESSAGE);
      return;
    }
    if (!completing && password.length < MIN_PASSWORD_LENGTH) {
      setError(PASSWORD_LENGTH_HINT);
      return;
    }
    setIsLoading(true);
    setError(null);

    try {
      if (completing) {
        await finishTrial(needsDetails ? details ?? undefined : undefined);
        return;
      }
      // 1. Standart Supabase auth kaydı — kredi kartı YOK, Paddle checkout tetiklenmiyor
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${location.origin}/api/auth/callback`,
          data: { ...details, trial_requested: true },
        },
      });

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      if (!data.user) {
        setError('Something went wrong. Please try again.');
        return;
      }

      if (!data.session) {
        setAwaitingVerification(true);
        setSuccess(true);
        return; // Email verification is required before authenticated activation.
      }

      await finishTrial();
    } catch {
      setError('An unexpected error occurred during signup.');
    } finally {
      setIsLoading(false);
    }
  };

  if (completing) return (
    <main className="min-h-screen grid place-items-center bg-zinc-950 text-white p-6">
      <form onSubmit={handleTrialSignup} className="space-y-4 max-w-md">
        <h1 className="text-2xl font-bold">Complete your SellfCompete trial</h1>
        {error && <p role="alert" className="text-red-400">{error}</p>}
        {needsDetails && (
          <fieldset disabled={isLoading} className="space-y-4">
            <div className="space-y-1">
              <label htmlFor="trial-finish-name" className="block text-sm font-semibold">Full Name</label>
              <input id="trial-finish-name" type="text" autoComplete="name" maxLength={TRIAL_NAME_MAX_LENGTH} required
                value={fullName} onChange={(event) => setFullName(event.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-black p-3" />
            </div>
            <div className="space-y-1">
              <label htmlFor="trial-finish-company" className="block text-sm font-semibold">Company / Brand Name</label>
              <input id="trial-finish-company" type="text" autoComplete="organization" maxLength={TRIAL_NAME_MAX_LENGTH} required
                value={companyName} onChange={(event) => setCompanyName(event.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-black p-3" />
            </div>
          </fieldset>
        )}
        <button type="submit" disabled={isLoading} className="bg-orange-500 text-black rounded-full p-4 font-bold">{isLoading ? 'Starting trial…' : 'Start my trial'}</button>
        <p><Link href="/dashboard" className="text-zinc-400 underline">Go to your dashboard</Link></p>
      </form>
    </main>
  );

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-zinc-100 flex items-center justify-center p-6 font-sans">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-orange-500/5 rounded-full blur-[120px]"></div>
      </div>

      <div className="w-full max-w-md relative z-10">
        <div className="text-center mb-10">
          <Link href="/" className="text-2xl font-black tracking-tighter text-white uppercase italic">
            SELLF<span className="text-orange-500">COMPETE</span>
          </Link>
          <p className="text-zinc-500 text-sm mt-3 font-medium uppercase tracking-widest">
            7-Day Free Trial — No Card Required
          </p>
        </div>

        <div className="bg-zinc-900/40 backdrop-blur-2xl border border-zinc-800 rounded-[2.5rem] p-10 shadow-2xl">
          {success ? (
            <div className="text-center py-8 space-y-4 animate-in zoom-in-95 duration-500">
              <div className="w-20 h-20 bg-green-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 size={40} className="text-green-500" />
              </div>
              <h2 className="text-xl font-black uppercase tracking-tight text-white">{awaitingVerification ? 'Verify your email' : 'Trial Activated'}</h2>
              <p className="text-sm text-zinc-400 font-medium">{awaitingVerification ? 'Open the link in your inbox to verify your email and start your 7-day trial.' : '3 free audits are ready for you. Redirecting to your dashboard...'}</p>
              {awaitingVerification ? <Link href="/login" className="inline-block mt-4 text-orange-400">Go to sign in</Link> : <Loader2 className="animate-spin mx-auto text-orange-500 mt-4" size={24} />}
            </div>
          ) : (
            <form onSubmit={handleTrialSignup} className="space-y-5">
              {error && (
                <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl flex items-start gap-3 animate-in fade-in">
                  <AlertCircle size={18} className="text-red-500 shrink-0 mt-0.5" />
                  <p role="alert" className="text-xs font-bold text-red-500 leading-relaxed">{error}</p>
                </div>
              )}

              <div className="space-y-2">
                <label htmlFor="trial-name" className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500 ml-4">Full Name</label>
                <div className="relative group">
                  <User className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-orange-500 transition-colors" size={18} />
                  <input
                    id="trial-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    maxLength={TRIAL_NAME_MAX_LENGTH}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    disabled={isLoading}
                    placeholder="Jane Doe"
                    className="w-full bg-black/50 border border-zinc-800 rounded-2xl py-4 pl-12 pr-4 text-sm focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="trial-company" className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500 ml-4">Company / Brand Name</label>
                <div className="relative group">
                  <Building2 className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-orange-500 transition-colors" size={18} />
                  <input
                    id="trial-company"
                    name="organization"
                    type="text"
                    autoComplete="organization"
                    maxLength={TRIAL_NAME_MAX_LENGTH}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    required
                    disabled={isLoading}
                    placeholder="Acme Inc."
                    className="w-full bg-black/50 border border-zinc-800 rounded-2xl py-4 pl-12 pr-4 text-sm focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="trial-email" className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500 ml-4">Business Email</label>
                <div className="relative group">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-orange-500 transition-colors" size={18} />
                  <input
                    id="trial-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={isLoading}
                    placeholder="name@company.com"
                    className="w-full bg-black/50 border border-zinc-800 rounded-2xl py-4 pl-12 pr-4 text-sm focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="trial-password" className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500 ml-4">Password</label>
                <div className="relative group">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-orange-500 transition-colors" size={18} />
                  <input
                    id="trial-password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={MIN_PASSWORD_LENGTH}
                    aria-describedby="trial-password-hint"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={isLoading}
                    className="w-full bg-black/50 border border-zinc-800 rounded-2xl py-4 pl-12 pr-4 text-sm focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 disabled:opacity-50"
                  />
                </div>
                <p id="trial-password-hint" className="ml-4 text-xs text-zinc-400">{PASSWORD_LENGTH_HINT}</p>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading || !email || !password || !fullName || !companyName}
                  className="w-full bg-orange-500 text-black py-4 rounded-full font-black hover:bg-orange-400 transition-all flex items-center justify-center gap-2 group text-sm uppercase italic tracking-tight shadow-xl shadow-orange-500/10 disabled:opacity-50 disabled:bg-zinc-800 disabled:text-zinc-500"
                >
                  {isLoading ? (
                    <Loader2 className="animate-spin" size={20} />
                  ) : (
                    <>Start Free Trial <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" /></>
                  )}
                </button>
                <p className="text-center text-[10px] text-zinc-600 font-medium mt-4">
                  3 free audits · No credit card · 7 days
                </p>
              </div>
            </form>
          )}

          {!success && (
            <div className="mt-8 pt-8 border-t border-zinc-800 text-center text-xs">
              <p className="text-zinc-500 font-medium uppercase tracking-widest">
                Ready for full access?{' '}
                <Link href="/register" className="text-white hover:text-orange-500 transition-colors font-bold underline underline-offset-4 decoration-orange-500">Subscribe here</Link>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
