-- ==========================================================================
-- Phase 12 - "one sale, one stock out": make it impossible, not just repaired
--
-- sql/13 could REPAIR a sale whose movements add up to more than its invoice.
-- But if the database has another writer - a trigger on sale_items left by an
-- older install, a second copy of save_sale(), a page that inserted a movement
-- itself - the next sale doubles again. The repair would be a chore after
-- every invoice, which is not a fix.
--
-- This file makes the ledger say the same thing whatever writes it:
--
--   * a sale's OUT movement takes its quantity from the invoice line
--     (sale_items.qty) - a writer that sends 2 for a line that sold 1 is
--     corrected to 1, not obeyed;
--   * a sale has ONE OUT movement per product. A second one (from an old
--     trigger, a retried request, a hand-written insert) is cancelled, so the
--     stock cannot leave twice for one line. The same for a purchase's IN.
--
-- The trigger is idempotent and silent: it never fails a sale, it just keeps
-- one invoice line = one movement. Nothing has to be changed in the app.
--
--   select * from public.stock_ledger_report();    -- what the ledger says
--   select * from public.stock_triggers();         -- who else can write it
--
-- Run after sql/03-functions.sql (and 02 for the stock trigger).
-- ==========================================================================

-- --------------------------------------------------------------------------
-- One line, one movement: cancel the duplicate, correct the quantity.
-- --------------------------------------------------------------------------
create or replace function public.stock_movement_one_per_line()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line numeric(14,2);
begin
  if new.reference_type is null or new.reference_id is null then
    return new;                              -- a manual Stock In/Out: as typed
  end if;

  if new.reference_type = 'sale' and new.type = 'OUT' then
    select i.qty into v_line
      from public.sale_items i
     where i.sale_id = new.reference_id
       and i.product_id = new.product_id
     order by i.id
     limit 1;
    if v_line is null then
      return new;                            -- not a line of that invoice
    end if;
    new.qty := v_line;                       -- the invoice is the truth
    /* an update of the row itself keeps it; a new row for the same line does not */
    if exists (select 1 from public.stock_movements m
                where m.reference_type = 'sale'
                  and m.reference_id = new.reference_id
                  and m.product_id = new.product_id
                  and m.type = 'OUT'
                  and m.id is distinct from new.id) then
      return null;                           -- one sale line, one movement
    end if;
    return new;

  elsif new.reference_type = 'purchase' and new.type = 'IN' then
    select i.qty into v_line
      from public.purchase_items i
     where i.purchase_id = new.reference_id
       and i.product_id = new.product_id
     order by i.id
     limit 1;
    if v_line is null then
      return new;
    end if;
    new.qty := v_line;
    if exists (select 1 from public.stock_movements m
                where m.reference_type = 'purchase'
                  and m.reference_id = new.reference_id
                  and m.product_id = new.product_id
                  and m.type = 'IN'
                  and m.id is distinct from new.id) then
      return null;
    end if;
    return new;
  end if;

  return new;
end $$;

drop trigger if exists stock_movements_one_per_line on public.stock_movements;
create trigger stock_movements_one_per_line
  before insert or update on public.stock_movements
  for each row execute function public.stock_movement_one_per_line();

-- --------------------------------------------------------------------------
-- What the ledger says, line by line: sold vs moved vs how many rows. A line
-- with `moved` twice `sold` was written by something that no longer matters -
-- the guard above already refuses the second one - and the repair in
-- sql/13-fix-sale-stock.sql clears the ones already there.
-- --------------------------------------------------------------------------
create or replace function public.stock_ledger_report(p_sale_id bigint default null)
returns table (
  sale_id    bigint,
  invoice_no text,
  product_id bigint,
  name       text,
  sold       numeric,
  moved      numeric,
  rows_out   integer,
  ok         boolean
)
language sql
security definer
set search_path = public
as $$
  select s.id, s.invoice_no, i.product_id, p.name, sum(i.qty),
         coalesce(m.qty, 0),
         coalesce(m.n, 0)::int,
         coalesce(m.qty, 0) = sum(i.qty)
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
     and (p_sale_id is null or i.sale_id = p_sale_id)
   group by s.id, s.invoice_no, i.product_id, p.name, m.qty, m.n
   order by s.id desc, i.product_id;
$$;

grant execute on function public.stock_ledger_report(bigint) to authenticated;

-- --------------------------------------------------------------------------
-- Who else can write the stock? Every trigger on the tables that decide a
-- quantity, and every function that inserts a movement. A second writer here
-- is the explanation for "the numbers do not match the invoices" - so it is
-- listed, with enough of the source to recognise it, instead of guessed at.
--   (this is read-only: nothing is dropped for you)
-- --------------------------------------------------------------------------
create or replace function public.stock_triggers()
returns table (
  table_name     text,
  trigger_name   text,
  timing         text,        -- BEFORE / AFTER
  events         text,        -- INSERT, UPDATE, DELETE
  function_name  text,
  from_our_sql   boolean      -- true = one of the triggers this repo installs
)
language sql
security definer
set search_path = public
as $$
  select c.relname::text,
         t.tgname::text,
         case when (t.tgtype & 2) = 2 then 'BEFORE' else 'AFTER' end,
         concat_ws(', ',
           case when (t.tgtype & 4) = 4 then 'INSERT' end,
           case when (t.tgtype & 8) = 8 then 'DELETE' end,
           case when (t.tgtype & 16) = 16 then 'UPDATE' end),
         p.proname::text,
         (c.relname::text, t.tgname::text, p.proname::text) in (
           ('products', 'products_touch', 'touch_updated_at'),
           ('products', 'products_quantity_guard', 'products_quantity_guard'),
           ('products', 'products_stock_audit', 'record_stock_audit'),
           ('stock_movements', 'stock_movements_one_per_line', 'stock_movement_one_per_line'),
           ('stock_movements', 'stock_movements_zz_legacy_qty', 'sync_legacy_movement_quantity'),
           ('stock_movements', 'stock_movements_apply', 'apply_stock_movement'),
           ('sales', 'tx_sale', 'tx_on_sale'),
           ('purchases', 'tx_purchase', 'tx_on_purchase')
         )
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
   where n.nspname = 'public'
     and not t.tgisinternal
     and c.relname in ('products', 'stock_movements', 'sale_items', 'sales',
                       'purchase_items', 'purchases')
   order by c.relname, t.tgname;
$$;

grant execute on function public.stock_triggers() to authenticated;
