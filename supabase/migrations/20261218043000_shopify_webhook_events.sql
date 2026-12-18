create table if not exists public.shopify_webhook_events (
  webhook_id text primary key,
  topic text not null,
  shop_domain text not null,
  status text not null default 'processing' check (status in ('processing', 'processed', 'failed')),
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists shopify_webhook_events_status_received_idx
  on public.shopify_webhook_events (status, received_at desc);

alter table public.shopify_webhook_events enable row level security;
revoke all on public.shopify_webhook_events from anon, authenticated;
grant all on public.shopify_webhook_events to service_role;
