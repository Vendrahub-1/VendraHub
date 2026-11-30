import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import('cloudflare:workers');
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const [{ data: { user } }, { data: { session } }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.auth.getSession(),
  ]);
  if (!user?.email || !user.email_confirmed_at || !session?.access_token) {
    return json({ error: 'Sign in with a verified email address to view your orders.' }, 401);
  }

  const after = request.nextUrl.searchParams.get('after');
  if (after && after.length > 512) return json({ error: 'Invalid order cursor.' }, 400);

  try {
    const adminApiOrigin = (await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev';
    const endpoint = new URL('/api/public/products', adminApiOrigin);
    if (endpoint.protocol !== 'https:') return json({ error: 'Secure order service is not configured.' }, 503);
    endpoint.searchParams.set('resource', 'customer-orders');
    if (after) endpoint.searchParams.set('after', after);

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => ({})) as {
      orders?: unknown[];
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      source?: string;
      error?: string;
    };
    if (!response.ok) return json({ error: payload.error || 'Order history is temporarily unavailable.' }, response.status);
    return json({
      orders: payload.orders ?? [],
      pageInfo: payload.pageInfo ?? { hasNextPage: false, endCursor: null },
      source: payload.source ?? 'shopify',
    });
  } catch (error) {
    console.error('Customer order service request failed:', error instanceof Error ? error.message : String(error));
    return json({ error: 'Order history is temporarily unavailable. Please try again later.' }, 503);
  }
}
