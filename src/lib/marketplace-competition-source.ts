import { auditListingTraffic, auditProductContent } from './audit-product-content';
import { canonicalUrl } from './arena-data';
import { demandFromText, feedbackFromReviews, hasComparableProductName, normalizedText, packFromLabel, productChannel, samePackageCount, type DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import { hasMarketplaceOfferIdentity, isTrendyolPrice, sameMarketplaceOffer } from './weekly-product-comparison';
import type { MarketplaceOfferPricing, WeeklyObservation } from './weekly-competition';

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}
function rows(value: unknown, limit: number) {
  return Array.isArray(value) ? value.slice(0, limit).map(fields) : [];
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 180) : '';
}
function valueOf(input: unknown) {
  return typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : null;
}
function ratingOf(input: unknown) {
  const rating = valueOf(input);
  return rating && rating <= 5 ? rating : null;
}
function countOf(input: unknown) {
  const count = valueOf(input);
  return count !== null && Number.isSafeInteger(count) ? count : null;
}
function codes(input: unknown) {
  const value = String(input ?? '');
  return /^(?:\d{8}|\d{12,14})$/.test(value) ? value : undefined;
}

function trendyolOfferPricing(row: Fields): MarketplaceOfferPricing {
  const standard = valueOf(row.sellingPrice);
  const displayed = valueOf(row.price);
  const membership = valueOf(row.plusPrice);
  const app = valueOf(row.appPrice);
  const sellerId = String(row.sellerId ?? '');
  const listingId = text(row.listingId);
  const itemNumber = String(row.itemNumber ?? '');
  const appCode = text(row.appPriceCode);
  return {
    ...(/^\d+$/.test(sellerId) ? {sellerId} : {}),
    ...(/^[a-z\d-]{8,80}$/i.test(listingId) ? {listingId} : {}),
    ...(/^\d+$/.test(itemNumber) ? {itemNumber} : {}),
    ...(standard !== null ? {standard} : {}),
    ...(displayed !== null && displayed !== standard ? {displayed} : {}),
    ...(membership !== null && membership !== standard ? {membership} : {}),
    ...(app !== null && app !== standard ? {app} : {}),
    ...(app !== null && app !== standard && /^[a-z\d_-]{2,40}$/i.test(appCode) ? {appCode} : {}),
  };
}

export function isTrendyolProduct(url: string) {
  return productChannel(url) === 'Trendyol' && /-p-\d+\/?$/.test(new URL(url).pathname);
}

export function trendyolCompetitionCategoryName(input: unknown, terms: string[]) {
  const row = rows(input, 1)[0];
  const url = publicUrl(row?.url);
  if (!url || !row || row.recordType !== 'product' || row.storefront !== 'TR' || row.isSponsored !== false ||
    !isTrendyolProduct(url) || !hasComparableProductName(text(row.name), terms)) return undefined;
  return text(row.categoryName) || undefined;
}

export function trendyolCompetitionCategory(input: unknown) {
  const url = publicUrl(input);
  if (!url || !url.startsWith('https:') || productChannel(url) !== 'Trendyol') return undefined;
  const { origin, pathname } = new URL(url);
  if (!/^\/[a-z0-9-]+-x-c\d+\/?$/i.test(pathname)) return undefined;
  return origin + pathname.replace(/\/$/, '');
}

export function trendyolCompetitionProductId(url: string) {
  return isTrendyolProduct(url) ? new URL(url).pathname.match(/-p-(\d+)\/?$/)?.[1] : undefined;
}

export function trendyolCompetitionReviews(input: unknown, audit = false) {
  const reviews = new Map<string, { text: string; rating: number }[]>();
  for (const row of rows(input, 200)) {
    if (row.recordType !== 'review' || row.storefront !== 'TR') continue;
    const url = publicUrl(row.productUrl);
    const id = url && trendyolCompetitionProductId(url);
    const rating = ratingOf(row.rating);
    if (!id || id !== String(row.productId) || !rating || typeof row.comment !== 'string') continue;
    const samples = reviews.get(id) ?? [];
    samples.push({ text: row.comment.slice(0, 600), rating });
    reviews.set(id, samples);
  }
  return new Map([...reviews].map(([id, samples]) => [id, feedbackFromReviews(samples,audit)]));
}

