import type { AuditMarket } from './audit-markets';
import { canonicalUrl } from './arena-data';
import type { ChannelReportEvidence, ChannelSourceResult, LocalCompetitor } from './channel-report-evidence';
import { channelOptions, type ChannelSelection } from './channel-selection';
import { demandFromText, feedbackFromReviews, hasComparableProductName, hasMarketEvidence, marketAcceptsListing, normalizedText, packFromLabel, productChannel, type DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import { ReportBudget, runCappedActor } from './report-budget';
import { competitionDay, type WeeklyObservation } from './weekly-competition';

type RecordRow = Record<string, unknown>;
type Source = { actor: string; cap: number; input: object; seconds?: number };

const record = (input: unknown): RecordRow => input && typeof input === 'object' && !Array.isArray(input) ? input as RecordRow : {};
const records = (input: unknown): RecordRow[] => Array.isArray(input) ? input.map(record) : [];
const value = (input: unknown) => typeof input === 'string' ? input.trim() : '';
const https = (input: unknown) => typeof input === 'string' ? publicUrl(input) : null;
const finite = (input: unknown) => typeof input === 'number' && Number.isFinite(input) ? input : null;
const count = (input: unknown) => {
  const parsed = typeof input === 'string' && /^[\d.,\s]+$/.test(input) ? Number(input.replace(/[.,\s]/g, '')) : finite(input);
  return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};
const ratingValue = (input: unknown) => {
  const result = typeof input === 'string' && /^\d(?:[.,]\d+)?$/.test(input) ? Number(input.replace(',', '.')) : finite(input);
  return result !== null && result >= 0 && result <= 5 ? result : null;
};

export function channelMarketplaces(selection: ChannelSelection) {
  return channelOptions(selection.market).online.filter(item => item.id !== 'website' && selection.channels.includes(item.id))
    .map(item => item.id.startsWith('amazon.') ? item.id : item.label);
}

const amazonReviewMarkets: Record<string, string> = { US:'us', GB:'uk', DE:'de', FR:'fr', IT:'it', ES:'es' };

const offlineTerms: Record<string, [string, string]> = {
  'physical-store':['retail store','mağaza'], franchise:['franchise','franchise'], dealer:['dealer','bayi'],
  'retail-partner':['retail partner','perakende satış noktası'],
};

export function reportCurrency(code: string) {
  return ({ TR:'TRY', US:'USD', GB:'GBP', PL:'PLN' } as Record<string, string>)[code] ?? 'EUR';
}

function sourceFor(channel: string, market: AuditMarket, query: string, links: string[], weekly: boolean): Source | undefined {
  const exact = links.find(url => productChannel(url).toLowerCase() === channel.replaceAll('-', ' '));
  if (channel.startsWith('amazon.') && channel === market.amazonHost) return {
    actor:'alfalfa~amazon-product-scraper', cap:weekly ? 0.013 : 0.035, seconds:weekly ? 24 : 32,
    input:{ domain:market.amazonHost, keywords:[query], ...(exact ? { startUrls:[exact] } : {}),
      maxItems:weekly ? 8 : 16, scrapeDetails:true, includeSponsored:false, sort:'best-sellers', maxConcurrency:3 },
  };
  switch (channel) {
    case 'hepsiburada':
      return { actor:'parsebird~hepsiburada-scraper', cap:weekly ? 0.009 : 0.024,
        input:{ queries:[query], ...(exact ? { startUrls:[exact] } : {}),
          limit:weekly ? 4 : 8, enrich_data:!weekly, get_reviews:!weekly, max_reviews:3 } };
    case 'n11':
      return { actor:'solidcode~n11-scraper', cap:weekly ? 0.009 : 0.029,
        input:{ searchQueries:[query], ...(exact ? { productUrls:[exact] } : {}),
          maxProductsPerQuery:weekly ? 4 : 8, scrapeProductDetails:true } };
    case 'pazarama':
      return { actor:'dodoflix~pazarama-scraper', cap:weekly ? 0.01 : 0.02,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'cok-satanlar',
          maxItems:weekly ? 5 : 9, maxItemsPerSource:weekly ? 4 : 8, maxConcurrency:3, scrapeDetails:true } };
    case 'walmart-marketplace':
      return { actor:'topapi~walmart-scraper', cap:weekly ? 0.012 : 0.035,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'best_seller', excludeSponsored:true,
          maxItems:weekly ? 8 : 14, maxItemsPerSearch:weekly ? 8 : 13, maxPagesPerSearch:1,
          includeDetails:!weekly, includeReviews:true, maxReviewsPerProduct:weekly ? 1 : 3 } };
    case 'allegro':
      return { actor:'scrapersdelight~allegro-scraper', cap:weekly ? 0.012 : 0.035,
        input:{ marketplace:'pl', searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'popularity',
          maxItems:weekly ? 8 : 12, maxItemsPerQuery:weekly ? 8 : 11, maxPagesPerQuery:1, includeDetails:!weekly,
          includeSponsored:false, includeSellerContact:false, proxyConfiguration:{ useApifyProxy:false } } };
  }
}

