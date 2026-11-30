import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { getCjProductAndShippingQuote } from '@/lib/cj-dropshipping';
import { getExchangeRates } from '@/lib/exchange-rates';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const body = await request.json() as {
      productId?: string;
      variantId?: string;
      originCountryCode?: string;
      destinationCountryCode?: string;
      quantity?: number;
    };
    const quote = await getCjProductAndShippingQuote({
      productId: body.productId ?? '',
      variantId: body.variantId ?? '',
      originCountryCode: (body.originCountryCode ?? '').toUpperCase(),
      destinationCountryCode: (body.destinationCountryCode ?? '').toUpperCase(),
      quantity: body.quantity ?? 1,
    });
    const rates = await getExchangeRates('USD');
    const usdToNgn = rates.rates.NGN;
    const quoteWithNgn = {
      ...quote,
      supplierCostNgn: Math.round(quote.supplierCostUsd * usdToNgn * 100) / 100,
      shippingOptions: quote.shippingOptions.map(option => ({
        ...option,
        shippingCostNgn: Math.round(option.shippingCostUsd * usdToNgn * 100) / 100,
      })),
      exchangeRate: { from: 'USD', to: 'NGN', rate: usdToNgn, fetchedAt: rates.fetchedAt },
    };
    return NextResponse.json({ quote: quoteWithNgn, productImported: false, orderPlaced: false }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CJ quote request failed.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
