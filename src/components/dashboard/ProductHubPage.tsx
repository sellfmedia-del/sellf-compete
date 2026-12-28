'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import ProductArena, { ArenaForm } from './ProductArena';
import { findAuditMarket } from '@/src/lib/audit-markets';
import type { ChannelSelection } from '@/src/lib/channel-selection';
import ChannelPreferences from './ChannelPreferences';
import WeeklyProductReport, { button, money, panel, ProductSource, shortDate } from './WeeklyProductReport';
import RunProductReport from './RunProductReport';
import { previewArena, previewWeekly } from './product-hub-fixtures';
import { useMyProducts, type UserProduct } from '@/src/hooks/useMyProducts';
import { arenaCatalogMatches, catalogItems, type CatalogItem } from '@/src/lib/product-hub';
import { MIN_VERIFIED_RIVALS } from '@/src/lib/competition-evidence';
import type { Brand } from '@/src/lib/brand-workspace';
import { buildWeeklyReport, DEFAULT_WEEKLY_SECTIONS, WEEKLY_SECTIONS, WEEKLY_TRACKING_LIMIT, type WeeklyReportEntry, type WeeklySection, type WeeklySetting, type WeeklyState } from '@/src/lib/weekly-competition';

const hubPath = '/dashboard/my-products';
const previewPath = '/workspace-preview?view=products';
const emptyRecords: UserProduct[] = [];
type History = { reports: WeeklyReportEntry[]; next: number | null };

function detailUrl(base: string, brand: Brand, item: CatalogItem) {
  return base + (base.includes('?') ? '&' : '?') + new URLSearchParams({ brand: brand.id, product: item.key }).toString();
}

function ProductImage({ name, url }: { name: string; url?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex aspect-[16/10] items-center justify-center overflow-hidden bg-zinc-950">
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- Brand images load directly from their source.
        <img src={url} alt={name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain" onError={() => setFailed(true)} />
      ) : <ImageOff size={22} className="text-zinc-500" aria-label="Image unavailable" />}
    </div>
  );
}

function weeklyStatus(entries: WeeklyReportEntry[], tracked: boolean) {
  const observed = entries.find(entry => entry.status === 'ready' && entry.report?.phase);
  if (observed?.report?.phase === 'observation') return 'Observation saved · comparison pending';
  const latest = entries.find(entry => entry.source !== 'manual');
  if (latest?.status === 'failed') return 'Latest weekly update incomplete';
  if (latest?.status === 'running') return 'Update in progress';
  if (tracked && !entries.some(entry => entry.source !== 'manual' && entry.status === 'ready')) return 'Waiting for first update';
  return tracked ? 'Weekly tracking on' : 'Weekly tracking off';
}

