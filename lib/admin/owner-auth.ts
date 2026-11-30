import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// This Auth UUID is pinned by supabase/migrations/20261125075322_pin_vendrahub_owner_admin_identity.sql.
export const ADMIN_OWNER_AUTH_USER_ID = 'b4c34a00-81ce-4782-bcf1-0736a9c497c4';
export const ADMIN_OWNER_EMAIL = 'vendrahub@hotmail.com';

export const jsonResponse = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

export async function requireAdminOwner() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    return { response: jsonResponse({ error: 'Authentication required.' }, 401) } as const;
  }

  // Email is an additional identity check; the immutable Auth UUID is authoritative.
  if (
    user.id !== ADMIN_OWNER_AUTH_USER_ID ||
    user.email?.toLowerCase() !== ADMIN_OWNER_EMAIL ||
    !user.email_confirmed_at
  ) {
    return { response: jsonResponse({ error: 'Owner access only.' }, 403) } as const;
  }

  const { data: assurance, error: assuranceError } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError || assurance?.currentLevel !== 'aal2') {
    return { response: jsonResponse({ error: 'Authenticator verification required.' }, 403) } as const;
  }

  const [{ data: profile, error: profileError }, { data: roles, error: rolesError }] =
    await Promise.all([
      supabase.from('admin_profiles').select('staff_status').eq('user_id', user.id).maybeSingle(),
      supabase.from('admin_role_assignments').select('role_code').eq('user_id', user.id),
    ]);

  if (
    profileError ||
    rolesError ||
    profile?.staff_status !== 'active' ||
    !roles?.some((role) => role.role_code === 'super_admin')
  ) {
    return { response: jsonResponse({ error: 'Active super-admin access is required.' }, 403) } as const;
  }

  return { supabase, user } as const;
}
