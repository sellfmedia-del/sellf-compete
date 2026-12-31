import { canonicalUrl } from './arena-data';
import type { WeeklyObservation, WeeklyReport } from './weekly-competition';

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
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
    if (!before || !currency || item.currency !== currency || !priceComparable(item,before)) return [];
    return [{before:before.price!,after:item.price!, oldUnit:unitPrice(before),newUnit:unitPrice(item)}];
  });
  const unit = unitPrice(current.product)?.unit;
  const normalized = pairs.filter(pair => unit && pair.oldUnit?.unit === unit && pair.newUnit?.unit === unit);
  const reviewPairs = rivals.filter(({item,before}) => item.feedback?.sampled && before?.feedback?.sampled);
  const reviewSample = (offers: WeeklyObservation[]) => offers.reduce((result,item) => ({
    count:result.count + (item.feedback?.sampled ?? 0), positive:result.positive + (item.feedback?.positive ?? 0),
    negative:result.negative + (item.feedback?.negative ?? 0),
  }),{count:0,positive:0,negative:0});
  const comparableStock = rivals.filter(({ item, before }) => item.availability && before?.availability);
  const category = {
    matched: matched.size,
    priced: pairs.length,
    price: currency && pairs.length >= 2 ? {
      before: median(pairs.map(pair => pair.before)), after: median(pairs.map(pair => pair.after)), currency,
    } : null,
    unitPrice: currency && unit && normalized.length >= 2 ? {
      before:median(normalized.map(pair => pair.oldUnit!.amount)), after:median(normalized.map(pair => pair.newUnit!.amount)),
      currency, unit, count:normalized.length,
    } : null,
    reviews: reviewPairs.length ? {
      before:reviewSample(reviewPairs.map(pair => pair.before!)),after:reviewSample(reviewPairs.map(pair => pair.item)), count:reviewPairs.length,
    } : null,
    stock: comparableStock.length >= 2 ? {
      count: comparableStock.length,
      before: comparableStock.filter(pair => pair.before?.availability === 'in stock').length,
      after: comparableStock.filter(pair => pair.item.availability === 'in stock').length,
    } : null,
  };
  return { prior, rivals, missingRivals, category };
}

export function unitPrice(item: WeeklyObservation) {
  const pack = item.netContent;
  if (!pack || pack.amount <= 0 || item.price === null || !item.currency) return;
  if (isTrendyolPrice(item) && item.marketplacePricing?.standard === undefined) return;
  return {amount:item.price * (pack.unit === 'item' ? 1 : 1000) / pack.amount,
    unit:pack.unit === 'g' ? 'kg' : pack.unit === 'ml' ? 'L' : 'item'};
}

export function isTrendyolPrice(item: Pick<WeeklyObservation,'url'>) {
  return /^https?:\/\/(?:www\.)?trendyol\.com\//i.test(item.url);
}

export function sameMarketplaceOffer(current: WeeklyObservation, previous: WeeklyObservation) {
  const actual = current.marketplacePricing;
  const older = previous.marketplacePricing;
  return !!actual?.sellerId && !!actual.listingId && !!actual.itemNumber &&
    actual.sellerId === older?.sellerId && actual.listingId === older?.listingId && actual.itemNumber === older?.itemNumber;
}

export function priceComparable(current: WeeklyObservation, previous?: WeeklyObservation) {
  if (!previous || current.price === null || previous.price === null || !current.currency || current.currency !== previous.currency ||
    current.netContent?.unit !== previous.netContent?.unit || current.netContent?.amount !== previous.netContent?.amount) return false;
  if (!isTrendyolPrice(current) && !isTrendyolPrice(previous)) return true;
  return sameMarketplaceOffer(current,previous) && current.marketplacePricing?.standard !== undefined &&
    previous.marketplacePricing?.standard !== undefined;
}
