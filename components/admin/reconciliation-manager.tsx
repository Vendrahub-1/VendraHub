'use client';

import { useCallback, useEffect, useState } from 'react';

type Match = {
  orderId: string; orderName: string; createdAt: string; currency: string; orderTotal: number;
  orderFinancialStatus: string; shopifyCaptured: number; localRecordedPayments: number | null;
  shopifyRefunded: number; localRecordedRefunds: number | null; paymentMatch: string; refundMatch: string;
  transactionCount: number; refundCount: number; settlementMatch: string; settlementNet: number; settlementCurrency: string | null; settlementTransactionCount: number;
};
type Data = {
  orders: Match[]; pageInfo: { hasNextPage: boolean; endCursor: string | null };
  summary: { ordersChecked: number; paymentMatched: number; paymentExceptions: number; refundMatched: number; refundExceptions: number; settlementLinked: number };
  settlement: { status: string; payouts: Array<{ id: string; issuedAt: string; status: string; transactionType: string; externalTraceId: string | null; net: { amount: string; currencyCode: string } }>; message: string };
  note: string;
};
const fmt = (amount: number | null, currency: string) => amount === null ? 'No local record' : new Intl.NumberFormat('en-NG', { style: 'currency', currency }).format(amount);
const pretty = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
export default function ReconciliationManager() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [after, setAfter] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(async (cursor?: string) => {
    if (cursor) setMore(true); else setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/finance/reconciliation' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''), { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) {
        const diagnostic = result?.diagnostics;
        const detail = typeof diagnostic?.message === 'string' ? diagnostic.message : '';
        const stage = typeof diagnostic?.stage === 'string' ? diagnostic.stage.replaceAll('_', ' ') : '';
        const explanation = [stage, detail].filter(Boolean).join(': ');
        throw new Error([result.error || 'Reconciliation unavailable.', explanation].filter(Boolean).join(' — '));
      }
      setData(current => cursor && current ? { ...result, orders: [...current.orders, ...result.orders] } : result);
      setAfter(result.pageInfo?.endCursor ?? null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Reconciliation unavailable.'); }
    finally { setLoading(false); setMore(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return <section className="admin-operations-manager">
    <div className="admin-metrics">
      <article className="metric-card"><span>Orders checked</span><strong>{data?.summary.ordersChecked ?? '—'}</strong><small>Shopify order transactions</small></article>
      <article className="metric-card"><span>Payment matches</span><strong>{data?.summary.paymentMatched ?? '—'}</strong><small>Compared with local records</small></article>
      <article className="metric-card"><span>Payment exceptions</span><strong>{data?.summary.paymentExceptions ?? '—'}</strong><small>Missing or different local records</small></article>
      <article className="metric-card"><span>Refund exceptions</span><strong>{data?.summary.refundExceptions ?? '—'}</strong><small>Refund records needing review</small></article><article className="metric-card"><span>Settlements linked</span><strong>{data?.summary.settlementLinked ?? '—'}</strong><small>Orders linked to payout transactions</small></article>
    </div>
    {error && <p className="admin-products-error" role="alert">{error}</p>}
    <section className="admin-card admin-data-panel">
      <div className="card-heading"><div><h3>Order, payment and refund matching</h3><p>Shopify is the source for actual transactions. VendraHub records are compared, not fabricated.</p></div><button type="button" className="admin-products-secondary" onClick={() => void load()} disabled={loading}>Refresh</button></div>
      {loading ? <div className="admin-empty">Loading reconciliation…</div> : !data?.orders.length ? <div className="admin-empty"><strong>No Shopify orders to reconcile yet</strong><p>When orders are placed, this report will compare captured payments and refunds against VendraHub records.</p></div> :
      <div className="admin-table-wrap"><table className="admin-data-table"><thead><tr><th>Order</th><th>Shopify payment</th><th>VendraHub payment</th><th>Payment match</th><th>Shopify refunds</th><th>VendraHub refunds</th><th>Refund match</th><th>Settlement</th><th>Settlement net</th></tr></thead><tbody>{data.orders.map(order => <tr key={order.orderId}><td><strong>{order.orderName}</strong><br/><small>{new Date(order.createdAt).toLocaleDateString()}</small></td><td>{fmt(order.shopifyCaptured, order.currency)}</td><td>{fmt(order.localRecordedPayments, order.currency)}</td><td><span className={order.paymentMatch === 'matched' ? 'state' : 'state state-paused'}>{pretty(order.paymentMatch)}</span></td><td>{fmt(order.shopifyRefunded, order.currency)}</td><td>{fmt(order.localRecordedRefunds, order.currency)}</td><td><span className={order.refundMatch === 'matched' ? 'state' : 'state state-paused'}>{pretty(order.refundMatch)}</span></td><td><span className={order.settlementMatch === 'linked_to_payout' ? 'state' : 'state state-paused'}>{pretty(order.settlementMatch)}</span></td><td>{order.settlementCurrency ? fmt(order.settlementNet, order.settlementCurrency) : '—'}</td></tr>)}</tbody></table></div>}
      {data?.pageInfo.hasNextPage && after && <div style={{padding:'1rem',textAlign:'center'}}><button type="button" className="admin-products-secondary" disabled={more} onClick={() => void load(after)}>{more ? 'Loading…' : 'Load more orders'}</button></div>}
    </section>
    <section className="admin-card admin-data-panel">
      <div className="card-heading"><div><h3>Settlement and payout records</h3><p>Bank settlement is checked separately from order captures and refunds.</p></div><span className={data?.settlement.status === 'available' ? 'state' : 'state state-paused'}>{pretty(data?.settlement.status ?? 'checking')}</span></div>
      <p>{data?.settlement.message ?? 'Checking Shopify Payments access…'}</p>
      {data?.settlement.status === 'access_required' && <p className="admin-products-footnote">Required Shopify permission: <code>read_shopify_payments</code> or <code>read_shopify_payments_accounts</code>. Add the scope to the Shopify app and reauthorize it before settlement reconciliation can pass.</p>}
      {!!data?.settlement.payouts.length && <div className="admin-table-wrap"><table className="admin-data-table"><thead><tr><th>Issued</th><th>Status</th><th>Type</th><th>Net payout</th><th>Bank trace reference</th></tr></thead><tbody>{data.settlement.payouts.map(p => <tr key={p.id}><td>{new Date(p.issuedAt).toLocaleString()}</td><td>{pretty(p.status)}</td><td>{pretty(p.transactionType)}</td><td>{fmt(Number(p.net.amount), p.net.currencyCode)}</td><td>{p.externalTraceId || 'Not supplied'}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="admin-products-footnote">{data?.note} A record is not marked reconciled until both sides match in the same currency and settlement evidence is available.</p>
  </section>;
}
