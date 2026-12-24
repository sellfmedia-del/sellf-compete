'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { findAuditMarket } from '@/src/lib/audit-markets';
import type { BrandProduct } from '@/src/lib/brand-catalog';
import {
  DEFAULT_WEEKLY_SECTIONS, WEEKLY_SECTIONS, WEEKLY_TRACKING_LIMIT,
  type WeeklyReportEntry, type WeeklySection, type WeeklySetting, type WeeklyState,
} from '@/src/lib/weekly-competition';

const labelStyle = 'text-sm text-zinc-300';
const selectStyle = 'w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white';
const buttonStyle = 'rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40';

function formatMoney(amount: number | null, currency: string | null) {
  return amount === null || !currency ? 'Unavailable' :
    new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount);
}

function ReportDetails({ entry }: { entry: WeeklyReportEntry }) {
  const report = entry.report;
  const includes = (section: WeeklySection) => entry.sections.includes(section);
  if (entry.status !== 'ready' || !report) return null;
  const observed = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }).format(new Date(report.observedAt));
  const market = findAuditMarket(report.market)?.label;
  return (
    <details className="rounded-xl border border-zinc-800 px-3 py-2">
      <summary className="cursor-pointer py-1 text-sm text-orange-300">Week of {entry.week_start}{market && ' · ' + market}</summary>
      <div className="space-y-5 py-3 text-sm text-zinc-300">
        <p className="text-xs text-zinc-400">Observed {observed}</p>
        {includes('competitors') && (
          <div className="space-y-2">
            <h4 className="font-semibold text-white">Published offers</h4>
            <ul className="divide-y divide-zinc-800">
              {[report.product, ...report.competitors].map(item => (
                <li key={item.url} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <a href={item.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 break-all text-orange-300 underline">
                    {item.name} <ExternalLink size={13} aria-hidden="true" />
                  </a>
                  <span>{formatMoney(item.price, item.currency)} · {item.availability ?? 'Stock unavailable'}</span>
                </li>
              ))}
            </ul>
            {!report.competitors.length && <p className="text-xs text-zinc-400">No comparable product offers were verified this week.</p>}
          </div>
        )}
        {includes('changes') && (
          <div className="space-y-2">
            <h4 className="font-semibold text-white">Changes</h4>
            {report.changes.length ? <ul className="space-y-2">{report.changes.map((change, index) => (
              <li key={index}>
                <span className="font-medium">{change.name}</span>
                {change.price && <p>{formatMoney(change.price.previous, change.price.currency)} → {formatMoney(change.price.current, change.price.currency)}</p>}
                {change.availability && <p>{change.availability.previous} → {change.availability.current}</p>}
                {change.reviewCount !== null && <p>Review count change {change.reviewCount > 0 ? '+' : ''}{change.reviewCount}</p>}
              </li>
            ))}</ul> : <p>{report.previousAt ? 'No change was verified in comparable observations.' : 'This report is the baseline for the next comparison.'}</p>}
          </div>
        )}
        {includes('reviews') && (
          <div className="space-y-2">
            <h4 className="font-semibold text-white">Customer feedback</h4>
            <ul className="space-y-2">{[report.product, ...report.competitors].map(item => (
              <li key={item.url}>
                <span className="font-medium">{item.name}</span>
                <p>{item.rating === null ? 'Rating unavailable' : item.rating + '/5'} · {item.reviewCount === null ? 'Review count unavailable' : item.reviewCount + ' ratings or reviews'}</p>
                {!!item.themes.length && <p>Recurring themes · {item.themes.join(', ')}</p>}
              </li>
            ))}</ul>
          </div>
        )}
        {includes('actions') && (
          <div className="space-y-2">
            <h4 className="font-semibold text-white">Priority actions</h4>
            {report.actions.length ? <ul className="list-inside list-disc">{report.actions.map(action => <li key={action}>{action}</li>)}</ul> : <p>No action was flagged from the verified observations.</p>}
          </div>
        )}
      </div>
    </details>
  );
}

function previewState(products: BrandProduct[]): WeeklyState {
  const product = products[0];
  const market = 'GB';
  return {
    tracked: product ? [product.url] : [],
    sections: DEFAULT_WEEKLY_SECTIONS,
    budgetFull: false,
    reports: product ? [{
      product_url: product.url, week_start: '2026-12-21', status: 'ready', sections: DEFAULT_WEEKLY_SECTIONS,
      report: {
        market, observedAt: '2026-12-21T06:00:00Z', previousAt: null, changes: [],
        product: { name: product.name, url: product.url, price: 26, currency: 'GBP', availability: 'in stock', rating: 4.7, reviewCount: 81, themes: ['Packaging'] },
        competitors: [{ name: 'Example rival linen cover', url: 'https://example.com/rival-cover', price: 24, currency: 'GBP', availability: 'in stock', rating: 4.5, reviewCount: 64, themes: [] }],
        actions: ['Review your price and offer against lower-priced listings in the same currency.'],
      },
    }] : [],
  };
}

