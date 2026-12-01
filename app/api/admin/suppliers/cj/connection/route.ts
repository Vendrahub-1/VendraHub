import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { verifyCjConnection } from '@/lib/cj-dropshipping';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const result = await verifyCjConnection();
    const { data: current, error: readError } = await auth.supabase
      .from('supplier_connections')
      .select('metadata')
      .eq('supplier_code', 'cjdropshipping')
      .maybeSingle();

    if (readError) throw new Error('CJ authenticated, but its connection record could not be read.');

    const existingMetadata = current?.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
      ? current.metadata as Record<string, unknown>
      : {};
    const { error: saveError } = await auth.supabase
      .from('supplier_connections')
      .upsert({
        supplier_code: 'cjdropshipping',
        connection_status: 'connected',
        integration_method: 'direct_api',
        last_checked_at: result.checkedAt,
        updated_at: result.checkedAt,
        metadata: { ...existingMetadata, verification: 'live_api', sandbox: result.sandbox },
      }, { onConflict: 'supplier_code' });

    if (saveError) throw new Error('CJ authenticated, but VendraHub could not save its connection status.');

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
