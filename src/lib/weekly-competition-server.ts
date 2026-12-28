import type { SupabaseClient } from '@supabase/supabase-js';
import { findAuditMarket, type AuditMarket } from './audit-markets';
import { catalogItems } from './product-hub';
import { buildCompetitionEvidence, hasComparableProductName, hasReviewThemes, marketAcceptsListing, MIN_VERIFIED_RIVALS, normalizedText, packFromLabel, productChannel, productTerms, selectCompetition } from './competition-evidence';
import { isTrendyolProduct, mergeMarketplaceObservations, readPublishedMarketplaceBlock, readTrendyolListings, trendyolCompetitionCategory, trendyolCompetitionCategoryName, trendyolCompetitionProductId, trendyolCompetitionReviews } from './marketplace-competition-source';
import type { BrandProduct } from './brand-catalog';
import type { BrandDetails } from './brand-workspace';
import { readChannelSelection, trendyolPreference } from './channel-selection';
import { canonicalUrl } from './arena-data';
import { publicUrl } from './input-validation';
import { AccessError } from './server-access';
import { observeWeeklyProduct } from './weekly-product-source';
import { buildWeeklyReport, competitionDay, isPriorCompetitionPeriod, type WeeklyObservation, type WeeklyReport, type WeeklySetting, type WeeklyState } from './weekly-competition';

export type CompetitionTarget = {
  product_url: string;
  brand_name: string;
  market: string;
  categories: string[];
  marketplaces?: string[];
  alternateUrls?: string[];
  trendyolEnabled?: boolean;
  product: BrandProduct;
  previous_report: WeeklyReport | null;
};

type WeeklyJob = CompetitionTarget & { brand_id: string; week_start: string; claim_id: string };

function weeklyError(error: { code: string; message: string }) {
  if (error.code === '42501') return new AccessError('Weekly reports require an active Pro brand.', 403, 'PRO_BRAND_REQUIRED');
  if (error.code === '23514') return new AccessError('Track up to 20 products per Pro brand.', 409, 'WEEKLY_TRACKING_LIMIT');
  if (error.code === '22023') return new AccessError(error.message, 422, 'INVALID_WEEKLY_SETTINGS');
  return new AccessError('Weekly reports are temporarily unavailable.', 503, 'WEEKLY_REPORTS_UNAVAILABLE');
}

export async function readWeeklyState(admin: SupabaseClient, userId: string, brandId: string, setting?: WeeklySetting): Promise<WeeklyState> {
  const identity = { p_user_id: userId, p_brand_id: brandId };
  const { data, error } = setting ? await admin.rpc('compete_weekly_configure', {
    ...identity,
    p_sections: setting.action === 'template' ? setting.sections : null,
    p_url: setting.action === 'track' ? setting.productUrl : null,
    p_enabled: setting.action === 'track' ? setting.enabled : null,
  }) : await admin.rpc('compete_weekly_state', identity);
  if (error) throw weeklyError(error);
  return data as WeeklyState;
}

type Discovery = { url: string; raw: string };

async function discoverCompetitors(query: string, market: AuditMarket, channels: string[], signal: AbortSignal, trendyolCategory = false, categoryName?: string): Promise<Discovery[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) {
    console.warn('Competition source is not configured', { source: 'Tavily' });
    return [];
  }
  try {
    // A single Basic search, including raw page text. Explicitly prevent dynamic credit upgrades.
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: trendyolCategory ? `${categoryName ?? query} Trendyol resmi ürün kategorisi` :
          [query, market.label, channels.join(', '), market.code === 'TR'
            ? 'fiyat yorum en çok satan karşılaştırılabilir ürünler kategori sayfası' : 'comparable products bestselling price reviews'].join(' '),
        ...(trendyolCategory ? { include_domains:['trendyol.com'] } : {}),
        country: market.code === 'TR' ? 'turkey' : market.label.toLowerCase(),
        search_depth: 'basic', auto_parameters: false, include_answer: false, include_raw_content: 'markdown', max_results: 20,
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      console.warn('Competition source request failed', { source: 'Tavily', status: response.status });
      return [];
    }
    const { results } = await response.json();
    if (!Array.isArray(results)) return [];
    return results.slice(0, 20).flatMap(item => {
      const url = publicUrl(item?.url);
      if (!url?.startsWith('https:') || !marketAcceptsListing(url, market.code, market.amazonHost)) return [];
      const channel = productChannel(url);
      if (channels.length && channel !== 'Website' && !channels.includes(channel)) return [];
      return [{ url, raw: typeof item?.raw_content === 'string' ? item.raw_content.slice(0, 100_000) : '' }];
    });
  } catch {
    console.warn('Competition source did not respond', { source: 'Tavily', timedOut: signal.aborted });
    return [];
  }
}

