-- Ensure admin helper functions explicitly reject anonymous Supabase Auth sessions.
-- Anonymous Auth users share the authenticated Postgres role; is_anonymous is the JWT discriminator.
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and (select auth.uid()) is not null
    and (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1
      from public.admin_role_assignments ara
      join public.admin_profiles ap
        on ap.user_id = ara.user_id
       and ap.staff_status = 'active'
      where ara.user_id = (select auth.uid())
    );
$function$;

create or replace function private.has_admin_permission(permission_name text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is false
    and (select auth.uid()) is not null
    and (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1
      from public.admin_role_assignments ara
      join public.admin_profiles ap
        on ap.user_id = ara.user_id
       and ap.staff_status = 'active'
      join public.admin_role_permissions arp
        on arp.role_code = ara.role_code
      where ara.user_id = (select auth.uid())
        and arp.permission_code = permission_name
    );
$function$;
