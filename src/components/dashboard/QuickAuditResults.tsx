import AuditDecisionPanel, { auditDecisionWordSections } from './AuditDecisionPanel';
import QuickAuditInsights, { competitiveAuditWordSections } from './QuickAuditInsights';
import { sourceFieldLabels } from '@/src/lib/channel-report-evidence';
import { PROFIT_FIELDS, QUICK_AUDIT_FOCUSES } from '@/src/lib/quick-audit';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '@/src/types/audit';
import { money, panel, ProductSource } from './competition-report-ui';
import SourceFieldCoverage from './SourceFieldCoverage';

const issueLabels = {
  'request-failed':'A source request failed', budget:'Some requests were skipped to stay within the budget',
  'no-match':'No matching data returned by the source', 'identity-unverified':'Product variant could not be matched', unverified:'Public evidence could not be verified',
};
const roles = { own:'Your product', rival:'Verified rival', context:'Supplementary offer' };
const trProfitFields = {price:'Satış fiyatı',commission:'Komisyon (%)',shipping:'Gönderim',packaging:'Ambalaj',productCost:'Ürün maliyeti'};
const missingLabels = { ...PROFIT_FIELDS, productCost:'Product cost' };

function prices(offer: AuditChannelOffer) {
  const typed = offer.marketplacePricing;
  const price = offer.price === null ? [] : [`${typed ? typed.standard === offer.price ? 'Standard price' : 'Observed price' : 'Price'} ${money(offer.price,offer.currency)}`];
  if (typed?.displayed !== undefined && typed.displayed !== offer.price) price.push(`Displayed price ${money(typed.displayed,offer.currency)}`);
  if (typed?.membership !== undefined) price.push(`Member price ${money(typed.membership,offer.currency)}`);
  if (typed?.app !== undefined) price.push(`App price ${money(typed.app,offer.currency)}${typed.appCode ? ` · Code ${typed.appCode}` : ''}`);
  return price;
}

function samples(offer: Pick<AuditChannelOffer,'feedback'>) {
  const sample = offer.feedback;
  if (!sample?.sampled) return [];
  const positive = sample.topics.filter(topic => topic.positive).sort((a,b) => b.positive-a.positive).slice(0,4).map(topic => `${topic.topic} (${topic.positive})`);
  const negative = sample.topics.filter(topic => topic.negative).sort((a,b) => b.negative-a.negative).slice(0,4).map(topic => `${topic.topic} (${topic.negative})`);
  return [`${sample.sampled} written reviews sampled · ${sample.positive} positive · ${sample.negative} low-rated`,
    ...(positive.length ? [`Positive themes · ${positive.join(', ')}`] : []), ...(negative.length ? [`Low-rated themes · ${negative.join(', ')}`] : [])];
}

function channelReviews(channel: AuditChannelSection) {
  const feedback = [...channel.offers,...channel.places].flatMap(item => item.feedback ?? []);
  const topics = new Map<string,{topic:string;positive:number;negative:number}>();
  const total = {sampled:0,positive:0,negative:0};
  for (const sample of feedback) {
    total.sampled += sample.sampled;
    total.positive += sample.positive;
    total.negative += sample.negative;
    for (const item of sample.topics) {
      const entry = topics.get(item.topic) ?? {topic:item.topic,positive:0,negative:0};
      entry.positive += item.positive;
      entry.negative += item.negative;
      topics.set(item.topic,entry);
    }
  }
  return {...total,topics:[...topics.values()]};
}

function offerLines(offer: AuditChannelOffer, focus: QuickAuditDetails['focus']) {
  const showPrices = focus !== 'reviews';
  const showReviews = focus !== 'pricing';
  return [
    ...(showPrices ? [...prices(offer),...(offer.promotions ?? [])] : []),
    ...(offer.netContent ? [`${offer.netContent.amount} ${offer.netContent.unit}`] : []),
    ...(offer.availability ? [offer.availability] : []),
    ...(showReviews && offer.rating !== null ? [`${offer.rating}/5`] : []),
    ...(showReviews && offer.reviewCount !== null ? [`${offer.reviewCount} published ${offer.reviewCountKind === 'reviews' ? 'written reviews' : offer.reviewCountKind === 'ratings' ? 'ratings' : 'ratings or reviews'}`] : []),
    ...(showReviews ? samples(offer) : []),
  ];
}

function demandLabel(item: NonNullable<AuditChannelOffer['demand']>[number]) {
  return item.kind === 'sales' ? `${item.units}${item.atLeast ? '+' : ''} sold · ${item.period}` :
    `#${item.position} · ${item.metric === 'bestselling' ? 'Best sellers' : item.metric === 'reviewed' ? 'Most reviewed' : 'Most favorited'} · ${item.scope}`;
}

