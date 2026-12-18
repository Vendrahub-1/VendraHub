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
 if (!/^gid:\\/\\/shopify\\/Order\\/\\d+$/.test(id)) return json({ error: 'Invalid Shopify order ID.' }, 400);
 const { data, error } = await auth.supabase.from('orders')
  .select('shopify_payload,shopify_order_gid')
  .eq('shopify_order_gid', id)
  .maybeSingle();
 if (error) {
  console.error('Admin Supabase order detail read failed:', error.message);
  return json({ error: 'Could not load order details from Supabase.' }, 500);
 }
 if (!data?.shopify_payload) return json({ error: 'Order details are not yet available in Supabase.' }, 404);
 const order = data.shopify_payload as Record<string, any>;
 if (order.customer) order.customer = {
  ...order.customer,
  email: order.customer.defaultEmailAddress?.emailAddress ?? null,
  phone: order.customer.defaultPhoneNumber?.phoneNumber ?? null,
 };
 return json({ order, source: 'supabase' });
}