async function trendyolDataset(input: Record<string, unknown>, cap: string, signal: AbortSignal, timeout: string) {
  const key = process.env.APIFY_API_TOKEN;
  const reviewStage = input.reviewRatings ? 'low-rated reviews' : 'recent reviews';
  const stage = input.reviewsOnly ? reviewStage : input.sort === 'bestSeller' ? 'ranked listings' : 'product search';
  if (!key) {
    console.warn('Competition source is not configured', { source: 'Apify Trendyol', stage });
    return [];
  }
  const endpoint = 'https://api.apify.com/v2/acts/scrapersdelight~trendyol-scraper/run-sync-get-dataset-items?' +
    new URLSearchParams({ maxTotalChargeUsd: cap, timeout, restartOnError: 'false', forcePermissionLevel: 'LIMITED_PERMISSIONS' });
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storefronts:['TR'], maxConcurrency:4, includeSponsored:false, includeRawData:false,
        proxyConfiguration:{ useApifyProxy:false }, ...input,
      }),
      signal, redirect: 'error',
    });
    if (!response.ok) {
      console.warn('Competition source request failed', { source: 'Apify Trendyol', stage, status: response.status });
      return [];
    }
    const data: unknown = await response.json();
    return Array.isArray(data) ? data : [];
  } catch {
    console.warn('Competition source did not respond', { source: 'Apify Trendyol', stage, timedOut: signal.aborted });
    return [];
  }
}

function priorTrendyolCategory(previous: WeeklyReport | null) {
  if (!previous?.competition) return undefined;
  for (const offer of [...previous.competition.ownOffers, ...previous.competitors]) {
    for (const item of offer.demand ?? []) {
      const category = item.kind === 'rank' && item.metric === 'bestselling' && trendyolCompetitionCategory(item.url);
      if (category && new URL(item.url).searchParams.get('sst') === 'BEST_SELLER') return category;
    }
  }
}

// A listing's internal category ID is not necessarily the ID of its public sales ranking.
const verifiedTrendyolCategoryLinks: Readonly<Record<string, string>> = {
  'gurme ve organik urunler': 'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996',
};

function categoryKey(name: string) {
  return normalizedText(name.replaceAll('&', ' ve ')).replace(/\s+/g, ' ').trim();
}

export function rankTrendyolCategories(discovered: Discovery[], terms: string[], ownLinks: string[], categoryName?: string) {
  const owned = new Set(ownLinks.flatMap(url => trendyolCompetitionProductId(url) ?? []));
  return discovered.flatMap(result => {
    const url = trendyolCompetitionCategory(result.url);
    if (!url) return [];
    const matches = [...result.raw.matchAll(/\/(?:[a-z0-9-]+)\/([a-z0-9-]+)-p-(\d+)\b/gi)];
    const productIds = new Set(matches.filter(([, slug]) => hasComparableProductName(slug.replaceAll('-', ' '), terms))
      .map(([, , id]) => id));
    const includesOwned = [...productIds].some(id => owned.has(id));
    const exactCategory = categoryName && categoryKey(new URL(url).pathname.slice(1).replace(/-x-c\d+$/, '').replaceAll('-', ' ')) === categoryKey(categoryName);
    return productIds.size || exactCategory ? [{ url, includesOwned, listings:productIds.size }] : [];
  }).sort((left, right) => Number(right.includesOwned) - Number(left.includesOwned) || right.listings - left.listings);
}

