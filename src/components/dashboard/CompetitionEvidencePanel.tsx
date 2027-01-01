import { canonicalUrl } from '@/src/lib/arena-data';
import { normalizedText, productChannel, type CompetitionEvidence, type Feedback } from '@/src/lib/competition-evidence';
import type { ChannelReportEvidence, ChannelSourceResult } from '@/src/lib/channel-report-evidence';
import { channelOptions } from '@/src/lib/channel-selection';
import type { WeeklyObservation } from '@/src/lib/weekly-competition';
import { money, panel, ProductSource } from './competition-report-ui';
import SourceFieldCoverage from './SourceFieldCoverage';
import { isTrendyolPrice, priceComparable, sameMarketplaceOffer, unitPrice } from '@/src/lib/weekly-product-comparison';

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
  const promoPrior = prior && (!isTrendyolPrice(item) || sameMarketplaceOffer(item,prior)) ? prior : undefined;
  const ended = promoPrior?.promotions?.filter(promotion => !promos.includes(promotion)) ?? [];
  const prices = item.marketplacePricing;
  const previous = promoPrior?.marketplacePricing;
  const priceLines = prices && ([
    [prices.standard !== undefined && prices.displayed !== undefined && prices.displayed < prices.standard
      ? 'Displayed promotional price' : 'Displayed price',prices.displayed,previous?.displayed,undefined],
    ['Membership price',prices.membership,previous?.membership,undefined],
    ['App price',prices.app,previous?.app,prices.appCode],
  ] as const).filter(([,amount]) => amount !== undefined && amount !== item.price);
  if (!item.demand?.length && !reportsCampaigns && !priceLines?.length) return null;
  return <div className="space-y-2 text-xs text-zinc-300">
    {item.demand?.map(evidence => {
      const previous = (evidence.kind === 'rank' ? prior : promoPrior)?.demand?.find(old => canonicalUrl(old.url) === canonicalUrl(evidence.url) &&
        (old.kind === 'rank' && evidence.kind === 'rank' && old.metric === evidence.metric &&
          normalizedText(old.scope) === normalizedText(evidence.scope) ||
        old.kind === 'sales' && evidence.kind === 'sales' && normalizedText(old.period) === normalizedText(evidence.period)));
      return <div key={JSON.stringify(evidence)}>
        <ProductSource url={evidence.url}>{evidence.kind === 'rank'
          ? `#${evidence.position} · ${evidence.metric === 'bestselling' ? 'Best sellers' : evidence.metric === 'favorited' ? 'Most favorited' : 'Most reviewed'} · ${evidence.scope}`
          : `${evidence.units.toLocaleString('en')}${evidence.atLeast ? '+' : ''} sold · ${evidence.period}`}</ProductSource>
        {previous?.kind === 'rank' && evidence.kind === 'rank' && previous.position !== evidence.position &&
          <p>Rank · #{previous.position} → #{evidence.position}</p>}
        {previous?.kind === 'sales' && evidence.kind === 'sales' &&
          (previous.units !== evidence.units || previous.atLeast !== evidence.atLeast) &&
          <p>{previous.atLeast || evidence.atLeast ? 'Published sales badge' : 'Published sales'} · {previous.units.toLocaleString('en')}{previous.atLeast ? '+' : ''} → {evidence.units.toLocaleString('en')}{evidence.atLeast ? '+' : ''}</p>}
      </div>;
    })}
    {(reportsCampaigns || !!priceLines?.length) && <div className="space-y-1">
      <p className="font-semibold text-white">Campaigns and coupons</p>
      {!!priceLines?.length && <ul>{priceLines.map(([label,amount,old,code]) => <li key={label}>{label} · {old !== undefined && old !== amount && <>
        {money(old,item.currency)} → </>}{money(amount ?? null,item.currency)}{code && <> · Code {code}</>}</li>)}</ul>}
      {promos.length ? <ul>{promos.map(label => <li key={label}>{label}{promoPrior?.promotions && !promoPrior.promotions.includes(label) ? ' · newly observed' : ''}</li>)}</ul>
        : reportsCampaigns && !priceLines?.length && <p className="text-zinc-400">No public promotion observed.</p>}
      {reportsCampaigns && !!ended.length && <p className="text-zinc-400">No longer shown · {ended.join(' · ')}</p>}
    </div>}
  </div>;
}

