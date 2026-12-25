import { canonicalUrl } from './arena-data';
import { demandFromText, feedbackFromReviews, normalizedText, packFromLabel, productChannel, type DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import type { WeeklyObservation } from './weekly-competition';

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}
function rows(value: unknown, limit: number) {
  return Array.isArray(value) ? value.slice(0, limit).map(fields) : [];
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 180) : '';
}
function valueOf(input: unknown) {
  return typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : null;
}
function ratingOf(input: unknown) {
  const rating = valueOf(input);
  return rating && rating <= 5 ? rating : null;
}
function countOf(input: unknown) {
  const count = valueOf(input);
  return count !== null && Number.isSafeInteger(count) ? count : null;
}
function codes(input: unknown) {
  const value = String(input ?? '');
  return /^(?:\d{8}|\d{12,14})$/.test(value) ? value : undefined;
}

export function isTrendyolProduct(url: string) {
  return productChannel(url) === 'Trendyol' && /-p-\d+\/?$/.test(new URL(url).pathname);
}

export function readTrendyolCompetition(input: unknown): WeeklyObservation[] {
  const dataset = rows(input, 100);
  const reviews = new Map<string, { text: string; rating: number }[]>();
  for (const row of dataset) {
    if (row.type !== 'review') continue;
    const parent = fields(row.parent_product);
    const id = String(parent.content_id ?? parent.id ?? '');
    const rating = ratingOf(row.rating);
    if (!/^\d+$/.test(id) || !rating || typeof row.comment !== 'string') continue;
    const samples = reviews.get(id) ?? [];
    samples.push({ text: row.comment.slice(0, 600), rating });
    reviews.set(id, samples);
  }
  return dataset.flatMap(row => {
    if (row.type !== 'product') return [];
    const url = publicUrl(row.url);
    const name = text(row.title);
    if (!url || !name || !isTrendyolProduct(url)) return [];
    const id = new URL(url).pathname.match(/-p-(\d+)/)?.[1];
    if (!id || String(row.id) !== id) return [];
    const pricing = fields(row.pricing);
    const priceDetails = fields(pricing.price);
    const prices = fields(pricing.price_display);
    const price = valueOf(pricing.current_price);
    const currency = String(pricing.currency ?? priceDetails.currency ?? '') === 'TRY' ? 'TRY' : null;
    const rating = fields(fields(row.metrics).rating);
    const stock = fields(row.availability).in_stock;
    const badges = rows(fields(row.badges).tags, 30).map(tag => text(tag.display_name)).filter(Boolean);
    const social = fields(fields(fields(row.details).additional).social_proof_v2);
    const demand = uniqueDemand([...badges, text(social.message), text(social.text)].flatMap(label => {
      const observation = demandFromText(label, url);
      return observation ? [observation] : [];
    }));
    const offer = fields(row.promotions);
    const promotions = rows(offer.items, 12)
      .filter(item => !item.promotion_end_date || Date.parse(String(item.promotion_end_date)) > Date.now())
      .map(item => {
        const label = text(item.name ?? item.short_name);
        return label && (item.is_ty_plus ? label + ' (Trendyol Plus)' : label);
      }).filter(Boolean);
    const couponPrice = valueOf(priceDetails.coupon_applicable_price) ?? valueOf(fields(priceDetails.coupon_applicable_price).value) ??
      valueOf(prices.coupon_applicable_price);
    if (offer.has_collectable_coupon === true) promotions.push(couponPrice && price && couponPrice < price
      ? `Collectable coupon price: ${couponPrice} TRY` : 'Collectable coupon published');
    const regular = valueOf(priceDetails.original_price);
    if (price !== null && regular !== null && regular > price) promotions.push(`Published list price: ${regular} TRY`);
    const feedback = feedbackFromReviews(reviews.get(id) ?? []);
    return [{
      url, name, brand: text(fields(row.brand).name), gtin: codes(fields(fields(row.seller).winner_variant).barcode),
      price, currency, availability: stock === true ? 'in stock' as const : stock === false ? 'out of stock' as const : null,
      rating: ratingOf(rating.average_rating), reviewCount: countOf(rating.comment_count) ?? countOf(rating.total_count),
      reviewCountKind: countOf(rating.comment_count) !== null ? 'reviews' as const : 'ratings' as const,
      themes: feedback.topics.map(theme => theme.topic),
      netContent: packFromLabel(name), feedback, demand, promotions: [...new Set(promotions)].slice(0, 6),
      newRelease: badges.some(label => /^(yeni urun|yeni sezon|new arrival|new release)$/i.test(normalizedText(label))),
    }];
  });
}

