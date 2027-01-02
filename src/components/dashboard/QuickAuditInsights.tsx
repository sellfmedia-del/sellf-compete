'use client';

import { Fragment, useState } from 'react';
import Image from 'next/image';
import { ChartNoAxesCombined, ChevronDown, ClipboardList, Globe, MessageSquareText, Store } from 'lucide-react';
import { auditFindings, auditFitLabels, auditReasons, trafficLabels, unitBenchmarks } from '@/src/lib/audit-findings';
import type { AuditReviewGroup } from '@/src/lib/audit-insights';
import { QUICK_AUDIT_FOCUSES } from '@/src/lib/quick-audit';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '@/src/types/audit';
import { money, panel, ProductSource } from './competition-report-ui';
import { sourceFieldLabels } from '@/src/lib/channel-report-evidence';
import SourceFieldCoverage, { auditFieldLine } from './SourceFieldCoverage';

const cell = 'px-3 py-3 align-top';
const subdued = 'text-sm text-zinc-400';
const unitMoney = (amount: number, currency: string | null) => money(Math.round(amount * 100) / 100,currency);
const unitLabel = (unit: 'kg' | 'L' | 'item') => unit === 'item' ? 'piece' : unit;
const number = (amount: number) => Intl.NumberFormat('en-US').format(amount);
const date = (value: string) => value.slice(0,10);
const fallback = 'No published evidence verified';
const ownLabel = 'Your product';

export function auditPriceLines(offer: AuditChannelOffer) {
  const price = offer.marketplacePricing;
  return [
    ...(offer.price !== null ? [`${price?.standard !== undefined ? 'Standard' : 'Observed'} ${money(price?.standard ?? offer.price,offer.currency)}`] : []),
    ...(offer.unitPrice ? [`${unitMoney(offer.unitPrice.amount,offer.currency)} / ${unitLabel(offer.unitPrice.unit)}`] : []),
    ...(price?.displayed !== undefined && price.displayed !== (price.standard ?? offer.price) ? [`Displayed ${money(price.displayed,offer.currency)}`] : []),
    ...(price?.membership !== undefined ? [`Member ${money(price.membership,offer.currency)}`] : []),
    ...(price?.app !== undefined ? [`App ${money(price.app,offer.currency)}${price.appCode ? ` with ${price.appCode}` : ''}`] : []),
  ];
}

function contentLines(offer: AuditChannelOffer) {
  const content = offer.auditContent;
  if (!content) return ['Product-page copy and media could not be verified'];
  return [
    content.title,
    ...(content.description ? [content.description] : []),
    ...(content.ingredients ? [`Ingredients · ${content.ingredients}`] : []),
    ...(content.photos ? [`${content.photos} product images observed`] : []),
    ...(content.videos ? [`${content.videos} product videos observed`] : []),
    ...(content.attributes ?? []).map(attribute => `${attribute.label} · ${attribute.value}`),
  ];
}

function reviewLines(group: AuditReviewGroup) {
  const {sample} = group;
  if (!sample.sampled) return ['No written review sample was verified'];
  const themes = (kind: 'positive' | 'negative') => [...sample.topics].filter(topic => topic[kind] > 0)
    .sort((left,right) => right[kind]-left[kind]).slice(0,5).map(topic => `${topic.topic} (${topic[kind]})`).join(', ');
  return [
    `${sample.sampled} unique written reviews within listing samples · ${group.listings} ${group.listings === 1 ? 'listing' : 'listings'} · ${sample.positive} positive · ${sample.negative} low-rated`,
    ...(themes('positive') ? [`Themes in high-rated reviews · ${themes('positive')}`] : []),
    ...(themes('negative') ? [`Themes in low-rated reviews · ${themes('negative')}`] : []),
  ];
}

function demandText(signal: NonNullable<AuditChannelOffer['demand']>[number]) {
  return signal.kind === 'sales' ? `${number(signal.units)}${signal.atLeast ? '+' : ''} sold · ${signal.period}` :
    `#${signal.position} · ${signal.scope}`;
}

function rivalLabel(offer: AuditChannelOffer) {
  return offer.role === 'own' ? ownLabel : offer.fit ? auditFitLabels[offer.fit] : 'Other candidate';
}

function positionText(offer: AuditChannelOffer, terms: string[] = []) {
  return [
    ...(offer.reason ? [auditReasons[offer.reason]] : []),
    ...(offer.fit === 'direct' && terms.length ? [`Matched product terms · ${terms.join(' · ')}`] : []),
    ...(offer.relatedTo ? [`Matched listing · ${offer.relatedTo}`] : []),
  ];
}

