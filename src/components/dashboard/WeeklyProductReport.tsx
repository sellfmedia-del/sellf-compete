'use client';

import { useState } from 'react';
import CompetitionEvidencePanel, { DemandAndPromotion } from './CompetitionEvidencePanel';
import { button, field, money, panel, ProductSource, shortDate } from './competition-report-ui';
import { findAuditMarket } from '@/src/lib/audit-markets';
import { compareWeeklyProduct, isTrendyolPrice, priceComparable, sameMarketplaceOffer, unitPrice } from '@/src/lib/weekly-product-comparison';
import type { WeeklyObservation, WeeklyReport, WeeklyReportEntry } from '@/src/lib/weekly-competition';

export { button, field, money, panel, ProductSource, shortDate } from './competition-report-ui';

function timedDate(value: string) {
  return `${shortDate(value)} ${value.slice(11, 16)} UTC`;
}

function MeasuredValue({ before, now, suffix }: { before?: number | null; now: number | null; suffix?: string }) {
  if (now === null) return <>Unavailable</>;
  const delta = before == null ? null : Math.round((now - before) * 100) / 100;
  return <>{now}{suffix}{delta !== null && (
    <span className="block text-xs text-zinc-400">{delta === 0 ? 'Unchanged' : `${before}${suffix ?? ''} → ${now}${suffix ?? ''} (${delta > 0 ? '+' : ''}${delta})`}</span>
  )}</>;
}

function Offer({ item, before, showChanges, showOffer, showReviews, note }: {
  item: WeeklyObservation; before?: WeeklyObservation; showChanges: boolean; showOffer: boolean; showReviews: boolean; note?: string;
}) {
  const old = showChanges ? before : undefined;
  const samePriceBasis = priceComparable(item, old);
  const trendyol = isTrendyolPrice(item);
  const sameOffer = !trendyol || !!old && sameMarketplaceOffer(item,old);
  const pack = item.netContent;
  const normalizedPrice = unitPrice(item);
  return (
    <div className="space-y-3 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold">
        <ProductSource url={item.url}>{item.name}</ProductSource>
        {item.brand && <span className="text-xs font-normal text-zinc-300">{item.brand}</span>}
        {note && <span className="text-xs font-normal text-amber-200">{note}</span>}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {showOffer && <>
          <div><dt className="text-xs text-zinc-400">{trendyol ? item.marketplacePricing?.standard === undefined ? 'Observed price' : 'Standard price' : 'Price'}</dt><dd>{money(item.price, item.currency)}
            {samePriceBasis && old && (
              <span className="block text-xs text-zinc-400">{old.price === item.price ? 'Unchanged' : `${money(old.price, old.currency)} → ${money(item.price, item.currency)}`}</span>
            )}
            {old && trendyol && !samePriceBasis && <span className="block text-xs text-zinc-400">Standard prices for the same seller and variant are unverified across these dates.</span>}
          </dd></div>
          <div><dt className="text-xs text-zinc-400">Availability</dt><dd className="first-letter:uppercase">{item.availability ?? 'Unavailable'}
            {sameOffer && old?.availability && item.availability && <span className="block text-xs text-zinc-400">{old.availability === item.availability ? 'Unchanged' : `${old.availability} → ${item.availability}`}</span>}
          </dd></div>
        </>}
        {showReviews && <>
          <div><dt className="text-xs text-zinc-400">Rating</dt><dd><MeasuredValue before={old?.rating} now={item.rating} suffix="/5" /></dd></div>
          <div><dt className="text-xs text-zinc-400">{item.reviewCountKind === 'reviews' ? 'Written reviews' : item.reviewCountKind === 'ratings' ? 'Ratings' : 'Published reviews or ratings'}</dt><dd><MeasuredValue before={old?.reviewCountKind === item.reviewCountKind ? old?.reviewCount : null} now={item.reviewCount} /></dd></div>
        </>}
      </dl>
      {showOffer && pack && (
        <p className="text-xs text-zinc-400">Declared quantity {pack.amount} {pack.unit}
          {normalizedPrice && <> · {money(normalizedPrice.amount,item.currency)} / {normalizedPrice.unit}</>}
        </p>
      )}
      {showReviews && item.themes.length > 0 && <p className="text-xs text-zinc-400">Recurring feedback · {item.themes.join(', ')}</p>}
      <DemandAndPromotion item={item} prior={old} />
    </div>
  );
}

