-- ==========================================================================
-- Phase 13 - "one sell of 1, two out of the stock" - find the OTHER writer
--
-- The app writes one movement per sale line (one INSERT into public.sale_items
-- and one stock_move() call, in one RPC). sql/15 makes a second movement for
-- the same invoice line a no-op. If a sale of 1 still takes 2, then something
-- else in THIS database writes the second one - a trigger from an older
-- install is the usual suspect, and this file finds it by name.
--
--   select * from public.stock_writers();       -- everything that can move stock
--   select * from public.stock_last_sale();     -- the last sale, movement by movement
--   select public.lock_stock_writers();         -- remove every unknown writer
--
-- `lock_stock_writers()` drops every trigger on the stock tables whose function
-- this app does not install (the names are listed first, and it returns what it
-- dropped), then makes sure the app's own five triggers are the ones in place.
-- It is the END of "run the sql again and hope": after it, the only writer left
-- is save_sale() -> stock_move() -> the stock trigger.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- Every writer, with the whole source of its function, so nothing is guessed:
--   kind = 'trigger'  a trigger on products / stock_movements / sale_items /
--                     sales / purchase_items / purchases
--   kind = 'function' a function that inserts into stock_movements
-- --------------------------------------------------------------------------
create or replace function public.stock_writers()
returns table (
  kind        text,
  table_name  text,
  name        text,        -- trigger name, or function name + signature
  event       text,        -- INSERT/UPDATE/DELETE, for a trigger
  ours        boolean,     -- installed by this repo's sql/
  body        text         -- what the function does (first 4000 chars)
)
language sql
security definer
set search_path = public
as $$
  select 'trigger'::text,
         c.relname::text,
         t.tgname::text,
         concat_ws(', ',
           case when (t.tgtype & 4) = 4 then 'INSERT' end,
           case when (t.tgtype & 8) = 8 then 'DELETE' end,
           case when (t.tgtype & 16) = 16 then 'UPDATE' end),
         (c.relname::text, t.tgname::text, p.proname::text) in (
           ('products', 'products_touch', 'touch_updated_at'),
           ('products', 'products_quantity_guard', 'products_quantity_guard'),
           ('products', 'products_stock_audit', 'record_stock_audit'),
           ('stock_movements', 'stock_movements_one_per_line', 'stock_movement_one_per_line'),
           ('stock_movements', 'stock_movements_zz_legacy_qty', 'sync_legacy_movement_quantity'),
           ('stock_movements', 'stock_movements_apply', 'apply_stock_movement'),
           ('sales', 'tx_sale', 'tx_on_sale'),
           ('purchases', 'tx_purchase', 'tx_on_purchase')
         ),
         left(pg_get_functiondef(p.oid), 4000)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
   where n.nspname = 'public'
     and not t.tgisinternal
     and c.relname in ('products', 'stock_movements', 'sale_items', 'sales',
                       'purchase_items', 'purchases')

  union all

  select 'function'::text,
         null,
         p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         null,
         p.proname in ('stock_move', 'add_stock_movement', 'save_sale',
                       'save_purchase', 'delete_sale', 'delete_purchase',
                       'repost_sale_stock', 'fix_double_sale_stock',
                       'recalc_all_stock', 'stock_movement_one_per_line'),
         left(pg_get_functiondef(p.oid), 4000)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind = 'f'
     and pg_get_functiondef(p.oid) ~* 'insert\s+into\s+(public\.)?stock_movements'
   order by 1, 2, 3;
$$;

grant execute on function public.stock_writers() to authenticated;