function listingTrafficLines(offer: AuditChannelOffer) {
  return offer.listingTraffic ? [`${number(offer.listingTraffic.views)} product-page views · ${offer.listingTraffic.period}`,
    `Observed ${date(offer.listingTraffic.observedAt)}`,offer.listingTraffic.url] : ['Product-page traffic could not be verified'];
}

function contentStatus(channel: AuditChannelSection) {
  const coverage = channel.contentCoverage;
  if (!coverage?.checked) return [];
  return [`Product-page content · ${coverage.verified}/${coverage.checked} listings with evidence`,
    ...(coverage.budget ? ['Additional content lookup skipped within the budget'] : []),
    ...(coverage.requestFailed ? ['An additional content request failed'] : [])];
}

function domainTraffic(channel: AuditChannelSection) {
  return (channel.traffic ?? []).map(item => ({
    text:item.estimate ? `${item.domain} · ${number(item.estimate.visits)} estimated website visits · ${item.estimate.month} · observed ${date(item.estimate.observedAt)}` :
      `${item.domain} · ${trafficLabels[item.status]}`,url:item.estimate?.url,
  }));
}

const reviewTitles = { product:'Your product',rivals:'Direct rivals',category:'Category sample' };
const categoryBasis = 'Sample from matched listings in the selected channels. It may include direct rivals and does not represent the full category.';

export function competitiveAuditWordSections(details: QuickAuditDetails) {
  if (!details.insights) return [];
  return [
    {title:'Channel comparison',lines: [QUICK_AUDIT_FOCUSES[details.focus],...(details.sku ? [`SKU ${details.sku}`] : []),
      ...(details.focus === 'competition' ? [`${details.distinctRivals} distinct direct rivals`] : []),
      ...details.channels.map(channel => `${channel.label} · ${channel.offers.length} offers · ${channel.places.length} locations`)]},
    {title:'Priority findings',lines:auditFindings(details).flatMap(finding =>
      [finding.title,finding.observation,finding.action,...(finding.url ? [finding.url] : [])])},
    {title:'Comparable unit prices',lines:unitBenchmarks(details).map(({channel,own,rivals,min,max,median}) =>
      `${channel.label} · ${rivals.length} rivals · ${unitMoney(min,own.currency)} – ${unitMoney(max,own.currency)} / ${unitLabel(own.unitPrice!.unit)} · median ${unitMoney(median,own.currency)}`)},
    ...Object.entries(details.insights.reviews).map(([key,group]) => ({title:reviewTitles[key as keyof typeof reviewTitles],
      lines:[...(key === 'category' ? [categoryBasis] : []),...reviewLines(group),
        ...group.examples.flatMap(example => [`“${example.text}” · ${example.rating}/5 · ${example.topic}`,example.url])]})),
    ...details.channels.map(channel => ({title:`${channel.label} · Competitive evidence`,lines:[
      ...(channel.fields ?? []).map(item => `${sourceFieldLabels[item.field]} · ${auditFieldLine(item)}`),
      ...channel.places.flatMap(place => [`${place.name} · ${place.location} · ${place.relationshipVerified ?
        'Verified by the publisher directory' : 'Map result with unverified affiliation'}`,place.url,
        ...(place.reviewSourceUrl ? [place.reviewSourceUrl] : [])]),
      ...contentStatus(channel),...domainTraffic(channel).flatMap(item => [item.text,...(item.url ? [item.url] : [])]),
      ...channel.offers.flatMap(offer => [`${offer.name} · ${rivalLabel(offer)}`,offer.url,...positionText(offer,details.insights?.terms),
        ...auditPriceLines(offer),...(offer.promotions ?? []),...listingTrafficLines(offer),
        ...(offer.verifiedDemand ?? []).flatMap(signal => [demandText(signal),signal.url]),
        ...contentLines(offer),...(offer.auditContent ? [`Observed ${date(offer.auditContent.observedAt)}`,offer.auditContent.url,
          ...(offer.auditContent.mainImage ? ['Main listing image',offer.auditContent.mainImage] : []),
          ...(offer.auditContent.videoUrl ? ['Listing video',offer.auditContent.videoUrl] : [])] : []),
        ...(offer.feedback?.examples ?? []).flatMap(example => [`“${example.text}” · ${example.rating}/5`,offer.url])]),
    ]})),
    ...details.comparisons.map(group => ({title:`${group.name} · Across channels`,
      lines:group.offers.flatMap(({channel,offer}) => [`${channel} · ${auditPriceLines(offer).join(' · ')}`,offer.url])})),
  ].filter(section => section.lines.length);
}

