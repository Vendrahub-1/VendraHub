grant select, insert, update, delete on public.shopify_fulfillments to authenticated;
create policy "shopify_fulfillments_admin_access"
  on public.shopify_fulfillments
  for all
  to authenticated
  using (private.has_admin_permission('orders.manage'))
  with check (private.has_admin_permission('orders.manage'));