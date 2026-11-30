import { NextRequest } from 'next/server';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function runtimeEnv(name: string): Promise<string | undefined> {
  try { const { env } = await import('cloudflare:workers'); return (env as unknown as Record<string, string | undefined>)[name]; }
  catch { return process.env[name]; }
}
const DEFAULT_PREFS = { dashboard: true, email: false, sms: false, events: { low_stock: true, order_updates: true, refund_updates: true, reconciliation_exceptions: true, security_alerts: true } };

export async function GET() {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  const { data, error } = await auth.supabase.from('store_settings').select('setting_key,setting_value,updated_at').in('setting_key', ['store_profile','notification_preferences']);
  if (error) return json({ error: 'Settings could not be loaded.' }, 503);
  const settings = Object.fromEntries((data ?? []).map((row: any) => [row.setting_key, row.setting_value]));
  return json({ storeProfile: settings.store_profile ?? {}, notificationPreferences: { ...DEFAULT_PREFS, ...(settings.notification_preferences ?? {}), events: { ...DEFAULT_PREFS.events, ...(settings.notification_preferences?.events ?? {}) } } });
}

export async function PUT(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Valid JSON is required.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid settings payload.' }, 400);
  const input = body as Record<string, unknown>;
  const key = input.settingKey;
  const value = input.settingValue;
  if (!['store_profile','notification_preferences'].includes(String(key)) || !value || typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 5000) return json({ error: 'Only validated store profile and notification preferences can be updated.' }, 400);

  let next: Record<string, unknown>;
  if (key === 'store_profile') {
    const p = value as Record<string, unknown>;
    if (Object.keys(p).some(k => !['brand_tagline','business_model'].includes(k))) return json({ error: 'Store domain, currency and market identity are locked. Only tagline and business model can be edited here.' }, 400);
    if (p.brand_tagline !== undefined && (typeof p.brand_tagline !== 'string' || p.brand_tagline.trim().length < 3 || p.brand_tagline.length > 100)) return json({ error: 'Tagline must contain 3 to 100 characters.' }, 400);
    if (p.business_model !== undefined && !['dropshipping','marketplace','hybrid'].includes(String(p.business_model))) return json({ error: 'Choose a supported business model.' }, 400);
    next = p;
  } else {
    const p = value as Record<string, unknown>;
    const allowed = ['dashboard','email','sms','events'];
    if (Object.keys(p).some(k => !allowed.includes(k))) return json({ error: 'Unsupported notification preference.' }, 400);
    for (const k of ['dashboard','email','sms']) if (p[k] !== undefined && typeof p[k] !== 'boolean') return json({ error: 'Notification channels must be boolean values.' }, 400);
    if (p.events !== undefined) {
      if (!p.events || typeof p.events !== 'object' || Array.isArray(p.events) || Object.keys(p.events as object).some(k => !Object.hasOwn(DEFAULT_PREFS.events,k)) || Object.values(p.events as Record<string,unknown>).some(v => typeof v !== 'boolean')) return json({ error: 'Invalid notification event preferences.' }, 400);
    }
    if (p.email === true && (!(await runtimeEnv('RESEND_API_KEY')) || !(await runtimeEnv('RESEND_FROM_EMAIL')) || (await runtimeEnv('RESEND_DOMAIN_VERIFIED')) !== 'true' || (await runtimeEnv('EMAIL_NOTIFICATION_DISPATCHER_READY')) !== 'true')) return json({ error: 'Email delivery remains disabled until the Resend domain is verified, sender credentials are configured and the notification dispatcher has passed its delivery tests.' }, 409);
    if (p.sms === true && (!(await runtimeEnv('SMS_PROVIDER_API_KEY')) || !(await runtimeEnv('SMS_FROM_NUMBER')) || (await runtimeEnv('SMS_NOTIFICATION_DISPATCHER_READY')) !== 'true')) return json({ error: 'SMS delivery remains disabled until an SMS provider, verified sender number and tested notification dispatcher are configured.' }, 409);
    next = { ...DEFAULT_PREFS, ...p, events: { ...DEFAULT_PREFS.events, ...((p.events ?? {}) as Record<string, boolean>) } };
  }

  const { data: old, error: readError } = await auth.supabase.from('store_settings').select('setting_value').eq('setting_key', key).maybeSingle();
  if (readError) return json({ error: 'Could not read the current setting value.' }, 503);
  const previous = old?.setting_value ?? (key === 'notification_preferences' ? DEFAULT_PREFS : {});
  if (key === 'store_profile') next = { ...(previous as Record<string, unknown>), ...next };
  else next = { ...DEFAULT_PREFS, ...(previous as Record<string, unknown>), ...next, events: { ...DEFAULT_PREFS.events, ...((previous as any).events ?? {}), ...((next as any).events ?? {}) } };
  const { error: saveError } = await auth.supabase.from('store_settings').upsert({ setting_key: key, setting_value: next, updated_at: new Date().toISOString() }, { onConflict: 'setting_key' });
  if (saveError) return json({ error: 'Settings update failed.' }, 503);
  const audit = await auth.supabase.from('audit_events').insert({
    actor_id: auth.user.id, action: 'admin.settings.updated', resource_type: 'store_setting', resource_id: String(key),
    outcome: 'success', details: { changed_keys: Object.keys(next), previous_value: previous, new_value: next },
  });
  if (audit.error) {
    const rollback = await auth.supabase.from('store_settings').upsert({ setting_key: key, setting_value: previous, updated_at: new Date().toISOString() }, { onConflict: 'setting_key' });
    return json({ error: rollback.error ? 'Audit logging failed and automatic rollback also failed. Freeze further settings changes and review the database immediately.' : 'Audit logging failed. The settings change was rolled back.' }, 503);
  }
  return json({ message: 'Settings saved and audit event recorded.', settingKey: key, settingValue: next });
}
