import type { AuditObjectiveSelection } from './audit-objectives';
import { auditDemand, auditTarget, isAuditCandidate } from './audit-insights';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findAuditMarket, type AuditMarket } from './audit-markets';
import { catalogItems } from './product-hub';
import { buildCompetitionEvidence, hasComparableProductName, hasMarketEvidence, hasReviewThemes, marketAcceptsListing, MIN_VERIFIED_RIVALS, normalizedText, packFromLabel, productChannel, productTerms, samePackageCount, sameVariant, selectCompetition } from './competition-evidence';
import { isTrendyolProduct, mergeMarketplaceObservations, preferTrackedTrendyolOffers, readPublishedMarketplaceBlock, readTrendyolListings, trendyolCompetitionCategory, trendyolCompetitionCategoryName, trendyolCompetitionProductId, trendyolCompetitionReviews } from './marketplace-competition-source';
import type { BrandProduct } from './brand-catalog';
import type { BrandDetails } from './brand-workspace';
import type { AuditMarketFocus } from './quick-audit';
import { defaultChannelSelection, readChannelSelection, trendyolPreference, type ChannelSelection } from './channel-selection';
import { ReportBudget, SINGLE_REPORT_USD, TAVILY_BASIC_USD, WEEKLY_ATTEMPT_USD } from './report-budget';
import { channelMarketplaces, collectChannelSources, readWalmartDeepCriticalReviews, reportCurrency, WALMART_WEEKLY_BATCH_CENTS,
  walmartListingId, type SharedWalmartRead, type WeeklyCategoryReads } from './verified-channel-sources';
import { linkRivalOffers, measureChannelFields, sourceFieldLabels, type ChannelReportEvidence, type ChannelSourceResult, type SourceAttempt } from './channel-report-evidence';
import { canonicalUrl, type ProductObservation } from './arena-data';
import { publicUrl } from './input-validation';
import { AccessError } from './server-access';
import { hasMarketplaceOfferIdentity, isTrendyolPrice, sameMarketplaceOffer } from './weekly-product-comparison';
import { observeWeeklyProduct } from './weekly-product-source';
import { discoverBoynerBestsellerLinks, recoverBoynerOffers, recoverPublisherProduct } from './structured-product-fallback';
import { collectHepsiburadaReviewBatch, HEPSIBURADA_WEEKLY_BATCH_CENTS, hepsiburadaListing, type SharedHepsiburadaRead } from './hepsiburada-review-source';
import type { ReportPublisher } from './publisher-retail-directory';
import { knownSortedCategory } from './publisher-category';
import { buildWeeklyReport, competitionDay, isPriorCompetitionPeriod, type WeeklyObservation, type WeeklyReport, type WeeklySetting, type WeeklyState } from './weekly-competition';

export type CompetitionTarget = {
  product_url: string;
  brand_name: string;
  publisher?: ReportPublisher;
  market: string;
  categories: string[];
  marketplaces?: string[];
  alternateUrls?: string[];
  relatedUrls?: string[];
  trendyolEnabled?: boolean;
  selection?: ChannelSelection;
  trendyolReference?: { url: string; category?: string };
  product: BrandProduct;
  previous_report: WeeklyReport | null;
  auditFocus?: AuditMarketFocus;
  objectiveSelection?: AuditObjectiveSelection;
};

type WeeklyJob = CompetitionTarget & { brand_id: string; week_start: string; claim_id: string };
type WeeklySourceReads = {
  categoryReads: WeeklyCategoryReads;
  sharedHepsiburadaReviews?: Promise<SharedHepsiburadaRead>;
  sharedWalmartReviews?: Promise<SharedWalmartRead>;
};

function sameChannelScope(left: ChannelSelection, right: ChannelSelection) {
  return left.market === right.market && [...left.channels].sort().join(',') === [...right.channels].sort().join(',') &&
    [...left.locations].sort().join(',') === [...right.locations].sort().join(',');
}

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

async function discoverCompetitors(query: string, market: AuditMarket, channels: string[], signal: AbortSignal, trendyolCategory = false,
  categoryName?: string, diagnostics?: SourceAttempt[]): Promise<Discovery[]> {
  const note = (status: SourceAttempt['status'], rows = 0, offers = 0, httpStatus?: number) =>
    diagnostics?.push({ source:'Tavily',status,rows,offers,...(httpStatus ? {httpStatus} : {}) });
  const boynerOnly = channels.length === 1 && channels[0] === 'Boyner';
  const key = process.env.TAVILY_API_KEY;
  if (!key) {
    console.warn('Competition source is not configured', { source: 'Tavily' });
    note('unconfigured');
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
        ...(trendyolCategory ? { include_domains:['trendyol.com'] } : boynerOnly ? {include_domains:['boyner.com.tr']} : {}),
        country: market.code === 'TR' ? 'turkey' : market.label.toLowerCase(),
        search_depth: 'basic', auto_parameters: false, include_answer: false, include_raw_content: 'markdown', max_results: 20,
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      console.warn('Competition source request failed', { source: 'Tavily', status: response.status });
      note('request-failed', 0, 0, response.status);
      return [];
    }
    const { results } = await response.json();
    if (!Array.isArray(results)) { note('invalid-response'); return []; }
    const found = results.slice(0, 20).flatMap(item => {
      const url = publicUrl(item?.url);
      if (!url?.startsWith('https:') || !marketAcceptsListing(url, market.code, market.amazonHost)) return [];
      const channel = productChannel(url);
      if (boynerOnly ? channel !== 'Boyner' : channels.length && channel !== 'Website' && !channels.includes(channel)) return [];
      return [{ url, raw: typeof item?.raw_content === 'string' ? item.raw_content.slice(0, 100_000) : '' }];
    });
    if (!found.length) note(results.length ? 'no-comparable-offers' : 'empty', results.length);
    return found;
  } catch {
    note(signal.aborted ? 'cancelled' : 'request-failed');
    console.warn('Competition source did not respond', { source: 'Tavily', timedOut: signal.aborted });
    return [];
  }
}

async function trendyolDataset(input: Record<string, unknown>, cap: string, signal: AbortSignal, timeout: string, attempts?: SourceAttempt[]) {
  const key = process.env.APIFY_API_TOKEN;
  const reviewStage = input.reviewRatings ? 'low-rated reviews' : 'recent reviews';
  const stage = input.reviewsOnly ? reviewStage : input.sort === 'bestSeller' ? 'ranked listings' : 'product search';
  const fields: SourceAttempt['fields'] = input.reviewsOnly ? input.reviewRatings ? ['critical-reviews'] : ['positive-reviews','critical-reviews'] :
    ['price','stock','sales','rank','rating','review-count','promotions'];
  const failed = (status: SourceAttempt['status'], httpStatus?: number) => attempts?.push({source:`Trendyol · ${stage}`,
    status,fields,rows:0,offers:0,...(httpStatus ? {httpStatus} : {})});
  if (!key) {
    console.warn('Competition source is not configured', { source: 'Apify Trendyol', stage });
    failed('unconfigured');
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
      failed('request-failed',response.status);
      return [];
    }
    const data: unknown = await response.json();
    if (!Array.isArray(data)) failed('invalid-response');
    else if (!data.length) failed('empty');
    return Array.isArray(data) ? data : [];
  } catch {
    console.warn('Competition source did not respond', { source: 'Apify Trendyol', stage, timedOut: signal.aborted });
    failed(signal.aborted ? 'cancelled' : 'request-failed');
    return [];
  }
}

