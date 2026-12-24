import type { SubscriptionTier } from './payment-policy';
import { validateBrandCatalog, type BrandProduct } from './brand-catalog';
import { findBrandMarket, findMarketplaceName, isBrandLocation } from './brand-market-options';

export type SalesModel = 'online' | 'physical' | 'both';
export type BrandDetails = {
  name: string;
  categories: string[];
  market: string;
  website: string;
  salesModel: SalesModel;
  sellsOnWebsite: boolean;
  marketplaces: string[];
  locations: string[];
  assets: { label: string; url: string }[];
  products?: BrandProduct[];
};

export type Brand = {
  id: string;
  primary: boolean;
  details: BrandDetails;
  tier: SubscriptionTier | null;
  status: 'pending' | 'inactive' | 'active' | 'trialing' | 'past_due' | 'paused' | 'canceled';
  selectable: boolean;
  canResumeCheckout: boolean;
  canManage: boolean;
};

export type BrandWorkspace = { brands: Brand[]; selectedId: string | null; canStart: boolean; firstTier: SubscriptionTier | null; };

export function hasOnlineSales(sales: SalesModel) { return sales !== 'physical'; }
export function hasPhysicalSales(sales: SalesModel) { return sales !== 'online'; }

export function readBrandId(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : null;
}

function text(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
}

function list(value: unknown, max: number) {
  if (!Array.isArray(value) || value.length > 25) return [];
  const entries = value.map(entry => text(entry, max));
  return entries.every(Boolean) ? [...new Set(entries)] : [];
}

function website(value: unknown) {
  try {
    const url = new URL(text(value, 500));
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol) || !url.hostname.includes('.')) return '';
    return url.href;
  } catch { return ''; }
}

export function parseBrandDetails(input: unknown, tier: SubscriptionTier | null, previous?: BrandDetails): BrandDetails {
  const value = (input ?? {}) as Partial<BrandDetails>;
  const name = text(value.name, 120);
  const categories = list(value.categories, 80);
  const enteredMarket = text(value.market, 120);
  const knownMarket = findBrandMarket(enteredMarket);
  const market = knownMarket?.label ?? enteredMarket;
  const site = website(value.website);
  const sales = value.salesModel;
  if (!name || !categories.length || !market || !site || (sales !== 'online' && sales !== 'physical' && sales !== 'both')) {
    throw new Error('Enter a brand name, at least one product category, a primary market, a website and a sales model.');
  }
  const previousMarket = findBrandMarket(previous?.market ?? '')?.label ?? previous?.market;
  const savedChannels = market === previousMarket ? previous : undefined;
  if (!knownMarket && !savedChannels) throw new Error('Choose a primary market from the list.');
  const sellsOnWebsite = hasOnlineSales(sales) && value.sellsOnWebsite === true;
  const enteredMarketplaces = hasOnlineSales(sales) ? list(value.marketplaces, 180) : [];
  const marketplaces = [...new Set(enteredMarketplaces.map(entry => findMarketplaceName(market, entry) ?? entry))];
  const locations = hasPhysicalSales(sales) ? list(value.locations, 180) : [];
  if (marketplaces.some(entry => !findMarketplaceName(market, entry) && !savedChannels?.marketplaces.includes(entry))) {
    throw new Error('Choose online marketplaces for your primary market.');
  }
  if (locations.some(entry => !isBrandLocation(market, entry) && !savedChannels?.locations.includes(entry))) {
    throw new Error('Choose store locations for your primary market.');
  }
  if (hasOnlineSales(sales) && !sellsOnWebsite && !marketplaces.length) throw new Error('Add an online marketplace or select sales through your own website.');
  if (hasPhysicalSales(sales) && !locations.length) throw new Error('Add at least one store location or physical retail partner.');
  let assets: BrandDetails['assets'] = [];
  if (tier === 'pro' && value.assets !== undefined) {
    if (!Array.isArray(value.assets) || value.assets.length > 15) throw new Error('Add up to 15 digital assets.');
    assets = value.assets.map(asset => ({ label: text(asset?.label, 80), url: website(asset?.url) }));
    if (assets.some(asset => !asset.label || !asset.url)) throw new Error('Enter a label and a valid link for each digital asset.');
  }
  const products = tier === 'pro' ? validateBrandCatalog(value.products ?? []) : [];
  return { name, categories, market, website: site, salesModel: sales, sellsOnWebsite, marketplaces, locations, assets, products };
}
