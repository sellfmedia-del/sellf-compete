import type { AuditDecisionPlan } from '../lib/audit-decisions';
import type { AuditFit, AuditReason, AuditReviewGroup, TrafficCheck, UnitPrice } from '../lib/audit-insights';
import type { ChannelSourceResult, LocalCompetitor } from '../lib/channel-report-evidence';
import type { ChannelSelection } from '../lib/channel-selection';
import type { AuditTargetBasis, ProfitScenario, QuickAuditFocus } from '../lib/quick-audit';
import type { WeeklyObservation } from '../lib/weekly-competition';

export type AuditChannelOffer = Pick<WeeklyObservation,'name' | 'url' | 'price' | 'currency' | 'availability' | 'rating' |
  'reviewCount' | 'reviewCountKind' | 'feedback' | 'demand' | 'promotions' | 'marketplacePricing' | 'netContent' | 'collectedAt' | 'auditContent' | 'listingTraffic' | 'brand'> & {
    role: 'own' | 'rival' | 'context';
    fit?: AuditFit;
    reason?: AuditReason;
    relatedTo?: string;
    unitPrice?: UnitPrice;
    comparableProduct?: boolean;
    verifiedDemand?: NonNullable<WeeklyObservation['demand']>;

  };
export type AuditChannelSection = Pick<ChannelSourceResult,'channel' | 'fields' | 'status'> & {
  label: string;
  offers: AuditChannelOffer[];
  places: LocalCompetitor[];
  issues: ('request-failed' | 'budget' | 'no-match' | 'identity-unverified' | 'unverified')[];
  profit?: ProfitScenario;
  traffic?: TrafficCheck[];
  contentCoverage?: { checked: number; verified: number; budget?: boolean; requestFailed?: boolean };
};
export type QuickAuditDetails = {
  locale?: 'en' | 'tr';
  focus: QuickAuditFocus;
  targetBasis?: AuditTargetBasis;
  selection: ChannelSelection;
  currency: string;
  sku?: string;
  distinctRivals: number;
  channels: AuditChannelSection[];
  comparisons: { name:string; offers: {channel:string; offer:AuditChannelOffer}[] }[];
  productCost?: number | null;
  reservedUsd: number;
  decisionPlan?: AuditDecisionPlan;
  insights?: {
    terms: string[];
    reviews: { product: AuditReviewGroup; rivals: AuditReviewGroup; category: AuditReviewGroup };
  };
};

export interface AuditReportData {
  product_name?: string;
  report_id?: string;
  created_at?: string;
  market_code?: string;
  topSellers?: { rank?: number | string; brand_product: string; price: string; est_market_share: string; key_advantage: string; source_url?: string; demand?: {url: string; label: string}[] }[];
  deepSentiment?: { overall_score?: string; feature_requests?: string[]; top_praises?: string[]; critical_pain_points?: string[]; product_praises?: string[]; product_pain_points?: string[] };
  marketEconomics?: { est_annual_volume?: string; average_commission?: string; category_trend?: string; barrier_to_entry?: string };
  strategicGaps?: { pricing_opportunity?: string; product_improvement?: string; marketing_angle?: string };
  sources?: { url: string; title: string }[];
  channelCoverage?: Pick<ChannelSourceResult,'channel' | 'fields'>[];
  warnings?: string[];
  quickAudit?: QuickAuditDetails;
}

export function readAuditReport(value: unknown): AuditReportData | null {
  try {
    const report: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
    return report as AuditReportData;
  } catch {
    return null;
  }
}