function profitRows(details: QuickAuditDetails, channel: AuditChannelSection) {
  const result = channel.profit;
  if (!result) return [];
  const {currency} = details;
  const tr = details.locale === 'tr';
  const inputs = result.inputs;
  const rows = [
    [tr ? 'Satış fiyatı' : 'Sale price',money(inputs.price,currency)],[tr ? 'Ürün maliyeti' : 'Product cost',money(details.productCost,currency)],
    [tr ? 'Komisyon' : 'Commission',inputs.commission === null ? 'Unavailable' : `${inputs.commission}%`],
    [tr ? 'Gönderim' : 'Shipping',money(inputs.shipping,currency)],[tr ? 'Ambalaj' : 'Packaging',money(inputs.packaging,currency)],
  ];
  if (result.missing.length) return [...rows,[tr ? 'Eksik girdiler' : 'Missing inputs',result.missing.map(key => (tr ? trProfitFields : missingLabels)[key]).join(', ')]];
  return [...rows,[tr ? 'Birim başına katkı' : 'Contribution per unit',money(result.contribution,currency)],[tr ? 'Katkı marjı' : 'Contribution margin',`${result.margin?.toFixed(2)}%`],
    [tr ? 'Başabaş fiyatı' : 'Break-even price',money(result.breakEven,currency)]];
}

function channelSummary(details: QuickAuditDetails, channel: AuditChannelSection) {
  if (channel.profit) {
    const tr = details.locale === 'tr';
    if (channel.profit.missing.length) return tr ? 'Eksik girdiler' : 'Missing inputs';
    return `${money(channel.profit.contribution,details.currency)} ${tr ? 'birim başına katkı' : 'contribution / unit'} · ${channel.profit.margin?.toFixed(2)}% ${tr ? 'marj' : 'margin'} · ${money(channel.profit.breakEven,details.currency)} ${tr ? 'başabaş' : 'break-even'}`;
  }
  const amounts = channel.offers.flatMap(offer => offer.price !== null ? [offer.price] : []);
  const reviews = channel.offers.reduce((count,offer) => count + (offer.feedback?.sampled ?? 0),0) +
    channel.places.reduce((count,place) => count + (place.feedback?.sampled ?? 0),0);
  const verified = channel.offers.filter(offer => offer.role === 'rival').length;
  return [
    ...(details.focus === 'competition' ? [`${verified} verified rival offers`] : []),
    ...(!details.insights && details.focus !== 'reviews' && amounts.length ? [`${money(Math.min(...amounts),details.currency)} – ${money(Math.max(...amounts),details.currency)}`] : []),
    ...(details.focus !== 'pricing' && reviews ? [`${reviews} written reviews sampled`] : []),
    ...(channel.places.length ? [`${channel.places.length} locations`] : []),
  ].join(' · ') || 'No comparable evidence';
}

export const profitBasis = 'Per-unit calculation before tax, based on the entered costs and fees.';
const trProfitBasis = 'Girilen maliyet ve ücretlere göre vergi öncesi birim başına hesaplama.';
const savedNameBasis = 'The report used the saved product name. No saved listing was available for this market.';

export function quickAuditWordSections(details: QuickAuditDetails) {
  if (details.insights) return competitiveAuditWordSections(details);
  const tr = details.locale === 'tr' && details.focus === 'profitability';
  const summary = [tr ? 'Kârlılık' : QUICK_AUDIT_FOCUSES[details.focus],...(details.sku ? [`SKU ${details.sku}`] : []),
    ...(details.focus === 'competition' ? [`${details.distinctRivals} distinct verified rivals`] : []),
    ...(details.focus === 'profitability' ? [tr ? trProfitBasis : profitBasis] : []),
    ...(details.focus !== 'profitability' && details.targetBasis === 'saved-name' ? [savedNameBasis] : []),
    ...details.channels.map(channel => `${channel.label} · ${channelSummary(details,channel)}`)];
  return [...auditDecisionWordSections(details),{title:tr ? 'Kanal karşılaştırması' : 'Channel comparison',lines:summary},...details.channels.map(channel => ({title:channel.label,lines:[
    ...(channel.profit ? profitRows(details,channel).map(([label,value]) => `${label} · ${value}`) : [
      ...channel.issues.map(issue => issueLabels[issue]),
      ...(details.focus === 'reviews' ? samples({feedback:channelReviews(channel)}) : []),
      ...(channel.fields ?? []).map(item => `${sourceFieldLabels[item.field]} · ${item.status}${item.checked ? ` (${item.verified}/${item.checked})` : ''}${item.issues?.length ? ` · ${item.issues.join(', ')}` : ''}`),
      ...channel.offers.flatMap(offer => [`${offer.name} · ${roles[offer.role]}`,offer.url,...offerLines(offer,details.focus),
        ...(offer.demand ?? []).flatMap(item => [demandLabel(item),item.url])]),
      ...channel.places.flatMap(place => [`${place.name} · ${place.location} · ${place.relationshipVerified ? 'Publisher directory verified' : 'Map listing, affiliation unverified'}`,place.url,
        ...(place.rating !== null ? [`${place.rating}/5`] : []),...samples(place),...(place.reviewSourceUrl ? [place.reviewSourceUrl] : [])]),
    ]),
  ]})),...details.comparisons.map(group => ({title:group.name,lines:group.offers.flatMap(({channel,offer}) =>
    [`${channel} · ${prices(offer).join(' · ') || 'Price unavailable'}`,offer.url])}))];
}