function sourceStatus(source: ChannelSourceResult) {
  if (source.verifiedLocations) return `${source.verifiedLocations} locations verified against the publisher’s directory`;
  if (source.verified) return `${source.verified} listings with public demand evidence`;
  if (source.status === 'budget') return 'Outside this run’s source budget';
  if (source.attempts?.some(item => item.status === 'identity-unverified')) return 'Source returned data for a different product variant';
  if (source.offers) return `${source.offers} observations · required evidence unverified`;
  if (source.attempts?.some(item => item.status === 'request-failed' || item.status === 'cancelled')) return 'Source could not be read';
  if (source.attempts?.some(item => item.status === 'unparsed')) return 'Publisher data could not be matched to product fields';
  return 'No matching observations returned';
}

export default function CompetitionEvidencePanel({ evidence, rivals, channels, categoryProduct }: {
  evidence: CompetitionEvidence; rivals: WeeklyObservation[]; channels?: ChannelReportEvidence; categoryProduct?: WeeklyObservation;
}) {
  const { coverage, ownOffers, previousOwnOffers } = evidence;
  const missing = coverage.selectedChannels.filter(channel => !coverage.channelsWithOffers.includes(channel));
  const options = channels && channelOptions(channels.selection.market);
  const label = (id: string) => (options ? [...options.online, ...options.offline].find(item => item.id === id)?.label : undefined) ?? id;
  const currency = categoryProduct ? categoryProduct.currency : ownOffers[0]?.currency;
  const unit = categoryProduct && unitPrice(categoryProduct)?.unit;
  const prices = rivals.flatMap(item => {
    if (item.currency !== currency || item.price === null) return [];
    if (!categoryProduct) return [item.price];
    const price = unitPrice(item);
    return price && price.unit === unit ? [price.amount] : [];
  }).sort((a,b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2;
  return <>
    <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Verified coverage</h3>
      <p className="text-sm text-zinc-300">{coverage.verified} distinct rivals with published sales figures or a best-seller rank.</p>
      <p className="text-sm text-zinc-400">{coverage.candidates} offers checked · {coverage.relevant} matched the product type</p>
      <p className="text-sm text-zinc-400">Observed channels · {coverage.channelsWithOffers.join(', ')}</p>
      {!channels?.sources.length && missing.length > 0 && <p className="text-sm text-zinc-400">No qualifying listing verified · {missing.join(', ')}</p>}
      {!!channels?.sources.length && <ul className="space-y-2 text-sm text-zinc-400">
        {channels.sources.map(source => <li key={source.channel}>
          {label(source.channel)} · {sourceStatus(source)}
          <SourceFieldCoverage fields={source.fields} />
          {source.marketOffers?.some(offer => offer.matchingRivalUrl || source.status === 'incomplete') && <ul className="ml-3 mt-1 space-y-1 text-xs">
            {source.marketOffers.filter(offer => offer.matchingRivalUrl || source.status === 'incomplete').slice(0, 3).map(offer => <li key={offer.url}>
              <ProductSource url={offer.url}>{offer.name}</ProductSource>
              {offer.matchingRivalUrl && <span> · Same rival on this channel</span>}
              {offer.price !== null && <> · {money(offer.price,offer.currency)}</>}
              {offer.availability && <> · {offer.availability}</>}
              {offer.promotions?.map(promotion => <span className="block" key={promotion}>{promotion}</span>)}
            </li>)}
          </ul>}
        </li>)}
      </ul>}
      {!!channels?.locations.length && <ul className="divide-y divide-zinc-800 text-sm text-zinc-300">
        {channels.locations.slice(0, 12).map(item => <li className="py-2" key={`${item.sourceChannel}|${item.url}|${item.location}`}>
          <ProductSource url={item.url}>{item.name}</ProductSource>
          <span> · {label(item.sourceChannel)} · {item.location}{item.rating !== null ? ` · ${item.rating}/5` : ''}{item.reviews !== null ? ` · ${item.reviews} ratings` : ''}</span>
          <span className="block text-xs text-zinc-400">{item.relationshipVerified ? 'Publisher directory verified' : 'Map listing · affiliation unverified'}
            {item.reviewSourceUrl && <> · <ProductSource url={item.reviewSourceUrl}>Rating source</ProductSource></>}
          </span>
        </li>)}
      </ul>}
    </section>
    {prices.length > 0 && currency && <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Category price and promotion snapshot</h3>
      <p className="text-sm text-zinc-300">{prices.length} verified rival offers ranged from {money(prices[0], currency)} to {money(prices[prices.length - 1], currency)} per {unit ?? 'listing'}. The median was {money(median, currency)}.</p>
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
              {priceComparable(item,prior) && <>Price · {money(prior.price, prior.currency)} → {money(item.price, item.currency)}. </>}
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
