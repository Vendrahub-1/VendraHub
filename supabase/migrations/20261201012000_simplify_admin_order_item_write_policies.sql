drop policy if exists order_items_admin_insert on public.order_items;
create policy order_items_admin_insert
  on public.order_items for insert to authenticated
  with check ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')));

drop policy if exists order_items_admin_update on public.order_items;
create policy order_items_admin_update
  on public.order_items for update to authenticated
  using ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')))
  with check ((select private.is_admin()) or (select private.has_admin_permission('orders.manage')));