function classifyReviews(rows: RecordRow[]) {
  return feedbackFromReviews(rows.flatMap(row => {
    const text = value(row.text ?? row.body ?? row.reviewText ?? row.review_text ?? row.content);
    const rating = ratingValue(row.rating ?? row.stars ?? row.starsRating);
    return text && rating !== null ? [{ text, rating }] : [];
  }));
}

export function marketplaceSourceOffers(channel: string, market: AuditMarket, rows: unknown[], observedAt: Date): WeeklyObservation[] {
  const expectedChannel = channel.replaceAll('-', ' ');
  const today = competitionDay(observedAt.getTime());
  const expectedCurrency = reportCurrency(market.code);
  const reviews = records(rows).filter(row => row.itemType === 'review');
  return records(rows).flatMap(row => {
    if (row.isSponsored || row.sponsored || row.itemType === 'review') return [];
    const url = https(row.url ?? row.productUrl);
    const name = value(row.title ?? row.name);
    if (!url?.startsWith('https:') || !name || productChannel(url).toLowerCase() !== expectedChannel ||
      !marketAcceptsListing(url, market.code, market.amazonHost)) return [];
    const timestamp = value(row.scrapedAt);
    if (timestamp && (!Number.isFinite(Date.parse(timestamp)) || competitionDay(Date.parse(timestamp)) !== today)) return [];

    const priceInfo = record(row.price);
    const pricing = record(row.pricing);
    const details = record(row.details);
    const reviewInfo = record(row.reviews);
    const price = finite(row.price ?? pricing.current_price) ?? finite(priceInfo.value);
    const currency = value(row.currency ?? priceInfo.currency ?? pricing.currency);
    if (price === null || price < 0 || currency !== expectedCurrency) return [];

    const availability = typeof row.inStock === 'boolean' ? row.inStock ? 'in stock' : 'out of stock' as const : null;
    const oldPrice = finite(row.originalPrice ?? row.wasPrice ?? pricing.original_price);
    const label = value(row.promoLabel ?? row.lowestPriceBadge);
    const cartPrice = finite(row.cartPrice);
    const promotions = [
      ...(oldPrice !== null && oldPrice > price ? [`Published list price: ${oldPrice} ${currency}`] : []),
      ...(cartPrice !== null && cartPrice < price ? [`Published cart price: ${cartPrice} ${currency}`] : []),
      ...(label ? [label] : []),
      ...(row.rollback ? ['Rollback'] : []), ...(row.clearance ? ['Clearance'] : []),
    ];
    const demand: DemandEvidence[] = [];
    if (channel.startsWith('amazon.')) {
      for (const rank of records(row.bestsellerRanks)) {
        const source = https(rank.url);
        const position = count(rank.rank);
        const scope = value(rank.category);
        if (source?.startsWith('https:') && productChannel(source) === market.amazonHost && position && scope) {
          demand.push({ kind:'rank', metric:'bestselling', scope, position, url:source });
        }
      }
      const badge = demandFromText(value(row.monthlyPurchaseVolume), url);
      if (badge) demand.push(badge);
    }
    if (channel === 'walmart-marketplace') {
      const badge = value(row.boughtSinceYesterdayText).match(/^([\d,.]+)([kKmM])?(\+)? bought since yesterday$/i);
      const units = badge && (badge[2] ? Number(badge[1].replaceAll(',', '')) * (badge[2].toLowerCase() === 'k' ? 1000 : 1_000_000) : count(badge[1]));
      if (badge && units && Number.isSafeInteger(units)) {
        demand.push({ kind:'sales', units, atLeast:Boolean(badge[3]), period:'Since yesterday', url });
      }
    }
    const feedback = classifyReviews([
      ...records(row.reviews), ...records(details.topReviews), ...records(row.productPageReviews),
      ...records(row.sampledReviews),
      ...reviews.filter(review => row.usItemId && review.usItemId === row.usItemId),
    ]);
    const reviewCount = count(row.reviewCount ?? row.reviewsCount ?? row.numberOfReviews ?? row.ratingCount ?? reviewInfo.count);
    const brand = value(row.brand ?? record(row.attributes).brand ?? details.brand);
    const contextLabel = channel === 'allegro' && count(row.recentBuyers) && value(row.popularityLabel) ? value(row.popularityLabel) : undefined;
    return [{
      name, url, collectedAt:timestamp || observedAt.toISOString(), brand:brand || undefined,
      price, currency, availability,
      rating:ratingValue(row.rating ?? row.averageRating ?? row.stars ?? reviewInfo.rating),
      reviewCount, reviewCountKind:channel.startsWith('amazon.') || channel === 'allegro' || channel === 'hepsiburada' ? 'ratings' : 'reviews',
      promotions, demand, contextLabel, ...(feedback.sampled ? { feedback } : {}),
      netContent:packFromLabel(name), themes:feedback.topics.map(topic => topic.topic),
    }];
  });
}

