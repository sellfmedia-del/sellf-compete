import { NextResponse } from 'next/server';
import { readBrandId } from '@/src/lib/brand-workspace';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { catalogItems } from '@/src/lib/product-hub';
import { ownedBrand } from '@/src/lib/brand-workspace-server';
import { readWeeklyState } from '@/src/lib/weekly-competition-server';
import { weeklySections, type WeeklySetting } from '@/src/lib/weekly-competition';
import { publicUrl } from '@/src/lib/input-validation';

function invalid() {
  return new AccessError('Choose a brand, product or report section.', 422, 'INVALID_WEEKLY_SETTINGS');
}

function weeklyErrorForHistory(code: string) {
  return code === '42501' ? new AccessError('Weekly reports require an active Pro brand.', 403, 'PRO_BRAND_REQUIRED')
    : new AccessError('Weekly reports are temporarily unavailable.', 503, 'WEEKLY_REPORTS_UNAVAILABLE');
}

function failure(cause: unknown) {
  const error = cause instanceof AccessError ? cause : new AccessError('Weekly reports are temporarily unavailable.', 503, 'WEEKLY_REPORTS_UNAVAILABLE');
  return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
}

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const params = new URL(request.url).searchParams;
    const brandId = readBrandId(params.get('brandId'));
    if (!brandId) throw invalid();
    const admin = adminClient();
    const headers = { 'Cache-Control': 'private, no-store' };
    const key = params.get('product');
    if (key === null) return NextResponse.json(await readWeeklyState(admin, user.id, brandId), { headers });

    const offsetText = params.get('offset') ?? '0';
    const offset = Number(offsetText);
    if (key.length > 1200 || !/^\d+$/.test(offsetText) || !Number.isSafeInteger(offset) || offset > 1000000) throw invalid();
    const brand = await ownedBrand(admin, user.id, brandId);
    const eligibility = await admin.rpc('compete_weekly_pro', { p_brand_id: brandId });
    if (eligibility.error) throw eligibility.error;
    if (!eligibility.data) throw new AccessError('Weekly reports require an active Pro brand.', 403, 'PRO_BRAND_REQUIRED');

    const item = catalogItems(brand.details.products ?? []).find(product => product.key === key);
    if (!item) throw new AccessError('Product not found.', 404, 'PRODUCT_NOT_FOUND');
    if (!item.urls.length || item.sharedListing) return NextResponse.json({ reports: [], next: null }, { headers });
    const combined = await admin.rpc('compete_product_report_history', {
      p_user_id: user.id, p_brand_id: brandId, p_urls: item.urls, p_offset: offset,
    });
    if (!combined.error) return NextResponse.json(combined.data, { headers });
    // Keep existing weekly reports readable during deploy or rollback before the additive migration.
    if (combined.error.code !== 'PGRST202') throw weeklyErrorForHistory(combined.error.code);
    const pageSize = 12;
    const { data, error } = await admin.from('compete_weekly_reports').select('product_url,week_start,status,sections,report')
      .eq('brand_id', brandId).in('product_url', item.urls)
      .order('week_start', { ascending: false }).order('product_url').range(offset, offset + pageSize);
    if (error) throw error;
    return NextResponse.json({ reports: data.slice(0, pageSize), next: data.length > pageSize ? offset + pageSize : null }, { headers });
  } catch (cause) { return failure(cause); }
}

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const input = await request.json().catch(() => null);
    const brandId = readBrandId(input?.brandId);
    if (!brandId) throw invalid();

    let setting: WeeklySetting;
    if (input.action === 'template' && weeklySections(input.sections)) {
      setting = { action: 'template', sections: input.sections };
    } else if (input.action === 'track' && typeof input.enabled === 'boolean' && typeof input.productUrl === 'string' &&
      input.productUrl.length <= 500 && publicUrl(input.productUrl)?.startsWith('https://')) {
      setting = { action: 'track', productUrl: input.productUrl, enabled: input.enabled };
    } else {
      throw invalid();
    }
    const admin = adminClient();
    if (setting.action === 'track' && setting.enabled) {
      const brand = await ownedBrand(admin, user.id, brandId);
      const url = setting.productUrl;
      if (!catalogItems(brand.details.products ?? []).some(item => item.urls.includes(url))) {
        throw new AccessError('Give each variant a distinct catalog link before tracking it.', 422, 'INVALID_WEEKLY_PRODUCT');
      }
    }
    return NextResponse.json(await readWeeklyState(admin, user.id, brandId, setting));
  } catch (cause) { return failure(cause); }
}
