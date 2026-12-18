import { NextRequest } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
import { syncShopifyOrderToSupabase } from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type OrdersResult = {
  orders: {
    nodes: Array<{
      id: string;
      name: string;
      createdAt: string;
      displayFinancialStatus: string;
      displayFulfillmentStatus: string;
      customer?: { id: string } | null;
      fulfillments?: Array<{
        id: string;
        status?: string | null;
        displayStatus?: string | null;
        createdAt?: string | null;
        updatedAt?: string | null;
        deliveredAt?: string | null;
        inTransitAt?: string | null;
        estimatedDeliveryAt?: string | null;
        trackingInfo?: Array<{ company?: string | null; number?: string | null; url?: string | null }>;
        fulfillmentLineItems?: {
          nodes: Array<{ id: string; quantity: number; lineItem: { id: string } }>;
        };
      }>;
      totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
      subtotalPriceSet?: { shopMoney: { amount: string } } | null;
      totalDiscountsSet?: { shopMoney: { amount: string } } | null;
      totalShippingPriceSet?: { shopMoney: { amount: string } } | null;
      totalTaxSet?: { shopMoney: { amount: string } } | null;
      lineItems: {
        nodes: Array<{
          id: string;
          title: string;
          quantity: number;
          sku?: string | null;
          product?: { id: string } | null;
          variant?: { id: string } | null;
          originalUnitPriceSet?: { shopMoney: { amount: string; currencyCode: string } } | null;
        }>;
      };
    }>;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const SCOPES_QUERY = 'query VendraHubOrderScopes { currentAppInstallation { accessScopes { handle } } }';
const ORDERS_QUERY = `
 query VendraHubAdminOrders($after: String) {
  orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) {
   nodes { id name createdAt displayFinancialStatus displayFulfillmentStatus customer { id } fulfillments(first: 50) { id status displayStatus createdAt updatedAt deliveredAt inTransitAt estimatedDeliveryAt trackingInfo { company number url } fulfillmentLineItems(first: 100) { nodes { id quantity lineItem { id } } } } totalPriceSet { shopMoney { amount currencyCode } } subtotalPriceSet { shopMoney { amount } } totalDiscountsSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } lineItems(first: 50) { nodes { id title quantity sku product { id } variant { id } originalUnitPriceSet { shopMoney { amount currencyCode } } } } }
   pageInfo { hasNextPage endCursor }
  }
 }`;

export async function GET(request: NextRequest) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const after = request.nextUrl.searchParams.get('after');
 if (after && after.length > 512) return json({ error: 'Invalid order pagination cursor.' }, 400);
 try {
  const scopeData = await shopifyAdminGraphql<ScopeResult>(SCOPES_QUERY);
  const scopes = new Set(scopeData.currentAppInstallation.accessScopes.map(scope => scope.handle));
  if (!scopes.has('read_orders')) return json({ error: 'Shopify Admin API is missing read_orders. Grant read_orders to the VendraHub app, reinstall or reauthorize it, then update the deployment credentials.' }, 503);
  const data = await shopifyAdminGraphql<OrdersResult>(ORDERS_QUERY, { after: after || null });
  await Promise.all(data.orders.nodes.map(order => syncShopifyOrderToSupabase(auth.supabase, order)));
  const ids = data.orders.nodes.map(order => order.id);
  const mirrored = ids.length ? await auth.supabase.from('orders').select('shopify_order_gid,shopify_payload').in('shopify_order_gid', ids) : { data: [], error: null };
  if (mirrored.error) throw new Error('Supabase could not read back the synchronised Shopify orders: ' + mirrored.error.message);
  const byId = new Map((mirrored.data ?? []).map((row: { shopify_order_gid: string; shopify_payload: unknown }) => [row.shopify_order_gid, row.shopify_payload]));
  const orders = ids.map(id => byId.get(id)).filter(Boolean);
  return json({ orders, pageInfo: data.orders.pageInfo, source: 'supabase_mirror' });
 } catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error('Admin orders lookup failed:', detail);
  if (/credentials are not configured|domain is missing or invalid/i.test(detail)) return json({ error: 'Shopify Admin API credentials are missing from this Cloudflare environment. Configure SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET as server-side secrets.' }, 503);
  if (/token exchange failed \(401\)|invalid_client|unauthorized_client/i.test(detail)) return json({ error: 'Shopify rejected the Admin API app credentials. Verify the Client ID and Client Secret, then reauthorize the app.' }, 503);
  if (/access denied|not authorized|permission|scope/i.test(detail)) return json({ error: 'Shopify denied order access. Confirm read_orders is granted to the same app credentials used by this deployment and that the app has been reauthorized.' }, 502);
  if (/protected customer data|customer data/i.test(detail)) return json({ error: 'Shopify requires protected customer-data approval for the requested fields. This order list does not request customer names, emails, phone numbers or addresses; review the Shopify app approval and field access.' }, 502);
  return json({ error: 'Shopify Admin API request failed: ' + detail.slice(0, 220) }, 502);
 }
}
