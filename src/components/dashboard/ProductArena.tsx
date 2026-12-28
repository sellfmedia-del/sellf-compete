'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { ArenaSnapshotPanel } from './ArenaSnapshotPanel';
import { button, field, panel, ProductSource, shortDate } from './WeeklyProductReport';
import ChannelPreferences from './ChannelPreferences';
import { findAuditMarket } from '@/src/lib/audit-markets';
import type { ChannelSelection } from '@/src/lib/channel-selection';
import { amazonMarketplace } from '@/src/lib/input-validation';
import type { Brand } from '@/src/lib/brand-workspace';
import type { UserProduct } from '@/src/hooks/useMyProducts';

export function ArenaForm({ target, categories = [], brand, productKey, demo, onScan, title }: {
  target?: string; categories?: string[]; brand?: Brand; productKey?: string; demo: boolean; onScan: (record: UserProduct) => void; title?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const market = findAuditMarket(brand?.details.market)?.code;
  const canUseTrendyol = !market || market === 'TR';
  const [platform, setPlatform] = useState(() => target && amazonMarketplace(target) ? 'amazon'
    : canUseTrendyol && (!target || /^https?:\/\/(www\.)?trendyol\.com\//i.test(target)) ? 'trendyol' : 'website');
  const applySavedSource = useCallback((selection: ChannelSelection) => {
    if (canUseTrendyol && selection.market === 'TR' && selection.channels.includes('trendyol')) setPlatform('trendyol');
  }, [canUseTrendyol]);


  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || demo) return;
    const form = new FormData(event.currentTarget);
    const lists = (field: string) => String(form.get(field) ?? '').split(',').map(value => value.trim()).filter(Boolean);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/arena/initialize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productLink: target ?? form.get('productLink'), platform, category: form.get('category'), brandId:brand?.id,
          competitorBrands: lists('competitorBrands'), competitorProducts: lists('competitorProducts'),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Arena could not complete this scan.');
      onScan(result.data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Arena could not complete this scan.');
    } finally { setBusy(false); }
  }

  return <details className={panel}>
    <summary className="cursor-pointer text-sm font-semibold">{title ?? (target ? 'Run first Arena scan' : 'Scan a product by link')}</summary>
    <ChannelPreferences className={panel + ' mt-4'} brand={brand} productKey={productKey}
      useCase="arena" title="Arena channels" demo={demo} market={market} onSavedSelection={applySavedSource} />
    <form onSubmit={submit} className="mt-4 space-y-3">
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy || demo}>
        {!target && <label className="sm:col-span-2">Product link<input type="url" name="productLink" required maxLength={2000} className={field} /></label>}
        <label>Current scan source<select name="platform" className={field} value={platform} onChange={event => setPlatform(event.target.value)}>
          {canUseTrendyol && <option value="trendyol">Trendyol</option>}<option value="amazon">Amazon</option><option value="website">Website</option>
        </select></label>
        <label>Product category
          <input name="category" className={field} defaultValue={categories.length === 1 ? categories[0] : ''} list={target ? 'arena-categories' : undefined} required maxLength={500} />
          {target && <datalist id="arena-categories">{categories.map(category => <option key={category} value={category} />)}</datalist>}
        </label>
        <label>Competitor brands (optional)<textarea name="competitorBrands" rows={2} className={field} placeholder="Separate up to five names with commas" /></label>
        <label>Competitor product links (optional)<textarea name="competitorProducts" rows={2} className={field} placeholder="Separate up to five links with commas" /></label>
      </fieldset>
      <button type="submit" className={button} disabled={busy || demo}>{busy ? 'Running Arena scan…' : 'Run scan · 1 Audit credit'}</button>
      {demo && <p className="text-sm text-zinc-400">Paid scans are disabled in this preview.</p>}
      {message && <p role="alert" className="text-sm text-red-300">{message}</p>}
    </form>
  </details>;
}

export default function ProductArena({ records, canScan, brand, productKey, demo, replaceProduct, deleteProduct }: {
  records: UserProduct[]; canScan: boolean; brand?: Brand; productKey?: string; demo: boolean; replaceProduct: (product: UserProduct) => void;
  deleteProduct: (id: string) => Promise<void>;
}) {
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scans = records.flatMap(record => [
    { snapshot: record.latest_data, key: record.id, date: record.latest_data?.observed_at || record.updated_at, record },
    ...(Array.isArray(record.historical_data) ? record.historical_data : []).map((snapshot, index) => ({
      snapshot, key: record.id + ':' + index,
      date: snapshot?.observed_at || (snapshot as { archived_at?: string } | null)?.archived_at || '', record,
    })),
  ]).filter(scan => !!scan.snapshot?.my_product)
    .sort((a, b) => b.date.localeCompare(a.date));
  const primary = records[0];
  const selected = scans.find(scan => scan.key === selection) ?? scans[0];

  async function update() {
    if (!primary || busy || !canScan || demo) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/arena/update', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: primary.id, brandId:brand?.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The Arena scan could not be updated.');
      replaceProduct(result.data);
      setSelection('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Arena scan could not be updated.');
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!primary || demo || busy || !window.confirm('Delete the latest Arena record and its saved scans? Weekly reports will remain available.')) return;
    setBusy(true);
    setError('');
    try { await deleteProduct(primary.id); setSelection(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The Arena record could not be deleted.'); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="arena-title" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="arena-title" className="text-xl font-bold">Arena deep analysis</h2>
        <p className="text-sm text-zinc-400">Manual scans of your product, rival offers, brands and category.</p>
      </div>
      {canScan && <button className={button} type="button" onClick={update} disabled={busy || demo}>{busy ? 'Working…' : 'Refresh Arena · 1 Audit credit'}</button>}
    </div>
    {canScan && primary && primary.platform.toLowerCase() !== 'trendyol' && findAuditMarket(brand?.details.market)?.code === 'TR'
      ? <ArenaForm target={primary.product_link} categories={brand?.details.categories} brand={brand} productKey={productKey}
          demo={demo} title="Start a separate Trendyol scan" onScan={replaceProduct} />
      : canScan && <ChannelPreferences brand={brand} productKey={productKey} useCase="arena" title="Arena channels" demo={demo} />}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {selected?.snapshot ? <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm text-zinc-300">
          Arena scan
          <select className={field + ' mt-1'} value={selected.key} onChange={event => setSelection(event.target.value)}>
            {scans.map((scan, index) => <option value={scan.key} key={scan.key}>{shortDate(scan.date)} · {scan.record.category}{index === 0 ? ' · Latest' : ''}</option>)}
          </select>
        </label>
        <div className="py-2 text-sm"><ProductSource url={selected.record.product_link}>Arena product source</ProductSource></div>
      </div>
      <ArenaSnapshotPanel key={selected.key} snapshot={selected.snapshot} baseline={scans.length === 1} />
    </> : <p className="text-sm text-zinc-400">This saved Arena record has no scan results.</p>}
    {canScan && !demo && <button type="button" className="text-xs text-zinc-400 underline hover:text-red-300" disabled={busy} onClick={remove}>Delete latest Arena record</button>}
  </section>;
}
