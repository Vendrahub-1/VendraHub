-- Replace the legacy partial unique index with a full unique index.
-- The Shopify order-item upsert uses ON CONFLICT (shopify_line_item_gid),
-- which cannot infer a partial unique index without a matching predicate.
drop index if exists public.order_items_shopify_line_item_gid_key;
create unique index order_items_shopify_line_item_gid_key
  on public.order_items (shopify_line_item_gid);
