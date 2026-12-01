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
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Printful connection check failed.';
    return NextResponse.json({ connected: false, error: message }, {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
