import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import Navbar from '@/src/components/Navbar';
import { SUBSCRIPTION_AUDIT_CREDITS, SUBSCRIPTION_PLANS } from '@/src/lib/payment-policy';

export const metadata: Metadata = {
  title: 'Pricing — SellfCompete',
  description: 'Compare Essential at $22 per month and Pro at $49 per month. Each SellfCompete subscription covers one brand.',
  openGraph: {
    title: 'SellfCompete Pricing — Essential and Pro',
    description: 'Competitor research for e-commerce brands and agencies. Choose Essential at $22 per month or Pro at $49 per month.',
    url: 'https://www.sellfcompete.com/pricing',
    siteName: 'SellfCompete',
    type: 'website',
  },
};

const included = [
  SUBSCRIPTION_AUDIT_CREDITS + ' Audit credits per month',
  'Competitor pricing and customer sentiment analysis',
  'Saved reports and Word export',
];

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[#0a0a0a] text-zinc-100 selection:bg-orange-500 selection:text-black">
      <Navbar />
      <main className="mx-auto max-w-5xl px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
        <header className="mb-10 space-y-3 text-center sm:mb-14">
          <h1 className="text-4xl font-black tracking-tight sm:text-6xl">SellfCompete pricing</h1>
          <p className="text-base text-zinc-400">Choose a monthly subscription for one brand.</p>
        </header>
        <div className="grid gap-5 md:grid-cols-2">
          {(['essential', 'pro'] as const).map(tier => {
            const plan = SUBSCRIPTION_PLANS[tier];
            const features = tier === 'pro'
              ? [...included, '10% off Sellf Media services for the subscribed brand', 'Priority support']
              : included;
            return (
              <section key={tier} className={'flex flex-col rounded-[2rem] border p-6 sm:p-8 ' + (tier === 'pro' ? 'border-orange-500/50 bg-orange-500/5' : 'border-zinc-800 bg-zinc-900/50')}>
                <h2 className="text-2xl font-bold text-white">{plan.title}</h2>
                <p className="mt-4 flex items-baseline gap-2">
                  <span className="text-5xl font-black tracking-tight">{'$'}{plan.monthlyPrice}</span>
                  <span className="text-sm text-zinc-400">/ month per brand</span>
                </p>
                <ul className="mb-8 mt-6 flex-1 space-y-3">
                  {features.map(feature => (
                    <li key={feature} className="flex items-start gap-3 text-sm leading-relaxed text-zinc-200">
                      <Check className="mt-0.5 shrink-0 text-orange-400" size={16} aria-hidden="true" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
                <Link href={'/register?plan=' + tier} className={'flex items-center justify-center gap-2 rounded-full px-5 py-3 font-bold text-black ' + (tier === 'pro' ? 'bg-orange-500 hover:bg-orange-400' : 'bg-white hover:bg-zinc-200')}>
                  Choose {plan.title} <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </section>
            );
          })}
        </div>
        <div className="mt-7 flex flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-white">Additional Audit credits</h2>
            <p className="mt-1 text-sm text-zinc-400">Buy extra credits as needed.</p>
          </div>
          <p className="font-bold text-white">$1.90 <span className="text-sm font-normal text-zinc-400">per credit</span></p>
        </div>
        <p className="mt-6 text-center text-sm text-zinc-400">
          Try 3 Audits over 7 days. <Link href="/trial-signup" className="font-semibold text-orange-400 underline underline-offset-4">Start free trial</Link>
        </p>
      </main>
    </div>
  );
}
