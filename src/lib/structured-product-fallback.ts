import { lookup } from 'node:dns/promises';
import { canonicalUrl } from './arena-data';
import type { SourceAttempt } from './channel-report-evidence';
import { hasComparableProductName, productChannel } from './competition-evidence';
import { publicUrl } from './input-validation';
import { readCappedActor, ReportBudget } from './report-budget';
import { competitionDay, type WeeklyObservation } from './weekly-competition';
import { isPublicProductAddress, readWeeklyProduct } from './weekly-product-source';

type ProductRow = {
  type?: string; url?: string; name?: string; brand?: string; sku?: string; gtin?: string;
  price?: string; priceCurrency?: string; availability?: string; ratingValue?: string; reviewCount?: string;
  scrapedAt?: string; error?: { status?: number };
};
const actor = 'rocketyard~product-schema-scraper';

export function observePublisherProduct(link: string, row: ProductRow, sku?: string, now = Date.now(), audit = false): WeeklyObservation | null {
  const url = publicUrl(link);
  if (!url?.startsWith('https:') || !row || row.type !== 'Product' || row.error ||
    canonicalUrl(row.url) !== canonicalUrl(url) ||
    (row.scrapedAt && (!Number.isFinite(Date.parse(row.scrapedAt)) ||
      competitionDay(Date.parse(row.scrapedAt)) !== competitionDay(now)))) return null;
  const payload = {
    '@type':'Product', url, name:row.name, brand:{name:row.brand}, sku:row.sku, gtin:row.gtin,
    offers:{price:row.price, priceCurrency:row.priceCurrency,
      availability:row.availability ? `https://schema.org/${row.availability}` : undefined},
    aggregateRating:{ ratingValue:row.ratingValue, reviewCount:row.reviewCount, bestRating:5 },
  };
  const product = readWeeklyProduct(`<script type="application/ld+json">${JSON.stringify(payload).replaceAll('<','\\u003c')}</script>`, new URL(url), sku,audit);
  return product && row.scrapedAt ? { ...product, collectedAt:row.scrapedAt } : product;
}

export async function recoverPublisherProduct(link: string, budget: ReportBudget, signal: AbortSignal, sku?: string,
  note?: (attempt: SourceAttempt) => void, audit = false) {
  const safe = publicUrl(link);
  if (!safe?.startsWith('https:') || !['Website','Boyner'].includes(productChannel(safe)) || signal.aborted) return null;
  try {
    const addresses = await lookup(new URL(safe).hostname, { family:4, all:true });
    if (!addresses.length || addresses.some(address => !isPublicProductAddress(address.address))) return null;
  } catch { return null; }

  const read = await readCappedActor(actor, { startUrls:[{url:safe}], crawl:false, maxItems:1,maxConcurrency:1 },
    0.007,budget,signal,13);
  const rows = read.rows.filter((item): item is ProductRow => !!item && typeof item === 'object');
  const product = rows.map(row => observePublisherProduct(safe,row,sku,Date.now(),audit)).find(offer => !!offer) ?? null;
  const httpStatus = rows.find(row => typeof row.error?.status === 'number')?.error?.status;
  const status = product ? 'demand-unverified' : httpStatus ? 'request-failed' : read.status === 'rows' ? 'unparsed' : read.status;
  note?.({source:actor,status,rows:rows.length,offers:product ? 1 : 0,...(httpStatus ? {httpStatus} : {})});
  return product;
}

const boynerBrowser = 'shelvick~smart-page-fetcher';
const boynerBestsellerPage = 'https://www.boyner.com.tr/kampanya/en-cok-satanlar-x-c20031724';

type BoynerPage = { status?: string; url?: string; final_url?: string; response_status?: number; outputs?: { json_ld?: unknown[] } };

