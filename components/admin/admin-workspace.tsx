import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import SignOutButton from '@/components/sign-out-button';
import AdminPwaControls from '@/components/admin/admin-pwa-controls';

const primarySections = [
  { id: 'overview', label: 'Dashboard', href: '/admin' },
  { id: 'orders', label: 'Orders', href: '/admin/orders' },
  { id: 'products', label: 'Products', href: '/admin/products' },
];

const secondarySections = [
  { id: 'inventory', label: 'Inventory', href: '/admin/inventory' },
  { id: 'customers', label: 'Customers', href: '/admin/customers' },
  { id: 'suppliers', label: 'Suppliers', href: '/admin/suppliers' },
  { id: 'support', label: 'Customer Support', href: '/admin/support' },
  { id: 'finance', label: 'Sales & Finance', href: '/admin/finance' },
  { id: 'reports', label: 'Reports & Analytics', href: '/admin/reports' },
  { id: 'staff', label: 'Staff & Access', href: '/admin/staff' },
  { id: 'notifications', label: 'Notifications', href: '/admin/notifications' },
  { id: 'assistant', label: 'AI Assistant', href: '/admin/assistant' },
  { id: 'settings', label: 'Settings & Health', href: '/admin/settings' },
];

function NavigationLinks({ items, active }: { items: typeof primarySections; active: string }) {
  return (
    <>
      {items.map((item, index) => (
        <Link key={item.id} href={item.href as Route} className={active === item.id ? 'active' : ''} aria-current={active === item.id ? 'page' : undefined}>
          <span className="nav-dot">{String(index + 1).padStart(2, '0')}</span>{item.label}
        </Link>
      ))}
    </>
  );
}

export default function AdminWorkspace({ active, title, children }: { active: string; title: string; children: React.ReactNode }) {
  const isDashboard = active === 'overview';

  return (
    <main className={isDashboard ? 'admin-layout admin-layout-dashboard' : 'admin-layout admin-layout-standalone'}>
      {isDashboard && (
        <aside className="admin-sidebar">
          <Link href="/admin" className="admin-brand">
            <Image src="/vendrahub-icon.svg" alt="VendraHub" width={44} height={44} priority className="admin-brand-icon" />
            <span><strong>VendraHub</strong><small>ADMIN CONSOLE</small></span>
          </Link>
          <div className="sidebar-label">PRIMARY SCREENS</div>
          <nav aria-label="Primary admin navigation" className="admin-nav">
            <NavigationLinks items={primarySections} active={active} />
          </nav>
          <div className="sidebar-label sidebar-secondary-label">SECONDARY SCREENS</div>
          <nav aria-label="Secondary admin navigation" className="admin-nav admin-secondary-nav">
            <NavigationLinks items={secondarySections} active={active} />
          </nav>
          <div className="sidebar-bottom"><span className="status-dot" /> Protected owner session <small>Authenticator verification required</small></div>
        </aside>
      )}
      <div className="admin-main">
        <header className="admin-topbar">
          <div><span className="topbar-overline">VENDRAHUB / ADMIN</span><strong>{title}</strong></div>
          <div className="topbar-actions">
            {isDashboard && (
              <>
                <Link className="admin-notification-entry" href="/admin/notifications" aria-label="Open notifications">
                  <span aria-hidden="true">🔔</span><span>Notifications</span>
                </Link>
                <Link className="admin-ai-entry" href="/admin/assistant">✦ AI Assistant</Link>
              </>
            )}
            <AdminPwaControls />
            {isDashboard && <span className="preview-chip">OWNER WORKSPACE</span>}
            <SignOutButton />
            <a href="https://admin.shopify.com/store/vendrahub-store" target="_blank" rel="noreferrer">Shopify Admin ↗</a>
          </div>
        </header>
        <div className="admin-content">{children}</div>
      </div>
    </main>
  );
}
