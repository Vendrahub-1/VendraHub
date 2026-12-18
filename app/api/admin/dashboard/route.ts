import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;
  const { supabase, user } = auth;

  const [
    products, variants, images, orders, orderCount, customers, shopifyCustomers,
    tickets, audit, suppliers,
  ] = await Promise.all([
    supabase.from('products').select('id', { count: 'exact', head: true }),
    supabase.from('product_variants').select('inventory_quantity,available_for_sale'),
    supabase.from('product_images').select('id', { count: 'exact', head: true }),
    supabase.from('orders').select('id,order_number,total,currency,payment_status,fulfillment_status,placed_at').order('placed_at', { ascending: false }).limit(8),
    supabase.from('orders').select('id', { count: 'exact', head: true }),
    supabase.from('customers').select('id', { count: 'exact', head: true }),
    supabase.from('shopify_customers').select('id', { count: 'exact', head: true }),
    supabase.from('support_tickets').select('id', { count: 'exact', head: true }),
    supabase.from('audit_events').select('id', { count: 'exact', head: true }),
    supabase.from('supplier_connections').select('supplier_code,connection_status,integration_method,last_checked_at').order('supplier_code'),
  ]);

  const errors = [products.error, variants.error, images.error, orders.error, orderCount.error, customers.error, shopifyCustomers.error, tickets.error, audit.error, suppliers.error].filter(Boolean);
  if (errors.length) {
    console.error('Admin Supabase overview query failed:', errors.map(error => error?.message));
    return NextResponse.json({ error: 'Could not load central records from Supabase.' }, { status: 500, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const variantRows = variants.data ?? [];
  const stockUnits = variantRows.reduce((sum, row) => sum + (Number.isFinite(row.inventory_quantity) ? Math.max(0, row.inventory_quantity ?? 0) : 0), 0);
  const lowStockVariantCount = variantRows.filter(row => row.inventory_quantity !== null && row.inventory_quantity <= 5).length;

  return NextResponse.json({
    source: 'supabase',
    ownerEmail: user.email,
    records: {
      products: products.count ?? 0,
      variants: variantRows.length,
      images: images.count ?? 0,
      orders: orders.data ?? [],
      orderCount: orderCount.count ?? 0,
      customerAccounts: customers.count ?? 0,
      shopifyCustomerMirrors: shopifyCustomers.count ?? 0,
      stockUnits,
      lowStockVariantCount,
    },
    supportTicketCount: tickets.count ?? 0,
    auditEventCount: audit.count ?? 0,
    suppliers: suppliers.data ?? [],
    operations: {
      productImportsEnabled: false,
      supplierPurchasesEnabled: false,
      liveInventoryChangesEnabled: false,
      paymentsEnabled: false,
      liveOrderProcessingEnabled: false,
      fulfilmentAutomationEnabled: false,
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
