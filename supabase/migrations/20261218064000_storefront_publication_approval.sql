alter table public.products
  add column if not exists storefront_published boolean not null default false;

drop policy if exists products_public_read on public.products;
create policy products_public_read on public.products
for select to anon, authenticated
using ((status = 'active' and storefront_published = true) or private.is_admin());

drop policy if exists variants_public_read on public.product_variants;
create policy variants_public_read on public.product_variants
for select to anon, authenticated
using (
  exists (
    select 1 from public.products p
    where p.id = product_variants.product_id
      and p.status = 'active'
      and p.storefront_published = true
  )
  or private.is_admin()
);

drop policy if exists images_public_read on public.product_images;
create policy images_public_read on public.product_images
for select to anon, authenticated
using (
  exists (
    select 1 from public.products p
    where p.id = product_images.product_id
      and p.status = 'active'
      and p.storefront_published = true
  )
  or private.is_admin()
);
