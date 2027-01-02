import { canonicalUrl } from './arena-data';
import { publicUrl } from './input-validation';
import { hasComparableProductName, hasMultipackLabel, normalizedText, packFromLabel, productChannel, productTerms, type DemandEvidence, type Feedback } from './competition-evidence';
import type { WeeklyObservation } from './weekly-competition';

export type AuditContent = {
  url: string;
  observedAt: string;
  title: string;
  description?: string;
  photos?: number;
  mainImage?: string;
  videos?: number;
  videoUrl?: string;
  ingredients?: string;
  attributes?: { label: string; value: string }[];
};
export type ListingTraffic = { views: number; period: string; url: string; observedAt: string };
export type AuditFit = 'direct' | 'near' | 'related' | 'repeat';
export type AuditReason = 'published-sales' | 'relevant-category' | 'category-mismatch' | 'no-demand' |
  'different-form' | 'incomplete' | 'selection-limit' | 'same-offer' | 'identity-unverified';
export type UnitPrice = { amount: number; unit: 'kg' | 'L' | 'item'; basis: 'standard' | 'observed'; packSize: number; packCount?: number };
export type AuditReviewGroup = { sample: Feedback; examples: { text: string; rating: number; topic: string; url: string }[]; listings: number };
export type TrafficEstimate = { domain: string; visits: number; month: string; url: string; observedAt: string };
export type TrafficCheck = { domain: string; status: 'estimated' | 'unverified' | 'request-failed' | 'budget' | 'not-checked'; estimate?: TrafficEstimate };

type Target = { terms: string[]; categories: Set<string> };

const categoryTerms = (value: string) => normalizedText(value.split('·')[0]).replace(/[^a-z0-9]+/g, ' ').trim();

export function auditTarget(terms: string[], own: WeeklyObservation[] = []): Target {
  const categories = new Set(own.flatMap(item => item.demand?.flatMap(signal => signal.kind === 'rank' &&
    signal.metric === 'bestselling' && validDemandSource(item,signal) && !isBroadCategory(signal) ?
    [productChannel(item.url) + '|' + categoryTerms(signal.scope)] : []) ?? []));
  return {terms,categories};
}

export function isAuditCandidate(name: string, terms: string[]) {
  const words = productTerms(name);
  return hasComparableProductName(name, terms) || (terms.length > 1 && words.includes(terms[0]) &&
    terms.filter(term => words.includes(term)).length >= terms.length - 1);
}

function isBroadCategory(signal: Extract<DemandEvidence, { kind: 'rank' }>) {
  const url = new URL(signal.url);
  if (!productChannel(signal.url).startsWith('amazon.')) return false;
  const path = url.pathname.split('/').filter(part => part && !part.startsWith('ref=') && part !== 'ref');
  const department = path[0] === 'gp' && path[1] === 'bestsellers' ? path.slice(2) : path[0] === 'zgbs' ? path.slice(1) : [];
  return department.length === 1 && !url.searchParams.has('node');
}

function relevantCategory(signal: Extract<DemandEvidence, { kind: 'rank' }>, target: Target) {
  const scope = categoryTerms(signal.scope);
  if (isBroadCategory(signal)) return false;
  if (scope && target.categories.has(productChannel(signal.url) + '|' + scope)) return true;
  // The Trendyol category resolver validates the actual publisher category for the search target.
  if (productChannel(signal.url) === 'Trendyol' && signal.scope.endsWith(' · Best-selling sort') &&
    /-x-c\d+$/.test(new URL(signal.url).pathname) && new URL(signal.url).searchParams.get('sst') === 'BEST_SELLER') return true;
  const words = scope.split(' ');
  return target.terms.some(term => term.length > 2 && !['ozu','organic','organik','product','urun'].includes(term) &&
    words.some(word => word === term || word.startsWith(term) && word.length - term.length <= 4));
}

function validDemandSource(item: WeeklyObservation, signal: DemandEvidence) {
  const source = publicUrl(signal.url);
  return !!source?.startsWith('https://') && productChannel(source) === productChannel(item.url);
}

