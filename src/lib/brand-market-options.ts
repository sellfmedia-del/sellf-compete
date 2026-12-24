import { BRAND_MARKET_AREAS } from './brand-market-areas';

type Marketplace = { name: string; pilot?: boolean; aliases?: string[] };
const markets: Record<keyof typeof BRAND_MARKET_AREAS, { label: string; aliases: string[]; marketplaces: Marketplace[] }> = {
  TR: { label: 'Türkiye', aliases: ['Turkey', 'Turkiye'], marketplaces: [
    { name: 'Trendyol' }, { name: 'Hepsiburada' }, { name: 'Amazon.com.tr', aliases: ['Amazon TR', 'Amazon Turkey'] },
    { name: 'Pazarama', pilot: true }, { name: 'n11', pilot: true }, { name: 'Boyner', pilot: true },
  ] },
  US: { label: 'United States', aliases: ['USA', 'ABD', 'United States of America'], marketplaces: [
    { name: 'Amazon.com', aliases: ['Amazon US'] }, { name: 'Walmart Marketplace', aliases: ['Walmart'] },
  ] },
  GB: { label: 'United Kingdom', aliases: ['UK', 'Great Britain', 'Britain', 'England', 'Birleşik Krallık', 'İngiltere'], marketplaces: [
    { name: 'Amazon.co.uk', aliases: ['Amazon UK'] },
  ] },
  DE: { label: 'Germany', aliases: ['Deutschland', 'Almanya'], marketplaces: [{ name: 'Amazon.de', aliases: ['Amazon DE'] }] },
  FR: { label: 'France', aliases: ['Fransa'], marketplaces: [{ name: 'Amazon.fr', aliases: ['Amazon FR'] }] },
  ES: { label: 'Spain', aliases: ['España', 'İspanya'], marketplaces: [{ name: 'Amazon.es', aliases: ['Amazon ES'] }] },
  IT: { label: 'Italy', aliases: ['Italia', 'İtalya'], marketplaces: [{ name: 'Amazon.it', aliases: ['Amazon IT'] }] },
  NL: { label: 'Netherlands', aliases: ['Nederland', 'The Netherlands', 'Holland', 'Hollanda'], marketplaces: [{ name: 'Amazon.nl', aliases: ['Amazon NL'] }] },
  BE: { label: 'Belgium', aliases: ['Belgique', 'België', 'Belçika'], marketplaces: [{ name: 'Amazon.com.be', aliases: ['Amazon BE'] }] },
  PL: { label: 'Poland', aliases: ['Polska', 'Polonya'], marketplaces: [{ name: 'Allegro', pilot: true, aliases: ['Allegro.pl'] }] },
};

export const BRAND_MARKETS = Object.entries(markets).map(([code, market]) => ({
  ...market,
  code,
  areas: BRAND_MARKET_AREAS[code as keyof typeof BRAND_MARKET_AREAS],
}));

function key(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
}

export function findBrandMarket(value: string) {
  const normalized = key(value);
  return BRAND_MARKETS.find(({ code, label, aliases }) => [code, label, ...aliases].some(name => key(name) === normalized));
}

export function findMarketplaceName(market: string, entry: string) {
  const normalized = key(entry);
  return findBrandMarket(market)?.marketplaces.find(({ name, aliases = [] }) =>
    [name, ...aliases].some(label => key(label) === normalized),
  )?.name;
}

const locationSeparator = ' · ';

export function brandLocationLabel(area: string, storeName: string) {
  return storeName.trim() ? area + locationSeparator + storeName.trim() : area;
}

export function isBrandLocation(market: string, location: string) {
  const [area] = location.split(locationSeparator, 1);
  return findBrandMarket(market)?.areas.includes(area) ?? false;
}
