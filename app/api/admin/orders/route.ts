import { NextRequest } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
import { syncShopifyOrderToSupabase } from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type OrdersResult = {
 orders: {
  nodes: Array<{ id: string; name: string; createdAt: string; displayFinancialStatus: string; displayFulfillmentStatus: string; totalPriceSet: { shopMoney: { amount: string; currencyCode: string } }; lineItems: { nodes: Array<{ title: string; quantity: number }> } }>;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
 };
};

const SCOPES_QUERY = 'query VendraHubOrderScopes { currentAppInstallation { accessScopes { handle } } }';
const ORDERS_QUERY = `
 query VendraHubAdminOrders($after: String) {
  orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) {
   nodes { id name createdAt displayFinancialStatus displayFulfillmentStatus totalPriceSet { shopMoney { amount currencyCode } } subtotalPriceSet { shopMoney { amount } } totalDiscountsSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } lineItems(first: 50) { nodes { id title quantity sku product { id } variant { id } originalUnitPriceSet { shopMoney { amount currencyCode } } } } }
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
  return json({ orders: data.orders.nodes, pageInfo: data.orders.pageInfo });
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
