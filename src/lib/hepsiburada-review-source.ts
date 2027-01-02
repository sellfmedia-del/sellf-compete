import type { SupabaseClient } from '@supabase/supabase-js';
import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { canonicalUrl } from './arena-data';
import type { SourceAttempt } from './channel-report-evidence';
import { feedbackFromReviews, type DemandEvidence, type Feedback } from './competition-evidence';
import { publicUrl } from './input-validation';
import { readCappedActor, type ActorRead, type ReportBudget } from './report-budget';
import { competitionDay, type WeeklyObservation } from './weekly-competition';
import { adminClient } from './server-access';

const actor = 'shelvick~smart-page-fetcher';
const cap = 0.071;
export const HEPSIBURADA_WEEKLY_BATCH_CENTS = 15;
const maxHtml = 450_000;

type Page = {
  url?: string;
  final_url?: string;
  status?: string;
  response_status?: number;
  outputs?: { cleaned_html?: string };
};

function hepsiburadaUrl(value: unknown) {
  const href = publicUrl(value);
  if (!href?.startsWith('https:')) return undefined;
  const url = new URL(href);
  return ['hepsiburada.com','www.hepsiburada.com'].includes(url.hostname) && !url.port ? url : undefined;
}

function children(node: Html.ParentNode) {
  return node.childNodes.filter((child): child is Html.Element => 'tagName' in child);
}

function descendants(node: Html.ParentNode, predicate: (element: Html.Element) => boolean) {
  const pending = children(node).reverse();
  const found: Html.Element[] = [];
  while (pending.length) {
    const element = pending.pop()!;
    if (predicate(element)) found.push(element);
    const nested = children(element);
    for (let index = nested.length - 1; index >= 0; index--) pending.push(nested[index]);
  }
  return found;
}

function attribute(node: Html.Element, name: string) {
  return node.attrs.find(attr => attr.name === name)?.value ?? '';
}

function classes(node: Html.Element) {
  return attribute(node,'class').split(/\s+/);
}

function reviewAddress(link: string) {
  const url = hepsiburadaUrl(link);
  // A "pm" URL identifies a product family. Only a "p" URL identifies the SKU reviewed on this page.
  if (!url || !/\/[^/]+-p-HBCV[A-Z0-9]+\/?$/i.test(url.pathname) || url.search) return undefined;
  url.pathname = url.pathname.replace(/\/$/, '') + '-yorumlari';
  return url;
}

function readExactPublisherPage(row: Page, requested: string) {
  const source = hepsiburadaUrl(requested);
  const returned = hepsiburadaUrl(row.final_url);
  const original = hepsiburadaUrl(row.url);
  if (!source || !returned || !original || row.status !== 'success' || row.response_status !== 200 ||
    canonicalUrl(original.href) !== canonicalUrl(source.href) || canonicalUrl(returned.href) !== canonicalUrl(source.href) ||
    typeof row.outputs?.cleaned_html !== 'string' || row.outputs.cleaned_html.length > maxHtml) return undefined;
  return parseFragment(row.outputs.cleaned_html);
}

function publishedReviewAddress(row: Page, product: string) {
  const listing = hepsiburadaUrl(product);
  const family = listing?.pathname.match(/^(\/[^/]+)-pm-HBC[A-Z0-9]+\/?$/i)?.[1];
  const page = family && readExactPublisherPage(row,product);
  if (!listing || !family || !page) return undefined;
  const links = descendants(page,element => element.tagName === 'a' && attribute(element,'href').includes('-yorumlari'));
  const targets = new Set(links.flatMap(element => {
    const href = attribute(element,'href');
    try {
      const url = hepsiburadaUrl(new URL(href,listing).href);
      if (!url || url.search || !url.pathname.startsWith(family + '-p-') ||
        !/\/[^/]+-p-HBCV[A-Z0-9]+-yorumlari\/?$/i.test(url.pathname)) return [];
      return [url.origin + url.pathname.replace(/\/$/, '')];
    } catch { return []; }
  }));
  return targets.size === 1 ? new URL([...targets][0]) : undefined;
}