export function auditDemand(item: WeeklyObservation, target: Target) {
  return (item.demand ?? []).filter(signal => {
    if (!validDemandSource(item,signal)) return false;
    return signal.kind === 'sales' ? canonicalUrl(item.url) === canonicalUrl(signal.url) &&
      Number.isSafeInteger(signal.units) && signal.units > 0 && !!signal.period.trim() :
      signal.metric === 'bestselling' && Number.isSafeInteger(signal.position) && signal.position > 0 && relevantCategory(signal, target);
  });
}

export function auditFit(item: WeeklyObservation, target: Target): { fit: AuditFit; reason: AuditReason } {
  if (!hasComparableProductName(item.name,target.terms)) return {fit:'near',reason:'different-form'};
  if (!item.brand) return {fit:'related',reason:'identity-unverified'};
  const demand = auditDemand(item,target);
  if (demand.some(signal => signal.kind === 'sales')) return {fit:'direct',reason:'published-sales'};
  if (demand.length) return {fit:'direct',reason:'relevant-category'};
  return {fit:'near',reason:item.demand?.some(signal => signal.kind === 'rank' && signal.metric === 'bestselling') ? 'category-mismatch' : 'no-demand'};
}

export function auditUnitPrice(item: Pick<WeeklyObservation,'name'|'price'|'netContent'|'marketplacePricing'>): UnitPrice | undefined {
  const price = item.marketplacePricing?.standard ?? item.price;
  if (price === null || !Number.isFinite(price) || price <= 0) return;
  const label = normalizedText(item.name);
  const measure = '(\\d{1,5}(?:[.,]\\d{1,2})?\\s*(?:kg|gram|gr|g|ml|cc|litre|lt|l))';
  const leading = label.match(new RegExp('\\b([2-9]|[1-9]\\d)\\s*[x×]\\s*' + measure + '\\b'));
  const trailing = label.match(new RegExp('\\b' + measure + '(?:\\s+[a-z]{2,24}){0,2}\\s*[x×]\\s*([2-9]|[1-9]\\d)\\b'));
  if ((label.includes('+') && (leading || trailing || hasMultipackLabel(item.name))) || (leading && trailing)) return;
  const count = Number(leading?.[1] ?? trailing?.[2] ?? 1);
  const singlePack = leading?.[2] ?? trailing?.[1];
  const labelPack = singlePack ? packFromLabel(singlePack) : undefined;
  const explicitItems = label.match(/\b(\d{1,3})\s*(?:adet|pieces?|pcs)\b/);
  const knownItems = item.netContent?.unit === 'item' || (!item.netContent && !!explicitItems);
  if (hasMultipackLabel(item.name) && !labelPack &&
    (!knownItems || /\d\s*(?:kg|gram|gr|g|ml|cc|litre|lt|l)\b/.test(label) || /\d\s*[x×]\s*\d/.test(label))) return;
  if (labelPack && item.netContent && (labelPack.unit !== item.netContent.unit ||
    ![labelPack.amount,labelPack.amount * count].includes(item.netContent.amount))) return;
  const pack = labelPack ? {amount:labelPack.amount * count,unit:labelPack.unit} :
    item.netContent ?? packFromLabel(item.name) ?? (explicitItems ? {amount:Number(explicitItems[1]),unit:'item' as const} : undefined);
  if (!pack || !Number.isFinite(pack.amount) || pack.amount <= 0) return;
  const scale = pack.unit === 'item' ? 1 : 1000;
  return {amount:price / pack.amount * scale, unit:pack.unit === 'item' ? 'item' : pack.unit === 'g' ? 'kg' : 'L',
    packSize:pack.amount, packCount:pack.unit === 'item' ? pack.amount : count, basis:item.marketplacePricing?.standard === undefined ? 'observed' : 'standard'};
}

export function auditReviewGroup(items: WeeklyObservation[], sample: Feedback): AuditReviewGroup {
  const seen = new Set<string>();
  const examples = items.flatMap(item => item.feedback?.examples?.flatMap(example => {
    const key = normalizedText(example.text);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{...example,url:item.url}];
  }) ?? []);
  return {sample,listings:items.filter(item => item.feedback?.sampled).length,
    examples:[...examples.filter(item => item.rating >= 4).slice(0,2),...examples.filter(item => item.rating <= 2).slice(0,2)]};
}