function ReviewSamples({ details }: { details: QuickAuditDetails }) {
  if (!details.insights) return null;
  return <section className={panel}>
    <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold"><MessageSquareText aria-hidden size={19} /> What buyers say</h3>
    <div className="grid gap-3 lg:grid-cols-3">
      {Object.entries(details.insights.reviews).map(([key,group]) => <article key={key} className="space-y-3 rounded-xl border border-zinc-800 p-4">
        <h4 className="font-semibold">{reviewTitles[key as keyof typeof reviewTitles]}</h4>
        <ul className="space-y-1 text-sm">{reviewLines(group).map(line => <li key={line}>{line}</li>)}</ul>
        {key === 'category' && <p className={subdued}>{categoryBasis}</p>}
        {!!group.examples.length && <details className="space-y-2 text-sm">
          <summary className="cursor-pointer text-orange-300">Read review excerpts</summary>
          {group.examples.map(item => <blockquote className="border-l border-zinc-700 pl-2" key={item.text}>
            <p>“{item.text}”</p><ProductSource url={item.url}>{item.rating}/5 · {item.topic}</ProductSource>
          </blockquote>)}
        </details>}
      </article>)}
    </div>
  </section>;
}

function OfferDetails({ offer, terms }: { offer: AuditChannelOffer; terms: string[] }) {
  const otherRanks = (offer.demand ?? []).filter(item => item.kind === 'rank' && !(offer.verifiedDemand ?? [])
    .some(verified => verified.kind === 'rank' && verified.url === item.url && verified.scope === item.scope && verified.position === item.position));
  return <div className="grid gap-4 text-sm md:grid-cols-3">
    <div className="space-y-1">
      <h5 className="font-semibold">Product match</h5>
      <ProductSource url={offer.url}>Open listing</ProductSource>
      {positionText(offer,terms).map(line => <p className={subdued} key={line}>{line}</p>)}
      {offer.collectedAt && <p className={subdued}>Observed {date(offer.collectedAt)}</p>}
      {offer.netContent && <p>Declared quantity {offer.netContent.amount} {offer.netContent.unit}</p>}
      {otherRanks.map(item => <p key={demandText(item)}><ProductSource url={item.url}>{demandText(item)}</ProductSource> <span className={subdued}>· contextual rank</span></p>)}
      <p>{listingTrafficLines(offer)[0]}</p>
      {offer.listingTraffic && <ProductSource url={offer.listingTraffic.url}>Traffic source · {date(offer.listingTraffic.observedAt)}</ProductSource>}
    </div>
    <div className="space-y-1">
      <h5 className="font-semibold">Listing content</h5>
      {offer.auditContent?.mainImage && <ProductSource url={offer.auditContent.mainImage}>
        <Image src={offer.auditContent.mainImage} alt={`Main listing image of ${offer.name}`} width={100} height={100}
          unoptimized referrerPolicy="no-referrer" className="rounded-lg border border-zinc-700 bg-white object-contain" />
      </ProductSource>}
      {contentLines(offer).map((line,index) => <p className={subdued} key={index}>{line}</p>)}
      {offer.auditContent?.videoUrl && <p><ProductSource url={offer.auditContent.videoUrl}>Open published video</ProductSource></p>}
      {offer.auditContent && <ProductSource url={offer.auditContent.url}>Product page · {date(offer.auditContent.observedAt)}</ProductSource>}
    </div>
    <div className="space-y-1">
      <h5 className="font-semibold">Offers and buyer reviews</h5>
      {offer.promotions?.length ? <ul>{offer.promotions.map(line => <li key={line}>{line}</li>)}</ul> :
        <p className={subdued}>{offer.promotions ? 'No campaign verified on the observed offer' : fallback}</p>}
      {offer.feedback?.sampled ? <>
        <p>{offer.feedback.sampled} written reviews sampled</p>
        {(offer.feedback.examples ?? []).map(item => <p key={item.text}>“{item.text}” <ProductSource url={offer.url}>{item.rating}/5</ProductSource></p>)}
      </> : <p className={subdued}>No review sample verified</p>}
    </div>
  </div>;
}

