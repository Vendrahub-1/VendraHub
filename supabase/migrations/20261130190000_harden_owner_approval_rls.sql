-- Explicitly exclude Supabase anonymous Auth users from owner-only approval and stock-control policies.
drop policy if exists ai_approval_owner_insert on public.ai_approval_requests;
create policy ai_approval_owner_insert on public.ai_approval_requests
  for insert to authenticated
  with check (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and requested_by = (select auth.uid())
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists ai_approval_owner_select on public.ai_approval_requests;
create policy ai_approval_owner_select on public.ai_approval_requests
  for select to authenticated
  using (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists ai_approval_owner_update on public.ai_approval_requests;
create policy ai_approval_owner_update on public.ai_approval_requests
  for update to authenticated
  using (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  )
  with check (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists inventory_stock_controls_owner_delete on public.inventory_stock_controls;
create policy inventory_stock_controls_owner_delete on public.inventory_stock_controls
  for delete to authenticated
  using (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists inventory_stock_controls_owner_insert on public.inventory_stock_controls;
create policy inventory_stock_controls_owner_insert on public.inventory_stock_controls
  for insert to authenticated
  with check (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists inventory_stock_controls_owner_select on public.inventory_stock_controls;
create policy inventory_stock_controls_owner_select on public.inventory_stock_controls
  for select to authenticated
  using (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );

drop policy if exists inventory_stock_controls_owner_update on public.inventory_stock_controls;
create policy inventory_stock_controls_owner_update on public.inventory_stock_controls
  for update to authenticated
  using (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  )
  with check (
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and updated_by = (select auth.uid())
    and lower((select auth.jwt() ->> 'email')) = 'vendrahub@hotmail.com'
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );
