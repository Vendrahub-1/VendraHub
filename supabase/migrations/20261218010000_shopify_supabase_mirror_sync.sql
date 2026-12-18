-- Keep Supabase as the durable VendraHub commerce mirror for Shopify-managed records.
alter table public.products
  add column if not exists shopify_payload jsonb;

alter table public.product_variants
  add column if not exists shopify_payload jsonb;

alter table public.orders
  add column if not exists shopify_payload jsonb;

create table if not exists public.shopify_customers (
  id uuid primary key default gen_random_uuid(),
  shopify_customer_gid text not null unique,
  display_name text,
  first_name text,
  last_name text,
  email text,
  phone text,
  number_of_orders integer not null default 0,
  amount_spent numeric(14,2) not null default 0,
  currency text,
  customer_state text,
  shopify_created_at timestamptz,
  shopify_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  shopify_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shopify_customers_email_idx
  on public.shopify_customers (lower(email));

alter table public.shopify_customers enable row level security;

drop policy if exists shopify_customers_admin_access on public.shopify_customers;
create policy shopify_customers_admin_access
  on public.shopify_customers
  for all
  to authenticated
  using (private.has_admin_permission('customers.manage'))
  with check (private.has_admin_permission('customers.manage'));

grant select, insert, update on public.shopify_customers to authenticated;