function printableText(node: Html.ParentNode) {
  const text: string[] = [];
  const pending = [...node.childNodes].reverse();
  while (pending.length) {
    const child = pending.pop()!;
    if ('value' in child) text.push(child.value);
    if ('tagName' in child && !['script','style'].includes(child.tagName)) {
      for (let index = child.childNodes.length - 1; index >= 0; index--) pending.push(child.childNodes[index]);
    }
  }
  return text.join(' ');
}

export function readHepsiburadaReviews(row: Page, requested: string) {
  const url = hepsiburadaUrl(requested);
  if (!url || !/\/[^/]+-p-HBCV[A-Z0-9]+-yorumlari\/?$/i.test(url.pathname)) return [];
  const order = url.searchParams.get('sirala');
  const content = readExactPublisherPage(row,requested);
  if (!content) return [];
  const lists = descendants(content,element => classes(element).includes('paginationContentHolder'));
  if (lists.length !== 1) return [];
  return children(lists[0]).slice(0,12).flatMap(card => {
    if (!classes(card).some(name => name.startsWith('hermes-ReviewCard-module-'))) return [];
    const stars = descendants(card,element => classes(element).some(name => name === 'star' || name === 'outlinedStar'));
    const rating = stars.filter(element => classes(element).includes('star')).length;
    if (stars.length !== 5 || rating < 1 || order === 'star,asc' && rating > 2 || order === 'star,desc' && rating < 4) return [];
    const comments = descendants(card,element => element.tagName === 'span' && /(?:^|;)\s*text-align:\s*start\b/.test(attribute(element,'style')));
    if (comments.length !== 1) return [];
    const text = printableText(comments[0]).replace(/\s+/g,' ').trim().slice(0,1500);
    return text.length >= 6 ? [{ text,rating }] : [];
  });
}

function resultStatus(read: ActorRead, matches: number) {
  if (read.status !== 'rows') return read.status;
  if (matches) return 'verified' as const;
  const rows = read.rows as Page[];
  return rows.some(row => row?.status === 'success') ? 'unparsed' as const : 'request-failed' as const;
}

type ReviewEvidence = { reviewUrl: string; observedAt: string; feedback: Feedback };
type ReviewEvidenceIndex = Map<string,ReviewEvidence>;

export type SharedHepsiburadaRead = {
  evidence: ReviewEvidenceIndex; attempts: SourceAttempt[];
  category?: { url: string; ranks: Map<string,DemandEvidence> };
};

export function hepsiburadaListing(value: unknown) {
  const url = hepsiburadaUrl(value);
  return url && !url.search && /\/[^/]+-p(?:-HBCV|m-HBC)[A-Z0-9]+\/?$/i.test(url.pathname) ? url.href : undefined;
}

export function hepsiburadaSalesCategory(value: unknown) {
  const url = hepsiburadaUrl(value);
  if (!url || !/^\/[^/]+-c-\d+\/?$/.test(url.pathname) || url.hash ||
    [...url.searchParams.keys()].some(key => !['filtreler','siralama','sayfa'].includes(key)) ||
    url.searchParams.getAll('filtreler').length > 1 || (url.searchParams.get('sayfa') ?? '1') !== '1') return undefined;
  url.hostname = 'www.hepsiburada.com';
  url.pathname = url.pathname.replace(/\/$/, '');
  url.searchParams.delete('sayfa');
  url.searchParams.set('siralama','coksatan');
  url.searchParams.sort();
  return url.href;
}

function salesListingId(value: string) {
  const listing = hepsiburadaListing(value);
  return listing && new URL(listing).pathname.match(/-p(m)?-(HBC[A-Z0-9]+)\/?$/i)?.slice(1).join(':').toUpperCase();
}

