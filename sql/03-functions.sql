-- ==========================================================================
-- Server-side invoice / bill operations
-- These keep an invoice, its lines, the stock movements and the stock numbers
-- in ONE transaction, so a half-saved invoice can never corrupt the stock.
-- Run after 01 and 02. Safe to re-run.
-- ==========================================================================

-- --------------------------------------------------------- next document no
create or replace function public.next_doc_no(p_kind text, p_prefix text default 'INV')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no bigint;
begin
  insert into public.doc_counters (kind, next_no)
  values (p_kind, 2)
  on conflict (kind) do update set next_no = public.doc_counters.next_no + 1
  returning next_no - 1 into v_no;

  if v_no is null then
    v_no := 1;
  end if;

  return p_prefix || '-' || lpad(v_no::text, 5, '0');
end $$;

-- ---------------------------------------------------------------- save sale
-- p_sale: { customer_id, customer_name, discount, vat, total, paid,
--           payment_method, note, date }
-- p_items: [ { product_id, sku, name, qty, price, total } ]
-- Stock is reduced by inserting OUT movements (the trigger moves quantity).
-- --------------------------------------------------- write a stock movement
-- Every path that changes stock (a sale, a purchase, a manual entry) goes
-- through this one function, so a column an older database keeps - `quantity`
-- next to `qty`, NOT NULL without a default - can never fail the transaction:
-- it is filled with the same number. See sql/02-stock-trigger.sql.
create or replace function public.stock_move(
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
  v_id     bigint;
  v_legacy boolean := exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'stock_movements'
                                 and column_name = 'quantity');
  v_cols   text := 'product_id, type, qty, note, reference_type, reference_id, created_by';
  v_vals   text := '$1, $2, $3, $4, $5, $6, auth.uid()';
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be greater than zero' using errcode = '22023';
  end if;

  if v_legacy then
    v_cols := v_cols || ', quantity';
    v_vals := v_vals || ', $3';
  end if;

  execute format('insert into public.stock_movements (%s) values (%s) returning id', v_cols, v_vals)
    into v_id
    using p_product_id, p_type, p_qty, p_note, p_ref_type, p_ref_id;
  return v_id;
exception when not_null_violation then
  raise exception 'This database has an extra NOT NULL column on stock_movements. Run sql/01-schema.sql (it adds every column of the current schema) or give that column a default.'
    using errcode = '23502';
end $$;
grant execute on function public.stock_move(bigint, text, numeric, text, text, bigint) to authenticated;

