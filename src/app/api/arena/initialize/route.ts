import { NextResponse } from 'next/server';
import { resolveReportChannels, trendyolCatalogTarget } from '@/src/lib/services/trendyol-reports';
import { runArenaEngine } from '@/src/lib/services/arenaEngine';
import { validateArenaInput } from '@/src/lib/input-validation';
import { CompetitionCoverageError } from '@/src/lib/weekly-competition-server';
import { AccessError, adminClient, authenticatedClient, withCredit } from '@/src/lib/server-access';

export const maxDuration = 300;
export async function POST(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const body = await request.json().catch(() => null);
    let input: ReturnType<typeof validateArenaInput>;
    try { input = validateArenaInput(body ?? {}); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid input.' }, { status: 400 }); }
    const admin = adminClient();
    const scope = await resolveReportChannels(admin, user.id, body?.brandId, body?.selection);
    const { selection, publisher } = scope ?? {};
    const target = (input.platform === 'trendyol' || selection) ? await trendyolCatalogTarget(admin, user.id, body?.brandId, input.productLink) : undefined;
    const data = await withCredit(admin, user.id, true, async () => {
      const snapshot = await runArenaEngine(input.productLink, input.platform, input.category, input.competitorBrands, input.competitorProducts, null, target, selection, publisher);
      const { data, error } = await client.from('user_products').insert({ user_id: user.id, product_link: input.productLink, platform: input.platform, category: input.category, competitor_brands: input.competitorBrands, competitor_products: input.competitorProducts, latest_data: snapshot, historical_data: [], updated_at: new Date().toISOString() }).select().single();
      if (error) throw new Error('The scan could not be saved. Please try again.');
      return data;
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const status = error instanceof AccessError ? error.status : 502;
    return NextResponse.json({ error: status === 400 || error instanceof AccessError || error instanceof CompetitionCoverageError ? (error as Error).message : 'The scan could not be completed.', code: error instanceof AccessError ? error.code : 'SCAN_FAILED' }, { status });
  }
}
