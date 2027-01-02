import type { AuditObjectiveSelection } from './audit-objectives';
import { auditListingTraffic, auditProductContent } from './audit-product-content';
import { reportCurrency, type AuditMarket } from './audit-markets';
import type { AuditMarketFocus } from './quick-audit';
import { canonicalUrl } from './arena-data';
import { linkLocationReviews, measureChannelFields, type ChannelReportEvidence, type ChannelSourceResult, type LocalCompetitor, type SourceAttempt } from './channel-report-evidence';
import { channelOptions, type ChannelSelection } from './channel-selection';
import { demandFromText, feedbackFromReviews, hasComparableProductName, hasMarketEvidence, marketAcceptsListing, MIN_VERIFIED_RIVALS, normalizedText, packFromLabel, productChannel, type DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import { attachHepsiburadaRanks, enrichHepsiburadaReviews, hepsiburadaListing, joinHepsiburadaRanks, type SharedHepsiburadaRead } from './hepsiburada-review-source';
import { mergeMarketplaceObservations } from './marketplace-competition-source';
import { attachN11ReviewPage, n11ReviewPage, sampleN11ReviewPage } from './n11-review-source';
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
const exactAmazonReviewMarkets: Record<string,string> = { NL:'Netherlands (Nederland)', BE:'Belgium (Belgique)' };

const offlineTerms: Record<string, [string, string]> = {
  'physical-store':['retail store','mağaza'], franchise:['franchise','franchise'], dealer:['dealer','bayi'],
  'retail-partner':['retail partner','perakende satış noktası'],
};

function allegroListingId(link: string) {
  const href = https(link);
  if (!href?.startsWith('https:')) return undefined;
  const url = new URL(href);
  if (url.hostname !== 'allegro.pl' || url.port) return undefined;
  return url.pathname.match(/(?:\/oferta\/(?:.*-)?(\d+)|\/produkt\/(?:.*-)?([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}))$/i)?.slice(1).find(Boolean);
}

function allegroProductUrl(link: string) {
  if (!allegroListingId(link)) return undefined;
  const url = new URL(link);
  return url.pathname.startsWith('/produkt/') ? url.origin + url.pathname : undefined;
}

export { reportCurrency } from './audit-markets';

function sourceFor(channel: string, market: AuditMarket, query: string, links: string[], weekly: boolean): Source | undefined {
  const exact = links.find(url => productChannel(url).toLowerCase() === channel.replaceAll('-', ' '));
  if (channel.startsWith('amazon.') && channel === market.amazonHost) return {
    actor:'alfalfa~amazon-product-scraper', cap:weekly ? 0.013 : 0.035, seconds:weekly ? 24 : 32,
    input:{ domain:market.amazonHost, keywords:[query], ...(exact ? { startUrls:[{url:exact}] } : {}),
      maxItems:weekly ? 8 : 16, scrapeDetails:true, includeSponsored:false, sort:'best-sellers', maxConcurrency:3 },
  };
  switch (channel) {
    case 'hepsiburada':
      return { actor:'topapi~hepsiburada-scraper', cap:weekly ? 0.009 : 0.026,seconds:weekly ? 13 : 16,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'best_selling', skipSponsored:true,
          maxItems:weekly ? 5 : 12, maxItemsPerSource:weekly ? 5 : 10, includeDetails:!weekly,
          includeReviews:!!exact, maxReviewsPerProduct:weekly ? 1 : 3, includeSellerProfiles:false } };
    case 'n11':
      return { actor:'dodoflix~n11-scraper', cap:weekly ? 0.006 : 0.013,seconds:weekly ? 15 : 21,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[{url:exact}] } : {}),sort:'SALES_VOLUME',
          maxItems:weekly ? 6 : 12,maxItemsPerSource:weekly ? 6 : 12,maxConcurrency:2,scrapeDetails:false,includeReviews:!!exact } };
    case 'pazarama':
      return { actor:'dodoflix~pazarama-scraper', cap:weekly ? 0.01 : 0.02,
        input:{ searchQueries:[query], ...(exact ? { startUrls:[{url:exact}] } : {}), sort:'cok-satanlar',
          maxItems:weekly ? 3 : 5, maxItemsPerSource:weekly ? 3 : 5, maxConcurrency:3, scrapeDetails:true } };
    case 'walmart-marketplace':
      return { actor:'tortuga~walmart-scraper',cap:weekly ? 0.014 : 0.025,seconds:weekly ? 17 : 23,
        input:{ ...(query ? {searchTerms:[query]} : {}), ...(exact ? {startUrls:[{url:exact}]} : {}),sortBy:'best_seller',
          maxItems:weekly ? 24 : 35,maxPagesPerSearch:1,includeSponsored:false,includeDetails:false,includeReviews:false } };
    case 'allegro':
      if (!weekly) return { actor:'scraplify~allegro-scraper',cap:0.013,seconds:23,
        input:{ searchQueries:[query],marketplace:'pl',condition:'new',sort:'popularity',maxItems:20,maxItemsPerQuery:20,
          maxPagesPerQuery:1,includeSponsored:false,includeDetails:true,includeSellerContact:false,maxConcurrency:3 } };
      return { actor:'scrapersdelight~allegro-scraper', cap:0.012,
        input:{ marketplace:'pl', searchQueries:[query], ...(exact ? { startUrls:[exact] } : {}), sort:'popularity',
          maxItems:8, maxItemsPerQuery:8, maxPagesPerQuery:1, includeDetails:false,
          includeSponsored:false, includeSellerContact:false, proxyConfiguration:{ useApifyProxy:false } } };
  }
}

const alternateAmazonMarkets = new Set(['TR','US','IT','GB','FR','DE','ES','NL','BE']);