function CatalogProductDetail({ brand, item, initialReports, isTracked, canTrack, tracking, setTracking, base, demo, sections, records, arena, arenaCanLink }: {
  brand: Brand; item: CatalogItem; initialReports: WeeklyReportEntry[]; isTracked: boolean; canTrack: boolean; tracking: boolean;
  setTracking: () => void; base: string; demo: boolean; sections: WeeklySection[]; records: UserProduct[]; arena: ReturnType<typeof useMyProducts>; arenaCanLink: boolean;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [revision, setRevision] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [oneTimeChannels, setOneTimeChannels] = useState<ChannelSelection | null>(null);
  const [tab, setTab] = useState<'weekly' | 'arena'>(brand.status === 'active' ? 'weekly' : 'arena');
  const canRead = brand.status === 'active' && brand.tier === 'pro' && item.urls.length > 0 && !item.sharedListing;
  const endpoint = '/api/weekly-competition?' + new URLSearchParams({ brandId: brand.id, product: item.key });
  const showScanForm = records.length === 0 && arena.canScan && arenaCanLink;

  useEffect(() => {
    if (demo || !canRead) return;
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load earlier weeks.');
      if (!controller.signal.aborted) setHistory(data);
    }).catch(cause => {
      if (!controller.signal.aborted) setHistoryError(cause instanceof Error ? cause.message : 'Could not load earlier weeks.');
    });
    return () => controller.abort();
  }, [canRead, endpoint, demo, revision]);

  async function loadMore() {
    if (!history?.next || loadingMore || demo) return;
    setLoadingMore(true);
    setHistoryError('');
    try {
      const response = await fetch(endpoint + '&offset=' + encodeURIComponent(history.next), { cache: 'no-store' });
      const data: History & { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load earlier weeks.');
      const reports = new Map([...history.reports, ...data.reports].map(entry => [
        entry.id ?? JSON.stringify([entry.product_url, entry.week_start]), entry,
      ]));
      setHistory({ reports: [...reports.values()], next: data.next });
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : 'Could not load earlier weeks.');
    } finally { setLoadingMore(false); }
  }

  const reports = (history?.reports ?? initialReports).filter(entry => !entry.report?.sku || entry.report.sku === item.product.sku);
  function reportSaved() {
    setHistoryError('');
    setRevision(value => value + 1);
    if (!demo) return;
    const previous = reports.find(entry => entry.status === 'ready')?.report;
    const target = previous?.product ?? {
      name: item.product.name, url: item.product.url, price: 24, currency: 'GBP',
      availability: 'in stock' as const, rating: 4.7, reviewCount: 92, themes: [],
    };
    const report = buildWeeklyReport(previous?.market ?? 'GB', {
      ...target, price: target.price === null ? null : Math.max(1, target.price - 1),
      reviewCount: (target.reviewCount ?? 0) + 2,
    }, previous?.competitors ?? [], previous);
    if (previous?.competition) {
      report.phase = 'report';
      report.competition = {
        ...previous.competition, previousOwnOffers: previous.competition.ownOffers,
        ownOffers: previous.competition.ownOffers.map(offer => offer.url === report.product.url ? report.product : offer),
      };
    }
    const manual: WeeklyReportEntry = {
      source: 'manual', id: crypto.randomUUID(), product_url: previous?.product.url ?? item.product.url,
      week_start: report.observedAt.slice(0, 10), status: 'ready', sections, report,
    };
    setHistory({ reports: [manual, ...reports], next: null });
  }
  return <>
    <Link href={base} className="inline-block text-sm text-orange-300 underline">Back to My Products</Link>
    <div className={panel + ' flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'}>
      <div className="flex min-w-0 items-center gap-4">
        <div className="w-20 shrink-0 overflow-hidden rounded-xl border border-zinc-800 sm:w-28">
          <ProductImage key={item.product.imageUrl} name={item.product.name} url={item.product.imageUrl} />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-zinc-400">{brand.details.name} · {brand.details.market}{item.product.sku && ` · SKU ${item.product.sku}`}</p>
          <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">{item.product.name}</h1>
          {item.product.url && <div className="text-sm"><ProductSource url={item.product.url}>Open product page</ProductSource></div>}
        </div>
      </div>
      <div className="space-y-1 sm:text-right">
        {canRead && <p className="text-sm text-zinc-300">{weeklyStatus(reports, isTracked)}</p>}
        {canRead && <button type="button" className={button} disabled={!canTrack || tracking} onClick={setTracking}>{isTracked ? 'Stop weekly tracking' : 'Start weekly tracking'}</button>}
        {canRead && isTracked && <RunProductReport brandId={brand.id} productKey={item.key} channels={oneTimeChannels} demo={demo} demoReady={reports.some(entry => (entry.report?.competition?.coverage.verified ?? 0) >= MIN_VERIFIED_RIVALS)} onSaved={reportSaved} />}
      </div>
    </div>
    <nav className="flex flex-wrap gap-2" aria-label="Product reports">
      <button type="button" aria-pressed={tab === 'weekly'} className={button + (tab === 'weekly' ? ' border-orange-400 bg-orange-500/10' : '')}
        onClick={() => setTab('weekly')}>Weekly report</button>
      <button type="button" aria-pressed={tab === 'arena'} className={button + (tab === 'arena' ? ' border-orange-400 bg-orange-500/10' : '')}
        onClick={() => setTab('arena')}>Arena deep analysis</button>
    </nav>
    {tab === 'weekly' && brand.status === 'active' && brand.tier === 'pro' &&
      <ChannelPreferences brand={brand} productKey={item.key} useCase="products"
        title="Weekly report channels" demo={demo} oneTime
        oneTimeMarket={findAuditMarket(brand.details.market)?.code} onOneTimeSelection={setOneTimeChannels} />}
    {tab === 'weekly' && (canRead ? (
      <WeeklyProductReport key={revision} entries={reports} next={history?.next ?? null} loadMore={() => void loadMore()}
        isLoading={loadingMore || (!demo && !history && !historyError)} error={historyError} tracked={isTracked}
        categoryLabel={records[0]?.category || (brand.details.categories.length === 1 ? brand.details.categories[0] : undefined)} />
    ) : <p className={panel + ' text-sm text-zinc-300'}>{item.sharedListing ? 'Add a distinct link for each variant to track it separately.'
      : !item.urls.length ? 'Add an HTTPS product link in the brand catalog to enable weekly tracking.' : 'Weekly reports require an active Pro brand.'}</p>)}
    {tab === 'arena' && (records.length > 0 ? <ProductArena records={records} brand={brand} productKey={item.key}
      demo={demo} canScan={arena.canScan} replaceProduct={arena.replaceProduct} deleteProduct={arena.deleteProduct} />
      : showScanForm ? <ArenaForm target={item.product.url} categories={brand.details.categories} brand={brand}
        productKey={item.key} demo={demo} onScan={arena.replaceProduct} />
      : <p className={panel + ' text-sm text-zinc-400'}>{arena.isLoading ? 'Loading Arena records…' : item.product.url && !arenaCanLink
        ? 'A unique catalog listing in this brand’s market is needed to link an Arena scan.'
        : 'No Arena scans are available for this product.'}</p>)}
  </>;
}

