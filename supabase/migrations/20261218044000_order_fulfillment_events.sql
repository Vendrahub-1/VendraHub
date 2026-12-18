create table if not exists public.order_fulfillment_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);
create index if not exists order_fulfillment_events_order_id_idx
  on public.order_fulfillment_events(order_id, received_at desc);
alter table public.order_fulfillment_events enable row level security;
revoke all on public.order_fulfillment_events from anon, authenticated;
grant select, insert, update, delete on public.order_fulfillment_events to authenticated;
grant all on public.order_fulfillment_events to service_role;
drop policy if exists order_fulfillment_events_admin_access on public.order_fulfillment_events;
create policy order_fulfillment_events_admin_access
  on public.order_fulfillment_events
  for all to authenticated
  using (private.has_admin_permission('orders.manage'))
  with check (private.has_admin_permission('orders.manage'));