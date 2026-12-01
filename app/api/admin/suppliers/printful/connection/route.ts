import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { verifyPrintfulConnection } from '@/lib/printful';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const result = await verifyPrintfulConnection();
    const checkedAt = new Date().toISOString();
    const { data: saved, error: saveError } = await auth.supabase
      .from('supplier_connections')
      .update({
        connection_status: 'connected',
        integration_method: 'direct_api',
        last_checked_at: checkedAt,
        updated_at: checkedAt,
      })
      .eq('supplier_code', 'printful')
      .select('supplier_code')
      .maybeSingle();

    if (saveError || !saved) {
      throw new Error('Printful authenticated, but VendraHub could not save its connection status.');
    }

    return NextResponse.json({ ...result, saved: true, checkedAt }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Printful connection check failed.';
    return NextResponse.json({ connected: false, error: message }, {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
