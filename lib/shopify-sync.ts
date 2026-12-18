import type { SupabaseClient } from '@supabase/supabase-js';

type DbClient = SupabaseClient;

type ShopifyVariant = {
  id: string;
  title: string;
  price: string;
  sku: string | null;
  inventoryQuantity?: number | null;
  availableForSale?: boolean;
  selectedOptions?: Array<{ name: string; value: string }>;
};

type ShopifyProduct = {
  id: string;
  title: string;
  handle?: string | null;
  descriptionHtml?: string | null;
  vendor?: string | null;
  productType?: string | null;
  status: string;
  tags?: string[];
  updatedAt?: string;
  media?: { nodes: Array<{
    id: string;
    mediaContentType: string;
    status: string;
    preview?: { image?: { url: string; altText?: string | null } | null } | null;
  }> };
  variants?: { nodes: ShopifyVariant[] };
};

type ShopifyOrder = {
  id: string;
  name: string;
  createdAt: string;
  displayFinancialStatus?: string | null;
  displayFulfillmentStatus?: string | null;
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  subtotalPriceSet?: { shopMoney: { amount: string } } | null;
  totalDiscountsSet?: { shopMoney: { amount: string } } | null;
  totalShippingPriceSet?: { shopMoney: { amount: string } } | null;
  totalTaxSet?: { shopMoney: { amount: string } } | null;
  customer?: {
    id: string;
    displayName?: string | null;
    defaultEmailAddress?: { emailAddress: string | null } | null;
  } | null;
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
    fulfillmentLineItems?: { nodes: Array<{ id: string; quantity: number; lineItem: { id: string } }> };
  }>;
  lineItems: { nodes: Array<{
    id: string;
    title: string;
    quantity: number;
    sku?: string | null;
    product?: { id: string } | null;
    variant?: { id: string } | null;
    originalUnitPriceSet?: { shopMoney: { amount: string; currencyCode: string } } | null;
  }> };
};

type ShopifyCustomer = {
  id: string;
  displayName: string;
  firstName?: string | null;
  lastName?: string | null;
  defaultEmailAddress?: { emailAddress: string | null } | null;
  defaultPhoneNumber?: { phoneNumber: string | null } | null;
  numberOfOrders: number;
  amountSpent: { amount: string; currencyCode: string };
  createdAt: string;
  updatedAt?: string;
  state: string;
};

function throwDbError(operation: string, error: { message: string } | null) {
  if (error) throw new Error(`Supabase ${operation} sync failed: ${error.message}`);
}

/** Upsert a Shopify product and its variants into the authenticated admin's Supabase session. */
export async function syncShopifyProductToSupabase(
  supabase: DbClient,
  product: ShopifyProduct,
  currencyCode: string,
) {
  const existingProduct = await supabase.from('products')
    .select('storefront_published')
    .eq('shopify_product_gid', product.id)
    .maybeSingle();
  throwDbError('existing product visibility read', existingProduct.error);
  const isNewProduct = !existingProduct.data;
  const shouldAutoPublish = isNewProduct && String(product.status).toLowerCase() === 'active' && currencyCode === 'USD';
  const productResult = await supabase.from('products').upsert({
    shopify_product_gid: product.id,
    title: product.title,
    handle: product.handle ?? null,
    description: product.descriptionHtml ?? null,
    vendor: product.vendor ?? null,
    product_type: product.productType ?? null,
    status: String(product.status).toLowerCase(),
    currency: currencyCode,
    ...(isNewProduct ? { storefront_published: shouldAutoPublish } : {}),
    synced_at: new Date().toISOString(),
    shopify_payload: product,
  }, { onConflict: 'shopify_product_gid' }).select('id,shopify_payload').single();
  throwDbError('product', productResult.error);
  if (!productResult.data) throw new Error('Supabase product sync returned no row.');
  const productId = productResult.data.id as string;

  const variants = product.variants?.nodes ?? [];
  const variantIds = new Map<string, string>();
  if (variants.length) {
    const rows = variants.map((variant) => ({
      product_id: productId,
      shopify_variant_gid: variant.id,
      sku: variant.sku ?? null,
      title: variant.title,
      price: Number(variant.price),
      currency: currencyCode,
      inventory_quantity: variant.inventoryQuantity ?? null,
      available_for_sale: variant.availableForSale ?? null,
      shopify_payload: variant,
    }));
    const variantResult = await supabase.from('product_variants').upsert(rows, {
      onConflict: 'shopify_variant_gid',
    }).select('id,shopify_variant_gid');
    throwDbError('product variant', variantResult.error);
    for (const row of variantResult.data ?? []) variantIds.set(row.shopify_variant_gid, row.id);
  }

  // Shopify media is mirrored as normalized image rows as well as in the product JSON payload.
  const imageRows = (product.media?.nodes ?? [])
    .filter((media) => media.mediaContentType === 'IMAGE' && Boolean(media.preview?.image?.url))
    .map((media, position) => ({
      product_id: productId,
      shopify_media_gid: media.id,
      image_url: media.preview!.image!.url,
      alt_text: media.preview!.image!.altText ?? product.title,
      position,
    }));
  if (imageRows.length) {
    const imageResult = await supabase.from('product_images').upsert(imageRows, {
      onConflict: 'shopify_media_gid',
    });
    throwDbError('product image', imageResult.error);
  }

  return productResult.data.shopify_payload ?? product;
}

