'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type Money = { amount: string; currencyCode: string };
type MoneyBag = { shopMoney?: Money };
type Address = { name?: string | null; company?: string | null; address1?: string | null; address2?: string | null; city?: string | null; province?: string | null; zip?: string | null; country?: string | null; phone?: string | null } | null;
type Order = {
  id: string; name: string; createdAt: string; updatedAt: string; processedAt?: string | null;
  displayFinancialStatus: string; displayFulfillmentStatus: string; cancelledAt?: string | null; closedAt?: string | null;
  totalPriceSet: MoneyBag; subtotalPriceSet?: MoneyBag; totalTaxSet?: MoneyBag; totalDiscountsSet?: MoneyBag; totalShippingPriceSet?: MoneyBag; totalRefundedSet?: MoneyBag;
  customer?: { displayName?: string | null; email?: string | null; phone?: string | null } | null;
  email?: string | null; phone?: string | null; shippingAddress?: Address; billingAddress?: Address;
  lineItems?: { nodes: Array<{ id: string; title: string; quantity: number; sku?: string | null; originalUnitPriceSet?: MoneyBag; variant?: { title: string } | null }> };
  transactions?: Array<{ id: string; kind: string; status: string; gateway?: string | null; amountSet: MoneyBag; processedAt?: string | null }>;
  fulfillments?: Array<{ id: string; status: string; createdAt: string; trackingInfo: Array<{ company?: string | null; number?: string | null; url?: string | null }> }>;
  refunds?: Array<{ id: string; createdAt: string; note?: string | null; totalRefundedSet: MoneyBag }>;
  cancellation?: { reason?: string | null; staffNote?: string | null } | null;
  note?: string | null; tags?: string[]; paymentGatewayNames?: string[]; sourceName?: string | null; events?: { nodes: Array<{ id: string; message: string; createdAt: string }> };
};
type Proposal = 'order_fulfilment' | 'order_cancellation' | 'refund';
const fmtDate = (value?: string | null) => value ? new Date(value).toLocaleString() : '—';
const money = (value?: MoneyBag) => value?.shopMoney ? new Intl.NumberFormat(undefined, { style: 'currency', currency: value.shopMoney.currencyCode }).format(Number(value.shopMoney.amount)) : '—';
const label = (value?: string | null) => (value || 'Unknown').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
function AddressBlock({ title, address }: { title: string; address: Address }) {
  if (!address) return <div className="admin-order-address"><strong>{title}</strong><p>Not provided</p></div>;
  return <div className="admin-order-address"><strong>{title}</strong><p>{[address.name, address.company, address.address1, address.address2, [address.city, address.province, address.zip].filter(Boolean).join(', '), address.country, address.phone].filter(Boolean).join('\n')}</p></div>;
}
export default function OrdersManager() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [pageInfo, setPageInfo] = useState<{ hasNextPage: boolean; endCursor: string | null }>({ hasNextPage: false, endCursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Order | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [syncWarning, setSyncWarning] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(''); setSyncWarning('');
    try {
      const response = await fetch('/api/admin/orders', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load orders.');
      const items = (data.orders ?? []) as Order[];
      if (!data.sync || data.sync.status !== 'complete') {
        setSyncWarning(data.sync
          ? 'Shopify orders loaded, but synchronisation is ' + String(data.sync.status ?? 'unknown') + '. ' + String(data.sync.reason ?? 'Check the server sync logs before relying on Supabase order data.')
          : 'Shopify orders loaded, but the API did not return a synchronisation status. Verify Supabase order data before relying on it.');
      }
      setOrders(items);
      setPageInfo(data.pageInfo ?? { hasNextPage: false, endCursor: null });
      setSelectedId(current => items.some(item => item.id === current) ? current : (items[0]?.id ?? ''));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load orders.'); }
    finally { setLoading(false); }
  }, []);
  const loadMore = useCallback(async () => {
    if (!pageInfo.hasNextPage || !pageInfo.endCursor || loadingMore) return;
    setLoadingMore(true); setError('');
    try {
      const response = await fetch('/api/admin/orders?after=' + encodeURIComponent(pageInfo.endCursor), { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load more orders.');
      const items = (data.orders ?? []) as Order[];
      if (!data.sync || data.sync.status !== 'complete') {
        const warning = data.sync
          ? 'Additional Shopify orders loaded, but synchronisation is ' + String(data.sync.status ?? 'unknown') + '. ' + String(data.sync.reason ?? 'Check the server sync logs before relying on Supabase order data.')
          : 'Additional Shopify orders loaded, but the API did not return a synchronisation status.';
        setSyncWarning(current => current ? current + ' ' + warning : warning);
      }
      setOrders(current => [...current, ...items.filter(item => !current.some(existing => existing.id === item.id))]);
      setPageInfo(data.pageInfo ?? { hasNextPage: false, endCursor: null });
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load more orders.'); }
    finally { setLoadingMore(false); }
  }, [pageInfo, loadingMore]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    let active = true;
    setDetailLoading(true); setError('');
    fetch('/api/admin/orders/' + encodeURIComponent(selectedId), { cache: 'no-store' })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not load order details.'); return data.order as Order; })
      .then(order => { if (active) setDetail(order); })
      .catch(e => { if (active) { setDetail(null); setError(e instanceof Error ? e.message : 'Could not load order details.'); } })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selectedId]);

  const filtered = useMemo(() => orders.filter(order => [order.name, order.customer?.displayName, order.customer?.email, order.displayFinancialStatus, order.displayFulfillmentStatus].some(value => String(value ?? '').toLowerCase().includes(query.trim().toLowerCase()))), [orders, query]);
  const counts = useMemo(() => ({
    total: orders.length,
    paid: orders.filter(o => ['PAID', 'PARTIALLY_PAID'].includes(o.displayFinancialStatus)).length,
    unfulfilled: orders.filter(o => ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'SCHEDULED', 'ON_HOLD'].includes(o.displayFulfillmentStatus)).length,
    cancelled: orders.filter(o => Boolean(o.cancelledAt)).length,
  }), [orders]);

  function openProposal(type: Proposal) {
    setProposal(type); setReason(''); setAmount(''); setCarrier(''); setTrackingNumber(''); setTrackingUrl(''); setNotice(''); setError('');
  }
  async function submitProposal() {
    if (!detail || !proposal) return;
    if (!window.confirm('Submit this ' + (proposal === 'refund' ? 'refund' : proposal === 'order_cancellation' ? 'cancellation' : 'fulfilment') + ' request for owner review? No Shopify order action will be executed now.')) return;
    const payload: Record<string, unknown> = proposal === 'refund'
      ? { amount: Number(amount), currency: detail.totalPriceSet.shopMoney?.currencyCode, reason: reason.trim() }
      : proposal === 'order_cancellation'
        ? { reason: reason.trim(), restock: false }
        : { carrier: carrier.trim(), trackingNumber: trackingNumber.trim(), trackingUrl: trackingUrl.trim(), notifyCustomer: false };
    if (proposal === 'refund' && (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || Number(amount) > Math.max(0, Number(detail.totalPriceSet.shopMoney?.amount ?? 0) - Number(detail.totalRefundedSet?.shopMoney?.amount ?? 0)))) { setError('Enter a refund amount greater than zero and no more than the remaining order balance.'); return; }
    if (proposal !== 'order_fulfilment' && reason.trim().length < 5) { setError('Please provide a reason of at least 5 characters.'); return; }
    if (proposal === 'order_fulfilment' && (!carrier.trim() || !trackingNumber.trim())) { setError('Carrier and tracking number are required.'); return; }
    setSubmitting(true); setError('');
    try {
      const response = await fetch('/api/admin/approvals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        actionType: proposal, resourceType: 'shopify_order', resourceId: detail.id,
        summary: proposal === 'refund' ? 'Review refund request for ' + detail.name + ' (' + amount + ' ' + (detail.totalPriceSet.shopMoney?.currencyCode ?? '') + ')' : proposal === 'order_cancellation' ? 'Review cancellation request for ' + detail.name : 'Review fulfilment preparation for ' + detail.name,
        riskLevel: proposal === 'refund' || proposal === 'order_cancellation' ? 'critical' : 'high', payload,
      }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Approval request could not be submitted.');
      setNotice(data.message || 'Approval request submitted. No Shopify order action was executed.');
      setProposal(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Approval request failed.'); }
    finally { setSubmitting(false); }
  }

  return <section className="admin-operations-manager admin-orders-manager">
    <div className="admin-metrics">
      <article className="metric-card"><span>Recent orders</span><strong>{counts.total}</strong><small>Latest 50 from Shopify</small></article>
      <article className="metric-card"><span>Paid / partly paid</span><strong>{counts.paid}</strong><small>Payment status from Shopify</small></article>
      <article className="metric-card"><span>Awaiting fulfilment</span><strong>{counts.unfulfilled}</strong><small>Unfulfilled or in progress</small></article>
      <article className="metric-card"><span>Cancelled</span><strong>{counts.cancelled}</strong><small>Cancelled orders</small></article>
    </div>
    <div className="admin-card admin-products-toolbar">
      <label>Search orders<input value={query} onChange={e => setQuery(e.target.value)} placeholder="Order number, customer or status…" /></label>
      <button type="button" className="admin-products-secondary" onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh orders'}</button>
    </div>
    {notice && <p className="admin-products-notice" role="status">{notice}</p>}
    {syncWarning && <p className="admin-products-error" role="alert">Order synchronisation warning: {syncWarning}</p>}
    {error && <p className="admin-products-error" role="alert">{error}</p>}
    <div className="admin-orders-layout">
      <section className="admin-card admin-orders-list">
        <div className="card-heading"><div><h3>Order queue</h3><p>Select an order to inspect its full record.</p></div><span className="muted-tag">{filtered.length} ORDERS</span></div>
        {loading ? <div className="admin-empty" role="status">Loading orders…</div> : filtered.length === 0 ? <div className="admin-empty"><strong>No orders found</strong><p>Check Shopify read_orders access or adjust your search.</p></div> :
          <div className="admin-support-ticket-list">{filtered.map(order => <button type="button" key={order.id} className={'admin-support-ticket' + (order.id === selectedId ? ' is-active' : '')} onClick={() => { setSelectedId(order.id); setProposal(null); }} aria-pressed={order.id === selectedId}>
            <span className="admin-support-ticket-head"><strong>{order.name}</strong><span className="state">{label(order.displayFinancialStatus)}</span></span>
            <span className="admin-support-ticket-message">{order.customer?.displayName || 'Select to view customer details'} · {money(order.totalPriceSet)}</span>
            <small>{fmtDate(order.createdAt)} · {label(order.displayFulfillmentStatus)}</small>
          </button>)}</div>}
        {pageInfo.hasNextPage && <button type="button" className="admin-products-secondary" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading more…' : 'Load more orders'}</button>}
      </section>
      <section className="admin-card admin-order-detail" aria-label="Selected order details">
        {detailLoading ? <div className="admin-empty" role="status">Loading complete order details…</div> : !detail ? <div className="admin-empty"><strong>Select an order</strong><p>Order details and safeguarded actions will appear here.</p></div> : <>
          <div className="card-heading"><div><p className="admin-kicker">ORDER DETAILS</p><h3>{detail.name}</h3><p>Placed {fmtDate(detail.createdAt)} · Updated {fmtDate(detail.updatedAt)}</p></div><span className="muted-tag">SHOPIFY SOURCE</span></div>
          <div className="admin-order-status-grid"><div><span>Payment</span><strong>{label(detail.displayFinancialStatus)}</strong></div><div><span>Fulfilment</span><strong>{label(detail.displayFulfillmentStatus)}</strong></div><div><span>Order total</span><strong>{money(detail.totalPriceSet)}</strong></div><div><span>Refunded</span><strong>{money(detail.totalRefundedSet)}</strong></div></div>
          <div className="admin-order-section"><h4>Customer</h4><p>{detail.customer?.displayName || 'Name unavailable'}</p><p>{detail.customer?.email || detail.email || 'Email unavailable'}</p><p>{detail.customer?.phone || detail.phone || 'Phone unavailable'}</p></div>
          <div className="admin-order-address-grid"><AddressBlock title="Shipping address" address={detail.shippingAddress ?? null}/><AddressBlock title="Billing address" address={detail.billingAddress ?? null}/></div>
          <div className="admin-order-section"><h4>Items</h4><div className="admin-table-wrap"><table className="admin-data-table"><thead><tr><th>Product</th><th>Variant</th><th>SKU</th><th>Qty</th><th>Unit price</th></tr></thead><tbody>{detail.lineItems?.nodes?.map(item => <tr key={item.id}><td>{item.title}</td><td>{item.variant?.title || '—'}</td><td>{item.sku || '—'}</td><td>{item.quantity}</td><td>{money(item.originalUnitPriceSet)}</td></tr>)}</tbody></table></div></div>
          <div className="admin-order-totals"><div><span>Subtotal</span><strong>{money(detail.subtotalPriceSet)}</strong></div><div><span>Discounts</span><strong>{money(detail.totalDiscountsSet)}</strong></div><div><span>Shipping</span><strong>{money(detail.totalShippingPriceSet)}</strong></div><div><span>Tax</span><strong>{money(detail.totalTaxSet)}</strong></div><div><span>Total</span><strong>{money(detail.totalPriceSet)}</strong></div></div>
          <div className="admin-order-section"><h4>Payment transactions</h4>{detail.transactions?.length ? detail.transactions.map(tx => <p key={tx.id}>{label(tx.kind)} · {label(tx.status)} · {money(tx.amountSet)} · {tx.gateway || 'Gateway unavailable'} · {fmtDate(tx.processedAt)}</p>) : <p>No transaction details returned.</p>}</div>
          <div className="admin-order-section"><h4>Fulfilments & tracking</h4>{detail.fulfillments?.length ? detail.fulfillments.map(f => <div key={f.id}><p>{label(f.status)} · {fmtDate(f.createdAt)}</p>{f.trackingInfo?.map((t,i) => <p key={i}>{t.company || 'Carrier'} · {t.number || 'No tracking number'} {t.url ? <a href={t.url} target="_blank" rel="noreferrer">Track shipment ↗</a> : null}</p>)}</div>) : <p>No fulfilment recorded.</p>}</div>
          <div className="admin-order-section"><h4>Refund history</h4>{detail.refunds?.length ? detail.refunds.map(r => <p key={r.id}>{money(r.totalRefundedSet)} · {fmtDate(r.createdAt)} · {r.note || 'No note'}</p>) : <p>No refunds recorded.</p>}</div>
          {detail.cancelledAt && <div className="admin-note"><strong>Cancelled {fmtDate(detail.cancelledAt)}</strong><p>{detail.cancellation?.staffNote || 'No cancellation note recorded.'}</p></div>}
          {detail.note && <div className="admin-order-section"><h4>Order note</h4><p>{detail.note}</p></div>}
          {detail.events?.nodes?.length ? <div className="admin-order-section"><h4>Order timeline</h4>{detail.events.nodes.map(event => <p key={event.id}>{fmtDate(event.createdAt)} · {event.message}</p>)}</div> : null}
          <div className="admin-order-actions"><h4>Prepare an order action</h4><p>Each request is sent to the approval queue. Approval records a decision only; it does not execute a Shopify mutation.</p>
            <div className="admin-products-actions">
              <button type="button" className="admin-products-secondary" onClick={() => openProposal('order_fulfilment')} disabled={Boolean(detail.cancelledAt) || detail.displayFulfillmentStatus === 'FULFILLED'}>Prepare fulfilment</button>
              <button type="button" className="admin-products-secondary" onClick={() => openProposal('order_cancellation')} disabled={Boolean(detail.cancelledAt) || detail.displayFulfillmentStatus === 'FULFILLED'}>Request cancellation</button>
              <button type="button" className="admin-products-secondary" onClick={() => openProposal('refund')} disabled={!['PAID','PARTIALLY_PAID','PARTIALLY_REFUNDED'].includes(detail.displayFinancialStatus) || !detail.totalPriceSet.shopMoney}>Request refund</button>
            </div>
          </div>
          {proposal && <div className="admin-card admin-order-proposal" role="dialog" aria-label="Order action approval request">
            <div className="card-heading"><div><p className="admin-kicker">APPROVAL REQUIRED</p><h4>{proposal === 'refund' ? 'Refund request' : proposal === 'order_cancellation' ? 'Cancellation request' : 'Fulfilment preparation'}</h4></div><button type="button" className="admin-products-secondary" onClick={() => setProposal(null)}>Close</button></div>
            {proposal === 'refund' ? <><label>Refund amount ({detail.totalPriceSet.shopMoney?.currencyCode})<input type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="Enter amount"/></label><p>Remaining refundable ceiling: {money({shopMoney:{amount:String(Math.max(0,Number(detail.totalPriceSet.shopMoney?.amount ?? 0)-Number(detail.totalRefundedSet?.shopMoney?.amount ?? 0))),currencyCode:detail.totalPriceSet.shopMoney?.currencyCode ?? 'NGN'}})}</p><label>Reason<textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="Explain why this refund is requested"/></label></> :
              proposal === 'order_cancellation' ? <><label>Cancellation reason<textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="Explain why this order should be cancelled"/></label><p>Restocking is not requested automatically. Review inventory separately.</p></> :
              <><label>Carrier<input value={carrier} onChange={e => setCarrier(e.target.value)} placeholder="Courier or carrier name"/></label><label>Tracking number<input value={trackingNumber} onChange={e => setTrackingNumber(e.target.value)} placeholder="Tracking number"/></label><label>Tracking URL (optional)<input type="url" value={trackingUrl} onChange={e => setTrackingUrl(e.target.value)} placeholder="https://…"/></label><p>Customer notification remains off until the fulfilment is separately authorised.</p></>}
            <p className="admin-products-footnote">Submitting creates a high-risk approval request only. No refund, cancellation, fulfilment, customer notification or inventory change occurs.</p>
            <button type="button" className="admin-products-primary" onClick={() => void submitProposal()} disabled={submitting}>{submitting ? 'Submitting…' : 'Submit for approval'}</button>
          </div>}
        </>}
      </section>
    </div>
    <p className="admin-products-footnote">Order data is read from Shopify in 50-order pages. Customer fields may be limited by Shopify protected customer-data permissions. <a href="https://admin.shopify.com/store/vendrahub-store/orders" target="_blank" rel="noreferrer">Open Shopify Orders ↗</a></p>
  </section>;
}
