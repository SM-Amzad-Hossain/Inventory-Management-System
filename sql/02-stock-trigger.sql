-- ==========================================================================
-- Stock side-effects
-- Every stock_movements row keeps products.quantity in sync, so the app never
-- has to "remember" to update the quantity itself.
--   INSERT movement  -> quantity +/- qty
--   DELETE movement  -> the change is rolled back
--   UPDATE movement  -> old change rolled back, new change applied
-- Run after 01-schema.sql. Safe to re-run.
-- ==========================================================================

create or replace function public.apply_stock_movement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delta numeric(14,2);
  -- The quantity a product moves by. Anything else on the movement row is a
  -- note, never a second number: a sale of 1 moves 1, whatever else the row or
  -- the product carries. Kept in one place so every path (a sale, a purchase,
  -- Stock In/Out, a repair) is read the same way.
  v_qty   numeric(14,2);
  v_legacy boolean := exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'stock_movements'
                                 and column_name = 'quantity');
begin
  -- an older table also has `quantity`: keep it equal to qty, so its NOT NULL
  -- constraint can never reject a movement (the app only knows `qty`)
  if v_legacy and tg_op in ('INSERT', 'UPDATE') then
    if new.qty is not null and (to_jsonb(new) ->> 'quantity') is null then
      begin
        execute 'update public.stock_movements set quantity = $2 where id = $1'
          using new.id, new.qty;
      exception when others then
        null;  -- never lose the movement over the legacy column
      end;
    end if;
  end if;

  /* The rule, in one place: the signed move of a row is its own `qty`,
     positive for IN and negative for OUT. Nothing is scaled - the number on
     the movement is the number the product moves by, so a sale of 1 takes 1
     and a purchase of 12 adds 12. */
  if tg_op = 'INSERT' then
    v_qty := coalesce(new.qty, 0);
    v_delta := case when new.type = 'IN' then v_qty else -v_qty end;
    perform set_config('ims.stock_ok', '1', true);
    perform set_config('ims.stock_from', 'movement', true);
    update public.products
       set quantity = quantity + v_delta,
           updated_at = now()
     where id = new.product_id;
    perform set_config('ims.stock_ok', '', true);
    perform set_config('ims.stock_from', '', true);
    return new;

  elsif tg_op = 'DELETE' then
    v_qty := coalesce(old.qty, 0);
    v_delta := case when old.type = 'IN' then v_qty else -v_qty end;
    perform set_config('ims.stock_ok', '1', true);
    perform set_config('ims.stock_from', 'movement', true);
    update public.products
       set quantity = quantity - v_delta,
           updated_at = now()
     where id = old.product_id;
    perform set_config('ims.stock_ok', '', true);
    perform set_config('ims.stock_from', '', true);
    return old;

  elsif tg_op = 'UPDATE' then
    -- the product can change as well as the number: roll the old row back on
    -- the product it was written for, then apply the new one where it went
    v_qty := coalesce(old.qty, 0);
    v_delta := case when old.type = 'IN' then v_qty else -v_qty end;
    perform set_config('ims.stock_ok', '1', true);
    perform set_config('ims.stock_from', 'movement', true);
    update public.products
       set quantity = quantity - v_delta,
           updated_at = now()
     where id = old.product_id;
    v_qty := coalesce(new.qty, 0);
    v_delta := case when new.type = 'IN' then v_qty else -v_qty end;
    perform set_config('ims.stock_ok', '1', true);
    perform set_config('ims.stock_from', 'movement', true);
    update public.products
       set quantity = quantity + v_delta,
           updated_at = now()
     where id = new.product_id;
    perform set_config('ims.stock_ok', '', true);
    perform set_config('ims.stock_from', '', true);
    return new;
  end if;

  return null;
end $$;

drop trigger if exists stock_movements_apply on public.stock_movements;
create trigger stock_movements_apply
  after insert or update or delete on public.stock_movements
  for each row execute function public.apply_stock_movement();

