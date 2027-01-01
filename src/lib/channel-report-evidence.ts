import type { ChannelSelection } from './channel-selection';
import { canonicalUrl } from './arena-data';
import { hasMarketEvidence, hasMultipackLabel, normalizedText, productChannel, productTerms, samePackageCount, type Feedback } from './competition-evidence';
import type { WeeklyObservation } from './weekly-competition';

export type LocalCompetitor = {
  name: string;
  url: string;
  location: string;
  area: string;
  sourceChannel: string;
  observedAt: string;
  rating: number | null;
  reviews: number | null;
  relationshipVerified: boolean;
  feedback?: Feedback;
  reviewSourceUrl?: string;
};

const locationWords = (value: string) => normalizedText(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const addressWords = (value: string) => locationWords(value).replace(/\bblv\b/g, 'bulvari')
  .replace(/\bcd\b/g, 'caddesi').replace(/\bsk\b/g, 'sokak').replace(/\b(?:mah|mahallesi)\s+/g, '');

export function linkLocationReviews(publisher: LocalCompetitor[], maps: LocalCompetitor[]) {
  const paired = new Set<LocalCompetitor>();
  const verified = publisher.map(place => {
    const address = addressWords(place.location).split(' ');
    const name = locationWords(place.name);
    // Pair an exact address and branch name. A nearby result does not prove the relationship.
    const matching = maps.filter(item => {
      if (item.sourceChannel !== place.sourceChannel || locationWords(item.area) !== locationWords(place.area) ||
        locationWords(item.name) !== name) return false;
      const candidate = new Set(addressWords(item.location).split(' '));
      return address.every(word => candidate.has(word));
    });
    if (matching.length !== 1 || address.length < 4 || !address.some(word => /^\d/.test(word))) return place;
    const [match] = matching;
    paired.add(match);
    return { ...place,rating:match.rating,reviews:match.reviews,feedback:match.feedback,reviewSourceUrl:match.url };
  });
  return [...verified,...maps.filter(item => !paired.has(item))];
}

export const sourceFieldLabels = {
  price:'Price', stock:'Stock', sales:'Published sales', rank:'Official best-seller rank', rating:'Rating',
  'review-count':'Published ratings or reviews', 'positive-reviews':'Positive written reviews',
  'critical-reviews':'Low-rated written reviews', promotions:'Published campaigns or coupons',
  address:'Branch address', affiliation:'Official branch affiliation',
} as const;

export type SourceField = keyof typeof sourceFieldLabels;
type FieldIssue = 'no-match' | 'identity-unverified' | 'request-failed' | 'budget';
export type FieldCoverage = {
  field: SourceField;
  status: 'verified' | 'partial' | 'not-published' | 'unverified' | FieldIssue;
  checked: number;
  verified: number;
  publisherReportsNone?: number;
  issues?: FieldIssue[];
};

export type SourceAttempt = {
  source: string;
  status: 'verified' | 'demand-unverified' | 'no-comparable-offers' | 'relation-unverified' | 'identity-unverified' | 'empty' | 'unparsed' |
    'request-failed' | 'invalid-response' | 'budget' | 'unconfigured' | 'cancelled';
  fields?: SourceField[];
  rows: number;
  offers: number;
  httpStatus?: number;
};

export type ChannelSourceResult = {
  channel: string;
  status: 'observed' | 'incomplete' | 'unavailable' | 'budget';
  offers: number;
  verified: number;
  verifiedLocations?: number;
  source?: string;
  attempts?: SourceAttempt[];
  fields?: FieldCoverage[];
  marketOffers?: (Pick<WeeklyObservation, 'name' | 'url' | 'price' | 'currency' | 'availability' | 'rating' | 'reviewCount' | 'promotions' | 'contextLabel'> &
    { matchingRivalUrl?: string })[];
};

export function sameRivalOffer(rival: WeeklyObservation, offer: WeeklyObservation) {
  if (!rival.brand || !offer.brand || normalizedText(rival.brand) !== normalizedText(offer.brand)) return false;
  const multipack = hasMultipackLabel(rival.name);
  if (!samePackageCount(rival.name,offer.name)) return false;
  if (rival.gtin && offer.gtin) return rival.gtin === offer.gtin;
  const pack = rival.netContent;
  return !multipack && !!pack && pack.amount === offer.netContent?.amount && pack.unit === offer.netContent.unit &&
    productTerms(rival.name, rival.brand).sort().join(' ') === productTerms(offer.name, offer.brand).sort().join(' ');
}

export function linkRivalOffers(report: ChannelReportEvidence, rivals: WeeklyObservation[], offers: WeeklyObservation[]) {
  const primary = new Set(rivals.map(item => canonicalUrl(item.url)));
  for (const source of report.sources) {
    const matches = new Map<string, NonNullable<ChannelSourceResult['marketOffers']>[number]>();
    for (const offer of offers) {
      if (productChannel(offer.url).toLowerCase().replaceAll(' ', '-') !== source.channel ||
        primary.has(canonicalUrl(offer.url)) || offer.price === null || !offer.currency) continue;
      const rival = rivals.find(item => item.currency === offer.currency && productChannel(item.url) !== productChannel(offer.url) &&
        sameRivalOffer(item, offer));
      if (!rival || matches.has(rival.url)) continue;
      const { name, url, price, currency, availability, rating, reviewCount, promotions, contextLabel } = offer;
      matches.set(rival.url,{ name,url,price,currency,availability,rating,reviewCount,promotions,contextLabel,matchingRivalUrl:rival.url });
    }
    if (!matches.size) continue;
    const linked = [...matches.values()];
    source.marketOffers = [...linked, ...(source.marketOffers ?? []).filter(item =>
      !linked.some(match => canonicalUrl(match.url) === canonicalUrl(item.url)))].slice(0,5);
  }
}

export type ChannelReportEvidence = {
  selection: ChannelSelection;
  sources: ChannelSourceResult[];
  locations: LocalCompetitor[];
  reservedUsd: number;
  auditOffers?: WeeklyObservation[];
};

function measuredField(field: SourceField, checked: number, verified: number, history: SourceAttempt[], publisherReportsNone = 0): FieldCoverage {
  const attempts = history.filter(attempt => attempt.fields?.includes(field) || !checked && !attempt.fields);
  const reported = (status: SourceAttempt['status']) => attempts.some(attempt => attempt.status === status);
  const issues: FieldIssue[] = [];
  if (verified + publisherReportsNone < checked || !checked) {
    if (['request-failed','invalid-response','cancelled','unconfigured'].some(state => reported(state as SourceAttempt['status']))) issues.push('request-failed');
    if (reported('identity-unverified')) issues.push('identity-unverified');
    if (reported('budget')) issues.push('budget');
    if (reported('no-comparable-offers')) issues.push('no-match');
  }
  const status = verified ? verified === checked ? 'verified' : 'partial' :
    checked && checked === publisherReportsNone ? 'not-published' : issues[0] ?? 'unverified';
  return {field,checked,verified,status,...(publisherReportsNone ? {publisherReportsNone} : {}),...(issues.length ? {issues} : {})};
}

export function measureChannelFields(report: ChannelReportEvidence, offers: WeeklyObservation[]) {
  const byChannel = new Map<string,Map<string,WeeklyObservation>>();
  for (const offer of offers) {
    const key = canonicalUrl(offer.url);
    if (!key) continue;
    const channel = productChannel(offer.url).toLowerCase().replaceAll(' ', '-');
    const listings = byChannel.get(channel) ?? new Map<string,WeeklyObservation>();
    if (!listings.has(key)) listings.set(key,offer);
    byChannel.set(channel,listings);
  }
  for (const source of report.sources) {
    const attempts = source.attempts ?? [];
    const places = report.locations.filter(item => item.sourceChannel === source.channel);
    const affiliations = places.filter(item => item.relationshipVerified);
    if (['dealer','franchise','physical-store','retail-partner'].includes(source.channel)) {
      source.fields = [measuredField('address',places.length,places.filter(item => item.location).length,attempts),
        measuredField('affiliation',places.length,affiliations.length,attempts),
        measuredField('rating',affiliations.length,affiliations.filter(item => item.rating !== null).length,attempts),
        measuredField('review-count',affiliations.length,affiliations.filter(item => item.reviews !== null).length,attempts),
        measuredField('positive-reviews',affiliations.length,affiliations.filter(item => item.feedback?.positive).length,attempts),
        measuredField('critical-reviews',affiliations.length,affiliations.filter(item => item.feedback?.negative).length,attempts)];
      continue;
    }
    const listings = [...(byChannel.get(source.channel)?.values() ?? [])];
    const measures: [SourceField,(item: WeeklyObservation) => boolean][] = [
      ['price',item => item.price !== null && !!item.currency],['stock',item => !!item.availability],
      ['rating',item => item.rating !== null],['review-count',item => item.reviewCount !== null],
      ['positive-reviews',item => !!item.feedback?.positive],['critical-reviews',item => !!item.feedback?.negative],
      ['promotions',item => !!item.promotions?.some(label => !label.startsWith('Published list price:')) ||
        item.marketplacePricing?.displayed !== undefined || item.marketplacePricing?.membership !== undefined ||
        item.marketplacePricing?.app !== undefined],
    ];
    if (source.channel !== 'website') measures.splice(2,0,
      ['sales',item => hasMarketEvidence({...item,demand:item.demand?.filter(entry => entry.kind === 'sales')})],
      ['rank',item => hasMarketEvidence({...item,demand:item.demand?.filter(entry => entry.kind === 'rank')})]);
    source.fields = measures.map(([field,observed]) => measuredField(field,listings.length,listings.filter(observed).length,attempts,
      field === 'critical-reviews' ? listings.filter(item => item.noPublishedLowRatings && !item.feedback?.negative).length : 0));
  }
}
