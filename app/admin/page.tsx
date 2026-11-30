import Link from 'next/link';
import type { Route } from 'next';
import AdminWorkspace from '@/components/admin/admin-workspace';
import { createClient } from '@/lib/supabase/server';

const quickActions = [
  { label: 'Products', detail: 'Manage catalogue and publication', href: '/admin/products' as Route },
  { label: 'Orders', detail: 'Review orders and fulfilment', href: '/admin/orders' as Route },
  { label: 'Inventory', detail: 'Review stock availability', href: '/admin/inventory' as Route },
  { label: 'Customer support', detail: 'Review and resolve tickets', href: '/admin/support' as Route },
  { label: 'Approvals', detail: 'Review high-risk action proposals', href: '/admin/approvals' as Route },
];

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

export default async function AdminPage() {
  const supabase = await createClient();
  const [ticketsResult, auditResult, supplierResult] = await Promise.all([
    supabase.from('support_tickets').select('id', { count: 'exact', head: true }),
    supabase.from('audit_events').select('id', { count: 'exact', head: true }),
    supabase.from('supplier_connections').select('supplier_code', { count: 'exact', head: true }),
  ]);

  const ticketCount = ticketsResult.error ? 'Unavailable' : String(ticketsResult.count ?? 0);
  const auditCount = auditResult.error ? 'Unavailable' : String(auditResult.count ?? 0);
  const supplierCount = supplierResult.error ? 'Unavailable' : String(supplierResult.count ?? 0);

  return (
    <AdminWorkspace active="overview" title="Store control center">
      <section className="admin-welcome">
        <div>
          <p className="admin-kicker">MORE CHOICE. BETTER LIVING.</p>
          <h1>Store overview</h1>
          <p>Monitor VendraHub operations, review connected data and manage your store from one protected workspace.</p>
        </div>
        <span className="preview-chip">OWNER WORKSPACE</span>
      </section>

      <section className="admin-note" aria-label="Operational safety notice">
        <strong>Live operations are paused</strong>
        <p>Payments, checkout, supplier purchasing, product imports, live inventory changes and fulfilment automation remain disabled until each integration is verified and separately approved.</p>
      </section>

      <section className="admin-quick-actions" aria-label="Quick management links">
        {quickActions.map((action, index) => (
          <Link key={action.href} href={action.href}>
            <span>{String(index + 1).padStart(2, '0')}</span>
            <strong>{action.label}</strong>
            <small>{action.detail}</small>
            <b aria-hidden="true">↗</b>
          </Link>
        ))}
      </section>

      <section aria-labelledby="admin-overview-metrics">
        <div className="section-heading">
          <p className="admin-kicker">CURRENT WORKSPACE</p>
          <h2 id="admin-overview-metrics">Operational snapshot</h2>
          <p>Counts are read from the connected Supabase session. Unavailable means the query could not be verified.</p>
        </div>
        <div className="admin-metrics">
          <MetricCard label="Support tickets" value={ticketCount} detail="Tickets recorded in Supabase" />
          <MetricCard label="Audit events" value={auditCount} detail="Privileged activity records" />
          <MetricCard label="Supplier records" value={supplierCount} detail="Connection records, not proof of a live supplier connection" />
          <MetricCard label="Live operations" value="Paused" detail="Payments and automation remain disabled" />
        </div>
      </section>

      <div className="overview-grid">
        <section className="admin-card" aria-labelledby="business-activity-title">
          <div className="card-heading">
            <div>
              <h3 id="business-activity-title">Business activity</h3>
              <p>Verified sales and order analytics</p>
            </div>
            <span className="muted-tag">NOT CONNECTED</span>
          </div>
          <div className="admin-empty">
            <span className="empty-mark" aria-hidden="true">—</span>
            <strong>No verified analytics yet</strong>
            <p>Sales charts and revenue totals will appear when the reporting source is connected and reconciled. No sample figures are shown here.</p>
            <Link className="admin-products-secondary" href="/admin/reports">Open reports</Link>
          </div>
        </section>

        <section className="admin-card" aria-labelledby="launch-readiness-title">
          <div className="card-heading">
            <div>
              <h3 id="launch-readiness-title">Platform readiness</h3>
              <p>Current operational checkpoints</p>
            </div>
          </div>
          <ul className="readiness-list">
            <li><span>Owner authentication</span><b className="state state-warning">Protected</b></li>
            <li><span>Authenticator MFA</span><b className="state state-warning">Required</b></li>
            <li><span>Shopify data access</span><b className="state">Verify per feature</b></li>
            <li><span>Supplier connections</span><b className="state">Not verified</b></li>
            <li><span>Payments and automation</span><b className="state state-paused">Paused</b></li>
          </ul>
          <Link className="admin-products-secondary" href="/admin/settings">Review settings and health</Link>
        </section>
      </div>

      <section className="admin-card" aria-labelledby="admin-next-steps-title">
        <div className="card-heading">
          <div>
            <h3 id="admin-next-steps-title">Admin workspace shortcuts</h3>
            <p>Go directly to the tools available in this build.</p>
          </div>
        </div>
        <div className="supplier-links">
          <Link href="/admin/customers">Customers</Link>
          <Link href="/admin/suppliers">Suppliers</Link>
          <Link href="/admin/assistant">AI assistant</Link>
          <Link href="/admin/staff">Staff and access</Link>
          <Link href="/admin/notifications">Notifications</Link>
          <Link href="/admin/reports">Reports</Link>
          <Link href="/admin/settings">Settings</Link>
        </div>
      </section>

      <footer className="admin-footer">
        <span>VendraHub · Admin workspace</span>
        <span>Protected owner access · Black, white and gold</span>
      </footer>
    </AdminWorkspace>
  );
}
