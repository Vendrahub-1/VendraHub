import Link from 'next/link';
import type { Route } from 'next';
import AdminWorkspace from '@/components/admin/admin-workspace';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const quickActions = [
  { label: 'Products', detail: 'Manage catalogue and publication', href: '/admin/products' as Route },
  { label: 'Orders', detail: 'Review orders and fulfilment', href: '/admin/orders' as Route },
  { label: 'Inventory', detail: 'Review stock availability', href: '/admin/inventory' as Route },
  { label: 'Customer support', detail: 'Review and resolve tickets', href: '/admin/support' as Route },
  { label: 'Approvals', detail: 'Review high-risk action proposals', href: '/admin/approvals' as Route },
];

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="metric-card"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}

export default async function AdminPage() {
  const supabase = await createClient();
  const [
    productsResult, variantsResult, imagesResult, ordersResult, ordersCountResult,
    customersResult, shopifyCustomersResult, ticketsResult, auditResult, supplierResult,
  ] = await Promise.all([
    supabase.from('products').select('id', { count: 'exact', head: true }),
    supabase.from('product_variants').select('inventory_quantity,available_for_sale'),
    supabase.from('product_images').select('id', { count: 'exact', head: true }),
    supabase.from('orders').select('id,order_number,total,currency,payment_status,fulfillment_status,placed_at').order('placed_at', { ascending: false }).limit(6),
    supabase.from('orders').select('id', { count: 'exact', head: true }),
    supabase.from('customers').select('id', { count: 'exact', head: true }),
    supabase.from('shopify_customers').select('id', { count: 'exact', head: true }),
    supabase.from('support_tickets').select('id', { count: 'exact', head: true }),
    supabase.from('audit_events').select('id', { count: 'exact', head: true }),
    supabase.from('supplier_connections').select('supplier_code,connection_status', { count: 'exact' }).order('supplier_code'),
  ]);

  const results = [productsResult, variantsResult, imagesResult, ordersResult, ordersCountResult, customersResult, shopifyCustomersResult, ticketsResult, auditResult, supplierResult];
  const hasError = results.some(result => result.error);
  const variants = variantsResult.data ?? [];
  const stockUnits = variants.reduce((sum, row) => sum + (Number.isFinite(row.inventory_quantity) ? Math.max(0, row.inventory_quantity ?? 0) : 0), 0);
  const lowStock = variants.filter(row => row.inventory_quantity !== null && row.inventory_quantity <= 5).length;
  const value = (result: { count?: number | null; error: unknown }, fallback = 'Unavailable') => result.error ? fallback : String(result.count ?? 0);
  const productCount = value(productsResult);
  const imageCount = value(imagesResult);
  const orderCount = value(ordersCountResult);
  const customerCount = value(customersResult);
  const shopifyCustomerCount = value(shopifyCustomersResult);
  const ticketCount = value(ticketsResult);
  const auditCount = value(auditResult);
  const supplierCount = value(supplierResult);
  const orderRows = ordersResult.data ?? [];

  return (
    <AdminWorkspace active="overview" title="Store control center">
      <section className="admin-welcome">
        <div>
          <p className="admin-kicker">MORE CHOICE. BETTER LIVING.</p>
          <h1>Store overview</h1>
          <p>Central catalogue, inventory, orders and customer records are read from Supabase. Shopify is connected as the commerce integration.</p>
        </div>
        <span className="preview-chip">SUPABASE CENTRAL RECORDS</span>
      </section>

      <section className="admin-note" aria-label="Operational safety notice">
        <strong>Live operations are paused</strong>
        <p>Payments, checkout, supplier purchasing, live inventory changes and fulfilment automation remain disabled until each integration is verified and separately approved.</p>
      </section>

      <section className="admin-quick-actions" aria-label="Quick management links">
        {quickActions.map((action, index) => (
          <Link key={action.href} href={action.href}>
            <span>{String(index + 1).padStart(2, '0')}</span><strong>{action.label}</strong><small>{action.detail}</small><b aria-hidden="true">↗</b>
          </Link>
        ))}
      </section>

      <section aria-labelledby="admin-overview-metrics">
        <div className="section-heading">
          <p className="admin-kicker">SUPABASE DATABASE</p>
          <h2 id="admin-overview-metrics">Central records</h2>
          <p>{hasError ? 'Some database queries failed; unavailable values are shown rather than guessed.' : 'Live counts queried directly from the authenticated Supabase session. No Shopify API request is used to render this overview.'}</p>
        </div>
        <div className="admin-metrics">
          <MetricCard label="Products" value={productCount} detail="Catalogue records in Supabase" />
          <MetricCard label="Variants" value={variantsResult.error ? 'Unavailable' : String(variants.length)} detail="Product variants stored centrally" />
          <MetricCard label="Product images" value={imageCount} detail="Image records stored centrally" />
          <MetricCard label="Orders" value={orderCount} detail="Order records mirrored into Supabase" />
          <MetricCard label="Customer accounts" value={customerCount} detail={shopifyCustomerCount === 'Unavailable' ? 'Shopify customer mirror unavailable' : `${shopifyCustomerCount} Shopify customer mirrors`} />
          <MetricCard label="Inventory units" value={variantsResult.error ? 'Unavailable' : stockUnits.toLocaleString('en-US')} detail={variantsResult.error ? 'Inventory query failed' : `${lowStock} variants at or below 5 units`} />
          <MetricCard label="Support tickets" value={ticketCount} detail="Tickets recorded in Supabase" />
          <MetricCard label="Audit events" value={auditCount} detail="Privileged activity records" />
          <MetricCard label="Supplier records" value={supplierCount} detail="Connection records, not proof of a live supplier connection" />
        </div>
      </section>

      <div className="overview-grid">
        <section className="admin-card" aria-labelledby="business-activity-title">
          <div className="card-heading"><div><h3 id="business-activity-title">Recent orders</h3><p>Latest records held in Supabase</p></div><Link href="/admin/orders">View orders ↗</Link></div>
          {ordersResult.error ? <p className="admin-empty">Orders could not be read from Supabase.</p> : orderRows.length === 0 ? <div className="admin-empty"><strong>No order records in Supabase yet</strong><p>The order mirror is currently empty. Orders will appear here after the Shopify-to-Supabase order sync runs.</p></div> : (
            <div className="supplier-links">{orderRows.map(order => <div key={order.id}><strong>{order.order_number || 'Order'}</strong><span>{order.currency} {Number(order.total ?? 0).toFixed(2)}</span><small>{order.payment_status || 'Payment status unavailable'} · {order.fulfillment_status || 'Fulfilment status unavailable'}</small></div>)}</div>
          )}
        </section>

        <section className="admin-card" aria-labelledby="launch-readiness-title">
          <div className="card-heading"><div><h3 id="launch-readiness-title">Platform readiness</h3><p>Current operational checkpoints</p></div></div>
          <ul className="readiness-list">
            <li><span>Owner authentication</span><b className="state state-warning">Protected</b></li>
            <li><span>Authenticator MFA</span><b className="state state-warning">Required</b></li>
            <li><span>Central records</span><b className={hasError ? 'state state-warning' : 'state'}>{hasError ? 'Partial read' : 'Supabase connected'}</b></li>
            <li><span>Shopify data sync</span><b className="state">Separate sync process</b></li>
            <li><span>Payments and automation</span><b className="state state-paused">Paused</b></li>
          </ul>
          <Link className="admin-products-secondary" href="/admin/settings">Review settings and health</Link>
        </section>
      </div>

      <section className="admin-card" aria-labelledby="admin-next-steps-title">
        <div className="card-heading"><div><h3 id="admin-next-steps-title">Admin workspace shortcuts</h3><p>Go directly to the tools available in this build.</p></div></div>
        <div className="supplier-links">
          <Link href="/admin/customers">Customers</Link><Link href="/admin/suppliers">Suppliers</Link><Link href="/admin/assistant">AI assistant</Link><Link href="/admin/staff">Staff and access</Link><Link href="/admin/notifications">Notifications</Link><Link href="/admin/reports">Reports</Link><Link href="/admin/settings">Settings</Link>
        </div>
      </section>

      <footer className="admin-footer"><span>VendraHub · Admin workspace</span><span>Protected owner access · Supabase central records</span></footer>
    </AdminWorkspace>
  );
}
