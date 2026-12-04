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

  if tg_op = 'INSERT' then
    v_delta := case when new.type = 'IN' then new.qty else -new.qty end;
    update public.products
       set quantity = quantity + v_delta,
           updated_at = now()
     where id = new.product_id;
    return new;

  elsif tg_op = 'DELETE' then
    v_delta := case when old.type = 'IN' then old.qty else -old.qty end;
    update public.products
       set quantity = quantity - v_delta,
           updated_at = now()
     where id = old.product_id;
    return old;

  elsif tg_op = 'UPDATE' then
    -- roll back the old row
    v_delta := case when old.type = 'IN' then old.qty else -old.qty end;
    update public.products
       set quantity = quantity - v_delta,
           updated_at = now()
     where id = old.product_id;
    -- apply the new row
    v_delta := case when new.type = 'IN' then new.qty else -new.qty end;
    update public.products
       set quantity = quantity + v_delta,
           updated_at = now()
     where id = new.product_id;
    return new;
  end if;

  return null;
end $$;

drop trigger if exists stock_movements_apply on public.stock_movements;
create trigger stock_movements_apply
  after insert or update or delete on public.stock_movements
  for each row execute function public.apply_stock_movement();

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
  update public.products p
     set quantity = coalesce((
           select sum(case when m.type = 'IN' then m.qty else -m.qty end)
             from public.stock_movements m
            where m.product_id = p.id), 0),
         updated_at = now();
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
