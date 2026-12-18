alter table public.products
  add column if not exists markup_percent numeric(5,2) not null default 30.00;

alter table public.products
  drop constraint if exists products_markup_percent_range;

alter table public.products
  add constraint products_markup_percent_range
  check (markup_percent >= 30.00 and markup_percent <= 40.00);
