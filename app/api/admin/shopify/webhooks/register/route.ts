import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import { jsonResponse, requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TOPICS = [
  'PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE',
  'INVENTORY_LEVELS_UPDATE',
  'ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED',
  'CUSTOMERS_CREATE', 'CUSTOMERS_UPDATE', 'CUSTOMERS_DELETE',
] as const;

const QUERY = `query VendraHubWebhookSubscriptions {
  webhookSubscriptions(first: 100) {
    nodes { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } }
  }
}`;
const CREATE = `mutation VendraHubCreateWebhook($topic: WebhookSubscriptionTopic!, $callbackUrl: URL!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $callbackUrl, format: JSON }) {
    webhookSubscription { id topic }
    userErrors { field message }
  }
}`;

export async function POST() {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  const callbackUrl = 'https://vendrahub.vendrahub.workers.dev/api/webhooks/shopify';
  try {
    const current = await shopifyAdminGraphql<{
      webhookSubscriptions: { nodes: Array<{ id: string; topic: string; endpoint: { callbackUrl?: string } }> };
    }>(QUERY);
    const existing = new Set(current.webhookSubscriptions.nodes
      .filter(item => item.endpoint.callbackUrl === callbackUrl)
      .map(item => item.topic));
    const results: Array<{ topic: string; status: string; id?: string; error?: string }> = [];

    for (const topic of TOPICS) {
      if (existing.has(topic)) {
        results.push({ topic, status: 'already_registered' });
        continue;
      }
      const created = await shopifyAdminGraphql<{
        webhookSubscriptionCreate: {
          webhookSubscription: { id: string; topic: string } | null;
          userErrors: Array<{ field: string[] | null; message: string }>;
        };
      }>(CREATE, { topic, callbackUrl });
      const result = created.webhookSubscriptionCreate;
      if (result.userErrors.length || !result.webhookSubscription) {
        results.push({ topic, status: 'failed', error: result.userErrors.map(item => item.message).join('; ') || 'Shopify did not return a subscription.' });
      } else {
        results.push({ topic, status: 'registered', id: result.webhookSubscription.id });
      }
    }

    const failed = results.filter(item => item.status === 'failed');
    await auth.supabase.from('audit_events').insert({
      actor_id: auth.user.id,
      action: 'shopify.webhooks.registration',
      resource_type: 'shopify_webhook_subscriptions',
      outcome: failed.length ? 'partial' : 'success',
      details: { callback_url: callbackUrl, results },
    });
    return jsonResponse({ callbackUrl, registered: results.filter(item => item.status === 'registered').length,
      alreadyRegistered: results.filter(item => item.status === 'already_registered').length,
      failed, results }, failed.length ? 207 : 200);
  } catch (error) {
    console.error('Shopify webhook registration failed:', error instanceof Error ? error.message : String(error));
    return jsonResponse({ error: 'Could not register Shopify webhook subscriptions. Check Shopify Admin API credentials and webhook scopes.' }, 502);
  }
}
