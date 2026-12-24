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
    if (!before || !currency || item.currency !== currency || before.currency !== currency ||
      item.price === null || before.price === null) return [];
    if (item.netContent?.unit !== before.netContent?.unit || item.netContent?.amount !== before.netContent?.amount) return [];
    return [{ before: before.price, after: item.price }];
  });
  const comparableStock = rivals.filter(({ item, before }) => item.availability && before?.availability);
  const category = {
    matched: matched.size,
    priced: pairs.length,
    price: currency && pairs.length >= 2 ? {
      before: median(pairs.map(pair => pair.before)), after: median(pairs.map(pair => pair.after)), currency,
    } : null,
    stock: comparableStock.length >= 2 ? {
      count: comparableStock.length,
      before: comparableStock.filter(pair => pair.before?.availability === 'in stock').length,
      after: comparableStock.filter(pair => pair.item.availability === 'in stock').length,
    } : null,
  };
  return { prior, rivals, missingRivals, category };
}

export function priceComparable(current: WeeklyObservation, previous?: WeeklyObservation) {
  return !!previous && current.price !== null && previous.price !== null && !!current.currency && current.currency === previous.currency &&
    current.netContent?.unit === previous.netContent?.unit && current.netContent?.amount === previous.netContent?.amount;
}