async function observeTrendyol(query: string, brand: string, known: string[], category: string | undefined, signal: AbortSignal, onDemand: boolean) {
  // Leave part of the existing search allowance for the tracked product's own reviews.
  const data = category ? await trendyolDataset({
    startUrls:[category], sort:'bestSeller', maxResults:onDemand ? 100 : 48,
  }, onDemand ? '0.038' : '0.0192', signal, onDemand ? '17' : '12') : await trendyolDataset({
    searchQueries:[query], startUrls:known.filter(isTrendyolProduct).slice(0, 5), maxResults:onDemand ? 16 : 10,
    includeReviews:true, maxReviewsPerProduct:onDemand ? 5 : 2, reviewSort:'newest',
  }, onDemand ? '0.062' : '0.0196', signal, onDemand ? '24' : '16');
  const listings = readTrendyolListings(data, category);
  const comparable = listings.filter(item => hasComparableProductName(item.name, query.split(' ')));
  const owned = comparable.filter(item => normalizedText(item.brand ?? '') === normalizedText(brand));
  const ownedIds = owned.flatMap(item => trendyolCompetitionProductId(item.url) ?? []);
  const ownId = known.flatMap(url => trendyolCompetitionProductId(url) ?? []).find(id => ownedIds.includes(id)) ?? ownedIds[0];
  const rivalIds = category ? [...new Set(comparable.filter(item => !owned.includes(item))
    .slice(0, onDemand ? 8 : 5)
    .flatMap(item => trendyolCompetitionProductId(item.url) ?? []))]
    : [];
  const ids = ownId ? [ownId, ...rivalIds] : rivalIds;
  const reviewInput = { reviewsOnly:true, includeReviews:true, reviewSort:'newest' };
  const lowRatingInput = { ...reviewInput, reviewRatings:['1', '2'] };
  // The review caps still total $0.0024 weekly and $0.025 on demand.
  const [ownLowRated, recent, rivalLowRated] = await Promise.all([
    ownId ? trendyolDataset({ ...lowRatingInput, productIds:[ownId], maxResults:1, maxReviewsPerProduct:onDemand ? 5 : 2 },
      onDemand ? '0.001' : '0.0004', signal, onDemand ? '16' : '12') : [],
    category && ids.length ? trendyolDataset({ ...reviewInput, productIds:ids, maxResults:ids.length, maxReviewsPerProduct:onDemand ? 5 : 1 },
      onDemand ? '0.015' : '0.0011', signal, onDemand ? '14' : '10') : [],
    rivalIds.length ? trendyolDataset({ ...lowRatingInput, productIds:rivalIds, maxResults:rivalIds.length, maxReviewsPerProduct:onDemand ? 3 : 1 },
      onDemand ? '0.009' : '0.0009', signal, onDemand ? '14' : '10') : [],
  ]);
  const lowRated = [...ownLowRated, ...rivalLowRated];
  const lowRatings = trendyolCompetitionReviews(lowRated);
  const reviews = trendyolCompetitionReviews([...data, ...recent, ...lowRated]);
  return listings.map(item => {
    const id = trendyolCompetitionProductId(item.url) ?? '';
    const feedback = reviews.get(id);
    if (feedback && lowRatings.get(id)?.negative) feedback.focusedLowRatings = true;
    return feedback ? { ...item, feedback, themes:feedback.topics.map(topic => topic.topic) } : item;
  });
}

async function findTrendyolCategory(query: string, terms: string[], links: string[], market: AuditMarket, signal: AbortSignal) {
  const productId = links.flatMap(url => trendyolCompetitionProductId(url) ?? [])[0];
  const seed = await trendyolDataset(productId ? { productIds:[productId], maxResults:1 } :
    { searchQueries:[query], maxResults:1 }, '0.0004', signal, '12');
  const name = trendyolCompetitionCategoryName(seed, terms);
  const key = name && categoryKey(name);
  const verified = key && Object.hasOwn(verifiedTrendyolCategoryLinks, key) ? verifiedTrendyolCategoryLinks[key] : undefined;
  const categorySearch = verified ? [] : await discoverCompetitors(query, market, ['Trendyol'], signal, true, name);
  return { category: verified ?? rankTrendyolCategories(categorySearch, terms, links, name)[0]?.url, categorySearch };
}

