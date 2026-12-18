import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';

export const dynamic = 'force-dynamic';

type ShopIdentity = { shop: { name: string; myshopifyDomain: string; currencyCode: string } };
type ScopeData = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };

export async function GET() {
 const auth = await requireAdminOwner();
 if ('response' in auth) return auth.response;
 try {
  const [shopData, scopeData, products, variants, customers, orders, fulfillments] = await Promise.all([
   shopifyAdminGraphql<ShopIdentity>('query VendraHubShopConnection { shop { name myshopifyDomain currencyCode } }'),
   shopifyAdminGraphql<ScopeData>('query VendraHubConnectionScopes { currentAppInstallation { accessScopes { handle } } }'),
   auth.supabase.from('products').select('*', { count: 'exact', head: true }),
   auth.supabase.from('product_variants').select('*', { count: 'exact', head: true }),
   auth.supabase.from('shopify_customers').select('*', { count: 'exact', head: true }),
   auth.supabase.from('orders').select('*', { count: 'exact', head: true }),
   auth.supabase.from('shopify_fulfillments').select('*', { count: 'exact', head: true }),
  ]);
  const granted = new Set(scopeData.currentAppInstallation.accessScopes.map(scope => scope.handle));
  const counts = {
   products: products.count ?? 0,
   variants: variants.count ?? 0,
   customers: customers.count ?? 0,
   orders: orders.count ?? 0,
   fulfillments: fulfillments.count ?? 0,
  };
  const databaseErrors = [products, variants, customers, orders, fulfillments].filter(item => item.error);
  return NextResponse.json({
   connected: true,
   gateway: 'supabase-edge-function',
   storeName: shopData.shop.name,
   storeDomain: shopData.shop.myshopifyDomain,
   currencyCode: shopData.shop.currencyCode,
   apiVersion: '2026-10',
   scopes: {
    productsRead: granted.has('read_products') || granted.has('write_products'),
    productsWrite: granted.has('write_products'),
    inventoryRead: granted.has('read_inventory') || granted.has('write_inventory'),
    inventoryWrite: granted.has('write_inventory'),
    ordersRead: granted.has('read_orders') || granted.has('write_orders'),
    ordersWrite: granted.has('write_orders'),
    customersRead: granted.has('read_customers') || granted.has('write_customers'),
    customersWrite: granted.has('write_customers'),
    fulfillmentsRead: granted.has('read_fulfillments') || granted.has('write_fulfillments'),
    fulfillmentsWrite: granted.has('write_fulfillments'),
   },
   supabase: { connected: databaseErrors.length === 0, counts, errors: databaseErrors.map(item => item.error?.message).filter(Boolean) },
   message: databaseErrors.length ? 'Shopify authenticated; one or more Supabase record counts could not be read.' : 'Shopify authentication through Supabase succeeded and Supabase record counts are available.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
 } catch (error) {
  console.error('Supabase Shopify Admin connection check failed:', error instanceof Error ? error.message : String(error));
  return NextResponse.json({
   connected: false,
   gateway: 'supabase-edge-function',
   error: error instanceof Error ? error.message : 'Shopify Admin API connection failed through Supabase.',
  }, { status: 502, headers: { 'Cache-Control': 'private, no-store' } });
 }
}
