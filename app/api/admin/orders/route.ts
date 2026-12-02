import { NextRequest } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type Money = { amount: string; currencyCode: string };
type LineItem = {
  id: string;
  title: string;
  quantity: number;
  sku: string | null;
  variant: { id: string; product: { id: string } } | null;
  originalUnitPriceSet: { shopMoney: Money };
};
type LineItemsPage = { nodes: LineItem[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type OrdersResult = {
  orders: {
    nodes: Array<{
      id: string;
      name: string;
      createdAt: string;
      displayFinancialStatus: string;
      displayFulfillmentStatus: string;
      totalPriceSet: { shopMoney: Money };
      lineItems: LineItemsPage;
    }>;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};
type AdditionalLineItemsResult = {
  node: { lineItems: LineItemsPage } | null;
};

const SCOPES_QUERY = 'query VendraHubOrderScopes { currentAppInstallation { accessScopes { handle } } }';
const ORDERS_QUERY = `
  query VendraHubAdminOrders($after: String) {
    orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) {
      nodes {
        id name createdAt displayFinancialStatus displayFulfillmentStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        lineItems(first: 250) {
          nodes {
            id title quantity sku
            variant { id product { id } }
            originalUnitPriceSet { shopMoney { amount currencyCode } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;
const ADDITIONAL_LINE_ITEMS_QUERY = `
  query VendraHubAdditionalOrderLineItems($orderId: ID!, $after: String) {
    node(id: $orderId) {
      ... on Order {
        lineItems(first: 250, after: $after) {
          nodes {
            id title quantity sku
            variant { id product { id } }
            originalUnitPriceSet { shopMoney { amount currencyCode } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }`;

async function fetchAllLineItems(orderId: string, firstPage: LineItemsPage): Promise<LineItem[]> {
  const items = [...firstPage.nodes];
  let pageInfo = firstPage.pageInfo;
  while (pageInfo.hasNextPage) {
    if (!pageInfo.endCursor) throw new Error('Shopify returned an incomplete order line-item cursor.');
    const page = await shopifyAdminGraphql<AdditionalLineItemsResult>(ADDITIONAL_LINE_ITEMS_QUERY, {
      orderId,
      after: pageInfo.endCursor,
    });
    if (!page.node) throw new Error('Shopify did not return the order while paginating its line items.');
    items.push(...page.node.lineItems.nodes);
    pageInfo = page.node.lineItems.pageInfo;
  }
  return items;
}

export async function GET(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;

  const after = request.nextUrl.searchParams.get('after');
  if (after && after.length > 512) return json({ error: 'Invalid order pagination cursor.' }, 400);

  try {
    const scopeData = await shopifyAdminGraphql<ScopeResult>(SCOPES_QUERY);
    const scopes = new Set(scopeData.currentAppInstallation.accessScopes.map(scope => scope.handle));
    if (!scopes.has('read_orders')) {
      return json({ error: 'Shopify Admin API is missing read_orders. Grant read_orders to the VendraHub app, reauthorize it, and update the Cloudflare credentials.' }, 503);
    }

    const data = await shopifyAdminGraphql<OrdersResult>(ORDERS_QUERY, { after: after || null });
    const shopifyOrders = data.orders.nodes;

    const orderRows = shopifyOrders.map(order => ({
      shopify_order_gid: order.id,
      order_number: order.name,
      currency: order.totalPriceSet.shopMoney.currencyCode,
      total: Number(order.totalPriceSet.shopMoney.amount),
      payment_status: order.displayFinancialStatus.toLowerCase(),
      fulfillment_status: order.displayFulfillmentStatus.toLowerCase(),
      placed_at: order.createdAt,
      synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }));

    const orderWrite = orderRows.length
      ? await auth.supabase.from('orders').upsert(orderRows, { onConflict: 'shopify_order_gid' }).select('id,shopify_order_gid')
      : { data: [], error: null };

    if (orderWrite.error) {
      console.error('Supabase Shopify order sync failed:', orderWrite.error.message);
      return json({
        orders: shopifyOrders,
        pageInfo: data.orders.pageInfo,
        sync: { status: 'failed', ordersWritten: 0, itemsWritten: 0, reason: 'Supabase rejected the order write. Check the orders_admin_insert/orders_admin_update policies and orders.manage permission.' },
      });
    }

    const localIdByShopifyId = new Map((orderWrite.data ?? []).map(row => [row.shopify_order_gid, row.id]));
    const allLineItemsByOrder = new Map<string, LineItem[]>();
    for (const order of shopifyOrders) {
      allLineItemsByOrder.set(order.id, await fetchAllLineItems(order.id, order.lineItems));
    }

    const itemRows = shopifyOrders.flatMap(order => {
      const localOrderId = localIdByShopifyId.get(order.id);
      if (!localOrderId) return [];
      return (allLineItemsByOrder.get(order.id) ?? []).map(item => {
        const unitPrice = Number(item.originalUnitPriceSet.shopMoney.amount);
        return {
          shopify_line_item_gid: item.id,
          order_id: localOrderId,
          shopify_product_gid: item.variant?.product.id ?? null,
          shopify_variant_gid: item.variant?.id ?? null,
          product_title: item.title,
          sku: item.sku,
          quantity: item.quantity,
          unit_price: unitPrice,
          line_total: unitPrice * item.quantity,
          currency: item.originalUnitPriceSet.shopMoney.currencyCode,
        };
      });
    });

    const itemWrite = itemRows.length
      ? await auth.supabase.from('order_items').upsert(itemRows, { onConflict: 'shopify_line_item_gid' })
      : { error: null };

    if (itemWrite.error) {
      console.error('Supabase Shopify order-item sync failed:', itemWrite.error.message);
      return json({
        orders: shopifyOrders,
        pageInfo: data.orders.pageInfo,
        sync: { status: 'partial', ordersWritten: orderWrite.data?.length ?? 0, itemsWritten: 0, reason: 'Order headers synced, but Supabase rejected order items. Check order_items_admin_insert/order_items_admin_update policies.' },
      });
    }

    return json({
      orders: shopifyOrders,
      pageInfo: data.orders.pageInfo,
      sync: { status: 'complete', ordersWritten: orderWrite.data?.length ?? 0, itemsWritten: itemRows.length },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Admin orders lookup failed:', detail);
    if (/credentials are not configured|domain is missing or invalid/i.test(detail)) {
      return json({ error: 'Shopify Admin API credentials are missing from this Cloudflare environment. Configure the Shopify store domain and server-side Admin API credentials.' }, 503);
    }
    if (/HTTP 401|token exchange failed \\(401\\)|invalid_client|unauthorized_client/i.test(detail)) {
      return json({ error: 'Shopify rejected the Admin API credentials. Verify the token belongs to the configured store and update it in Cloudflare.' }, 503);
    }
    if (/access denied|not authorized|permission|scope/i.test(detail)) {
      return json({ error: 'Shopify denied order access. Confirm read_orders is granted to the app and reauthorize it.' }, 502);
    }
    return json({ error: 'Shopify Admin API request failed: ' + detail.slice(0, 220) }, 502);
  }
}