-- --------------------------------------------------------------------------
-- The last sale, movement by movement: what the invoice says, what the log
-- says, and the sale's own movements with their creation time. Two rows for one
-- line, written a few milliseconds apart, is the double write.
-- --------------------------------------------------------------------------
create or replace function public.stock_last_sale()
returns table (
  part       text,      -- 'invoice line' / 'movement' / 'movement (no reference)'
  invoice_no text,
  product    text,
  qty        numeric,
  rows_out   integer,   -- for a line: how many movements name the invoice
  at         timestamptz,
  note       text
)
language sql
security definer
set search_path = public
as $$
  with last_sale as (
    select s.id, s.invoice_no, s.created_at from public.sales s order by s.id desc limit 1
  ),
  lines as (
    select i.product_id, i.sku
      from public.sale_items i join last_sale l on l.id = i.sale_id
  )
  select 'invoice line'::text, l.invoice_no, p.name, i.qty,
         (select count(*)::int from public.stock_movements m
           where m.reference_type = 'sale' and m.reference_id = l.id
             and m.product_id = i.product_id and m.type = 'OUT'),
         null::timestamptz, i.sku
    from last_sale l
    join public.sale_items i on i.sale_id = l.id
    join public.products p on p.id = i.product_id

  union all

  /* the movements that name the invoice */
  select 'movement'::text, l.invoice_no, p.name, m.qty, null::int, m.created_at, m.note
    from last_sale l
    join public.stock_movements m
      on m.reference_type = 'sale' and m.reference_id = l.id
    join public.products p on p.id = m.product_id

  union all

  /* and any movement of the same products, in the same seconds, that names
     nothing: a row an old trigger (or a page) wrote on its own. THIS is the
     second one a sale of 1 must not have. */
  select 'movement (no reference)'::text, l.invoice_no, p.name, m.qty, null::int, m.created_at, m.note
    from last_sale l
    join public.stock_movements m
      on m.reference_type is null
     and m.product_id in (select product_id from lines)
     and m.created_at between l.created_at - interval '5 seconds' and l.created_at + interval '5 seconds'
    join public.products p on p.id = m.product_id
   order by 1, 7;
$$;

grant execute on function public.stock_last_sale() to authenticated;

-- --------------------------------------------------------------------------
-- The lock: drop every unknown writer, then re-install the app's own rules.
-- Returns what it did, one line per action, so nothing happens invisibly.
-- --------------------------------------------------------------------------
create or replace function public.lock_stock_writers()
returns table (action text, detail text)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  for r in
    select c.relname as tbl, t.tgname as trg, p.proname as fn
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
     where n.nspname = 'public'
       and not t.tgisinternal
       and c.relname in ('products', 'stock_movements', 'sale_items', 'sales',
                         'purchase_items', 'purchases')
       and (c.relname::text, t.tgname::text, p.proname::text) not in (
             ('products', 'products_touch', 'touch_updated_at'),
             ('products', 'products_quantity_guard', 'products_quantity_guard'),
             ('products', 'products_stock_audit', 'record_stock_audit'),
             ('stock_movements', 'stock_movements_one_per_line', 'stock_movement_one_per_line'),
             ('stock_movements', 'stock_movements_zz_legacy_qty', 'sync_legacy_movement_quantity'),
             ('stock_movements', 'stock_movements_apply', 'apply_stock_movement'),
             ('sales', 'tx_sale', 'tx_on_sale'),
             ('purchases', 'tx_purchase', 'tx_on_purchase')
           )
  loop
    execute format('drop trigger if exists %I on public.%I', r.trg, r.tbl);
    action := 'dropped trigger';
    detail := r.tbl || '.' || r.trg || ' → ' || r.fn;
    return next;
  end loop;

  /* the app's own rules must be the ones in place, in this order */
  for r in
    select * from (values
      ('stock_movements', 'stock_movements_one_per_line', 'stock_movement_one_per_line', 'before insert or update'),
      ('stock_movements', 'stock_movements_apply', 'apply_stock_movement', 'after insert or update or delete'),
      ('products', 'products_quantity_guard', 'products_quantity_guard', 'before update')
    ) as v(tbl, trg, fn, when_)
  loop
    if not exists (
      select 1 from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        join pg_proc p on p.oid = t.tgfoid
       where n.nspname = 'public' and c.relname = r.tbl
         and t.tgname = r.trg and p.proname = r.fn
    ) then
      if to_regprocedure('public.' || r.fn || '()') is null then
        action := 'missing function';
        detail := r.fn || '() — run the sql file that defines it';
        return next;
        continue;
      end if;
      execute format(
        'create trigger %I %s on public.%I for each row execute function public.%I()',
        r.trg, r.when_, r.tbl, r.fn);
      action := 'installed trigger';
      detail := r.tbl || '.' || r.trg || ' → ' || r.fn;
      return next;
    end if;
    action := 'ok';
    detail := r.tbl || '.' || r.trg || ' → ' || r.fn;
    return next;
  end loop;