async function amazonWithReviews(rows: unknown[], request: ChannelRequest) {
  const country = amazonReviewMarkets[request.market.code];
  if (!country) return rows;
  const products = records(rows);
  const ids = [...new Set(products.filter(row => !row.isSponsored && hasComparableProductName(value(row.title), request.terms))
    .map(row => value(row.asin)).filter(id => /^[A-Z0-9]{10}$/.test(id)))].slice(0, 8);
  if (!ids.length) return rows;
  const amount = Math.min(request.budget.remaining, request.weekly ? 0.017 : 0.06);
  if (amount < 0.0018) return rows;
  const recent = { products:ids, country, sort:'recent', includeTopReviewsFallback:true };
  const lowCap = request.weekly ? 0 : 0.035;
  const [samples, focused] = await Promise.all([
    runCappedActor('jdtpnjtp~amazon-reviews', { ...recent, starFilter:'all_stars', maxReviewsPerAsin:request.weekly ? 2 : 5 },
      amount, request.budget, request.signal, 12),
    lowCap ? runCappedActor('jdtpnjtp~amazon-reviews', { ...recent, starFilter:'critical', maxReviewsPerAsin:3 },
      lowCap, request.budget, request.signal, 12) : [],
  ]);
  const accepted = records([...samples, ...focused]).filter(row => row.marketplace === country && !row.error_code);
  return products.map(row => ({ ...row, sampledReviews:accepted.filter(review => review.asin === row.asin) }));
}

export async function identifyMarketplaceProduct(url: string, market: AuditMarket, budget: ReportBudget, signal: AbortSignal) {
  const channel = productChannel(url).toLowerCase().replaceAll(' ', '-');
  const source = sourceFor(channel, market, '', [url], false);
  if (!source) return undefined;
  const { input } = source;
  const direct = Object.fromEntries(Object.entries(input).filter(([key]) => !['keywords', 'queries', 'searchQueries'].includes(key)));
  const observedAt = new Date();
  const rows = await runCappedActor(source.actor, { ...direct, maxItems:1 }, 0.012, budget, signal, 12);
  return marketplaceSourceOffers(channel, market, rows, observedAt).find(item => canonicalUrl(item.url) === canonicalUrl(url));
}

function mapsLocations(rows: unknown[], market: AuditMarket, area: string, sourceChannel: string, observedAt: Date): LocalCompetitor[] {
  return records(rows).flatMap(row => {
    const url = https(row.googleMapsUri);
    const location = value(row.formattedAddress);
    const name = value(row.title);
    const matchesArea = [location, value(row.area), value(row.state), value(row.city)]
      .some(field => normalizedText(field).includes(normalizedText(area)));
    if (!url?.startsWith('https://maps.google.com/') || row.countryCode !== market.code || !matchesArea ||
      row.isAdvertisement || !location || !name) return [];
    return [{
      name, url, location, area, sourceChannel, observedAt:observedAt.toISOString(),
      reviews:count(row.reviewCount), rating:ratingValue(row.rating), relationshipVerified:false,
      feedback:classifyReviews(records(row.featuredReviews)),
    }];
  });
}

type ChannelCollection = { offers: WeeklyObservation[]; report: ChannelReportEvidence };
type ChannelRequest = {
  selection: ChannelSelection; market: AuditMarket; query: string; terms: string[]; links: string[];
  weekly: boolean; observedAt: Date; budget: ReportBudget; signal: AbortSignal;
};

