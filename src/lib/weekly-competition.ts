import type { ChannelReportEvidence } from './channel-report-evidence';
import type { CompetitionEvidence, DemandEvidence, Feedback } from './competition-evidence';
import { canonicalUrl } from './arena-data';
import { priceComparable, unitPrice } from './weekly-product-comparison';

export const WEEKLY_TRACKING_LIMIT = 20;

export const WEEKLY_SECTIONS = [
  { id: 'competitors', label: 'Competitor prices and availability' },
  { id: 'changes', label: 'Changes since the last report' },
  { id: 'reviews', label: 'Ratings, review counts and recurring themes' },
  { id: 'actions', label: 'Priority actions' },
] as const;

export type WeeklySection = typeof WEEKLY_SECTIONS[number]['id'];
export const DEFAULT_WEEKLY_SECTIONS = WEEKLY_SECTIONS.map(section => section.id);
export type Availability = 'in stock' | 'out of stock' | 'limited' | 'preorder' | 'backorder';
export type MarketplaceOfferPricing = {
  sellerId?: string;
  listingId?: string;
  itemNumber?: string;
  standard?: number;
  displayed?: number;
  membership?: number;
  app?: number;
};
export type WeeklyObservation = {
  name: string;
  url: string;
  collectedAt?: string;
  brand?: string;
  gtin?: string;
  demand?: DemandEvidence[];
  feedback?: Feedback;
  noPublishedLowRatings?: true;
  releasedAt?: string;
  newRelease?: boolean;
  promotions?: string[];
  contextLabel?: string;
  price: number | null;
  marketplacePricing?: MarketplaceOfferPricing;
  currency: string | null;
  availability: Availability | null;
  rating: number | null;
  reviewCount: number | null;
  reviewCountKind?: 'reviews' | 'ratings';
  themes: string[];
  netContent?: { amount: number; unit: 'g' | 'ml' | 'item' };
};
export type WeeklyChange = {
  name: string;
  price: { previous: number; current: number; currency: string } | null;
  availability: { previous: Availability; current: Availability } | null;
  reviewCount: number | null;
};
export type WeeklyReport = {
  sku?: string;
  channelEvidence?: ChannelReportEvidence;
  phase?: 'observation' | 'report';
  competition?: CompetitionEvidence;
  market: string;
  observedAt: string;
  previousAt: string | null;
  product: WeeklyObservation;
  competitors: WeeklyObservation[];
  changes: WeeklyChange[];
  actions: string[];
};
export type WeeklyReportEntry = {
  source?: 'scheduled' | 'manual';
  id?: string | null;
  product_url: string;
  week_start: string;
  status: 'running' | 'ready' | 'failed';
  sections: WeeklySection[];
  report: WeeklyReport | null;
};
export type WeeklyState = {
  tracked: string[];
  sections: WeeklySection[];
  reports: WeeklyReportEntry[];
  budgetFull: boolean;
};
export type WeeklySetting =
  | { action: 'track'; productUrl: string; enabled: boolean }
  | { action: 'template'; sections: WeeklySection[] };

export function weeklySections(value: unknown): value is WeeklySection[] {
  return Array.isArray(value) && value.length > 0 && value.length <= WEEKLY_SECTIONS.length &&
    value.every(item => DEFAULT_WEEKLY_SECTIONS.includes(item)) && new Set(value).size === value.length;
}

const competitionCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function competitionDay(timestamp: number) {
  return Number.isFinite(timestamp) ? competitionCalendar.format(timestamp) : null;
}

export function isPriorCompetitionPeriod(previousAt: string, currentAt: number) {
  const previous = Date.parse(previousAt);
  const elapsed = currentAt - previous;
  return elapsed > 0 && elapsed <= 31 * 86_400_000 && competitionDay(previous) !== competitionDay(currentAt);
}

export function buildWeeklyReport(market: string, product: WeeklyObservation, competitors: WeeklyObservation[], previous?: WeeklyReport | null, observedAt = new Date()): WeeklyReport {
  const prior = previous?.market === market ? previous : null;
  const priorListings = new Map(prior ? [prior.product, ...prior.competitors].map(item => [canonicalUrl(item.url), item]) : []);
  const changes = [product, ...competitors].flatMap(item => {
    const older = priorListings.get(canonicalUrl(item.url));
    if (!older) return [];
    const price = priceComparable(item, older) && item.currency && item.price !== null && older.price !== null && item.price !== older.price
      ? { previous: older.price, current: item.price, currency: item.currency } : null;
    const availability = item.availability && older.availability && item.availability !== older.availability
      ? { previous: older.availability, current: item.availability } : null;
    const reviewCount = item.reviewCountKind === older.reviewCountKind && item.reviewCount !== null && older.reviewCount !== null && item.reviewCount !== older.reviewCount
      ? item.reviewCount - older.reviewCount : null;
    return price || availability || reviewCount !== null ? [{ name: item.name, price, availability, reviewCount }] : [];
  });

  const actions: string[] = [];
  if (product.availability === 'out of stock') actions.push('Review replenishment for the tracked product.');
  const measuredPrice = unitPrice(product);
  const lowerOffer = measuredPrice && competitors.flatMap(item => {
    const measured = unitPrice(item);
    return measured && item.currency === product.currency && measured.unit === measuredPrice.unit && measured.amount < measuredPrice.amount ?
      [{item,amount:measured.amount}] : [];
  }).sort((first,second) => first.amount - second.amount)[0];
  if (measuredPrice && lowerOffer && product.currency) {
    const currency = new Intl.NumberFormat('en',{style:'currency',currency:product.currency});
    actions.push(`Review your position against ${lowerOffer.item.brand ?? lowerOffer.item.name}: ${currency.format(lowerOffer.amount)} per ${measuredPrice.unit} versus ${currency.format(measuredPrice.amount)} for your offer.`);
  }
  if (!competitors.length) actions.push('Review the product category and compare public offers when more listings are available.');
  return { market, observedAt: observedAt.toISOString(), previousAt: prior?.observedAt ?? null, product, competitors, changes, actions };
}
