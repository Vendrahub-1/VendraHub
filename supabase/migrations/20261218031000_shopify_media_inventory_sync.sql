-- Persist Shopify product media, variant stock and location-level inventory.
alter table public.product_variants
  add column if not exists inventory_quantity integer,
  add column if not exists available_for_sale boolean;

alter table public.product_images
  add column if not exists shopify_media_gid text;

create unique index if not exists product_images_shopify_media_gid_uidx
  on public.product_images (shopify_media_gid)
  where shopify_media_gid is not null;

alter table public.inventory_locations
  add column if not exists shopify_location_gid text;

create unique index if not exists inventory_locations_shopify_location_gid_uidx
  on public.inventory_locations (shopify_location_gid)
  where shopify_location_gid is not null;
