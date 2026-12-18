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
 const after = request.nextUrl.searchParams.get('after') ?? '0';
 const offset = /^\\d+$/.test(after) ? Number(after) : NaN;
 if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) return json({ error: 'Invalid order pagination cursor.' }, 400);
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
