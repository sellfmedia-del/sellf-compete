import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { canonicalUrl } from './arena-data';
import type { SourceAttempt } from './channel-report-evidence';
import { feedbackFromReviews } from './competition-evidence';
import { publicUrl } from './input-validation';
import { readCappedActor, type ActorRead, type ReportBudget } from './report-budget';
import type { WeeklyObservation } from './weekly-competition';

const actor = 'shelvick~smart-page-fetcher';
const cap = 0.071;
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

export async function enrichHepsiburadaReviews(offers: WeeklyObservation[], links: string[], budget: ReportBudget,
  signal: AbortSignal, attempts: SourceAttempt[]) {
  const selected = [...new Set([...links,...offers.filter(item => !item.feedback?.positive || !item.feedback.negative).map(item => item.url)])]
    .filter(link => hepsiburadaUrl(link) && !new URL(link).search).slice(0,4);
  if (!selected.length) return offers;
  const domains = selected.flatMap(link => {
    const url = reviewAddress(link);
    return url ? [{ link,url }] : [];
  });
  const readHtml = (urls: string[]) => readCappedActor(actor,{
    urls,basic:'true',js:'auto',stealth:'false',outputs:['cleaned_html'],runtime_budget_ms:34000,
  },cap,budget,signal,37);

  const families = selected.filter(link => /-pm-HBC[A-Z0-9]+\/?$/i.test(new URL(link).pathname)).slice(0,2);
  if (!domains.length && families.length && budget.remaining >= cap * 2) {
    const directory = await readHtml(families);
    for (const row of directory.rows as Page[]) {
      const link = families.find(item => canonicalUrl(item) === canonicalUrl(row?.url));
      const url = link && publishedReviewAddress(row,link);
      if (link && url) domains.push({ link,url });
    }
    attempts.push({ source:'Hepsiburada · publisher review links',status:resultStatus(directory,domains.length),
      rows:directory.rows.length,offers:domains.length });
  }
  if (!domains.length || signal.aborted) return offers;

  const targets = domains.flatMap(({link,url}) => ['asc','desc'].map(order => {
    const page = new URL(url.href);
    page.searchParams.set('sirala','star,' + order);
    page.searchParams.set('sayfa','1');
    return { link,url:page.href };
  }));
  const read = await readHtml([...new Set(targets.map(target => target.url))]);
  const feedback = new Map(domains.map(({link}) => {
    const ranked = targets.filter(target => target.link === link);
    const reviews = (read.rows as Page[]).flatMap(row => {
      const requested = ranked.find(target => canonicalUrl(target.url) === canonicalUrl(row?.url));
      return requested ? readHepsiburadaReviews(row,requested.url) : [];
    });
    const sample = feedbackFromReviews(reviews);
    return [canonicalUrl(link),{ ...sample, ...(sample.negative ? { focusedLowRatings:true } : {}) }] as const;
  }));
  const verified = [...feedback.values()].filter(sample => sample.sampled).length;
  attempts.push({ source:actor + ' · Hepsiburada publisher reviews',status:resultStatus(read,verified),
    rows:read.rows.length,offers:verified,...(read.httpStatus ? {httpStatus:read.httpStatus} : {}) });
  return offers.map(offer => {
    const sample = feedback.get(canonicalUrl(offer.url));
    if (!sample?.sampled || offer.feedback && (offer.feedback.positive && !sample.positive ||
      offer.feedback.negative && !sample.negative || offer.feedback.sampled > sample.sampled && !sample.focusedLowRatings)) return offer;
    return { ...offer,feedback:sample,themes:sample.topics.map(topic => topic.topic) };
  });
}
