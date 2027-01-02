import { auditProductContent } from './audit-product-content';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { demandFromText, feedbackFromReviews, packFromLabel } from './competition-evidence';
import { publicUrl } from './input-validation';
import type { SourceAttempt } from './channel-report-evidence';
import type { Availability, WeeklyObservation } from './weekly-competition';

const privateAddresses = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) privateAddresses.addSubnet(network, bits, 'ipv4');

const statuses: Record<string, Availability> = {
  InStock: 'in stock', OutOfStock: 'out of stock', SoldOut: 'out of stock', LimitedAvailability: 'limited',
  PreOrder: 'preorder', PreSale: 'preorder', BackOrder: 'backorder',
};
const reviewTopics = [
  ['Packaging', /packag|ambalaj|paket/i],
  ['Delivery', /deliver|shipping|kargo|teslimat/i],
  ['Taste', /taste|flavou?r|lezzet|tadı/i],
  ['Value', /price|value|fiyat|pahalı/i],
  ['Quality', /quality|kalite/i],
] as const;
const responseLimit = 2_000_000;

export function isPublicProductAddress(address: string) {
  return isIPv4(address) && !privateAddresses.check(address, 'ipv4');
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function wholeNumber(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (!/^\d+$/.test(String(value))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function productNodes(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 5) return [];
  if (Array.isArray(value)) return value.slice(0, 30).flatMap(item => productNodes(item, depth + 1));
  const sample = fields(value);
  const type = sample['@type'];
  if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) return [sample];
  return [sample['@graph'], sample.mainEntity, sample.hasVariant].flatMap(item => productNodes(item, depth + 1));
}

function sameListing(value: unknown, url: URL) {
  try {
    if (typeof value !== 'string') return false;
    const link = new URL(value, url.href);
    return link.hostname.replace(/^www\./, '') === url.hostname.replace(/^www\./, '') && link.pathname.replace(/\/$/, '') === url.pathname.replace(/\/$/, '');
  } catch { return false; }
}

function selectedOffer(product: Record<string, unknown>, url: URL, sku?: string) {
  const offers = Array.isArray(product.offers) ? product.offers.map(fields) : [fields(product.offers)];
  if (offers.length === 1) return offers[0];
  const productId = product.productID ?? product.productId;
  return offers.find(offer => sku && String(fields(offer.itemOffered).sku ?? offer.sku ?? '') === sku) ??
    offers.find(offer => {
      if (typeof offer.url !== 'string' || !sameListing(offer.url, url)) return false;
      const offerUrl = new URL(offer.url, url.href);
      return url.search ? offerUrl.search === url.search :
        typeof productId === 'string' && offerUrl.searchParams.get('vid') === productId;
    }) ?? {};
}

function declaredNetContent(product: Record<string, unknown>): WeeklyObservation['netContent'] {
  const properties = Array.isArray(product.additionalProperty) ? product.additionalProperty.map(fields) : [];
  for (const property of properties) {
    if (typeof property.name !== 'string' || !/^(net weight|net content|net volume|pack count)$/i.test(property.name.trim())) continue;
    const quantity = fields(property.value);
    const amount = Number(quantity.value ?? property.value);
    const unit = String(quantity.unitCode ?? property.unitCode ?? quantity.unitText ?? property.unitText ?? '').toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (unit === 'g' || unit === 'grm') return { amount, unit: 'g' };
    if (unit === 'kg' || unit === 'kgm') return { amount: amount * 1000, unit: 'g' };
    if (unit === 'ml' || unit === 'mlt') return { amount, unit: 'ml' };
    if (unit === 'l' || unit === 'ltr') return { amount: amount * 1000, unit: 'ml' };
    if ((unit === 'item' || unit === 'c62') && Number.isInteger(amount)) return { amount, unit: 'item' };
  }
}

function ikasNetAttributes(value: unknown) {
  return (Array.isArray(value) ? value : []).map(fields).filter(attribute =>
    /^(net miktar|the net amount)$/i.test(String(fields(attribute.productAttribute).name ?? '').trim()));
}

function ikasVariantEvidence(html: string, url: URL, product: Record<string, unknown>, offer: Record<string, unknown>, amount: number, currency: string) {
  if (typeof product.sku !== 'string' || !product.sku || typeof offer.url !== 'string' || !sameListing(offer.url, url)) return;
  const id = new URL(offer.url, url.href).searchParams.get('vid');
  if (!id) return;
  const script = html.match(/<script\b[^>]*\bid\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!script) return;
  let storefront: Record<string, unknown>;
  try {
    const { props } = fields(JSON.parse(script[1]));
    storefront = fields(fields(fields(props).pageProps).pageSpecificData);
  } catch { return; }
  if (!Array.isArray(storefront.variants)) return;
  const variant = storefront.variants.map(fields).find(item =>
    item.id === id && item.sku === product.sku && item.isActive === true && item.deleted !== true);
  if (!variant) return;

  // Bind the list price to the same variant and public price as the structured offer.
  const listPrices = new Set((Array.isArray(variant.prices) ? variant.prices : []).map(fields).flatMap(price =>
    price.currencyCode === currency && price.priceListId == null && price.discountPrice === amount &&
    typeof price.sellPrice === 'number' && Number.isFinite(price.sellPrice) && price.sellPrice > amount ? [price.sellPrice] : []));
  const listPrice = listPrices.size === 1 ? [...listPrices][0] : undefined;

  const variantAmounts = ikasNetAttributes(variant.attributes);
  const singleUnit = Array.isArray(variant.variantValues) && variant.variantValues.map(fields).some(value =>
    /^1\s+(adet|unit|piece)$/i.test(String(value.name ?? '').trim()));
  const amounts = variantAmounts.length || (!singleUnit && storefront.variants.length !== 1)
    ? variantAmounts : ikasNetAttributes(storefront.attributes);
  const quantities = amounts.map(attribute => typeof attribute.value === 'string'
    ? packFromLabel(attribute.value.replace(/<[^>]+>/g, ' ')) : undefined);
  const quantity = quantities[0];
  const netContent = quantity && quantities.every(value => value?.amount === quantity.amount && value?.unit === quantity.unit)
    ? quantity : undefined;
  return { listPrice, netContent };
}

export function readWeeklyProduct(html: string, url: URL, sku?: string, audit = false): WeeklyObservation | null {
  const scripts = html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi);
  const products: Record<string, unknown>[] = [];
  for (const match of scripts) {
    try { products.push(...productNodes(JSON.parse(match[1]))); }
    catch { /* A malformed block has no verifiable product data. */ }
  }
  const exactSku = sku ? products.filter(item => String(item.sku ?? '') === sku) : [];
  if (sku && !exactSku.length && products.some(item => item.sku)) return null;
  const sameUrl = products.filter(item => sameListing(item.url ?? item['@id'], url) || sameListing(fields(item.offers).url, url));
  const selected = exactSku[0] ?? (sameUrl.length === 1 ? sameUrl[0] : products.length === 1 &&
    (!products[0].url || sameListing(products[0].url, url)) ? products[0] : undefined);
  if (!selected || typeof selected.name !== 'string' || !selected.name.trim()) return null;

  const offers = selectedOffer(selected, url, sku);
  const rawPrice = offers.price;
  const amount = (typeof rawPrice === 'string' || typeof rawPrice === 'number') && /^\d{1,9}(?:\.\d{1,4})?$/.test(String(rawPrice)) ? Number(rawPrice) : null;
  const currency = typeof offers.priceCurrency === 'string' && /^[A-Z]{3}$/.test(offers.priceCurrency) ? offers.priceCurrency : null;
  const availabilityKey = typeof offers.availability === 'string' ? offers.availability.split('/').pop() ?? '' : '';
  const availability = Object.hasOwn(statuses, availabilityKey) ? statuses[availabilityKey] : null;
  const aggregate = fields(selected.aggregateRating);
  const rating = Number(aggregate.ratingValue);
  const bestRating = Number(aggregate.bestRating ?? 5);
  const textReviewCount = wholeNumber(aggregate.reviewCount);
  const reviewCount = textReviewCount ?? wholeNumber(aggregate.ratingCount);
  const reviews = (Array.isArray(selected.review) ? selected.review : [selected.review]).slice(0, 30).map(fields);
  const texts = reviews.map(review => review.reviewBody).filter((text): text is string => typeof text === 'string');
  const feedback = feedbackFromReviews(reviews.flatMap(review => {
    const rating = fields(review.reviewRating);
    return typeof review.reviewBody === 'string' && Number(rating.bestRating ?? 5) === 5
      ? [{ text: review.reviewBody, rating: Number(rating.ratingValue) }] : [];
  }),audit);
  const themes = reviewTopics.filter(([, pattern]) => texts.filter(text => pattern.test(text)).length >= 2).map(([label]) => label);

  if (amount === null && availability === null && reviewCount === null && !(rating > 0 && rating <= 5 && bestRating === 5)) return null;
  const structuredNetContent = declaredNetContent(selected) ?? packFromLabel(selected.name);
  const brand = typeof selected.brand === 'string' ? selected.brand : fields(selected.brand).name;
  const gtin = String(selected.gtin ?? selected.gtin13 ?? selected.gtin14 ?? selected.gtin12 ?? selected.gtin8 ?? '');
  const date = typeof selected.releaseDate === 'string' ? selected.releaseDate : null;
  const demand = (Array.isArray(selected.additionalProperty) ? selected.additionalProperty : []).map(fields)
    .flatMap(property => {
      if (!/^(sales rank|bestseller rank|category sales rank|sales volume|sold in period)$/i.test(String(property.name ?? '')) ||
        typeof property.value !== 'string') return [];
      const evidence = demandFromText(property.value, url.href);
      return evidence ? [evidence] : [];
    });
  const specs = (Array.isArray(offers.priceSpecification) ? offers.priceSpecification : [offers.priceSpecification]).map(fields);
  const promotions = specs.flatMap(spec => {
    const old = Number(spec.price);
    return /StrikethroughPrice$/i.test(String(spec.priceType)) && currency && spec.priceCurrency === currency &&
      amount !== null && Number.isFinite(old) && old > amount ? [`Published list price: ${old} ${currency}`] : [];
  });
  const ikas = amount !== null && currency && (!structuredNetContent || !promotions.length)
    ? ikasVariantEvidence(html, url, selected, offers, amount, currency) : undefined;
  const netContent = structuredNetContent ?? ikas?.netContent;
  if (!promotions.length && ikas?.listPrice !== undefined) promotions.push(`Published list price: ${ikas.listPrice} ${currency}`);
  const auditContent = audit ? auditProductContent(selected,selected.name,url.href,new Date().toISOString()) : undefined;
  return {
    ...(audit ? {collectedAt:new Date().toISOString()} : {}),
    ...(auditContent ? {auditContent} : {}),
    ...(netContent ? { netContent } : {}),
    ...(typeof brand === 'string' && brand.trim() ? { brand: brand.trim().slice(0, 120) } : {}),
    ...(/^(?:\d{8}|\d{12,14})$/.test(gtin) ? { gtin } : {}),
    ...(date && Number.isFinite(Date.parse(date)) ? { releasedAt: date } : {}),
    ...(feedback.sampled ? { feedback } : {}),
    ...(demand.length ? { demand } : {}),
    ...(promotions.length ? { promotions } : {}),
    ...(reviewCount !== null ? { reviewCountKind: textReviewCount !== null ? 'reviews' as const : 'ratings' as const } : {}),
    name: selected.name.trim().slice(0, 200), url: url.href, price: currency ? amount : null, currency,
    availability, rating: rating > 0 && rating <= 5 && bestRating === 5 ? rating : null, reviewCount, themes,
  };
}

