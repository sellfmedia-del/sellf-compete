import { hasOfflineChannel, type ChannelSelection } from './channel-selection';

export const QUICK_AUDIT_FOCUSES = {
  competition:'Competitors and market', pricing:'Prices and promotions', reviews:'Customer reviews', profitability:'Profitability',
} as const;

export type QuickAuditFocus = keyof typeof QUICK_AUDIT_FOCUSES;
export type AuditMarketFocus = Exclude<QuickAuditFocus,'profitability'>;
export type AuditProductRef = { source:'catalog' | 'arena'; id:string };
export type AuditTargetBasis = 'listing' | 'saved-name' | 'description';

export function canVerifyCompetition(selection: ChannelSelection) {
  return selection.channels.some(channel => channel !== 'website' && !hasOfflineChannel([channel]));
}

export const PROFIT_FIELDS = {
  price:'Sale price', commission:'Commission (%)', shipping:'Shipping', packaging:'Packaging',
} as const;
type ProfitField = keyof typeof PROFIT_FIELDS;
export type ProfitInput = {
  productCost: number | null;
  channels: Record<string,Partial<Record<ProfitField,number | null>>>;
};
export type ProfitScenario = {
  inputs: Record<ProfitField,number | null>;
  missing: Array<ProfitField | 'productCost'>;
  contribution: number | null;
  margin: number | null;
  breakEven: number | null;
};

export function readQuickAuditFocus(input: unknown): QuickAuditFocus | null {
  return typeof input === 'string' && Object.hasOwn(QUICK_AUDIT_FOCUSES,input) ? input as QuickAuditFocus : null;
}

export function readAuditProductRef(input: unknown): AuditProductRef | null {
  if (!input || typeof input !== 'object') return null;
  const {source,id} = input as Partial<AuditProductRef>;
  return (source === 'catalog' || source === 'arena') && typeof id === 'string' && id.length > 0 && id.length <= 650 ? {source,id} : null;
}

export function readProfitInput(input: unknown, selection: ChannelSelection): ProfitInput | null {
  if (!input || typeof input !== 'object') return null;
  const {productCost,channels} = input as Partial<ProfitInput>;
  if (!channels || typeof channels !== 'object' || Array.isArray(channels) ||
    Object.keys(channels).some(id => !selection.channels.includes(id))) return null;
  const valid = (value: unknown, max: number, min = 0) => value == null ||
    typeof value === 'number' && Number.isFinite(value) && value >= min && value < max;
  if (!valid(productCost,1e9)) return null;
  const parsed: ProfitInput = {productCost:productCost ?? null,channels:{}};
  for (const channel of selection.channels) {
    const row = channels[channel];
    if (row != null && (typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !Object.hasOwn(PROFIT_FIELDS,key)))) return null;
    const {price,commission,shipping,packaging} = row ?? {};
    if (!valid(price,1e9,0.0001) || !valid(commission,100) || !valid(shipping,1e9) || !valid(packaging,1e9)) return null;
    parsed.channels[channel] = {price:price ?? null,commission:commission ?? null,shipping:shipping ?? null,packaging:packaging ?? null};
  }
  return parsed;
}

export function profitScenario(input: ProfitInput, channel: string): ProfitScenario {
  const {price = null, commission = null, shipping = null, packaging = null} = input.channels[channel] ?? {};
  const inputs = {price,commission,shipping,packaging};
  const missing: ProfitScenario['missing'] = [];
  if (input.productCost === null) missing.push('productCost');
  for (const field of Object.keys(PROFIT_FIELDS) as ProfitField[]) if (inputs[field] === null) missing.push(field);
  if (missing.length || price === null || commission === null || shipping === null || packaging === null || input.productCost === null) {
    return {inputs,missing,contribution:null,margin:null,breakEven:null};
  }
  const kept = 1 - commission / 100;
  const costs = input.productCost + shipping + packaging;
  const contribution = price * kept - costs;
  const breakEvenCents = costs / kept * 100;
  const breakEven = Math.ceil(breakEvenCents - Number.EPSILON * breakEvenCents) / 100;
  return {inputs,missing,contribution,margin:contribution / price * 100,breakEven};
}
