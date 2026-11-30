import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;
  const { supabase, user } = auth;

  const [tickets, audit, suppliers] = await Promise.all([
    supabase.from('support_tickets').select('id', { count: 'exact', head: true }),
    supabase.from('audit_events').select('id', { count: 'exact', head: true }),
    supabase.from('supplier_connections').select('supplier_code, connection_status, integration_method, last_checked_at').order('supplier_code'),
  ]);
  if (tickets.error || audit.error || suppliers.error) {
    return NextResponse.json({ error: 'Could not load administration data.' }, { status: 500 });
  }
  return NextResponse.json({
    ownerEmail: user.email,
    supportTicketCount: tickets.count ?? 0,
    auditEventCount: audit.count ?? 0,
    suppliers: suppliers.data ?? [],
    operations: {
      productImportsEnabled: false,
      supplierPurchasesEnabled: false,
      liveInventoryChangesEnabled: false,
      paymentsEnabled: false,
      liveOrderProcessingEnabled: false,
      fulfilmentAutomationEnabled: false,
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