type DocumentResponse = { body: string } | { redirect: string } | null;

function getDocument(url: URL, address: string, signal: AbortSignal): Promise<DocumentResponse> {
  return new Promise(resolve => {
    const source = request({
      hostname: address, port: 443, servername: url.hostname, method: 'GET',
      path: url.pathname + url.search, agent: false, signal,
      checkServerIdentity: (_hostname, certificate) => checkServerIdentity(url.hostname, certificate),
      headers: { Host: url.host, Accept: 'text/html,application/xhtml+xml', 'Accept-Encoding': 'identity', 'User-Agent': 'SellfCompete-Weekly/1.0' },
    }, response => {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.destroy();
        resolve({ redirect: response.headers.location });
        return;
      }
      if (status !== 200 || !/text\/html|application\/xhtml\+xml/i.test(response.headers['content-type'] ?? '')) {
        response.destroy();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      response.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > responseLimit) {
          resolve(null);
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', () => resolve(null));
    });
    source.on('error', () => resolve(null));
    source.end();
  });
}

export async function observeWeeklyProduct(link: string, signal: AbortSignal, sku?: string,
  diagnostic?: (attempt: SourceAttempt) => void, audit = false): Promise<WeeklyObservation | null> {
  try {
    let next = link;
    for (let redirects = 0; redirects <= 2; redirects++) {
      const safe = publicUrl(next);
      if (!safe) return null;
      const url = new URL(safe);
      if (url.protocol !== 'https:' || url.port) return null;
      const addresses = await lookup(url.hostname, { family: 4, all: true });
      if (signal.aborted || !addresses.length || addresses.some(item => !isPublicProductAddress(item.address))) return null;
      const response = await getDocument(url, addresses[0].address, signal);
      if (!response) break;
      if ('body' in response) {
        const blocked = /^[\s\S]{0,5000}<title[^>]*>\s*(?:robot or human\?|access denied|attention required)/i.test(response.body);
        const offer = !blocked ? readWeeklyProduct(response.body, url, sku,audit) : null;
        diagnostic?.({ source:'Public product page', status:offer ? 'demand-unverified' : blocked ? 'request-failed' : 'unparsed',
          rows:blocked ? 0 : 1, offers:offer ? 1 : 0 });
        return offer;
      }
      next = new URL(response.redirect, url).href;
    }
  } catch { /* Unreachable or unverified product pages are skipped. */ }
  diagnostic?.({ source:'Public product page', status:signal.aborted ? 'cancelled' : 'request-failed', rows:0, offers:0 });
  return null;
}
