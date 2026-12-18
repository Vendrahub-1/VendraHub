import { NextRequest } from 'next/server';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type InventoryRow = { productId: string; productTitle: string; variantId: string; variantTitle: string; sku: string | null; tracked: boolean; locationId: string | null; locationName: string; available: number | null; reorderPoint: number | null; lowStock: boolean };
export async function GET(request: NextRequest) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const after = request.nextUrl.searchParams.get('after') ?? '0';
 const offset = Number(after);
 if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || String(offset) !== after) return json({ error: 'Invalid inventory cursor.' }, 400);
 const [variants, controls] = await Promise.all([
  auth.supabase.from('product_variants')
   .select('shopify_variant_gid,title,sku,inventory_quantity,available_for_sale,products!inner(shopify_product_gid,title)', { count: 'exact' })
   .order('title', { ascending: true }).range(offset, offset + 99),
  auth.supabase.from('inventory_stock_controls').select('variant_gid,location_gid,reorder_point'),
 ]);
 if (variants.error || controls.error) {
  console.error('Admin Supabase inventory read failed:', variants.error?.message, controls.error?.message);
  return json({ error: 'Could not load inventory records from Supabase.' }, 500);
 }
 const thresholds = new Map<string, number>((controls.data ?? []).map(row => [row.variant_gid + '|' + row.location_gid, row.reorder_point]));
 const rows = variants.data ?? [];
 const items: InventoryRow[] = rows.map(row => {
  const product = Array.isArray(row.products) ? row.products[0] : row.products;
  const available = row.inventory_quantity;
  const threshold = thresholds.get(row.shopify_variant_gid + '|all') ?? null;
  const tracked = available !== null;
  return { productId: product?.shopify_product_gid ?? '', productTitle: product?.title ?? 'Unknown product', variantId: row.shopify_variant_gid, variantTitle: row.title, sku: row.sku, tracked, locationId: null, locationName: 'All locations', available, reorderPoint: threshold, lowStock: tracked && threshold !== null && available !== null && available <= threshold };
 });
 const hasNextPage = offset + rows.length < (variants.count ?? 0);
 return json({ items, pageInfo: { hasNextPage, endCursor: hasNextPage ? String(offset + rows.length) : null }, source: 'supabase' });
}
