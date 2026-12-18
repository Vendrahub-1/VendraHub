alter table public.shopify_fulfillments
  add column if not exists delivered_at timestamptz,
  add column if not exists in_transit_at timestamptz,
  add column if not exists estimated_delivery_at timestamptz;