function alternateSource(channel: string, market: AuditMarket, query: string, links: string[], weekly: boolean): Source | undefined {
  if (channel === market.amazonHost && alternateAmazonMarkets.has(market.code)) {
    const queryUrl = new URL(`https://www.${market.amazonHost}/s`);
    queryUrl.searchParams.set('k', query);
    const exact = links.find(link => productChannel(link) === market.amazonHost && /\/dp\/|\/gp\/product\//.test(link));
    if (weekly && (market.code !== 'TR' || !exact)) return undefined;
    return {
      actor:'junglee~Amazon-crawler', cap:weekly ? 0.010 : 0.069, seconds:weekly ? 13 : 45,
      input:{ categoryOrProductUrls:[...(exact ? [{url:exact}] : []), ...(weekly ? [] : [{url:queryUrl.href}])],
        ...(market.code === 'IT' ? {} : { language:({ TR:'tr', FR:'fr', GB:'en', US:'en', DE:'de', ES:'es', NL:'nl', BE:'fr' } as Record<string,string>)[market.code] }), maxItemsPerStartUrl:weekly ? 1 : 7, maxSearchPagesPerStartUrl:1,
        maxProductVariantsAsSeparateResults:0, maxOffers:0, scrapeSellers:false, useCaptchaSolver:false },
    };
  }
  if (weekly && channel !== 'hepsiburada') return undefined;
  switch (channel) {
    case 'hepsiburada':
      return { actor:'scrapewise~hepsiburada-scraper',cap:weekly ? 0.010 : 0.029,seconds:23,
        input:{ searchTerms:[query],sortBy:'bestSellers',maxItems:weekly ? 3 : 7,includeDetails:false,includeReviews:false } };
    case 'n11':
      return { actor:'solidcode~n11-scraper',cap:0.029,seconds:23,
        input:{ searchQueries:[query],maxProductsPerQuery:8,scrapeProductDetails:true } };
    case 'walmart-marketplace':
      return { actor:'topapi~walmart-scraper',cap:0.035,seconds:24,
        input:{ searchQueries:[query],sort:'best_seller',maxItems:14,maxItemsPerSearch:13,maxPagesPerSearch:1,
          excludeSponsored:true,includeDetails:false,includeReviews:false } };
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
  if (channel === 'n11' && typeof row.source === 'string' && row.categoryPath && row.skuId) {
    const comments = count(row.commentCount);
    const bins = Object.keys(record(row.ratingBreakdown)).length === 5
      ? [1,2,3,4,5].map(star => count(record(row.ratingBreakdown)[star])) : [];
    const complete = bins.length === 5 && bins.every(bin => bin !== null) && bins.reduce<number>((sum, bin) => sum + (bin ?? 0),0) === count(row.reviewCount);
    const direct = canonicalUrl(row.url) && canonicalUrl(row.url) === canonicalUrl(row.source);
    const noPublishedLowRatings = direct && complete && bins[0] === 0 && bins[1] === 0;
    return { ...row, ...(comments !== null ? { reviewCount:comments } : {}), reviewCountKind:comments !== null ? 'reviews' : 'ratings',noPublishedLowRatings };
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
      const scope = value(rank.category).replace(/\s+Şu kategorideki En Popüler 100 Ürünü göster:.*$/i, '')
        .replace(/^Top 100 dans\s+/i, '').replace(/\s+bekijken$/i, '').trim();
      if (source?.startsWith('https:') && productChannel(source) === market.amazonHost &&
        /\/(?:bestsellers|zgbs)\//i.test(new URL(source).pathname) && position && scope) {
        demand.push({ kind:'rank', metric:'bestselling', scope, position, url:source });
      }
    }
    const badge = demandFromText(value(row.monthlyPurchaseVolume), url);
    if (badge) demand.push(badge);
  }
  if (channel === 'walmart-marketplace') {
    const labels = Array.isArray(row.badges) ? row.badges : [];
    const badge = [row.boughtSinceYesterdayText, ...labels].map(label => value(label))
      .filter(label => /\bbought since yesterday\b/i.test(label)).map(label => demandFromText(label, url)).find(Boolean);
    if (badge) demand.push(badge);
  }
  return demand;
}

function classifyReviews(rows: RecordRow[], audit = false) {
  return feedbackFromReviews(rows.flatMap(row => {
    const text = value(row.text ?? row.body ?? row.reviewText ?? row.review_text ?? row.reviewDescription ?? row.content ?? row.comment);
    const rating = ratingValue(row.rating ?? row.stars ?? row.starsRating ?? row.ratingScore);
    return text && rating !== null ? [{ text, rating }] : [];
  }),audit);
}

export function marketplaceSourceOffers(channel: string, market: AuditMarket, rows: unknown[], observedAt: Date, audit = false): WeeklyObservation[] {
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
    const badges = channel === 'walmart-marketplace' && Array.isArray(row.badges) ? row.badges : [];
    const promotions = [
      ...(oldPrice !== null && oldPrice > price ? [`Published list price: ${oldPrice} ${currency}`] : []),
      ...(cartPrice !== null && cartPrice < price ? [`Published cart price: ${cartPrice} ${currency}`] : []),
      ...(label ? [label] : []),
      ...(row.rollback || badges.includes('Rollback') ? ['Rollback'] : []),
      ...(row.clearance || badges.includes('Clearance') ? ['Clearance'] : []),
    ];
    const demand = marketplaceProductSignal(row, url, market, channel);
    const feedback = classifyReviews([
      ...records(row.reviews), ...records(details.topReviews), ...records(row.productPageReviews),
      ...records(row.sampledReviews),
      ...reviews.filter(review =>
        (channel === 'walmart-marketplace' && row.usItemId && review.usItemId === row.usItemId && review.reviewedItemId === row.usItemId) ||
        (channel === 'hepsiburada' && row.productId && review.productId === row.productId)),
    ],audit);
    const reviewCount = count(row.reviewCount ?? row.reviewsCount ?? row.numberOfReviews ?? row.ratingCount ?? reviewInfo.count ?? row.reviews);
    const brand = value(row.brand ?? record(row.attributes).brand ?? details.brand);
    const contextLabel = channel === 'allegro' && count(row.recentBuyers) && value(row.popularityLabel) ? value(row.popularityLabel) : undefined;
    const collectedAt = timestamp || observedAt.toISOString();
    const auditContent = audit ? auditProductContent({...details,...row},name,url,collectedAt) : undefined;
    const listingTraffic = audit ? auditListingTraffic(row,url,collectedAt) : undefined;
    return [{
      ...(auditContent ? {auditContent} : {}), ...(listingTraffic ? {listingTraffic} : {}),
      name, url, collectedAt, brand:brand || undefined,
      price, currency, availability, gtin:/^\d{8,14}$/.test(value(row.gtin)) ? value(row.gtin) : undefined,
      rating:ratingValue(row.rating ?? row.averageRating ?? row.stars ?? reviewInfo.rating),
      reviewCount, reviewCountKind:row.reviewCountKind === 'ratings' || channel.startsWith('amazon.') || channel === 'allegro' || channel === 'hepsiburada' ? 'ratings' : 'reviews',
      ...(channel === 'n11' && row.noPublishedLowRatings === true ? { noPublishedLowRatings:true as const } : {}),
      promotions, demand, contextLabel, ...(feedback.sampled ? { feedback } : {}),
      netContent:packFromLabel(name), themes:feedback.topics.map(topic => topic.topic),
    }];
  });
}

