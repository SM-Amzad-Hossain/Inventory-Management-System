-- ==========================================================================
-- Phase 9 - live pages: Supabase Realtime on the tables the app reads
--
-- The dashboard (and any page that asks with Shell.live()) draws once and then
-- redraws itself when a row it shows changes - no polling, no reload. That
-- needs two things, and this file is the second one:
--
--   1. Realtime switched on for the project
--      (Supabase -> Project Settings -> API -> Realtime: enabled, by default),
--   2. those tables in the `supabase_realtime` publication.
--
-- A table that is not in the publication simply never sends a change: the page
-- still works, it just keeps the one draw it made. So this file is safe to run
-- on a project where nothing changes, and it is safe to run twice.
--
-- Run once, after 01-schema.sql (and after 04/05 if those tables exist).
-- ==========================================================================

do $$
declare
  t text;
begin
  -- a database where Realtime was never set up has no publication yet
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  foreach t in array array[
    'products', 'categories', 'stock_movements',
    'customers', 'suppliers',
    'sales', 'sale_items', 'purchases', 'purchase_items', 'payments',
    'accounts', 'transactions', 'expenses', 'loans',
    'employees', 'attendance', 'leaves', 'payroll',
    'app_settings'
  ]
  loop
    -- only a table that is really there (a trimmed install may miss one)
    if exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = t and c.relkind = 'r'
    ) and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
      raise notice 'realtime: added public.%', t;
    end if;
  end loop;
end $$;

-- the client asks for the change payload only; the row itself is re-read with
-- the user's own permissions, so a payload is never a way around RLS.
alter table if exists public.products        replica identity default;
alter table if exists public.sales           replica identity default;
alter table if exists public.purchases       replica identity default;
alter table if exists public.customers       replica identity default;
alter table if exists public.suppliers       replica identity default;
alter table if exists public.employees       replica identity default;
alter table if exists public.attendance      replica identity default;
alter table if exists public.expenses        replica identity default;
alter table if exists public.stock_movements replica identity default;
