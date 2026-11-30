import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { analyseBulkPricing, type BulkPricingItem } from '@/lib/pricing-bulk';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const body = await request.json() as { items?: BulkPricingItem[] };
    const results = analyseBulkPricing(body.items ?? []);
    return NextResponse.json({ results, updatesApplied: false }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Bulk analysis failed.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