function attemptStatus(source: string, read: ActorRead, offers: WeeklyObservation[], comparable: WeeklyObservation[], fields?: SourceAttempt['fields']): SourceAttempt {
  const { rows, httpStatus } = read;
  const messages = records(rows);
  const diagnostics = messages.length > 0 && messages.every(row =>
    row.error || row.error_code || row.errorCode || (finite(record(row.crawl).httpStatusCode) ?? 0) >= 400 ||
    /^#?\s*(?:robot or human\?|access denied|attention required)/i.test(value(row.markdown)));
  const status = read.status !== 'rows' ? read.status : diagnostics ? 'request-failed' :
    !offers.length ? 'unparsed' : !comparable.length ? 'no-comparable-offers' :
      comparable.some(hasMarketEvidence) ? 'verified' : 'demand-unverified';
  return { source, status, rows:rows.length, offers:comparable.length, ...(fields ? {fields} : {}), ...(httpStatus ? {httpStatus} : {}) };
}

function contextualFields(offer: WeeklyObservation) {
  return !!offer.brand && !!offer.availability && offer.rating !== null && offer.reviewCount !== null;
}

function reportOffers(first: WeeklyObservation[], alternate: WeeklyObservation[]) {
  // Keep the original publisher offer first on overlaps. Neither set supplies data from a different variant.
  return mergeMarketplaceObservations([...first, ...alternate]);
}

function amazonTurkeyVariant(product: RecordRow, label: unknown) {
  const comparable = (text: string) => normalizedText(text).replace(/[^\p{L}\p{N}]/gu,'');
  if (!Array.isArray(product.variantAsins)) return false;
  const attributes = records(product.variantAttributes).filter(row => value(row.key) && value(row.value));
  if (!product.variantAsins.length) return !attributes.length && !value(label);
  const names = attributes.map(row => value(row.value)).join(' ');
  const variants = records(product.variantDetails);
  const selected = variants.find(row => row.asin === product.asin);
  return !!names && !!selected && comparable(value(selected.name)) === comparable(names) &&
    variants.filter(row => comparable(value(row.name)) === comparable(names)).length === 1 &&
    comparable(value(label)) === comparable(attributes.map(row => `${row.key}: ${row.value}`).join(' '));
}

async function amazonTurkeyReviews(products: RecordRow[], ids: string[], request: ChannelRequest, attempts: SourceAttempt[]) {
  const owned = new Set(request.links.flatMap(link => {
    const url = https(link);
    return url && productChannel(url) === 'amazon.com.tr' ? [new URL(url).pathname.match(/\/dp\/([A-Z\d]{10})(?:\/|$)/i)?.[1]] : [];
  }));
  const publisher = normalizedText(request.publisher?.name ?? '');
  const byId = new Map(products.map(item => [value(item.asin),item]));
  const priority = (id: string) => owned.has(id) ? 2 : Number(!!publisher && normalizedText(value(byId.get(id)?.brand)) === publisher);
  const selected = ids.slice().sort((left,right) => priority(right) - priority(left)).slice(0,request.weekly ? 1 : 2);
  const url = (id: string) => `https://www.amazon.com.tr/dp/${id}`;
  const actor = 'jaybird~amazon-reviews-scraper';
  // A slow Quick Audit ASIN must not discard another listing's finished sample.
  const individual = request.weekly || !!request.auditFocus;
  const groups = individual ? selected.map(id => [id]) : [selected];
  const reads = await Promise.all(groups.map(ids => readCappedActor(actor,{
    domain:'amazon.com.tr',productUrls:ids.map(url),maxProducts:ids.length,maxReviewsPerAsin:6,includeMediaReviews:false,
    verifiedOnly:true,
  },individual ? 0.009 : 0.004 + ids.length * 0.008,request.budget,request.signal,individual ? 13 : 22)));
  const verified = reads.flatMap((read,index) => {
    const rows = records(read.rows);
    const candidates = rows.filter(row => row.recordType === 'review' && groups[index].includes(value(row.asin)) &&
      row.url === url(value(row.asin)) && row.verifiedPurchase === true && value(row.text).length >= 6);
    const valid = candidates.filter(row => {
      const product = byId.get(value(row.asin));
      return !!product && (row.variantAsin ? row.variantAsin === row.asin : amazonTurkeyVariant(product,row.variant));
    });
    for (const low of [false,true]) {
      const field = low ? 'critical-reviews' : 'positive-reviews';
      const samePolarity = (row: RecordRow) => {
        const rating = ratingValue(row.rating);
        return rating !== null && (low ? rating >= 1 && rating <= 2 : rating >= 4);
      };
      const matches = valid.filter(samePolarity);
      attempts.push({source:actor,fields:[field],rows:rows.length,offers:new Set(matches.map(row => row.asin)).size,
        status:read.status !== 'rows' ? read.status : matches.length ? 'verified' : candidates.some(samePolarity) ? 'identity-unverified' :
          rows.some(row => /blocked|access denied|request failed/i.test(value(row.statusMessage))) ? 'request-failed' : 'empty',
        ...(read.httpStatus ? {httpStatus:read.httpStatus} : {})});
    }
    return valid.map(row => ({ productAsin:row.asin,text:row.text,rating:row.rating }));
  });
  return products.map(product => ({ ...product,sampledReviews:verified.filter(row => row.productAsin === product.asin) }));
}

async function amazonWithReviews(rows: unknown[], request: ChannelRequest, attempts: SourceAttempt[]) {
  const country = amazonReviewMarkets[request.market.code];
  const exactMarket = exactAmazonReviewMarkets[request.market.code];
  const turkey = request.market.code === 'TR';
  if (!country && !turkey && (!exactMarket || request.weekly)) return rows;
  const products = records(rows);
  const ids = [...new Set(products.filter(row => !row.isSponsored && hasComparableProductName(value(row.title), request.terms))
    .map(row => value(row.asin)).filter(id => /^[A-Z0-9]{10}$/.test(id)))].slice(0, 8);
  if (!ids.length) return rows;
  if (turkey) return amazonTurkeyReviews(products,ids,request,attempts);
  if (exactMarket) {
    const host = request.market.amazonHost!;
    const selectedIds = ids.slice(0,6);
    const actor = 'delicious_zebu~amazon-reviews-scraper-with-advanced-filters';
    const samples = await Promise.all([['all_stars'],['one_star','two_star']].map(filters => readCappedActor(actor,{
      ASIN_or_URL:selectedIds.map(id => `https://www.${host}/dp/${id}`),country:exactMarket,variant_scope:'current_variant',
      filter_by_ratings:filters,max_reviews:2,include_personal_data:false,
    },0.034 + selectedIds.length * 0.012,request.budget,request.signal,28)));
    const accepted = samples.flatMap((read,index) => {
      const reviews = records(read.rows).flatMap(row => {
        const asin = value(row.ASIN);
        const product = https(row.ProductLink);
        const reviewsPage = https(row.PageUrl);
        if (!product || !reviewsPage || !selectedIds.includes(asin) || row.VariantASIN !== asin ||
          productChannel(product) !== host || productChannel(reviewsPage) !== host ||
          !new URL(product).pathname.endsWith(`/dp/${asin}`) || !new URL(reviewsPage).pathname.endsWith(`/product-reviews/${asin}`) ||
          !value(row.ReviewContent)) return [];
        return [{ asin,text:row.ReviewContent,rating:row.ReviewScore }];
      });
      attempts.push({ source:actor,fields:index ? ['critical-reviews'] : ['positive-reviews','critical-reviews'],
        status:read.status === 'rows' ? reviews.length ? 'verified' : 'identity-unverified' : read.status,
        rows:read.rows.length,offers:new Set(reviews.map(review => review.asin)).size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
      return reviews;
    });
    return products.map(row => ({ ...row,sampledReviews:accepted.filter(review => review.asin === row.asin) }));
  }
  const amount = Math.min(request.budget.remaining, request.weekly ? 0.017 : 0.06);
  if (amount < 0.0018) return rows;
  const recent = { products:ids, country, sort:'recent', includeTopReviewsFallback:true };
  const lowCap = request.weekly ? 0 : 0.035;
  const actor = 'jdtpnjtp~amazon-reviews';
  const [samples, focused] = await Promise.all([
    readCappedActor(actor, { ...recent, starFilter:'all_stars', maxReviewsPerAsin:request.weekly ? 2 : 5 },
      amount, request.budget, request.signal, 12),
    lowCap ? readCappedActor(actor, { ...recent, starFilter:'critical', maxReviewsPerAsin:3 },
      lowCap, request.budget, request.signal, 12) : null,
  ]);
  const accepted = [samples,...(focused ? [focused] : [])].flatMap((read,index) => {
    const exact = records(read.rows).filter(row => row.marketplace === country && !row.error_code &&
      ids.includes(value(row.asin)) && row.page_relation === 'same' && value(row.text) &&
      (index ? (ratingValue(row.rating) ?? 5) <= 2 : true));
    attempts.push({source:actor,fields:index ? ['critical-reviews'] : ['positive-reviews','critical-reviews'],
      status:read.status !== 'rows' ? read.status : exact.length ? 'verified' : records(read.rows).some(row => row.error_code)
        ? 'request-failed' : 'identity-unverified',rows:read.rows.length,offers:new Set(exact.map(item => item.asin)).size,
      ...(read.httpStatus ? {httpStatus:read.httpStatus} : {})});
    return exact;
  });
  return products.map(row => ({ ...row, sampledReviews:accepted.filter(review => review.asin === row.asin) }));
}

async function allegroWithReviews(offers: WeeklyObservation[], request: ChannelRequest, attempts: SourceAttempt[]) {
  const published = offers.filter(item => item.demand?.some(entry => entry.kind === 'rank' && entry.metric === 'bestselling'));
  const products = [...new Set([...request.links,...published.map(item => item.url),...offers.map(item => item.url)]
    .flatMap(url => allegroProductUrl(url) ?? []))].slice(0,8);
  if (!products.length) return offers;
  const productIds = new Set(products.map(allegroListingId));
  const provider = 'sleepmodesystems~allegro-reviews-scraper';
  const reads = await Promise.all([[1,2],[4,5]].map(stars => readCappedActor(provider,{
    products,maxReviewsPerProduct:2,maxItems:products.length * 2,reviewSort:'helpful',stars,
  },0.001 + products.length * 0.0015,request.budget,request.signal,15)));
  const reviews = new Map<string,RecordRow[]>();
  for (const [index,read] of reads.entries()) {
    const ids = new Set<string>();
    for (const row of records(read.rows)) {
      const url = allegroProductUrl(value(row.productUrl));
      const id = url && allegroListingId(url);
      const rating = ratingValue(row.rating);
      if (!id || !productIds.has(id) || row.productId !== id || rating === null ||
        (index === 0 ? rating < 1 || rating > 2 : rating < 4) || !value(row.text)) continue;
      if (competitionDay(Date.parse(value(row.scrapedAt))) !== competitionDay(request.observedAt.getTime())) continue;
      reviews.set(id,[...(reviews.get(id) ?? []),row]);
      ids.add(id);
    }
    attempts.push({ source:provider + (index === 0 ? ' · critical reviews' : ' · favorable reviews'),fields:[index ? 'positive-reviews' : 'critical-reviews'],
      status:read.status === 'rows' ? ids.size ? 'verified' : 'no-comparable-offers' : read.status,
      rows:read.rows.length,offers:ids.size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  }
  return reportOffers(offers,offers.flatMap(offer => {
    const id = allegroListingId(offer.url);
    const samples = id ? reviews.get(id) : undefined;
    if (!samples?.length) return [];
    const feedback = classifyReviews(samples,!!request.auditFocus);
    return [{...offer,feedback:{...feedback,...(feedback.negative ? {focusedLowRatings:true} : {})},
      themes:feedback.topics.map(topic => topic.topic)}];
  }));
}

export function walmartListingId(raw: unknown) {
  const url = https(raw);
  return url && productChannel(url) === 'Walmart Marketplace' ? new URL(url).pathname.match(/^\/ip\/(?:[^/]+\/)?(\d+)\/?$/)?.[1] : undefined;
}

const WALMART_WEEKLY_REVIEW_COST = { favorable:0.007, critical:0.0035 };
const walmartDeepCriticalCap = 0.032;
export const WALMART_WEEKLY_BATCH_CENTS = 4;

export type SharedWalmartRead = { rows: RecordRow[]; attempt: SourceAttempt };

export async function readWalmartDeepCriticalReviews(ids: string[], budget: ReportBudget, signal: AbortSignal): Promise<SharedWalmartRead> {
  const actor = 'plumblinedata~walmart-reviews-scraper';
  const selected = ids.slice(0,3);
  const read = await readCappedActor(actor,{
    productIds:selected,maxReviewsPerProduct:20,maxResults:selected.length * 20,sortBy:'lowest_rating',
    starRatings:[1,2],verifiedOnly:true,
  },walmartDeepCriticalCap,budget,signal,38);
  const possible = records(read.rows).filter(row => row.type === 'review' && row.verifiedPurchase === true && !row.syndicatedFrom &&
    selected.includes(value(row.productId)) && walmartListingId(row.productUrl) === row.productId && value(row.text).length >= 6 &&
    (ratingValue(row.rating) ?? 0) >= 1 && (ratingValue(row.rating) ?? 5) <= 2);
  const exact = possible.filter(row => row.reviewedItemId === row.productId).map(row => ({
    itemType:'review',usItemId:row.productId,reviewedItemId:row.reviewedItemId,rating:row.rating,text:row.text,
  }));
  const attempt: SourceAttempt = { source:`${actor} · critical reviews`,fields:['critical-reviews'],status:read.status !== 'rows' ? read.status :
    exact.length ? 'verified' : possible.length ? 'identity-unverified' : 'no-comparable-offers',
    rows:read.rows.length,offers:new Set(exact.map(row => row.usItemId)).size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) };
  return {rows:exact,attempt};
}

async function readWalmartCriticalReviews(ids: string[], request: ChannelRequest, attempts: SourceAttempt[]) {
  const actor = 's_actors~walmart-reviews-scraper';
  const read = await readCappedActor(actor,{
    products:ids,maxReviewsPerProduct:2,sortBy:'lowest',stars:[1,2],country:'US',
  },WALMART_WEEKLY_REVIEW_COST.critical,request.budget,request.signal,18);
  const exact = records(read.rows).flatMap(row => {
    const id = value(row.productId);
    const rating = ratingValue(row.rating);
    const text = value(row.reviewText);
    if (!ids.includes(id) || row.country !== 'US' || row.variantId !== id || walmartListingId(row.productUrl) !== id ||
      row.syndicatedFrom || rating === null || rating < 1 || rating > 2 || !text) return [];
    return [{ itemType:'review',usItemId:id,reviewedItemId:id,rating,text }];
  });
  const variantMismatch = records(read.rows).some(row => ids.includes(value(row.productId)) && row.variantId && row.variantId !== row.productId);
  attempts.push({ source:actor + ' · critical reviews',fields:['critical-reviews'],status:read.status !== 'rows' ? read.status :
    exact.length ? 'verified' : variantMismatch ? 'identity-unverified' : 'no-comparable-offers', rows:read.rows.length,offers:new Set(exact.map(row => row.usItemId)).size,
    ...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  return exact;
}

async function walmartWithReviews(rows: unknown[], request: ChannelRequest, attempts: SourceAttempt[], detailIds = new Set<string>()) {
  const products = records(rows).filter(row => walmartListingId(row.url) === value(row.usItemId));
  const owned = request.links.flatMap(link => walmartListingId(link) ?? []);
  const comparableIds = products.filter(row => marketplaceSourceOffers('walmart-marketplace', request.market, [row], request.observedAt)
    .some(offer => owned.includes(value(row.usItemId)) ||
      (hasMarketEvidence(offer) || detailIds.has(value(row.usItemId))) && hasComparableProductName(offer.name,request.terms)))
    .map(row => value(row.usItemId));
  const ids = [...new Set([...owned.filter(id => comparableIds.includes(id)), ...comparableIds])].slice(0, 7);
  if (!ids.length) return rows;
  const actor = 'hyperbach~walmart-reviews-scraper';
  const missingCritical = ids.filter(id => !records(rows).some(row => row.type === 'review' &&
    row.usItemId === id && row.reviewedItemId === id && (ratingValue(row.rating) ?? 5) <= 2 && value(row.text)));
  const repairCritical = request.weekly ? request.sharedWalmartReviews : missingCritical.length &&
    request.budget.remaining >= walmartDeepCriticalCap && !request.signal.aborted
    ? readWalmartDeepCriticalReviews(missingCritical,request.budget,request.signal) : undefined;
  const includeProductDetails = products.some(row => !value(row.brand));
  const nativePolarities = request.weekly ? [false] : [true,false];
  const native = Promise.all(nativePolarities.map(async (low,index) => ({
    low,read:await readCappedActor(actor,{
      startUrls:ids,country:'US',stars:low ? ['1','2'] : ['4','5'],sort:low ? 'rating-asc' : 'rating-desc',
      maxReviewsPerProduct:2,maxItems:ids.length * 3,includeProductDetails:index === 0 && includeProductDetails,
      includeReviewerNames:false,
    },request.weekly ? WALMART_WEEKLY_REVIEW_COST.favorable : 0.012,request.budget,request.signal,request.weekly ? 17 : 25),
  })));
  const [reads, critical] = await Promise.all([native, request.weekly && missingCritical.length
    ? readWalmartCriticalReviews(missingCritical,request,attempts) : []]);
  const productRows = new Map<string,RecordRow>();
  const sampleRows: RecordRow[] = [...critical];
  for (const {low,read} of reads) {
    const polarity = low ? 'critical' : 'favorable';
    const matched = new Set<string>();
    const returned = records(read.rows);
    for (const row of returned) {
      const id = value(row.product_id);
      if (!ids.includes(id) || row.status !== 'ok' || row.country !== 'US' || walmartListingId(row.product_url) !== id) continue;
      if (row.record_type === 'product' && value(row.brand)) productRows.set(id,row);
      const rating = ratingValue(row.rating);
      if (row.record_type !== 'review' || row.reviewed_item_id !== id || !value(row.text) || rating === null ||
        (polarity === 'critical' ? rating < 1 || rating > 2 : rating < 4)) continue;
      matched.add(id);
      sampleRows.push({ itemType:'review',usItemId:id,reviewedItemId:id,rating,text:row.text });
    }
    const interrupted = returned.some(row => row.status === 'time_limit' || row.status === 'not_read');
    const mismatched = returned.some(row => row.record_type === 'review' && ids.includes(value(row.product_id)) &&
      row.reviewed_item_id && row.reviewed_item_id !== row.product_id);
    const status = read.status !== 'rows' ? read.status : matched.size ? 'verified' : interrupted ? 'request-failed' :
      mismatched ? 'identity-unverified' : 'no-comparable-offers';
    attempts.push({ source:`${actor} · ${polarity} reviews`,fields:[low ? 'critical-reviews' : 'positive-reviews'],status,
      rows:read.rows.length,offers:matched.size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  }
  const missingPositive = ids.filter(id => !sampleRows.some(review => review.usItemId === id && Number(review.rating) >= 4)).slice(0,3);
  if (!request.weekly && missingPositive.length && request.budget.remaining >= 0.015 && !request.signal.aborted) {
    const alternate = 'tortuga~walmart-scraper';
    const read = await readCappedActor(alternate,{
      startUrls:missingPositive.map(id => ({url:`https://www.walmart.com/ip/${id}`})),includeDetails:false,includeReviews:true,
      maxReviewsPerProduct:4,maxItems:missingPositive.length * 5,reviewSort:'rating_high',includeSponsored:false,
    },0.015,request.budget,request.signal,18);
    const exact = records(read.rows).filter(row => row.type === 'review' && row.reviewedItemId === row.usItemId &&
      missingPositive.includes(value(row.usItemId)) && walmartListingId(row.productUrl) === row.usItemId && (ratingValue(row.rating) ?? 0) >= 4 && value(row.text));
    sampleRows.push(...exact);
    attempts.push({ source:`${alternate} · favorable reviews`,fields:['positive-reviews'],status:read.status === 'rows' ? exact.length ? 'verified' : 'no-comparable-offers' : read.status,
      rows:read.rows.length,offers:new Set(exact.map(row => row.usItemId)).size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  }
  if (repairCritical) {
    const deep = await repairCritical;
    const matched = deep.rows.filter(row => missingCritical.includes(value(row.usItemId)) &&
      !sampleRows.some(sample => sample.usItemId === row.usItemId && Number(sample.rating) <= 2));
    attempts.push({ ...deep.attempt,offers:new Set(matched.map(row => row.usItemId)).size });
    sampleRows.push(...matched);
  }
  return [...records(rows).map(row => {
    const summary = productRows.get(value(row.usItemId));
    if (!summary || walmartListingId(row.url) !== value(row.usItemId)) return row;
    return {...row,brand:value(row.brand) || summary.brand,gtin:value(row.gtin) || summary.upc};
  }), ...sampleRows];
}

export async function identifyMarketplaceProduct(url: string, market: AuditMarket, budget: ReportBudget, signal: AbortSignal) {
  const channel = productChannel(url).toLowerCase().replaceAll(' ', '-');
  const source = sourceFor(channel, market, '', [url], false);
  if (!source) return undefined;
  const { input } = source;
  const direct = Object.fromEntries(Object.entries(input).filter(([key]) => !['keywords', 'queries', 'searchQueries', 'searchTerms'].includes(key)));
  const observedAt = new Date();
  const rows = await runCappedActor(source.actor, { ...direct, maxItems:1 }, 0.012, budget, signal, 12);
  return marketplaceSourceOffers(channel, market, rows, observedAt).find(item => canonicalUrl(item.url) === canonicalUrl(url));
}

function mapsLocations(rows: unknown[], market: AuditMarket, area: string, sourceChannel: string, observedAt: Date, audit = false): LocalCompetitor[] {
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
      feedback:classifyReviews(records(row.featuredReviews),audit),
    }];
  });
}

type ChannelCollection = { offers: WeeklyObservation[]; report: ChannelReportEvidence };
export type WeeklyCategoryReads = Map<string,Promise<ActorRead>>;
type ChannelRequest = {
  selection: ChannelSelection; market: AuditMarket; query: string; terms: string[]; links: string[];
  weekly: boolean; observedAt: Date; budget: ReportBudget; signal: AbortSignal; publisher?: ReportPublisher;
  priorRankUrls?: string[]; priorRivalUrls?: string[]; priorDirectoryUrls?: string[];
  sharedHepsiburadaReviews?: Promise<SharedHepsiburadaRead>;
  sharedWalmartReviews?: Promise<SharedWalmartRead>;
  categoryReads?: WeeklyCategoryReads;
  auditFocus?: AuditMarketFocus;
  objectiveSelection?: AuditObjectiveSelection;
};

function sharedCategoryRead(request: ChannelRequest, channel: string, url: string, read: () => Promise<ActorRead>) {
  const cache = request.weekly ? request.categoryReads : undefined;
  if (!cache) return read();
  const key = [competitionDay(request.observedAt.getTime()),request.market.code,channel,url].join('|');
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = read();
  cache.set(key,pending);
  void pending.then(result => {
    if (result.status !== 'rows' && cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

export async function collectChannelSources(input: ChannelRequest): Promise<ChannelCollection> {
  const { selection, market, query, terms, links, weekly, observedAt, budget, signal } = input;
  const {auditFocus} = input;
  const pricingOnly = input.auditFocus === 'pricing';
  const needsRanks = !input.auditFocus || input.auditFocus === 'competition';
  const offline = selection.channels.filter(id => id in offlineTerms);
  const channels = selection.channels.filter(id => !offline.includes(id) && id !== 'trendyol' && id !== 'website');
  // Start the sources that can verify demand before sources with offer context only.
  const fetchChannel = async (channel: string) => {
    const original = sourceFor(channel, market, query, links, weekly);
    const alternate = alternateSource(channel, market, query, links, weekly);
    const priorCategory = channel === 'n11' || channel === 'pazarama' ? knownSortedCategory(channel, input.priorRankUrls) : undefined;
    const preferAlternate = channel === market.amazonHost && !!alternate;
    const rankedWeekly = weekly && priorCategory &&
      (channel === 'n11' ? budget.remaining >= 0.025 : channel === 'pazarama' && budget.remaining >= 0.009);
    const preferWeeklyHepsiburadaBackup = weekly && channel === 'hepsiburada' && original && alternate &&
      budget.remaining >= alternate.cap && budget.remaining < original.cap + alternate.cap && !links.some(hepsiburadaListing);
    const sequence = rankedWeekly ? [] : preferWeeklyHepsiburadaBackup ? [alternate] : preferAlternate ? [alternate, original] : [original, alternate];
    const attempts: SourceAttempt[] = [];
    const reviewableRows: unknown[] = [];
    const n11ReviewHint = channel === 'n11' && !weekly ? links.map(n11ReviewPage).find(Boolean) : undefined;
    // A slow primary must not consume the time needed for the bounded weekly backup.
    const earlyHepsiburada = weekly && channel === 'hepsiburada' && original && alternate &&
      budget.remaining >= original.cap + alternate.cap ?
      readCappedActor(alternate.actor,alternate.input,alternate.cap,budget,signal,alternate.seconds ?? 23) : undefined;
    let offers: WeeklyObservation[] = [];
    let source: string | undefined;
    for (const step of sequence) {
      if (!step) continue;
      const read = await (step === alternate && earlyHepsiburada ? earlyHepsiburada :
        readCappedActor(step.actor, step.input, step.cap, budget, signal, step.seconds ?? (weekly ? 21 : 30)));
      const normalized = marketplaceSourceOffers(channel, market, read.rows, observedAt, !!auditFocus);
      const comparable = normalized.filter(item => hasComparableProductName(item.name, terms));
      const fields = channel === 'hepsiburada' ? ['price','stock','rating','review-count','promotions'] as const : undefined;
      const status = attemptStatus(step.actor, read, normalized, comparable, fields && [...fields]);
      attempts.push(status);
      if (!comparable.length) continue;
      const acceptsReviewRows = channel.startsWith('amazon.') || channel === 'walmart-marketplace';
      if (acceptsReviewRows && !pricingOnly) reviewableRows.push(...read.rows);
      offers = reportOffers(offers,comparable);
      source ??= step.actor;
      if (weekly && channel === 'amazon.com.tr' && step === alternate && comparable.some(hasMarketEvidence)) break;
      if (!earlyHepsiburada && (acceptsReviewRows ? offers.filter(hasMarketEvidence).length >= MIN_VERIFIED_RIVALS :
        offers.filter(contextualFields).length >= MIN_VERIFIED_RIVALS)) break;
    }
    const n11Candidate = channel === 'n11' && !weekly && !pricingOnly ? offers.find(offer => n11ReviewHint && n11ReviewPage(offer.url) === n11ReviewHint &&
      !offer.feedback?.focusedLowRatings && !offer.noPublishedLowRatings) ?? offers.find(offer => hasMarketEvidence(offer) &&
      n11ReviewPage(offer.url) && !offer.feedback?.focusedLowRatings && !offer.noPublishedLowRatings) : undefined;
    const n11ReviewUrl = n11Candidate && n11ReviewPage(n11Candidate.url);
    const n11Reviews = n11ReviewUrl && !signal.aborted ? sampleN11ReviewPage(n11ReviewUrl,budget,signal) : undefined;
    const knownDemand = offers.filter(hasMarketEvidence).length;
    let prefetchedWalmart: Promise<unknown[]> | undefined;
    let walmartDetailRows: unknown[] = [];
    if (channel === 'walmart-marketplace' && needsRanks && knownDemand < MIN_VERIFIED_RIVALS && !signal.aborted && (!weekly || knownDemand === MIN_VERIFIED_RIVALS - 1)) {
      const priorIds = new Set((input.priorRivalUrls ?? []).flatMap(url => walmartListingId(url) ?? []));
      const candidates = offers.filter(item => !hasMarketEvidence(item) && walmartListingId(item.url))
        .sort((a,b) => Number(priorIds.has(walmartListingId(b.url)!)) - Number(priorIds.has(walmartListingId(a.url)!)))
        .slice(0,weekly ? 1 : 7);
      const cap = weekly ? 0.0055 : 0.03;
      const reviewCost = WALMART_WEEKLY_REVIEW_COST.favorable + WALMART_WEEKLY_REVIEW_COST.critical;
      if (candidates.length && budget.remaining >= (weekly ? Math.round((cap + reviewCost) * 1_000_000) / 1_000_000 : cap)) {
        const ids = new Set(candidates.flatMap(item => walmartListingId(item.url) ?? []));
        const provider = 'tortuga~walmart-scraper';
        const detail = readCappedActor(provider,{
          startUrls:candidates.map(item => ({url:item.url})),maxItems:candidates.length,includeSponsored:false,
          includeDetails:true,includeReviews:false,
        },cap,budget,signal,weekly ? 16 : 23);
        if (weekly) prefetchedWalmart = walmartWithReviews(reviewableRows,input,attempts,ids);
        const read = await detail;
        const exact = records(read.rows).filter(row => {
          const id = walmartListingId(row.url);
          return !!id && ids.has(id) && id === row.usItemId && id === walmartListingId(row.sourceUrl);
        });
        const selected = marketplaceSourceOffers(channel,market,exact,observedAt, !!auditFocus).filter(item => hasComparableProductName(item.name,terms));
        attempts.push(attemptStatus(`${provider} · product details`,read,selected,selected));
        walmartDetailRows = exact;
        reviewableRows.push(...walmartDetailRows);
        offers = reportOffers(offers,selected);
      }
    }
    if (prefetchedWalmart || reviewableRows.length && (budget.remaining >= 0.0018 || channel === 'amazon.com.tr')) {
      const hydrated = prefetchedWalmart ? [...await prefetchedWalmart,...walmartDetailRows] :
        channel === 'walmart-marketplace' ? await walmartWithReviews(reviewableRows,input,attempts) :
          await amazonWithReviews(reviewableRows,input,attempts);
      offers = reportOffers(offers,marketplaceSourceOffers(channel,market,hydrated,observedAt, !!auditFocus)
        .filter(item => hasComparableProductName(item.name,terms)));
    }
    if (channel === 'hepsiburada' && offers.length && !signal.aborted) {
      const reviews = pricingOnly ? offers : enrichHepsiburadaReviews(offers,links,budget,signal,attempts,weekly,input.sharedHepsiburadaReviews,!!auditFocus);
      const rank = needsRanks && !weekly && !offers.some(hasMarketEvidence) ? (async () => {
        if (budget.remaining < 0.079) {
          attempts.push({source:'Hepsiburada · best sellers',fields:['rank'],status:'budget',rows:0,offers:0});
          return [];
        }
        const known = knownSortedCategory(channel,input.priorRankUrls);
        const category = known ? {url:known,attempt:undefined} : await discoverSortedCategory(channel,query,budget,signal);
        if (category.attempt) attempts.push({...category.attempt,fields:['rank']});
        return category.url ? attachHepsiburadaRanks(offers,category.url,budget,signal,attempts) : [];
      })() : [];
      const [reviewed, ranked] = await Promise.all([reviews,rank]);
      offers = reportOffers(reviewed,ranked);
      if (weekly && input.sharedHepsiburadaReviews) {
        const shared = (await input.sharedHepsiburadaReviews).category;
        if (shared && shared.url === knownSortedCategory(channel,input.priorRankUrls)) {
          const { matched,found } = joinHepsiburadaRanks(offers,shared.ranks);
          attempts.push({source:'Hepsiburada · shared best sellers',fields:['rank'],status:found ? 'verified' : 'demand-unverified',
            rows:shared.ranks.size,offers:found});
          offers = matched;
        }
      }
    }
    if (channel === 'n11' && needsRanks && !signal.aborted && (rankedWeekly || !weekly) && !offers.some(hasMarketEvidence)) {
      const category = priorCategory ? {url:priorCategory,attempt:undefined} : await discoverSortedCategory(channel, query, budget, signal);
      if (category.attempt) attempts.push(category.attempt);
      if (category.url) {
        const provider = 'stealth_mode~n11-product-search-scraper';
        const detailProvider = 'dodoflix~n11-scraper';
        const cap = weekly ? 0.004 : 0.009;
        const readDetails = (urls: string[]) => readCappedActor(detailProvider,{
          startUrls:urls.map(url => ({url})),includeReviews:true,scrapeDetails:true,
          maxItems:urls.length,maxItemsPerSource:1,maxConcurrency:3,
        },cap,budget,signal,weekly ? 18 : 31);
        const ranking = sharedCategoryRead(input,channel,category.url,() => readCappedActor(provider, {
          urls:[category.url], sort_by:'SALES_VOLUME', page:1, max_items_per_url:weekly ? 5 : 10,
        }, weekly ? 0.025 : 0.049, budget, signal, weekly ? 22 : 25));
        const prior = rankedWeekly ? [...new Set((input.priorRivalUrls ?? []).flatMap(value => {
          const url = https(value);
          return url && productChannel(url) === 'n11' ? [url] : [];
        }))].slice(0,5) : [];
        const prefetched = prior.length && cap <= budget.remaining && !signal.aborted ? readDetails(prior) : undefined;
        const read = await ranking;
        const positions = n11CategoryPositions(category.url, read.rows);
        const retrieved = marketplaceSourceOffers(channel, market, read.rows, observedAt, !!auditFocus).map(item => {
          const id = new URL(item.url).pathname.match(/-(\d+)\/?$/)?.[1];
          const demand = id && positions.get(id);
          return demand ? { ...item, demand:[...(item.demand ?? []), demand] } : item;
        });
        const comparable = retrieved.filter(item => hasComparableProductName(item.name, terms));
        attempts.push(attemptStatus(provider,read,retrieved,comparable,['rank']));
        offers = reportOffers(offers, comparable);
        if (comparable.some(hasMarketEvidence)) source = provider;

        const candidates = offers.filter(item => (hasMarketEvidence(item) || links.some(link => canonicalUrl(link) === canonicalUrl(item.url))) &&
          (!contextualFields(item) || !item.feedback?.sampled)).slice(0,weekly ? 5 : 8);
        if (prefetched || candidates.length && cap <= budget.remaining && !signal.aborted) {
          const requested = new Set(candidates.map(item => canonicalUrl(item.url)));
          const detailRead = await (prefetched ?? readDetails(candidates.map(item => item.url)));
          const confirmed = records(detailRead.rows).filter(row => {
            const url = canonicalUrl(row.url);
            return requested.has(url) && url === canonicalUrl(row.source);
          });
          const details = marketplaceSourceOffers(channel,market,confirmed,observedAt, !!auditFocus);
          const enriched = reportOffers(candidates,details).filter(item => details.some(detail => canonicalUrl(detail.url) === canonicalUrl(item.url)));
          attempts.push(attemptStatus(`${detailProvider} · product details`,detailRead,details,enriched));
          offers = reportOffers(offers,enriched);
        }
      }
    }
    if (channel === 'pazarama' && needsRanks && !signal.aborted && (rankedWeekly || !weekly || budget.remaining >= 0.017) && !offers.some(hasMarketEvidence)) {
      const category = priorCategory ? {url:priorCategory,attempt:undefined} : await discoverSortedCategory(channel,query,budget,signal);
      if (category.attempt) attempts.push(category.attempt);
      if (category.url) {
        const provider = 'dodoflix~pazarama-scraper';
        // The lightweight first page preserves publisher order; product-detail requests complete out of order.
        const categoryItems = weekly ? 10 : 20;
        const read = await sharedCategoryRead(input,channel,category.url,() => readCappedActor(provider, {
          startUrls:[{url:category.url}],sort:'cok-satanlar',scrapeDetails:false,maxItems:categoryItems,maxItemsPerSource:categoryItems,maxConcurrency:1,
        },weekly ? 0.009 : 0.012,budget,signal,18));
        const positions = pazaramaCategoryPositions(category.url,read.rows);
        const ranked = marketplaceSourceOffers(channel,market,read.rows,observedAt, !!auditFocus).map(item => {
          const id = new URL(item.url).pathname.match(/-p-([\w-]+)\/?$/)?.[1]?.toLowerCase();
          const demand = id && positions.get(id);
          return demand ? { ...item, demand:[...(item.demand ?? []),demand] } : item;
        });
        const comparable = ranked.filter(item => hasComparableProductName(item.name,terms));
        attempts.push(attemptStatus(provider,read,ranked,comparable,['rank']));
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
          const details = marketplaceSourceOffers(channel,market,proven,observedAt, !!auditFocus);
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
        const direct = marketplaceSourceOffers(channel, market, read.rows, observedAt, !!auditFocus);
        const comparable = reportOffers(offers, direct).filter(item => hasComparableProductName(item.name,terms)).map(item => {
          const id = allegroListingId(item.url);
          const match = id && ranked.listings.find(row => allegroListingId(row.productUrl) === id);
          return match ? { ...item, demand:[...(item.demand ?? []),match.evidence] } : item;
        });
        attempts.push(attemptStatus(provider,read,direct,comparable));
        offers = comparable;
        if (offers.some(hasMarketEvidence)) source = provider;
      }
    }
    if (channel === 'allegro' && !weekly && !pricingOnly && offers.length && !signal.aborted) {
      offers = await allegroWithReviews(offers,input,attempts);
    }
    if (n11Reviews && n11ReviewUrl) {
      const read = await n11Reviews;
      const index = offers.findIndex(offer => n11ReviewPage(offer.url) === n11ReviewUrl);
      if (index !== -1) offers[index] = attachN11ReviewPage(offers[index],read.rows,read.status === 'rows' ? 'verified' : read.status,attempts,!!auditFocus);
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
  const fetchOffline = async (channel: string) => {
    const found = await Promise.all(rotate(areas).slice(0, weekly ? 1 : 3).map(async area => {
      const term = offlineTerms[channel][market.code === 'TR' ? 1 : 0];
      const localQuery = `${query} ${term}`;
      const location = `${area}, ${market.label}`;
      const language = ({ TR:'tr', DE:'de', FR:'fr', IT:'it', ES:'es', NL:'nl', PL:'pl' } as Record<string,string>)[market.code] ?? 'en';
      const primary = await readCappedActor(actor, {
        query:localQuery, location, country:market.code, maxResults:6, includeRichFields:true,
        includeContacts:false, language,
      }, mapsCap, budget, signal, weekly ? 11 : 19);
      const places = mapsLocations(primary.rows, market, area, channel, observedAt, !!auditFocus);
      const attempted = [{ ...attemptStatus(actor, primary, [], [], ['address','rating','review-count','positive-reviews','critical-reviews']), offers:places.length }];
      if (places.length) return { places, attempted };
      if (primary.status === 'budget' || primary.status === 'unconfigured' || signal.aborted) return { places, attempted };
      const alternate = 'vortex_data~google-maps';
      const read = await readCappedActor(alternate, {
        searchStringsArray:[localQuery], locationQueries:[location], languages:[language], geoStrictMatch:true,
        maxCrawledPlacesPerSearch:10, keepUnverifiedLocations:false, skipClosedPlaces:true,
        extractPlaceDetails:false, extractContactsFromWebsite:false, maxReviewsPerPlace:0,
      }, 0.012, budget, signal, weekly ? 12 : 19);
      const other = mapsLocations(read.rows, market, area, channel, observedAt, !!auditFocus);
      attempted.push({ ...attemptStatus(alternate, read, [], [], ['address','rating','review-count']), offers:other.length });
      return { places:other, attempted };
    }));
    const places = found.flatMap(result => result.places);
    const attempts = found.flatMap(result => result.attempted).map(entry =>
      entry.offers ? { ...entry, status:'relation-unverified' as const } : entry);
    const status = places.length ? 'incomplete' as const : attempts.length && attempts.every(item => item.status === 'budget')
      ? 'budget' as const : 'unavailable' as const;
    return { channel, status, places, attempts };
  };
  const preferred = input.objectiveSelection?.priorityChannel;
  const priorityRead = preferred && channels.includes(preferred) ? [fetchChannel(preferred)] : [];
  const priorityMaps = preferred && offline.includes(preferred) ? [fetchOffline(preferred)] : [];
  const maps = () => rotate(offline).filter(channel => channel !== preferred).map(fetchOffline);
  const primary = demandChannels.filter(channel => channel !== preferred).map(fetchChannel);
  const directoryRead = lookupPublisherDirectory(input.publisher, offline, selection.locations, observedAt, budget, signal, weekly,
    input.priorDirectoryUrls);
  // When both kinds are selected and the weekly budget only admits one extra source,
  // alternate local lookups and offer lookups across weeks.
  const earlyMaps = offline.length && weekly && week % 2 === 0 ? maps() : null;
  const online = [...priorityRead,...primary,...otherChannels.filter(channel => channel !== preferred).map(fetchChannel)];
  const mapReads = [...priorityMaps,...(earlyMaps ?? maps())];
  const [results, localResults, directory] = await Promise.all([Promise.all(online), Promise.all(mapReads), directoryRead]);
  const locations = linkLocationReviews(directory.places,localResults.flatMap(result => result.places))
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
    const directoryAttempts = directory.attempts.map((attempt): SourceAttempt => ({ ...attempt,fields:['affiliation'],
      status:attempt.status === 'verified' && !verifiedLocations ? 'relation-unverified' : attempt.status,
      offers:attempt.status === 'verified' ? verifiedLocations : attempt.offers }));
    sources.push({ channel:result.channel, offers, verified:0, verifiedLocations, source:verifiedLocations ? 'Official retail directory' : source,
      status:verifiedLocations ? 'observed' : result.status, attempts:[...result.attempts, ...directoryAttempts] });
  }
  const offers = results.flatMap(result => result.offers);
  const report: ChannelReportEvidence = { selection, locations, sources, reservedUsd:budget.reserved };
  measureChannelFields(report,offers);
  return { offers,report };
}
