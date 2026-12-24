import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { previewIsReadOnly } from './lib/preview-safety';
import { readSubscriptionTier } from './lib/payment-policy';

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (previewIsReadOnly()) {
    if (path === '/api/checkout' && request.method === 'GET') return NextResponse.next();
    if (path.startsWith('/api/')) return NextResponse.json({ error: 'This preview uses demonstration data.', code: 'PREVIEW_READ_ONLY' }, { status: 403 });
    return NextResponse.redirect(new URL('/how-it-works', request.url));
  }

  const dashboard = path === '/dashboard' || path.startsWith('/dashboard/');
  const accountEntry = path === '/login' || path === '/register';
  if (!dashboard && !accountEntry) return NextResponse.next();

  const response = NextResponse.next({ request });
  const redirect = (destination: string) => {
    const result = NextResponse.redirect(new URL(destination, request.url));
    for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
    return result;
  };
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies) {
        for (const { name, value, options } of cookies) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  if (dashboard && !user) return redirect('/login');
  const signupPlan = readSubscriptionTier(user?.user_metadata.signup_plan);
  if (accountEntry && user) {
    const plan = readSubscriptionTier(request.nextUrl.searchParams.get('plan')) ?? signupPlan;
    return redirect(plan ? `/subscribe?plan=${plan}` : path === '/register' ? '/dashboard/account' : '/dashboard');
  }
  if (path === '/dashboard' && user && signupPlan) {
    const { data: profile } = await supabase.from('profiles').select('paddle_subscription_id').eq('id', user.id).maybeSingle();
    if (!profile?.paddle_subscription_id) return redirect(`/subscribe?plan=${signupPlan}`);
  }
  const brandCatalog = path === '/dashboard/my-products' && request.nextUrl.searchParams.get('view') === 'brand-catalog';
  if (user && !brandCatalog && (path.startsWith('/dashboard/my-products') || path.startsWith('/dashboard/arena'))) {
    const { data: profile } = await supabase.from('profiles').select('paddle_status').eq('id', user.id).single();
    if (profile?.paddle_status !== 'active') return redirect('/dashboard/account');
  }
  return response;
}

export const config = {
  matcher: ['/dashboard/:path*', '/login', '/register', '/subscribe', '/trial-signup', '/verify', '/forgot-password', '/update-password', '/api/:path*'],
};
