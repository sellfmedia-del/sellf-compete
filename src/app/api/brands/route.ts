import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { AccessError, adminClient, authenticatedClient } from '@/src/lib/server-access';
import { readBrandId } from '@/src/lib/brand-workspace';
import { BRAND_COOKIE, brandBillingPortal, loadBrandWorkspace, ownedBrand, saveBrand, startBrandCheckout } from '@/src/lib/brand-workspace-server';

function withSelection(response: NextResponse, id: string) {
  response.cookies.set(BRAND_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.VERCEL_ENV === 'production', path: '/', maxAge: 86400 * 365 });
  return response;
}

function failure(error: unknown) {
  if (error instanceof AccessError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: 'Brand details are temporarily unavailable. Please try again.' }, { status: 503 });
}

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const state = await loadBrandWorkspace(adminClient(), user.id, (await cookies()).get(BRAND_COOKIE)?.value);
    return NextResponse.json(state, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    if (!user.email_confirmed_at || !user.email) throw new AccessError('Verify your email first.', 403, 'EMAIL_UNVERIFIED');
    const input = await request.json().catch(() => null);
    const action = input?.action;
    const id = readBrandId(input?.id);
    const admin = adminClient();

    if (action === 'save' && (!input.id || id)) {
      const saved = await saveBrand(admin, user.id, { ...input, id: id ?? undefined });
      const response = NextResponse.json({ id: saved.id });
      return saved.selected ? withSelection(response, saved.id) : response;
    }
    if (!id) throw new AccessError('Select a brand.', 400, 'INVALID_BRAND');
    if (action === 'select') {
      const brand = await ownedBrand(admin, user.id, id);
      if (!brand.is_primary && !brand.first_payment_at) throw new AccessError('The first payment for this brand is still pending.', 409, 'PAYMENT_PENDING');
      return withSelection(NextResponse.json({ id }), id);
    }
    if (action === 'checkout') return NextResponse.json(await startBrandCheckout(admin, user.id, id));
    if (action === 'manage') return NextResponse.json({ url: await brandBillingPortal(admin, user.id, id) });
    throw new AccessError('Invalid action.', 400, 'INVALID_ACTION');
  } catch (error) { return failure(error); }
}
