import { canonicalUrl } from './arena-data';
import type { WeeklyObservation, WeeklyReport } from './weekly-competition';

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function priceUnit(item: WeeklyObservation) {
  const pack = item.netContent;
  if (pack && Number.isFinite(pack.amount) && pack.amount > 0) return pack.unit === 'g' ? 'kg' : pack.unit === 'ml' ? 'L' : 'item';
}

export function unitPrice(item: WeeklyObservation) {
  const unit = priceUnit(item);
  if (!unit || !item.netContent || item.price === null || !item.currency ||
    (isTrendyolPrice(item) && item.marketplacePricing?.standard !== item.price)) return;
  return { unit, amount:item.price * (unit === 'item' ? 1 : 1000) / item.netContent.amount };
}

function reviewSample(offers: WeeklyObservation[]) {
  return offers.reduce((total,item) => ({
    sampled:total.sampled + (item.feedback?.sampled ?? 0),
    positive:total.positive + (item.feedback?.positive ?? 0),
    negative:total.negative + (item.feedback?.negative ?? 0),
  }),{sampled:0,positive:0,negative:0});
}

export function compareWeeklyProduct(current: WeeklyReport, previous?: WeeklyReport) {
  const sameSku = !current.sku || !previous?.sku || current.sku === previous.sku;
  const comparable = previous?.market === current.market && current.previousAt === previous.observedAt &&
    sameSku && canonicalUrl(current.product.url) === canonicalUrl(previous.product.url);
  const prior = comparable ? previous : undefined;
  const older = new Map(prior?.competitors.map(item => [canonicalUrl(item.url), item]));
  const matched = new Set<string>();
  const rivals = current.competitors.map(item => {
    const key = canonicalUrl(item.url);
    const old = older.get(key);
    if (old) matched.add(key);
    return { item, before: old };
  });
  const missingRivals = [...older].filter(([key]) => !matched.has(key)).map(([, item]) => item);
  const currency = current.product.currency ?? prior?.product.currency;
  const pairs = rivals.flatMap(({ item, before }) => {
    if (!before || !currency || item.currency !== currency || item.price === null || before.price === null ||
      !priceComparable(item,before)) return [];
    return [{ before: before.price, after: item.price, beforeUnit:unitPrice(before), afterUnit:unitPrice(item) }];
  });
  const unit = priceUnit(current.product);
  const normalized = pairs.flatMap(pair => unit && pair.beforeUnit?.unit === unit && pair.afterUnit?.unit === unit ?
    [{before:pair.beforeUnit.amount,after:pair.afterUnit.amount}] : []);
  const reviewPairs = rivals.flatMap(({item,before}) => {
    if (!before || !item.feedback?.sampled || !before.feedback?.sampled) return [];
    if (item.gtin && before.gtin && item.gtin !== before.gtin) return [];
    if (item.netContent && before.netContent && (item.netContent.unit !== before.netContent.unit || item.netContent.amount !== before.netContent.amount)) return [];
    return [{item,before}];
  });
  const comparableStock = rivals.filter(({ item, before }) => item.availability && before?.availability &&
    (!isTrendyolPrice(item) || sameMarketplaceOffer(item,before)));
  const category = {
    matched: matched.size,
    priced: pairs.length,
    price: currency && pairs.length >= 2 ? {
      before: median(pairs.map(pair => pair.before)), after: median(pairs.map(pair => pair.after)), currency,
    } : null,
    unitPrice: currency && unit && normalized.length >= 2 ? {
      before:median(normalized.map(pair => pair.before)), after:median(normalized.map(pair => pair.after)),
      currency, unit, count:normalized.length,
    } : null,
    reviews: reviewPairs.length >= 2 ? {
      before:reviewSample(reviewPairs.map(pair => pair.before)), after:reviewSample(reviewPairs.map(pair => pair.item)),
      count:reviewPairs.length,
    } : null,
    stock: comparableStock.length >= 2 ? {
      count: comparableStock.length,
      before: comparableStock.filter(pair => pair.before?.availability === 'in stock').length,
      after: comparableStock.filter(pair => pair.item.availability === 'in stock').length,
    } : null,
  };
  return { prior, rivals, missingRivals, category };
}

export function isTrendyolPrice(item: Pick<WeeklyObservation,'url'>) {
  return /^https?:\/\/(?:www\.)?trendyol\.com\//i.test(item.url);
}

export function hasMarketplaceOfferIdentity(item: WeeklyObservation) {
  const identity = item.marketplacePricing;
  return !!identity?.sellerId && !!identity.listingId && !!identity.itemNumber;
}

export function sameMarketplaceOffer(current: WeeklyObservation, previous: WeeklyObservation) {
  const currentId = current.marketplacePricing;
  const previousId = previous.marketplacePricing;
  return !!currentId?.sellerId && !!currentId.listingId && !!currentId.itemNumber &&
    canonicalUrl(current.url) === canonicalUrl(previous.url) &&
    currentId.sellerId === previousId?.sellerId && currentId.listingId === previousId?.listingId &&
    currentId.itemNumber === previousId?.itemNumber && (!current.gtin || !previous.gtin || current.gtin === previous.gtin);
}

export function priceComparable(current: WeeklyObservation, previous?: WeeklyObservation) {
  if (!previous || current.price === null || previous.price === null || !current.currency || current.currency !== previous.currency ||
    current.netContent?.unit !== previous.netContent?.unit || current.netContent?.amount !== previous.netContent?.amount ||
    (current.gtin && previous.gtin && current.gtin !== previous.gtin)) return false;
  if (!isTrendyolPrice(current) && !isTrendyolPrice(previous)) return true;
  return sameMarketplaceOffer(current,previous) && current.marketplacePricing?.standard === current.price &&
    previous.marketplacePricing?.standard === previous.price;
}
