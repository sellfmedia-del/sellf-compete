import { NextResponse } from 'next/server';
import { AccessError, authenticatedClient } from '@/src/lib/server-access';
import { activateTrial } from '@/src/lib/trial-activation';

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    return NextResponse.json(await activateTrial(user));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof AccessError ? error.message : 'Trial activation is temporarily unavailable.' },
      { status: error instanceof AccessError ? error.status : 503 },
    );
  }
}
