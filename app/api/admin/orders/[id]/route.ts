import { NextRequest } from 'next/server';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 const auth = await requireOwner();
 if ('response' in auth) return auth.response;
 const { id } = await params;
 const suffix = id.split('/').pop() ?? '';
 if (!id.startsWith('gid://shopify/Order/') || !suffix || !Number.isSafeInteger(Number(suffix))) return json({ error: 'Invalid Shopify order ID.' }, 400);
 const { data, error } = await auth.supabase.from('orders').select('shopify_payload,shopify_order_gid').eq('shopify_order_gid', id).maybeSingle();
 if (error) {
  console.error('Admin Supabase order detail read failed:', error.message);
  return json({ error: 'Could not load order details from Supabase.' }, 500);
 }
 if (!data?.shopify_payload) return json({ error: 'Order details are not yet available in Supabase.' }, 404);
 const order = data.shopify_payload as Record<string, any>;
 if (order.customer) order.customer = { ...order.customer, email: order.customer.defaultEmailAddress?.emailAddress ?? null, phone: order.customer.defaultPhoneNumber?.phoneNumber ?? null };
 return json({ order, source: 'supabase' });
}