/** Persist Shopify order headers and line items without assigning an unverified customer account. */
export async function syncShopifyOrderToSupabase(supabase: DbClient, order: ShopifyOrder) {
  const money = order.totalPriceSet?.shopMoney;
  const currency = money?.currencyCode ?? 'USD';
  const orderResult = await supabase.from('orders').upsert({
    shopify_order_gid: order.id,
    order_number: order.name,
    currency,
    subtotal: Number(order.subtotalPriceSet?.shopMoney?.amount ?? money?.amount ?? 0),
    discount_total: Number(order.totalDiscountsSet?.shopMoney?.amount ?? 0),
    shipping_total: Number(order.totalShippingPriceSet?.shopMoney?.amount ?? 0),
    tax_total: Number(order.totalTaxSet?.shopMoney?.amount ?? 0),
    total: Number(money?.amount ?? 0),
    payment_status: order.displayFinancialStatus ?? 'PENDING',
    fulfillment_status: order.displayFulfillmentStatus ?? 'UNFULFILLED',
    ...(order.customer?.id ? { shopify_customer_gid: order.customer.id } : {}),
    ...(order.customer?.defaultEmailAddress?.emailAddress ? { customer_email: order.customer.defaultEmailAddress.emailAddress } : {}),
    tracking_number: order.fulfillments?.flatMap((fulfillment) => fulfillment.trackingInfo ?? [])
      .map((tracking) => tracking.number).find(Boolean) ?? null,
    placed_at: order.createdAt,
    synced_at: new Date().toISOString(),
    shopify_payload: order,
  }, { onConflict: 'shopify_order_gid' }).select('id').single();
  throwDbError('order', orderResult.error);
  if (!orderResult.data) throw new Error('Supabase order sync returned no row.');

  const lineItems = order.lineItems?.nodes ?? [];
  if (lineItems.length) {
    const rows = lineItems.map((item) => {
      const unitPrice = Number(item.originalUnitPriceSet?.shopMoney?.amount ?? 0);
      return {
        order_id: orderResult.data.id,
        shopify_line_item_gid: item.id,
        shopify_product_gid: item.product?.id ?? null,
        shopify_variant_gid: item.variant?.id ?? null,
        product_title: item.title,
        sku: item.sku ?? null,
        quantity: item.quantity,
        unit_price: unitPrice,
        line_total: unitPrice * item.quantity,
        currency: item.originalUnitPriceSet?.shopMoney?.currencyCode ?? currency,
      };
    });
    const itemsResult = await supabase.from('order_items').upsert(rows, {
      onConflict: 'shopify_line_item_gid',
    });
    throwDbError('order line item', itemsResult.error);
  }

  const fulfillments = order.fulfillments ?? [];
  if (fulfillments.length) {
    const fulfillmentRows = fulfillments.map((fulfillment) => ({
      shopify_fulfillment_gid: fulfillment.id,
      order_id: orderResult.data.id,
      status: fulfillment.displayStatus ?? fulfillment.status ?? null,
      tracking_info: fulfillment.trackingInfo ?? [],
      line_items: fulfillment.fulfillmentLineItems?.nodes ?? [],
      delivered_at: fulfillment.deliveredAt ?? null,
      in_transit_at: fulfillment.inTransitAt ?? null,
      estimated_delivery_at: fulfillment.estimatedDeliveryAt ?? null,
      shopify_payload: fulfillment,
      shopify_created_at: fulfillment.createdAt ?? null,
      shopify_updated_at: fulfillment.updatedAt ?? null,
      synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }));
    const fulfillmentResult = await supabase.from('shopify_fulfillments').upsert(fulfillmentRows, {
      onConflict: 'shopify_fulfillment_gid',
    });
    throwDbError('fulfillment', fulfillmentResult.error);
  }
  return order;
}

/** Store Shopify customer data in a dedicated admin-only table, separate from customer login profiles. */
export async function syncShopifyCustomerToSupabase(supabase: DbClient, customer: ShopifyCustomer) {
  const result = await supabase.from('shopify_customers').upsert({
    shopify_customer_gid: customer.id,
    display_name: customer.displayName,
    first_name: customer.firstName ?? null,
    last_name: customer.lastName ?? null,
    email: customer.defaultEmailAddress?.emailAddress ?? null,
    phone: customer.defaultPhoneNumber?.phoneNumber ?? null,
    number_of_orders: customer.numberOfOrders ?? 0,
    amount_spent: Number(customer.amountSpent?.amount ?? 0),
    currency: customer.amountSpent?.currencyCode ?? null,
    customer_state: customer.state ?? null,
    shopify_created_at: customer.createdAt,
    shopify_updated_at: customer.updatedAt ?? null,
    synced_at: new Date().toISOString(),
    shopify_payload: customer,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'shopify_customer_gid' }).select('shopify_payload').single();
  throwDbError('customer', result.error);
  if (!result.data) throw new Error('Supabase customer sync returned no row.');
  return result.data.shopify_payload ?? customer;
}
