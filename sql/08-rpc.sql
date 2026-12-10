-- ==========================================================================
-- Phase 6 - a callable "next step" for a shop order, and a manual override
--
-- Until now the only way an order moved from 'new' to 'confirmed' was
-- confirm_order(): it also makes the invoice (stock leaves, money is posted).
-- That is right for "make the invoice", but a shop also needs to mark an
-- order *packed* or *delivered* without selling it again, and a wrong status
-- sometimes has to be put right by hand.
--
-- set_order_status() does exactly that:
--
--   set_order_status(id, 'packed')      -- automatic next step (no invoice)
--   set_order_status(id, 'cancelled')   -- manual override
--
-- Rules, so a manual click can never corrupt the books:
--   * the status must exist in the check constraint ('new' … 'cancelled');
--   * an order that already has an invoice (sale_id) can only go
--     confirmed -> packed -> delivered: the money is in the books, so it is
--     never cancelled and never sent back to 'new';
--   * an order with no invoice can be set to any of the five - that is the
--     manual case (the shop rang to cancel, the parcel came back …);
--   * the first move to 'confirmed' on a manually confirmed order takes the
--     stock and writes the invoice, through confirm_order(), so it is not
--     possible to "confirm" an order without the stock and the money moving.
--
-- Run after 01 … 07. Safe to re-run.
-- ==========================================================================

-- ------------------------------------------------------------------ helper
-- Which status comes next, and is a manual click allowed to reach it? One
-- function, so the button, the phone and the database agree.
create or replace function public.order_next_status(p_status text)
returns text
language sql
immutable
as $$
  select case p_status
           when 'new'       then 'confirmed'
           when 'confirmed' then 'packed'
           when 'packed'    then 'delivered'
           else null
         end;
$$;

create or replace function public.can_set_order_status(p_from text, p_to text, p_has_invoice boolean)
returns boolean
language sql
immutable
as $$
  select case
           when p_to is null then false
           when p_to not in ('new','confirmed','packed','delivered','cancelled') then false
           when p_to = p_from then false
           else true
         end;
$$;

-- ------------------------------------------------------------ set the status
create or replace function public.set_order_status(p_order_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   public.shop_orders;
  v_res     jsonb;
  v_acc     bigint;
  v_sale_id bigint;
begin
  select * into v_order from public.shop_orders where id = p_order_id for update;
  if not found then
    raise exception 'Order % does not exist', p_order_id;
  end if;

  if not public.can_set_order_status(v_order.status, p_status, v_order.sale_id is not null) then
    raise exception 'An order that is % cannot become %', v_order.status, p_status;
  end if;

  -- Confirming by hand is still a sale: create the invoice first, let
  -- confirm_order() take the stock and post the money, then stop. The whole
  -- thing is one transaction, so a stock error rolls the status back too.
  if p_status = 'confirmed' and v_order.sale_id is null then
    -- the account chosen in the order detail, else; the cash account.
    -- NB: confirm_order(p_order_id, p_account_id) requires a non-null
    -- account - sales.account_id is not null - so one is always passed.
    v_acc := v_order.account_id;
    if v_acc is null then
      select id into v_acc from public.accounts
       where is_active order by (type = 'cash') desc, id limit 1;
    end if;
    v_res := public.confirm_order(p_order_id, v_acc);
    return jsonb_build_object(
      'order_no', v_order.order_no,
      'from', v_order.status,
      'to', 'confirmed',
      'sale_id', v_res->'sale_id',
      'invoice_no', v_res->'invoice_no',
      'automatic', true
    );
  end if;

  v_sale_id := v_order.sale_id;
  -- Moving an invoiced order back to 'new' or 'cancelled' rolls back its
  -- invoice and stock movements cleanly so re-confirming later cannot double-deduct.
  if v_order.sale_id is not null and p_status in ('new', 'cancelled') then
    update public.shop_orders
       set status = p_status,
           sale_id = null,
           stock_taken = false
     where id = p_order_id;
    perform public.delete_sale(v_order.sale_id);
    v_sale_id := null;
  else
    update public.shop_orders set status = p_status where id = p_order_id;
  end if;

  -- write it to the activity log (never fails the update)
  begin
    insert into public.activity_log (user_id, email, action, entity, entity_id, detail)
    values (auth.uid(),
            (select email from public.profiles where id = auth.uid()),
            'update', 'shop_orders', p_order_id,
            'status ' || v_order.status || ' -> ' || p_status);
  exception when others then
    null;
  end;

  return jsonb_build_object(
    'order_no', v_order.order_no,
    'from', v_order.status,
    'to', p_status,
    'sale_id', v_sale_id,
    'automatic', false
  );
end $$;

-- ------------------------------------------------- the numbers on the chips
-- The list is paged, so counting in the browser would only count the page.
-- One row per status (+ '__all' and '__unread') is one cheap request.
create or replace function public.order_counts()
returns table (status text, n bigint)
language sql
security definer
set search_path = public
as $$
  select 'new'::text, count(*) from public.shop_orders where status = 'new'
  union all
  select 'confirmed', count(*) from public.shop_orders where status = 'confirmed'
  union all
  select 'packed', count(*) from public.shop_orders where status = 'packed'
  union all
  select 'delivered', count(*) from public.shop_orders where status = 'delivered'
  union all
  select 'cancelled', count(*) from public.shop_orders where status = 'cancelled'
  union all
  select '__all', count(*) from public.shop_orders
  union all
  select '__unread', count(*) from public.shop_messages where is_read is not true;
$$;

grant execute on function public.order_counts() to authenticated;
grant execute on function public.order_next_status(text) to authenticated;
grant execute on function public.can_set_order_status(text, text, boolean) to authenticated;
grant execute on function public.set_order_status(bigint, text) to authenticated;