export async function discoverBoynerBestsellerLinks(terms: string[], budget: ReportBudget, signal: AbortSignal) {
  const read = await readCappedActor(boynerBrowser,{
    urls:[boynerBestsellerPage],basic:'true',js:'auto',stealth:'false',outputs:['markdown','links'],runtime_budget_ms:31000,
  },0.071,budget,signal,35);
  const row = read.rows.find((item): item is BoynerPage & { outputs: {markdown?: string; links?: {url?: string; text?: string}[]} } => {
    const observed = item as BoynerPage | null;
    return observed?.status === 'success' && observed.response_status === 200 &&
      canonicalUrl(observed.url) === canonicalUrl(boynerBestsellerPage) && canonicalUrl(observed.final_url) === canonicalUrl(boynerBestsellerPage);
  });
  const links = row && /^#\s+En Çok Satanlar\s*$/m.test(row.outputs?.markdown ?? '') && Array.isArray(row.outputs?.links) ? row.outputs.links : [];
  const products = new Map<string,string>();
  for (const item of links) {
    if (typeof item?.text !== 'string' || !hasComparableProductName(item.text,terms)) continue;
    const url = publicUrl(item.url);
    if (url?.startsWith('https:') && productChannel(url) === 'Boyner' && /-p-\d+\/?$/.test(new URL(url).pathname)) products.set(canonicalUrl(url),url);
  }
  const attempt: SourceAttempt = { source:'Boyner · publisher best-seller collection', fields:['rank'],
    status:read.status !== 'rows' ? read.status : !row ? 'request-failed' : !links.length ? 'unparsed' :
      products.size ? 'demand-unverified' : 'no-comparable-offers', rows:links.length,offers:products.size };
  return { urls:[...products.values()].slice(0,6), attempt };
}

export function readBoynerPublisherOffer(link: string, row: BoynerPage): WeeklyObservation | null {
  const requested = publicUrl(link);
  const returned = publicUrl(row?.final_url);
  if (!requested || !returned || row.status !== 'success' || row.response_status !== 200 ||
    productChannel(returned) !== 'Boyner' || canonicalUrl(requested) !== canonicalUrl(returned) ||
    !Array.isArray(row.outputs?.json_ld)) return null;
  const url = new URL(returned);
  const seller = url.searchParams.get('magaza');
  if (seller && seller !== 'boyner') return null;
  const declarations = row.outputs.json_ld.slice(0, 12).flatMap(fragment => {
    if (!fragment || typeof fragment !== 'object') return [];
    const graph = (fragment as { '@graph'?: unknown[] })['@graph'];
    return Array.isArray(graph) ? graph : [fragment];
  });
  const fragments = declarations.filter(fragment => fragment && typeof fragment === 'object' &&
    (fragment as { '@type'?: string; offers?: unknown })['@type'] === 'Product' && (fragment as { offers?: unknown }).offers);
  const scripts = fragments.map(fragment =>
    `<script type="application/ld+json">${JSON.stringify(fragment).replaceAll('<','\\u003c')}</script>`).join('');
  const offer = readWeeklyProduct(scripts,url);
  return offer?.currency === 'TRY' && offer.price !== null ? offer : null;
}

export async function recoverBoynerOffers(links: string[], budget: ReportBudget, signal: AbortSignal,
  note?: (attempt: SourceAttempt) => void) {
  const candidates = [...new Set(links.flatMap(link => {
    const safe = publicUrl(link);
    return safe?.startsWith('https:') && productChannel(safe) === 'Boyner' && /-p-\d+\/?$/.test(new URL(safe).pathname) ? [safe] : [];
  }))].slice(0, 2);
  if (!candidates.length) return [];
  const read = await readCappedActor(boynerBrowser,{
    urls:candidates,basic:'true',js:'auto',stealth:'false',outputs:['json_ld'],runtime_budget_ms:37000,
  },0.071,budget,signal,43);
  const rows = read.rows as BoynerPage[];
  const offers = rows.flatMap(row => {
    const link = candidates.find(candidate => canonicalUrl(candidate) === canonicalUrl(row?.url));
    const offer = link && readBoynerPublisherOffer(link,row);
    return offer ? [offer] : [];
  });
  const status = offers.length ? 'demand-unverified' : read.status !== 'rows' ? read.status :
    rows.some(row => row?.status === 'success') ? 'unparsed' : 'request-failed';
  note?.({ source:boynerBrowser,status,rows:rows.length,offers:offers.length });
  return offers;
}
