import type { AuditObjectiveSelection } from './audit-objectives';
import type { ChannelSelection } from './channel-selection';
import type { AuditProductRef, ProfitInput, QuickAuditFocus } from './quick-audit';
import { BRAND_MARKETS, findBrandMarket } from './brand-market-options';
import { AMAZON_MARKETPLACES, amazonMarketplace, publicUrl } from './input-validation';

export type AuditMarket = { code: string; label: string; amazonHost?: string };
export type AuditType = 'product' | 'idea';
export type AuditTargetKind = AuditType | 'saved';
export type AuditChannel = 'Trendyol' | 'Amazon' | 'My Website' | 'N11' | 'Physical Store' | 'General';
export type AuditFormData = { url: string; platform?: AuditChannel; market: string; documentContent: string; brandId?: string;
  selection?: ChannelSelection; focus?: QuickAuditFocus; productRef?: AuditProductRef; profit?: ProfitInput; objectiveSelection?: AuditObjectiveSelection };

const countryNames = new Intl.DisplayNames('en', { type: 'region' });
const marketCodes = [...new Set([...BRAND_MARKETS.map(market => market.code), ...Object.keys(AMAZON_MARKETPLACES)])];

export const AUDIT_MARKETS: AuditMarket[] = marketCodes.map(code => ({
  code,
  label: findBrandMarket(code)?.label ?? countryNames.of(code) ?? code,
  amazonHost: AMAZON_MARKETPLACES[code],
}));

export function findAuditMarket(value: unknown): AuditMarket | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim().toLowerCase();
  const brandMarket = findBrandMarket(value);
  return AUDIT_MARKETS.find(({ code, label }) => code === brandMarket?.code || code.toLowerCase() === name || label.toLowerCase() === name);
}

export function auditChannels(market: AuditMarket): { id: AuditChannel; label: string }[] {
  const channels: { id: AuditChannel; label: string }[] = [];
  if (market.code === 'TR') channels.push({ id: 'Trendyol', label: 'Trendyol' });
  if (market.amazonHost) channels.push({ id: 'Amazon', label: market.amazonHost });
  if (market.code === 'TR') channels.push({ id: 'N11', label: 'n11' });
  channels.push({ id: 'My Website', label: 'My Website' }, { id: 'Physical Store', label: 'Physical Store' });
  return channels;
}

export function reportCurrency(code: string) {
  return ({ TR:'TRY', US:'USD', GB:'GBP', PL:'PLN' } as Record<string,string>)[code] ?? 'EUR';
}

export function legacyAuditMarket(platform: unknown, type: AuditType, url: string): AuditMarket | undefined {
  if (platform === 'Amazon' && type === 'product') {
    const host = amazonMarketplace(url);
    if (host) return AUDIT_MARKETS.find(market => market.amazonHost === host);
  }
  return findAuditMarket('TR');
}

export function auditTargetError(type: AuditType, platform: AuditChannel, url: string, market: AuditMarket): string | null {
  if (type !== 'product' || platform === 'Physical Store') return null;
  if (!publicUrl(url)) return 'Please enter a valid public product URL.';
  if (platform !== 'Amazon') return null;
  const host = amazonMarketplace(url);
  if (!host) return 'Enter the full product URL from your Amazon marketplace.';
  if (host !== market.amazonHost) return `Use an ${market.amazonHost} product link for ${market.label}, or change the target market.`;
  return null;
}
