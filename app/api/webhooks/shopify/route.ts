import { createClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  syncShopifyCustomerToSupabase,
  syncShopifyOrderToSupabase,
  syncShopifyProductToSupabase,
} from '@/lib/shopify-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function env(name: string): Promise<string> {
  try {
    const { env: workerEnv } = await import('cloudflare:workers');
    const value = (workerEnv as unknown as Record<string, string | undefined>)[name];
    if (value) return value;
  } catch { /* local Node runtime */ }
  return process.env[name] ?? '';
}

function safeEqualBase64(signature: string, expected: Buffer): boolean {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const provided = Buffer.from(signature, 'base64');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function verifyHmac(raw: string, signature: string, secret: string) {
  const expected = createHmac('sha256', secret).update(raw, 'utf8').digest();
  return safeEqualBase64(signature, expected);
}

const INVENTORY_PRODUCT_QUERY = `query WebhookInventoryProduct($id: ID!) { inventoryItem(id: $id) { variant { product { id } } } }`;
const PRODUCT_QUERY = `query WebhookProduct($id: ID!) {
  shop { currencyCode }
  product(id: $id) {
    id title handle descriptionHtml vendor productType status tags
    media(first: 100) { nodes { id mediaContentType status preview { image { url altText } } } }
    variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } } }
  }
}`;
const ORDER_QUERY = `query WebhookOrder($id: ID!) {
  order(id: $id) {
    id name createdAt displayFinancialStatus displayFulfillmentStatus
    totalPriceSet { shopMoney { amount currencyCode } }
    subtotalPriceSet { shopMoney { amount } }
    totalDiscountsSet { shopMoney { amount } }
    totalShippingPriceSet { shopMoney { amount } }
    totalTaxSet { shopMoney { amount } }
    customer { id displayName defaultEmailAddress { emailAddress } }
    fulfillments(first: 50) {
      id status displayStatus createdAt updatedAt deliveredAt inTransitAt estimatedDeliveryAt
      trackingInfo { company number url }
      fulfillmentLineItems(first: 100) { nodes { id quantity lineItem { id } } }
    }
    lineItems(first: 250) { nodes { id title quantity sku product { id } variant { id } originalUnitPriceSet { shopMoney { amount currencyCode } } } }
  }
}`;
const CUSTOMER_QUERY = `query WebhookCustomer($id: ID!) {
  customer(id: $id) {
    id displayName firstName lastName
    defaultEmailAddress { emailAddress }
    defaultPhoneNumber { phoneNumber }
    numberOfOrders amountSpent { amount currencyCode }
    createdAt updatedAt state
  }
}`;

export async function POST(request: Request) {
  const raw = await request.text();
  const signature = request.headers.get('x-shopify-hmac-sha256') ?? '';
  const secret = await env('Shopify_Cline_secret_V2') || await env('SHOPIFY_ADMIN_CLIENT_SECRET') || await env('SHOPIFY_CLIENT_SECRET');
  if (!secret || !await verifyHmac(raw, signature, secret)) {
    return Response.json({ error: 'Invalid Shopify webhook signature.' }, { status: 401 });
  }

  const eventId = request.headers.get('x-shopify-webhook-id') ?? '';
  const topic = (request.headers.get('x-shopify-topic') ?? '').toLowerCase();
  const shop = request.headers.get('x-shopify-shop-domain') ?? '';
  if (!eventId || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop)) {
    return Response.json({ error: 'Missing or invalid Shopify webhook metadata.' }, { status: 400 });
  }

  const supabaseUrl = await env('NEXT_PUBLIC_SUPABASE_URL') || await env('SUPABASE_URL');
  const serviceKey = await env('SUPABASE_SERVICE_ROLE_KEY') || await env('SUPABASE_SECRET_KEY');
  if (!supabaseUrl || !serviceKey) {
    console.error('Shopify webhook receiver requires server-side Supabase URL and service key.');
    return Response.json({ error: 'Webhook receiver is not configured.' }, { status: 503 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Webhook body is not valid JSON.' }, { status: 400 });
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let attemptCount = 1;
  const attemptedAt = new Date().toISOString();
  const { error: claimError } = await supabase.from('shopify_webhook_events').insert({
    webhook_id: eventId, topic, shop_domain: shop, status: 'processing',
    raw_payload: payload, attempt_count: attemptCount, last_attempt_at: attemptedAt,
  });
  if (claimError) {
    if (claimError.code === '23505') {
      const { data: prior } = await supabase.from('shopify_webhook_events')
        .select('status,attempt_count').eq('webhook_id', eventId).maybeSingle();
      if (prior?.status !== 'failed') return Response.json({ ok: true, duplicate: true });
      attemptCount = Number(prior?.attempt_count ?? 0) + 1;
      const { error: retryError } = await supabase.from('shopify_webhook_events')
        .update({
          status: 'processing', error: null, error_code: null, next_retry_at: null,
          attempt_count: attemptCount, last_attempt_at: attemptedAt, received_at: attemptedAt,
          raw_payload: payload,
        })
        .eq('webhook_id', eventId).eq('status', 'failed');
      if (retryError) return Response.json({ error: 'Failed webhook could not be reclaimed.' }, { status: 503 });
    } else {
      console.error('Could not claim Shopify webhook:', claimError.message);
      return Response.json({ error: 'Webhook event could not be recorded.' }, { status: 503 });
    }
  }

  try {
    const numericId = typeof payload.id === 'number' || typeof payload.id === 'string' ? String(payload.id) : '';
    const productId = typeof payload.product_id === 'number' || typeof payload.product_id === 'string' ? String(payload.product_id) : '';
    const toGid = (type: string, id: string) => id.startsWith('gid://') ? id : `gid://shopify/${type}/${id}`;

    if (topic === 'products/delete') {
      if (!numericId) throw new Error('Product deletion webhook has no product ID.');
      const { error } = await supabase.from('products').delete()
        .eq('shopify_product_gid', toGid('Product', numericId));
      if (error) throw new Error(error.message);
    } else if (topic.startsWith('products/')) {
      if (!numericId) throw new Error('Product webhook has no product ID.');
      const fresh = await (await import('@/lib/shopify-admin')).shopifyAdminGraphql<{
        product: Parameters<typeof syncShopifyProductToSupabase>[1] | null;
        shop: { currencyCode: string };
      }>(PRODUCT_QUERY, { id: toGid('Product', numericId) });
      if (!fresh.product) throw new Error('Shopify product was not found.');
      await syncShopifyProductToSupabase(supabase, fresh.product, fresh.shop.currencyCode);
    } else if (topic === 'inventory_levels/update') {
      if (!productId) throw new Error('Inventory webhook has no product_id; inventory mirror requires product context.');
      const inventoryItemId = typeof payload.inventory_item_id === 'number' || typeof payload.inventory_item_id === 'string' ? String(payload.inventory_item_id) : '';
      const inventoryItemGid = toGid('InventoryItem', inventoryItemId);
      if (!inventoryItemId) throw new Error('Inventory webhook has no inventory_item_id.');
      const inventoryContext = await (await import('@/lib/shopify-admin')).shopifyAdminGraphql<{
        inventoryItem: { variant: { product: { id: string } } | null } | null;
      }>(INVENTORY_PRODUCT_QUERY, { id: inventoryItemGid });
      const resolvedProductId = inventoryContext.inventoryItem?.variant?.product?.id ?? (productId ? toGid('Product', productId) : '');
      if (!resolvedProductId) throw new Error('Shopify inventory item could not be linked to a product.');
      const fresh = await (await import('@/lib/shopify-admin')).shopifyAdminGraphql<{
        product: Parameters<typeof syncShopifyProductToSupabase>[1] | null;
        shop: { currencyCode: string };
      }>(PRODUCT_QUERY, { id: resolvedProductId });
      if (!fresh.product) throw new Error('Shopify product was not found for inventory update.');
      await syncShopifyProductToSupabase(supabase, fresh.product, fresh.shop.currencyCode);
    } else if (topic.startsWith('orders/') || topic.startsWith('fulfillments/') || topic.startsWith('fulfillment_events/')) {
      const orderNumericId = topic.startsWith('orders/')
        ? numericId
        : (typeof payload.order_id === 'number' || typeof payload.order_id === 'string' ? String(payload.order_id) : '');
      if (!orderNumericId) throw new Error('Order or fulfillment webhook has no order_id.');
      const fresh = await (await import('@/lib/shopify-admin')).shopifyAdminGraphql<{
        order: Parameters<typeof syncShopifyOrderToSupabase>[1] | null;
      }>(ORDER_QUERY, { id: toGid('Order', orderNumericId) });
      if (!fresh.order) throw new Error('Shopify order was not found.');
      await syncShopifyOrderToSupabase(supabase, fresh.order);

      if (topic === 'fulfillments/delete') {
        if (!numericId) throw new Error('Fulfillment deletion webhook has no fulfillment ID.');
        const { error } = await supabase.from('shopify_fulfillments').delete()
          .eq('shopify_fulfillment_gid', toGid('Fulfillment', numericId));
        if (error) throw new Error(error.message);
      }

      const orderRow = await supabase.from('orders').select('id')
        .eq('shopify_order_gid', toGid('Order', orderNumericId)).single();
      if (orderRow.error) throw new Error('Synced order could not be found for fulfillment event: ' + orderRow.error.message);
      if (topic.startsWith('fulfillment')) {
        const { error } = await supabase.from('order_fulfillment_events').insert({
          order_id: orderRow.data.id,
          event_type: topic,
          details: payload,
        });
        if (error) throw new Error('Fulfillment event history could not be saved: ' + error.message);
      }
    } else if (topic.startsWith('customers/')) {
      if (!numericId) throw new Error('Customer webhook has no customer ID.');
      if (topic === 'customers/delete') {
        const { error } = await supabase.from('shopify_customers').delete()
          .eq('shopify_customer_gid', toGid('Customer', numericId));
        if (error) throw new Error(error.message);
      } else {
        const fresh = await (await import('@/lib/shopify-admin')).shopifyAdminGraphql<{
          customer: Parameters<typeof syncShopifyCustomerToSupabase>[1] | null;
        }>(CUSTOMER_QUERY, { id: toGid('Customer', numericId) });
        if (!fresh.customer) throw new Error('Shopify customer was not found.');
        await syncShopifyCustomerToSupabase(supabase, fresh.customer);
      }
    } else {
      throw new Error(`Unsupported Shopify webhook topic: ${topic}`);
    }

    const { error: completeError } = await supabase.from('shopify_webhook_events').update({
      status: 'processed', processed_at: new Date().toISOString(), error: null,
      error_code: null, next_retry_at: null,
    }).eq('webhook_id', eventId);
    if (completeError) throw new Error('Webhook succeeded but its ledger could not be marked processed: ' + completeError.message);
    return Response.json({ ok: true, topic, eventId });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown webhook processing error.';
    const retryDelayMinutes = Math.min(60, 2 ** Math.min(attemptCount, 6));
    const nextRetryAt = new Date(Date.now() + retryDelayMinutes * 60_000).toISOString();
    const { error: logError } = await supabase.from('shopify_webhook_events').update({
      status: 'failed', error: message, error_code: 'PROCESSING_FAILED',
      last_error_at: new Date().toISOString(), next_retry_at: nextRetryAt,
    }).eq('webhook_id', eventId);
    if (logError) console.error('Shopify webhook failure could not be persisted:', logError.message);
    console.error('Shopify webhook processing failed:', { eventId, topic, attemptCount, nextRetryAt, message });
    return Response.json({ error: 'Webhook processing failed; event recorded for reconciliation.' }, { status: 500 });
  }
}
