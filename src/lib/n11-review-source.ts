import type { SourceAttempt } from './channel-report-evidence';
import { feedbackFromReviews, normalizedText, productChannel } from './competition-evidence';
import { publicUrl } from './input-validation';
import { readCappedActor, ReportBudget } from './report-budget';
import type { WeeklyObservation } from './weekly-competition';

const actor = 'apify~playwright-scraper';
const reviewSampleReservation = 0.035;

const readPublisherReviews = String.raw`
async function pageFunction(context) {
  const {page,request,skipLinks}=context;
  skipLinks();
  const title=await page.locator('.review-mini-product-card-details-title').textContent({timeout:7000});
  const menu=page.locator('.sort-button');
  const sample=()=>page.locator('.review-card').evaluateAll(cards=>cards.slice(0,8).map(card=>{
    const widths=[...card.querySelectorAll('.stars-rating__star svg rect')].map(rect=>Number(rect.getAttribute('width')));
    const text=card.querySelector('.card-detail__contents')?.textContent?.trim().slice(0,600);
    return {stars:widths.length===5?widths.filter(x=>x>=10).length:null,text};
  }).filter(row=>row.text&&row.stars));
  const initial=await sample();
  await menu.click({timeout:5000});
  await page.getByText('Olumsuz Yorumlar',{exact:true}).click({timeout:5000});
  await page.waitForFunction(()=>[...document.querySelectorAll('.review-card')].some(card=>{
    const widths=[...card.querySelectorAll('.stars-rating__star svg rect')].map(x=>Number(x.getAttribute('width')));
    const rating=widths.filter(x=>x>=10).length;
    return widths.length===5&&rating>=1&&rating<=2;
  }),undefined,{timeout:7500}).catch(()=>{});
  return {url:request.url,finalUrl:page.url(),title,sort:await menu.textContent(),favorable:initial.filter(row=>row.stars>=4),
    critical:(await sample()).filter(row=>row.stars<=2)};
}
`;

export function n11ReviewPage(raw: string) {
  const safe = publicUrl(raw);
  if (!safe?.startsWith('https:') || productChannel(safe) !== 'n11') return;
  const url = new URL(safe);
  const product = url.pathname.match(/^(\/urun\/[a-z\d-]+-\d+)(?:-yorumlari)?\/?$/i);
  if (!product || url.port) return;
  return `https://www.n11.com${product[1]}-yorumlari`;
}

type ReviewSample = { text?: unknown; stars?: unknown };
type ReviewPage = { url?: string; finalUrl?: string; title?: string; sort?: string; favorable?: ReviewSample[];
  critical?: ReviewSample[]; '#error'?: boolean; '#debug'?: { statusCode?: number } };

export function parseN11ReviewSamples(rows: unknown[], product: Pick<WeeklyObservation,'name'|'url'>, audit = false) {
  const expected = n11ReviewPage(product.url);
  const titleKey = (title: string) => normalizedText(title).replace(/[^a-z0-9]/g,'');
  const pages = rows.filter((row): row is ReviewPage => !!row && typeof row === 'object');
  const page = expected && pages.find(row => row['#error'] !== true && row['#debug']?.statusCode === 200 &&
    row.url === expected && row.finalUrl === expected && typeof row.title === 'string' &&
    titleKey(row.title) === titleKey(product.name));
  if (!page) return { result:pages.some(row => row['#error'] === true || (row['#debug']?.statusCode ?? 0) >= 400)
    ? 'request-failed' as const : 'identity-unverified' as const };
  const polarity = (items: unknown, low: boolean) => (Array.isArray(items) ? (items as ReviewSample[]).slice(0,8) : [])
    .flatMap(item => item && typeof item.text === 'string' && typeof item.stars === 'number' &&
      Number.isInteger(item.stars) && (low ? item.stars >= 1 && item.stars <= 2 : item.stars >= 4 && item.stars <= 5)
      ? [{ text:item.text.slice(0,600),rating:item.stars }] : []);
  const critical = normalizedText(page.sort ?? '').trim() === 'olumsuz yorumlar' ? polarity(page.critical,true) : [];
  const feedback = feedbackFromReviews([...polarity(page.favorable,false),...critical],audit);
  return { result:'read' as const, feedback:{...feedback,...(feedback.negative ? {focusedLowRatings:true} : {})} };
}

export async function sampleN11ReviewPage(url: string, budget: ReportBudget, signal: AbortSignal) {
  // This Actor bills platform usage. Limit one page, a single 1 GB worker and 22 seconds.
  // Use the standard shared datacenter proxy and skip nonessential asset types.
  return readCappedActor(actor,{
    startUrls:[{url}],pageFunction:readPublisherReviews,proxyConfiguration:{useApifyProxy:true},respectRobotsTxtFile:true,
    maxPagesPerCrawl:1,maxCrawlingDepth:0,maxConcurrency:1,maxRequestRetries:0,pageFunctionTimeoutSecs:19,
    navigationTimeoutSecs:12,downloadMedia:false,
  },reviewSampleReservation,budget,signal,22,1024);
}

export function attachN11ReviewPage(offer: WeeklyObservation, rows: unknown[], status: SourceAttempt['status'], attempts: SourceAttempt[], audit = false) {
  const parsed = status === 'verified' ? parseN11ReviewSamples(rows,offer,audit) : undefined;
  for (const [field,count] of [['positive-reviews',parsed?.feedback?.positive],['critical-reviews',parsed?.feedback?.negative]] as const) {
    attempts.push({source:'n11 · exact publisher review page',fields:[field],rows:rows.length,offers:count ? 1 : 0,
      status:count ? 'verified' : parsed?.result === 'read' ? 'empty' : parsed?.result ?? status});
  }
  const feedback = parsed?.feedback;
  if (!feedback?.sampled || offer.feedback?.focusedLowRatings && !feedback.negative ||
    offer.feedback?.positive && !feedback.positive || offer.feedback?.sampled && offer.feedback.sampled > feedback.sampled) return offer;
  return {...offer,feedback,themes:feedback.topics.map(topic => topic.topic)};
}
