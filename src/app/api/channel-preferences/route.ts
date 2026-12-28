import { NextResponse } from 'next/server';
import { readBrandId } from '@/src/lib/brand-workspace';
import { ownedBrand } from '@/src/lib/brand-workspace-server';
import { readChannelSelection } from '@/src/lib/channel-selection';
import { catalogItems } from '@/src/lib/product-hub';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';

const headers = { 'Cache-Control': 'private, no-store' };

function invalidSelection() {
  return new AccessError('Choose valid channels and locations for this market.', 422, 'INVALID_CHANNEL_SELECTION');
}

async function preferencesFor(request: Request, input: {
  brandId?: unknown; useCase?: unknown; productKey?: unknown;
}) {
  const { user } = await authenticatedClient(request);
  const brandId = readBrandId(input.brandId);
  const { useCase, productKey = '' } = input;
  if (!brandId || (useCase !== 'arena' && useCase !== 'products' && useCase !== 'audit') ||
    typeof productKey !== 'string' || productKey.length > 1200 || new TextEncoder().encode(productKey).length > 1600 ||
    (useCase === 'products' && !productKey) || (useCase === 'audit' && productKey)) {
    throw invalidSelection();
  }
  const admin = adminClient();
  const brand = await ownedBrand(admin, user.id, brandId);
  if (productKey && !catalogItems(brand.details.products ?? []).some(item => item.key === productKey)) {
    throw new AccessError('Product not found in this brand.', 404, 'PRODUCT_NOT_FOUND');
  }
  return {
    table: admin.from('compete_channel_preferences'),
    key: { brand_id: brandId, use_case: useCase, product_key: productKey },
    brand: brand.details,
  };
}

function failure(cause: unknown) {
  const error = cause instanceof AccessError ? cause : new AccessError(
    'Channel preferences are temporarily unavailable.', 503, 'CHANNEL_PREFERENCES_UNAVAILABLE',
  );
  return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers });
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const { table, key, brand } = await preferencesFor(request, {
      brandId: params.get('brandId'), useCase: params.get('useCase'), productKey: params.get('productKey') ?? '',
    });
    const { data, error } = await table.select('selection').match(key).maybeSingle();
    if (error) throw error;
    return NextResponse.json({ selection: readChannelSelection(data?.selection, brand) }, { headers });
  } catch (cause) { return failure(cause); }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw invalidSelection();
    const { table, key, brand } = await preferencesFor(request, body);
    const selection = readChannelSelection(body.selection, brand);
    if (!selection) throw invalidSelection();
    const { error } = await table.upsert({ ...key, selection }, { onConflict: 'brand_id,use_case,product_key' });
    if (error) throw error;
    return NextResponse.json({ selection }, { headers });
  } catch (cause) { return failure(cause); }
}
