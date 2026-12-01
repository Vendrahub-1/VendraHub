import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { verifyPrintfulConnection } from '@/lib/printful';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  try {
    const result = await verifyPrintfulConnection();
    const checkedAt = new Date().toISOString();
    const { data: current, error: readError } = await auth.supabase
      .from('supplier_connections')
      .select('metadata')
      .eq('supplier_code', 'printful')
      .maybeSingle();

    if (readError) throw new Error('Printful authenticated, but its connection record could not be read.');

    const existingMetadata = current?.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
      ? current.metadata as Record<string, unknown>
      : {};
    const { error: saveError } = await auth.supabase
      .from('supplier_connections')
      .upsert({
        supplier_code: 'printful',
        connection_status: 'connected',
        integration_method: 'direct_api',
        last_checked_at: checkedAt,
        updated_at: checkedAt,
        metadata: {
          ...existingMetadata,
          verification: 'live_api',
          store_id: result.store.id,
          store_name: result.store.name,
          store_type: result.store.type,
        },
      }, { onConflict: 'supplier_code' });

    if (saveError) throw new Error('Printful authenticated, but VendraHub could not save its connection status.');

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
