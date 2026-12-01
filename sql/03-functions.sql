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
  v_discount numeric(14,2) := coalesce((p_sale->>'discount')::numeric, 0);
  v_vat      numeric(14,2) := coalesce((p_sale->>'vat')::numeric, 0);
  v_total    numeric(14,2) := coalesce((p_sale->>'total')::numeric, 0);
  v_paid     numeric(14,2) := coalesce((p_sale->>'paid')::numeric, 0);
  v_qty      numeric(14,2);
  v_stock    numeric(14,2);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Invoice needs at least one item' using errcode = '22023';
  end if;

  select coalesce(nullif(invoice_prefix, ''), 'INV') into v_prefix
    from public.app_settings where id = 1;
  v_prefix := coalesce(v_prefix, 'INV');
  v_invoice := public.next_doc_no('sale', v_prefix);

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'qty')::numeric, 0);
    if v_qty <= 0 then
      raise exception 'Quantity must be greater than zero' using errcode = '22023';
    end if;
    select quantity into v_stock from public.products where id = (v_item->>'product_id')::bigint for update;
    if v_stock is null then
      raise exception 'Product % not found', v_item->>'product_id' using errcode = 'P0002';
    end if;
    if v_stock < v_qty then
      raise exception 'Not enough stock for "%": have %, need %',
        coalesce(v_item->>'name', v_item->>'product_id'), v_stock, v_qty using errcode = 'P0001';
    end if;
    v_subtotal := v_subtotal + coalesce((v_item->>'total')::numeric, 0);
  end loop;

  insert into public.sales (
    invoice_no, customer_id, customer_name, date, subtotal, discount, vat,
    total, paid, due, payment_method, note, created_by, account_id
  ) values (
    v_invoice,
    nullif(p_sale->>'customer_id', '')::bigint,
    nullif(p_sale->>'customer_name', ''),
    coalesce(nullif(p_sale->>'date', '')::date, current_date),
    v_subtotal, v_discount, v_vat,
    v_total, v_paid, greatest(v_total - v_paid, 0),
    coalesce(nullif(p_sale->>'payment_method', ''), 'cash'),
    nullif(p_sale->>'note', ''),
    auth.uid(),
    nullif(p_sale->>'account_id', '')::bigint
  ) returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    insert into public.sale_items (sale_id, product_id, sku, name, qty, price, total)
    values (
      v_id,
      (v_item->>'product_id')::bigint,
      nullif(v_item->>'sku', ''),
      coalesce(nullif(v_item->>'name', ''), 'Item'),
      coalesce((v_item->>'qty')::numeric, 0),
      coalesce((v_item->>'price')::numeric, 0),
      coalesce((v_item->>'total')::numeric, 0)
    );

    insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id, created_by)
    values ((v_item->>'product_id')::bigint, 'OUT', coalesce((v_item->>'qty')::numeric, 0),
            'Sale ' || v_invoice, 'sale', v_id, auth.uid());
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
  v_subtotal numeric(14,2) := 0;
  v_discount numeric(14,2) := coalesce((p_purchase->>'discount')::numeric, 0);
  v_total    numeric(14,2) := coalesce((p_purchase->>'total')::numeric, 0);
  v_paid     numeric(14,2) := coalesce((p_purchase->>'paid')::numeric, 0);
  v_cost     numeric(14,2);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Purchase needs at least one item' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce((v_item->>'qty')::numeric, 0) <= 0 then
      raise exception 'Quantity must be greater than zero' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + coalesce((v_item->>'total')::numeric, 0);
  end loop;

  v_bill := nullif(p_purchase->>'bill_no', '');
  if v_bill is null then
    v_bill := public.next_doc_no('purchase', 'PUR');
  end if;

  insert into public.purchases (bill_no, supplier_id, date, subtotal, discount, total, paid, note, created_by, account_id)
  values (
    v_bill,
    nullif(p_purchase->>'supplier_id', '')::bigint,
    coalesce(nullif(p_purchase->>'date', '')::date, current_date),
    v_subtotal, v_discount, v_total, v_paid,
    nullif(p_purchase->>'note', ''), auth.uid(),
    nullif(p_purchase->>'account_id', '')::bigint
  ) returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cost := coalesce((v_item->>'cost')::numeric, 0);
    insert into public.purchase_items (purchase_id, product_id, qty, cost, total)
    values (v_id, (v_item->>'product_id')::bigint,
            coalesce((v_item->>'qty')::numeric, 0), v_cost,
            coalesce((v_item->>'total')::numeric, 0));

    insert into public.stock_movements (product_id, type, qty, note, reference_type, reference_id, created_by)
    values ((v_item->>'product_id')::bigint, 'IN', coalesce((v_item->>'qty')::numeric, 0),
            'Purchase ' || v_bill, 'purchase', v_id, auth.uid());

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
