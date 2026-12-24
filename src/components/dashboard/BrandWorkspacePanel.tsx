'use client';

import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Building2, ExternalLink, Pencil } from 'lucide-react';
import { readBrandId, type Brand } from '@/src/lib/brand-workspace';
import { SUBSCRIPTION_PLANS } from '@/src/lib/payment-policy';
import { BrandForm } from './BrandForm';
import { useBrandWorkspace } from './BrandWorkspaceProvider';

const statusLabels: Record<Brand['status'], string> = {
  pending: 'Payment pending', inactive: 'Inactive', active: 'Active', trialing: 'Trial',
  past_due: 'Past due', paused: 'Paused', canceled: 'Canceled',
};

function BrandCard({ brand, edit, manage, demo }: { brand: Brand; edit: () => void; manage: () => void; demo: boolean }) {
  const { details } = brand;
  const model = { online: 'Online', physical: 'Physical retail', both: 'Online and physical retail' }[details.salesModel];
  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-7" aria-label="Selected brand">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="rounded-xl bg-orange-500/10 p-2.5 text-orange-400"><Building2 size={22} aria-hidden="true" /></div>
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-bold text-white">{details.name}</h1>
            <p className="mt-1 text-sm text-zinc-300">{brand.tier ? SUBSCRIPTION_PLANS[brand.tier].title : 'Free trial'} · {statusLabels[brand.status]}</p>
          </div>
        </div>
        <button type="button" onClick={edit} className="inline-flex items-center gap-2 rounded-full border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-200 hover:border-orange-400"><Pencil size={15} /> Edit brand</button>
      </div>
      <dl className="mt-5 grid gap-x-7 gap-y-4 border-t border-zinc-800 pt-5 text-sm sm:grid-cols-2">
        <div><dt className="mb-1 text-zinc-400">Product categories</dt><dd className="break-words text-zinc-100">{details.categories.join(', ')}</dd></div>
        <div><dt className="mb-1 text-zinc-400">Primary market</dt><dd className="break-words text-zinc-100">{details.market}</dd></div>
        <div><dt className="mb-1 text-zinc-400">Website</dt><dd><a href={details.website} target="_blank" rel="noreferrer" className="break-all text-orange-300 underline">{details.website}</a></dd></div>
        <div><dt className="mb-1 text-zinc-400">Sales model</dt><dd className="text-zinc-100">{model}</dd></div>
        {(details.sellsOnWebsite || details.marketplaces.length > 0) && <div><dt className="mb-1 text-zinc-400">Online channels</dt><dd className="break-words text-zinc-100">{[...(details.sellsOnWebsite ? ['Own website'] : []), ...details.marketplaces].join(', ')}</dd></div>}
        {details.locations.length > 0 && <div><dt className="mb-1 text-zinc-400">Physical channels</dt><dd className="break-words text-zinc-100">{details.locations.join(', ')}</dd></div>}
        {brand.tier === 'pro' && details.assets.length > 0 && (
          <div className="sm:col-span-2"><dt className="mb-1 text-zinc-400">Digital assets</dt><dd className="flex flex-wrap gap-x-4 gap-y-2">
            {details.assets.map((asset, index) => <a key={index} href={asset.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all text-orange-300 underline">{asset.label} <ExternalLink size={13} /></a>)}
          </dd></div>
        )}
      </dl>
      {brand.tier === 'pro' && !!details.products?.length && <Link href={demo ? '/workspace-preview?view=products' : '/dashboard/my-products?view=brand-catalog'}
        className="mt-5 inline-block text-sm text-orange-300 underline">My Products · {details.products.length} in the brand catalog</Link>}
      {brand.canManage && !brand.primary && <button className="mt-5 text-sm font-semibold text-orange-400 underline" type="button" onClick={manage}>Manage subscription</button>}
    </section>
  );
}

function BrandPaymentStatus({ id }: { id: string }) {
  const workspace = useBrandWorkspace();
  const [trying, setTrying] = useState(true);
  const check = useEffectEvent(async () => {
    const state = await workspace?.reload();
    if (state?.brands.some(brand => brand.id === id && brand.selectable)) {
      await workspace?.select(id);
      workspace?.setPaymentId(null);
      window.history.replaceState(null, '', '/dashboard');
    }
  });
  useEffect(() => {
    if (!trying) return;
    const refresh = () => { void check().catch(() => {}); };
    const first = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 3500);
    const timeout = window.setTimeout(() => setTrying(false), 32_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); window.clearTimeout(timeout); };
  }, [trying]);
  return <div role="status" className="rounded-2xl border border-orange-500/25 bg-orange-500/10 p-4 text-sm text-orange-200">
    {trying ? 'Waiting for Paddle to confirm the brand payment.' : 'Payment is still pending. This brand will be available after Paddle confirms its first payment.'}
    {!trying && <button type="button" className="ml-3 font-bold underline" onClick={() => setTrying(true)}>Check again</button>}
  </div>;
}