function BrandProducts({ brand, brands, productKey, base, demo, arena, groups }: {
  brand: Brand; brands: Brand[]; productKey: string | null; base: string; demo: boolean; arena: ReturnType<typeof useMyProducts>;
  groups: ReturnType<typeof arenaCatalogMatches<UserProduct>>['linked'];
}) {
  const [weekly, setWeekly] = useState<WeeklyState | null>(() => demo ? previewWeekly(brand) : null);
  const [draft, setDraft] = useState<WeeklySection[]>(DEFAULT_WEEKLY_SECTIONS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const activePro = brand.status === 'active' && brand.tier === 'pro';
  const catalog = catalogItems(brand.tier === 'pro' ? brand.details.products ?? [] : []);
  const tracked = weekly?.tracked ?? [];
  const selected = catalog.find(item => item.key === productKey);
  const selectedArenaMatch = selected?.product.url && arenaCatalogMatches(brands, [{
    id: 'catalog', product_link: selected.product.url, platform: '', updated_at: '',
  }]).linked[0];
  const records = (item: CatalogItem) => groups.find(group => group.brand.id === brand.id && group.item.key === item.key)?.records ?? [];
  const reports = (item: CatalogItem) => item.sharedListing ? [] : (weekly?.reports ?? []).filter(entry => item.urls.includes(entry.product_url));

  useEffect(() => {
    if (!activePro || demo) return;
    const controller = new AbortController();
    fetch('/api/weekly-competition?brandId=' + encodeURIComponent(brand.id), { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Weekly tracking settings could not load.');
        if (!controller.signal.aborted) { setWeekly(data); setDraft(data.sections); }
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Weekly tracking settings could not load.');
      });
    return () => controller.abort();
  }, [activePro, brand.id, demo]);

  async function save(settings: WeeklySetting[]) {
    if (!weekly || !settings.length || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    let current = weekly;
    try {
      for (const setting of settings) {
        if (demo) {
          current = setting.action === 'template' ? { ...current, sections: setting.sections } : {
            ...current, tracked: setting.enabled ? [...current.tracked, setting.productUrl] : current.tracked.filter(url => url !== setting.productUrl),
          };
        } else {
          const response = await fetch('/api/weekly-competition', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...setting, brandId: brand.id }),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Weekly settings could not be saved.');
          current = data;
        }
        setWeekly(current);
      }
      const first = settings[0];
      setNotice(first.action === 'template' ? 'Template saved for future reports.' : first.enabled ? 'Weekly tracking started.' : 'Weekly tracking stopped.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Weekly settings could not be saved.');
    } finally { setBusy(false); }
  }

  const trackedUrls = (item: CatalogItem) => item.urls.filter(url => tracked.includes(url));
  const eligibleUrl = (item: CatalogItem) => item.urls.find(url => url.startsWith('https://'));
  const canTrack = (item: CatalogItem) => !!weekly && activePro && !item.sharedListing &&
    (!!trackedUrls(item).length || (!!eligibleUrl(item) && tracked.length < WEEKLY_TRACKING_LIMIT));
  const toggle = (item: CatalogItem) => {
    const urls = trackedUrls(item);
    const eligible = eligibleUrl(item);
    if (urls.length) void save(urls.map(productUrl => ({ action: 'track', productUrl, enabled: false })));
    else if (eligible) void save([{ action: 'track', productUrl: eligible, enabled: true }]);
  };

  return <div className="space-y-5">
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-orange-300">{notice}</p>}
    {weekly?.budgetFull && <p role="status" className="text-sm text-amber-200">This week’s update budget is reserved. Pending products can update in the next weekly window.</p>}
    {selected ? <CatalogProductDetail key={selected.key} brand={brand} item={selected} base={base} initialReports={reports(selected)}
      isTracked={trackedUrls(selected).length > 0} canTrack={canTrack(selected)} tracking={busy}
      setTracking={() => toggle(selected)} demo={demo} sections={weekly?.sections ?? DEFAULT_WEEKLY_SECTIONS} records={records(selected)} arena={arena}
      arenaCanLink={!!selectedArenaMatch && selectedArenaMatch.brand.id === brand.id && selectedArenaMatch.item.key === selected.key} />
      : productKey ? <p className="text-sm text-zinc-300">This product is unavailable for the selected brand. <Link href={base} className="text-orange-300 underline">Back to My Products</Link></p>
      : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm text-zinc-400">{brand.details.name} · {brand.details.market}</p><h1 className="mt-1 text-3xl font-bold tracking-tight">My Products</h1></div>
          {weekly && <p className="text-sm text-zinc-300">{tracked.length} / {WEEKLY_TRACKING_LIMIT} products tracked</p>}
        </div>
        {weekly && <details className={panel}>
          <summary className="cursor-pointer font-semibold">Brand report template</summary>
          <p className="mt-2 text-sm text-zinc-400">Weekly updates are included in Pro and use no Audit credits.</p>
          <fieldset className="my-3 space-y-2" disabled={busy}>
            {WEEKLY_SECTIONS.map(section => <label key={section.id} className="flex items-start gap-2 text-sm text-zinc-300">
              <input type="checkbox" className="mt-1 accent-orange-500" checked={draft.includes(section.id)} onChange={event =>
                setDraft(values => event.target.checked ? [...values, section.id] : values.filter(value => value !== section.id))} />{section.label}
            </label>)}
          </fieldset>
          <button type="button" className={button} disabled={!draft.length || busy} onClick={() => void save([{ action: 'template', sections: draft }])}>Save template</button>
        </details>}
        {catalog.length > 0 ? <ul className="grid gap-4 min-[520px]:grid-cols-2 lg:grid-cols-3" aria-label="Brand products">
          {catalog.map(item => {
            const entries = reports(item);
            const ready = entries.find(entry => entry.status === 'ready' && entry.report && entry.report.phase !== 'observation' &&
              (!entry.report.sku || entry.report.sku === item.product.sku))?.report;
            const record = records(item)[0];
            const arenaProduct = record?.latest_data?.my_product;
            const observed = ready?.observedAt || (arenaProduct?.data_status === 'observed' ? arenaProduct.observed_at : null);
            const tracked = trackedUrls(item).length > 0;
            return <li key={item.key} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
              <ProductImage key={item.product.imageUrl} name={item.product.name} url={item.product.imageUrl} />
              <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="space-y-1">
                  <h2 className="break-words font-semibold"><Link href={detailUrl(base, brand, item)} className="hover:text-orange-300">{item.product.name}</Link></h2>
                  <p className="break-words text-xs text-zinc-400">{[item.product.sku && `SKU ${item.product.sku}`, record?.platform || (item.product.url && new URL(item.product.url).hostname)].filter(Boolean).join(' · ')}</p>
                </div>
                {observed && <div className="text-sm">
                  <p>{ready ? money(ready.product.price, ready.product.currency) : arenaProduct?.current_price ?? 'Price unavailable'} · {ready?.product.availability ?? 'Stock unavailable'}</p>
                  <p className="text-xs text-zinc-400">{ready ? 'Weekly' : 'Arena'} observation · {shortDate(observed)}</p>
                </div>}
                <p className="text-xs text-zinc-400">{item.sharedListing ? 'Variant link needed for tracking' : activePro ? weeklyStatus(entries, tracked) : 'Weekly reports require active Pro'}</p>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <Link href={detailUrl(base, brand, item)} className={button}>View product</Link>
                  {activePro && (eligibleUrl(item) || tracked) && !item.sharedListing && <button type="button" className={button} disabled={busy || !canTrack(item)} onClick={() => toggle(item)}>
                    {tracked ? 'Stop tracking' : 'Track weekly'}
                  </button>}
                  {item.product.url && <span className="text-xs"><ProductSource url={item.product.url}>Product page</ProductSource></span>}
                </div>
              </div>
            </li>;
          })}
        </ul> : <p className={panel + ' text-sm text-zinc-400'}>{brand.tier === 'pro' ? 'Add products or import an XML or CSV file in your brand settings.' : 'Brand catalog and weekly reports are included in Pro.'}</p>}
      </>}
  </div>;
}

export default function ProductHubPage({ legacyId }: { legacyId?: string }) {
  const context = useBrandWorkspace();
  const router = useRouter();
  const search = useSearchParams();
  const demo = context?.demo ?? false;
  const base = demo ? previewPath : hubPath + '?view=brand-catalog';
  const brands = context?.state?.brands ?? [];
  const brand = brands.find(item => item.id === (search.get('product') ? search.get('brand') : context?.state?.selectedId) && item.selectable);
  const arena = useMyProducts(demo, demo ? previewArena : emptyRecords);
  const { linked, unassigned } = arenaCatalogMatches(brands, arena.products);
  const match = legacyId ? linked.find(group => group.records.some(record => record.id === legacyId)) : undefined;
  const redirect = match ? detailUrl(base, match.brand, match.item) : null;
  const legacy = legacyId ? unassigned.find(records => records.some(record => record.id === legacyId)) : undefined;
  const legacyCanonical = legacy && legacy[0].id !== legacyId && !demo ? hubPath + '/' + legacy[0].id : null;
  const productKey = search.get('product');

  useEffect(() => {
    const destination = redirect ?? legacyCanonical;
    if (destination) router.replace(destination);
  }, [redirect, legacyCanonical, router]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-7 text-zinc-100 sm:px-8">
      {arena.error && <p role="alert" className="text-sm text-red-300">{arena.error} <button type="button" className="underline" onClick={() => void arena.retry()}>Retry</button></p>}
      {legacyId ? (
        legacy && !legacyCanonical ? <>
          <Link href={base} className="text-sm text-orange-300 underline">Back to My Products</Link>
          <div className={panel}>
            <p className="text-sm text-zinc-400">{legacy[0].category} · Saved Arena product</p>
            <h1 className="mt-1 break-words text-3xl font-bold">{legacy[0].latest_data?.my_product?.name || 'Arena product'}</h1>
          </div>
          <ProductArena key={brand?.id} records={legacy} brand={brand} demo={demo}
            canScan={arena.canScan} replaceProduct={arena.replaceProduct} deleteProduct={arena.deleteProduct} />
        </> : <p role="status" className="text-sm text-zinc-400">{arena.isLoading || redirect || legacyCanonical ? 'Opening product…' : 'Arena product unavailable.'} <Link href={base} className="text-orange-300 underline">My Products</Link></p>
      ) : <>
        {brand ? <BrandProducts key={brand.id} brand={brand} brands={brands} productKey={productKey} demo={demo} base={base} arena={arena} groups={linked} />
          : productKey ? <p className="text-sm text-zinc-300">This product is unavailable. <Link href={base} className="text-orange-300 underline">Back to My Products</Link></p>
          : <><h1 className="text-3xl font-bold">My Products</h1><p className="text-sm text-zinc-400">Select a brand to open its product catalog.</p></>}
        {!productKey && arena.canScan && !arena.isLoading && <ArenaForm key={brand?.id} brand={brand} demo={demo} onScan={record => {
          arena.replaceProduct(record);
          router.push(hubPath + '/' + record.id);
        }} />}
        {!productKey && unassigned.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold">Saved Arena products</h2>
            <p className="text-sm text-zinc-400">These records have no single matching brand catalog listing.</p>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {unassigned.map(records => <li key={records[0].id} className={panel}>
                <Link className="break-words font-semibold text-orange-300 underline" href={hubPath + '/' + records[0].id}>
                  {records[0].latest_data?.my_product?.name || 'Arena product'}
                </Link>
                <p className="text-xs text-zinc-400">{records[0].category} · {shortDate(records[0].updated_at)}</p>
              </li>)}
            </ul>
          </section>
        )}
      </>}
    </div>
  );
}
