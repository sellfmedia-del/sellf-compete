import type { AuditMarket } from './audit-markets';
import { canonicalUrl } from './arena-data';
import type { ChannelReportEvidence, ChannelSourceResult, LocalCompetitor, SourceAttempt } from './channel-report-evidence';
import { channelOptions, type ChannelSelection } from './channel-selection';
import { demandFromText, feedbackFromReviews, hasComparableProductName, hasMarketEvidence, marketAcceptsListing, MIN_VERIFIED_RIVALS, normalizedText, packFromLabel, productChannel, type DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import { mergeMarketplaceObservations } from './marketplace-competition-source';
import { readCappedActor, ReportBudget, runCappedActor, type ActorRead } from './report-budget';
import { discoverAllegroRanks, discoverSortedCategory, knownSortedCategory, n11CategoryPositions, pazaramaCategoryPositions } from './publisher-category';
import { lookupPublisherDirectory, type ReportPublisher } from './publisher-retail-directory';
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
      return { actor:'topapi~hepsiburada-scraper', cap:weekly ? 0.009 : 0.026,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'best_selling', skipSponsored:true,
          maxItems:weekly ? 5 : 12, maxItemsPerSource:weekly ? 5 : 10, includeDetails:!weekly,
          includeReviews:true, maxReviewsPerProduct:weekly ? 1 : 3, includeSellerProfiles:false } };
    case 'n11':
      return { actor:'solidcode~n11-scraper', cap:weekly ? 0.009 : 0.029,
        input:{ searchQueries:[query], ...(exact ? { productUrls:[exact] } : {}),
          maxProductsPerQuery:weekly ? 4 : 8, scrapeProductDetails:true } };
    case 'pazarama':
      return { actor:'dodoflix~pazarama-scraper', cap:weekly ? 0.01 : 0.02,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[{url:exact}] } : {}), sort:'cok-satanlar',
          maxItems:weekly ? 3 : 5, maxItemsPerSource:weekly ? 3 : 5, maxConcurrency:3, scrapeDetails:true } };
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

const alternateAmazonMarkets = new Set(['TR', 'IT', 'GB', 'FR','DE','ES','NL','BE']);
const verifiedPrimaryAlternates = new Set(['TR','IT','GB','FR']);