create or replace function public.save_sale(p_sale jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_invoice text;
  v_id bigint;
  v_item jsonb;
  v_subtotal numeric(14,2) := 0;
  v_discount numeric(14,2) := coalesce(public.json_number(p_sale->'discount', 'Discount', 0), 0);
  v_vat      numeric(14,2) := coalesce(public.json_number(p_sale->'vat', 'VAT', 0), 0);
  v_total    numeric(14,2) := coalesce(public.json_number(p_sale->'total', 'Total', 0), 0);
  v_paid     numeric(14,2) := coalesce(public.json_number(p_sale->'paid', 'Paid', 0), 0);
  v_qty      numeric(14,2);
  v_stock    numeric(14,2);
  v_rownum   integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Invoice needs at least one item' using errcode = '22023';
  end if;

  select coalesce(nullif(invoice_prefix, ''), 'INV') into v_prefix
    from public.app_settings where id = 1;
  v_prefix := coalesce(v_prefix, 'INV');
  v_invoice := public.next_doc_no('sale', v_prefix);

  for v_item in select * from jsonb_array_elements(p_items) loop
    -- a null or half-typed qty gets a readable message instead of 22P02
    v_qty := public.json_number(v_item->'qty', 'Quantity');
    if v_qty <= 0 then
      raise exception 'Quantity must be greater than zero (item %, product %)',
        v_rownum, v_item->>'product_id' using errcode = '22023';
    end if;
    v_rownum := v_rownum + 1;
    select quantity into v_stock from public.products where id = (v_item->>'product_id')::bigint for update;
    if v_stock is null then
      raise exception 'Product % not found', v_item->>'product_id' using errcode = 'P0002';
    end if;
    if v_stock < v_qty then
      raise exception 'Not enough stock for "%": have %, need %',
        coalesce(v_item->>'name', v_item->>'product_id'), v_stock, v_qty using errcode = 'P0001';
    end if;
    v_subtotal := v_subtotal + coalesce(public.json_number(v_item->'total', 'Line total', 0), 0);
  end loop;

  -- account_id only exists after sql/04-accounts.sql, so it is added on the fly
  -- when present. That way this file runs on a 01+02+03 database too.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'sales'
                and column_name = 'account_id') then
    execute format($q$
      insert into public.sales (
        invoice_no, customer_id, customer_name, date, subtotal, discount, vat,
        total, paid, due, payment_method, note, created_by, account_id
      ) values ($1, nullif($2, '')::bigint, $3, $4::date, $5, $6, $7, $8, $9, $10,
                $11, $12, $13::uuid, nullif($14, '')::bigint)
      returning id$q$, '')
    using v_invoice,
          p_sale->>'customer_id', nullif(p_sale->>'customer_name', ''),
          coalesce(nullif(p_sale->>'date', '')::date, current_date),
          v_subtotal, v_discount, v_vat, v_total, v_paid,
          greatest(v_total - v_paid, 0),
          coalesce(nullif(p_sale->>'payment_method', ''), 'cash'),
          nullif(p_sale->>'note', ''),
          auth.uid()::text,
          p_sale->>'account_id'
    into v_id;
  else
    insert into public.sales (
      invoice_no, customer_id, customer_name, date, subtotal, discount, vat,
      total, paid, due, payment_method, note, created_by
    ) values (
      v_invoice,
      nullif(p_sale->>'customer_id', '')::bigint,
      nullif(p_sale->>'customer_name', ''),
      coalesce(nullif(p_sale->>'date', '')::date, current_date),
      v_subtotal, v_discount, v_vat,
      v_total, v_paid, greatest(v_total - v_paid, 0),
      coalesce(nullif(p_sale->>'payment_method', ''), 'cash'),
      nullif(p_sale->>'note', ''),
      auth.uid()
    ) returning id into v_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    -- ONE number, read once per line: the quantity the customer is buying.
    -- It is what the invoice line says and what leaves the shelf - never the
    -- line before it, and never anything scaled. Reading it here (instead of
    -- trusting the value the previous loop left behind) is what makes a sale
    -- of 1 take exactly 1 off the stock.
    v_qty := coalesce(public.json_number(v_item->'qty', 'Quantity'), 0);
    if v_qty <= 0 then
      raise exception 'Quantity must be greater than zero (product %)',
        v_item->>'product_id' using errcode = '22023';
    end if;

    insert into public.sale_items (sale_id, product_id, sku, name, qty, price, total)
    values (
      v_id,
      (v_item->>'product_id')::bigint,
      nullif(v_item->>'sku', ''),
      coalesce(nullif(v_item->>'name', ''), 'Item'),
      v_qty,
      coalesce(public.json_number(v_item->'price', 'Price', 0), 0),
      coalesce(public.json_number(v_item->'total', 'Line total', 0), 0)
    );

    -- one helper writes the movement for every path (sale, purchase, manual):
    -- it also fills a legacy NOT NULL `quantity` column of an older table, which
    -- used to fail the whole sale with "null value in column quantity".
    -- The qty is the same v_qty the line was written with, so the invoice, the
    -- shelf and the movement log can never tell three different stories.
    perform public.stock_move((v_item->>'product_id')::bigint, 'OUT', v_qty,
                              'Sale ' || v_invoice, 'sale', v_id);
  end loop;

  return jsonb_build_object('id', v_id, 'invoice_no', v_invoice);
end $$;