export function readHepsiburadaSalesRanks(row: Page, requested: string) {
  const category = hepsiburadaSalesCategory(requested);
  const content = category && new URL(requested).searchParams.get('siralama') === 'coksatan' && readExactPublisherPage(row,category);
  const ranks = new Map<string,DemandEvidence>();
  if (!category || !content) return ranks;
  const sort = descendants(content,element => element.tagName === 'span' &&
    classes(element).some(name => name.startsWith('horizontalSortingBar-')) && printableText(element).trim() === 'Çok satanlar');
  const headings = descendants(content,element => element.tagName === 'h1' && !!printableText(element).trim());
  if (sort.length !== 1 || headings.length !== 1) return ranks;
  const scope = printableText(headings[0]).trim().slice(0,160) + ' · Hepsiburada best-selling sort';
  const cards = descendants(content,element => element.tagName === 'li' && /^i\d+$/.test(attribute(element,'id')) &&
    classes(element).some(name => name.startsWith('productListContent-'))).slice(0,30);
  for (const [index,card] of cards.entries()) {
    if (attribute(card,'id') !== 'i' + index) return new Map<string,DemandEvidence>();
    if (/\b(?:sponsorlu|reklam)\b/i.test(printableText(card))) continue;
    const links = descendants(card,element => element.tagName === 'a' &&
      classes(element).some(name => name.startsWith('productCardLink-module_productCardLink')));
    const ids = [...new Set(links.flatMap(link => {
      const href = attribute(link,'href');
      if (!/^\/[^/]/.test(href)) return [];
      return salesListingId(new URL(href,category).href) ?? [];
    }))];
    if (ids.length === 1 && !ranks.has(ids[0])) ranks.set(ids[0],{
      kind:'rank',metric:'bestselling',position:index + 1,scope,url:category,
    });
  }
  return ranks;
}

function ranksFromRead(read: ActorRead, url: string) {
  const row = (read.rows as Page[]).find(item => canonicalUrl(item?.url) === canonicalUrl(url));
  return row ? readHepsiburadaSalesRanks(row,url) : new Map<string,DemandEvidence>();
}

export function joinHepsiburadaRanks(offers: WeeklyObservation[], ranks: Map<string,DemandEvidence>) {
  let found = 0;
  const matched = offers.map(offer => {
    const id = salesListingId(offer.url);
    const rank = id && ranks.get(id);
    if (!rank) return offer;
    found++;
    return { ...offer,demand:[...(offer.demand ?? []),rank] };
  });
  return { matched,found };
}

export async function attachHepsiburadaRanks(offers: WeeklyObservation[], url: string, budget: ReportBudget,
  signal: AbortSignal, attempts: SourceAttempt[]) {
  const read = await readCappedActor(actor,{
    urls:[url],basic:'true',js:'auto',stealth:'false',outputs:['cleaned_html'],runtime_budget_ms:33000,
  },cap,budget,signal,36);
  const ranks = ranksFromRead(read,url);
  const { matched,found } = joinHepsiburadaRanks(offers,ranks);
  attempts.push({source:actor + ' · Hepsiburada best sellers',fields:['rank'],status:found ? 'verified' :
    ranks.size ? 'no-comparable-offers' : resultStatus(read,0),rows:read.rows.length,offers:found,
    ...(read.httpStatus ? {httpStatus:read.httpStatus} : {})});
  return matched;
}

function usableFeedback(value: unknown): value is Feedback {
  if (!value || typeof value !== 'object') return false;
  const { sampled,positive,negative,topics } = value as Feedback;
  return [sampled,positive,negative].every(count => Number.isInteger(count) && count > 0) &&
    sampled <= 40 && positive + negative <= sampled && Array.isArray(topics) &&
    topics.every(item => typeof item?.topic === 'string' && Number.isInteger(item.positive) && Number.isInteger(item.negative));
}

function reviewDb() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return adminClient();
}

async function loadReviews(links: string[], observedAt: Date, db?: SupabaseClient): Promise<ReviewEvidenceIndex> {
  if (!db || !links.length) return new Map();
  const since = new Date(observedAt.getTime() - 12 * 3_600_000).toISOString();
  const { data, error } = await db.from('compete_hepsiburada_review_observations')
    .select('listing_key,review_url,observed_at,feedback').in('listing_key',links.map(canonicalUrl))
    .gte('observed_at',since).lte('observed_at',observedAt.toISOString()).abortSignal(AbortSignal.timeout(2500));
  if (error || !data) return new Map();
  return new Map(data.flatMap(row => {
    const day = competitionDay(Date.parse(row.observed_at));
    const url = hepsiburadaUrl(row.review_url);
    const listing = hepsiburadaUrl('https://' + row.listing_key);
    const family = listing?.pathname.match(/^(\/[^/]+)-pm-HBC[A-Z0-9]+$/i)?.[1];
    const matchesListing = url && listing && (family ? url.pathname.startsWith(family + '-p-') :
      url.pathname === listing.pathname + '-yorumlari');
    return matchesListing && !url.search && /-p-HBCV[A-Z0-9]+-yorumlari$/i.test(url.pathname) &&
      day === competitionDay(observedAt.getTime()) && usableFeedback(row.feedback) ?
      [[row.listing_key,{ reviewUrl:url.href,observedAt:row.observed_at,feedback:row.feedback }]] : [];
  }));
}

