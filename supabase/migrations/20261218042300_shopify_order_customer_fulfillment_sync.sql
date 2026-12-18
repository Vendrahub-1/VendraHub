alter table public.orders
  add column if not exists shopify_customer_gid text,
  add column if not exists customer_email text;

create index if not exists orders_shopify_customer_gid_idx
  on public.orders (shopify_customer_gid);

create table if not exists public.shopify_fulfillments (
  id uuid primary key default gen_random_uuid(),
  shopify_fulfillment_gid text not null unique,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text,
  tracking_info jsonb not null default '[]'::jsonb,
  line_items jsonb not null default '[]'::jsonb,
  shopify_payload jsonb not null default '{}'::jsonb,
  shopify_created_at timestamptz,
  shopify_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shopify_fulfillments_order_id_idx
  on public.shopify_fulfillments (order_id);
create index if not exists shopify_fulfillments_status_idx
  on public.shopify_fulfillments (status);

alter table public.shopify_fulfillments enable row level security;
revoke all on public.shopify_fulfillments from anon, authenticated;
grant all on public.shopify_fulfillments to service_role;