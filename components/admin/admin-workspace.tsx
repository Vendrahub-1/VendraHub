'use client';
import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { useEffect, useState } from 'react';
import SignOutButton from '@/components/sign-out-button';
import AdminPwaControls from '@/components/admin/admin-pwa-controls';
import AiOperationsAssistant from '@/components/admin/ai-operations-assistant';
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
  { id: 'approvals', label: 'Approvals', href: '/admin/approvals' },
  { id: 'notifications', label: 'Notifications', href: '/admin/notifications' },
  { id: 'assistant', label: 'AI Assistant', href: '/admin/assistant' },
  { id: 'settings', label: 'Settings & Health', href: '/admin/settings' },
];
function NavigationLinks({ items, active, onNavigate }: { items: typeof primarySections; active: string; onNavigate: () => void }) {
  return <>{items.map((item, index) => <Link key={item.id} href={item.href as Route} onClick={onNavigate} className={active === item.id ? 'active' : ''} aria-current={active === item.id ? 'page' : undefined}><span className="nav-dot">{String(index + 1).padStart(2, '0')}</span>{item.label}</Link>)}</>;
}
export default function AdminWorkspace({ active, title, children, supportOnly = false }: { active: string; title: string; children: React.ReactNode; supportOnly?: boolean }) {
  const isDashboard = active === 'overview';
  const [menuOpen, setMenuOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen && !aiOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenuOpen(false); setAiOpen(false); } };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, aiOpen]);
  useEffect(() => {
    document.body.style.overflow = menuOpen || aiOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [menuOpen, aiOpen]);
  return <main className="admin-layout admin-layout-standalone">
    {menuOpen && <button className="admin-drawer-backdrop" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />}
    <aside id="admin-navigation-drawer" className={'admin-sidebar admin-sidebar-drawer' + (menuOpen ? ' is-open' : '')} aria-label="Admin sidebar" aria-hidden={!menuOpen}>
      <Link href="/admin" className="admin-brand" onClick={() => setMenuOpen(false)}><Image src="/vendrahub-icon.svg" alt="VendraHub" width={44} height={44} priority className="admin-brand-icon" /><span><strong>VendraHub</strong><small>ADMIN CONSOLE</small></span></Link>
      <button type="button" className="admin-drawer-close" onClick={() => setMenuOpen(false)} aria-label="Close sidebar">×</button>
      <div className="sidebar-label sidebar-secondary-label">{supportOnly ? 'SUPPORT WORKSPACE' : 'MORE WORKSPACES'}</div><nav aria-label="Secondary admin navigation" className="admin-nav admin-secondary-nav"><NavigationLinks items={supportOnly ? secondarySections.filter(item => item.id === 'support') : secondarySections} active={active} onNavigate={() => setMenuOpen(false)} /></nav>
      <div className="sidebar-bottom"><span className="status-dot" /> {supportOnly ? 'Protected support session' : 'Protected owner session'} <small>Authenticator verification required</small></div>
    </aside>
    {aiOpen && <><button className="admin-drawer-backdrop admin-ai-backdrop" aria-label="Close AI Assistant" onClick={() => setAiOpen(false)} /><aside className="admin-ai-drawer" role="dialog" aria-modal="true" aria-label="VendraHub AI Assistant"><div className="admin-ai-drawer-header"><div><span className="topbar-overline">VENDRAHUB INTELLIGENCE</span><strong>AI Assistant</strong></div><button type="button" onClick={() => setAiOpen(false)} aria-label="Close AI Assistant">×</button></div><div className="admin-ai-drawer-content"><AiOperationsAssistant /></div></aside></>}
    <div className="admin-main"><header className="admin-topbar">
      <div className="admin-topbar-title"><button type="button" className="admin-menu-trigger" onClick={() => { setAiOpen(false); setMenuOpen(true); }} aria-expanded={menuOpen} aria-controls="admin-navigation-drawer" aria-label="Open sidebar menu"><span aria-hidden="true">☰</span><span>Menu</span></button><div><span className="topbar-overline">VENDRAHUB / ADMIN</span><strong>{title}</strong></div></div>
      <div className="topbar-actions">{!supportOnly && isDashboard && <><Link className="admin-notification-entry" href="/admin/notifications" aria-label="Open notifications"><span aria-hidden="true">🔔</span><span>Notifications</span></Link><button type="button" className="admin-ai-entry" onClick={() => { setMenuOpen(false); setAiOpen(true); }} aria-expanded={aiOpen}>✦ AI Assistant</button></>}{!supportOnly && <AdminPwaControls />}{!supportOnly && isDashboard && <span className="preview-chip">OWNER WORKSPACE</span>}<SignOutButton />{!supportOnly && <a href="https://admin.shopify.com/store/vendrahub-jwhcmopf" target="_blank" rel="noreferrer">Shopify Admin ↗</a>}</div>
    </header><div className="admin-content">{children}</div></div>
    {!supportOnly && <nav className="admin-bottom-nav" aria-label="Main admin navigation">
      {primarySections.map((item) => <Link key={item.id} href={item.href as Route} className={active === item.id ? "active" : ""} aria-current={active === item.id ? "page" : undefined}><span className="admin-bottom-nav-icon" aria-hidden="true">{item.id === "overview" ? "⌂" : item.id === "orders" ? "▤" : "◇"}</span><span>{item.label}</span></Link>)}
    </nav>}
  </main>;
}