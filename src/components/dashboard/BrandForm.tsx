'use client';

import { useState, type FormEvent } from 'react';
import { Building2, Plus, X } from 'lucide-react';
import SubscriptionPlanPicker from '@/src/components/SubscriptionPlanPicker';
import { hasOnlineSales, hasPhysicalSales, parseBrandDetails, type Brand, type BrandDetails, type SalesModel } from '@/src/lib/brand-workspace';
import type { SubscriptionTier } from '@/src/lib/payment-policy';
import BrandCatalogFields from './BrandCatalogFields';
import BrandLocationFields from './BrandLocationFields';
import { BRAND_MARKETS, findBrandMarket, findMarketplaceName } from '@/src/lib/brand-market-options';

const field = 'mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white outline-none focus:border-orange-400';
const splitEntries = (value: string, separator: RegExp) => value.split(separator).map(line => line.trim()).filter(Boolean);
type ChannelChoices = Pick<BrandDetails, 'marketplaces' | 'locations'>;
const emptyChoices: ChannelChoices = { marketplaces: [], locations: [] };

export function BrandForm({ brand, primary, firstTier, onSave, onClose }: {
  brand?: Brand;
  primary: boolean;
  firstTier: SubscriptionTier | null;
  onSave: (details: BrandDetails, tier: SubscriptionTier | null) => Promise<void>;
  onClose?: () => void;
}) {
  const existing = brand?.details;
  const [sales, setSales] = useState<SalesModel>(existing?.salesModel ?? 'online');
  const savedMarket = findBrandMarket(existing?.market ?? '')?.label ?? existing?.market ?? '';
  const [market, setMarket] = useState(savedMarket);
  const [choices, setChoices] = useState<Record<string, ChannelChoices>>(() => existing ? {
    [savedMarket]: {
      marketplaces: [...new Set(existing.marketplaces.map(name => findMarketplaceName(savedMarket, name) ?? name))],
      locations: existing.locations,
    },
  } : {});
  const [ownSite, setOwnSite] = useState(existing?.sellsOnWebsite ?? false);
  const [tier, setTier] = useState<SubscriptionTier>('essential');
  const [assets, setAssets] = useState(existing?.assets.length ? existing.assets : [{ label: '', url: '' }]);
  const [products, setProducts] = useState(existing?.products ?? []);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const activeTier = brand ? brand.tier : primary ? firstTier : tier;
  const channels = choices[market] ?? emptyChoices;
  const marketplaces = findBrandMarket(market)?.marketplaces ?? [];
  const savedMarketplaces = channels.marketplaces.filter(name => !marketplaces.some(option => option.name === name));

  function updateChannels(update: Partial<ChannelChoices>) {
    setChoices(current => ({ ...current, [market]: { ...(current[market] ?? emptyChoices), ...update } }));
  }

  function toggleMarketplace(name: string, checked: boolean) {
    updateChannels({ marketplaces: checked ? [...channels.marketplaces, name] : channels.marketplaces.filter(item => item !== name) });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (importing || saving) return;
    setError('');
    setSaving(true);
    const values = new FormData(event.currentTarget);
    try {
      const details = parseBrandDetails({
        name: values.get('name'),
        categories: splitEntries(String(values.get('categories') ?? ''), /[\n,]/),
        market,
        website: values.get('website'),
        salesModel: sales,
        sellsOnWebsite: ownSite,
        marketplaces: channels.marketplaces,
        locations: channels.locations,
        assets: assets.filter(asset => asset.label.trim() || asset.url.trim()),
        products,
      }, activeTier, existing);
      await onSave(details, activeTier);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the brand.');
    } finally { setSaving(false); }
  }

  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-8">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <Building2 className="mb-2 text-orange-400" aria-hidden="true" size={24} />
          <h1 className="text-2xl font-bold text-white">{brand ? 'Edit brand' : primary ? 'Set up your first brand' : 'Add a brand'}</h1>
          {!brand && <p className="mt-2 text-sm text-zinc-400">{primary ? 'This brand uses your existing plan or free trial.' : 'Each additional brand has its own monthly subscription.'}</p>}
        </div>
        {onClose && <button aria-label="Close brand form" type="button" className="p-2 text-zinc-400 hover:text-white" onClick={onClose}><X size={20} /></button>}
      </div>
      <form onSubmit={submit} className="space-y-5">
        {!primary && !brand && <SubscriptionPlanPicker value={tier} onChange={setTier} disabled={saving} />}
        <fieldset className="grid gap-4 sm:grid-cols-2" disabled={saving}>
          <label className="text-sm text-zinc-200">Brand name<input className={field} name="name" required maxLength={120} defaultValue={existing?.name} /></label>
          <label className="text-sm text-zinc-200">Primary market
            <select className={field} name="market" required value={market} onChange={event => setMarket(event.target.value)}>
              <option value="">Choose a country</option>
              {savedMarket && !findBrandMarket(savedMarket) && <option value={savedMarket}>{savedMarket} (saved)</option>}
              {BRAND_MARKETS.map(({ code, label }) => <option key={code} value={label}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm text-zinc-200">Product categories<textarea className={field} rows={2} name="categories" required placeholder="Separate each category with a comma or a new line" defaultValue={existing?.categories.join('\n')} /></label>
          <label className="text-sm text-zinc-200">Website<input className={field} name="website" type="url" required maxLength={500} placeholder="https://example.com" defaultValue={existing?.website} /></label>
          <label className="text-sm text-zinc-200 sm:col-span-2">Sales model<select className={field} value={sales} onChange={event => setSales(event.target.value as SalesModel)}>
            <option value="online">Online</option><option value="physical">Physical retail</option><option value="both">Online and physical retail</option>
          </select></label>
          {hasOnlineSales(sales) && (
            <div className="space-y-3 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" className="accent-orange-500" checked={ownSite} onChange={event => setOwnSite(event.target.checked)} /> We sell through our own website</label>
              <fieldset className="min-w-0">
                <legend className="mb-2 text-sm text-zinc-200">Online marketplaces</legend>
                {marketplaces.length || savedMarketplaces.length ? (
                  <div className="flex flex-wrap gap-2">
                    {marketplaces.map(({ name, pilot }) => (
                      <label key={name} className="flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2 text-sm text-zinc-200 has-checked:border-orange-500/70">
                        <input type="checkbox" className="accent-orange-500" checked={channels.marketplaces.includes(name)} onChange={event => toggleMarketplace(name, event.target.checked)} />
                        {name}{pilot && <span className="text-xs text-zinc-400">Pilot</span>}
                      </label>
                    ))}
                    {savedMarketplaces.map(name => (
                      <label key={name} className="flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2 text-sm text-zinc-200">
                        <input type="checkbox" className="accent-orange-500" checked onChange={() => toggleMarketplace(name, false)} />
                        {name}<span className="text-xs text-zinc-400">Saved</span>
                      </label>
                    ))}
                  </div>
                ) : <p className="text-xs text-zinc-400">Choose a supported primary market to see its marketplaces.</p>}
              </fieldset>
            </div>
          )}
          {hasPhysicalSales(sales) && <BrandLocationFields key={market} market={market} locations={channels.locations}
            onChange={locations => updateChannels({ locations })} fieldClass={field} />}
          {activeTier === 'pro' && (
            <div className="space-y-3 sm:col-span-2">
              <p className="text-sm font-medium text-zinc-200">Digital assets <span className="font-normal text-zinc-400">(optional)</span></p>
              {assets.map((asset, index) => (
                <div key={index} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input aria-label={`Asset name ${index + 1}`} className={field} value={asset.label} placeholder="Şikayetvar or Google Business Profile" onChange={event => setAssets(current => current.map((value, i) => i === index ? { ...value, label: event.target.value } : value))} />
                  <input aria-label={`Asset link ${index + 1}`} className={`${field} col-start-1 row-start-2 sm:col-start-2 sm:row-start-1`} type="url" value={asset.url} placeholder="https://..." onChange={event => setAssets(current => current.map((value, i) => i === index ? { ...value, url: event.target.value } : value))} />
                  <button type="button" aria-label={`Remove asset ${index + 1}`} className="col-start-2 row-start-1 p-2 text-zinc-400 hover:text-white sm:col-start-3" onClick={() => setAssets(current => current.filter((_, i) => i !== index))}><X size={16} /></button>
                </div>
              ))}
              {assets.length < 15 && <button type="button" className="inline-flex items-center gap-2 text-sm font-semibold text-orange-400" onClick={() => setAssets(current => [...current, { label: '', url: '' }])}><Plus size={15} /> Add link</button>}
              <BrandCatalogFields products={products} onChange={setProducts} onImportingChange={setImporting} />
            </div>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={saving || importing} className="rounded-full bg-orange-500 px-5 py-2.5 text-sm font-bold text-black hover:bg-orange-400 disabled:opacity-50">
          {saving ? 'Saving…' : primary || brand ? 'Save brand' : 'Save and continue to payment'}
        </button>
      </form>
    </section>
  );
}