export default function QuickAuditResults({details}: {details:QuickAuditDetails}) {
  if (details.insights) return <QuickAuditInsights details={details} />;
  const tr = details.locale === 'tr' && details.focus === 'profitability';
  return <div className="space-y-5">
    <AuditDecisionPanel details={details} />
    <section className={panel} aria-labelledby="audit-channel-comparison">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="audit-channel-comparison" className="text-lg font-bold">{tr ? 'Kârlılık' : QUICK_AUDIT_FOCUSES[details.focus]}</h3>
        {details.sku && <p className="text-xs text-zinc-400">SKU {details.sku}</p>}
      </div>
      {details.focus === 'competition' && <p className="mb-3 text-sm text-zinc-300">{details.distinctRivals} distinct verified rivals across selected channels.</p>}
      {details.focus === 'profitability' && <p className="mb-3 text-sm text-zinc-300">{tr ? trProfitBasis : profitBasis}</p>}
      {details.focus !== 'profitability' && details.targetBasis === 'saved-name' && <p className="mb-3 text-sm text-zinc-300">{savedNameBasis}</p>}
      <table className="w-full text-left text-sm"><thead className="text-zinc-400"><tr><th className="py-2 pr-3">{tr ? 'Kanal' : 'Channel'}</th><th className="py-2">{tr ? 'Bulgular' : 'Key findings'}</th></tr></thead>
        <tbody className="divide-y divide-zinc-800">{details.channels.map(channel => <tr key={channel.channel}>
          <th scope="row" className="py-2 pr-3"><a className="text-orange-300 underline" href={`#audit-channel-${channel.channel}`}>{channel.label}</a></th>
          <td className="py-2 text-zinc-200">{channelSummary(details,channel)}</td>
        </tr>)}</tbody>
      </table>
    </section>
    {details.comparisons.length > 0 && <section className={panel + ' space-y-3'}>
      <h3 className="text-lg font-bold">Same products across channels</h3>
      <ul className="divide-y divide-zinc-800">{details.comparisons.map(group => <li key={group.offers[0].offer.url} className="space-y-2 py-3">
        <h4 className="font-semibold">{group.name}</h4><ul className="flex flex-wrap gap-3 text-sm">{group.offers.map(({channel,offer}) =>
          <li key={offer.url} className="rounded-lg border border-zinc-800 px-3 py-2"><ProductSource url={offer.url}>{channel}</ProductSource>
            <p className="text-zinc-300">{prices(offer).join(' · ') || 'Price unavailable'}</p></li>)}</ul>
      </li>)}</ul>
    </section>}
    {details.channels.map(channel => <section id={`audit-channel-${channel.channel}`} key={channel.channel} className={panel + ' scroll-mt-24 space-y-3'}>
      <h3 className="text-lg font-bold">{channel.label}</h3>
      {channel.profit ? <dl className="grid gap-3 sm:grid-cols-3">{profitRows(details,channel).map(([term,value]) => <div key={term}>
        <dt className="text-xs text-zinc-400">{term}</dt><dd className="font-semibold">{value}</dd>
      </div>)}</dl> : <>
        {!!channel.issues.length && <ul className="text-sm text-amber-200">{channel.issues.map(issue => <li key={issue}>{issueLabels[issue]}</li>)}</ul>}
        {!channel.offers.length && !channel.places.length && <p className="text-sm text-zinc-400">No listings or locations could be included for this channel.</p>}
        <SourceFieldCoverage fields={channel.fields} />
        {details.focus === 'reviews' && samples({feedback:channelReviews(channel)}).map(line => <p key={line} className="text-sm text-zinc-300">{line}</p>)}
        <ul className="divide-y divide-zinc-800">{channel.offers.map(offer => <li key={offer.url} className="space-y-2 py-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-2"><ProductSource url={offer.url}>{offer.name}</ProductSource>
            <span className="text-xs text-zinc-400">{roles[offer.role]}</span></div>
          <p className="text-zinc-300">{offerLines(offer,details.focus).join(' · ')}</p>
          {(offer.demand ?? []).map(item => <div key={demandLabel(item)} className="text-xs"><ProductSource url={item.url}>{demandLabel(item)}</ProductSource></div>)}
        </li>)}</ul>
        <ul className="divide-y divide-zinc-800">{channel.places.map(place => <li key={`${place.url}|${place.location}`} className="space-y-1 py-3 text-sm">
          <ProductSource url={place.url}>{place.name}</ProductSource><p>{place.location}</p>
          <p className="text-zinc-400">{place.relationshipVerified ? 'Publisher directory verified' : 'Map listing, affiliation unverified'}{place.rating !== null ? ` · ${place.rating}/5` : ''}</p>
          {samples(place).map(line => <p key={line} className="text-zinc-300">{line}</p>)}
          {place.reviewSourceUrl && <ProductSource url={place.reviewSourceUrl}>Review source</ProductSource>}
        </li>)}</ul>
      </>}
    </section>)}
  </div>;
}