async function recordReviews(evidence: ReviewEvidenceIndex, db?: SupabaseClient) {
  if (!db) return;
  await Promise.all([...evidence.entries()].filter(([,item]) => usableFeedback(item.feedback)).map(([key,item]) =>
    db.rpc('compete_store_hepsiburada_reviews', {
      p_key:key,p_review_url:item.reviewUrl,p_observed_at:item.observedAt,p_feedback:item.feedback,
    }).abortSignal(AbortSignal.timeout(2500))));
}

function uniqueListings(links: string[]) {
  return [...new Map(links.flatMap(link => {
    const listing = hepsiburadaListing(link);
    return listing ? [[canonicalUrl(listing),listing] as const] : [];
  })).values()];
}

export async function collectHepsiburadaReviewBatch(links: string[], budget: ReportBudget,
  signal: AbortSignal, db: SupabaseClient | undefined = reviewDb(), authorizeBatch?: (cents: number) => Promise<SourceAttempt['status'] | null>,
  rankUrl?: string, audit = false):
  Promise<SharedHepsiburadaRead> {
  const weekly = !!authorizeBatch;
  const observedAt = new Date();
  const selected = uniqueListings(links).slice(0,weekly ? 2 : 4);
  const attempts: SourceAttempt[] = [];
  const evidence = await loadReviews(selected,observedAt,db);
  const category = weekly ? hepsiburadaSalesCategory(rankUrl) : undefined;
  let rankResult: SharedHepsiburadaRead['category'];
  const missing = selected.filter(link => !evidence.has(canonicalUrl(link)));
  const domains = missing.flatMap(link => {
    const url = reviewAddress(link);
    return url ? [{ link,url }] : [];
  });
  const readHtml = (urls: string[]) => readCappedActor(actor,{
    urls,basic:'true',js:'auto',stealth:'false',outputs:['cleaned_html'],runtime_budget_ms:weekly ? 30000 : 34000,
  },cap,budget,signal,weekly ? 29 : 37);
  const captureRanks = (read: ActorRead) => {
    if (!category || rankResult) return;
    const ranks = ranksFromRead(read,category);
    rankResult = { url:category,ranks };
    attempts.push({source:actor + ' · Hepsiburada best sellers',fields:['rank'],status:resultStatus(read,ranks.size),
      rows:read.rows.length,offers:ranks.size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  };

  const families = missing.filter(link => /-pm-HBC[A-Z0-9]+\/?$/i.test(new URL(link).pathname)).slice(0,2);
  if (authorizeBatch && (domains.length || families.length || category) && !signal.aborted) {
    const blocked = await authorizeBatch(families.length ? HEPSIBURADA_WEEKLY_BATCH_CENTS : 8);
    if (blocked) return {evidence,attempts:[{source:'Hepsiburada · shared publisher reviews',fields:['positive-reviews','critical-reviews'],status:blocked,rows:0,offers:0}]};
  }
  if ((!domains.length || weekly) && families.length && budget.remaining >= cap * 2 && !signal.aborted) {
    const directory = await readHtml(category ? [...families,category] : families);
    captureRanks(directory);
    for (const row of directory.rows as Page[]) {
      const link = families.find(item => canonicalUrl(item) === canonicalUrl(row?.url));
      const url = link && publishedReviewAddress(row,link);
      if (link && url) domains.push({ link,url });
    }
    attempts.push({ source:'Hepsiburada · publisher review links',fields:['positive-reviews','critical-reviews'],status:resultStatus(directory,domains.length),
      rows:directory.rows.length,offers:domains.length });
  }
  if (signal.aborted || !domains.length && (!category || rankResult)) return { evidence,attempts,category:rankResult };

  const targets = domains.flatMap(({link,url}) => ['asc','desc'].map(order => {
    const page = new URL(url.href);
    page.searchParams.set('sirala','star,' + order);
    page.searchParams.set('sayfa','1');
    return { link,url:page.href };
  }));
  const read = await readHtml([...new Set([...targets.map(target => target.url), ...(category && !rankResult ? [category] : [])])]);
  captureRanks(read);
  const freshlyRead: ReviewEvidenceIndex = new Map();
  for (const {link,url} of domains) {
    const ranked = targets.filter(target => target.link === link);
    const reviews = (read.rows as Page[]).flatMap(row => {
      const requested = ranked.find(target => canonicalUrl(target.url) === canonicalUrl(row?.url));
      return requested ? readHepsiburadaReviews(row,requested.url) : [];
    });
    const sample = feedbackFromReviews(reviews,audit);
    if (sample.sampled) freshlyRead.set(canonicalUrl(link),{
      reviewUrl:url.href,observedAt:observedAt.toISOString(),
      feedback:{ ...sample, ...(sample.negative ? { focusedLowRatings:true } : {}) },
    });
  }
  if (targets.length) attempts.push({ source:actor + ' · Hepsiburada publisher reviews',fields:['positive-reviews','critical-reviews'],status:resultStatus(read,freshlyRead.size),
    rows:read.rows.length,offers:freshlyRead.size,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  if (audit) {
    const aggregate = new Map([...freshlyRead].map(([key,item]) => {
      const feedback = {...item.feedback};
      delete feedback.examples;
      return [key,{...item,feedback}] as const;
    }));
    await recordReviews(aggregate,db);
  } else await recordReviews(freshlyRead,db);
  for (const [key,item] of freshlyRead) evidence.set(key,item);
  return { evidence,attempts,category:rankResult };
}

export async function enrichHepsiburadaReviews(offers: WeeklyObservation[], links: string[], budget: ReportBudget,
  signal: AbortSignal, attempts: SourceAttempt[], weekly = false, shared?: Promise<SharedHepsiburadaRead>, audit = false) {
  const selected = uniqueListings([...links,...offers.filter(item => !item.feedback?.positive || !item.feedback.negative).map(item => item.url)]);
  if (!selected.length) return offers;
  const allowed = new Set(selected.map(canonicalUrl));
  const db = reviewDb();
  const now = new Date();
  const result = weekly ? { evidence:await loadReviews(selected,now,db),attempts:[] } :
    await collectHepsiburadaReviewBatch(selected,budget,signal,db,undefined,undefined,audit);
  attempts.push(...result.attempts);
  const pooled = await shared;
  let sharedMatches = 0;
  for (const [key,item] of pooled?.evidence ?? []) {
    if (!allowed.has(key)) continue;
    const existing = result.evidence.get(key);
    if (!existing || !usableFeedback(existing.feedback) || usableFeedback(item.feedback)) result.evidence.set(key,item);
    sharedMatches++;
  }
  const fallback = result.evidence.size;
  if (weekly) {
    const reviewAttempts = pooled?.attempts.filter(attempt => attempt.source !== actor + ' · Hepsiburada best sellers') ?? [];
    if (sharedMatches) attempts.push(...reviewAttempts.map(attempt => ({ ...attempt,offers:Math.min(sharedMatches,attempt.offers) })));
    else if (!fallback) attempts.push(...reviewAttempts.filter(attempt => attempt.status !== 'verified'));
    attempts.push({source:'Hepsiburada · shared publisher reviews',
      status:fallback ? 'verified' : 'no-comparable-offers',rows:fallback,offers:fallback});
  }
  return offers.map(offer => {
    const sample = result.evidence.get(canonicalUrl(offer.url))?.feedback;
    if (!sample?.sampled || offer.feedback && (offer.feedback.positive && !sample.positive ||
      offer.feedback.negative && !sample.negative || offer.feedback.sampled > sample.sampled && !sample.focusedLowRatings)) return offer;
    return { ...offer,feedback:sample,themes:sample.topics.map(topic => topic.topic) };
  });
}