-- ------------------------------------------------------------ delete sale
create or replace function public.delete_sale(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice text;
begin
  select invoice_no into v_invoice from public.sales where id = p_id;
  if v_invoice is null then
    raise exception 'Sale % not found', p_id using errcode = 'P0002';
  end if;

  -- deleting movements rolls the quantity back through the trigger
  delete from public.stock_movements where reference_type = 'sale' and reference_id = p_id;
  delete from public.sales where id = p_id;

  return jsonb_build_object('id', p_id, 'invoice_no', v_invoice);
end $$;

-- ------------------------------------------------- a number from JSON, safely
-- A blank box in the form arrives as null, "" or NaN: all three must become a
-- readable message, not a 22P02 from the cast.
create or replace function public.json_number(p_val jsonb, p_field text default 'value',
                                             p_default numeric default null)
returns numeric
language plpgsql
immutable
as $$
declare v_num numeric;
begin
  if p_val is null or jsonb_typeof(p_val) = 'null' then
    if p_default is not null then
      return p_default;
    end if;
    raise exception '% is required', p_field using errcode = '22023';
  end if;
  if jsonb_typeof(p_val) not in ('number', 'string') then
    if p_default is not null then
      return p_default;
    end if;
    raise exception '% must be a number', p_field using errcode = '22023';
  end if;
  begin
    v_num := (p_val #>> '{}')::numeric;
  exception when others then
    if p_default is not null then
      return p_default;
    end if;
    raise exception '% must be a number', p_field using errcode = '22023';
  end;
  return v_num;
end $$;

-- ------------------------------------------------------------ save purchase
create or replace function public.save_purchase(p_purchase jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
  v_bill text;
  v_item jsonb;
  v_rownum integer := 0;
  v_subtotal numeric(14,2) := 0;
  v_discount numeric(14,2) := coalesce(public.json_number(p_purchase->'discount', 'Discount', 0), 0);
  v_total    numeric(14,2) := coalesce(public.json_number(p_purchase->'total', 'Total', 0), 0);
  v_paid     numeric(14,2) := coalesce(public.json_number(p_purchase->'paid', 'Paid', 0), 0);
  v_cost     numeric(14,2);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Purchase needs at least one item' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    -- "is it a number?" first: a JSON null (what a blank input turns into) or a
    -- half-typed value throws 22P02 at the cast before a null check could run
    if coalesce(public.json_number(v_item->'qty', 'Quantity'), 0) <= 0 then
      raise exception 'Quantity must be greater than zero (item %, product %)',
        v_rownum, v_item->>'product_id' using errcode = '22023';
    end if;
    if v_item->>'product_id' is null or (v_item->>'product_id') !~ '^[0-9]+$' then
      raise exception 'Choose a product for every line' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + coalesce(public.json_number(v_item->'total', 'Line total', 0), 0);
    v_rownum := v_rownum + 1;
  end loop;

  v_bill := nullif(p_purchase->>'bill_no', '');
  if v_bill is null then
    v_bill := public.next_doc_no('purchase', 'PUR');
  end if;

  -- same guard as save_sale: the account only exists after 04-accounts.sql
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'purchases'
                and column_name = 'account_id') then
    execute $q$
      insert into public.purchases
        (bill_no, supplier_id, date, subtotal, discount, total, paid, note, created_by, account_id)
      values ($1, nullif($2, '')::bigint, $3::date, $4, $5, $6, $7, $8,
              $9::uuid, nullif($10, '')::bigint)
      returning id$q$
    using v_bill,
          p_purchase->>'supplier_id',
          coalesce(nullif(p_purchase->>'date', '')::date, current_date),
          v_subtotal, v_discount, v_total, v_paid,
          nullif(p_purchase->>'note', ''),
          auth.uid()::text,
          p_purchase->>'account_id'
    into v_id;
  else
    insert into public.purchases
      (bill_no, supplier_id, date, subtotal, discount, total, paid, note, created_by)
    values (
      v_bill,
      nullif(p_purchase->>'supplier_id', '')::bigint,
      coalesce(nullif(p_purchase->>'date', '')::date, current_date),
      v_subtotal, v_discount, v_total, v_paid,
      nullif(p_purchase->>'note', ''), auth.uid()
    ) returning id into v_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cost := coalesce(public.json_number(v_item->'cost', 'Cost', 0), 0);
    insert into public.purchase_items (purchase_id, product_id, qty, cost, total)
    values (v_id, (v_item->>'product_id')::bigint,
            public.json_number(v_item->'qty', 'Quantity'), v_cost,
            coalesce(public.json_number(v_item->'total', 'Line total', 0), 0));

    perform public.stock_move((v_item->>'product_id')::bigint, 'IN',
                              public.json_number(v_item->'qty', 'Quantity'),
                              'Purchase ' || v_bill, 'purchase', v_id);

    -- latest cost price wins, useful for profit reporting
    update public.products
       set cost = v_cost
     where id = (v_item->>'product_id')::bigint and v_cost > 0;
  end loop;

  return jsonb_build_object('id', v_id, 'bill_no', v_bill);
end $$;

-- --------------------------------------------------------- delete purchase
create or replace function public.delete_purchase(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bill text;
begin
  select bill_no into v_bill from public.purchases where id = p_id;
  if v_bill is null then
    raise exception 'Purchase % not found', p_id using errcode = 'P0002';
  end if;

  delete from public.stock_movements where reference_type = 'purchase' and reference_id = p_id;
  delete from public.purchases where id = p_id;

  return jsonb_build_object('id', p_id, 'bill_no', v_bill);
end $$;

grant execute on function public.next_doc_no(text, text) to authenticated;
grant execute on function public.save_sale(jsonb, jsonb) to authenticated;
grant execute on function public.delete_sale(bigint) to authenticated;
grant execute on function public.save_purchase(jsonb, jsonb) to authenticated;
grant execute on function public.delete_purchase(bigint) to authenticated;
