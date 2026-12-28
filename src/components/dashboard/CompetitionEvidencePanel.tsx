import { canonicalUrl } from '@/src/lib/arena-data';
import { normalizedText, productChannel, type CompetitionEvidence, type Feedback } from '@/src/lib/competition-evidence';
import type { WeeklyObservation } from '@/src/lib/weekly-competition';
import { money, panel, ProductSource } from './competition-report-ui';

function ReviewThemes({ feedback }: { feedback: Feedback }) {
  return <>
    <p className="text-sm text-zinc-400">{feedback.sampled} written reviews with ratings · {feedback.positive} positive · {feedback.negative} negative</p>
    {feedback.focusedLowRatings && <p className="text-xs text-zinc-400">Low-rated reviews were sampled separately. Counts describe the sample.</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      {(['positive', 'negative'] as const).map(polarity => {
        const topics = feedback.topics.filter(topic => topic[polarity]).sort((a, b) => b[polarity] - a[polarity]).slice(0, 5);
        return <div key={polarity}>
          <p className="text-sm font-semibold">{polarity === 'positive' ? 'Most common positives' : 'Most common negatives'}</p>
          {topics.length ? <ul className="mt-1 space-y-1 text-sm text-zinc-300">
            {topics.map(topic => <li key={topic.topic}>{topic.topic} · {topic[polarity]}</li>)}
          </ul> : <p className="mt-1 text-sm text-zinc-400">No recurring topics in this sample.</p>}
        </div>;
      })}
    </div>
  </>;
}

export function DemandAndPromotion({ item, prior }: { item: WeeklyObservation; prior?: WeeklyObservation }) {
  const reportsCampaigns = Array.isArray(item.promotions);
  const promos = item.promotions ?? [];
  const ended = prior?.promotions?.filter(promotion => !promos.includes(promotion)) ?? [];
  if (!item.demand?.length && !reportsCampaigns) return null;
  return <div className="space-y-2 text-xs text-zinc-300">
    {item.demand?.map(evidence => {
      const previous = prior?.demand?.find(old => canonicalUrl(old.url) === canonicalUrl(evidence.url) &&
        (old.kind === 'rank' && evidence.kind === 'rank' && old.metric === evidence.metric &&
          normalizedText(old.scope) === normalizedText(evidence.scope) ||
        old.kind === 'sales' && evidence.kind === 'sales' && normalizedText(old.period) === normalizedText(evidence.period)));
      return <div key={JSON.stringify(evidence)}>
        <ProductSource url={evidence.url}>{evidence.kind === 'rank'
          ? `#${evidence.position} · ${evidence.metric === 'bestselling' ? 'Best sellers' : evidence.metric === 'favorited' ? 'Most favorited' : 'Most reviewed'} · ${evidence.scope}`
          : `${evidence.units.toLocaleString('en')}${evidence.atLeast ? '+' : ''} sold · ${evidence.period}`}</ProductSource>
        {previous?.kind === 'rank' && evidence.kind === 'rank' && previous.position !== evidence.position &&
          <p>Rank · #{previous.position} → #{evidence.position}</p>}
        {previous?.kind === 'sales' && evidence.kind === 'sales' && !previous.atLeast && !evidence.atLeast && previous.units !== evidence.units &&
          <p>Published sales · {previous.units.toLocaleString('en')} → {evidence.units.toLocaleString('en')}</p>}
      </div>;
    })}
    {reportsCampaigns && <div className="space-y-1">
      <p className="font-semibold text-white">Campaigns and coupons</p>
      {promos.length ? <ul>{promos.map(label => <li key={label}>{label}{prior?.promotions && !prior.promotions.includes(label) ? ' · newly observed' : ''}</li>)}</ul>
        : <p className="text-zinc-400">No public promotion observed.</p>}
      {!!ended.length && <p className="text-zinc-400">No longer shown · {ended.join(' · ')}</p>}
    </div>}
  </div>;
}

export default function CompetitionEvidencePanel({ evidence, rivals }: { evidence: CompetitionEvidence; rivals: WeeklyObservation[] }) {
  const { coverage, ownOffers, previousOwnOffers } = evidence;
  const missing = coverage.selectedChannels.filter(channel => !coverage.channelsWithOffers.includes(channel));
  const currency = ownOffers[0]?.currency;
  const prices = rivals.flatMap(item => item.currency === currency && item.price !== null ? [item.price] : []).sort((a, b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2;
  return <>
    <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Verified coverage</h3>
      <p className="text-sm text-zinc-300">{coverage.verified} distinct rivals with published sales figures or a best-seller rank.</p>
      <p className="text-sm text-zinc-400">{coverage.candidates} offers checked · {coverage.relevant} matched the product type</p>
      <p className="text-sm text-zinc-400">Observed channels · {coverage.channelsWithOffers.join(', ')}</p>
      {missing.length > 0 && <p className="text-sm text-zinc-400">No qualifying listing verified · {missing.join(', ')}</p>}
    </section>
    {prices.length > 0 && currency && <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Category price and promotion snapshot</h3>
      <p className="text-sm text-zinc-300">{prices.length} verified rival offers ranged from {money(prices[0], currency)} to {money(prices[prices.length - 1], currency)} per listing. The median was {money(median, currency)}.</p>
      <p className="text-sm text-zinc-400">{rivals.filter(item => item.promotions?.some(promotion => !promotion.startsWith('Published list price:'))).length} rivals showed a public campaign or coupon.</p>
    </section>}
    <section className={panel + ' space-y-3'}>
      <h3 className="font-bold">Your product by channel</h3>
      <ul className="divide-y divide-zinc-800">
        {ownOffers.map(item => {
          const prior = previousOwnOffers?.find(old => old.url === item.url && old.currency === item.currency);
          return <li key={item.url} className="space-y-2 py-3 text-sm">
            <ProductSource url={item.url}>{productChannel(item.url)} · {item.name}</ProductSource>
            <p>{money(item.price, item.currency)} · {item.availability} · {item.rating}/5 · {item.reviewCount} published ratings or reviews</p>
            {prior && <p className="text-xs text-zinc-400">
              {prior.price != null && <>Price · {money(prior.price, prior.currency)} → {money(item.price, item.currency)}. </>}
              {prior.reviewCountKind === item.reviewCountKind && prior.reviewCount != null && item.reviewCount != null && <>Review count · {prior.reviewCount} → {item.reviewCount}.</>}
            </p>}
            <DemandAndPromotion item={item} prior={prior} />
          </li>;
        })}
      </ul>
    </section>
    <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Rival brands</h3>
      <ul className="divide-y divide-zinc-800">
        {evidence.brands.map(brand => <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={brand.name}>
          <ProductSource url={brand.url}>{brand.name}</ProductSource>
          <span>{brand.count} verified {brand.count === 1 ? 'product' : 'products'} · {brand.channels.join(', ')}</span>
        </li>)}
      </ul>
    </section>
    <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Fast-rising newcomers</h3>
      {evidence.newcomers.length ? <ul className="divide-y divide-zinc-800">
        {evidence.newcomers.map(item => <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={item.url}>
          <ProductSource url={item.url}>{item.name}</ProductSource>
          <span>{item.sales ? `${item.before} → ${item.atLeast ? 'at least ' : ''}${item.after} sold` : `#${item.before} → #${item.after}`} · {item.scope}</span>
        </li>)}
      </ul> : <p className="text-sm text-zinc-400">{evidence.trendAvailable
        ? 'No verified newcomer met the measured demand growth threshold.'
        : 'A comparable demand observation is needed to verify fast risers.'}</p>}
    </section>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={panel + ' space-y-3'}>
        <h3 className="font-bold">What buyers say about your product</h3>
        <ReviewThemes feedback={evidence.productFeedback} />
        <p className="text-xs text-zinc-400">Based on verified listings of this product.</p>
      </section>
      <section className={panel + ' space-y-3'}>
        <h3 className="font-bold">What buyers say across the category</h3>
        <ReviewThemes feedback={evidence.categoryFeedback} />
        <p className="text-xs text-zinc-400">Based on the {rivals.filter(item => item.feedback?.sampled).length} verified rival products with written reviews in this sample.</p>
      </section>
    </div>
  </>;
}
