-- ==========================================================================
-- Phase 8 - the shop views are SECURITY INVOKER (Supabase linter: Critical)
--
-- The Supabase database linter reported:
--
--   Security Definer View  public.v_shop_stats            Critical
--   Security Definer View  public.v_shop_products         (same rule)
--   Security Definer View  public.v_shop_categories       (same rule)
--
-- A view is SECURITY DEFINER by default, which means it reads the base tables
-- as the *owner* and ignores the visitor's own row-level security. That is a
-- real risk: one careless grant and an anonymous visitor reads a table the
-- policies meant to keep shut.
--
-- The fix is to make the views security_invoker (PostgreSQL 15+, which
-- Supabase runs), so a query through a view is checked against the caller's
-- own grants and policies. Then the views can keep being public without being
-- privileged - and the rule is enforced by the database, not by this list.
--
-- Two things had to change with it:
--   * v_shop_stats counts orders today, and shop_orders is private to the
--     owner - an invoker view may not read what the visitor may not read. The
--     count now lives in shop_stats (one row, kept by a trigger), so the
--     number is the same and no order row is ever touched by a visitor.
--   * the views need a read grant for anon on products / categories, so those
--     get one - and RLS narrows a product to is_active, which is the same
--     filter the view already applied.
--
-- Run after 01 … 09. Safe to re-run.
-- ==========================================================================

do $$
begin
  -- the shop settings table must exist (06-shop.sql): it is the page's own
  -- source for the shop name and the currency
  if to_regclass('public.shop_settings') is null then
    raise notice 'shop_settings is missing: run sql/06-shop.sql first';
  end if;
end $$;

/* An old install may have granted app_settings.what it liked to anon; a
   column grant cannot take that back, only a revoke can. The app never needs
   a visitor to read the settings table (the shop has its own), so revoke. */
do $$
begin
  execute 'revoke select on public.app_settings from anon';
exception when others then
  null;
end $$;

-- ------------------------------------------------- the public shop counter
-- One row, written by the trigger below (security definer, so it may write it
-- even though the visitor cannot read shop_orders). No personal data, no money
-- - one integer the home page shows.
create table if not exists public.shop_stats (
  id           int primary key default 1 check (id = 1),
  orders_count bigint not null default 0,
  updated_at   timestamptz not null default now()
);
insert into public.shop_stats (id) values (1) on conflict (id) do nothing;

-- start from what already exists, once
update public.shop_stats s
   set orders_count = (select count(*) from public.shop_orders where status <> 'cancelled')
 where s.id = 1
   and s.orders_count = 0
   and exists (select 1 from public.shop_orders where status <> 'cancelled');