export function readTrendyolListings(input: unknown, bestsellerCategory?: string, audit = false): WeeklyObservation[] {
  const reviews = trendyolCompetitionReviews(input,audit);
  return rows(input, 200).flatMap(row => {
    if (row.recordType !== 'product' || row.storefront !== 'TR' || row.currency !== 'TRY' || row.isSponsored === true) return [];
    const url = publicUrl(row.url);
    const id = url && trendyolCompetitionProductId(url);
    const name = text(row.name);
    const brand = text(row.brand);
    if (!url || !id || id !== String(row.productId) || !name || !brand) return [];
    const listing = new URL(url);
    listing.search = '';
    listing.hash = '';
    const link = listing.href;
    const category = text(row.categoryName);
    const demand: DemandEvidence[] = [];
    if (category) {
      for (const rank of rows(row.categoryRankings, 10)) {
        if (rank.name !== 'bestSeller' || !countOf(rank.rank)) continue;
        demand.push({ kind:'rank', position:Number(rank.rank), scope:category, metric:'bestselling', url:link });
      }
    }
    const position = countOf(row.position);
    if (bestsellerCategory && row.sourceType === 'categoryUrl' && row.isSponsored === false && position &&
      trendyolCompetitionCategory(row.sourceInput) === bestsellerCategory) {
      const scope = new URL(bestsellerCategory).pathname.slice(1).replace(/-x-c\d+$/, '').replaceAll('-', ' ');
      demand.push({ kind:'rank', position, scope:`${scope} · Best-selling sort`, metric:'bestselling',
        url:`${bestsellerCategory}?sst=BEST_SELLER` });
    }
    const sales = demandFromText(text(row.orderCountText), link);
    if (sales) demand.push(sales);
    const marketplacePricing = trendyolOfferPricing(row);
    const price = marketplacePricing.standard ?? valueOf(row.price);
    const regular = valueOf(row.originalPrice);
    const promotions = rows(row.promotions, 12)
      .filter(promotion => !promotion.endDate || Date.parse(String(promotion.endDate)) > Date.now())
      .map(promotion => text(promotion.name)).filter(Boolean);
    if (row.hasCoupon === true) promotions.push('Collectable coupon published');
    if (price !== null && regular !== null && regular > price) promotions.push(`Published list price: ${regular} TRY`);
    const feedback = reviews.get(id);
    const written = countOf(row.reviewCount);
    const collectedAt = typeof row.scrapedAt === 'string' && Number.isFinite(Date.parse(row.scrapedAt))
      ? new Date(row.scrapedAt).toISOString() : undefined;
    const auditContent = audit && collectedAt ? auditProductContent(row,name,link,collectedAt) : undefined;
    const listingTraffic = audit && collectedAt ? auditListingTraffic(row,link,collectedAt) : undefined;
    return [{ ...(auditContent ? {auditContent} : {}), ...(listingTraffic ? {listingTraffic} : {}), url:link, name, brand, gtin:codes(row.barcode), price, currency:'TRY', marketplacePricing,
      ...(collectedAt ? { collectedAt } : {}),
      availability:row.inStock === true ? 'in stock' as const : row.inStock === false ? 'out of stock' as const : null,
      rating:ratingOf(row.rating), reviewCount:written ?? countOf(row.ratingCount), reviewCountKind:written !== null ? 'reviews' as const : 'ratings' as const,
      netContent:packFromLabel(name), feedback, themes:feedback?.topics.map(topic => topic.topic) ?? [],
      demand:uniqueDemand(demand),
      ...(promotions.length || (Array.isArray(row.promotions) && row.promotions.length === 0 && row.hasCoupon === false)
        ? { promotions:[...new Set(promotions)].slice(0, 6) } : {}),
      ...(Array.isArray(row.badges) && row.badges.some(label => /^(yeni urun|yeni sezon|new arrival|new release)$/.test(normalizedText(text(label))))
        ? { newRelease:true } : {}) }];
  });
}

function uniqueDemand(items: DemandEvidence[]) {
  return [...new Map(items.map(item => [item.kind === 'rank' ? [item.kind, item.metric, item.scope].join('|') : [item.kind, item.period].join('|'), item])).values()];
}