function OfferTable({ channels, details }: { channels: AuditChannelSection[]; details: QuickAuditDetails }) {
  const [expanded,setExpanded] = useState<string | null>(null);
  const rows = channels.flatMap(channel => channel.offers.map(offer => ({channel,offer})))
    .sort((left,right) => ({own:0,rival:1,context:2}[left.offer.role]-{own:0,rival:1,context:2}[right.offer.role]));
  const showContext = details.focus !== 'competition';
  const main = rows.filter(({offer}) => showContext || offer.role !== 'context');
  const context = showContext ? [] : rows.filter(({offer}) => offer.role === 'context');
  const columns = details.focus === 'reviews' ? ['Product and channel','Buyer reviews','Price','Demand'] : ['Product and channel','Price','Demand','Buyer reviews'];
  return <>
    {main.length ? <div tabIndex={0} aria-label="Scrollable product comparison" className="overflow-x-auto rounded-xl border border-zinc-800 focus-visible:ring-2 focus-visible:ring-orange-400">
      <table className="w-full min-w-[650px] text-left text-sm">
        <thead className="bg-zinc-900 text-zinc-300"><tr>{columns.map(label => <th className={cell} key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-zinc-800">
          {main.map(({channel,offer}) => {
            const key = `${channel.channel}|${offer.url}`;
            const prices = <td key="price" className={cell}>{auditPriceLines(offer).map(line => <p key={line}>{line}</p>)}{offer.price === null && <span className={subdued}>Unavailable</span>}</td>;
            const demand = <td key="demand" className={cell}>
              {(['sales','rank'] as const).map(kind => {
                const data = (offer.verifiedDemand ?? []).find(item => item.kind === kind);
                return <p key={kind} className="mb-1">
                  <span className="text-xs text-zinc-400">{kind === 'sales' ? 'Sales' : 'Category rank'} · </span>
                  {data ? <ProductSource url={data.url}>{demandText(data)}</ProductSource> : <span className={subdued}>Unverified</span>}
                </p>;
              })}
            </td>;
            const review = <td key="reviews" className={cell}>
              {offer.rating !== null ? <p>{offer.rating}/5</p> : <p className={subdued}>Rating unavailable</p>}
              <p className={subdued}>{offer.feedback?.sampled ? `${offer.feedback.sampled} sampled` : 'No written sample'}</p>
            </td>;
            return <Fragment key={key}>
              <tr className={offer.role === 'own' ? 'bg-orange-500/5' : ''}>
                <th scope="row" className={cell + ' min-w-48 font-normal'}><button type="button" aria-expanded={expanded === key}
                  onClick={() => setExpanded(expanded === key ? null : key)}
                  className="flex items-start gap-2 text-left font-semibold hover:text-orange-300">
                  <ChevronDown className="mt-0.5 shrink-0" aria-hidden size={15} />{offer.name}</button>
                  <span className="mt-1 block text-xs text-zinc-400">{rivalLabel(offer)} · {channel.label}</span>
                </th>
                {details.focus === 'reviews' ? [review,prices,demand] : [prices,demand,review]}
              </tr>
              {expanded === key && <tr><td colSpan={4} className="bg-zinc-900/60 p-4"><OfferDetails offer={offer} terms={details.insights?.terms ?? []} /></td></tr>}
            </Fragment>;
          })}
        </tbody>
      </table>
    </div> : <p className={subdued}>No direct rival or verified offer for your product in this channel.</p>}
    {!!context.length && <details className="mt-4 space-y-3 text-sm">
      <summary className="cursor-pointer py-2 text-orange-300">Close alternatives and other candidates ({context.length})</summary>
      <ul className="divide-y divide-zinc-800">{context.map(({channel,offer}) => <li className="py-3" key={offer.url}>
        <ProductSource url={offer.url}>{offer.name}</ProductSource>
        <p className={subdued}>{channel.label} · {rivalLabel(offer)}</p>
        {positionText(offer).map(line => <p className={subdued} key={line}>{line}</p>)}
        <p className={subdued}>{auditPriceLines(offer).join(' · ')}</p>
      </li>)}</ul>
    </details>}
  </>;
}

export default function QuickAuditInsights({ details }: { details: QuickAuditDetails }) {
  const [scope,setScope] = useState('all');
  const channels = details.channels.filter(channel => scope === 'all' || channel.channel === scope);
  const findings = auditFindings(details);
  const benchmarks = unitBenchmarks(details).filter(bench => scope === 'all' || bench.channel.channel === scope);
  return <div className="space-y-5">
    {!!findings.length && <section className={panel}>
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold"><ChartNoAxesCombined aria-hidden size={19} /> Priority findings</h3>
      <div className="grid gap-3 md:grid-cols-3">{findings.map(item => <article key={item.title} className="space-y-2 rounded-xl border border-zinc-800 p-4">
        <h4 className="font-semibold text-orange-200">{item.title}</h4>
        <p className="text-sm">{item.observation}</p><p className={subdued}>{item.action}</p>
        {item.url && <ProductSource url={item.url}>Open evidence</ProductSource>}
      </article>)}</div>
    </section>}
    {details.focus === 'reviews' && <ReviewSamples details={details} />}
    <section className={panel}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold"><ClipboardList aria-hidden size={19} /> {QUICK_AUDIT_FOCUSES[details.focus]}</h3>
          <p className={subdued}>{details.focus === 'competition' ? `${details.distinctRivals} distinct direct rivals` : 'Published offers from selected channels'}
            {details.sku && ` · SKU ${details.sku}`}</p>
          {details.targetBasis === 'saved-name' && <p className={subdued}>Searched using the saved product name. No listing for this market was saved.</p>}
        </div>
        <label className="space-y-1 text-sm"><span className="block text-zinc-300">Compare by channel</span>
          <select value={scope} onChange={event => setScope(event.target.value)}
            className="max-w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white">
            <option value="all">All channels</option>
            {details.channels.map(channel => <option key={channel.channel} value={channel.channel}>{channel.label}</option>)}
          </select>
        </label>
      </header>
      {benchmarks.map(({channel,own,rivals,min,max,median}) => <p className="mb-3 text-sm text-zinc-300" key={own.url}>
        {channel.label} · {rivals.length} comparable {rivals.length === 1 ? 'offer' : 'offers'} · {unitMoney(min,own.currency)}–{unitMoney(max,own.currency)} / {unitLabel(own.unitPrice!.unit)}
        {' · '}median {unitMoney(median,own.currency)} ({own.unitPrice!.basis} price)
      </p>)}
      <OfferTable channels={channels} details={details} />
    </section>
    {details.focus !== 'reviews' && <ReviewSamples details={details} />}
    {!!details.comparisons.length && <section className={panel}>
      <h3 className="mb-3 text-lg font-semibold">Same product across channels</h3>
      {details.comparisons.map(group => <details key={group.offers[0].offer.url} className="my-1 border-t border-zinc-800 py-3 text-sm">
        <summary className="cursor-pointer">{group.name}</summary>
        {group.offers.map(({channel,offer}) => <p className="mt-2" key={offer.url}>
          <ProductSource url={offer.url}>{channel}</ProductSource> · {auditPriceLines(offer).join(' · ')}</p>)}
      </details>)}
    </section>}
    <section className={panel}>
      <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Globe aria-hidden size={19} /> Channel evidence</h3>
      {channels.map(channel => <details key={channel.channel} className="border-t border-zinc-800 py-3">
        <summary className="cursor-pointer font-medium">{channel.label} <span className={subdued}>· {channel.offers.length} offers{channel.places.length ? ` · ${channel.places.length} locations` : ''}</span></summary>
        <div className="mt-2 space-y-2 text-sm">
          {!channel.offers.length && !channel.places.length && <p className={subdued}>No listings or locations qualified for this channel.</p>}
          {contentStatus(channel).map(line => <p key={line}>{line}</p>)}
          {domainTraffic(channel).map(item => <p key={item.text}>{item.url ? <ProductSource url={item.url}>{item.text}</ProductSource> : item.text}</p>)}
          <SourceFieldCoverage fields={channel.fields} />
          {([true,false] as const).map(verified => {
            const places = channel.places.filter(place => place.relationshipVerified === verified);
            return places.length ? <div key={String(verified)} className="space-y-1">
              <h4 className="flex items-center gap-2 font-semibold"><Store aria-hidden size={15} /> {verified ? 'Verified by the publisher directory' : 'Map results with unverified affiliation'}</h4>
              {places.map(place => <p key={`${place.url}|${place.location}`}><ProductSource url={place.url}>{place.name}</ProductSource> · {place.location}
                {place.rating !== null && ` · ${place.rating}/5`}</p>)}
            </div> : null;
          })}
        </div>
      </details>)}
    </section>
  </div>;
}
