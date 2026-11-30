import { NextRequest } from 'next/server';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  const [notifications, alerts] = await Promise.all([
    auth.supabase.from('admin_notifications').select('id,title,body,severity,read_at,created_at').order('created_at', { ascending: false }).limit(50),
    auth.supabase.from('system_alerts').select('id,source,severity,message,details,resolved_at,created_at').order('created_at', { ascending: false }).limit(50),
  ]);
  if (notifications.error || alerts.error) return json({ error: 'Admin notifications could not be loaded.' }, 503);
  return json({ notifications: notifications.data ?? [], alerts: alerts.data ?? [] });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Valid JSON is required.' }, 400); }
  const id = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).id : null;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Valid notification ID is required.' }, 400);
  const { data, error } = await auth.supabase.from('admin_notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null).select('id').maybeSingle();
  if (error) return json({ error: 'Notification could not be marked as read.' }, 503);
  if (!data) return json({ message: 'Notification was already read or no longer exists.' });
  const audit = await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: 'admin.notification.read', resource_type: 'admin_notification', resource_id: id, outcome: 'success', details: {} });
  if (audit.error) return json({ error: 'Notification was marked read, but its audit event could not be saved.' }, 503);
  return json({ message: 'Notification marked as read.' });
}
