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
begin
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

  return v_fixed;
end $$;

grant execute on function public.fix_legacy_movements() to authenticated;
