import { jsonResponse as json, requireAdminOwner as requireOwner, ADMIN_OWNER_EMAIL } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import('cloudflare:workers');
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

export async function POST() {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;

  const apiKey = await runtimeEnv('MAILCHANNELS_API_KEY');
  const fromEmail = await runtimeEnv('MAILCHANNELS_FROM_EMAIL');
  if (!apiKey || !fromEmail) {
    return json({ error: 'MailChannels is not fully configured. Add MAILCHANNELS_API_KEY and MAILCHANNELS_FROM_EMAIL to the Admin Worker.' }, 409);
  }
  if (!/^[^\s@]+@shopvendrahub\.com$/i.test(fromEmail)) {
    return json({ error: 'The configured sender must use the approved ShopVendraHub.com domain.' }, 409);
  }

  const payload = {
    personalizations: [{ to: [{ email: ADMIN_OWNER_EMAIL, name: 'VendraHub Admin' }] }],
    from: { email: fromEmail, name: 'VendraHub Notifications' },
    subject: 'VendraHub MailChannels delivery test',
    content: [
      { type: 'text/plain', value: 'This is a test message from VendraHub. If you received it, the MailChannels API accepted and delivered this test to your inbox.' },
      { type: 'text/html', value: '<p>This is a test message from <strong>VendraHub</strong>.</p><p>If you received it, the MailChannels test message reached your inbox.</p>' },
    ],
  };

  let response: Response;
  try {
    response = await fetch('https://api.mailchannels.net/tx/v1/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
  } catch {
    return json({ error: 'Could not reach MailChannels. Check the Worker network and try again.' }, 502);
  }

  const raw = await response.text();
  let provider: unknown = null;
  try { provider = raw ? JSON.parse(raw) : null; } catch { provider = null; }
  if (!response.ok) {
    const detail = provider && typeof provider === 'object' && 'errors' in provider
      ? (provider as { errors?: unknown }).errors
      : null;
    return json({ error: 'MailChannels rejected the test email. Check the sender-domain DNS, Domain Lockdown record, account sending limits and API key.', providerStatus: response.status, providerErrors: detail }, 502);
  }

  const messageId = provider && typeof provider === 'object'
    ? ((provider as Record<string, unknown>).message_id ?? (provider as Record<string, unknown>).id ?? null)
    : null;
  return json({
    message: 'MailChannels accepted the test email for delivery. Check the owner inbox and spam folder to confirm receipt.',
    accepted: true,
    delivered: false,
    recipient: ADMIN_OWNER_EMAIL,
    messageId,
  }, 202);
}