-- --------------------------------------------------------------------------
-- The stock belongs to the movement log, and nobody else may write it.
--
-- The trigger above keeps products.quantity in sync with stock_movements, so a
-- page (or a person in the Supabase table editor) that sets products.quantity
-- itself writes a number the next movement will contradict - and it leaves no
-- trace of how the number got there. That is how 26 became 24 with no sale
-- behind it: a write that skipped the log.
--
-- From now on products.quantity may only change when the movement trigger is
-- the one changing it. Anything else - an app update, the table editor, a
-- hand-written SQL statement that does not say `set_config('ims.stock_ok')` -
-- is refused with a readable message, and the product keeps the quantity it
-- had. `recalc_all_stock()` and the repairs in this file set the flag, because
-- they rebuild the number from the movements.
--
--   update public.products set price = 30 where sku = 'P003';   -- fine
--   update public.products set quantity = 24 where sku = 'P003';-- refused
--
-- A deliberate correction goes through Stock In/Out (or add_stock_movement()),
-- which writes a movement: one number, one history, one explanation.
-- --------------------------------------------------------------------------
create or replace function public.products_quantity_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.quantity is distinct from old.quantity
     and coalesce(current_setting('ims.stock_ok', true), '') <> '1' then
    raise exception 'Stock changes through a movement, not by writing products.quantity (%: % -> %). Use Stock In / Stock Out (or public.add_stock_movement()), or run public.recalc_all_stock() to rebuild it from the movements.', new.name, old.quantity, new.quantity
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists products_quantity_guard on public.products;
create trigger products_quantity_guard before update on public.products
  for each row execute function public.products_quantity_guard();

-- --------------------------------------------------------------------------
-- When the numbers were wrong: put one sale's stock right, from the sale itself
--
-- If a database already took 10 units for a sale of 1 (an older copy of the
-- trigger, or a hand-made one), the movement row carries the wrong number and
-- the product carries the result. repost_sale_stock() removes that sale's
-- movements and writes them again from sale_items - which holds exactly what
-- the customer bought - so the trigger rolls the wrong move back and applies
-- the right one. The opening stock is never touched: only the difference is
-- corrected, because only the movements are rewritten.
--
--   select * from public.repost_sale_stock();      -- every sale
--   select * from public.repost_sale_stock(41);    -- just sale 41
--
-- The report says sold (the invoice line), moved (what the movements carry now)
-- and the stock before and after, so a wrong row is visible, not guessed at.
-- Run sql/03-functions.sql too if save_sale() itself is an old copy.
-- --------------------------------------------------------------------------
create or replace function public.repost_sale_stock(p_sale_id bigint default null)
returns table (sale_id bigint, invoice_no text, product_id bigint, name text,
               sold numeric, moved numeric, stock_before numeric, stock_now numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_products bigint[];
begin
  -- the products this run is about
  select array_agg(distinct i.product_id)
    into v_products
    from public.sale_items i
   where i.product_id is not null
     and i.qty > 0
     and (p_sale_id is null or i.sale_id = p_sale_id);

  if v_products is null then
    return;                                    -- no such sale, nothing to do
  end if;

  create temporary table if not exists _repost_before
    (product_id bigint primary key, name text, quantity numeric) on commit drop;
  truncate _repost_before;
  insert into _repost_before (product_id, name, quantity)
  select p.id, p.name, p.quantity from public.products p where p.id = any (v_products);

  -- 1. the movements of these sales are the wrong part: drop them (the trigger
  --    rolls their effect back out of the product)
  delete from public.stock_movements m
   using public.sale_items i
   where m.reference_type = 'sale'
     and m.reference_id = i.sale_id
     and i.product_id is not null
     and (p_sale_id is null or i.sale_id = p_sale_id);

  -- 2. write them again, at the quantity the invoice sold (the trigger applies
  --    exactly that, one unit for one unit)
  insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id)
  select i.product_id, 'OUT', i.qty, 'Sale ' || s.invoice_no, 'sale', s.id
    from public.sale_items i
    join public.sales s on s.id = i.sale_id
   where i.product_id is not null
     and i.qty > 0
     and (p_sale_id is null or i.sale_id = p_sale_id);

  -- 3. the report: one row per invoice line, with the numbers on both sides
  return query
    select s.id, s.invoice_no, i.product_id, p.name, i.qty,
           coalesce((select sum(m.qty) from public.stock_movements m
                      where m.reference_type = 'sale' and m.reference_id = s.id
                        and m.type = 'OUT' and m.product_id = i.product_id), 0),
           coalesce((select b.quantity from _repost_before b where b.product_id = i.product_id), 0),
           p.quantity
      from public.sale_items i
      join public.sales s on s.id = i.sale_id
      join public.products p on p.id = i.product_id
     where i.product_id = any (v_products)
       and (p_sale_id is null or s.id = p_sale_id)
     order by s.id, i.id;
