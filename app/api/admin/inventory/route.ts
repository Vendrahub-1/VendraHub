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
  const after = request.nextUrl.searchParams.get('after');
  if (after && after.length > 512) return json({ error: 'Invalid inventory cursor.' }, 400);

  try {
    const scopes = await shopifyAdminGraphql<ScopeResult>(SCOPE_QUERY);
    const granted = new Set(scopes.currentAppInstallation.accessScopes.map(scope => scope.handle));
    const required = ['read_products', 'read_inventory', 'read_locations'];
    const missing = required.filter(scope => !granted.has(scope));
    if (missing.length) {
      return json({ error: 'The Shopify app connected to the admin Worker is missing required scopes: ' + missing.join(', ') + '. Add the scopes and reauthorize that app.' }, 503);
    }

    const [data, controls] = await Promise.all([
      shopifyAdminGraphql<Data>(QUERY, { after: after || null }),
      auth.supabase.from('inventory_stock_controls').select('variant_gid,location_gid,reorder_point'),
    ]);
    if (controls.error) return json({ error: 'Shopify inventory was read, but Supabase could not load saved reorder points.' }, 503);

    const map = new Map<string, number>((controls.data ?? []).map((x: { variant_gid: string; location_gid: string; reorder_point: number }) => [x.variant_gid + '|' + x.location_gid, x.reorder_point]));
    const items: InventoryRow[] = data.productVariants.nodes.flatMap((v): InventoryRow[] => {
      const levels = v.inventoryItem.inventoryLevels.nodes;
      if (!levels.length) {
        const threshold = map.get(v.id + '|all') ?? null;
        return [{ productId: v.product.id, productTitle: v.product.title, variantId: v.id, variantTitle: v.title, sku: v.sku, tracked: v.inventoryItem.tracked, locationId: null, locationName: 'All locations', available: v.inventoryQuantity, reorderPoint: threshold, lowStock: v.inventoryItem.tracked && threshold !== null && v.inventoryQuantity !== null && v.inventoryQuantity <= threshold }];
      }
      return levels.map(level => {
        const available = level.quantities.find(q => q.name === 'available')?.quantity ?? null;
        const threshold = map.get(v.id + '|' + level.location.id) ?? map.get(v.id + '|all') ?? null;
        return { productId: v.product.id, productTitle: v.product.title, variantId: v.id, variantTitle: v.title, sku: v.sku, tracked: v.inventoryItem.tracked, locationId: level.location.id, locationName: level.location.name, available, reorderPoint: threshold, lowStock: v.inventoryItem.tracked && threshold !== null && available !== null && available <= threshold };
      });
    });
    return json({ items, pageInfo: data.productVariants.pageInfo, storeConnection: 'verified' });
  } catch (error) {
    return providerFailure(error);
  }
}
