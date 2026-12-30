import type { ChannelSourceResult } from '../lib/channel-report-evidence';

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
