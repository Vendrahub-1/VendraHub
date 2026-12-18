import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TYPES = ['product_update','product_publish','order_fulfilment','order_cancellation','refund','inventory_adjustment','supplier_order','customer_account_change','support_reply','store_setting_change'];
const ORDER_GID = /^gid:\/\/shopify\/Order\/\d+$/;
const ORDER_REVIEW_QUERY = `
 query VendraHubOrderApprovalReview($id: ID!) {
  order(id: $id) {
   id name cancelledAt displayFinancialStatus displayFulfillmentStatus
   totalPriceSet { shopMoney { amount currencyCode } }
   totalRefundedSet { shopMoney { amount currencyCode } }
  }
 }`;

type OrderReview = {
 id: string; name: string; cancelledAt?: string | null;
 displayFinancialStatus: string; displayFulfillmentStatus: string;
 totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
 totalRefundedSet: { shopMoney: { amount: string; currencyCode: string } };
};

async function auditEvent(auth: { supabase: any; user: { id: string } }, action: string, resourceId: string, details: Record<string, unknown>) {
 return auth.supabase.from('audit_events').insert({
  actor_id: auth.user.id, action, resource_type: 'ai_approval_request',
  resource_id: resourceId, outcome: 'success', details,
 });
}

export async function GET() {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const { data, error } = await auth.supabase.from('ai_approval_requests')
  .select('id,action_type,resource_type,resource_id,summary,proposed_payload,risk_level,status,requested_by,reviewed_by,reviewed_at,review_note,created_at,updated_at,executed_at,execution_reference')
  .order('created_at', { ascending: false }).limit(100);
 if (error) return json({ error: 'Approval queue is not available. Apply the VendraHub AI approvals migration first.' }, 503);
 return json({ requests: data });
}