export async function collectChannelSources(input: ChannelRequest): Promise<ChannelCollection> {
  const { selection, market, query, terms, links, weekly, observedAt, budget, signal } = input;
  const offline = selection.channels.filter(id => id in offlineTerms);
  const channels = selection.channels.filter(id => !offline.includes(id) && id !== 'trendyol' && id !== 'website');
  // Start the sources that can verify demand before sources with offer context only.
  const fetchChannel = async (channel: string) => {
    const source = sourceFor(channel, market, query, links, weekly);
    if (!source) return { channel, status:'unavailable' as const, offers:[], source:undefined };
    if (source.cap > budget.remaining) return { channel, status:'budget' as const, offers:[], source:source.actor };
    const rows = await runCappedActor(source.actor, source.input, source.cap, budget, signal, source.seconds ?? (weekly ? 21 : 30));
    const hydrated = channel.startsWith('amazon.') && budget.remaining >= 0.0018 ? await amazonWithReviews(rows, input) : rows;
    const offers = marketplaceSourceOffers(channel, market, hydrated, observedAt).filter(item => hasComparableProductName(item.name, terms));
    return { channel, status:offers.length ? 'observed' as const : 'unavailable' as const, offers, source:source.actor };
  };
  const week = Math.floor((observedAt.getTime() - Date.UTC(1970, 0, 5)) / 604_800_000);
  const rotate = <T,>(items: T[]) => {
    const offset = weekly && items.length ? week % items.length : 0;
    return [...items.slice(offset), ...items.slice(0, offset)];
  };
  const demandChannels = channels.filter(id => /^(?:amazon\.|walmart)/.test(id));
  const otherChannels = rotate(channels.filter(id => !demandChannels.includes(id)));
  const actor = 'kaix~google-maps-places-scraper';
  const mapsCap = 0.01;
  const areas = [...new Set(selection.locations.map(location => location.split(' · ')[0]))];
  const maps = () => rotate(offline).map(async channel => {
    if (mapsCap > budget.remaining) return { channel, status:'budget' as const, places:[] };
    const found = await Promise.all(rotate(areas).slice(0, weekly ? 1 : 3).map(async area => {
      const term = offlineTerms[channel][market.code === 'TR' ? 1 : 0];
      const rows = await runCappedActor(actor, {
        query:`${query} ${term}`, location:`${area}, ${market.label}`,
        country:market.code, maxResults:6, includeRichFields:true, includeContacts:false,
        language:market.code === 'TR' ? 'tr' : 'en',
      }, mapsCap, budget, signal, weekly ? 14 : 23);
      return mapsLocations(rows, market, area, channel, observedAt);
    }));
    const places = found.flat();
    return { channel, status:places.length ? 'incomplete' as const : 'unavailable' as const, places };
  });
  const primary = demandChannels.map(fetchChannel);
  // When both kinds are selected and the weekly budget only admits one extra source,
  // alternate local lookups and offer lookups across weeks.
  const earlyMaps = offline.length && weekly && week % 2 === 0 ? maps() : null;
  const online = [...primary, ...otherChannels.map(fetchChannel)];
  const [results, localResults] = await Promise.all([Promise.all(online), Promise.all(earlyMaps ?? maps())]);
  const locations = localResults.flatMap(result => result.places)
    .filter((item, index, all) => all.findIndex(place => canonicalUrl(place.url) === canonicalUrl(item.url) &&
      place.sourceChannel === item.sourceChannel && place.area === item.area) === index);
  const sources: ChannelSourceResult[] = results.map(result => {
    const verified = result.offers.filter(hasMarketEvidence).length;
    return {
      channel:result.channel, source:result.source, offers:result.offers.length, verified,
      status:result.status === 'observed' && !verified ? 'incomplete' : result.status,
      marketOffers:result.offers.slice(0, 5).map(({name, url, price, currency, rating, reviewCount, promotions, contextLabel}) =>
        ({ name, url, price, currency, rating, reviewCount, promotions, contextLabel })),
    };
  });
  for (const result of localResults) {
    const offers = locations.filter(place => place.sourceChannel === result.channel).length;
    sources.push({ channel:result.channel, offers, verified:0, source:actor, status:result.status });
  }
  return { offers:results.flatMap(result => result.offers), report:{ selection, locations, sources, reservedUsd:budget.reserved } };
}
