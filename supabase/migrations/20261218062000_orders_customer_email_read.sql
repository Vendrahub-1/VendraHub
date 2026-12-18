drop policy if exists orders_customer_email_read on public.orders;
create policy orders_customer_email_read
on public.orders
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (
    customer_email is not null
    and lower(customer_email) = lower((select auth.jwt() ->> 'email'))
  )
);
