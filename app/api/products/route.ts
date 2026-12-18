import { NextRequest, NextResponse } from 'next/server';
import { listSupabaseCatalogProducts } from '@/lib/supabase/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const search = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? '20');
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 100) : 20;
  try {
    const products = await listSupabaseCatalogProducts(search, limit);
    return NextResponse.json({ products, source: 'supabase' }, { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } });
  } catch (error) {
    console.error('Supabase product catalogue request failed:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'Could not load products from the central catalogue.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
