import { buildWeeklyReport, DEFAULT_WEEKLY_SECTIONS, type WeeklyObservation, type WeeklyState } from '@/src/lib/weekly-competition';
import type { Brand } from '@/src/lib/brand-workspace';
import type { ArenaSnapshot, ProductObservation } from '@/src/lib/arena-data';
import type { UserProduct } from '@/src/hooks/useMyProducts';

const firstUrl = 'https://northline.example/linen-cover';
const priorDate = '2026-12-14T06:00:00Z';
const currentDate = '2026-12-21T06:00:00Z';
const own: WeeklyObservation = {
  name: 'Northline linen cushion cover', url: firstUrl, price: 28, currency: 'GBP', availability: 'in stock', rating: 4.6, reviewCount: 81, themes: ['Packaging'],
};
const rivalA: WeeklyObservation = {
  ...own, name: 'Fieldstone linen cushion cover', url: 'https://fieldstone.example/linen-cover', price: 25, reviewCount: 64, themes: ['Delivery'],
};
const rivalB: WeeklyObservation = {
  ...own, name: 'Marsh & Mill linen cover', url: 'https://marshandmill.example/linen-cover', price: 29, reviewCount: 48, themes: [],
};
const previous = { ...buildWeeklyReport('GB', own, [rivalA, rivalB]), observedAt: priorDate };
const report = {
  ...buildWeeklyReport('GB', { ...own, price: 26, rating: 4.7, reviewCount: 92 }, [
    { ...rivalA, price: 24, reviewCount: 70 },
    { ...rivalB, price: 27, availability: 'out of stock' },
    { ...rivalB, name: 'Wren Home linen cover', url: 'https://wren.example/linen-cover', price: 23, reviewCount: 12 },
  ], previous),
  observedAt: currentDate,
};

export function previewWeekly(brand: Brand): WeeklyState {
  const catalog = brand.details.products ?? [];
  const entries = catalog.some(product => product.url === firstUrl) ? [
    { product_url: firstUrl, week_start: '2026-12-21', status: 'ready' as const, sections: DEFAULT_WEEKLY_SECTIONS, report },
    { product_url: firstUrl, week_start: '2026-12-14', status: 'ready' as const, sections: DEFAULT_WEEKLY_SECTIONS, report: previous },
  ] : [];
  return { tracked: entries.length ? [firstUrl] : [], sections: DEFAULT_WEEKLY_SECTIONS, reports: entries, budgetFull: false };
}

function arenaSnapshot(observed_at: string, price: number): ArenaSnapshot {
  const product = (item: WeeklyObservation, price: number): ProductObservation => ({
    name: item.name, source_url: item.url, current_price: '£' + price, original_price: null,
    currency: 'GBP', price_amount: price, total_reviews: item.reviewCount, average_rating: item.rating,
    observed_at, data_status: 'observed', analyzed_reviews_count: 2, recent_10_reviews: ['Arrived well packaged.'],
    badges_and_campaigns: [],
  });
  return {
    schema_version: 2, observed_at, platform: 'website', my_product: product(own, price),
    competitor_products: [product(rivalA, 25), product(rivalB, 29)],
    competitor_brands: [{ name: 'Fieldstone', store_rating: 'Unavailable', estimated_traffic_or_followers: 'Unavailable', general_campaigns: ['Free delivery on orders over £50'], new_product_variations: ['Natural linen'] }],
    market_intelligence: {
      market_momentum: 'Example scan observed linen covers advertised with natural finishes and removable inserts.',
      top_3_keywords: ['linen cushion cover', 'natural linen'],
      top_5_complaints_and_insights: ['Shoppers ask for clearer sizing information.'], top_3_market_leaders: ['Fieldstone'],
    },
    sources: [{ url: own.url, title: own.name, observed_at, method: 'web' }], warnings: [],
  };
}

export const previewArena: UserProduct[] = [{
  id: '33333333-3333-4333-8333-333333333333', product_link: firstUrl, category: 'Home textiles', platform: 'website',
  created_at: priorDate, updated_at: '2026-12-20T09:00:00Z', competitor_brands: ['Fieldstone'], competitor_products: [rivalA.url, rivalB.url],
  latest_data: arenaSnapshot('2026-12-20T09:00:00Z', 28), historical_data: [arenaSnapshot(priorDate, 30)],
}];
