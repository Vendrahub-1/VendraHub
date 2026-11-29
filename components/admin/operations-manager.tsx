'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type Section = 'orders' | 'customers' | 'inventory' | 'support';
type Row = Record<string, unknown>;
type Column = { key: string; label: string };

const config: Record<Section, {
  title: string;
  description: string;
  endpoint: string;
  key: string;
  columns: Column[];
}> = {
  orders: {
    title: 'Orders',
    description: 'Recent Shopify orders, payment state and fulfilment progress.',
    endpoint: '/api/admin/orders',
    key: 'orders',
    columns: [
      { key: 'name', label: 'Order' },
      { key: 'createdAt', label: 'Placed' },
      { key: 'customerName', label: 'Customer' },
      { key: 'total', label: 'Total' },
      { key: 'displayFinancialStatus', label: 'Payment' },
      { key: 'displayFulfillmentStatus', label: 'Fulfilment' },
    ],
  },
  customers: {
    title: 'Customers',
    description: 'Shopify customer directory and purchase summary.',
    endpoint: '/api/admin/customers',
    key: 'customers',
    columns: [
      { key: 'displayName', label: 'Customer' },
      { key: 'email', label: 'Email' },
      { key: 'phone', label: 'Phone' },
      { key: 'numberOfOrders', label: 'Orders' },
      { key: 'spent', label: 'Lifetime spend' },
      { key: 'createdAt', label: 'Joined' },
    ],
  },
  inventory: {
    title: 'Inventory',
    description: 'Review Shopify variant availability and stock tracking. Stock adjustments remain approval-gated.',
    endpoint: '/api/admin/inventory',
    key: 'items',
    columns: [
      { key: 'productTitle', label: 'Product' },
      { key: 'variantTitle', label: 'Variant' },
      { key: 'sku', label: 'SKU' },
      { key: 'available', label: 'Available' },
      { key: 'tracked', label: 'Tracking' },
    ],
  },
  support: {
    title: 'Customer Support',
    description: 'Review customer issues and update support ticket status.',
    endpoint: '/api/admin/support',
    key: 'tickets',
    columns: [
      { key: 'subject', label: 'Subject' },
      { key: 'message', label: 'Customer message' },
      { key: 'user_id', label: 'Customer ID' },
      { key: 'status', label: 'Status' },
      { key: 'created_at', label: 'Received' },
    ],
  },
};

const supportStatuses = ['open', 'in_progress', 'waiting_on_customer', 'resolved', 'closed'];
const inventoryFilters = ['all', 'in_stock', 'out_of_stock', 'not_tracked'] as const;

function value(row: Row, key: string) {
  const item = row[key];
  if (item === null || item === undefined || item === '') return '—';
  if (typeof item === 'object') return JSON.stringify(item);
  return String(item);
}

function statusLabel(status: string) {
  return status.replaceAll('_', ' ').replace(/\b\w/g, character => character.toUpperCase());
}

function inventoryState(row: Row) {
  if (row.tracked !== true) return { label: 'Not tracked', className: 'state' };
  if (row.available === null || row.available === undefined || row.available === '') return { label: 'Unknown', className: 'state' };
  const quantity = Number(row.available);
  if (!Number.isFinite(quantity)) return { label: 'Unknown', className: 'state' };
  if (quantity <= 0) return { label: 'Out of stock', className: 'state state-paused' };
  return { label: 'In stock', className: 'state' };
}

function formatDate(input: unknown) {
  if (typeof input !== 'string' || !input) return '—';
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? input : date.toLocaleString();
}