export default function WeeklyCompetition({ brandId, products, demo }: { brandId: string; products: BrandProduct[]; demo: boolean }) {
  const [state, setState] = useState<WeeklyState | null>(() => demo ? previewState(products) : null);
  const [draft, setDraft] = useState<WeeklySection[]>(DEFAULT_WEEKLY_SECTIONS);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/weekly-competition?brandId=' + encodeURIComponent(brandId), { signal: controller.signal, cache: 'no-store' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Weekly reports are temporarily unavailable.');
        if (!controller.signal.aborted) {
          setState(result);
          setDraft(result.sections);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load weekly reports.');
      }
    }
    void load();
    return () => controller.abort();
  }, [brandId, demo]);

  const catalog = [...new Map(products.filter(item => item.url.startsWith('https://')).map(item => [item.url, item])).values()];
  const tracked = state?.tracked ?? [];
  const choices = catalog.filter(product => !tracked.includes(product.url));

  async function save(setting: WeeklySetting) {
    if (!state || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (demo) {
        if (setting.action === 'template') setState({ ...state, sections: setting.sections });
        else setState({ ...state, tracked: setting.enabled ? [...tracked, setting.productUrl] : tracked.filter(url => url !== setting.productUrl) });
      } else {
        const response = await fetch('/api/weekly-competition', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...setting, brandId }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save weekly settings.');
        setState(result);
      }
      if (setting.action === 'track' && setting.enabled) setTarget('');
      setNotice(setting.action === 'template' ? 'Template saved for future reports.' : setting.enabled ? 'Product added to weekly tracking.' : 'Weekly tracking stopped.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save weekly settings.');
    } finally { setBusy(false); }
  }

  return (
    <section aria-labelledby="weekly-competition-title" className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="weekly-competition-title" className="text-lg font-bold text-white">Weekly competition reports</h3>
        {state && <p className="text-sm text-zinc-400">{tracked.length} / {WEEKLY_TRACKING_LIMIT} products tracked</p>}
      </div>
      <p className="text-sm text-zinc-400">Choose products to update each week with your brand template. Included in Pro without using Audit credits.</p>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-orange-300">{notice}</p>}
      {state?.budgetFull && <p role="status" className="text-sm text-amber-300">This week’s update budget is reserved. Pending products can update in the next weekly window.</p>}
      {state && (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className={labelStyle + ' flex-1 space-y-1'}>
              <span>Product to track</span>
              <select value={target} onChange={event => setTarget(event.target.value)} className={selectStyle} disabled={busy || !choices.length || tracked.length >= WEEKLY_TRACKING_LIMIT}>
                <option value="">{choices.length ? 'Choose a catalog product' : 'No additional products with an HTTPS link'}</option>
                {choices.map(product => <option key={product.url} value={product.url}>{product.name}{product.sku ? ' · ' + product.sku : ''}</option>)}
              </select>
            </label>
            <button type="button" className={buttonStyle} disabled={busy || !target || tracked.length >= WEEKLY_TRACKING_LIMIT}
              onClick={() => void save({ action: 'track', productUrl: target, enabled: true })}>Start weekly tracking</button>
          </div>
          <details className="rounded-xl border border-zinc-800 px-3 py-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold text-white">Brand report template</summary>
            <fieldset className="space-y-2 py-3" disabled={busy}>
              {WEEKLY_SECTIONS.map(section => (
                <label key={section.id} className={labelStyle + ' flex items-start gap-2'}>
                  <input type="checkbox" className="mt-1 accent-orange-500" checked={draft.includes(section.id)} onChange={event =>
                    setDraft(values => event.target.checked ? [...values, section.id] : values.filter(value => value !== section.id))} />
                  {section.label}
                </label>
              ))}
              <button type="button" className={buttonStyle} disabled={!draft.length} onClick={() => void save({ action: 'template', sections: draft })}>Save template</button>
            </fieldset>
          </details>

          <ul className="space-y-3">
            {tracked.map(url => {
              const product = catalog.find(item => item.url === url);
              const reports = state.reports.filter(entry => entry.product_url === url);
              const mostRecent = reports[0];
              const status = !mostRecent ? 'Waiting for the first weekly update.' : mostRecent.status === 'running' ? 'Weekly update in progress.' :
                mostRecent.status === 'failed' ? 'Latest update could not verify the product. Previous reports remain available if present.' : '';
              return (
                <li key={url} className="space-y-2 rounded-xl border border-zinc-800 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h4 className="break-words text-sm font-semibold text-white">{product?.name ?? url}</h4>
                    <button type="button" className="text-xs text-zinc-400 underline hover:text-white disabled:opacity-40" disabled={busy}
                      aria-label={'Stop weekly tracking for ' + (product?.name ?? url)}
                      onClick={() => void save({ action: 'track', productUrl: url, enabled: false })}>Stop tracking</button>
                  </div>
                  {status && <p className="text-xs text-zinc-400">{status}</p>}
                  {reports.filter(entry => entry.status === 'ready').slice(0, 3).map(entry => <ReportDetails key={entry.week_start} entry={entry} />)}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {!state && !error && <p role="status" className="text-sm text-zinc-400">Loading weekly settings…</p>}
    </section>
  );
}