end $$;

grant execute on function public.lock_stock_writers() to authenticated;

-- --------------------------------------------------------------------------
-- One line is not enough for the app to be sure - prove it: this puts a test
-- product in, sells 1 through the real save_sale(), and reports what moved.
-- It then DELETES its own test product, sale and movements, so it leaves no
-- data behind (the sequence numbers advance, nothing else).
--
--   select * from public.stock_self_test();
-- --------------------------------------------------------------------------
create or replace function public.stock_self_test()
returns table (step text, expected text, actual text, ok boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pid bigint;
  v_sale jsonb;
  v_sid bigint;
  v_before numeric;
  v_after numeric;
  v_moved numeric;
  v_rows integer;
begin
  insert into public.products (name, sku, price, quantity)
  values ('__self test__', '__SELFTEST__', 1, 0)
  returning id into v_pid;

  begin
    perform public.stock_move(v_pid, 'IN', 5, 'self test stock', null, null);
    select quantity into v_before from public.products where id = v_pid;

    v_sale := public.save_sale(
      jsonb_build_object('customer_name', 'self test', 'total', 1, 'paid', 1, 'payment_method', 'cash'),
      jsonb_build_array(jsonb_build_object('product_id', v_pid, 'name', '__self test__', 'qty', 1, 'price', 1, 'total', 1)));
    v_sid := (v_sale->>'id')::bigint;

    select quantity into v_after from public.products where id = v_pid;
    select coalesce(sum(qty), 0), count(*) into v_moved, v_rows
      from public.stock_movements
     where reference_type = 'sale' and reference_id = v_sid and product_id = v_pid;

    step := 'stock before the sale';   expected := '5';  actual := v_before::text;
    ok := v_before = 5;  return next;
    step := 'stock after a sale of 1'; expected := '4';  actual := v_after::text;
    ok := v_after = 4;   return next;
    step := 'quantity the sale moved'; expected := '1';  actual := v_moved::text;
    ok := v_moved = 1;   return next;
    step := 'movement rows for the sale'; expected := '1'; actual := v_rows::text;
    ok := v_rows = 1;    return next;

    /* clean up: the movements go first (the trigger rolls them back), then
       the sale, then the test product */
    delete from public.stock_movements where product_id = v_pid;
    delete from public.sale_items where sale_id = v_sid;
    delete from public.sales where id = v_sid;
    if to_regclass('public.stock_audit') is not null then
      delete from public.stock_audit where product_id = v_pid;
    end if;
    delete from public.products where id = v_pid;
  exception when others then
    step := 'the test could not run'; expected := '—'; actual := sqlerrm; ok := false;
    return next;
    begin
      delete from public.stock_movements where product_id = v_pid;
      delete from public.sale_items where sale_id = v_sid;
      delete from public.sales where id = v_sid;
      if to_regclass('public.stock_audit') is not null then
        delete from public.stock_audit where product_id = v_pid;
      end if;
      delete from public.products where id = v_pid;
    exception when others then null;
    end;
  end;
end $$;

grant execute on function public.stock_self_test() to authenticated;

-- Actually drop any unknown or duplicate triggers when this file is run
-- directly in the Supabase SQL Editor (so running the file fixes it right away).
do $$
declare
  r record;
begin
  for r in select * from public.lock_stock_writers() where action = 'dropped trigger' loop
    raise notice 'lock_stock_writers: % - %', r.action, r.detail;
  end loop;
end $$;
