import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { getExchangeRates } from '@/lib/exchange-rates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  const url = new URL(request.url);
  const base = url.searchParams.get('base') ?? 'NGN';
  try {
    const snapshot = await getExchangeRates(base);
    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not retrieve exchange rates.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