export async function identifyTrendyolProduct(url: string, signal: AbortSignal) {
  const id = trendyolCompetitionProductId(url);
  if (!id) return undefined;
  const rows = await trendyolDataset({ productIds:[id], maxResults:1 }, '0.008', signal, '10');
  return readTrendyolListings(rows).find(item => trendyolCompetitionProductId(item.url) === id &&
    !!item.collectedAt && competitionDay(Date.parse(item.collectedAt)) === competitionDay(Date.now()));
}

export async function collectTrendyolIdea(query: string) {
  const terms = productTerms(query).slice(0, 5);
  if (!terms.length) throw new CompetitionCoverageError('Enter a specific product name to find comparable Trendyol listings.');
  const signal = AbortSignal.timeout(35_000);
  const market = findAuditMarket('TR')!;
  const { category } = await findTrendyolCategory(terms.join(' '), terms, [], market, signal);
  const listings = await observeTrendyol(terms.join(' '), '', [], category, signal, true);
  const today = competitionDay(Date.now());
  const found = keepReviewedRivals(selectCompetition(null, listings.filter(item => item.collectedAt &&
    competitionDay(Date.parse(item.collectedAt)) === today), '', terms, ['Trendyol']));
  const evidence = buildCompetitionEvidence(found);
  if (found.competitors.length < MIN_VERIFIED_RIVALS || !hasReviewThemes(evidence.categoryFeedback)) {
    throw new CompetitionCoverageError('Five comparable Trendyol listings with verified demand and review coverage are required.');
  }
  return { competitors: found.competitors, evidence };
}

function keepReviewedRivals(found: ReturnType<typeof selectCompetition>) {
  const competitors = found.competitors.filter(item => item.feedback?.sampled);
  return { ...found, competitors, coverage: { ...found.coverage, verified: competitors.length } };
}

export class CompetitionCoverageError extends Error {}

