import { NextRequest } from 'next/server';
import { safeProviderMessage, shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Money = { amount: string; currencyCode: string };
type Order = {
  id: string; name: string; createdAt: string; displayFinancialStatus: string;
  totalPriceSet: { shopMoney: Money }; totalRefundedSet: { shopMoney: Money };
  transactions: Array<{ id: string; kind: string; status: string; gateway: string; amountSet: { shopMoney: Money }; processedAt: string | null }>;
  refunds: Array<{ id: string; createdAt: string; totalRefundedSet: { shopMoney: Money } }>;
};
type Result = { orders: { nodes: Order[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type BalanceTx = {
  id: string; type: string; amount: Money; fee: Money; net: Money; transactionDate: string; test: boolean;
  sourceType: string | null; sourceId: string | null; sourceOrderTransactionId: string | null;
  associatedOrder: { id: string } | null; associatedPayout: { id: string | null; status: string | null };
};
type PayoutResult = { shopifyPaymentsAccount: null | {
  activated: boolean; defaultCurrency: string;
  payouts: { nodes: Array<{ id: string; issuedAt: string; status: string; transactionType: string; externalTraceId: string | null; net: Money }> };
  balanceTransactions: { nodes: BalanceTx[] };
} };

const SCOPES = 'query VendraHubReconciliationScopes { currentAppInstallation { accessScopes { handle } } }';
const ORDERS = `query VendraHubReconciliationOrders($after: String) {
  orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) {
    nodes { id name createdAt displayFinancialStatus totalPriceSet { shopMoney { amount currencyCode } }
      totalRefundedSet { shopMoney { amount currencyCode } }
      transactions { id kind status gateway amountSet { shopMoney { amount currencyCode } } processedAt }
      refunds { id createdAt totalRefundedSet { shopMoney { amount currencyCode } } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const PAYOUTS = `query VendraHubSettlementRecords {
  shopifyPaymentsAccount {
    activated defaultCurrency
    payouts(first: 50, sortKey: ISSUED_AT, reverse: true) {
      nodes { id issuedAt status transactionType externalTraceId net { amount currencyCode } }
    }
    balanceTransactions(first: 100, sortKey: PROCESSED_AT, reverse: true) {
      nodes { id type amount { amount currencyCode } fee { amount currencyCode } net { amount currencyCode } transactionDate test sourceType sourceId sourceOrderTransactionId associatedOrder { id } associatedPayout { id status } }
    }
  }
}`;

export async function GET(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  const after = request.nextUrl.searchParams.get('after');
  if (after && after.length > 512) return json({ error: 'Invalid reconciliation cursor.' }, 400);
  try {
    const scopes = await shopifyAdminGraphql<ScopeResult>(SCOPES);
    const granted = new Set(scopes.currentAppInstallation.accessScopes.map(scope => scope.handle));
    if (!granted.has('read_orders') && !granted.has('write_orders')) {
      throw new Error('Shopify app installation is missing the required read_orders permission. Grant read_orders (or write_orders) and reauthorize the app.');
    }
    const [orders, localOrders] = await Promise.all([
      shopifyAdminGraphql<Result>(ORDERS, { after: after || null }),
      auth.supabase.from('orders').select('id,shopify_order_gid,order_number,total,currency,payment_records(amount,currency,status,provider_reference),refund_records(amount,currency,status,provider_reference)'),
    ]);
    if (localOrders.error) return json({ error: 'Local payment and refund records could not be read.', diagnostics: { stage: 'database_read', code: localOrders.error.code ?? null, message: safeProviderMessage(localOrders.error.message ?? 'Database query failed') } }, 503);
    let settlement: { status: string; payouts: unknown[]; balanceTransactions: BalanceTx[]; message: string };
    if (!granted.has('read_shopify_payments') && !granted.has('read_shopify_payments_accounts')) {
      settlement = { status: 'access_required', payouts: [], balanceTransactions: [], message: 'Grant read_shopify_payments or read_shopify_payments_accounts to the Shopify app and reauthorize it before settlement records can be read.' };
    } else {
      try {
        const payoutData = await shopifyAdminGraphql<PayoutResult>(PAYOUTS);
        settlement = payoutData.shopifyPaymentsAccount
          ? { status: 'available', payouts: payoutData.shopifyPaymentsAccount.payouts.nodes, balanceTransactions: payoutData.shopifyPaymentsAccount.balanceTransactions.nodes, message: payoutData.shopifyPaymentsAccount.activated ? 'Shopify Payments payout and balance transaction records loaded.' : 'Shopify Payments account is not activated.' }
          : { status: 'unavailable', payouts: [], balanceTransactions: [], message: 'Shopify Payments account is not available for this store.' };
      } catch (settlementError) {
        const diagnostic = settlementError instanceof Error ? settlementError.message : String(settlementError);
        settlement = { status: 'unavailable', payouts: [], balanceTransactions: [], message: `Shopify Payments settlement query failed: ${safeProviderMessage(diagnostic)}` };
      }
    }

    const localByShopifyId = new Map((localOrders.data ?? []).filter((row: any) => row.shopify_order_gid).map((row: any) => [row.shopify_order_gid, row]));
    const settlementByOrder = new Map<string, BalanceTx[]>();
    for (const tx of settlement.balanceTransactions) {
      const orderId = tx.associatedOrder?.id;
      if (orderId) settlementByOrder.set(orderId, [...(settlementByOrder.get(orderId) ?? []), tx]);
    }
    const matches = orders.orders.nodes.map(order => {
      const local: any = localByShopifyId.get(order.id);
      const successfulPayments = order.transactions.filter(t => ['SALE','CAPTURE'].includes(t.kind) && t.status === 'SUCCESS');
      const successfulRefunds = order.transactions.filter(t => t.kind === 'REFUND' && t.status === 'SUCCESS');
      const shopifyCaptured = successfulPayments.reduce((sum, t) => sum + Number(t.amountSet.shopMoney.amount), 0);
      const shopifyRefunded = successfulRefunds.reduce((sum, t) => sum + Number(t.amountSet.shopMoney.amount), 0);
      const localPaid = (local?.payment_records ?? []).filter((x: any) => ['paid','succeeded','success','captured'].includes(String(x.status).toLowerCase())).reduce((sum: number, x: any) => sum + Number(x.amount), 0);
      const localRefunded = (local?.refund_records ?? []).filter((x: any) => ['paid','succeeded','success','processed','completed'].includes(String(x.status).toLowerCase())).reduce((sum: number, x: any) => sum + Number(x.amount), 0);
      const currency = order.totalPriceSet.shopMoney.currencyCode;
      const hasLocal = Boolean(local);
      const txs = settlementByOrder.get(order.id) ?? [];
      const paymentMatch = hasLocal && local.currency === currency && Math.abs(localPaid - shopifyCaptured) < 0.01;
      const refundMatch = hasLocal && local.currency === currency && Math.abs(localRefunded - shopifyRefunded) < 0.01;
      return {
        orderId: order.id, orderName: order.name, createdAt: order.createdAt, currency,
        orderTotal: Number(order.totalPriceSet.shopMoney.amount), orderFinancialStatus: order.displayFinancialStatus,
        shopifyCaptured, localRecordedPayments: hasLocal ? localPaid : null,
        shopifyRefunded, localRecordedRefunds: hasLocal ? localRefunded : null,
        paymentMatch: paymentMatch ? 'matched' : hasLocal ? 'discrepancy' : 'local_record_missing',
        refundMatch: refundMatch ? 'matched' : hasLocal ? 'discrepancy' : 'local_record_missing',
        settlementMatch: settlement.status !== 'available' ? settlement.status : txs.length ? (txs.some(tx => tx.associatedPayout?.id) ? 'linked_to_payout' : 'pending_payout') : 'not_linked',
        settlementNet: txs.reduce((sum, tx) => sum + Number(tx.net.amount), 0),
        settlementCurrency: txs[0]?.net.currencyCode ?? null,
        settlementTransactionCount: txs.length,
        transactionCount: order.transactions.length, refundCount: order.refunds.length,
      };
    });
    return json({
      orders: matches, pageInfo: orders.orders.pageInfo,
      summary: {
        ordersChecked: matches.length,
        paymentMatched: matches.filter(x => x.paymentMatch === 'matched').length,
        paymentExceptions: matches.filter(x => x.paymentMatch !== 'matched').length,
        refundMatched: matches.filter(x => x.refundMatch === 'matched').length,
        refundExceptions: matches.filter(x => x.refundMatch !== 'matched').length,
        settlementLinked: matches.filter(x => x.settlementMatch === 'linked_to_payout').length,
      },
      settlement: { status: settlement.status, payouts: settlement.payouts, message: settlement.message },
      source: 'Shopify Admin API + VendraHub recorded payment/refund records',
      note: 'No amounts are inferred. Missing local records are shown as exceptions; Shopify Payments balance transactions and payouts are separate settlement evidence.',
    });
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : String(error);
    console.error('Financial reconciliation failed:', diagnostic);
    return json({ error: 'Financial reconciliation could not be completed.', diagnostics: { stage: 'shopify_or_database', message: safeProviderMessage(diagnostic) } }, 502);
  }
}
