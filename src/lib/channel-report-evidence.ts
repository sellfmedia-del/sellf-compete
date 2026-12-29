import type { ChannelSelection } from './channel-selection';
import { canonicalUrl } from './arena-data';
import { normalizedText, productChannel, productTerms, type Feedback } from './competition-evidence';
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

export type SourceAttempt = {
  source: string;
  status: 'verified' | 'demand-unverified' | 'no-comparable-offers' | 'relation-unverified' | 'identity-unverified' | 'empty' | 'unparsed' |
    'request-failed' | 'invalid-response' | 'budget' | 'unconfigured' | 'cancelled';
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
  marketOffers?: (Pick<WeeklyObservation, 'name' | 'url' | 'price' | 'currency' | 'availability' | 'rating' | 'reviewCount' | 'promotions' | 'contextLabel'> &
    { matchingRivalUrl?: string })[];
};

function sameRivalOffer(rival: WeeklyObservation, offer: WeeklyObservation) {
  if (!rival.brand || !offer.brand || normalizedText(rival.brand) !== normalizedText(offer.brand)) return false;
  if (rival.gtin && offer.gtin) return rival.gtin === offer.gtin;
  const pack = rival.netContent;
  return !!pack && pack.amount === offer.netContent?.amount && pack.unit === offer.netContent.unit &&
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
};
