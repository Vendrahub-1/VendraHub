alter table public.order_items
  add column if not exists shopify_line_item_gid text;

create unique index if not exists order_items_shopify_line_item_gid_key
  on public.order_items (shopify_line_item_gid)
  where shopify_line_item_gid is not null;

drop policy if exists orders_admin_insert on public.orders;
create policy orders_admin_insert
  on public.orders for insert to authenticated
  with check ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')));

drop policy if exists orders_admin_update on public.orders;
create policy orders_admin_update
  on public.orders for update to authenticated
  using ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')))
  with check ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')));

drop policy if exists order_items_admin_insert on public.order_items;
create policy order_items_admin_insert
  on public.order_items for insert to authenticated
  with check (
    exists (
      select 1 from public.orders o where o.id = order_items.order_id
      and ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')))
    )
  );

drop policy if exists order_items_admin_update on public.order_items;
create policy order_items_admin_update
  on public.order_items for update to authenticated
  using (
    exists (
      select 1 from public.orders o where o.id = order_items.order_id
      and ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')))
    )
  )
  with check (
    exists (
      select 1 from public.orders o where o.id = order_items.order_id
      and ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')))
    )
  );