export async function POST(request: NextRequest) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 let body: unknown;
 try { body = await request.json(); } catch { return json({ error: 'Valid JSON is required.' }, 400); }
 if (!body || typeof body !== 'object') return json({ error: 'Invalid approval request.' }, 400);
 const input = body as Record<string, unknown>;
 if (typeof input.actionType !== 'string' || !TYPES.includes(input.actionType) ||
     typeof input.summary !== 'string' || input.summary.trim().length < 8 || input.summary.length > 500 ||
     !['low','medium','high','critical'].includes(String(input.riskLevel))) {
  return json({ error: 'Valid action type, summary and risk level are required.' }, 400);
 }
 if (input.resourceType !== undefined && (typeof input.resourceType !== 'string' || input.resourceType.length > 80)) return json({ error: 'Invalid resource type.' }, 400);
 if (input.resourceId !== undefined && (typeof input.resourceId !== 'string' || input.resourceId.length > 255)) return json({ error: 'Invalid resource ID.' }, 400);
 const payload = input.payload ?? {};
 if (!payload || typeof payload !== 'object' || Array.isArray(payload) || JSON.stringify(payload).length > 10000) return json({ error: 'Proposed payload must be a JSON object under 10KB.' }, 400);

 // Validate order proposals on the server against the latest Shopify state.
 if (['order_fulfilment','order_cancellation','refund'].includes(input.actionType)) {
  if (input.resourceType !== 'shopify_order' || typeof input.resourceId !== 'string' || !ORDER_GID.test(input.resourceId)) return json({ error: 'Order actions require a valid Shopify order reference.' }, 400);
  if (!['high','critical'].includes(String(input.riskLevel))) return json({ error: 'Order actions must be classified as high or critical risk.' }, 400);
  const p = payload as Record<string, unknown>;
  if (input.actionType === 'order_fulfilment') {
   if (typeof p.carrier !== 'string' || p.carrier.trim().length < 2 || typeof p.trackingNumber !== 'string' || p.trackingNumber.trim().length < 3) return json({ error: 'Fulfilment preparation requires a carrier and tracking number.' }, 400);
   if (p.trackingUrl && (typeof p.trackingUrl !== 'string' || !/^https:\/\//i.test(p.trackingUrl))) return json({ error: 'Tracking URL must use HTTPS.' }, 400);
   if (p.notifyCustomer !== false) return json({ error: 'Customer notification must remain disabled until a separately approved fulfilment execution.' }, 400);
  }
  if (input.actionType === 'order_cancellation') {
   if (typeof p.reason !== 'string' || p.reason.trim().length < 5 || p.restock !== false) return json({ error: 'Cancellation requires a reason and must not restock inventory automatically.' }, 400);
  }
  if (input.actionType === 'refund') {
   if (typeof p.reason !== 'string' || p.reason.trim().length < 5 || typeof p.amount !== 'number' || !Number.isFinite(p.amount) || p.amount <= 0 || typeof p.currency !== 'string' || !/^[A-Z]{3}$/.test(p.currency)) return json({ error: 'Refund requires a positive amount, ISO currency and reason.' }, 400);
  }
  try {
   const review = await shopifyAdminGraphql<{ order: OrderReview | null }>(ORDER_REVIEW_QUERY, { id: input.resourceId });
   const order = review.order;
   if (!order) return json({ error: 'Shopify order was not found or is outside the app’s permitted order history.' }, 404);
   if (input.actionType === 'order_fulfilment' || input.actionType === 'order_cancellation') {
    if (order.cancelledAt || order.displayFulfillmentStatus === 'FULFILLED') return json({ error: 'This order is already cancelled or fully fulfilled; the requested action is not available.' }, 409);
   }
   if (input.actionType === 'refund') {
    const currency = order.totalPriceSet.shopMoney.currencyCode;
    const total = Number(order.totalPriceSet.shopMoney.amount);
    const refunded = Number(order.totalRefundedSet.shopMoney.amount);
    const remaining = Math.max(0, total - refunded);
    if (!['PAID','PARTIALLY_PAID','PARTIALLY_REFUNDED'].includes(order.displayFinancialStatus)) return json({ error: 'Only paid orders can be considered for a refund.' }, 409);
    if (p.currency !== currency || Number(p.amount) > remaining) return json({ error: 'Refund amount or currency exceeds the latest refundable order balance.' }, 400);
   }
  } catch (error) {
   const message = error instanceof Error ? error.message : String(error);
   console.error('Order approval preflight failed:', message);
   return json({ error: 'Could not verify the latest Shopify order state. No approval request was created.' }, 503);
  }
 }

 const { data, error } = await auth.supabase.from('ai_approval_requests').insert({
  action_type: input.actionType, resource_type: input.resourceType ?? null, resource_id: input.resourceId ?? null,
  summary: input.summary.trim(), proposed_payload: payload, risk_level: input.riskLevel,
  status: 'pending', requested_by: auth.user.id,
 }).select('id,action_type,summary,risk_level,status,created_at').single();
 if (error) return json({ error: 'Could not create approval request. Apply the VendraHub AI approvals migration and retry.' }, 503);

 const audit = await auditEvent(auth, 'ai_approval.requested', data.id, { action_type: input.actionType, risk_level: input.riskLevel });
 if (audit.error) {
  console.error('Approval request audit failed; removing unlogged request:', audit.error.message);
  await auth.supabase.from('ai_approval_requests').update({ status: 'cancelled', review_note: 'Automatically cancelled because audit logging failed.', updated_at: new Date().toISOString() }).eq('id', data.id).eq('status', 'pending');
  return json({ error: 'Approval request could not be safely recorded in the audit log. No request was retained.' }, 503);
 }
 return json({ request: data, message: 'Approval request created. No business action has been executed.' }, 201);
}

export async function PATCH(request: NextRequest) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 let body: unknown;
 try { body = await request.json(); } catch { return json({ error: 'Valid JSON is required.' }, 400); }
 const input = body as { id?: unknown; decision?: unknown; note?: unknown };
 if (typeof input.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.id) ||
     !['approved','rejected'].includes(String(input.decision)) ||
     (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 1000))) {
  return json({ error: 'Valid request ID, decision and optional note are required.' }, 400);
 }
 const { data: current, error: readError } = await auth.supabase.from('ai_approval_requests')
  .select('id,status,action_type,risk_level').eq('id', input.id).maybeSingle();
 if (readError || !current) return json({ error: 'Approval request not found.' }, 404);
 if (current.status !== 'pending') return json({ error: 'This request has already been reviewed.' }, 409);

 const reviewedAt = new Date().toISOString();
 const { data, error } = await auth.supabase.from('ai_approval_requests').update({
  status: input.decision, reviewed_by: auth.user.id, reviewed_at: reviewedAt,
  review_note: typeof input.note === 'string' ? input.note.trim() : null, updated_at: reviewedAt,
 }).eq('id', input.id).eq('status', 'pending').select('id,status,action_type').maybeSingle();
 if (error || !data) return json({ error: 'Approval decision could not be saved; refresh and retry.' }, 409);

 const audit = await auditEvent(auth, 'ai_approval.' + String(input.decision), input.id, {
  action_type: current.action_type, risk_level: current.risk_level,
  note: typeof input.note === 'string' ? input.note.trim() : null,
 });
 if (audit.error) {
  console.error('Approval decision audit failed; restoring pending state:', audit.error.message);
  await auth.supabase.from('ai_approval_requests').update({
   status: 'pending', reviewed_by: null, reviewed_at: null, review_note: null, updated_at: new Date().toISOString(),
  }).eq('id', input.id).eq('status', input.decision).eq('reviewed_by', auth.user.id);
  return json({ error: 'Decision could not be safely recorded in the audit log. The request remains pending.' }, 503);
 }
 return json({ request: data, message: 'Decision recorded. This does not execute the proposed business action.' });
}
