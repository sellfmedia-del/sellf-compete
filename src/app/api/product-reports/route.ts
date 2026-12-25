import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { readBrandId } from '@/src/lib/brand-workspace';
import { ownedBrand } from '@/src/lib/brand-workspace-server';
import { checkoutAuthorization } from '@/src/lib/checkout-authorization';
import { publicUrl } from '@/src/lib/input-validation';
import { paddleClient } from '@/src/lib/paddle-subscription';
import { CREDIT_PRICE_ID } from '@/src/lib/payment-policy';
import { catalogItems } from '@/src/lib/product-hub';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { competitionDay, isPriorCompetitionPeriod, type WeeklyReportEntry } from '@/src/lib/weekly-competition';
import { collectWeeklyReport, CompetitionCoverageError, type CompetitionTarget } from '@/src/lib/weekly-competition-server';

export const maxDuration = 45;

const headers = { 'Cache-Control': 'private, no-store' };
type State = 'claimed' | 'running' | 'busy' | 'ready' | 'failed' | 'no_credit' | 'forbidden';

function runOutcome(state: State) {
  if (state === 'ready' || state === 'running') return NextResponse.json({ status: state }, { status: state === 'running' ? 202 : 200, headers });
  if (state === 'no_credit') throw new AccessError('One Audit credit is needed to save a report.', 402, 'CREDITS_EXHAUSTED');
  if (state === 'failed') throw new AccessError('The report could not be saved. No credit was used for this run.', 422, 'REPORT_FAILED');
  if (state === 'busy') throw new AccessError('A product report is already running on this account. Try again once it finishes.', 409, 'REPORT_BUSY');
  if (state === 'forbidden') throw new AccessError('Run report now requires a tracked product on an active Pro brand.', 403, 'TRACKED_PRO_REQUIRED');
  throw new Error('Unexpected report status.');
}

async function comparisonBaseline(admin: SupabaseClient, userId: string, brandId: string, job: CompetitionTarget) {
  const latest = job.previous_report;
  const now = Date.now();
  if (!latest || competitionDay(Date.parse(latest.observedAt)) !== competitionDay(now)) return latest;
  let offset = 0;
  while (true) {
    const { data, error } = await admin.rpc('compete_product_report_history', {
      p_user_id: userId, p_brand_id: brandId, p_urls: [job.product_url], p_offset: offset,
    });
    if (error) throw error;
    const page = data as { reports: WeeklyReportEntry[]; next: number | null };
    const previous = page.reports.find(({ status, report }) => status === 'ready' && report?.competition &&
      report.market === latest.market && (!report.sku || report.sku === job.product.sku) &&
      isPriorCompetitionPeriod(report.observedAt, now))?.report;
    if (previous) return previous;
    if (page.next === null) return latest;
    offset = page.next;
  }
}

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const input = await request.json().catch(() => null);
    const brandId = readBrandId(input?.brandId);
    const requestId = readBrandId(input?.requestId);
    if (!brandId || !requestId || typeof input?.product !== 'string' || input.product.length > 1200 ||
      (input.action !== 'run' && input.action !== 'checkout')) {
      throw new AccessError('Choose a product and try again.', 400, 'INVALID_REPORT_REQUEST');
    }
    const admin = adminClient();
    const brand = await ownedBrand(admin, user.id, brandId);
    const item = catalogItems(brand.details.products ?? []).find(item => item.key === input.product);
    if (!item) throw new AccessError('Product not found.', 404, 'PRODUCT_NOT_FOUND');

    const { data: settings, error: settingsError } = await admin.from('compete_weekly_settings').select('tracked').eq('brand_id', brandId).maybeSingle();
    if (settingsError) throw settingsError;
    const url = item.urls.find(url => settings?.tracked?.includes(url) && publicUrl(url)?.startsWith('https://'));
    if (!url || item.sharedListing) return runOutcome('forbidden');

    if (input.action === 'checkout') {
      const eligibility = await admin.rpc('compete_weekly_pro', { p_brand_id: brandId });
      if (eligibility.error) throw eligibility.error;
      if (!eligibility.data) return runOutcome('forbidden');
      const secret = process.env.PADDLE_WEBHOOK_SECRET;
      if (!user.email_confirmed_at || !user.email) throw new AccessError('Verify your email before using checkout.', 403, 'EMAIL_UNVERIFIED');
      if (!secret) throw new Error('Checkout unavailable.');
      const price = await paddleClient().prices.get(CREDIT_PRICE_ID);
      if (price.id !== CREDIT_PRICE_ID || price.status !== 'active' || price.billingCycle != null ||
        price.unitPrice.currencyCode !== 'USD' || price.unitPrice.amount !== '190' || price.unitPriceOverrides?.length) {
        throw new AccessError('The $1.90 credit price is temporarily unavailable.', 503, 'CREDIT_PRICE_UNAVAILABLE');
      }
      return NextResponse.json({
        priceId: price.id, customData: checkoutAuthorization(user.id, 'credit', secret), email: user.email,
      }, { headers });
    }

    const { data, error } = await admin.rpc('compete_on_demand_request', {
      p_user_id: user.id, p_brand_id: brandId, p_url: url, p_sku: item.product.sku, p_request_id: requestId,
    });
    if (error) throw error;
    const claim = data as { state: State; job?: CompetitionTarget };
    if (claim.state !== 'claimed' || !claim.job) return runOutcome(claim.state);
    let coverageFailure = '';
    const job = claim.job;
    const report = await comparisonBaseline(admin, user.id, brandId, job).then(previous => collectWeeklyReport({
      ...job, previous_report: previous, marketplaces: brand.details.marketplaces, alternateUrls: item.urls,
    }, true)).catch(cause => {
      if (cause instanceof CompetitionCoverageError) coverageFailure = cause.message;
      return null;
    });
    const { data: final, error: saveError } = await admin.rpc('compete_on_demand_finish', {
      p_user_id: user.id, p_request_id: requestId, p_report: report?.phase === 'report' ? report : null,
    });
    if (saveError) throw saveError;
    if (final === 'failed' && coverageFailure) throw new AccessError(coverageFailure + ' No credit was used for this run.', 422, 'REPORT_FAILED');
    return runOutcome(final as State);
  } catch (cause) {
    const error = cause instanceof AccessError ? cause : new AccessError(
      'This report could not be confirmed. Check the result before starting another run.', 503, 'PRODUCT_REPORT_UNAVAILABLE',
    );
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers });
  }
}