export default function OperationsManager({ section }: { section: Section }) {
  const cfg = config[section];
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [inventoryFilter, setInventoryFilter] = useState<(typeof inventoryFilters)[number]>('all');
  const [supportFilter, setSupportFilter] = useState('all');
  const [selectedTicketId, setSelectedTicketId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(cfg.endpoint, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load records.');

      let items = (data[cfg.key] ?? []) as Row[];
      if (section === 'orders') {
        items = items.map(item => ({
          ...item,
          customerName: (item.customer as { displayName?: string } | null)?.displayName ?? '—',
          total:
            (item.totalPriceSet as { shopMoney?: { amount?: string; currencyCode?: string } })?.shopMoney?.amount +
            ' ' +
            ((item.totalPriceSet as { shopMoney?: { currencyCode?: string } })?.shopMoney?.currencyCode ?? ''),
        }));
      }
      if (section === 'customers') {
        items = items.map(item => ({
          ...item,
          spent:
            (item.amountSpent as { amount?: string; currencyCode?: string })?.amount +
            ' ' +
            ((item.amountSpent as { currencyCode?: string })?.currencyCode ?? ''),
        }));
      }

      setRows(items);
      if (section === 'support') {
        setSelectedTicketId(current =>
          items.some(item => String(item.id) === current)
            ? current
            : String(items[0]?.id ?? ''),
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load records.');
    } finally {
      setLoading(false);
    }
  }, [cfg, section]);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateTicket(id: string, status: string) {
    if (!window.confirm('Change this support ticket to ' + statusLabel(status) + '?')) return;
    setNotice('');
    setError('');
    try {
      const response = await fetch(cfg.endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Update failed.');
      setNotice(data.message || 'Ticket status updated.');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Update failed.');
    }
  }

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return rows.filter(row => {
      const matchesQuery = !normalizedQuery ||
        cfg.columns.some(column => value(row, column.key).toLowerCase().includes(normalizedQuery));

      if (!matchesQuery) return false;
      if (section === 'support' && supportFilter !== 'all' && value(row, 'status') !== supportFilter) return false;
      if (section === 'inventory' && inventoryFilter !== 'all') {
        const state = inventoryState(row).label;
        if (inventoryFilter === 'in_stock' && state !== 'In stock') return false;
        if (inventoryFilter === 'out_of_stock' && state !== 'Out of stock') return false;
        if (inventoryFilter === 'not_tracked' && state !== 'Not tracked') return false;
      }
      return true;
    });
  }, [cfg.columns, inventoryFilter, query, rows, section, supportFilter]);

  useEffect(() => {
    if (section !== 'support') return;
    if (filtered.length === 0) {
      if (selectedTicketId) setSelectedTicketId('');
      return;
    }
    if (!filtered.some(row => String(row.id) === selectedTicketId)) {
      setSelectedTicketId(String(filtered[0].id ?? ''));
    }
  }, [filtered, section, selectedTicketId]);

  const selectedTicket = section === 'support'
    ? rows.find(row => String(row.id) === selectedTicketId)
    : undefined;

  const trackedCount = rows.filter(row => row.tracked === true).length;
  const outOfStockCount = rows.filter(row => inventoryState(row).label === 'Out of stock').length;
  const notTrackedCount = rows.filter(row => row.tracked !== true).length;
  const supportCount = (status: string) => rows.filter(row => value(row, 'status') === status).length;

  if (section === 'inventory') {
    return (
      <section className="admin-operations-manager">
        <div className="admin-metrics">
          <article className="metric-card"><span>Variants listed</span><strong>{rows.length}</strong><small>Shopify variants returned</small></article>
          <article className="metric-card"><span>Stock tracked</span><strong>{trackedCount}</strong><small>Variants with inventory tracking</small></article>
          <article className="metric-card"><span>Out of stock</span><strong>{outOfStockCount}</strong><small>Tracked variants at zero</small></article>
          <article className="metric-card"><span>Not tracked</span><strong>{notTrackedCount}</strong><small>Availability is not reported</small></article>
        </div>

        <div className="admin-note admin-inventory-note">
          <strong>Stock monitoring limitation</strong>
          <p>The current Shopify feed provides available quantities and tracking state, but no reorder points. Low-stock alerts cannot be calculated yet. This screen does not change stock quantities.</p>
        </div>

        <div className="admin-card admin-products-toolbar admin-inventory-toolbar">
          <div className="admin-products-filters">
            <label>Search inventory
              <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search product, variant or SKU…" />
            </label>
            <label>Availability
              <select value={inventoryFilter} onChange={event => setInventoryFilter(event.target.value as (typeof inventoryFilters)[number])}>
                <option value="all">All stock states</option>
                <option value="in_stock">In stock</option>
                <option value="out_of_stock">Out of stock</option>
                <option value="not_tracked">Not tracked</option>
              </select>
            </label>
          </div>
          <button type="button" className="admin-products-secondary" onClick={() => void load()} disabled={loading}> {loading ? 'Refreshing…' : 'Refresh inventory'} </button>
        </div>

        {notice && <p className="admin-products-notice" role="status">{notice}</p>}
        {error && <p className="admin-products-error" role="alert">{error}</p>}

        <section className="admin-card admin-data-panel">
          <div className="card-heading">
            <div><h3>Stock availability</h3><p>Variant quantities returned by the protected Shopify Admin API.</p></div>
            <span className="muted-tag">{filtered.length} VARIANTS</span>
          </div>
          {loading ? (
            <div className="admin-empty" role="status">Loading inventory…</div>
          ) : filtered.length === 0 ? (
            <div className="admin-empty"><strong>No inventory found</strong><p>{error ? 'Check Shopify read scopes and retry.' : 'No variants match the selected search and availability filters.'}</p></div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-data-table">
                <thead><tr><th>Product</th><th>Variant</th><th>SKU</th><th>Available</th><th>Tracking</th><th>Stock status</th></tr></thead>
                <tbody>
                  {filtered.map((row, index) => {
                    const state = inventoryState(row);
                    return (
                      <tr key={String(row.variantId ?? row.id ?? index)}>
                        <td><strong>{value(row, 'productTitle')}</strong></td>
                        <td>{value(row, 'variantTitle')}</td>
                        <td>{value(row, 'sku')}</td>
                        <td>{row.tracked === true && row.available !== null ? value(row, 'available') : '—'}</td>
                        <td>{row.tracked === true ? 'Tracked' : 'Not tracked'}</td>
                        <td><span className={state.className}>{state.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <p className="admin-products-footnote">Location-aware stock, reorder thresholds, supplier sync and inventory adjustments require a separate verified workflow.</p>
      </section>
    );
  }

  if (section === 'support') {
    return (
      <section className="admin-operations-manager">
        <div className="admin-metrics">
          <article className="metric-card"><span>Open cases</span><strong>{supportCount('open')}</strong><small>Awaiting team review</small></article>
          <article className="metric-card"><span>In progress</span><strong>{supportCount('in_progress')}</strong><small>Being handled</small></article>
          <article className="metric-card"><span>Waiting on customer</span><strong>{supportCount('waiting_on_customer')}</strong><small>Customer follow-up needed</small></article>
          <article className="metric-card"><span>Resolved / closed</span><strong>{supportCount('resolved') + supportCount('closed')}</strong><small>Completed cases</small></article>
        </div>

        <div className="admin-card admin-products-toolbar admin-support-toolbar">
          <label>Search support cases
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search subject, message or customer ID…" />
          </label>
          <label>Case status
            <select value={supportFilter} onChange={event => setSupportFilter(event.target.value)}>
              <option value="all">All statuses</option>
              {supportStatuses.map(status => <option key={status} value={status}>{statusLabel(status)}</option>)}
            </select>
          </label>
          <button type="button" className="admin-products-secondary" onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh cases'}</button>
        </div>

        {notice && <p className="admin-products-notice" role="status">{notice}</p>}
        {error && <p className="admin-products-error" role="alert">{error}</p>}

        <div className="admin-support-layout">
          <section className="admin-card admin-support-list">
            <div className="card-heading">
              <div><h3>Customer cases</h3><p>Latest tickets from the protected support inbox.</p></div>
              <span className="muted-tag">{filtered.length} CASES</span>
            </div>
            {loading ? (
              <div className="admin-empty" role="status">Loading support cases…</div>
            ) : filtered.length === 0 ? (
              <div className="admin-empty"><strong>No support cases found</strong><p>{error ? 'Check the support connection and retry.' : 'No cases match the selected filters.'}</p></div>
            ) : (
              <div className="admin-support-ticket-list">
                {filtered.map((ticket, index) => (
                  <button
                    type="button"
                    key={String(ticket.id ?? index)}
                    className={'admin-support-ticket' + (String(ticket.id) === selectedTicketId ? ' is-active' : '')}
                    onClick={() => setSelectedTicketId(String(ticket.id))}
                    aria-pressed={String(ticket.id) === selectedTicketId}
                  >
                    <span className="admin-support-ticket-head">
                      <strong>{value(ticket, 'subject')}</strong>
                      <span className="state">{statusLabel(value(ticket, 'status'))}</span>
                    </span>
                    <span className="admin-support-ticket-message">{value(ticket, 'message')}</span>
                    <small>{formatDate(ticket.created_at)} · Customer {value(ticket, 'user_id')}</small>
                  </button>
                ))}
              </div>
            )}
          </section>

          <aside className="admin-card admin-support-detail" aria-label="Selected support case">
            {selectedTicket ? (
              <>
                <div className="card-heading">
                  <div><p className="admin-kicker">CASE DETAILS</p><h3>{value(selectedTicket, 'subject')}</h3></div>
                  <span className="muted-tag">OWNER VIEW</span>
                </div>
                <div className="admin-support-message">
                  <span>Customer message</span>
                  <p>{value(selectedTicket, 'message')}</p>
                </div>
                <div className="admin-support-meta">
                  <div><span>Customer ID</span><strong>{value(selectedTicket, 'user_id')}</strong></div>
                  <div><span>Received</span><strong>{formatDate(selectedTicket.created_at)}</strong></div>
                  <div><span>Last updated</span><strong>{formatDate(selectedTicket.updated_at)}</strong></div>
                  <div><span>Ticket ID</span><strong>{value(selectedTicket, 'id')}</strong></div>
                </div>
                <label className="admin-support-status-control">Update case status
                  <select
                    value={value(selectedTicket, 'status')}
                    onChange={event => void updateTicket(String(selectedTicket.id), event.target.value)}
                  >
                    {supportStatuses.map(status => <option key={status} value={status}>{statusLabel(status)}</option>)}
                  </select>
                </label>
                <p className="admin-products-footnote">Status changes require confirmation and are recorded in the audit log. Replies and staff assignment are not available in this release.</p>
              </>
            ) : (
              <div className="admin-empty"><strong>Select a support case</strong><p>Choose a case from the list to review its message and status.</p></div>
            )}
          </aside>
        </div>
      </section>
    );
  }

  const filteredRows = rows.filter(row =>
    cfg.columns.some(column => value(row, column.key).toLowerCase().includes(query.toLowerCase())),
  );

  return (
    <section className="admin-operations-manager">
      <div className="admin-metrics">
        <article className="metric-card"><span>Records loaded</span><strong>{rows.length}</strong><small>Most recent records from source</small></article>
        <article className="metric-card"><span>System of record</span><strong>Shopify</strong><small>Protected server-side connection</small></article>
        <article className="metric-card"><span>Access</span><strong>Owner + MFA</strong><small>Super-admin session required</small></article>
        <article className="metric-card"><span>Actions</span><strong>Read only</strong><small>Consequential actions remain gated</small></article>
      </div>
      <div className="admin-card admin-products-toolbar">
        <label>Search {cfg.title.toLowerCase()}<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search visible records…" /></label>
        <button type="button" className="admin-products-secondary" onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {error && <p className="admin-products-error" role="alert">{error}</p>}
      <section className="admin-card admin-data-panel">
        <div className="card-heading"><div><h3>{cfg.title} workspace</h3><p>{cfg.description}</p></div><span className="muted-tag">{filteredRows.length} RECORDS</span></div>
        {loading ? (
          <div className="admin-empty" role="status">Loading {cfg.title.toLowerCase()}…</div>
        ) : filteredRows.length === 0 ? (
          <div className="admin-empty"><strong>No records found</strong><p>{error ? 'Check the connection and required API permissions.' : 'No records match this search.'}</p></div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-data-table">
              <thead><tr>{cfg.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
              <tbody>{filteredRows.map((row, index) => <tr key={String(row.id ?? row.order_id ?? index)}>{cfg.columns.map(column => <td key={column.key}>{value(row, column.key)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
      {section === 'orders' && <p className="admin-products-footnote">This first release is read-only: refunds, cancellations, returns and fulfilment changes are not exposed until payment/provider-specific approval workflows and audit coverage are verified.</p>}
    </section>
  );
}
