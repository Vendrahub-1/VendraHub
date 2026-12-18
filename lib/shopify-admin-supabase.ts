import { createClient } from '@/lib/supabase/server';
import { SUPABASE_PUBLISHABLE_KEY } from '@/lib/supabase/config';

const SUPABASE_SHOPIFY_GATEWAY = 'https://szishzerqvbdvhmysqpv.supabase.co/functions/v1/shopify-admin';

export function safeProviderMessage(value: unknown): string {
  return String(value ?? 'Unknown provider error')
    .replace(/(shpat_|shpca_|shppa_|shpss_)[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 240);
}

/** Admin-only Shopify GraphQL gateway. Shopify credentials remain in Supabase Edge Function secrets. */
export async function shopifyAdminGraphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  if (!query.trim() || query.length > 50000) throw new Error('Invalid Shopify GraphQL request.');
  const supabase = await createClient();
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error('A verified administrator session is required for the Supabase Shopify gateway.');

  const response = await fetch(SUPABASE_SHOPIFY_GATEWAY + '?action=graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: 'Bearer ' + session.access_token,
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({})) as {
    ok?: boolean; data?: T; error?: string; details?: unknown; provider_status?: number; provider_error?: string; provider_message?: string;
  };
  if (!response.ok || payload.ok !== true || !payload.data) {
    const detail = payload.details ? JSON.stringify(payload.details) : [payload.error, payload.provider_status ? 'HTTP ' + payload.provider_status : '', payload.provider_error, payload.provider_message].filter(Boolean).join(': ') || 'Supabase Shopify gateway failed.';
    throw new Error('Supabase Shopify gateway (' + response.status + '): ' + safeProviderMessage(detail));
  }
  return payload.data;
}
