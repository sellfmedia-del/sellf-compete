import { NextResponse } from 'next/server';
import { AccessError, authenticatedClient } from '@/src/lib/server-access';
import { activateTrial } from '@/src/lib/trial-activation';

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const correctedDetails: unknown = request.headers.get('content-type')?.includes('application/json')
      ? await request.json().catch(() => null)
      : undefined;
    return NextResponse.json(await activateTrial(user, correctedDetails));
  } catch (error) {
    return NextResponse.json(
      error instanceof AccessError
        ? { error: error.message, code: error.code }
        : { error: 'Trial activation is temporarily unavailable.' },
      { status: error instanceof AccessError ? error.status : 503 },
    );
  }
}
