-- Persist Shopify product media and aggregate variant inventory.
alter table public.product_variants
  add column if not exists inventory_quantity integer,
  add column if not exists available_for_sale boolean;

alter table public.product_images
  add column if not exists shopify_media_gid text;

create unique index if not exists product_images_shopify_media_gid_uidx
  on public.product_images (shopify_media_gid)
  where shopify_media_gid is not null;