function rankedTrendyolCategory(demand: unknown) {
  if (!Array.isArray(demand)) return undefined;
  for (const item of demand) {
    if (item?.kind !== 'rank' || item.metric !== 'bestselling' || !Number.isSafeInteger(item.position) ||
      item.position < 1 || typeof item.url !== 'string' || typeof item.scope !== 'string' || !item.scope.trim()) continue;
    const category = trendyolCompetitionCategory(item.url);
    if (category && new URL(item.url).searchParams.get('sst') === 'BEST_SELLER') return category;
  }
}

function priorTrendyolCategory(previous: WeeklyReport | null) {
  if (!previous?.competition) return undefined;
  for (const offer of [...previous.competition.ownOffers, ...previous.competitors]) {
    const category = rankedTrendyolCategory(offer.demand);
    if (category) return category;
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

async function observeTrendyol(query: string, brand: string, known: string[], category: string | undefined, signal: AbortSignal,
  onDemand: boolean, scheduled?: { productId?: string; seed: Promise<unknown[]>; compact?: boolean }, attempts?: SourceAttempt[],
  previousOffers: WeeklyObservation[] = [], pricingOnly = false, audit = false) {
  const reviewInput = { reviewsOnly:true, includeReviews:true, reviewSort:'newest' };
  const lowRatingInput = { ...reviewInput, reviewRatings:['1', '2'] };
  function ownLowReviews(productId: string) {
    return trendyolDataset({ ...lowRatingInput, productIds:[productId], maxResults:1, maxReviewsPerProduct:onDemand ? 5 : 2 },
      onDemand ? '0.001' : '0.0004', signal, onDemand ? '16' : '12',attempts);
  }
  function ownRecentReviews(productId: string) {
    return trendyolDataset({ ...reviewInput, productIds:[productId],
      maxResults:1, maxReviewsPerProduct:5 }, '0.0009', signal, '14',attempts);
  }
  const pinnedId = scheduled?.productId;
  const terms = query.split(' ');
  const keyword = terms.length === 2 && terms[1] === 'ozu' ? query : terms[0];
  const tracked = [...new Map(previousOffers.filter(item => isTrendyolPrice(item) && isTrendyolProduct(item.url) &&
    hasComparableProductName(item.name,terms)).map(item => [canonicalUrl(item.url),item])).values()].slice(0,onDemand ? 9 : 6);
  const trackedRead = tracked.length ? trendyolDataset({
    startUrls:tracked.map(item => {
      const url = new URL(item.url);
      const offer = item.marketplacePricing;
      if (offer?.sellerId && offer.itemNumber) {
        url.searchParams.set('merchantId',offer.sellerId);
        url.searchParams.set('itemNumber',offer.itemNumber);
      }
      return url.href;
    }),
    maxResults:tracked.length,includeDetails:false,
  }, onDemand ? '0.008' : '0.003',signal,onDemand ? '18' : '12') : undefined;
  // Start both product review samples while the category is still being read.
  const earlyOwnReviews = pinnedId && category ? ownLowReviews(pinnedId) : undefined;
  const earlyOwnRecent = pinnedId && category ? ownRecentReviews(pinnedId) : undefined;
  const data = category ? await trendyolDataset({
    startUrls:[category], sort:'bestSeller', maxResults:onDemand ? 100 : 16,
    // The actor retains the original unfiltered category position for matching rows.
    ...(!onDemand || tracked.length ? { includeKeywords:[keyword] } : {}),
  }, onDemand ? '0.038' : scheduled?.compact ? trackedRead ? '0.005' : '0.008' : trackedRead ? '0.0153' : '0.0183',
  signal, onDemand ? '20' : '14',attempts) : await trendyolDataset({
    searchQueries:[query], startUrls:known.filter(url => isTrendyolProduct(url) &&
      !tracked.some(item => canonicalUrl(item.url) === canonicalUrl(url))).slice(0, 5), maxResults:onDemand ? 16 : 10,
    includeReviews:!pricingOnly, ...(!pricingOnly ? {maxReviewsPerProduct:onDemand ? 5 : 2, reviewSort:'newest'} : {}),
  }, onDemand ? '0.062' : scheduled?.compact ? trackedRead ? '0.005' : '0.008' : trackedRead ? '0.0166' : '0.0196',
  signal, onDemand ? '24' : '16',attempts);
  const ranked = readTrendyolListings(data, category, audit);
  const trackedRows = trackedRead ? await trackedRead : [];
  const exact = readTrendyolListings(trackedRows.filter(row => row && typeof row === 'object' &&
    (!('requestedOfferMatched' in row) || row.requestedOfferMatched !== false)),undefined,audit);
  const listings = preferTrackedTrendyolOffers(ranked,exact,tracked);
  if (trackedRead) {
    const matched = exact.filter(item => tracked.some(prior => sameMarketplaceOffer(item,prior)));
    attempts?.push({source:'Trendyol · previous seller offers',fields:['price','stock','promotions'],
      rows:trackedRows.length,offers:matched.length,status:matched.length ? 'verified' : trackedRows.length ? 'identity-unverified' : 'empty'});
  }
  const comparable = listings.filter(item => hasComparableProductName(item.name, terms));
  if (data.length && !comparable.length) attempts?.push({source:'Trendyol · listings', status:listings.length ? 'no-comparable-offers' : 'unparsed',
    rows:data.length,offers:0});
  if (pricingOnly) return listings;
  const owned = comparable.filter(item => normalizedText(item.brand ?? '') === normalizedText(brand));
  // A pinned listing may be below the first page. Use only a fresh response for the same ID and brand.
  const supplemental = pinnedId && !owned.some(item => trendyolCompetitionProductId(item.url) === pinnedId)
    ? readTrendyolListings(await scheduled?.seed).find(item =>
      trendyolCompetitionProductId(item.url) === pinnedId && normalizedText(item.brand ?? '') === normalizedText(brand) &&
      hasComparableProductName(item.name, terms)) : undefined;
  if (supplemental) { listings.push(supplemental); owned.push(supplemental); }
  const ownedIds = owned.flatMap(item => trendyolCompetitionProductId(item.url) ?? []);
  const ownId = known.flatMap(url => trendyolCompetitionProductId(url) ?? []).find(id => ownedIds.includes(id)) ?? ownedIds[0];
  const rivals = onDemand ? comparable.filter(item => !owned.includes(item))
    : selectCompetition(owned[0] ?? null, comparable, brand, terms, ['Trendyol']).competitors;
  const rivalIds = category ? [...new Set(rivals.slice(0, onDemand ? 8 : MIN_VERIFIED_RIVALS)
    .flatMap(item => trendyolCompetitionProductId(item.url) ?? []))] : [];
  const ids = ownId && onDemand ? [ownId, ...rivalIds] : rivalIds;
  // Split the same $0.0009 weekly allowance across two listings with the most published reviews.
  // A slow listing no longer consumes the entire low-rating lookup.
  const weeklyLowRatedIds = onDemand ? [] : rivals.filter(item => rivalIds.includes(trendyolCompetitionProductId(item.url) ?? ''))
    .sort((a, b) => (b.reviewCount ?? 0) - (a.reviewCount ?? 0)).slice(0, 2)
    .flatMap(item => trendyolCompetitionProductId(item.url) ?? []);
  const [ownLowRated, productRecent, recent, rivalLowRated] = await Promise.all([
    earlyOwnReviews ?? (ownId ? ownLowReviews(ownId) : []),
    earlyOwnRecent ?? (!onDemand && category && ownId ? ownRecentReviews(ownId) : []),
    category && ids.length ? trendyolDataset({ ...reviewInput, productIds:ids, maxResults:ids.length, maxReviewsPerProduct:onDemand ? 5 : 1 },
      onDemand ? '0.015' : '0.0011', signal, onDemand ? '14' : '16',attempts) : [],
    onDemand && rivalIds.length
      ? trendyolDataset({ ...lowRatingInput, productIds:rivalIds, maxResults:rivalIds.length, maxReviewsPerProduct:3 }, '0.009', signal, '14',attempts)
      : Promise.all(weeklyLowRatedIds.map(productId => trendyolDataset({
        ...lowRatingInput, productIds:[productId], maxResults:1, maxReviewsPerProduct:2,
      }, '0.00045', signal, '16',attempts))).then(results => results.flat()),
  ]);
  const lowRated = [...ownLowRated, ...rivalLowRated];
  const lowRatings = trendyolCompetitionReviews(lowRated);
  const reviews = trendyolCompetitionReviews([...data, ...recent, ...productRecent, ...lowRated],audit);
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

async function resolveScheduledCategory(seed: Promise<unknown[]>, earlySearch: Promise<Discovery[]>, terms: string[], links: string[]) {
  // A conclusive source can start the ranked run without waiting for the other lookup.
  const fromSeed = seed.then(rows => {
    const name = trendyolCompetitionCategoryName(rows, terms);
    const key = name && categoryKey(name);
    return key && Object.hasOwn(verifiedTrendyolCategoryLinks, key) ? verifiedTrendyolCategoryLinks[key] : undefined;
  });
  const fromSearch = earlySearch.then(items => rankTrendyolCategories(items, terms, links)
    .find(item => item.includesOwned || item.listings >= MIN_VERIFIED_RIVALS)?.url);
  return Promise.any([fromSeed, fromSearch].map(async category => {
    const url = await category;
    if (!url) throw new Error('Category unavailable from this source.');
    return url;
  })).catch(() => undefined);
}

export async function identifyTrendyolProduct(url: string, signal: AbortSignal) {
  const id = trendyolCompetitionProductId(url);
  if (!id) return undefined;
  const rows = await trendyolDataset({ productIds:[id], maxResults:1 }, '0.008', signal, '10');
  return readTrendyolListings(rows).find(item => trendyolCompetitionProductId(item.url) === id &&
    !!item.collectedAt && competitionDay(Date.parse(item.collectedAt)) === competitionDay(Date.now()));
}

export async function collectTrendyolIdea(query: string, budget = new ReportBudget(SINGLE_REPORT_USD)) {
  if (!budget.reserve(0.11)) throw new CompetitionCoverageError('The Trendyol scan exceeds the report budget.');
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
  return { competitors: found.competitors, evidence, channelEvidence:undefined };
}

type WebDiagnostics = Partial<Record<'website' | 'boyner', SourceAttempt[]>>;

function recordPageSources(report: ChannelReportEvidence, pages: WeeklyObservation[], publicFetch: WebDiagnostics,
  generalSearch: SourceAttempt[], boynerSearch: SourceAttempt[]) {
  for (const channel of ['website', 'boyner'] as const) {
    if (!report.selection.channels.includes(channel)) continue;
    const offers = pages.filter(item => productChannel(item.url).toLowerCase() === channel);
    const source = report.sources.find(item => item.channel === channel);
    const attempts = [...(publicFetch[channel] ?? []), ...(channel === 'boyner' && boynerSearch.length ? boynerSearch : generalSearch)];
    const coverage: ChannelSourceResult = {
      channel, offers:offers.length, verified:offers.filter(hasMarketEvidence).length,
      status:offers.length ? channel === 'website' ? 'observed' : 'incomplete' :
        attempts.length && attempts.every(item => item.status === 'budget') ? 'budget' : 'unavailable',
      source:offers.length ? 'Public product pages' : attempts[0]?.source, attempts,
      marketOffers:offers.slice(0, 5).map(({name,url,price,currency,availability,rating,reviewCount,promotions}) =>
        ({ name,url,price,currency,availability,rating,reviewCount,promotions })),
    };
    if (source) Object.assign(source, coverage);
    else report.sources.push(coverage);
  }
}

function publicPageNote(diagnostics: WebDiagnostics, url: string) {
  const channel = productChannel(url).toLowerCase();
  if (channel !== 'website' && channel !== 'boyner') return undefined;
  return (attempt: SourceAttempt) => (diagnostics[channel] ??= []).push(attempt);
}

function recordTrendyolSource(report: ChannelReportEvidence, listings: WeeklyObservation[], attempts: SourceAttempt[]) {
  if (!report.selection.channels.includes('trendyol')) return;
  const offers = listings.filter(item => isTrendyolProduct(item.url));
  const verified = offers.filter(hasMarketEvidence).length;
  report.sources.push({channel:'trendyol',source:'Trendyol',attempts, offers:offers.length,verified,
    status:verified ? 'observed' : offers.length ? 'incomplete' : attempts.some(attempt => attempt.status === 'budget') ? 'budget' : 'unavailable'});
}

export async function collectSelectedIdea(target: string, selection: ChannelSelection, budget: ReportBudget, publisher?: ReportPublisher,
  auditFocus?: AuditMarketFocus, brand = '', objectiveSelection?: AuditObjectiveSelection) {
  const market = findAuditMarket(selection.market);
  const terms = productTerms(target,brand).slice(0, 5);
  if (!market || !terms.length) throw new CompetitionCoverageError('Enter a specific product name and market.');
  const signal = AbortSignal.timeout(65_000);
  const observedAt = new Date();
  const hasTrendyol = selection.channels.includes('trendyol') && market.code === 'TR' && budget.reserve(0.11);
  const query = terms.join(' ');
  const web = selection.channels.includes('website') || selection.channels.includes('boyner');
  const generalSearch: SourceAttempt[] = [];
  const boynerSearch: SourceAttempt[] = [];
  const webFetch: WebDiagnostics = {};
  const webChannels = selection.channels.includes('website') ? channelMarketplaces(selection) : ['Boyner'];
  const discoverWeb = () => web && budget.reserve(TAVILY_BASIC_USD)
    ? discoverCompetitors(query, market, webChannels, signal, false, undefined, generalSearch) : [];
  const priorityDiscovery = objectiveSelection?.priorityChannel === 'website' ? discoverWeb() : undefined;
  const additional = collectChannelSources({ selection, market, query, terms, links:[], weekly:false, budget, signal, observedAt, publisher, auditFocus, objectiveSelection });
  const discovery = priorityDiscovery ?? discoverWeb();
  const publisherBoyner = selection.channels.includes('boyner') ? discoverBoynerBestsellerLinks(terms,budget,signal) : undefined;
  if (web && Array.isArray(discovery)) generalSearch.push({ source:'Tavily',status:'budget',rows:0,offers:0 });
  const trendyolAttempts: SourceAttempt[] = hasTrendyol || !selection.channels.includes('trendyol') ? [] :
    [{source:'Trendyol',status:'budget',rows:0,offers:0}];
  const trendyol = hasTrendyol ? findTrendyolCategory(query, terms, [], market, signal)
    .then(({category}) => observeTrendyol(query, brand, [], category, signal, true,undefined,trendyolAttempts,[],auditFocus === 'pricing',!!auditFocus)) : [];
  const [extra, listings, discovered] = await Promise.all([additional, trendyol, discovery]);
  const boyner = await publisherBoyner;
  if (boyner) boynerSearch.push(boyner.attempt);
  const publicPages = [...(boyner?.urls ?? []).map(url => ({url,raw:''})),...discovered]
    .filter(item => ['Website', 'Boyner'].includes(productChannel(item.url))).slice(0, 8);
  const publicOffers = (await Promise.all(publicPages.map(async item => {
    const offer = await observeWeeklyProduct(item.url, signal, undefined, publicPageNote(webFetch, item.url),!!auditFocus);
    return offer ? readPublishedMarketplaceBlock(item.raw, offer) : null;
  }))).filter((item): item is WeeklyObservation => item !== null);
  if (selection.channels.includes('boyner') && !publicOffers.some(item => productChannel(item.url) === 'Boyner')) {
    publicOffers.push(...await recoverBoynerOffers(publicPages.map(page => page.url),budget,signal,
      attempt => (webFetch.boyner ??= []).push(attempt)));
  }
  const current = listings.filter(item => item.collectedAt && competitionDay(Date.parse(item.collectedAt)) === competitionDay(observedAt.getTime()));
  const observations = [...current,...extra.offers,...publicOffers].filter(item =>
    (auditFocus ? isAuditCandidate : hasComparableProductName)(item.name,terms));
  const targetScope = auditTarget(terms);
  const found = keepReviewedRivals(selectCompetition(null, observations.filter(item => item.feedback?.sampled),
    brand, terms, channelMarketplaces(selection), reportCurrency(market.code),
    auditFocus ? item => auditDemand(item,targetScope).length > 0 : undefined));
  const evidence = buildCompetitionEvidence(found);
  recordPageSources(extra.report, publicOffers, webFetch, generalSearch, boynerSearch);
  recordTrendyolSource(extra.report,current.filter(item => hasComparableProductName(item.name,terms)),trendyolAttempts);
  measureChannelFields(extra.report,observations);
  if ((!auditFocus || auditFocus === 'competition') && (found.competitors.length < MIN_VERIFIED_RIVALS || !hasReviewThemes(evidence.categoryFeedback))) {
    throw new CompetitionCoverageError(`Only ${found.competitors.length} of ${MIN_VERIFIED_RIVALS} required rivals could be verified with sales or category rank and public reviews.` + sourceCoverageNote(extra.report.sources));
  }
  linkRivalOffers(extra.report,found.competitors,[...current,...extra.offers,...publicOffers]);
  if (auditFocus) extra.report.auditOffers = observations;
  extra.report.reservedUsd = budget.reserved;
  return { competitors: found.competitors, evidence, channelEvidence:extra.report };
}

function keepReviewedRivals(found: ReturnType<typeof selectCompetition>) {
  const competitors = found.competitors.filter(item => item.feedback?.sampled);
  return { ...found, competitors, coverage: {
    ...found.coverage, verified: competitors.length,
    channelsWithOffers:[...new Set([...competitors, ...found.ownOffers].map(item => productChannel(item.url)))],
  } };
}

function sourceCoverageNote(sources: ChannelSourceResult[] = []) {
  const issues = sources.flatMap(item => {
    const reasons = { 'identity-unverified':'listing mismatch', 'no-match':'no comparable listing',
      'not-published':'publisher reports none', 'request-failed':'source could not be read', budget:'source budget reached' };
    const fields = item.fields?.flatMap(field => ['rank','sales','critical-reviews','affiliation'].includes(field.field) &&
      field.status in reasons ? [`${sourceFieldLabels[field.field]}: ${reasons[field.status as keyof typeof reasons]}`] : []);
    if (fields?.length) return [`${item.channel} (${fields.join(', ')})`];
    if (item.verified || item.verifiedLocations || !item.attempts?.length) return [];
    const attempts = item.attempts;
    const state = attempts.some(attempt => attempt.status === 'relation-unverified') ? 'affiliation unverified' :
      attempts.some(attempt => attempt.status === 'identity-unverified') ? 'product variant unverified' :
      attempts.some(attempt => attempt.status === 'demand-unverified') ? 'demand unverified' :
      attempts.some(attempt => attempt.status === 'unparsed') ? 'data could not be parsed' :
      attempts.some(attempt => attempt.status === 'request-failed' || attempt.status === 'invalid-response' || attempt.status === 'cancelled') ? 'source read failed' :
      attempts.some(attempt => attempt.status === 'unconfigured') ? 'source configuration unavailable' :
      attempts.some(attempt => attempt.status === 'empty' || attempt.status === 'no-comparable-offers') ? 'no matching data returned' : 'budget reached';
    return [`${item.channel} (${state})`];
  });
  return issues.length ? ` Sources: ${issues.join(', ')}.` : '';
}

export class CompetitionCoverageError extends Error {}

export async function collectWeeklyReport(job: CompetitionTarget, onDemand = false,
  budget = new ReportBudget(onDemand ? SINGLE_REPORT_USD : WEEKLY_ATTEMPT_USD), sourceReads?: WeeklySourceReads): Promise<WeeklyReport> {
  const market = findAuditMarket(job.market);
  if (!market) throw new CompetitionCoverageError('The product market could not be verified.');
  const startedAt = new Date();
  const signal = AbortSignal.timeout(onDemand ? (job.selection ? 65_000 : 35_000) : 28_000);
  const initialTerms = productTerms(job.product.name, job.brand_name).slice(0, 5);
  if (!initialTerms.length) throw new CompetitionCoverageError('A product name specific enough to identify direct competitors is required.');
  const query = initialTerms.join(' ');
  const selection = job.selection?.market === market.code ? job.selection : undefined;
  const channels = selection ? channelMarketplaces(selection) : job.marketplaces ?? [];
  const sameScope = !selection || !job.previous_report?.channelEvidence ||
    sameChannelScope(selection,job.previous_report.channelEvidence.selection);
  const previous = sameScope && job.previous_report?.market === market.code &&
    (!job.previous_report.sku || job.previous_report.sku === job.product.sku) ? job.previous_report : null;
  if (onDemand && previous && !isPriorCompetitionPeriod(previous.observedAt, startedAt.getTime())) {
    throw new CompetitionCoverageError('A verified observation from a different day in the past 31 days is needed for comparison.');
  }
  const ownedLinks = [job.product_url, ...(job.alternateUrls ?? []), ...(job.trendyolReference ? [job.trendyolReference.url] : []),
    ...(previous?.competition?.ownOffers.map(item => item.url) ?? [])]
    .flatMap(value => { const url = publicUrl(value); return url?.startsWith('https:') ? [url] : []; });
  const known = [...new Set([...ownedLinks.filter(url => canonicalUrl(url) !== canonicalUrl(job.product_url)),
    ...[...(job.relatedUrls ?? []), ...(previous?.competitors.map(item => item.url) ?? [])].flatMap(value => {
      const url = publicUrl(value);
      return url?.startsWith('https:') ? [url] : [];
    })])];
  const actorLinks = [...new Set(onDemand ? [job.product_url, ...known] : ownedLinks)];
  const hasTrendyol = market.code === 'TR' && (job.trendyolEnabled ?? (channels.includes('Trendyol') || isTrendyolProduct(job.product_url)));
  const webFetch: WebDiagnostics = {};
  const generalSearch: SourceAttempt[] = [];
  const boynerSearch: SourceAttempt[] = [];
  const target = observeWeeklyProduct(job.product_url, signal, job.product.sku, publicPageNote(webFetch, job.product_url),!!job.auditFocus)
    .then(offer => offer ?? (selection ? recoverPublisherProduct(job.product_url, budget, signal, job.product.sku,
      publicPageNote(webFetch, job.product_url),!!job.auditFocus) : null));

  const compact = !onDemand && !!selection?.channels.some(id => id !== 'trendyol' && id !== 'website');
  const reservedTrendyol = !hasTrendyol || budget.reserve(onDemand ? 0.11 : compact ? 0.02 : WEEKLY_ATTEMPT_USD);
  if (!reservedTrendyol) throw new CompetitionCoverageError('The selected Trendyol scan exceeds the report budget.');
  const knownCategory = hasTrendyol ? priorTrendyolCategory(previous) ?? job.trendyolReference?.category : undefined;
  const needsCategory = hasTrendyol && !knownCategory;
  const needsDiscovery = !selection || selection.channels.includes('website') || selection.channels.includes('boyner');
  const hasDiscoveryBudget = needsDiscovery && (hasTrendyol || budget.reserve(TAVILY_BASIC_USD));
  const generalChannels = selection?.channels.includes('boyner') && !selection.channels.includes('website') ? ['Boyner'] : channels;
  if (needsDiscovery && !hasDiscoveryBudget) generalSearch.push({ source:'Tavily',status:'budget',rows:0,offers:0 });
  const genericDiscovery = needsDiscovery && hasDiscoveryBudget &&
    (!needsCategory || onDemand && channels.some(channel => channel !== 'Trendyol'))
    ? discoverCompetitors(query, market, generalChannels, signal, false, undefined, generalSearch) : Promise.resolve([]);
  const scopedBoyner = onDemand && selection?.channels.includes('boyner') && selection.channels.includes('website') && budget.reserve(TAVILY_BASIC_USD)
    ? discoverCompetitors(query, market, ['Boyner'], signal, false, undefined, boynerSearch) : [];
  const publisherBoyner = onDemand && selection?.channels.includes('boyner') ? discoverBoynerBestsellerLinks(initialTerms,budget,signal) : undefined;
  const categorySearch = !onDemand && needsCategory ? discoverCompetitors(query, market, ['Trendyol'],
    AbortSignal.any([signal, AbortSignal.timeout(8_000)]), true) : undefined;
  // A scheduled attempt has one seed ($0.0004), at most one Basic search ($0.008),
  // one listing run (up to $0.0196) and review calls within the $0.03 reservation.
  const productId = !onDemand && hasTrendyol ? actorLinks.flatMap(url => trendyolCompetitionProductId(url) ?? [])[0] : undefined;
  const scheduled = !onDemand && hasTrendyol ? { productId, compact, seed: productId || needsCategory
    ? trendyolDataset(productId ? { productIds:[productId], maxResults:1 } : { searchQueries:[query], maxResults:1 }, '0.0004', signal,
      knownCategory ? '12' : '9') : Promise.resolve([]) } : undefined;
  const extra = selection ? collectChannelSources({ selection, market, query, terms:initialTerms,
    links:ownedLinks, weekly:!onDemand, observedAt:startedAt, budget, signal, publisher:job.publisher, auditFocus:job.auditFocus, objectiveSelection:job.objectiveSelection,
    priorRankUrls:previous?.competitors.flatMap(item => item.demand?.flatMap(evidence => evidence.kind === 'rank' && evidence.metric === 'bestselling' ? [evidence.url] : []) ?? []),
    priorRivalUrls:previous?.competitors.map(item => item.url),
    priorDirectoryUrls:previous?.channelEvidence?.locations?.filter(place => place.relationshipVerified).map(place => place.url),
    ...sourceReads,
  }) : undefined;
  const onDemandCategory = needsCategory && onDemand ? await findTrendyolCategory(query, initialTerms, actorLinks, market, signal) : undefined;
  const category = knownCategory ?? onDemandCategory?.category ?? (categorySearch && scheduled
    ? await resolveScheduledCategory(scheduled.seed, categorySearch, initialTerms, actorLinks) : undefined);
  const trendyolAttempts: SourceAttempt[] = [];
  const previousOffers = previous ? [...(previous.competition?.ownOffers ?? [previous.product]),...previous.competitors] : [];
  const actor = hasTrendyol ? observeTrendyol(query, job.brand_name, actorLinks, category, signal, onDemand, scheduled,
    trendyolAttempts,previousOffers,job.auditFocus === 'pricing',!!job.auditFocus) : Promise.resolve([]);
  const boyner = await publisherBoyner;
  if (boyner) boynerSearch.push(boyner.attempt);
  const discovered = [...(boyner?.urls ?? []).map(url => ({url,raw:''})),...(await categorySearch ?? onDemandCategory?.categorySearch ?? []),
    ...await genericDiscovery, ...await scopedBoyner];
  const raw = new Map(discovered.map(item => [canonicalUrl(item.url), item.raw]));
  const candidates = [...known, ...discovered.map(item => item.url)].filter((url, index, all) => !trendyolCompetitionCategory(url) &&
    canonicalUrl(url) !== canonicalUrl(job.product_url) && all.findIndex(item => canonicalUrl(item) === canonicalUrl(url)) === index &&
    marketAcceptsListing(url, market.code, market.amazonHost) &&
    (job.trendyolEnabled !== false || productChannel(url) !== 'Trendyol') &&
    (!selection || ownedLinks.includes(url) || (productChannel(url) === 'Website' ? selection.channels.includes('website') :
      channels.includes(productChannel(url))))).slice(0, 16);
  const publicOffers = Promise.all(candidates.map(url => observeWeeklyProduct(url, signal, undefined, publicPageNote(webFetch, url),!!job.auditFocus)));
  const [own, direct, trendyol, additional] = await Promise.all([target, publicOffers, actor, extra]);
  if (onDemand && selection?.channels.includes('boyner') && !direct.some(item => item && productChannel(item.url) === 'Boyner')) {
    const preferred = productChannel(job.product_url) === 'Boyner' && !own ? [job.product_url, ...candidates] : candidates;
    direct.push(...await recoverBoynerOffers(preferred,budget,signal,attempt => (webFetch.boyner ??= []).push(attempt)));
  }
  const hydrate = (item: WeeklyObservation) => {
    const found = raw.get(canonicalUrl(item.url));
    return found ? readPublishedMarketplaceBlock(found, item) : item;
  };
  const preferred = new Set(known.map(canonicalUrl));
  const currentDay = competitionDay(startedAt.getTime());
  const currentTrendyol = trendyol.filter(item => item.collectedAt && competitionDay(Date.parse(item.collectedAt)) === currentDay);
  const merged = mergeMarketplaceObservations([...currentTrendyol, ...(additional?.offers ?? []), ...direct.filter((item): item is WeeklyObservation => item !== null)].map(hydrate))
    .sort((left, right) => Number(preferred.has(canonicalUrl(right.url))) - Number(preferred.has(canonicalUrl(left.url))));
  if (additional) {
    const observations = [...merged.filter(item => hasComparableProductName(item.name,initialTerms)), ...(own ? [own] : [])];
    recordPageSources(additional.report, observations, webFetch, generalSearch, boynerSearch);
    recordTrendyolSource(additional.report,mergeMarketplaceObservations(observations),trendyolAttempts);
    measureChannelFields(additional.report,observations);
  }
  const ownedListing = merged.find(item => canonicalUrl(item.url) === canonicalUrl(job.product_url));
  const original = own && ownedListing ? mergeMarketplaceObservations([ownedListing, hydrate(own)])[0] : own ? hydrate(own) : ownedListing;
  const focused = job.auditFocus === 'pricing' || job.auditFocus === 'reviews';
  const expectedCurrency = job.auditFocus ? reportCurrency(market.code) : undefined;
  const complete = (item: WeeklyObservation) => marketAcceptsListing(item.url, market.code, market.amazonHost) &&
    (!expectedCurrency || !item.currency || item.currency === expectedCurrency) &&
    (focused ? (job.auditFocus === 'pricing' ? item.price !== null && !!item.currency : !!item.feedback?.sampled) :
      item.price !== null && !!item.currency && !!item.availability && item.rating !== null && item.reviewCount !== null && Array.isArray(item.promotions));
  const reference = {name:original?.name ?? job.product.name,gtin:original?.gtin,netContent:original?.netContent ?? packFromLabel(job.product.name)};
  const alternates = merged.filter(item => complete(item) && sameVariant(reference,item,initialTerms,job.brand_name));
  const previousListing = previous?.product?.url ? canonicalUrl(previous.product.url) : '';
  const previousOffer = alternates.find(item => previousListing === canonicalUrl(item.url));
  const product = previousOffer ?? (original && complete(original) ? original : alternates[0]) ?? (focused ? original ?? {
    name:job.product.name,url:job.product_url,brand:job.brand_name,price:null,currency:null,availability:null,rating:null,reviewCount:null,themes:[],
  } : undefined);
  if (!product) {
    throw new CompetitionCoverageError('The product price, availability, customer ratings and public promotions could not all be verified.' + sourceCoverageNote(additional?.report.sources));
  }
  const eligible = selection ? merged.filter(item => item.feedback?.sampled || normalizedText(item.brand ?? '') === normalizedText(job.brand_name)) : merged;
  const targetScope = job.auditFocus ? auditTarget(initialTerms,
    [product,...merged.filter(item => sameVariant(reference,item,initialTerms,job.brand_name))]) : undefined;
  const offers = selectCompetition(product, eligible.filter(item => marketAcceptsListing(item.url, market.code, market.amazonHost)),
    job.brand_name, initialTerms, channels,'TRY',targetScope ? item => auditDemand(item,targetScope).length > 0 : undefined);
  if (!focused && offers.competitors.length < MIN_VERIFIED_RIVALS) {
    throw new CompetitionCoverageError(`Only ${offers.competitors.length} of ${MIN_VERIFIED_RIVALS} required rivals had verifiable sales or a published sales rank and complete offer data.` + sourceCoverageNote(additional?.report.sources));
  }
  const found = selection || job.trendyolEnabled === true || (!onDemand && hasTrendyol) ? keepReviewedRivals(offers) : offers;
  if (!focused && job.trendyolEnabled === true && (!selection || channels.length === 1)) {
    const offer = found.ownOffers.find(item => isTrendyolProduct(item.url));
    if (!offer?.feedback || !hasReviewThemes(offer.feedback)) {
      throw new CompetitionCoverageError('Positive and negative reviews could not both be verified for this Trendyol offer.');
    }
  }
  const observedAt = product.collectedAt ? new Date(product.collectedAt) : startedAt;
  const needsPricingBaseline = previous &&
    [previous.product,...previous.competitors].some(item => isTrendyolPrice(item) && !item.marketplacePricing) &&
    [product,...found.competitors].some(item => hasMarketplaceOfferIdentity(item) && item.marketplacePricing?.standard !== undefined);
  const baseline = previous && !needsPricingBaseline && isPriorCompetitionPeriod(previous.observedAt, observedAt.getTime()) ? previous : null;
  const competition = buildCompetitionEvidence(found, baseline, observedAt.getTime());
  if (!focused && (competition.productFeedback.sampled < 2 || competition.categoryFeedback.sampled < 5 ||
    found.competitors.filter(item => item.feedback?.sampled).length < MIN_VERIFIED_RIVALS ||
    !hasReviewThemes(competition.productFeedback) || !hasReviewThemes(competition.categoryFeedback))) {
    throw new CompetitionCoverageError('Positive and negative review themes could not both be verified for the product and category.' + sourceCoverageNote(additional?.report.sources));
  }
  const phase = competition.comparison?.ready ? 'report' : 'observation';
  if (onDemand && baseline && phase !== 'report') {
    if (competition.comparison?.unresolvedLaunches) throw new CompetitionCoverageError('Launch dates could not be verified for all fast-rising rivals.');
    throw new CompetitionCoverageError(`A comparison needs verified price and demand history for your product and at least ${MIN_VERIFIED_RIVALS} rival products.`);
  }
  if (additional) {
    linkRivalOffers(additional.report,found.competitors,merged);
    const observations = [...merged.filter(item => (job.auditFocus ? isAuditCandidate : hasComparableProductName)(item.name,initialTerms)),product];
    measureChannelFields(additional.report,observations);
    if (job.auditFocus) additional.report.auditOffers = mergeMarketplaceObservations([product,...observations]);
    additional.report.reservedUsd = budget.reserved;
  }
  if (focused) competition.ownOffers = mergeMarketplaceObservations([...competition.ownOffers,...alternates]);
  return { ...buildWeeklyReport(market.code, product, found.competitors, baseline, observedAt), sku: job.product.sku, phase, competition,
    ...(additional ? { channelEvidence:additional.report } : {}) };
}

async function finishWeeklyJob(admin: SupabaseClient, job: WeeklyJob, sourceReads: WeeklySourceReads) {
  const claim = { p_brand_id: job.brand_id, p_url: job.product_url, p_week: job.week_start, p_claim: job.claim_id };
  const eligibility = await admin.rpc('compete_weekly_run_allowed', claim);
  if (eligibility.error) throw new Error('Weekly eligibility could not be confirmed.');
  const report = eligibility.data === true ? await collectWeeklyReport(job,false,undefined,sourceReads).catch(cause => {
    console.warn('Weekly competition evidence unavailable', { week:job.week_start,
      market:findAuditMarket(job.market)?.code, reason:cause instanceof CompetitionCoverageError ? cause.message : 'Source request failed' });
    return null;
  }) : null;
  const { data, error } = await admin.rpc('compete_weekly_finish', { ...claim, p_report: report });
  if (error) throw new Error('Weekly report result could not be persisted.');
  return data === 'ready' && report !== null;
}

type HepsiburadaTarget = {job: WeeklyJob; link: string};

function readWeeklyHepsiburadaBatch(admin: SupabaseClient, entries: HepsiburadaTarget[], category?: string) {
  return (async (): Promise<SharedHepsiburadaRead> => {
    const signal = AbortSignal.timeout(56_000);
    const active = (await Promise.all(entries.map(async ({job,link}) => {
      const claim = {p_brand_id:job.brand_id,p_url:job.product_url,p_week:job.week_start,p_claim:job.claim_id};
      const allowed = await admin.rpc('compete_weekly_run_allowed',claim).abortSignal(signal);
      return !allowed.error && allowed.data === true ? [{claim,link}] : [];
    }))).flat();
    if (!active.length || signal.aborted) return {evidence:new Map(),attempts:[]};
    return collectHepsiburadaReviewBatch(active.map(item => item.link),new ReportBudget(HEPSIBURADA_WEEKLY_BATCH_CENTS / 100),signal,admin,
      async cents => {
        const reserved = await admin.rpc('compete_weekly_reserve_sources',{
          ...active[0].claim,p_cents:cents,
        }).abortSignal(signal);
        return reserved.error ? 'unconfigured' : reserved.data === true ? null : 'budget';
      },category);
  })().catch((): SharedHepsiburadaRead => ({evidence:new Map(),
    attempts:[{source:'Hepsiburada · shared publisher reviews',status:'request-failed',rows:0,offers:0}]}));
}

function weeklyHepsiburadaSourceBatches(admin: SupabaseClient, jobs: WeeklyJob[]) {
  const batches = new Map<string,Promise<SharedHepsiburadaRead>>();
  if (!process.env.APIFY_API_TOKEN) return batches;
  const byCategory = new Map<string | undefined,Map<string,HepsiburadaTarget[]>>();
  for (const job of jobs) {
    if (job.selection?.market !== 'TR' || !job.selection.channels.includes('hepsiburada')) continue;
    const previous = job.previous_report?.market === 'TR' ? job.previous_report : undefined;
    const sameListing = !previous?.sku || previous.sku === job.product.sku;
    const links = [job.product_url, ...(job.alternateUrls ?? []), ...(sameListing ? previous?.competition?.ownOffers.map(item => item.url) ?? [] : [])];
    const link = links.map(hepsiburadaListing).find(Boolean);
    if (!link) continue;
    const category = knownSortedCategory('hepsiburada',previous?.competitors.flatMap(item =>
      item.demand?.flatMap(evidence => evidence.kind === 'rank' && evidence.metric === 'bestselling' ? [evidence.url] : []) ?? []));
    const listings = byCategory.get(category) ?? new Map<string,HepsiburadaTarget[]>();
    const key = canonicalUrl(link);
    listings.set(key,[...(listings.get(key) ?? []),{job,link}]);
    byCategory.set(category,listings);
  }
  for (const [category,listings] of byCategory) {
    const groups = [...listings.values()];
    for (let index = 0; index < groups.length; index += 2) {
      const entries = groups.slice(index,index+2).flat();
      const pending = readWeeklyHepsiburadaBatch(admin,entries,category);
      for (const {job} of entries) batches.set(job.claim_id,pending);
    }
  }
  return batches;
}

function weeklyWalmartSourceBatches(admin: SupabaseClient, jobs: WeeklyJob[]) {
  const batches = new Map<string,Promise<SharedWalmartRead>>();
  if (!process.env.APIFY_API_TOKEN) return batches;
  const byListings = new Map<string,WeeklyJob[]>();
  for (const job of jobs) {
    if (job.selection?.market !== 'US' || !job.selection.channels.includes('walmart-marketplace')) continue;
    const previous = job.previous_report;
    const sameProduct = previous?.market === 'US' && (!previous.sku || previous.sku === job.product.sku) &&
      isPriorCompetitionPeriod(previous.observedAt,Date.now());
    const links = [job.product_url,...(job.alternateUrls ?? []),...(sameProduct ? [previous.product,...previous.competitors].map(item => item.url) : [])];
    const ids = [...new Set(links.flatMap(link => walmartListingId(link) ?? []))].slice(0,3);
    if (!ids.length) continue;
    const key = ids.sort().join(',');
    byListings.set(key,[...(byListings.get(key) ?? []),job]);
  }
  for (const [ids,group] of byListings) {
    const unavailable = (status: SourceAttempt['status']): SharedWalmartRead => ({ rows:[],
      attempt:{source:'Walmart · shared critical reviews',status,rows:0,offers:0} });
    const pending = (async () => {
      const signal = AbortSignal.timeout(43_000);
      for (const job of group) {
        const reserved = await admin.rpc('compete_weekly_reserve_sources',{
          p_brand_id:job.brand_id,p_url:job.product_url,p_week:job.week_start,p_claim:job.claim_id,p_cents:WALMART_WEEKLY_BATCH_CENTS,
        }).abortSignal(signal);
        if (reserved.error) return unavailable('unconfigured');
        if (reserved.data === true) return readWalmartDeepCriticalReviews(ids.split(','),
          new ReportBudget(WALMART_WEEKLY_BATCH_CENTS / 100),signal);
      }
      return unavailable('budget');
    })().catch(() => unavailable('request-failed'));
    for (const job of group) batches.set(job.claim_id,pending);
  }
  return batches;
}

function arenaTrendyolReference(job: WeeklyJob, version: unknown, product: unknown): CompetitionTarget['trendyolReference'] {
  if (String(version) !== '2' || !product || typeof product !== 'object') return;
  const own = product as Partial<ProductObservation>;
  const url = publicUrl(own.source_url);
  if (!url?.startsWith('https:') || !isTrendyolProduct(url) || own.data_status !== 'observed' ||
    typeof own.name !== 'string' || !Number.isFinite(Date.parse(own.observed_at ?? '')) ||
    !hasComparableProductName(own.name, productTerms(job.product.name, job.brand_name).slice(0, 5))) return;
  const explicitId = [job.product_url, ...(job.alternateUrls ?? [])].flatMap(link => {
    const publicLink = publicUrl(link);
    const id = publicLink && trendyolCompetitionProductId(publicLink);
    return id ? [id] : [];
  });
  if (explicitId.length && !explicitId.includes(trendyolCompetitionProductId(url)!)) return;
  const pack = packFromLabel(job.product.name);
  const measuredPack = packFromLabel(own.name);
  if (!samePackageCount(job.product.name,own.name)) return;
  if (pack && (measuredPack?.amount !== pack.amount || measuredPack.unit !== pack.unit)) return;
  return { url, category: rankedTrendyolCategory(own.demand) };
}

async function loadWeeklyArenaReferences(admin: SupabaseClient, byOwner: Map<string, WeeklyJob[]>) {
  await Promise.all([...byOwner].map(async ([userId, jobs]) => {
    const byUrl = new Map<string, WeeklyJob>();
    const ambiguous = new Set<string>();
    for (const job of jobs) {
      for (const url of new Set([job.product_url, ...(job.alternateUrls ?? [])])) {
        const key = canonicalUrl(url);
        if (byUrl.has(key) && byUrl.get(key) !== job) ambiguous.add(key);
        byUrl.set(key, job);
      }
    }
    const urls = [...new Set(jobs.flatMap(job => [job.product_url, ...(job.alternateUrls ?? [])]))]
      .filter(url => !ambiguous.has(canonicalUrl(url)));
    if (!urls.length) return;
    const { data, error } = await admin.from('user_products')
      .select('product_link,version:latest_data->>schema_version,product:latest_data->my_product')
      .eq('user_id', userId).eq('platform', 'trendyol').in('product_link', urls)
      .order('updated_at', { ascending:false }).limit(Math.max(12, urls.length * 3));
    if (error) {
      console.warn('Verified Arena listings could not be loaded for weekly reports.');
      return;
    }
    for (const row of data ?? []) {
      const job = byUrl.get(canonicalUrl(row.product_link));
      if (job && !job.trendyolReference) job.trendyolReference = arenaTrendyolReference(job, row.version, row.product);
    }
  }));
}

async function loadWeeklyManualHistory(admin: SupabaseClient, jobs: WeeklyJob[]) {
  const now = Date.now();
  const since = new Date(now - 32 * 86_400_000).toISOString();
  await Promise.all(jobs.map(async job => {
    const query = admin.from('compete_on_demand_product_reports').select('report')
      .eq('brand_id',job.brand_id).eq('product_url',job.product_url).eq('status','ready')
      .gte('saved_at',since).order('saved_at',{ascending:false}).limit(32);
    const {data,error} = await (job.product.sku ? query.eq('sku',job.product.sku) : query.is('sku',null));
    if (error) {
      console.warn('Prior on-demand observations could not be loaded for a weekly report.',{week:job.week_start});
      return;
    }
    const market = findAuditMarket(job.market)?.code;
    const latest = (data ?? []).map(row => row.report as WeeklyReport | null).filter((candidate): candidate is WeeklyReport => {
      const scope = candidate?.channelEvidence?.selection;
      return !!candidate?.competition && candidate.market === market && (!candidate.sku || candidate.sku === job.product.sku) &&
        (job.selection ? !!scope && sameChannelScope(job.selection,scope) : !scope) && isPriorCompetitionPeriod(candidate.observedAt,now);
    }).sort((left,right) => Date.parse(right.observedAt) - Date.parse(left.observedAt))[0];
    if (latest && (!job.previous_report || Date.parse(latest.observedAt) > Date.parse(job.previous_report.observedAt))) {
      job.previous_report = latest;
    }
  }));
}

export async function refreshWeeklyReports(admin: SupabaseClient) {
  const { data, error } = await admin.rpc('compete_weekly_claim', { p_now: new Date().toISOString(), p_limit: 20 });
  if (error || !Array.isArray(data)) throw new Error('Weekly report jobs could not be reserved.');
  const jobs = data as WeeklyJob[];
  if (!jobs.length) return { attempted: 0, ready: 0, incomplete: 0, persistErrors: 0 };
  const ids = [...new Set(jobs.map(job => job.brand_id))];
  const [brands, preferences] = await Promise.all([
    admin.from('compete_brands').select('id,user_id,details').in('id', ids),
    admin.from('compete_channel_preferences').select('brand_id,product_key,selection').eq('use_case', 'products').in('brand_id', ids),
  ]);
  if (brands.error || preferences.error) throw new Error('Weekly report channels could not be loaded.');
  const catalogByBrand = new Map((brands.data ?? []).map(brand => [brand.id, {
    owner: brand.user_id as string,
    details: brand.details as BrandDetails,
    entries: catalogItems(Array.isArray(brand.details?.products) ? brand.details.products : []),
  }]));
  const arenaJobsByOwner = new Map<string, WeeklyJob[]>();
  const catalogJobs: WeeklyJob[] = [];
  const selectionsByProduct = new Map((preferences.data ?? []).map(row => [JSON.stringify([row.brand_id, row.product_key]), row.selection]));
  for (const job of jobs) {
    const catalog = catalogByBrand.get(job.brand_id);
    const entry = catalog?.entries.find(item => item.urls.includes(job.product_url));
    if (entry && !entry.sharedListing) catalogJobs.push(job);
    const selection = entry ? readChannelSelection(selectionsByProduct.get(JSON.stringify([job.brand_id, entry.key])), catalog?.details) : null;
    const effective = selection ?? readChannelSelection(defaultChannelSelection(catalog?.details), catalog?.details);
    job.selection = effective?.market === findAuditMarket(job.market)?.code ? effective ?? undefined : undefined;
    const trendyol = trendyolPreference(selection, findAuditMarket(job.market)?.code);
    job.trendyolEnabled = trendyol;
    job.marketplaces = catalog?.details.marketplaces;
    job.alternateUrls = entry?.urls;
    if (catalog?.details.website) job.publisher = {name:catalog.details.name,website:catalog.details.website};
    const needsTrendyol = findAuditMarket(job.market)?.code === 'TR' &&
      (trendyol ?? (job.marketplaces?.includes('Trendyol') || isTrendyolProduct(job.product_url)));
    if (needsTrendyol && catalog?.owner && entry && !entry.sharedListing) {
      const ownerJobs = arenaJobsByOwner.get(catalog.owner) ?? [];
      ownerJobs.push(job);
      arenaJobsByOwner.set(catalog.owner, ownerJobs);
    }
  }
  await Promise.all([loadWeeklyArenaReferences(admin,arenaJobsByOwner),loadWeeklyManualHistory(admin,catalogJobs)]);
  const hepsiburadaBatches = weeklyHepsiburadaSourceBatches(admin,jobs);
  const walmartBatches = weeklyWalmartSourceBatches(admin,jobs);
  const categoryReads: WeeklyCategoryReads = new Map();
  let ready = 0;
  let persistErrors = 0;
  const waveSize = hepsiburadaBatches.size || walmartBatches.size ? 7 : 5;
  for (let offset = 0; offset < jobs.length; offset += waveSize) {
    const outcomes = await Promise.allSettled(jobs.slice(offset, offset + waveSize)
      .map(job => finishWeeklyJob(admin,job,{categoryReads,sharedHepsiburadaReviews:hepsiburadaBatches.get(job.claim_id),
        sharedWalmartReviews:walmartBatches.get(job.claim_id)})));
    ready += outcomes.filter(result => result.status === 'fulfilled' && result.value).length;
    persistErrors += outcomes.filter(result => result.status === 'rejected').length;
  }
  await Promise.all([...new Set([...hepsiburadaBatches.values(),...walmartBatches.values()])]);
  return { attempted: jobs.length, ready, incomplete: jobs.length - ready, persistErrors };
}