export async function collectWeeklyReport(job: CompetitionTarget, onDemand = false): Promise<WeeklyReport> {
  const market = findAuditMarket(job.market);
  if (!market) throw new CompetitionCoverageError('The product market could not be verified.');
  const startedAt = new Date();
  const signal = AbortSignal.timeout(onDemand ? 35_000 : 28_000);
  const initialTerms = productTerms(job.product.name, job.brand_name).slice(0, 5);
  if (!initialTerms.length) throw new CompetitionCoverageError('A product name specific enough to identify direct competitors is required.');
  const query = initialTerms.join(' ');
  const channels = job.marketplaces ?? [];
  const previous = job.previous_report?.market === market.code &&
    (!job.previous_report.sku || job.previous_report.sku === job.product.sku) ? job.previous_report : null;
  if (onDemand && previous && !isPriorCompetitionPeriod(previous.observedAt, startedAt.getTime())) {
    throw new CompetitionCoverageError('A verified observation from a different day in the past 31 days is needed for comparison.');
  }
  const known = [...(job.alternateUrls ?? []), ...(previous?.competition?.ownOffers.map(item => item.url) ?? []),
    ...(previous?.competitors.map(item => item.url) ?? [])]
    .flatMap(value => { const url = publicUrl(value); return url?.startsWith('https:') ? [url] : []; });
  const actorLinks = [job.product_url, ...known.filter(url => canonicalUrl(url) !== canonicalUrl(job.product_url))];
  const hasTrendyol = market.code === 'TR' && (job.trendyolEnabled ?? (channels.includes('Trendyol') || isTrendyolProduct(job.product_url)));
  const target = observeWeeklyProduct(job.product_url, signal, job.product.sku);

  const priorCategory = hasTrendyol ? priorTrendyolCategory(previous) : undefined;
  const needsCategory = hasTrendyol && !priorCategory;
  const genericDiscovery = !needsCategory || onDemand && channels.some(channel => channel !== 'Trendyol')
    ? discoverCompetitors(query, market, channels, signal) : Promise.resolve([]);
  const { category, categorySearch } = needsCategory
    ? await findTrendyolCategory(query, initialTerms, actorLinks, market, signal)
    : { category: priorCategory, categorySearch: [] };
  const actor = hasTrendyol ? observeTrendyol(query, job.brand_name, actorLinks, category, signal, onDemand) : Promise.resolve([]);
  const discovered = [...categorySearch, ...await genericDiscovery];
  const raw = new Map(discovered.map(item => [canonicalUrl(item.url), item.raw]));
  const candidates = [...known, ...discovered.map(item => item.url)].filter((url, index, all) => !trendyolCompetitionCategory(url) &&
    canonicalUrl(url) !== canonicalUrl(job.product_url) && all.findIndex(item => canonicalUrl(item) === canonicalUrl(url)) === index &&
    marketAcceptsListing(url, market.code, market.amazonHost) &&
    (job.trendyolEnabled !== false || productChannel(url) !== 'Trendyol')).slice(0, 16);
  const publicOffers = Promise.all(candidates.map(url => observeWeeklyProduct(url, signal)));
  const [own, direct, trendyol] = await Promise.all([target, publicOffers, actor]);
  const hydrate = (item: WeeklyObservation) => {
    const found = raw.get(canonicalUrl(item.url));
    return found ? readPublishedMarketplaceBlock(found, item) : item;
  };
  const preferred = new Set(known.map(canonicalUrl));
  const currentDay = competitionDay(startedAt.getTime());
  const currentTrendyol = trendyol.filter(item => item.collectedAt && competitionDay(Date.parse(item.collectedAt)) === currentDay);
  const merged = mergeMarketplaceObservations([...currentTrendyol, ...direct.filter((item): item is WeeklyObservation => item !== null)].map(hydrate))
    .sort((left, right) => Number(preferred.has(canonicalUrl(right.url))) - Number(preferred.has(canonicalUrl(left.url))));
  const ownedListing = merged.find(item => canonicalUrl(item.url) === canonicalUrl(job.product_url));
  const original = own && ownedListing ? mergeMarketplaceObservations([ownedListing, hydrate(own)])[0] : own ? hydrate(own) : ownedListing;
  const complete = (item: WeeklyObservation) => marketAcceptsListing(item.url, market.code, market.amazonHost) &&
    item.price !== null && !!item.currency && !!item.availability && item.rating !== null && item.reviewCount !== null && Array.isArray(item.promotions);
  const pack = original?.netContent ?? packFromLabel(job.product.name);
  const alternates = pack ? merged.filter(item => complete(item) && normalizedText(item.brand ?? '') === normalizedText(job.brand_name) &&
    item.netContent?.unit === pack.unit && item.netContent.amount === pack.amount && hasComparableProductName(item.name, initialTerms)) : [];
  const previousListing = previous?.product?.url ? canonicalUrl(previous.product.url) : '';
  const previousOffer = alternates.find(item => previousListing === canonicalUrl(item.url));
  const product = previousOffer ?? (original && complete(original) ? original : alternates[0]);
  if (!product) {
    throw new CompetitionCoverageError('The product price, availability, customer ratings and public promotions could not all be verified.');
  }
  const offers = selectCompetition(product, merged.filter(item => marketAcceptsListing(item.url, market.code, market.amazonHost)),
    job.brand_name, initialTerms, channels);
  if (offers.competitors.length < MIN_VERIFIED_RIVALS) {
    throw new CompetitionCoverageError(`Only ${offers.competitors.length} of ${MIN_VERIFIED_RIVALS} required rivals had verifiable sales or a published sales rank and complete offer data.`);
  }
  const found = job.trendyolEnabled === true ? keepReviewedRivals(offers) : offers;
  if (job.trendyolEnabled === true) {
    const offer = found.ownOffers.find(item => isTrendyolProduct(item.url));
    if (!offer?.feedback || !hasReviewThemes(offer.feedback)) {
      throw new CompetitionCoverageError('Positive and negative reviews could not both be verified for this Trendyol offer.');
    }
  }
  const observedAt = product.collectedAt ? new Date(product.collectedAt) : startedAt;
  const baseline = previous && isPriorCompetitionPeriod(previous.observedAt, observedAt.getTime()) ? previous : null;
  const competition = buildCompetitionEvidence(found, baseline, observedAt.getTime());
  if (competition.productFeedback.sampled < 2 || competition.categoryFeedback.sampled < 5 ||
    found.competitors.filter(item => item.feedback?.sampled).length < MIN_VERIFIED_RIVALS ||
    !hasReviewThemes(competition.productFeedback) || !hasReviewThemes(competition.categoryFeedback)) {
    throw new CompetitionCoverageError('Positive and negative review themes could not both be verified for the product and category.');
  }
  const phase = competition.comparison?.ready ? 'report' : 'observation';
  if (onDemand && baseline && phase !== 'report') {
    if (competition.comparison?.unresolvedLaunches) throw new CompetitionCoverageError('Launch dates could not be verified for all fast-rising rivals.');
    throw new CompetitionCoverageError(`A comparison needs verified price and demand history for your product and at least ${MIN_VERIFIED_RIVALS} rival products.`);
  }
  return { ...buildWeeklyReport(market.code, product, found.competitors, baseline, observedAt), sku: job.product.sku, phase, competition };
}