end $$;

grant execute on function public.repost_sale_stock(bigint) to authenticated;

-- The same numbers, read-only: what each invoice line sold, what its movement
-- carries, and where the stock stands. Nothing is written, so it is safe to
-- look before a repair (or after one, to see it worked).
create or replace function public.sale_stock_report(p_sale_id bigint default null)
returns table (sale_id bigint, invoice_no text, product_id bigint, name text,
               sold numeric, moved numeric, stock_now numeric)
language sql
security definer
set search_path = public
as $$
  select s.id, s.invoice_no, i.product_id, p.name, i.qty,
         coalesce((select sum(m.qty) from public.stock_movements m
                    where m.reference_type = 'sale' and m.reference_id = s.id
                      and m.type = 'OUT' and m.product_id = i.product_id), 0),
         p.quantity
    from public.sale_items i
    join public.sales s on s.id = i.sale_id
    join public.products p on p.id = i.product_id
   where p_sale_id is null or s.id = p_sale_id
   order by s.id, i.id;
$$;

grant execute on function public.sale_stock_report(bigint) to authenticated;

-- --------------------------------------------------------------------------
-- Recalculate every product quantity from its movement history.
-- Run this once if you already had data before installing the trigger, or any
-- time the numbers look out of sync:
--
--   select public.recalc_all_stock();
-- --------------------------------------------------------------------------
create or replace function public.recalc_all_stock()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('ims.stock_ok', '1', true);
  perform set_config('ims.stock_from', 'correct', true);
  update public.products p
     set quantity = coalesce((
           select sum(case when m.type = 'IN' then m.qty else -m.qty end)
             from public.stock_movements m
            where m.product_id = p.id), 0),
         updated_at = now();
  perform set_config('ims.stock_ok', '', true);
  perform set_config('ims.stock_from', '', true);
end $$;

grant execute on function public.recalc_all_stock() to authenticated;

-- --------------------------------------------------------------------------
-- What do the stock columns look like in THIS database?
-- Run it when a stock error does not make sense:
--
--   select * from public.stock_columns();
--
-- It lists every column of stock_movements and products that is about quantity
-- (qty, quantity, ...), so a column added by an older version - or one that is
-- NOT NULL without a default - is visible instead of guessed.
-- --------------------------------------------------------------------------
create or replace function public.stock_columns()
returns table (table_name text, column_name text, data_type text, is_nullable text, column_default text)
language sql
security definer
set search_path = public
as $$
  select c.table_name::text, c.column_name::text, c.data_type::text,
         c.is_nullable::text, c.column_default::text
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name in ('stock_movements', 'products', 'purchase_items', 'sale_items')
     and (c.column_name in ('qty', 'quantity', 'product_id', 'type')
          or c.column_name like '%quant%' or c.column_name like '%qty%')
   order by c.table_name, c.ordinal_position;
$$;
grant execute on function public.stock_columns() to authenticated;

