import { auditPriorityOrder, type AuditObjectiveSelection } from './audit-objectives';
import { canonicalUrl } from './arena-data';
import { auditRecord } from './audit-product-content';
import type { TrafficCheck } from './audit-insights';
import type { ChannelSelection } from './channel-selection';
import { normalizedText, productChannel } from './competition-evidence';
import { readTrendyolListings, trendyolCompetitionProductId } from './marketplace-competition-source';
import { readCappedActor, type ReportBudget } from './report-budget';
import { observeWeeklyProduct } from './weekly-product-source';
import type { AuditMarketFocus } from './quick-audit';
import { competitionDay, type WeeklyObservation } from './weekly-competition';

const MAX_AUDIT_TRAFFIC_DOMAINS = 6;
export const AUDIT_TRAFFIC_USD = 0.025;
const AUDIT_TRENDYOL_CONTENT_USD = 0.009;

export function auditDomain(url: string) {
  return new URL(url).hostname.toLowerCase().replace(/^www\./,'');
}

export function readAuditTraffic(domains: string[], rows: unknown[], now: Date): TrafficCheck[] {
  const lastCompletedMonth = now.toISOString().slice(0,7);
  return domains.map(domain => {
    const row = rows.map(auditRecord).find(row => row.domain === domain);
    if (row?.status !== 'ok') return {domain,status:row?.status === 'no_data' ? 'unverified' : 'request-failed'};
    const months = Array.isArray(row.monthlyVisits) ? row.monthlyVisits.map(auditRecord) : [];
    const latest = months.flatMap(month => typeof month.date === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(month.date) &&
      month.date.slice(0,7) < lastCompletedMonth && typeof month.visits === 'number' && Number.isSafeInteger(month.visits) && month.visits > 0 &&
      now.getTime() - Date.parse(month.date) <= 186 * 86_400_000 ? [{date:month.date,visits:month.visits}] : [])
      .sort((left,right) => right.date.localeCompare(left.date))[0];
    if (!latest || typeof row.dataCapturedAt !== 'string' || !Number.isFinite(Date.parse(row.dataCapturedAt)) ||
      competitionDay(Date.parse(row.dataCapturedAt)) !== competitionDay(now.getTime())) return {domain,status:'unverified'};
    return {domain,status:'estimated',estimate:{domain,visits:latest.visits,month:latest.date.slice(0,7),
      url:`https://www.similarweb.com/website/${domain}/`,observedAt:row.dataCapturedAt}};
  });
}

async function collectAuditTraffic(domains: string[], budget: ReportBudget, signal: AbortSignal, now: Date): Promise<TrafficCheck[]> {
  if (!domains.length) return [];
  const read = await readCappedActor('fetch_cat~similarweb-traffic-scraper',{
    domains,maxRetries:1,requestTimeoutSecs:7,maxRunSeconds:35,autoResidentialFallback:false,
    proxyConfiguration:{useApifyProxy:false},
  },AUDIT_TRAFFIC_USD,budget,signal,42);
  if (read.status === 'rows' || read.status === 'empty') return readAuditTraffic(domains,read.rows,now);
  return domains.map(domain => ({domain,status:read.status === 'budget' ? 'budget' : 'request-failed'}));
}

function trafficDomains(items: WeeklyObservation[], channels: string[]) {
  const byChannel = channels.map(channel => {
    const domains = items.filter(item => productChannel(item.url).toLowerCase().replaceAll(' ','-') === channel)
      .map(item => auditDomain(item.url));
    return [...new Set(domains)];
  });
  return [...new Set([...byChannel.flatMap(domains => domains.slice(0,1)),...byChannel.flatMap(domains => domains.slice(1))])];
}

export async function enrichQuickAudit(own: WeeklyObservation[], rivals: WeeklyObservation[], offers: WeeklyObservation[],
  budget: ReportBudget, observedAt: Date, focus: AuditMarketFocus, selection: ChannelSelection, objectiveSelection?: AuditObjectiveSelection) {
  if (focus !== 'competition') return {own,rivals,offers,traffic:[],contentBudget:false,contentReadFailed:false};
  const channels = auditPriorityOrder(selection.channels,objectiveSelection);
  const key = (offer: WeeklyObservation) => productChannel(offer.url).toLowerCase().replaceAll(' ','-');
  const selected = [...new Map([...own,...rivals].map(offer => [canonicalUrl(offer.url),offer])).values()]
    .filter(offer => channels.includes(key(offer)))
    .sort((left,right) => objectiveSelection ? channels.indexOf(key(left))-channels.indexOf(key(right)) : 0);
  const domains = trafficDomains([...selected,...offers],channels);
  const skippedTraffic = domains.slice(MAX_AUDIT_TRAFFIC_DOMAINS).map(domain => ({domain,status:'not-checked' as const}));
  const signal = AbortSignal.timeout(46_000);
  const lookupTraffic = () => collectAuditTraffic(domains.slice(0,MAX_AUDIT_TRAFFIC_DOMAINS),budget,signal,observedAt);
  const trafficFirst = !objectiveSelection || ['visibility','market-entry'].includes(objectiveSelection.objective);
  const earlyTraffic = trafficFirst ? lookupTraffic() : undefined;
  const trend = selected.filter(offer => !offer.auditContent?.description && trendyolCompetitionProductId(offer.url)).slice(0,12);
  const trendRead = trend.length ? readCappedActor('scrapersdelight~trendyol-scraper',{
    productIds:trend.flatMap(offer => trendyolCompetitionProductId(offer.url) ?? []),
    includeDetails:true,includeReviews:false,maxResults:trend.length,
  },AUDIT_TRENDYOL_CONTENT_USD,budget,signal,26) : undefined;
  const traffic = earlyTraffic ?? lookupTraffic();
  const direct = selected.filter(offer => !offer.auditContent?.description && !trendyolCompetitionProductId(offer.url)).slice(0,12);
  const reads = Promise.all(direct.map(async offer => {
    const page = await observeWeeklyProduct(offer.url,AbortSignal.timeout(9_000),undefined,undefined,true);
    return page && canonicalUrl(page.url) === canonicalUrl(offer.url) && normalizedText(page.name) === normalizedText(offer.name) ? page : null;
  }));
  const read = await trendRead;
  const verified = readTrendyolListings(read?.rows,undefined,true)
    .filter(offer => offer.collectedAt && competitionDay(Date.parse(offer.collectedAt)) === competitionDay(observedAt.getTime()));
  const pages = new Map([...verified,...(await reads).flatMap(item => item ?? [])].map(offer => [canonicalUrl(offer.url),offer]));
  const apply = (offer: WeeklyObservation) => {
    const page = pages.get(canonicalUrl(offer.url));
    if (!page) return offer;
    return {...offer,auditContent:page.auditContent ?? offer.auditContent,
      listingTraffic:page.listingTraffic ?? offer.listingTraffic,feedback:offer.feedback ?? page.feedback};
  };
  return {
    own:own.map(apply),rivals:rivals.map(apply),offers:offers.map(apply),traffic:[...await traffic,...skippedTraffic],
    contentBudget:read?.status === 'budget',
    contentReadFailed:!!read && ['request-failed','invalid-response','unconfigured','cancelled'].includes(read.status),
  };
}
