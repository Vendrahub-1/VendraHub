import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { calculatePricing, type PricingInput } from '@/lib/pricing';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;


  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Pricing input must be an object.' }, { status: 400 });
  }

  try {
    const result = calculatePricing(body as PricingInput);
    return NextResponse.json({ result }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid pricing input.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
