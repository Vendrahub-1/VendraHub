import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  getSupabaseCatalogProductByHandle,
  getSupabaseCatalogProductsByIds,
  listSupabaseCatalogProducts,
} from '@/lib/supabase/catalog';

export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200, isPrivate = false) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': isPrivate ? 'private, no-store' : 'public, max-age=60, stale-while-revalidate=300' },
  });
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const resource = url.searchParams.get('resource');
  if (resource === 'customer-orders') {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user?.email) return json({ error: 'A signed-in customer session is required.' }, 401, true);
    const { data, error } = await supabase.from('orders')
      .select('shopify_order_gid,order_number,placed_at,currency,total,payment_status,fulfillment_status,tracking_number,shopify_payload')
      .or('user_id.eq.' + user.id + ',customer_email.eq.' + user.email.trim().toLowerCase())
      .order('placed_at', { ascending: false })
      .limit(50);
    if (error) {
      console.error('Customer Supabase order history read failed:', error.message);
      return json({ error: 'Could not load order history from Supabase.' }, 500, true);
    }
    return json({ orders: (data ?? []).map(row => row.shopify_payload ?? row), source: 'supabase' }, 200, true);
  }

  const idsParam = url.searchParams.get('ids');
  if (idsParam !== null) {
    const ids = idsParam.split(',').slice(0, 50);
    try {
      const products = await getSupabaseCatalogProductsByIds(ids);
      return json({ products, source: 'supabase' });
    } catch (error) {
      console.error('Supabase product ID lookup failed:', error instanceof Error ? error.message : String(error));
      return json({ error: 'Could not load product details from Supabase.' }, 500);
    }
  }

  const handle = url.searchParams.get('handle');
  if (handle) {
    try {
      const product = await getSupabaseCatalogProductByHandle(handle);
      return product ? json({ product, source: 'supabase' }) : json({ error: 'Product not found.' }, 404);
    } catch (error) {
      console.error('Supabase product handle lookup failed:', error instanceof Error ? error.message : String(error));
      return json({ error: 'Could not load product details from Supabase.' }, 500);
    }
  }

  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const rawLimit = Number(url.searchParams.get('limit') ?? '20');
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 100) : 20;
  try {
    const products = await listSupabaseCatalogProducts(search, limit);
    return json({ products, source: 'supabase' });
  } catch (error) {
    console.error('Supabase public catalogue read failed:', error instanceof Error ? error.message : String(error));
    return json({ error: 'Could not load products from the central catalogue.' }, 500);
  }
}
