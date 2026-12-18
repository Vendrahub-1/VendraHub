import { NextRequest } from 'next/server';
import { shopifyAdminGraphql, safeProviderMessage } from '@/lib/shopify-admin';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type Level = { location: { id: string; name: string }; quantities: Array<{ name: string; quantity: number }> };
type Variant = { id: string; title: string; sku: string | null; inventoryQuantity: number | null; product: { id: string; title: string }; inventoryItem: { tracked: boolean; inventoryLevels: { nodes: Level[] } } };
type Data = { productVariants: { nodes: Variant[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
type InventoryRow = { productId: string; productTitle: string; variantId: string; variantTitle: string; sku: string | null; tracked: boolean; locationId: string | null; locationName: string; available: number | null; reorderPoint: number | null; lowStock: boolean };

const SCOPE_QUERY = 'query VendraHubInventoryScopes { currentAppInstallation { accessScopes { handle } } }';
const QUERY = `query VendraHubInventory($after:String) {
  productVariants(first:100,after:$after,sortKey:ID,reverse:true) {
    nodes {
      id title sku inventoryQuantity product { id title }
      inventoryItem {
        tracked
        inventoryLevels(first:100) {
          nodes { location { id name } quantities(names:["available"]) { name quantity } }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

function providerFailure(error: unknown) {
  const detail = safeProviderMessage(error instanceof Error ? error.message : error);
  if (/HTTP 401|HTTP 403|invalid.*token|unauthorized/i.test(detail)) {
    return json({ error: 'Shopify rejected the Admin API credential configured on the admin Worker. Verify the admin token belongs to the configured admin store.' }, 502);
  }
  if (/HTTP 404|not found/i.test(detail)) {
    return json({ error: 'Shopify Admin API returned 404. Verify the admin store domain and API version configured on the admin Worker.' }, 502);
  }
  if (/access denied|scope|permission/i.test(detail)) {
    return json({ error: 'Shopify denied inventory access. The connected app must have read_products, read_inventory and read_locations, then be reauthorized.' }, 502);
  }
  console.error('Inventory query failed:', detail);
  return json({ error: 'Inventory request failed. Check the admin Worker Shopify credential, store domain and API scopes.' }, 502);
}

export async function GET(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  const after = request.nextUrl.searchParams.get('after') ?? '0';
  const offset = /^\\d+$/.test(after) ? Number(after) : NaN;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) return json({ error: 'Invalid inventory cursor.' }, 400);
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
    return {
      productId: product?.shopify_product_gid ?? '',
      productTitle: product?.title ?? 'Unknown product',
      variantId: row.shopify_variant_gid,
      variantTitle: row.title,
      sku: row.sku,
      tracked,
      locationId: null,
      locationName: 'All locations',
      available,
      reorderPoint: threshold,
      lowStock: tracked && threshold !== null && available !== null && available <= threshold,
    };
  });
  const hasNextPage = offset + rows.length < (variants.count ?? 0);
  return json({ items, pageInfo: { hasNextPage, endCursor: hasNextPage ? String(offset + rows.length) : null }, source: 'supabase' });
}
