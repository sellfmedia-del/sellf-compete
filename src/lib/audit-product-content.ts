import { publicUrl } from './input-validation';
import { normalizedText } from './competition-evidence';
import type { AuditContent, ListingTraffic } from './audit-insights';

export function auditRecord(value: unknown): Record<string,unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
}

export function auditText(value: unknown, max = 420) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ')
    .replace(/&amp;/g,'&').replace(/\s+/g,' ').trim().slice(0,max) : '';
}

export function auditProductContent(data: Record<string,unknown>, title: string, url: string, observedAt: string): AuditContent | undefined {
  const media = (value: unknown) => {
    const entries = (Array.isArray(value) ? value : value ? [value] : []).slice(0,60);
    const links = entries.flatMap(item => {
      const row = auditRecord(item);
      const link = publicUrl(typeof item === 'string' ? item : row.contentUrl ?? row.url ?? row.embedUrl ?? row.src);
      return link?.startsWith('https:') ? [link] : [];
    });
    return [...new Set(links)];
  };
  const attributes = (Array.isArray(data.additionalProperty) ? data.additionalProperty : Array.isArray(data.attributes)
    ? data.attributes : Object.entries(auditRecord(data.attributes)).map(([name,value]) => ({name,value}))).slice(0,60)
    .map(auditRecord).map(row => ({
      label:auditText(row.name ?? row.key ?? row.label,55), value:auditText(row.value ?? row.values,165),
    })).filter(row => row.label && row.value && /ingredient|icerik|material|malzeme|allergen|claim|sertifika|certifi|origin|mensei|kullanim|usage|net amount/i.test(normalizedText(row.label)));
  const description = auditText(data.description ?? data.productDescription ??
    (Array.isArray(data.featureBullets) ? data.featureBullets.map(item => auditText(item,130)).join(' · ') : undefined));
  const ingredients = auditText(data.ingredients ?? data.ingredient ?? attributes.find(row => /ingredient|icerik/i.test(normalizedText(row.label)))?.value ??
    description.match(/(?:içindekiler|ingredients)\s*:\s*([^.;]{3,150})/iu)?.[1],230);
  const photos = media(data.images ?? data.imageUrls ?? data.image ?? data.imageUrl);
  const mainImage = media(data.imageUrl ?? data.image)[0] ?? photos[0];
  const videos = media(data.videos ?? data.videoUrls ?? data.video ?? data.videoUrl);
  if (!description && !mainImage && !videos.length && !ingredients && !attributes.length) return undefined;
  return {url,title,observedAt,...(description ? {description} : {}),
    ...(mainImage ? {mainImage,photos:new Set([mainImage,...photos]).size} : {}),
    ...(videos.length ? {videos:videos.length,videoUrl:videos[0]} : {}),
    ...(ingredients ? {ingredients} : {}),...(attributes.length ? {attributes:attributes.slice(0,6)} : {})};
}

export function auditListingTraffic(data: Record<string,unknown>, url: string, observedAt: string): ListingTraffic | undefined {
  // A product-scoped publisher label carries both the count and the measurement period.
  const label = normalizedText(auditText(data.viewCountText ?? data.viewCountLabel ?? data.viewsBadge,140));
  const local = label.match(/^(?:son )?(\d{1,3}) gunde ([\d.]+) (?:kez )?goruntulendi[.!]?$/);
  const english = label.match(/^([\d,]+) (?:product |listing )?views? in (?:the )?(?:last|past) (\d{1,3}) days?[.!]?$/);
  if (!local && !english) return;
  const count = Number((local?.[2] ?? english?.[1])?.replace(/[,.]/g,''));
  const days = Number(local?.[1] ?? english?.[2]);
  if (Number.isSafeInteger(count) && count > 0 && days > 0) return {views:count,period:`Past ${days} days`,url,observedAt};
}
