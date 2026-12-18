create index if not exists order_fulfillment_events_order_id_idx
  on public.order_fulfillment_events(order_id, created_at desc);
grant select, insert, update, delete on public.order_fulfillment_events to authenticated;
grant all on public.order_fulfillment_events to service_role;