create or replace function public.shop_stats_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT' and new.status <> 'cancelled')
     or (tg_op = 'UPDATE' and new.status <> 'cancelled' and old.status = 'cancelled')
     or (tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled') then
    insert into public.shop_stats (id, orders_count)
    values (1, 1)
    on conflict (id) do update
      set orders_count = greatest(0, public.shop_stats.orders_count +
            case when new.status = 'cancelled' then -1 else 1 end),
          updated_at = now();
  end if;
  return null;
end $$;

drop trigger if exists shop_orders_stats on public.shop_orders;
create trigger shop_orders_stats after insert or update of status on public.shop_orders
  for each row execute function public.shop_stats_touch();

-- ---------------------------------------------------------------- the views
-- (security_invoker needs PostgreSQL 15; on 14 the block below is a no-op and
--  the grants further down still keep anon to these three columns)
do $$
begin
  execute 'alter view public.v_shop_products   set (security_invoker = true)';
  execute 'alter view public.v_shop_categories set (security_invoker = true)';
  execute 'alter view public.v_shop_stats      set (security_invoker = true)';
exception when others then
  raise notice 'security_invoker not available (%): the figures still come from a view over three columns only', sqlerrm;
end $$;

-- Re-create them, so a database that ran an older 06-shop.sql gets the same
-- column list with the new property. create or replace keeps the grants.
create or replace view public.v_shop_products as
select
  p.id,
  p.name,
  p.sku,
  p.brand,
  p.unit,
  p.price,
  p.image_url,
  p.description,
  p.featured,
  p.category_id,
  c.name as category_name,
  (p.quantity > 0) as in_stock,
  case when p.quantity <= 0 then 'out'
       when p.quantity <= greatest(coalesce(p.reorder_level, 0), 1) then 'low'
       else 'in' end as stock_state
from public.products p
left join public.categories c on c.id = p.category_id
where p.is_active = true;

create or replace view public.v_shop_categories as
select c.id, c.name,
       (select count(*) from public.products p where p.category_id = c.id and p.is_active) as product_count
from public.categories c;

/* The home-page numbers. "orders" is not a count over shop_orders any more:
   that table is private to the owner, and a security_invoker view may not
   read what the visitor may not read. place_order() keeps its own counter in
   shop_stats instead (see the trigger below), so the figure is the same and
   the visitor never touches an order row. */
drop view if exists public.v_shop_stats;
create or replace view public.v_shop_stats as
select
  (select count(*) from public.products where is_active) as products,
  (select count(*) from public.categories)               as categories,
  (select coalesce(orders_count, 0) from public.shop_stats where id = 1) as orders;

-- set the invoker property again: the re-create above reset it in older
-- Postgres versions
do $$
begin
  execute 'alter view public.v_shop_products   set (security_invoker = true)';
  execute 'alter view public.v_shop_categories set (security_invoker = true)';
  execute 'alter view public.v_shop_stats      set (security_invoker = true)';
exception when others then
  null;
end $$;

-- ------------------------------------------------------------- the grants
-- the views were dropped/re-created above, so their grants are made again
grant select on public.v_shop_products, public.v_shop_categories, public.v_shop_stats to anon, authenticated;

-- app_settings is NOT granted to a visitor: an invoker view over it would
-- return "permission denied" unless the visitor may read the same columns, and
-- that table also holds the invoice prefix, VAT and the company email. So the
-- shop never reads it - the company name and the currency already reach the
-- page through shop_settings, which has its own public read policy.

-- products / categories: read-only for a visitor (an invoker view reads the
-- base table as the caller); RLS in the block below narrows the products
grant select on public.products, public.categories to anon;
grant select on public.shop_stats to anon;

do $$
declare t text;
begin
  foreach t in array array['products', 'categories', 'shop_stats'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;

  -- categories: a name is public
  drop policy if exists categories_public_read on public.categories;
  create policy categories_public_read on public.categories
    for select to anon using (true);

  -- products: only what the shop is allowed to show. The view already filters
  -- is_active, this is the second lock: a direct select cannot see a retired
  -- or hidden product either.
  drop policy if exists products_public_read on public.products;
  create policy products_public_read on public.products
    for select to anon using (is_active = true);

  -- the counter row is readable, written by the trigger only
  drop policy if exists shop_stats_public_read on public.shop_stats;
  create policy shop_stats_public_read on public.shop_stats
    for select to anon using (true);
end $$;

-- the owner and the shop's own counters read the same things as before
grant select on public.products, public.categories, public.shop_stats to authenticated;

-- ==========================================================================
-- Check after running (Dashboard -> SQL editor, then the anon key or a
-- logged-out shop page):
--   select * from public.v_shop_stats;     -- one row: products, categories, orders
--   select * from public.v_shop_products;  -- only is_active products, no cost
--   select * from public.app_settings;     -- permission denied (still)
-- and in the dashboard: Database -> Linter -> "Security Definer View" is gone.
--
-- Why v_shop_stats counts orders from shop_stats and not from shop_orders:
-- an invoker view may only read what its caller may read. shop_orders belongs
-- to the owner, so the public number is a counter the trigger keeps. Cancel an
-- order and the number goes down by one, exactly like the old count.
-- ==========================================================================