-- Write one movement, filling any extra NOT NULL column this database has.
-- purchase.html -> save_purchase() uses this through the ordinary INSERT today;
-- the function is here so a broken install can be fixed without a new release:
--
--   select public.add_stock_movement(<product>, 'IN', <qty>, 'manual', null, null);
-- --------------------------------------------------------------------------
create or replace function public.add_stock_movement(
  p_product_id bigint,
  p_type       text,
  p_qty        numeric,
  p_note       text default null,
  p_ref_type   text default null,
  p_ref_id     bigint default null
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    bigint;
  v_extra text;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be greater than zero' using errcode = '22023';
  end if;
  if p_type not in ('IN', 'OUT') then
    raise exception 'Movement type must be IN or OUT' using errcode = '22023';
  end if;

  -- stock_move() (03-functions.sql) also fills a legacy NOT NULL `quantity`
  -- column, so this path cannot fail on an older table either
  if to_regprocedure('public.stock_move(bigint,text,numeric,text,text,bigint)') is not null then
    return public.stock_move(p_product_id, p_type, p_qty, p_note, p_ref_type, p_ref_id);
  end if;

  insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id, created_by)
  values (p_product_id, p_type, p_qty, p_note, p_ref_type, p_ref_id, auth.uid())
  returning id into v_id;
  return v_id;
exception when not_null_violation then
  -- a column this file does not know about (older schema, hand-made table):
  -- name it, so the message says what to fix instead of "null value in column"
  get stacked diagnostics v_extra = message_text;
  raise exception 'This database has an extra NOT NULL column on stock_movements: %. Run sql/01-schema.sql (it adds every column of the current schema) or give that column a default. Full message: %',
    coalesce((select string_agg(c.column_name, ', ') from information_schema.columns c
               where c.table_schema = 'public' and c.table_name = 'stock_movements'
                 and c.is_nullable = 'NO' and c.column_default is null
                 and c.column_name not in ('id', 'product_id', 'type', 'qty', 'created_at')), '?'),
    v_extra
    using errcode = '23502';
end $$;
grant execute on function public.add_stock_movement(bigint, text, numeric, text, text, bigint) to authenticated;

-- --------------------------------------------------------------------------
-- One-off cleanup, only matters if the upgrade added stock_movements.qty to an
-- old table: the rows that predate the column were filled with the temporary
-- DEFAULT 1. Switch them to the app's convention (qty always > 0) and, while we
-- are here, make sure no ancient row violates the CHECK.
--
--   select public.fix_legacy_movements();
-- --------------------------------------------------------------------------
create or replace function public.fix_legacy_movements()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fixed integer := 0;
begin
  update public.stock_movements
     set qty = 1
   where qty is null or qty <= 0;
  get diagnostics v_fixed = row_count;

  update public.stock_movements
     set type = 'IN'
   where type is null or type not in ('IN', 'OUT');

  -- an older table's own `quantity` column: same value as qty
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'stock_movements'
                and column_name = 'quantity') then
    execute 'update public.stock_movements set quantity = qty where quantity is null or quantity <> qty';
  end if;

  return v_fixed;
end $$;

grant execute on function public.fix_legacy_movements() to authenticated;

-- --------------------------------------------------------------------------
-- A stock CHECK that forbids 0 - the sale that empties the shelf fails with
--   new row for relation "products" violates check constraint "products_quantity_check"
-- An older table can have `check (quantity > 0)`: the trigger above takes the
-- quantity down to 0 (out of stock), 0 should be fine, and the app already
-- refuses to sell more than there is, so it never goes below 0. This relaxes
-- only the strict bound - `quantity > 0` becomes `quantity >= 0` and the
-- reversed `0 < quantity` becomes `0 <= quantity` - and keeps every other bound
-- of the same CHECK (e.g. `quantity < 1000`). Postgres prints the number as
-- `(0)::numeric`, `0` or `'0'::numeric`; all three are handled.
--
--   select public.relax_stock_check();   -- says what it changed
--
-- The call at the end of this file runs it once, so a database that re-runs
-- 02-stock-trigger.sql is repaired without touching 01.
-- --------------------------------------------------------------------------
-- Read-only twin of relax_stock_check(): what WOULD have to change. The
-- Settings -> DB health check uses this one, so simply opening Settings never
-- writes anything; the button there calls relax_stock_check().
create or replace function public.stock_check_report()
returns text[]                      -- e.g. {products_quantity_check: CHECK ((quantity > (0)::numeric))}
language sql
security definer
set search_path = public
as $$
  select coalesce(array_agg(c.conname || ': ' || pg_get_constraintdef(c.oid) order by c.conname), '{}')
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
   where n.nspname = 'public' and t.relname = 'products'
     and c.contype = 'c'
     and pg_get_constraintdef(c.oid) ilike '%quantity%'
     and (pg_get_constraintdef(c.oid) ~* 'quantity\s*>\s*\(?\s*(?:''0''|0(?:\.0+)?)'
          or pg_get_constraintdef(c.oid) ~* '\(?\s*(?:''0''|0(?:\.0+)?)\s*\)?\s*(?:::\s*[\w ]+)?\s*<\s*quantity');
