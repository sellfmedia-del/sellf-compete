import { NextResponse } from 'next/server';
import { readBrandId } from '@/src/lib/brand-workspace';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { readWeeklyState } from '@/src/lib/weekly-competition-server';
import { weeklySections, type WeeklySetting } from '@/src/lib/weekly-competition';
import { publicUrl } from '@/src/lib/input-validation';

function invalid() {
  return new AccessError('Choose a brand, product or report section.', 422, 'INVALID_WEEKLY_SETTINGS');
}

function failure(cause: unknown) {
  const error = cause instanceof AccessError ? cause : new AccessError('Weekly reports are temporarily unavailable.', 503, 'WEEKLY_REPORTS_UNAVAILABLE');
  return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
}

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const brandId = readBrandId(new URL(request.url).searchParams.get('brandId'));
    if (!brandId) throw invalid();
    return NextResponse.json(await readWeeklyState(adminClient(), user.id, brandId), { headers: { 'Cache-Control': 'private, no-store' } });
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
    return NextResponse.json(await readWeeklyState(adminClient(), user.id, brandId, setting));
  } catch (cause) { return failure(cause); }
}
