-- ==========================================================================
-- Phase 10 - "I sold 1 item, but 2 pieces left the stock"
--
-- What it is: for a sale whose invoice says quantity 1, TWO units left the
-- shelf. The invoice is right (sale_items.qty = 1); the stock is wrong because
-- that sale has more than one OUT movement for the product - a page that wrote
-- the movement itself and then let save_sale() write it again, an older app
-- copy, or a hand edit. The trigger in sql/02-stock-trigger.sql applies every
-- movement it is given, so two movements = two units.
--
-- The invoice is the truth: a sale's OUT movements must add up to exactly the
-- quantity its invoice line sold. This file
--
--   1. shows the sales that move more than they sold or less  (read-only)
--   2. rebuilds ONLY those sales from their invoice lines     (repair)
--
-- like repost_sale_stock() in 02-stock-trigger.sql, but it looks for the
-- double movement - the reported symptom - and it leaves every correct sale
-- untouched. Running it twice changes nothing.
--
--   select * from public.stock_mismatch_report();        -- look (no writes)
--   select * from public.fix_double_sale_stock();       -- repair
--   select * from public.fix_double_sale_stock(41);     -- just that sale
--
-- The same two buttons are in Settings -> Database ("Stock from the invoices").
-- Run after 02-stock-trigger.sql and 03-functions.sql.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- Look: every invoice line whose stock movements do not add up to what the
-- invoice sold. `moved` is what the movements carry (2), `sold` is the truth
-- on the invoice (1), and `extra` is the difference that has to go.
-- --------------------------------------------------------------------------
create or replace function public.stock_mismatch_report(p_sale_id bigint default null)
returns table (
  sale_id      bigint,
  invoice_no   text,
  product_id   bigint,
  name         text,
  sold         numeric,     -- what the invoice line says (the truth)
  moved        numeric,     -- what the movements took off the shelf
  extra        numeric,     -- moved - sold: the units that left and were not sold
  movements    integer,     -- how many OUT rows that sale has for the product
  stock_now    numeric
)
language sql
security definer
set search_path = public
as $$
  select s.id,
         s.invoice_no,
         i.product_id,
         p.name,
         sum(i.qty)                        as sold,
         coalesce(m.qty, 0)                as moved,
         coalesce(m.qty, 0) - sum(i.qty)   as extra,
         coalesce(m.n, 0)::int             as movements,
         p.quantity
    from public.sale_items i
    join public.sales s on s.id = i.sale_id
    join public.products p on p.id = i.product_id
    left join lateral (
      select sum(x.qty) as qty, count(*) as n
        from public.stock_movements x
       where x.reference_type = 'sale'
         and x.reference_id = s.id
         and x.type = 'OUT'
         and x.product_id = i.product_id
    ) m on true
   where i.product_id is not null
     and i.qty > 0
     and (p_sale_id is null or i.sale_id = p_sale_id)
   group by s.id, s.invoice_no, i.product_id, p.name, m.qty, m.n, p.quantity
  having coalesce(m.qty, 0) <> sum(i.qty)
   order by s.id, i.product_id;
$$;

grant execute on function public.stock_mismatch_report(bigint) to authenticated;

-- --------------------------------------------------------------------------
-- Repair: rebuild the movements of the sales the report names - and only
-- those - from their invoice lines. The stock trigger rolls the old, wrong
-- movement back out of the product and applies the right one, so the product
-- ends up one unit lighter per unit actually sold.
--
-- It returns one row per invoice line it touched, with the stock before and
-- after, so the change is visible: 10 -> 9 is a sale of 1 that had taken 2.
-- --------------------------------------------------------------------------
create or replace function public.fix_double_sale_stock(p_sale_id bigint default null)
returns table (
  sale_id      bigint,
  invoice_no   text,
  product_id   bigint,
  name         text,
  sold         numeric,
  moved_before numeric,
  stock_before numeric,
  stock_now    numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sales bigint[];
begin
  -- the invoice lines that need it, exactly as the report names them
  create temporary table if not exists _fix_rows (
    sale_id bigint, invoice_no text, product_id bigint, name text,
    sold numeric, moved_before numeric, stock_before numeric
  ) on commit drop;
  truncate _fix_rows;
  insert into _fix_rows
  select r.sale_id, r.invoice_no, r.product_id, r.name, r.sold, r.moved, r.stock_now
    from public.stock_mismatch_report(p_sale_id) r;

  select array_agg(distinct f.sale_id) into v_sales from _fix_rows f;
  if v_sales is null then
    return;                                    -- every sale already agrees
  end if;

  -- 1. the movements of these sales are the wrong part: drop them (the trigger
  --    rolls their effect back out of the product)
  delete from public.stock_movements m
   where m.reference_type = 'sale'
     and m.reference_id = any (v_sales);

  -- 2. write them again, one OUT for exactly what each invoice line sold
  insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id)
  select i.product_id, 'OUT', i.qty, 'Sale ' || s.invoice_no, 'sale', s.id
    from public.sale_items i
    join public.sales s on s.id = i.sale_id
   where i.product_id is not null
     and i.qty > 0
     and i.sale_id = any (v_sales);

  -- 3. what happened, one row per line that changed
  return query
    select f.sale_id, f.invoice_no, f.product_id, f.name, f.sold, f.moved_before,
           f.stock_before, p.quantity
      from _fix_rows f
      join public.products p on p.id = f.product_id
     order by f.sale_id, f.product_id;
end $$;

grant execute on function public.fix_double_sale_stock(bigint) to authenticated;

-- --------------------------------------------------------------------------
-- The one-line answer to "is my stock right?": how many invoice lines have
-- movements that do not match. Zero is what a healthy database says. The
-- Settings -> Database card shows this number instead of guessing.
-- --------------------------------------------------------------------------
create or replace function public.stock_mismatch_count()
returns integer
language sql
security definer
set search_path = public
as $$
  select count(*)::int from public.stock_mismatch_report();
$$;

grant execute on function public.stock_mismatch_count() to authenticated;
