import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { verifyCjConnection } from '@/lib/cj-dropshipping';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const result = await verifyCjConnection();
    const { data: saved, error: saveError } = await auth.supabase
      .from('supplier_connections')
      .update({
        connection_status: 'connected',
        integration_method: 'direct_api',
        last_checked_at: result.checkedAt,
        updated_at: result.checkedAt,
      })
      .eq('supplier_code', 'cjdropshipping')
      .select('supplier_code')
      .maybeSingle();

    if (saveError || !saved) {
      throw new Error('CJ authenticated, but VendraHub could not save its connection status.');
    }

    return NextResponse.json({ ...result, saved: true }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CJ connection check failed.';
    return NextResponse.json({ connected: false, error: message }, {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