function alternateSource(channel: string, market: AuditMarket, query: string, links: string[], weekly: boolean): Source | undefined {
  if (!weekly && channel === market.amazonHost && alternateAmazonMarkets.has(market.code)) {
    const queryUrl = new URL(`https://www.${market.amazonHost}/s`);
    queryUrl.searchParams.set('k', query);
    const exact = links.find(link => productChannel(link) === market.amazonHost && /\/dp\/|\/gp\/product\//.test(link));
    return {
      actor:'junglee~Amazon-crawler', cap:0.069, seconds:45,
      input:{ categoryOrProductUrls:[...(exact ? [{url:exact}] : []), {url:queryUrl.href}],
        ...(market.code === 'IT' ? {} : { language:({ TR:'tr', FR:'fr', GB:'en', DE:'de', ES:'es', NL:'nl', BE:'fr' } as Record<string,string>)[market.code] }), maxItemsPerStartUrl:7, maxSearchPagesPerStartUrl:1,
        maxProductVariantsAsSeparateResults:0, maxOffers:0, scrapeSellers:false, useCaptchaSolver:false },
    };
  }
  if (weekly) return undefined;
  switch (channel) {
    case 'hepsiburada':
      return { actor:'scrapewise~hepsiburada-scraper',cap:0.029,seconds:24,
        input:{ searchTerms:[query],sortBy:'bestSellers',maxItems:7,includeDetails:false,includeReviews:false } };
    case 'n11':
      return { actor:'stealth_mode~n11-product-search-scraper',cap:0.032,seconds:23,
        input:{ keyword:query, sort_by:'SALES_VOLUME', max_items_per_url:5, page:1 } };
    case 'allegro':
      return { actor:'memo23~allegro-scraper',cap:0.029,seconds:28,
        input:{ searchQueries:[query], dataType:'products', sortBy:'popularity', market:'pl', maxItemsPerQuery:7,
          maxPagesPerUrl:1,maxItems:7,scrapeProductDetails:true,maxDetailAgeHours:0,excludeSponsored:true,
          includeRawData:false,scrapeSellerContact:false,enrichEmails:false } };
  }
}

function marketplaceCurrency(input: unknown) {
  const raw = value(input).toUpperCase();
  return ({ 'TL':'TRY', '₺':'TRY', '€':'EUR', '£':'GBP', '$':'USD', 'US$':'USD', 'ZŁ':'PLN' } as Record<string,string>)[raw] ?? raw;
}

function normalizedListing(channel: string, row: RecordRow): RecordRow {
  if (channel === 'n11' && https(row.from_url) && productChannel(https(row.from_url)!) === 'n11' &&
    value(row.url).startsWith('/urun/') && /TL$/.test(value(row.display_price_str))) {
    return { ...row, url:new URL(value(row.url),'https://www.n11.com').href, price:row.display_price,
      currency:'TRY', rating:row.score, reviewCount:row.total_review_count,
      inStock:finite(row.stock) === null ? undefined : Number(row.stock) > 0, originalPrice:row.old_price,
      isSponsored:row.is_ad_bidding || row.has_power_ad || row.background_ad || row.is_banner };
  }
  if (channel === 'allegro' && row.detailFromCache !== true) {
    const detail = record(row.detail);
    const price = record(row.price);
    const stock = finite(record(detail.stock).available);
    if (typeof price.amount === 'number') return { ...row, price:price.amount, currency:price.currency,
      originalPrice:record(row.originalPrice).amount,
      brand:row.brand ?? detail.brand, gtin:row.gtin ?? detail.gtin,
      rating:record(row.rating).value, ratingCount:record(row.rating).count,
      inStock:stock === null ? undefined : stock > 0, recentBuyers:record(row.popularity).buyersQuantity,
      popularityLabel:record(row.popularity).label };
  }
  return row;
}

function marketplaceProductSignal(row: RecordRow, url: string, market: AuditMarket, channel: string) {
  const demand: DemandEvidence[] = [];
  if (channel.startsWith('amazon.')) {
    for (const rank of records(row.bestsellerRanks)) {
      const source = https(rank.url);
      const position = count(rank.rank);
      const scope = value(rank.category).replace(/\s+Şu kategorideki En Popüler 100 Ürünü göster:.*$/i, '').trim();
      if (source?.startsWith('https:') && productChannel(source) === market.amazonHost &&
        /\/(?:bestsellers|zgbs)\//i.test(new URL(source).pathname) && position && scope) {
        demand.push({ kind:'rank', metric:'bestselling', scope, position, url:source });
      }
    }
    const badge = demandFromText(value(row.monthlyPurchaseVolume), url);
    if (badge) demand.push(badge);
  }
  if (channel === 'walmart-marketplace') {
    const badge = demandFromText(value(row.boughtSinceYesterdayText), url);
    if (badge) demand.push(badge);
  }
  return demand;
}

function classifyReviews(rows: RecordRow[]) {
  return feedbackFromReviews(rows.flatMap(row => {
    const text = value(row.text ?? row.body ?? row.reviewText ?? row.review_text ?? row.reviewDescription ?? row.content ?? row.comment);
    const rating = ratingValue(row.rating ?? row.stars ?? row.starsRating ?? row.ratingScore);
    return text && rating !== null ? [{ text, rating }] : [];
  }));
}

export function marketplaceSourceOffers(channel: string, market: AuditMarket, rows: unknown[], observedAt: Date): WeeklyObservation[] {
  const expectedChannel = channel.replaceAll('-', ' ');
  const today = competitionDay(observedAt.getTime());
  const expectedCurrency = reportCurrency(market.code);
  const reviews = records(rows).filter(row => row.itemType === 'review' || row.type === 'review');
  return records(rows).flatMap(raw => {
    const row = normalizedListing(channel, raw);
    if (row.error || row.error_code || row.errorCode || row.isSponsored || row.sponsored || row.itemType === 'review' || row.type === 'review') return [];
    const url = https(row.url ?? row.productUrl);
    const name = value(row.title ?? row.name);
    if (!url?.startsWith('https:') || !name || productChannel(url).toLowerCase() !== expectedChannel ||
      (channel.startsWith('amazon.') && value(row.loadedCountryCode) && value(row.loadedCountryCode) !== market.code) ||
      !marketAcceptsListing(url, market.code, market.amazonHost)) return [];
    const timestamp = value(row.scrapedAt ?? row.scrape_time);
    if (timestamp && (!Number.isFinite(Date.parse(timestamp)) || competitionDay(Date.parse(timestamp)) !== today)) return [];

    const priceInfo = record(row.price);
    const pricing = record(row.pricing);
    const details = record(row.details);
    const reviewInfo = record(row.reviews);
    const price = finite(row.price ?? pricing.current_price) ?? finite(priceInfo.value);
    const currency = marketplaceCurrency(row.currency ?? priceInfo.currency ?? pricing.currency);
    if (price === null || price < 0 || currency !== expectedCurrency) return [];

    const stock = typeof row.inStock === 'boolean' ? row.inStock : row.stock === 'in_stock' ? true : row.stock === 'out_of_stock' ? false : null;
    const availability = stock === null ? null : stock ? 'in stock' : 'out of stock' as const;
    const oldPrice = finite(row.originalPrice ?? row.wasPrice ?? pricing.original_price ?? record(row.listPrice).value);
    const label = value(row.promoLabel ?? row.lowestPriceBadge ?? row.campaignText);
    const cartPrice = finite(row.cartPrice ?? row.basketPrice);
    const promotions = [
      ...(oldPrice !== null && oldPrice > price ? [`Published list price: ${oldPrice} ${currency}`] : []),
      ...(cartPrice !== null && cartPrice < price ? [`Published cart price: ${cartPrice} ${currency}`] : []),
      ...(label ? [label] : []),
      ...(row.rollback ? ['Rollback'] : []), ...(row.clearance ? ['Clearance'] : []),
    ];
    const demand = marketplaceProductSignal(row, url, market, channel);
    const feedback = classifyReviews([
      ...records(row.reviews), ...records(details.topReviews), ...records(row.productPageReviews),
      ...records(row.sampledReviews),
      ...reviews.filter(review =>
        (row.usItemId && review.usItemId === row.usItemId) ||
        (channel === 'hepsiburada' && row.productId && review.productId === row.productId)),
    ]);
    const reviewCount = count(row.reviewCount ?? row.reviewsCount ?? row.numberOfReviews ?? row.ratingCount ?? reviewInfo.count ?? row.reviews);
    const brand = value(row.brand ?? record(row.attributes).brand ?? details.brand);
    const contextLabel = channel === 'allegro' && count(row.recentBuyers) && value(row.popularityLabel) ? value(row.popularityLabel) : undefined;
    return [{
      name, url, collectedAt:timestamp || observedAt.toISOString(), brand:brand || undefined,
      price, currency, availability, gtin:/^\d{8,14}$/.test(value(row.gtin)) ? value(row.gtin) : undefined,
      rating:ratingValue(row.rating ?? row.averageRating ?? row.stars ?? reviewInfo.rating),
      reviewCount, reviewCountKind:channel.startsWith('amazon.') || channel === 'allegro' || channel === 'hepsiburada' ? 'ratings' : 'reviews',
      promotions, demand, contextLabel, ...(feedback.sampled ? { feedback } : {}),
      netContent:packFromLabel(name), themes:feedback.topics.map(topic => topic.topic),
    }];
  });
}

function attemptStatus(source: string, read: ActorRead, offers: WeeklyObservation[], comparable: WeeklyObservation[]): SourceAttempt {
  const { rows, httpStatus } = read;
  const messages = records(rows);
  const diagnostics = messages.length > 0 && messages.every(row =>
    row.error || row.error_code || row.errorCode || (finite(record(row.crawl).httpStatusCode) ?? 0) >= 400 ||
    /^#?\s*(?:robot or human\?|access denied|attention required)/i.test(value(row.markdown)));
  const status = read.status !== 'rows' ? read.status : diagnostics ? 'request-failed' :
    !offers.length ? 'unparsed' : !comparable.length ? 'no-comparable-offers' :
      comparable.some(hasMarketEvidence) ? 'verified' : 'demand-unverified';
  return { source, status, rows:rows.length, offers:comparable.length, ...(httpStatus ? {httpStatus} : {}) };
}

function contextualFields(offer: WeeklyObservation) {
  return !!offer.brand && !!offer.availability && offer.rating !== null && offer.reviewCount !== null;
}

function reportOffers(first: WeeklyObservation[], alternate: WeeklyObservation[]) {
  // Keep the original publisher offer first on overlaps. Neither set supplies data from a different variant.
  return mergeMarketplaceObservations([...first, ...alternate]);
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
  const accepted = records([...samples, ...focused]).filter(row => row.marketplace === country && !row.error_code &&
    row.page_relation !== 'variation_family' && row.page_relation !== 'unknown');
  return products.map(row => ({ ...row, sampledReviews:accepted.filter(review => review.asin === row.asin) }));
}

function walmartPackHint(name: string) {
  const amount = name.match(/\b(\d+)\s*[- ]?pack\b|\bpack of\s+(\d+)\b/i);
  return amount ? Number(amount[1] ?? amount[2]) : 1;
}

async function walmartWithReviews(rows: unknown[], request: ChannelRequest) {
  const products = records(rows).filter(row => row.itemType !== 'review');
  const ids = [...new Set(products.filter(row => marketplaceSourceOffers('walmart-marketplace', request.market, [row], request.observedAt)
    .some(offer => hasMarketEvidence(offer) && hasComparableProductName(offer.name,request.terms)))
    .map(row => value(row.usItemId)).filter(id => /^\d+$/.test(id)))].slice(0, request.weekly ? 2 : 6);
  if (!ids.length) return rows;
  const actor = 'web_wanderer~walmart-reviews-scraper';
  const results = await runCappedActor(actor, {
    product_ids:ids,ratings:['1','2'],sort:'submission-desc',limit:1,reg:'US',lang:'en',include_personal_information:false,
  },request.weekly ? 0.004 : 0.012,request.budget,request.signal,14);
  const samples = records(results).filter(review => review.walmartDomain === 'US' && typeof review.itemId === 'string');
  if (!samples.length) return rows;
  const sampleRows = products.flatMap(row => samples.filter(review => review.itemId === row.usItemId &&
    value(review.itemName) && walmartPackHint(value(review.itemName)) === walmartPackHint(value(row.name)))
    .map(review => ({itemType:'review',usItemId:row.usItemId,rating:review.rating,reviewText:review.reviewText})));
  return [...rows, ...sampleRows];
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
    const url = https(row.googleMapsUri ?? row.url);
    const location = value(row.formattedAddress ?? row.address);
    const name = value(row.title);
    const matchesArea = row.insideSearchArea === true || [location, value(row.area), value(row.state), value(row.city)]
      .some(field => normalizedText(field).includes(normalizedText(area)));
    const mapsUrl = url && (url.startsWith('https://maps.google.com/') || url.startsWith('https://www.google.com/maps/'));
    if (!mapsUrl || !url || row.insideSearchArea === false || row.countryCode !== market.code || !matchesArea ||
      row.isAdvertisement || !location || !name) return [];
    return [{
      name, url, location, area, sourceChannel, observedAt:observedAt.toISOString(),
      reviews:count(row.reviewCount ?? row.reviewsCount), rating:ratingValue(row.rating ?? row.totalScore), relationshipVerified:false,
      feedback:classifyReviews(records(row.featuredReviews)),
    }];
  });
}

