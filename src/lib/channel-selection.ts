import { BRAND_MARKETS, findBrandMarket, findMarketplaceName, isBrandLocation } from './brand-market-options';
import type { BrandDetails } from './brand-workspace';

export type ChannelSelection = { market: string; channels: string[]; locations: string[] };
export type ChannelPreferenceUse = 'arena' | 'products' | 'audit';
type ChannelBrand = Pick<BrandDetails, 'market' | 'marketplaces' | 'sellsOnWebsite' | 'salesModel' | 'locations'>;

const offlineChannels = [
  { id: 'physical-store', label: 'Brand store' },
  { id: 'franchise', label: 'Franchise' },
  { id: 'dealer', label: 'Dealer' },
  { id: 'retail-partner', label: 'Retail partner' },
];
const website = { id: 'website', label: 'Brand website' };
const marketplaceId = (name: string) => name.toLowerCase().replaceAll(' ', '-');

export const CHANNEL_MARKETS = BRAND_MARKETS.map(({ code, label }) => ({ code, label }));

export function channelOptions(code: string) {
  const market = BRAND_MARKETS.find(entry => entry.code === code);
  return {
    online: market ? [website, ...market.marketplaces.map(({ name }) => ({ id: marketplaceId(name), label: name }))] : [],
    offline: market ? offlineChannels : [],
    areas: market?.areas ?? [],
  };
}

export function hasOfflineChannel(channels: string[]) {
  return offlineChannels.some(option => channels.includes(option.id));
}

export function savedChannelLocations(market: string, brand?: ChannelBrand) {
  if (!brand || findBrandMarket(brand.market ?? '')?.code !== market) return [];
  return (brand.locations ?? []).filter(location => isBrandLocation(market, location));
}

export function defaultChannelSelection(brand?: ChannelBrand, market = findBrandMarket(brand?.market ?? '')?.code ?? ''): ChannelSelection {
  if (!brand || findBrandMarket(brand.market ?? '')?.code !== market) return { market, channels: [], locations: [] };
  const marketplaces = brand.salesModel === 'physical' ? [] : (brand.marketplaces ?? []).flatMap(name => {
    const approved = findMarketplaceName(market, name);
    return approved ? [marketplaceId(approved)] : [];
  });
  const physical = brand.salesModel === 'physical' || brand.salesModel === 'both';
  return {
    market,
    channels: [...new Set([
      ...(brand.salesModel !== 'physical' && brand.sellsOnWebsite ? [website.id] : []),
      ...marketplaces,
      ...(physical && savedChannelLocations(market, brand).length ? ['physical-store'] : []),
    ])],
    locations: physical ? savedChannelLocations(market, brand) : [],
  };
}

export function changeChannelMarket(value: ChannelSelection, market: string): ChannelSelection {
  const options = channelOptions(market);
  const allowed = new Set([...options.online, ...options.offline].map(option => option.id));
  return { market, channels: value.channels.filter(id => allowed.has(id)), locations: [] };
}

export function readChannelSelection(value: unknown, brand?: ChannelBrand): ChannelSelection | null {
  if (!value || typeof value !== 'object') return null;
  const { market, channels, locations } = value as Partial<ChannelSelection>;
  if (typeof market !== 'string' || !CHANNEL_MARKETS.some(option => option.code === market) ||
    !Array.isArray(channels) || !channels.length || !Array.isArray(locations) || locations.length > 25) return null;
  const options = channelOptions(market);
  const allowed = new Set([...options.online, ...options.offline].map(option => option.id));
  if (channels.length > allowed.size || channels.some(id => !allowed.has(id)) || new Set(channels).size !== channels.length) return null;
  if (hasOfflineChannel(channels) !== Boolean(locations.length) || new Set(locations).size !== locations.length ||
    locations.some(location => typeof location !== 'string' || location.length > 180 || !isBrandLocation(market, location))) return null;
  if (brand) {
    const allowedLocations = new Set([...options.areas, ...savedChannelLocations(market, brand)]);
    if (locations.some(location => !allowedLocations.has(location))) return null;
  }
  return { market, channels, locations };
}

export function trendyolPreference(selection: ChannelSelection | null | undefined, market: string | undefined) {
  return market === 'TR' && selection?.market === 'TR' ? selection.channels.includes('trendyol') : undefined;
}