async function finishWeeklyJob(admin: SupabaseClient, job: WeeklyJob) {
  const claim = { p_brand_id: job.brand_id, p_url: job.product_url, p_week: job.week_start, p_claim: job.claim_id };
  const eligibility = await admin.rpc('compete_weekly_run_allowed', claim);
  if (eligibility.error) throw new Error('Weekly eligibility could not be confirmed.');
  const report = eligibility.data === true ? await collectWeeklyReport(job).catch(cause => {
    console.warn('Weekly competition evidence unavailable', { reason: cause instanceof CompetitionCoverageError ? cause.message : 'Source request failed' });
    return null;
  }) : null;
  const { data, error } = await admin.rpc('compete_weekly_finish', { ...claim, p_report: report });
  if (error) throw new Error('Weekly report result could not be persisted.');
  return data === 'ready' && report?.phase === 'report';
}

export async function refreshWeeklyReports(admin: SupabaseClient) {
  const { data, error } = await admin.rpc('compete_weekly_claim', { p_now: new Date().toISOString(), p_limit: 20 });
  if (error || !Array.isArray(data)) throw new Error('Weekly report jobs could not be reserved.');
  const jobs = data as WeeklyJob[];
  if (!jobs.length) return { attempted: 0, ready: 0, incomplete: 0, persistErrors: 0 };
  const ids = [...new Set(jobs.map(job => job.brand_id))];
  const [brands, preferences] = await Promise.all([
    admin.from('compete_brands').select('id,details').in('id', ids),
    admin.from('compete_channel_preferences').select('brand_id,product_key,selection').eq('use_case', 'products').in('brand_id', ids),
  ]);
  if (brands.error || preferences.error) throw new Error('Weekly report channels could not be loaded.');
  const catalogByBrand = new Map((brands.data ?? []).map(brand => [brand.id, {
    details: brand.details as BrandDetails,
    entries: catalogItems(Array.isArray(brand.details?.products) ? brand.details.products : []),
  }]));
  const selectionsByProduct = new Map((preferences.data ?? []).map(row => [JSON.stringify([row.brand_id, row.product_key]), row.selection]));
  for (const job of jobs) {
    const catalog = catalogByBrand.get(job.brand_id);
    const entry = catalog?.entries.find(item => item.urls.includes(job.product_url));
    const selection = entry ? readChannelSelection(selectionsByProduct.get(JSON.stringify([job.brand_id, entry.key])), catalog?.details) : null;
    const trendyol = trendyolPreference(selection, findAuditMarket(job.market)?.code);
    job.trendyolEnabled = trendyol;
    job.marketplaces = trendyol === true ? ['Trendyol'] : trendyol === false
      ? catalog?.details.marketplaces?.filter(channel => channel !== 'Trendyol') : catalog?.details.marketplaces;
    job.alternateUrls = entry?.urls;
  }
  let ready = 0;
  let persistErrors = 0;
  for (let offset = 0; offset < jobs.length; offset += 5) {
    const outcomes = await Promise.allSettled(jobs.slice(offset, offset + 5).map(job => finishWeeklyJob(admin, job)));
    ready += outcomes.filter(result => result.status === 'fulfilled' && result.value).length;
    persistErrors += outcomes.filter(result => result.status === 'rejected').length;
  }
  return { attempted: jobs.length, ready, incomplete: jobs.length - ready, persistErrors };
}