export default function WeeklyProductReport({ entries, next, loadMore, isLoading, error, tracked, categoryLabel }: {
  entries: WeeklyReportEntry[]; next: number | null; loadMore: () => void; isLoading: boolean;
  error: string; tracked: boolean; categoryLabel?: string;
}) {
  const [selection, setSelection] = useState('');
  const observations = entries.filter((entry): entry is WeeklyReportEntry & { report: WeeklyReport } => entry.status === 'ready' && !!entry.report);
  const reportKey = (entry: typeof observations[number]) => entry.id ?? (entry.report.observedAt + '|' + entry.product_url);
  const selected = observations.find(entry => reportKey(entry) === selection) ?? observations[0];
  const report = selected?.report;
  const latestAttempt = entries.find(entry => entry.source !== 'manual');
  const previous = observations.find(entry => entry.report.observedAt === report?.previousAt && entry.product_url === selected?.product_url)?.report;
  const comparison = report && compareWeeklyProduct(report, previous);
  const showOffer = !!report?.competition || (selected?.sections.includes('competitors') ?? false);
  const showChanges = !!report?.competition || (selected?.sections.includes('changes') ?? false);
  const showReviews = !!report?.competition || (selected?.sections.includes('reviews') ?? false);
  const showActions = selected?.sections.includes('actions') ?? false;
  const market = findAuditMarket(report?.market);

  return (
    <section aria-labelledby="weekly-product-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="weekly-product-title" className="text-xl font-bold">Competition reports</h2>
          {report && <p className="mt-1 text-sm text-zinc-400">{market?.label ?? report.market} · {selected?.source === 'manual' ? 'On demand' : 'Weekly'} · Observed {shortDate(report.observedAt)}</p>}
          {report && !report.phase && <p className="mt-1 text-xs text-zinc-400">Archive · Earlier report format</p>}
        </div>
        {observations.length > 0 && (
          <label className="block min-w-44 text-sm text-zinc-300">
            Report date
            <select className={field + ' mt-1'} value={selected ? reportKey(selected) : ''} onChange={event => setSelection(event.target.value)}>
              {observations.map(entry => <option key={reportKey(entry)} value={reportKey(entry)}>{entry.source === 'manual' ? `${timedDate(entry.report.observedAt)} · On demand` :
                `${shortDate(entry.week_start)} · Weekly`} · {entry.report.market} · {new URL(entry.product_url).hostname}{entry.report.phase === 'observation' ? ' · Observation' : ''}</option>)}
            </select>
          </label>
        )}
      </div>
      {latestAttempt?.status === 'running' && <p role="status" className="text-sm text-amber-200">Update in progress for the week of {shortDate(latestAttempt.week_start)}.</p>}
      {latestAttempt?.status === 'failed' && <p role="status" className="text-sm text-amber-200">A complete set of product and competitor evidence could not be verified for the week of {shortDate(latestAttempt.week_start)}.{report && ' The latest saved report is available below.'}</p>}
      {report?.phase === 'observation' && <p role="status" className="text-sm text-amber-200">Verified observation saved. A change report requires comparable data from another day.</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {isLoading && <p role="status" className="text-sm text-zinc-400">Loading weekly reports…</p>}
      {!report && !isLoading && !error && <p className={panel + ' text-sm text-zinc-400'}>{tracked ? 'Run a report to capture the first observation, or wait for the next weekly update.' : 'Turn on weekly tracking to start building this product’s history.'}</p>}
      {report && comparison && (
        <>
          {showChanges && (
            <div className={panel + ' space-y-3'}>
              <h3 className="font-bold">What changed</h3>
              {comparison.prior ? <p className="text-sm text-zinc-400">
                {(selected.source === 'manual' ? timedDate : shortDate)(comparison.prior.observedAt)} → {(selected.source === 'manual' ? timedDate : shortDate)(report.observedAt)}
              </p>
                : <p className="text-sm text-zinc-400">{report.previousAt ? 'The earlier observation is unavailable for a side-by-side comparison.' : 'First verified observation for this market. Changes will appear after a comparable update.'}</p>}
              {!comparison.prior && report.changes.length > 0 && (
                <ul className="space-y-2 text-sm">
                  {report.changes.map((change, index) => <li key={index}>
                    <span className="font-semibold">{change.name}</span>
                    {!([report.product,...report.competitors].some(item => item.name === change.name && isTrendyolPrice(item))) && <>
                      {change.price && <span className="ml-2">{money(change.price.previous, change.price.currency)} → {money(change.price.current, change.price.currency)}</span>}
                      {change.availability && <span className="ml-2">{change.availability.previous} → {change.availability.current}</span>}
                    </>}
                    {showReviews && change.reviewCount !== null && <span className="ml-2">{change.reviewCount > 0 ? '+' : ''}{change.reviewCount} published reviews or ratings</span>}
                  </li>)}
                </ul>
              )}
              {comparison.prior && (() => {
                const pairs = [{ item: report.product, before: comparison.prior.product }, ...comparison.rivals];
                const changes = pairs.flatMap(({ item, before }) => {
                  if (!before) return [];
                  const signals: string[] = [];
                  if (priceComparable(item, before) && item.price !== before.price) signals.push(
                    `${money(before.price, before.currency)} → ${money(item.price, item.currency)}`);
                  const sameOffer = !isTrendyolPrice(item) || sameMarketplaceOffer(item,before);
                  if (sameOffer && item.availability && before.availability && item.availability !== before.availability) signals.push(
                    `${before.availability} → ${item.availability}`);
                  const displayed = item.marketplacePricing?.displayed;
                  if (sameOffer && displayed !== undefined && displayed !== before.marketplacePricing?.displayed) {
                    signals.push(`Displayed offer price ${money(displayed,item.currency)}`);
                  }
                  if (showReviews && item.rating !== null && before.rating !== null && item.rating !== before.rating) signals.push(
                    `Rating ${before.rating} → ${item.rating}`);
                  if (showReviews && item.reviewCountKind === before.reviewCountKind && item.reviewCount !== null && before.reviewCount !== null && item.reviewCount !== before.reviewCount) signals.push(
                    `${item.reviewCountKind === 'ratings' ? 'Published ratings' : item.reviewCountKind === 'reviews' ? 'Published written reviews' : 'Published reviews or ratings'} ${before.reviewCount} → ${item.reviewCount}`);
                  return signals.length ? [{ item, signals }] : [];
                });
                return <>
                  {changes.length > 0 ? <ul className="divide-y divide-zinc-800 text-sm">
                    {changes.map(({ item, signals }) => <li key={item.url} className="flex flex-wrap justify-between gap-2 py-2">
                      <ProductSource url={item.url}>{item.name}</ProductSource><span>{signals.join(' · ')}</span>
                    </li>)}
                  </ul> : <p className="text-sm text-zinc-300">No change was verified in the available measures.</p>}
                  <p className="text-xs text-zinc-400">
                    {comparison.category.matched} of {comparison.prior.competitors.length} previous rival listings were verified again.
                    {comparison.missingRivals.length > 0 && <> {comparison.missingRivals.length} previous {comparison.missingRivals.length === 1 ? 'listing was' : 'listings were'} outside the verified results.</>}
                  </p>
                </>;
              })()}
            </div>
          )}
          {(showOffer || showReviews || showChanges) && (
            <div className="grid gap-4 xl:grid-cols-[1fr_1.5fr]">
              <section className={panel}>
                <h3 className="font-bold">Your product</h3>
                <Offer item={report.product} before={comparison.prior?.product} showChanges={showChanges} showOffer={showOffer || showChanges} showReviews={showReviews} />
              </section>
              <section className={panel}>
                <h3 className="font-bold">Rival products</h3>
                {comparison.rivals.length > 0 ? <div className="divide-y divide-zinc-800">
                  {comparison.rivals.map(({ item, before }) => <Offer key={item.url} item={item} before={before}
                    showChanges={showChanges} showOffer={showOffer || showChanges} showReviews={showReviews}
                    note={showChanges && comparison.prior && !before ? 'Newly observed' : undefined} />)}
                </div> : <p className="pt-3 text-sm text-zinc-400">No comparable rival offers were verified for this observation.</p>}
                {showChanges && comparison.missingRivals.length > 0 && <div className="space-y-1 border-t border-zinc-800 pt-3 text-sm text-zinc-400">
                  <p>Outside the verified results in this report</p>
                  <ul>{comparison.missingRivals.map(item => <li key={item.url}><ProductSource url={item.url}>{item.name}</ProductSource></li>)}</ul>
                </div>}
              </section>
            </div>
          )}
          {showChanges && (
            <section className={panel + ' space-y-3'}>
              <h3 className="font-bold">Category signals{categoryLabel ? ` · ${categoryLabel}` : ''}</h3>
              <p className="text-sm text-zinc-400">Only rival listings verified on both dates contribute to changes in {market?.label ?? report.market}.</p>
              {comparison.category.unitPrice && <p className="text-sm">
                Median price per {comparison.category.unitPrice.unit} · <strong>{money(comparison.category.unitPrice.before, comparison.category.unitPrice.currency)} → {money(comparison.category.unitPrice.after, comparison.category.unitPrice.currency)}</strong> · {comparison.category.unitPrice.count} matched listings
              </p>}
              {comparison.category.unitPrice && <p className="text-xs text-zinc-400">Prices are normalized by declared quantity so different pack sizes can be compared.</p>}
              {comparison.category.stock && <p className="text-sm">
                In stock · <strong>{comparison.category.stock.before} → {comparison.category.stock.after}</strong> out of {comparison.category.stock.count} matched listings
              </p>}
              {showReviews && comparison.category.reviews && <div className="space-y-1 text-sm">
                <p>Written review samples from the same {comparison.category.reviews.count} rivals · {comparison.category.reviews.before.sampled} → {comparison.category.reviews.after.sampled}.</p>
                <p>Positive reviews sampled · {comparison.category.reviews.before.positive} → {comparison.category.reviews.after.positive}. Low-rated reviews sampled · {comparison.category.reviews.before.negative} → {comparison.category.reviews.after.negative}.</p>
                <p className="text-xs text-zinc-400">Each date shows the published reviews the scan sampled. The number collected can vary by date.</p>
              </div>}
              {!comparison.category.unitPrice && !comparison.category.stock && !comparison.category.reviews && <p className="text-sm text-zinc-400">A category comparison needs at least two rival listings with the same metric verified in both reports.</p>}
            </section>
          )}
          {report.competition && <CompetitionEvidencePanel evidence={report.competition} rivals={report.competitors} channels={report.channelEvidence} categoryProduct={report.product} />}
          {showActions && (
            <section className={panel + ' space-y-2'}>
              <h3 className="font-bold">Priority actions</h3>
              {report.actions.length ? <ul className="list-inside list-disc space-y-1 text-sm text-zinc-300">{report.actions.map(action => <li key={action}>{action}</li>)}</ul>
                : <p className="text-sm text-zinc-400">No action was flagged from the verified observations.</p>}
            </section>
          )}
        </>
      )}
      {next && <button className={button} type="button" disabled={isLoading} onClick={loadMore}>Load earlier weeks</button>}
    </section>
  );
}
