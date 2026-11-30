import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { generatePricingRecommendation } from '@/lib/ai-pricing-recommendation';
import type { PricingInput } from '@/lib/pricing';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const body = await request.json() as {
      productTitle?: string;
      category?: string;
      market?: string;
      pricing?: PricingInput;
    };
    if (!body.pricing) return NextResponse.json({ error: 'Pricing inputs are required.' }, { status: 400 });
    const result = await generatePricingRecommendation({
      productTitle: body.productTitle ?? '',
      category: body.category,
      market: body.market ?? '',
      pricing: body.pricing,
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'AI recommendation failed.';
    const status = message.includes('not configured') ? 503 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