export default function BrandWorkspacePanel({ children }: { children?: ReactNode }) {
  const workspace = useBrandWorkspace();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const restoreCheckout = useEffectEvent(() => {
    const id = readBrandId(new URLSearchParams(window.location.search).get('brandPayment'));
    if (id) workspace?.setPaymentId(id);
  });
  useEffect(() => { restoreCheckout(); }, []);

  const state = workspace?.state;
  if (!workspace || !state) return <>
    <p role="status" className="mx-auto mt-6 max-w-5xl px-6 text-sm text-zinc-400">Brand details are temporarily unavailable.</p>
    {children}
  </>;

  const selected = state.brands.find(brand => brand.id === state.selectedId);
  const primary = !state.brands.some(brand => brand.primary);
  const unfinished = state.brands.find(brand => brand.canResumeCheckout);
  const unpaid = state.brands.filter(brand => !brand.primary && !brand.selectable && brand.canManage);
  const editor = workspace.editor ?? (primary && state.canStart ? 'new' : null);

  function run(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    void action().catch(cause => setError(cause instanceof Error ? cause.message : 'Please try again.')).finally(() => setBusy(false));
  }

  return <>
    <div className="mx-auto max-w-5xl space-y-4 px-4 pt-7 sm:px-8">
      {workspace.paymentId && <BrandPaymentStatus key={workspace.paymentId} id={workspace.paymentId} />}
      {(error || workspace.checkoutError) && <p role="alert" className="rounded-xl border border-red-800 p-3 text-sm text-red-300">{error || workspace.checkoutError}</p>}
      {editor ? (
        <BrandForm key={typeof editor === 'object' ? editor.id : editor} brand={typeof editor === 'object' ? editor : undefined}
          primary={typeof editor === 'object' ? editor.primary : primary} firstTier={state.firstTier}
          onClose={primary ? undefined : () => workspace.setEditor(null)}
          onSave={(details, tier) => workspace.save(details, typeof editor === 'object' ? editor.primary : primary, tier, typeof editor === 'object' ? editor.id : undefined)} />
      ) : selected ? <BrandCard brand={selected} demo={workspace.demo} edit={() => workspace.setEditor(selected)} manage={() => run(() => workspace.manage(selected.id))} /> : (
        <section className="rounded-3xl border border-zinc-800 bg-zinc-900/50 p-6">
          <h1 className="text-xl font-bold text-white">Set up your first brand</h1>
          <p className="mt-2 text-sm text-zinc-400">Choose a plan to open your brand workspace.</p>
          <Link href="/subscribe" className="mt-4 inline-block rounded-full bg-orange-500 px-5 py-2 text-sm font-bold text-black">Choose a plan</Link>
        </section>
      )}
      {unfinished && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 p-4 text-sm">
          <div><p className="font-semibold text-white">{unfinished.details.name}</p><p className="text-zinc-400">{unfinished.tier && SUBSCRIPTION_PLANS[unfinished.tier].title} · Payment pending</p></div>
          <div className="flex gap-3">
            <button className="text-zinc-300 underline" type="button" onClick={() => workspace.setEditor(unfinished)}>Edit details</button>
            <button disabled={busy} className="font-semibold text-orange-400 underline" type="button" onClick={() => run(() => workspace.checkout(unfinished.id))}>{workspace.demo ? 'Simulate payment' : 'Resume checkout'}</button>
          </div>
        </section>
      )}
      {unpaid.map(brand => (
        <section key={brand.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 p-4 text-sm">
          <div><p className="font-semibold text-white">{brand.details.name}</p><p className="text-zinc-400">{statusLabels[brand.status]} · First payment pending</p></div>
          <button disabled={busy} type="button" className="font-semibold text-orange-400 underline" onClick={() => run(() => workspace.manage(brand.id))}>Manage subscription</button>
        </section>
      ))}
    </div>
    {(selected || !state.canStart) && children}
  </>;
}
