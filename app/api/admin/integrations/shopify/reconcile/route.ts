import { createClient } from '@supabase/supabase-js';
import { createHmac } from 'node:crypto';
import { POST as receiveShopifyWebhook } from '@/app/api/webhooks/shopify/route';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function env(name: string): Promise<string> {
  try {
    const { env: workerEnv } = await import('cloudflare:workers');
    const value = (workerEnv as unknown as Record<string, string | undefined>)[name];
    if (value) return value;
  } catch { /* local Node runtime */ }
  return process.env[name] ?? '';
}

function createServiceClient(url: string, key: string) {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function GET() {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;

  const url = await env('NEXT_PUBLIC_SUPABASE_URL') || await env('SUPABASE_URL');
  const key = await env('SUPABASE_SERVICE_ROLE_KEY') || await env('SUPABASE_SECRET_KEY');
  if (!url || !key) return json({ error: 'Server-side Supabase service credentials are not configured.' }, 503);

  const supabase = createServiceClient(url, key);
  const [failedCount, processingCount, exhaustedCount, recent] = await Promise.all([
    supabase.from('shopify_webhook_events').select('webhook_id', { count: 'exact', head: true }).eq('status', 'failed'),
    supabase.from('shopify_webhook_events').select('webhook_id', { count: 'exact', head: true }).eq('status', 'processing'),
    supabase.from('shopify_webhook_events').select('webhook_id', { count: 'exact', head: true }).eq('status', 'failed').gte('attempt_count', 8),
    supabase.from('shopify_webhook_events')
      .select('webhook_id,topic,shop_domain,status,error,error_code,attempt_count,received_at,last_attempt_at,next_retry_at,last_error_at,processed_at')
      .in('status', ['failed', 'processing'])
      .order('received_at', { ascending: false })
      .limit(100),
  ]);
  const queryError = failedCount.error || processingCount.error || exhaustedCount.error || recent.error;
  if (queryError) return json({ error: 'Could not read Shopify sync error ledger: ' + queryError.message }, 500);

  const rows = recent.data ?? [];
  return json({
    summary: {
      failed: failedCount.count ?? 0,
      processing: processingCount.count ?? 0,
      exhausted: exhaustedCount.count ?? 0,
      awaitingRetry: rows.filter(row => row.status === 'failed' && Number(row.attempt_count ?? 0) < 8 && (!row.next_retry_at || new Date(row.next_retry_at).getTime() <= Date.now())).length,
    },
    events: rows,
  });
}

export async function POST(request: Request) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;

  const url = await env('NEXT_PUBLIC_SUPABASE_URL') || await env('SUPABASE_URL');
  const key = await env('SUPABASE_SERVICE_ROLE_KEY') || await env('SUPABASE_SECRET_KEY');
  const secret = await env('Shopify_Cline_secret_V2') || await env('SHOPIFY_ADMIN_CLIENT_SECRET') || await env('SHOPIFY_CLIENT_SECRET');
  if (!url || !key || !secret) {
    return json({ error: 'Server-side Supabase or Shopify webhook credentials are not configured.' }, 503);
  }

  let requestedLimit = 10;
  try {
    const body = await request.json() as { limit?: number };
    if (body.limit !== undefined) requestedLimit = Number(body.limit);
  } catch { /* optional empty body */ }
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 25) {
    return json({ error: 'Retry limit must be an integer from 1 to 25.' }, 400);
  }

  const supabase = createServiceClient(url, key);
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 5 * 60_000).toISOString();

  // Recover workers that died after claiming an event but before recording an outcome.
  const { error: staleError } = await supabase.from('shopify_webhook_events')
    .update({
      status: 'failed',
      error: 'Recovered stale processing lease; eligible for retry.',
      error_code: 'STALE_PROCESSING',
      last_error_at: now,
      next_retry_at: now,
    })
    .eq('status', 'processing')
    .lt('last_attempt_at', staleBefore);
  if (staleError) return json({ error: 'Could not recover stale webhook attempts: ' + staleError.message }, 500);

  const { data: queuedEvents, error: listError } = await supabase.from('shopify_webhook_events')
    .select('webhook_id,topic,shop_domain,status,raw_payload,attempt_count,next_retry_at')
    .eq('status', 'failed')
    .order('received_at', { ascending: true })
    .limit(100);
  if (listError) return json({ error: 'Could not load retry queue: ' + listError.message }, 500);
  const events = (queuedEvents ?? []).filter(event =>
    Number(event.attempt_count ?? 0) < 8 &&
    (!event.next_retry_at || new Date(event.next_retry_at).getTime() <= Date.now())
  ).slice(0, requestedLimit);

  const results: Array<{ webhookId: string; status: string; detail?: string }> = [];
  for (const event of events) {
    if (!event.raw_payload || typeof event.raw_payload !== 'object' || Array.isArray(event.raw_payload)) {
      const message = 'Original verified payload is unavailable; automatic replay is not possible.';
      await supabase.from('shopify_webhook_events').update({
        error: message, error_code: 'MISSING_REPLAY_PAYLOAD', last_error_at: new Date().toISOString(),
      }).eq('webhook_id', event.webhook_id);
      results.push({ webhookId: event.webhook_id, status: 'skipped', detail: message });
      continue;
    }

    const raw = JSON.stringify(event.raw_payload);
    const signature = createHmac('sha256', secret).update(raw, 'utf8').digest('base64');
    try {
      const response = await receiveShopifyWebhook(new Request('https://internal.vendrahub/api/webhooks/shopify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shopify-hmac-sha256': signature,
          'x-shopify-webhook-id': event.webhook_id,
          'x-shopify-topic': event.topic,
          'x-shopify-shop-domain': event.shop_domain,
        },
        body: raw,
      }));
      const body = await response.json().catch(() => ({})) as { error?: string; ok?: boolean };
      results.push({
        webhookId: event.webhook_id,
        status: response.ok ? 'processed' : 'failed',
        ...(body.error ? { detail: body.error } : {}),
      });
    } catch (error) {
      results.push({
        webhookId: event.webhook_id,
        status: 'failed',
        detail: error instanceof Error ? error.message.slice(0, 240) : 'Retry invocation failed.',
      });
    }
  }

  return json({
    attempted: results.length,
    processed: results.filter(item => item.status === 'processed').length,
    failed: results.filter(item => item.status === 'failed').length,
    skipped: results.filter(item => item.status === 'skipped').length,
    results,
  });
}
