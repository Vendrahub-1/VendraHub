import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

type WorkerService = { fetch(request: Request): Promise<Response> };

async function getAdminWorkerService(): Promise<WorkerService | null> {
  try {
    const { env } = await import('cloudflare:workers');
    const binding = (env as unknown as Record<string, unknown>).WORKER_SELF_REFERENCE;
    if (binding && typeof (binding as WorkerService).fetch === 'function') return binding as WorkerService;
  } catch {
    // Local development may not have Cloudflare service bindings.
  }
  return null;
}

export async function GET() {
  const supabase = await createClient();
  const [{ data: { user } }, { data: { session } }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.auth.getSession(),
  ]);
  if (!user?.email || !user.email_confirmed_at || !session?.access_token) {
    return json({ error: 'Sign in with a verified email address to view your orders.' }, 401);
  }

  const service = await getAdminWorkerService();
  if (!service) {
    return json({ error: 'Secure order service is not available yet. Please try again later.' }, 503);
  }

  try {
    const request = new Request('https://vendrahub.internal/api/public/products?resource=customer-orders', {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json' },
    });
    const response = await service.fetch(request);
    const payload = await response.json().catch(() => ({})) as { orders?: unknown[]; source?: string; error?: string };
    if (!response.ok) return json({ error: payload.error || 'Order history is temporarily unavailable.' }, response.status);
    return json({ orders: payload.orders ?? [], source: payload.source ?? 'shopify' });
  } catch (error) {
    console.error('Customer order service request failed:', error instanceof Error ? error.message : String(error));
    return json({ error: 'Order history is temporarily unavailable. Please try again later.' }, 503);
  }
}