type ChannelCollection = { offers: WeeklyObservation[]; report: ChannelReportEvidence };
type ChannelRequest = {
  selection: ChannelSelection; market: AuditMarket; query: string; terms: string[]; links: string[];
  weekly: boolean; observedAt: Date; budget: ReportBudget; signal: AbortSignal; publisher?: ReportPublisher; priorRankUrls?: string[];
};

export async function collectChannelSources(input: ChannelRequest): Promise<ChannelCollection> {
  const { selection, market, query, terms, links, weekly, observedAt, budget, signal } = input;
  const offline = selection.channels.filter(id => id in offlineTerms);
  const channels = selection.channels.filter(id => !offline.includes(id) && id !== 'trendyol' && id !== 'website');
  // Start the sources that can verify demand before sources with offer context only.
  const fetchChannel = async (channel: string) => {
    const original = sourceFor(channel, market, query, links, weekly);
    const alternate = alternateSource(channel, market, query, links, weekly);
    const priorCategory = channel === 'n11' || channel === 'pazarama' ? knownSortedCategory(channel, input.priorRankUrls) : undefined;
    const preferAlternate = channel === market.amazonHost && !!alternate && verifiedPrimaryAlternates.has(market.code);
    const rankedWeekly = weekly && priorCategory &&
      (channel === 'n11' ? budget.remaining >= 0.029 : channel === 'pazarama' && budget.remaining >= 0.009);
    const sequence = rankedWeekly ? [] : preferAlternate ? [alternate, original] : [original, alternate];
    const attempts: SourceAttempt[] = [];
    let offers: WeeklyObservation[] = [];
    let source: string | undefined;
    for (const step of sequence) {
      if (!step) continue;
      const read = await readCappedActor(step.actor, step.input, step.cap, budget, signal, step.seconds ?? (weekly ? 21 : 30));
      const normalized = marketplaceSourceOffers(channel, market, read.rows, observedAt);
      const comparable = normalized.filter(item => hasComparableProductName(item.name, terms));
      const status = attemptStatus(step.actor, read, normalized, comparable);
      attempts.push(status);
      if (!comparable.length) continue;
      const hydrated = channel.startsWith('amazon.') && budget.remaining >= 0.0018 ? await amazonWithReviews(read.rows, input) :
        channel === 'walmart-marketplace' ? await walmartWithReviews(read.rows,input) : read.rows;
      const withReviews = hydrated === read.rows ? comparable : marketplaceSourceOffers(channel, market, hydrated, observedAt)
        .filter(item => hasComparableProductName(item.name, terms));
      offers = reportOffers(offers, withReviews);
      source ??= step.actor;
      if (channel.startsWith('amazon.') ? offers.filter(hasMarketEvidence).length >= MIN_VERIFIED_RIVALS :
        offers.filter(contextualFields).length >= MIN_VERIFIED_RIVALS) break;
    }
    if (channel === 'n11' && !signal.aborted && (rankedWeekly || !weekly) && !offers.some(hasMarketEvidence)) {
      const category = priorCategory ? {url:priorCategory,attempt:undefined} : await discoverSortedCategory(channel, query, budget, signal);
      if (category.attempt) attempts.push(category.attempt);
      if (category.url) {
        const provider = 'stealth_mode~n11-product-search-scraper';
        const read = await readCappedActor(provider, {
          urls:[category.url], sort_by:'SALES_VOLUME', page:1, max_items_per_url:weekly ? 4 : 10,
        }, weekly ? 0.029 : 0.049, budget, signal, weekly ? 22 : 25);
        const positions = n11CategoryPositions(category.url, read.rows);
        const retrieved = marketplaceSourceOffers(channel, market, read.rows, observedAt).map(item => {
          const id = new URL(item.url).pathname.match(/-(\d+)\/?$/)?.[1];
          const demand = id && positions.get(id);
          return demand ? { ...item, demand:[...(item.demand ?? []), demand] } : item;
        });
        const comparable = retrieved.filter(item => hasComparableProductName(item.name, terms));
        attempts.push(attemptStatus(provider,read,retrieved,comparable));
        offers = reportOffers(offers, comparable);
        if (comparable.some(hasMarketEvidence)) source = provider;
      }
    }
    if (channel === 'pazarama' && !signal.aborted && (rankedWeekly || !weekly || budget.remaining >= 0.017) && !offers.some(hasMarketEvidence)) {
      const category = priorCategory ? {url:priorCategory,attempt:undefined} : await discoverSortedCategory(channel,query,budget,signal);
      if (category.attempt) attempts.push(category.attempt);
      if (category.url) {
        const provider = 'dodoflix~pazarama-scraper';
        // The lightweight first page preserves publisher order; product-detail requests complete out of order.
        const categoryItems = weekly ? 10 : 20;
        const read = await readCappedActor(provider, {
          startUrls:[{url:category.url}],sort:'cok-satanlar',scrapeDetails:false,maxItems:categoryItems,maxItemsPerSource:categoryItems,maxConcurrency:1,
        },weekly ? 0.009 : 0.012,budget,signal,18);
        const positions = pazaramaCategoryPositions(category.url,read.rows);
        const ranked = marketplaceSourceOffers(channel,market,read.rows,observedAt).map(item => {
          const id = new URL(item.url).pathname.match(/-p-([\w-]+)\/?$/)?.[1]?.toLowerCase();
          const demand = id && positions.get(id);
          return demand ? { ...item, demand:[...(item.demand ?? []),demand] } : item;
        });
        const comparable = ranked.filter(item => hasComparableProductName(item.name,terms));
        attempts.push(attemptStatus(provider,read,ranked,comparable));
        offers = reportOffers(offers,comparable);
        if (comparable.some(hasMarketEvidence)) source = provider;

        const candidates = offers.filter(item => hasMarketEvidence(item) && (!contextualFields(item) || !item.feedback?.sampled))
          .slice(0,weekly ? 4 : 6);
        const cap = 0.004 + candidates.length * 0.002;
        if (candidates.length && cap <= budget.remaining && !signal.aborted) {
          const requested = new Set(candidates.map(item => item.url));
          const detailRead = await readCappedActor(provider,{
            startUrls:candidates.map(item => ({url:item.url})),scrapeDetails:true,maxItems:candidates.length,
            maxItemsPerSource:1,maxConcurrency:3,
          },cap,budget,signal,weekly ? 14 : 24);
          const proven = records(detailRead.rows).filter(row => row.source === 'product' && row.sourceQuery === row.url && requested.has(value(row.url)));
          const details = marketplaceSourceOffers(channel,market,proven,observedAt);
          const enriched = reportOffers(candidates,details).filter(item => details.some(detail => detail.url === item.url));
          attempts.push(attemptStatus(`${provider} · product details`,detailRead,details,enriched));
          offers = reportOffers(offers,enriched);
        }
      }
    }
    if (channel === 'allegro' && !weekly && !signal.aborted && !offers.some(hasMarketEvidence)) {
      const ranked = await discoverAllegroRanks(query, observedAt, budget, signal);
      attempts.push(ranked.attempt);
      if (ranked.listings.length) {
        const provider = 'memo23~allegro-scraper';
        const read = await readCappedActor(provider, {
          startUrls:ranked.listings.slice(0,8).map(item => item.productUrl),
          dataType:'products',market:'pl',maxItems:8,maxItemsPerQuery:2,maxPagesPerUrl:1,scrapeProductDetails:true,
          maxDetailAgeHours:0,excludeSponsored:true,scrapeSellerContact:false,enrichEmails:false,
        }, 0.033, budget, signal, 26);
        const identity = (href: string) => new URL(href).pathname.match(/(?:\/oferta\/(?:.*-)?(\d+)|\/produkt\/(?:.*-)?([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}))$/i)?.slice(1).find(Boolean);
        const direct = marketplaceSourceOffers(channel, market, read.rows, observedAt);
        const comparable = reportOffers(offers, direct).filter(item => hasComparableProductName(item.name,terms)).map(item => {
          const id = identity(item.url);
          const match = id && ranked.listings.find(row => identity(row.productUrl) === id);
          return match ? { ...item, demand:[...(item.demand ?? []),match.evidence] } : item;
        });
        attempts.push(attemptStatus(provider,read,direct,comparable));
        offers = comparable;
        if (offers.some(hasMarketEvidence)) source = provider;
      }
    }
    const status = offers.length ? 'observed' as const : attempts.length && attempts.every(item => item.status === 'budget') ? 'budget' as const : 'unavailable' as const;
    return { channel, status, offers, source:source ?? attempts[0]?.source, attempts };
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
    const found = await Promise.all(rotate(areas).slice(0, weekly ? 1 : 3).map(async area => {
      const term = offlineTerms[channel][market.code === 'TR' ? 1 : 0];
      const localQuery = `${query} ${term}`;
      const location = `${area}, ${market.label}`;
      const language = ({ TR:'tr', DE:'de', FR:'fr', IT:'it', ES:'es', NL:'nl', PL:'pl' } as Record<string,string>)[market.code] ?? 'en';
      const primary = await readCappedActor(actor, {
        query:localQuery, location, country:market.code, maxResults:6, includeRichFields:true,
        includeContacts:false, language,
      }, mapsCap, budget, signal, weekly ? 11 : 19);
      const places = mapsLocations(primary.rows, market, area, channel, observedAt);
      const attempted = [{ ...attemptStatus(actor, primary, [], []), offers:places.length }];
      if (places.length) return { places, attempted };
      if (primary.status === 'budget' || primary.status === 'unconfigured' || signal.aborted) return { places, attempted };
      const alternate = 'vortex_data~google-maps';
      const read = await readCappedActor(alternate, {
        searchStringsArray:[localQuery], locationQueries:[location], languages:[language], geoStrictMatch:true,
        maxCrawledPlacesPerSearch:10, keepUnverifiedLocations:false, skipClosedPlaces:true,
        extractPlaceDetails:false, extractContactsFromWebsite:false, maxReviewsPerPlace:0,
      }, 0.012, budget, signal, weekly ? 12 : 19);
      const other = mapsLocations(read.rows, market, area, channel, observedAt);
      attempted.push({ ...attemptStatus(alternate, read, [], []), offers:other.length });
      return { places:other, attempted };
    }));
    const places = found.flatMap(result => result.places);
    const attempts = found.flatMap(result => result.attempted).map(entry =>
      entry.offers ? { ...entry, status:'relation-unverified' as const } : entry);
    const status = places.length ? 'incomplete' as const : attempts.length && attempts.every(item => item.status === 'budget')
      ? 'budget' as const : 'unavailable' as const;
    return { channel, status, places, attempts };
  });
  const primary = demandChannels.map(fetchChannel);
  // When both kinds are selected and the weekly budget only admits one extra source,
  // alternate local lookups and offer lookups across weeks.
  const earlyMaps = offline.length && weekly && week % 2 === 0 ? maps() : null;
  const online = [...primary, ...otherChannels.map(fetchChannel)];
  const mapReads = earlyMaps ?? maps();
  const directoryRead = lookupPublisherDirectory(input.publisher, offline, selection.locations, observedAt, budget, signal, weekly);
  const [results, localResults, directory] = await Promise.all([Promise.all(online), Promise.all(mapReads), directoryRead]);
  const locations = [...directory.places, ...localResults.flatMap(result => result.places)]
    .filter((item, index, all) => all.findIndex(place => normalizedText(place.name) === normalizedText(item.name) &&
      normalizedText(place.location) === normalizedText(item.location) &&
      place.sourceChannel === item.sourceChannel && place.area === item.area) === index);
  const sources: ChannelSourceResult[] = results.map(result => {
    const verified = result.offers.filter(hasMarketEvidence).length;
    return {
      channel:result.channel, source:result.source, offers:result.offers.length, verified, attempts:result.attempts,
      status:result.status === 'observed' && !verified ? 'incomplete' : result.status,
      marketOffers:result.offers.slice(0, 5).map(({name, url, price, currency, availability, rating, reviewCount, promotions, contextLabel}) =>
        ({ name, url, price, currency, availability, rating, reviewCount, promotions, contextLabel })),
    };
  });
  for (const result of localResults) {
    const offers = locations.filter(place => place.sourceChannel === result.channel).length;
    const source = result.attempts.find(attempt => attempt.offers > 0)?.source ?? result.attempts[0]?.source;
    const verifiedLocations = locations.filter(place => place.sourceChannel === result.channel && place.relationshipVerified).length;
    const directoryAttempts = directory.attempts.map(attempt => attempt.status === 'verified'
      ? { ...attempt, status:verifiedLocations ? 'verified' as const : 'relation-unverified' as const, offers:verifiedLocations } : attempt);
    sources.push({ channel:result.channel, offers, verified:0, verifiedLocations, source:verifiedLocations ? 'Official retail directory' : source,
      status:verifiedLocations ? 'observed' : result.status, attempts:[...result.attempts, ...directoryAttempts] });
  }
  return { offers:results.flatMap(result => result.offers), report:{ selection, locations, sources, reservedUsd:budget.reserved } };
}
