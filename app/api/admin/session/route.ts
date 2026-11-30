import { NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdminOwner();
  if ('response' in auth) {
    return auth.response;
  }
  return NextResponse.json({ authenticated: true, email: auth.user.email, assuranceLevel: 'aal2' }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
