import { NextRequest, NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import {
  syncShopifyCustomerToSupabase,
  syncShopifyOrderToSupabase,
  syncShopifyProductToSupabase,
} from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

type Product = {
  id: string; title: string; handle: string; descriptionHtml: string; vendor: string; productType: string;
  status: string; tags: string[]; updatedAt?: string;
  media: { nodes: Array<{ id: string; mediaContentType: string; status: string; preview: { image: { url: string; altText: string | null } | null } | null }> };
  variants: { nodes: Array<{ id: string; title: string; price: string; sku: string | null; inventoryQuantity: number | null; availableForSale: boolean; selectedOptions: Array<{ name: string; value: string }> }> };
};
type ProductPage = { shop: { currencyCode: string }; products: { nodes: Product[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

type Order = Parameters<typeof syncShopifyOrderToSupabase>[1];
type OrderPage = { orders: { nodes: Order[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
type Customer = Parameters<typeof syncShopifyCustomerToSupabase>[1];
type CustomerPage = { customers: { nodes: Customer[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

const PRODUCT_QUERY = `
 query VendraHubProductSync($after: String) {
  shop { currencyCode }
  products(first: 50, after: $after, sortKey: ID) {
   nodes {
    id title handle descriptionHtml vendor productType status tags updatedAt
    media(first: 100) { nodes { id mediaContentType status preview { image { url altText } } } }
    variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } } }
   }
   pageInfo { hasNextPage endCursor }
  }
 }`;

const ORDER_QUERY = `
 query VendraHubOrderSync($after: String) {
  orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true, query: "status:any") {
   nodes {
    id name createdAt displayFinancialStatus displayFulfillmentStatus
    totalPriceSet { shopMoney { amount currencyCode } }
    subtotalPriceSet { shopMoney { amount currencyCode } }
    totalDiscountsSet { shopMoney { amount currencyCode } }
    totalShippingPriceSet { shopMoney { amount currencyCode } }
    totalTaxSet { shopMoney { amount currencyCode } }
    customer { id displayName defaultEmailAddress { emailAddress } }
    lineItems(first: 100) {
     nodes { id title quantity sku product { id } variant { id } originalUnitPriceSet { shopMoney { amount currencyCode } } }
    }
    fulfillments {
     id status displayStatus createdAt updatedAt deliveredAt inTransitAt estimatedDeliveryAt
     trackingInfo { company number url }
     fulfillmentLineItems(first: 100) { nodes { id quantity lineItem { id } } }
    }
   }
   pageInfo { hasNextPage endCursor }
  }
 }`;

const CUSTOMER_QUERY = `
 query VendraHubCustomerSync($after: String) {
  customers(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) {
   nodes {
    id displayName firstName lastName
    defaultEmailAddress { emailAddress }
    defaultPhoneNumber { phoneNumber }
    numberOfOrders amountSpent { amount currencyCode }
    createdAt updatedAt state
   }
   pageInfo { hasNextPage endCursor }
  }
 }`;

type ResourceResult = { synced: number; hasNextPage: boolean; nextCursor: string | null; error?: string };

async function syncProducts(maxPages: number, initialCursor: string | null): Promise<ResourceResult & { variants: number; images: number; currencyCode: string }> {
 let cursor = initialCursor, synced = 0, variants = 0, images = 0, hasNextPage = true, currencyCode = 'USD';
 for (let page = 0; page < maxPages && hasNextPage; page++) {
  const result = await shopifyAdminGraphql<ProductPage>(PRODUCT_QUERY, { after: cursor });
  currencyCode = result.shop.currencyCode;
  for (const product of result.products.nodes) {
   await syncShopifyProductToSupabase((await requireAdminOwner()).supabase, product, currencyCode);
   synced++; variants += product.variants.nodes.length;
   images += product.media.nodes.filter(media => media.mediaContentType === 'IMAGE' && Boolean(media.preview?.image?.url)).length;
  }
  hasNextPage = result.products.pageInfo.hasNextPage;
  cursor = result.products.pageInfo.endCursor;
  if (!result.products.nodes.length) break;
 }
 return { synced, variants, images, currencyCode, hasNextPage, nextCursor: hasNextPage ? cursor : null };
}

export async function POST(request: NextRequest) {
 const auth = await requireAdminOwner();
 if ('response' in auth) return auth.response;
 const params = request.nextUrl.searchParams;
 const resource = params.get('resource') ?? 'all';
 if (!['all','products','orders','customers'].includes(resource)) return json({ error: 'Resource must be all, products, orders or customers.' }, 400);
 const pagesRaw = Number(params.get('pages') ?? 5);
 const maxPages = Number.isFinite(pagesRaw) ? Math.min(5, Math.max(1, Math.floor(pagesRaw))) : 5;
 const results: Record<string, ResourceResult & Record<string, unknown>> = {};
 const cursors = {
  products: params.get('productAfter') ?? params.get('after'),
  orders: params.get('orderAfter'),
  customers: params.get('customerAfter'),
 };

 if (resource === 'all' || resource === 'products') {
  try {
   let cursor = cursors.products, synced = 0, variants = 0, images = 0, hasNextPage = true, currencyCode = 'USD';
   for (let page = 0; page < maxPages && hasNextPage; page++) {
    const result = await shopifyAdminGraphql<ProductPage>(PRODUCT_QUERY, { after: cursor });
    currencyCode = result.shop.currencyCode;
    for (const product of result.products.nodes) {
     await syncShopifyProductToSupabase(auth.supabase, product, currencyCode);
     synced++; variants += product.variants.nodes.length;
     images += product.media.nodes.filter(media => media.mediaContentType === 'IMAGE' && Boolean(media.preview?.image?.url)).length;
    }
    hasNextPage = result.products.pageInfo.hasNextPage; cursor = result.products.pageInfo.endCursor;
    if (!result.products.nodes.length) break;
   }
   results.products = { synced, variants, images, currencyCode, hasNextPage, nextCursor: hasNextPage ? cursor : null };
  } catch (error) {
   results.products = { synced: 0, hasNextPage: true, nextCursor: cursors.products, error: error instanceof Error ? error.message : 'Product sync failed.' };
  }
 }

 if (resource === 'all' || resource === 'orders') {
  try {
   let cursor = cursors.orders, synced = 0, hasNextPage = true;
   for (let page = 0; page < maxPages && hasNextPage; page++) {
    const result = await shopifyAdminGraphql<OrderPage>(ORDER_QUERY, { after: cursor });
    for (const order of result.orders.nodes) {
     await syncShopifyOrderToSupabase(auth.supabase, order);
     synced++;
    }
    hasNextPage = result.orders.pageInfo.hasNextPage; cursor = result.orders.pageInfo.endCursor;
    if (!result.orders.nodes.length) break;
   }
   results.orders = { synced, hasNextPage, nextCursor: hasNextPage ? cursor : null };
  } catch (error) {
   results.orders = { synced: 0, hasNextPage: true, nextCursor: cursors.orders, error: error instanceof Error ? error.message : 'Order sync failed.' };
  }
 }

 if (resource === 'all' || resource === 'customers') {
  try {
   let cursor = cursors.customers, synced = 0, hasNextPage = true;
   for (let page = 0; page < maxPages && hasNextPage; page++) {
    const result = await shopifyAdminGraphql<CustomerPage>(CUSTOMER_QUERY, { after: cursor });
    for (const customer of result.customers.nodes) {
     await syncShopifyCustomerToSupabase(auth.supabase, customer);
     synced++;
    }
    hasNextPage = result.customers.pageInfo.hasNextPage; cursor = result.customers.pageInfo.endCursor;
    if (!result.customers.nodes.length) break;
   }
   results.customers = { synced, hasNextPage, nextCursor: hasNextPage ? cursor : null };
  } catch (error) {
   results.customers = { synced: 0, hasNextPage: true, nextCursor: cursors.customers, error: error instanceof Error ? error.message : 'Customer sync failed.' };
  }
 }

 const failed = Object.values(results).some(item => Boolean(item.error));
 await auth.supabase.from('audit_events').insert({
  actor_id: auth.user.id, action: 'shopify.reconciliation.sync', resource_type: 'shopify_sync',
  outcome: failed ? 'failure' : 'success', details: { resource, pages: maxPages, results },
 });
 return json({
  success: !failed,
  source: 'shopify_via_supabase_edge_function',
  destination: 'supabase',
  resources: results,
  message: failed ? 'Some Shopify records could not be synchronised. Review the per-resource errors and retry using the returned cursors.' : 'The requested Shopify records were synchronised into Supabase.',
 }, failed ? 207 : 200);
}