// Only inspect the main product heading and adjacent offer block in extracted text.
// Product grids, seller store pages and results snippets cannot substantiate demand.
export function readPublishedMarketplaceBlock(raw: string, item: WeeklyObservation): WeeklyObservation {
  if (productChannel(item.url) === 'Website') return item;
  const lines = raw.slice(0, 100_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const name = normalizedText(item.name);
  const heading = lines.findIndex(line => /^#\s+/.test(line) && normalizedText(line).includes(name));
  if (heading < 0) return item;
  const block = lines.slice(Math.max(0, heading - 4), heading + 43)
    .filter(line => !line.startsWith('!['))
    .map(line => line.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1'));
  const end = block.findIndex((line, index) => index > 4 && /^(#{1,4}\s*)?(benzer urunler|onerilen urunler|other sellers|similar products|diger saticilar|one cikan ozellikler)\b/i.test(normalizedText(line)));
  const visible = end > 0 ? block.slice(0, end) : block;
  const signals = visible.flatMap((line, index) => {
    const label = line.replace(/^\*{1,2}|\*{1,2}$/g, '');
    const category = visible[index - 1]?.match(/^(.{3,85}) kategorisinde$/i)?.[1];
    const splitRank = label.match(/^(En Çok (?:Satılan|Satan|Favorilenen|Değerlendirilen))\s*(#\s*\d{1,6})$/i);
    // Trendyol prints the category and the scoped rank on successive lines beside the product heading.
    const evidence = demandFromText(category && splitRank ? `${splitRank[1]} ${category} ${splitRank[2]}` : label, item.url);
    return evidence && (!isTrendyolPrice(item) || evidence.kind === 'rank') ? [evidence] : [];
  });
  const promos = visible.map(line => line.replace(/^\*{1,2}|\*{1,2}$/g, ''))
    .filter(line => line.length < 100 && /^(sepette (?:%\d+|\d+\s*tl) indirim|\d+(?:[.,]\d+)?\s*tl kupon|[2-9] al [1-8] ode|kupon firsati|flash sale)\b/i.test(normalizedText(line)));
  return { ...item, demand: uniqueDemand([...(item.demand ?? []), ...signals]),
    ...(!isTrendyolPrice(item) && promos.length ? { promotions: [...new Set([...(item.promotions ?? []), ...promos])].slice(0, 6) } : {}) };
}

export function preferTrackedTrendyolOffers(ranked: WeeklyObservation[], exact: WeeklyObservation[], previous: WeeklyObservation[]) {
  const original = new Map(previous.map(item => [canonicalUrl(item.url),item]));
  const tracked = new Map(exact.flatMap(item => {
    const key = canonicalUrl(item.url);
    const prior = original.get(key);
    return prior && sameMarketplaceOffer(item,prior) && item.price !== null ? [[key,item] as const] : [];
  }));
  const result = ranked.map(item => {
    const key = canonicalUrl(item.url);
    const match = tracked.get(key);
    if (!match) return item;
    tracked.delete(key);
    if (sameMarketplaceOffer(item,match)) return mergeMarketplaceObservations([match,item])[0];
    // Category position belongs to the item, whereas the price, coupons and stock belong to the seller.
    const sameItem = !!item.marketplacePricing?.itemNumber && item.marketplacePricing.itemNumber === match.marketplacePricing?.itemNumber &&
      (!item.gtin || !match.gtin || item.gtin === match.gtin) && samePackageCount(item.name,match.name) &&
      (!item.netContent || !match.netContent || item.netContent.amount === match.netContent.amount && item.netContent.unit === match.netContent.unit);
    if (!sameItem) return match;
    const categoryRanks = item.demand?.filter(entry => entry.kind === 'rank' && entry.metric === 'bestselling' &&
      trendyolCompetitionCategory(entry.url) && new URL(entry.url).searchParams.get('sst') === 'BEST_SELLER') ?? [];
    return {...match,demand:uniqueDemand([...(match.demand ?? []),...categoryRanks])};
  });
  return [...result,...tracked.values()];
}

export function mergeMarketplaceObservations(list: WeeklyObservation[]): WeeklyObservation[] {
  const merged = new Map<string, WeeklyObservation>();
  for (const item of list) {
    const key = canonicalUrl(item.url);
    if (!key) continue;
    const current = merged.get(key);
    if (!current) { merged.set(key, item); continue; }
    if (isTrendyolPrice(current) && !sameMarketplaceOffer(current,item)) {
      if (!hasMarketplaceOfferIdentity(current) && hasMarketplaceOfferIdentity(item)) merged.set(key,item);
      continue;
    }
    const currentPrice = current.price !== null && !!current.currency && (
      current.marketplacePricing?.standard !== undefined || item.marketplacePricing?.standard === undefined);
    const currentReviews = current.reviewCount !== null;
    const currentHasBoth = !!(current.feedback?.positive && current.feedback.negative);
    const nextHasBoth = !!(item.feedback?.positive && item.feedback.negative);
    const keepFeedback = currentHasBoth !== nextHasBoth ? currentHasBoth :
      (current.feedback?.sampled ?? 0) >= (item.feedback?.sampled ?? 0);
    const feedback = keepFeedback ? current.feedback : item.feedback;
    const { noPublishedLowRatings, ...observation } = current;
    merged.set(key, {
      ...observation, brand: current.brand || item.brand, gtin: current.gtin || item.gtin,
      price: currentPrice ? current.price : item.price, currency: currentPrice ? current.currency : item.currency,
      ...(item.marketplacePricing && !currentPrice ? {marketplacePricing:item.marketplacePricing} : {}),
      availability: current.availability ?? item.availability, rating: current.rating ?? item.rating,
      reviewCount: currentReviews ? current.reviewCount : item.reviewCount,
      reviewCountKind: currentReviews ? current.reviewCountKind : item.reviewCountKind, netContent: current.netContent ?? item.netContent,
      feedback,
      ...(current.auditContent || item.auditContent ? {auditContent:current.auditContent ?? item.auditContent} : {}),
      ...(current.listingTraffic || item.listingTraffic ? {listingTraffic:current.listingTraffic ?? item.listingTraffic} : {}),
      ...(!feedback?.negative && (noPublishedLowRatings || item.noPublishedLowRatings) ? {noPublishedLowRatings:true as const} : {}),
      demand: uniqueDemand([...(current.demand ?? []), ...(item.demand ?? [])]),
      ...(current.promotions || item.promotions ? { promotions: [...new Set([...(current.promotions ?? []), ...(item.promotions ?? [])])].slice(0, 6) } : {}),
      releasedAt: current.releasedAt ?? item.releasedAt, newRelease: current.newRelease === true || item.newRelease === true ? true : current.newRelease ?? item.newRelease,
    });
  }
  return [...merged.values()];
}
