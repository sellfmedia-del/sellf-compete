import type { SupabaseClient } from '@supabase/supabase-js';
import { findAuditMarket, type AuditMarket } from './audit-markets';
import type { BrandProduct } from './brand-catalog';
import { canonicalUrl } from './arena-data';
import { amazonMarketplace, publicUrl } from './input-validation';
import { AccessError } from './server-access';
import { observeWeeklyProduct } from './weekly-product-source';
import { buildWeeklyReport, type WeeklyObservation, type WeeklyReport, type WeeklySetting, type WeeklyState } from './weekly-competition';

export type CompetitionTarget = {
  product_url: string;
  brand_name: string;
  market: string;
  categories: string[];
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

async function discoverCompetitors(job: CompetitionTarget, market: AuditMarket, product: WeeklyObservation, signal: AbortSignal): Promise<string[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  const ownUrl = new URL(product.url);
  const marketplace = amazonMarketplace(product.url);
  const label = product.name.replace(job.brand_name, '').trim();
  const category = job.categories.slice(0, 3).join(', ');
  try {
    // A single basic search costs one Tavily API credit. Disable options that can change the charge.
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: [label, category, market.label, marketplace, 'comparable products for sale'].filter(Boolean).join(' '),
        country: market.code === 'TR' ? 'turkey' : market.label.toLowerCase(),
        search_depth: 'basic', auto_parameters: false, include_answer: false, include_raw_content: false, max_results: 8,
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) return [];
    const { results } = await response.json();
    if (!Array.isArray(results)) return [];
    const links = new Set<string>();
    for (const item of results) {
      const valid = publicUrl(item?.url);
      if (!valid) continue;
      const candidate = new URL(valid);
      if (candidate.protocol !== 'https:') continue;
      if (canonicalUrl(valid) === canonicalUrl(product.url)) continue;
      const host = amazonMarketplace(valid);
      if (host && host !== market.amazonHost) continue;
      if (!marketplace && candidate.hostname.replace(/^www\./, '') === ownUrl.hostname.replace(/^www\./, '')) continue;
      links.add(valid);
    }
    return [...links].slice(0, 4);
  } catch { return []; }
}

export async function collectWeeklyReport(job: CompetitionTarget): Promise<WeeklyReport | null> {
  const market = findAuditMarket(job.market);
  if (!market) return null;
  const signal = AbortSignal.timeout(18_000);
  const product = await observeWeeklyProduct(job.product_url, signal, job.product.sku);
  if (!product) return null;
  const ownAmazon = amazonMarketplace(product.url);
  if (ownAmazon && ownAmazon !== market.amazonHost) return null;
  const previous = job.previous_report?.market === market.code &&
    (!job.previous_report.sku || job.previous_report.sku === job.product.sku) ? job.previous_report : null;
  const known = previous?.competitors.map(item => publicUrl(item.url)).filter((url): url is string => !!url) ?? [];
  const discovered = await discoverCompetitors(job, market, product, signal);
  const candidates = [...known, ...discovered]
    .filter((url, index, candidates) => candidates.findIndex(candidate => canonicalUrl(candidate) === canonicalUrl(url)) === index)
    .slice(0, 4);
  const observations = await Promise.all(candidates.map(url => observeWeeklyProduct(url, signal)));
  const unique = new Set([canonicalUrl(product.url)]);
  const competitors = observations.filter((item): item is WeeklyObservation => {
    if (!item || (item.currency && product.currency && item.currency !== product.currency)) return false;
    const host = amazonMarketplace(item.url);
    const canonical = canonicalUrl(item.url);
    if ((host && host !== market.amazonHost) || unique.has(canonical) || item.name.toLowerCase().includes(job.brand_name.toLowerCase())) return false;
    unique.add(canonical);
    return true;
  }).slice(0, 3);
  return { ...buildWeeklyReport(market.code, product, competitors, previous), sku: job.product.sku };
}

async function finishWeeklyJob(admin: SupabaseClient, job: WeeklyJob) {
  const claim = { p_brand_id: job.brand_id, p_url: job.product_url, p_week: job.week_start, p_claim: job.claim_id };
  const eligibility = await admin.rpc('compete_weekly_run_allowed', claim);
  if (eligibility.error) throw new Error('Weekly eligibility could not be confirmed.');
  const report = eligibility.data === true ? await collectWeeklyReport(job).catch(() => null) : null;
  const { data, error } = await admin.rpc('compete_weekly_finish', { ...claim, p_report: report });
  if (error) throw new Error('Weekly report result could not be persisted.');
  return data === 'ready';
}

export async function refreshWeeklyReports(admin: SupabaseClient) {
  const { data, error } = await admin.rpc('compete_weekly_claim', { p_now: new Date().toISOString(), p_limit: 20 });
  if (error || !Array.isArray(data)) throw new Error('Weekly report jobs could not be reserved.');
  const jobs = data as WeeklyJob[];
  let ready = 0;
  let persistErrors = 0;
  for (let offset = 0; offset < jobs.length; offset += 5) {
    const outcomes = await Promise.allSettled(jobs.slice(offset, offset + 5).map(job => finishWeeklyJob(admin, job)));
    ready += outcomes.filter(result => result.status === 'fulfilled' && result.value).length;
    persistErrors += outcomes.filter(result => result.status === 'rejected').length;
  }
  return { attempted: jobs.length, ready, incomplete: jobs.length - ready, persistErrors };
}
