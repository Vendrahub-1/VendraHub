-- Fresh-database prerequisites for the sequential Supabase migrations.
create schema if not exists private;

create table if not exists public.admin_allowlist (
  email text primary key,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  staff_status text not null default 'active' check (staff_status in ('active','inactive','suspended')),
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_role_assignments (
  user_id uuid not null references auth.users(id) on delete cascade,
  role_code text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role_code)
);

create table if not exists public.admin_role_permissions (
  role_code text not null,
  permission_code text not null,
  created_at timestamptz not null default now(),
  primary key (role_code, permission_code)
);

create table if not exists public.customers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  first_name text,
  last_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customer_role_assignments (
  user_id uuid not null references auth.users(id) on delete cascade,
  role_code text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role_code)
);

create table if not exists public.inventory_stock_controls (
  id uuid primary key default gen_random_uuid(),
  variant_gid text not null,
  location_gid text not null default 'all',
  reorder_point integer not null default 0 check (reorder_point between 0 and 1000000000),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (variant_gid, location_gid)
);

alter table public.profiles add column if not exists email text;
alter table public.admin_allowlist alter column email set not null;