function uniqueDemand(items: DemandEvidence[]) {
  return [...new Map(items.map(item => [item.kind === 'rank' ? [item.kind, item.metric, item.scope].join('|') : [item.kind, item.period].join('|'), item])).values()];
}

// Only inspect the main product heading and adjacent offer block in extracted text.
// Product grids, seller store pages and results snippets cannot substantiate demand.
export function readPublishedMarketplaceBlock(raw: string, item: WeeklyObservation): WeeklyObservation {
  if (productChannel(item.url) === 'Website') return item;
  const lines = raw.slice(0, 100_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const name = normalizedText(item.name);
  const heading = lines.findIndex(line => /^#\s+/.test(line) && normalizedText(line).includes(name));
  if (heading < 0) return item;
  const block = lines.slice(Math.max(0, heading - 4), heading + 43)
    .filter(line => !line.startsWith('!['))
    .map(line => line.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1'));
  const end = block.findIndex((line, index) => index > 4 && /^(#{1,4}\s*)?(benzer urunler|onerilen urunler|other sellers|similar products|diger saticilar|one cikan ozellikler)\b/i.test(normalizedText(line)));
  const visible = end > 0 ? block.slice(0, end) : block;
  const signals = visible.flatMap((line, index) => {
    const label = line.replace(/^\*{1,2}|\*{1,2}$/g, '');
    const category = visible[index - 1]?.match(/^(.{3,85}) kategorisinde$/i)?.[1];
    const splitRank = label.match(/^(En Çok (?:Satılan|Satan|Favorilenen|Değerlendirilen))\s*(#\s*\d{1,6})$/i);
    // Trendyol prints the category and the scoped rank on successive lines beside the product heading.
    const evidence = demandFromText(category && splitRank ? `${splitRank[1]} ${category} ${splitRank[2]}` : label, item.url);
    return evidence ? [evidence] : [];
  });
  const promos = visible.map(line => line.replace(/^\*{1,2}|\*{1,2}$/g, ''))
    .filter(line => line.length < 100 && /^(sepette (?:%\d+|\d+\s*tl) indirim|\d+(?:[.,]\d+)?\s*tl kupon|[2-9] al [1-8] ode|kupon firsati|flash sale)\b/i.test(normalizedText(line)));
  return { ...item, demand: uniqueDemand([...(item.demand ?? []), ...signals]), promotions: [...new Set([...(item.promotions ?? []), ...promos])].slice(0, 6) };
}

export function mergeMarketplaceObservations(list: WeeklyObservation[]): WeeklyObservation[] {
  const merged = new Map<string, WeeklyObservation>();
  for (const item of list) {
    const key = canonicalUrl(item.url);
    if (!key) continue;
    const current = merged.get(key);
    if (!current) { merged.set(key, item); continue; }
    const currentPrice = current.price !== null && !!current.currency;
    const currentReviews = current.reviewCount !== null;
    merged.set(key, {
      ...current, brand: current.brand || item.brand, gtin: current.gtin || item.gtin,
      price: currentPrice ? current.price : item.price, currency: currentPrice ? current.currency : item.currency,
      availability: current.availability ?? item.availability, rating: current.rating ?? item.rating,
      reviewCount: currentReviews ? current.reviewCount : item.reviewCount,
      reviewCountKind: currentReviews ? current.reviewCountKind : item.reviewCountKind, netContent: current.netContent ?? item.netContent,
      feedback: (current.feedback?.sampled ?? 0) >= (item.feedback?.sampled ?? 0) ? current.feedback : item.feedback,
      demand: uniqueDemand([...(current.demand ?? []), ...(item.demand ?? [])]),
      promotions: [...new Set([...(current.promotions ?? []), ...(item.promotions ?? [])])].slice(0, 6),
      releasedAt: current.releasedAt ?? item.releasedAt, newRelease: current.newRelease || item.newRelease,
    });
  }
  return [...merged.values()];
}
