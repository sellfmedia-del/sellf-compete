import { NextResponse } from 'next/server';
import { createClient } from '@/src/utils/supabase/server';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import { activateTrial } from '@/src/lib/trial-activation';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const redirect = (path: string) => NextResponse.redirect(new URL(path, url.origin));
  if (previewIsReadOnly()) return redirect('/how-it-works');
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  const destination = url.searchParams.get('next');
  const isRecovery = type === 'recovery' || destination === '/update-password';
  const expiredLink = isRecovery ? '/forgot-password?status=expired' : '/verify?status=expired';
  if (!code && !(tokenHash && (type === 'email' || type === 'signup' || type === 'recovery'))) return redirect(expiredLink);

  const client = await createClient();
  const { data, error } = code
    ? await client.auth.exchangeCodeForSession(code)
    : await client.auth.verifyOtp({ token_hash: tokenHash!, type: type as 'email' | 'signup' | 'recovery' });
  if (error || !data.user) return redirect(expiredLink);
  if (isRecovery) return redirect('/update-password');
  if (data.user.user_metadata.trial_requested === true) {
    try { await activateTrial(data.user); }
    catch { return redirect('/trial-signup?finish=1'); }
    return redirect('/dashboard');
  }
  return redirect('/dashboard/account');
}
