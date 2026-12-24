import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import { adminClient } from '@/src/lib/server-access';
import { refreshWeeklyReports } from '@/src/lib/weekly-competition-server';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  if (previewIsReadOnly()) return NextResponse.json({ error: 'Preview is read-only.' }, { status: 403 });
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + (secret ?? ''));
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  if (process.env.WEEKLY_REPORTS_ENABLED !== '1') return NextResponse.json({ status: 'disabled' });
  try {
    return NextResponse.json(await refreshWeeklyReports(adminClient()));
  } catch {
    console.error('Weekly competition refresh could not reserve jobs.');
    return NextResponse.json({ error: 'Weekly refresh is temporarily unavailable.' }, { status: 503 });
  }
}