$$;

grant execute on function public.stock_check_report() to authenticated;

create or replace function public.relax_stock_check()
returns text[]                      -- the constraints as they read now
language plpgsql
security definer
set search_path = public
as $$
declare
  v_con    record;
  v_before text;
  v_after  text;
  v_out    text[] := '{}';
begin
  for v_con in
    select c.conname, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'products'
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%quantity%'
  loop
    v_before := v_con.def;

    -- quantity > 0   ->   quantity >= 0
    v_after := regexp_replace(
      v_before,
      '(quantity\s*)>\s*\(?\s*(?:''0''|0(?:\.0+)?)\s*\)?\s*(?:::\s*[\w ]+(?:\(\s*\d+\s*,\s*\d+\s*\))?)?',
      '\1>= 0', 'gi');
    -- 0 < quantity   ->   0 <= quantity
    v_after := regexp_replace(
      v_after,
      '\(?\s*(?:''0''|0(?:\.0+)?)\s*\)?\s*(?:::\s*[\w ]+(?:\(\s*\d+\s*,\s*\d+\s*\))?)?\s*<\s*(quantity)',
      '0 <= \1', 'gi');

    if v_after is distinct from v_before
       and not exists (select 1 from public.products where quantity < 0) then
      execute format('alter table public.products drop constraint %I', v_con.conname);
      execute format('alter table public.products add constraint %I %s', v_con.conname, v_after);
      -- reading it back from the catalogue shows the real, final expression
      v_after := (select pg_get_constraintdef(c.oid) from pg_constraint c
                   where c.conrelid = 'public.products'::regclass and c.conname = v_con.conname);
      raise notice 'products.% now reads %', v_con.conname, v_after;
      v_out := v_out || (v_con.conname || ': ' || coalesce(v_after, '?'));
    end if;
  end loop;

  return v_out;
end $$;

grant execute on function public.relax_stock_check() to authenticated;

-- a stock row below 0 can only come from an old bug (the app refuses to sell
-- more than there is): report it instead of silently changing numbers
create or replace function public.negative_stock()
returns table (product_id bigint, name text, quantity numeric)
language sql
security definer
set search_path = public
as $$
  select p.id, p.name, p.quantity from public.products p where p.quantity < 0 order by p.quantity, p.name;
$$;

grant execute on function public.negative_stock() to authenticated;

-- Repair on the spot: the file that installs the trigger is also the file that
-- keeps the CHECK from rejecting the trigger's own work.
do $$
declare
  v_changed text[] := public.relax_stock_check();
begin
  if array_length(v_changed, 1) is not null then
    raise notice 'stock CHECK relaxed so 0 (out of stock) is allowed: %', array_to_string(v_changed, ', ');
  end if;

  -- Legacy databases still carry a `quantity` column on stock_movements with
  -- NOT NULL / CHECK (quantity > 0) and DEFAULT 0. Fill it BEFORE the CHECK
  -- runs (an AFTER trigger is too late once DEFAULT 0 hits the CHECK).
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'stock_movements'
       and column_name = 'quantity'
  ) then
    execute $fn$
      create or replace function public.sync_legacy_movement_quantity()
      returns trigger
      language plpgsql
      security definer
      set search_path = public
      as $trig$
      begin
        if new.qty is not null then
          new.quantity := new.qty;
        end if;
        return new;
      end $trig$
    $fn$;
    execute 'drop trigger if exists stock_movements_zz_legacy_qty on public.stock_movements';
    execute 'create trigger stock_movements_zz_legacy_qty before insert or update on public.stock_movements for each row execute function public.sync_legacy_movement_quantity()';
  end if;
end $$;
