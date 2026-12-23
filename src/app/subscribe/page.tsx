import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/src/utils/supabase/server';
import { hasCurrentSubscription, readSubscriptionTier, subscriptionPriceId } from '@/src/lib/payment-policy';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import PlanCheckout from './PlanCheckout';

export default async function SubscribePage({ searchParams }: {
  searchParams: Promise<{ plan?: string | string[]; status?: string | string[] }>;
}) {
  if (previewIsReadOnly()) redirect('/how-it-works');
  const params = await searchParams;
  const requestedPlan = readSubscriptionTier(params.plan);
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect(requestedPlan ? `/login?plan=${requestedPlan}` : '/login');
  const initialPlan = requestedPlan ?? readSubscriptionTier(user.user_metadata.signup_plan) ?? 'essential';
  if (!user.email_confirmed_at) redirect(`/verify?plan=${initialPlan}`);
  const { data: profile, error } = await client.from('profiles')
    .select('paddle_status,paddle_subscription_id')
    .eq('id', user.id)
    .maybeSingle();
  if (profile && hasCurrentSubscription(profile)) {
    redirect(profile.paddle_status === 'active' || profile.paddle_status === 'trialing' ? '/dashboard' : '/dashboard/account');
  }

  return (
    <main className="min-h-screen bg-[#0a0a0a] px-4 py-12 text-zinc-100 sm:px-6">
      <div className="mx-auto max-w-lg">
        <Link href="/" className="text-2xl font-black uppercase italic tracking-tight text-white">
          Sellf<span className="text-orange-500">Compete</span>
        </Link>
        <section className="mt-6 rounded-[2rem] border border-zinc-800 bg-zinc-900/50 p-6 sm:p-8">
          {error || !profile
            ? <>
                <h1 className="text-xl font-bold">Subscription details are unavailable</h1>
                <p className="mt-2 text-sm text-zinc-400">Try again to continue with your selected plan.</p>
                <Link className="mt-4 inline-block text-orange-400 underline" href={`/subscribe?plan=${initialPlan}`}>Try again</Link>
              </>
            : <PlanCheckout
                initialPlan={initialPlan}
                processing={params.status === 'processing'}
                planAvailable={{ essential: !!subscriptionPriceId('essential'), pro: !!subscriptionPriceId('pro') }}
              />}
        </section>
      </div>
    </main>
  );
}
