import { canonicalUrl } from './arena-data';
import { findAuditMarket } from './audit-markets';
import { amazonMarketplace } from './input-validation';
import type { BrandProduct } from './brand-catalog';
import type { Brand } from './brand-workspace';

export type CatalogItem = { key: string; product: BrandProduct; urls: string[]; sharedListing: boolean };
type SavedListing = { id: string; product_link: string; platform: string; updated_at: string };

export function catalogItems(products: BrandProduct[]): CatalogItem[] {
  const listingSkus = new Map<string, Set<string>>();
  for (const product of products) {
    const listing = canonicalUrl(product.url);
    if (!listing || !product.sku) continue;
    const skus = listingSkus.get(listing) ?? new Set<string>();
    skus.add(product.sku);
    listingSkus.set(listing, skus);
  }
  const groups = new Map<string, BrandProduct[]>();
  for (const product of products) {
    const listing = canonicalUrl(product.url);
    const skus = listingSkus.get(listing);
    if (!product.sku && skus && skus.size > 1) continue;
    const sku = product.sku || skus?.values().next().value;
    const key = JSON.stringify(sku ? ['sku', sku] : listing ? ['listing', listing] : ['name', product.name]);
    const group = groups.get(key) ?? [];
    group.push({ ...product, sku: sku ?? '' });
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => {
    const safe = group.filter(product => product.url && (listingSkus.get(canonicalUrl(product.url))?.size ?? 0) < 2);
    const preferred = safe.find(product => product.imageUrl) ?? safe[0] ?? group.find(product => product.imageUrl) ?? group[0];
    const imageUrl = preferred.imageUrl ?? group.find(product => product.imageUrl)?.imageUrl;
    return {
      key, product: { ...preferred, imageUrl }, urls: [...new Set(safe.map(product => product.url))],
      sharedListing: safe.length === 0 && group.some(product => !!product.url),
    };
  });
}

export function arenaCatalogMatches<T extends SavedListing>(brands: Brand[], records: T[]) {
  const owners = new Map<string, { brand: Brand; item: CatalogItem } | null>();
  for (const brand of brands) {
    const items = catalogItems(brand.details.products ?? []);
    const byListing = new Map(items.flatMap(item => item.urls.map(url => [canonicalUrl(url), item] as const)));
    const listings = new Set((brand.details.products ?? []).map(product => canonicalUrl(product.url)).filter(Boolean));
    for (const listing of listings) {
      const item = byListing.get(listing);
      if (owners.has(listing) || !item) owners.set(listing, null);
      else owners.set(listing, { brand, item });
    }
  }

  const linked = new Map<string, { brand: Brand; item: CatalogItem; records: T[] }>();
  const unassigned = new Map<string, T[]>();
  for (const record of [...records].sort((a, b) => b.updated_at.localeCompare(a.updated_at))) {
    const listing = canonicalUrl(record.product_link);
    const match = owners.get(listing);
    const amazon = amazonMarketplace(record.product_link);
    const market = match && findAuditMarket(match.brand.details.market);
    const isTrendyol = record.platform.toLowerCase() === 'trendyol' || /^([^/]+\.)?trendyol\.com\//.test(listing);
    if (match?.brand.selectable && match.brand.tier === 'pro' &&
      (!amazon || amazon === market?.amazonHost) && (!isTrendyol || market?.code === 'TR')) {
      const key = JSON.stringify([match.brand.id, match.item.key]);
      const group = linked.get(key) ?? { ...match, records: [] };
      group.records.push(record);
      linked.set(key, group);
    } else {
      const key = listing || record.id;
      const group = unassigned.get(key) ?? [];
      group.push(record);
      unassigned.set(key, group);
    }
  }
  return { linked: [...linked.values()], unassigned: [...unassigned.values()] };
}
