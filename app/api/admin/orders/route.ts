import { NextRequest } from 'next/server';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const after = request.nextUrl.searchParams.get('after') ?? '0';
 const offset = Number(after);
 if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || String(offset) !== after) {
  return json({ error: 'Invalid order pagination cursor.' }, 400);
 }
 const { data, count, error } = await auth.supabase.from('orders')
  .select('shopify_order_gid,shopify_payload,placed_at', { count: 'exact' })
  .not('shopify_payload', 'is', null)
  .order('placed_at', { ascending: false })
  .range(offset, offset + 49);
 if (error) {
  console.error('Admin Supabase order list failed:', error.message);
  return json({ error: 'Could not load orders from Supabase.' }, 500);
 }
 const rows = data ?? [];
 const orders = rows.map(row => row.shopify_payload).filter(Boolean);
 const hasNextPage = offset + rows.length < (count ?? 0);
 return json({ orders, pageInfo: { hasNextPage, endCursor: hasNextPage ? String(offset + rows.length) : null }, source: 'supabase' });
}
