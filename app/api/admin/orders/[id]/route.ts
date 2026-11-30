import { NextRequest, NextResponse } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ScopeResult = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
const SCOPES_QUERY = 'query VendraHubOrderDetailScopes { currentAppInstallation { accessScopes { handle } } }';
const ORDER_DETAIL_QUERY = `
 query VendraHubAdminOrderDetail($id: ID!) {
  order(id: $id) {
   id name createdAt updatedAt processedAt cancelledAt closedAt note tags sourceName
   displayFinancialStatus displayFulfillmentStatus paymentGatewayNames
   totalPriceSet { shopMoney { amount currencyCode } }
   subtotalPriceSet { shopMoney { amount currencyCode } }
   totalTaxSet { shopMoney { amount currencyCode } }
   totalDiscountsSet { shopMoney { amount currencyCode } }
   totalShippingPriceSet { shopMoney { amount currencyCode } }
   totalRefundedSet { shopMoney { amount currencyCode } }
   customer { displayName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
   email phone
   shippingAddress { name company address1 address2 city province zip country phone }
   billingAddress { name company address1 address2 city province zip country phone }
   lineItems(first: 100) { nodes { id title quantity sku originalUnitPriceSet { shopMoney { amount currencyCode } } variant { title } } }
   transactions { id kind status gateway amountSet { shopMoney { amount currencyCode } } processedAt }
   fulfillments { id status createdAt trackingInfo { company number url } }
   refunds { id createdAt note totalRefundedSet { shopMoney { amount currencyCode } } }
   cancellation { staffNote }
   events(first: 30) { nodes { id message createdAt } }
  }
 }`;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const { id } = await params;
 if (!/^gid:\/\/shopify\/Order\/\d+$/.test(id)) return json({ error: 'Invalid Shopify order ID.' }, 400);
 try {
  const scopes = await shopifyAdminGraphql<ScopeResult>(SCOPES_QUERY);
  if (!scopes.currentAppInstallation.accessScopes.some(scope => scope.handle === 'read_orders')) {
   return json({ error: 'Shopify Admin API is missing read_orders. Grant and reauthorize this app before loading order details.' }, 503);
  }
  const data = await shopifyAdminGraphql<{ order: Record<string, unknown> | null }>(ORDER_DETAIL_QUERY, { id });
  if (!data.order) return json({ error: 'Order not found or outside the store’s permitted order-history window.' }, 404);
  const order = data.order as Record<string, any>;
  if (order.customer) order.customer = { ...order.customer, email: order.customer.defaultEmailAddress?.emailAddress ?? null, phone: order.customer.defaultPhoneNumber?.phoneNumber ?? null };
  return json({ order });
 } catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error('Admin order detail lookup failed:', detail);
  if (/protected customer data|customer data|shippingAddress|billingAddress/i.test(detail)) {
   return json({ error: 'Shopify returned a protected customer-data restriction. Ask Shopify to approve the required customer name, contact and address fields for this app; non-customer order details may still be visible in Shopify Admin.' }, 502);
  }
  if (/access denied|not authorized|permission|scope|read_orders/i.test(detail)) {
   return json({ error: 'Shopify denied order detail access. Confirm read_orders and the required protected customer-data approvals are enabled for this app.' }, 502);
  }
  return json({ error: 'Shopify could not load this order: ' + detail.slice(0, 220) }, 502);
 }
}
