export const AUDIT_OBJECTIVES = {
  revenue: { en:'Increase revenue', tr:'Ciroyu artırmak' },
  margin: { en:'Improve profitability', tr:'Kârlılığı artırmak' },
  reviews: { en:'Improve customer reviews', tr:'Yorumları iyileştirmek' },
  visibility: { en:'Increase marketplace visibility', tr:'Pazaryeri görünürlüğünü artırmak' },
  'market-entry': { en:'Evaluate a product or market', tr:'Yeni ürün veya pazarı değerlendirmek' },
} as const;

export type AuditObjective = keyof typeof AUDIT_OBJECTIVES;
export type AuditObjectiveSelection = { objective: AuditObjective; priorityChannel?: string };
export type AuditLocale = 'en' | 'tr';

export function readAuditObjective(value: unknown): AuditObjective | undefined {
  return typeof value === 'string' && Object.hasOwn(AUDIT_OBJECTIVES,value) ? value as AuditObjective : undefined;
}

export function auditPriorityOrder(channels: string[], choice?: AuditObjectiveSelection) {
  const first = choice?.priorityChannel;
  if (!first || !channels.includes(first)) return channels;
  return [first,...channels.filter(channel => channel !== first)];
}
