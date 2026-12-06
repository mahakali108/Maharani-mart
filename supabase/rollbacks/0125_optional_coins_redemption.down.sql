-- Rollback for 0125: restores the 0110 automatic-redemption behavior and
-- removes the new durable snapshot column. This is a code rollback only; it
-- must not be run without reviewing the impact on all checkout surfaces.
begin;

do $rollback_optional_coins$
declare
  v_signature regprocedure := 'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure;
  v_definition text;
  v_current text := $current$
  v_order_total_paise := round(p_grand_total * 100)::bigint;
  v_coins_used_paise := 0;
  if p_expected_coins_used_paise > 0 then
    v_available_coins_paise := greatest(
      0,
      public.get_retailer_available_credit_paise(p_retailer_id)
    );
    if p_expected_coins_used_paise > least(v_available_coins_paise, v_order_total_paise) then
      raise exception 'COIN_BALANCE_CHANGED: the available coin balance changed after the quote.' using errcode = '40001';
    end if;
    v_coins_used_paise := p_expected_coins_used_paise;
    perform public.check_and_debit_retailer_wallet(
      p_retailer_id,
      v_order.id,
      v_coins_used_paise,
      'order:' || v_order.id::text,
      coalesce(p_collected_by, p_retailer_id),
      'Order ' || v_order.order_number || ' — ₹' || to_char(p_grand_total, 'FM999999990.00')
    );
  end if;
$current$;
  v_automatic text := $automatic$
  v_order_total_paise := round(p_grand_total * 100)::bigint;
  v_available_coins_paise := greatest(
    0,
    public.get_retailer_available_credit_paise(p_retailer_id)
  );
  v_coins_used_paise := least(v_available_coins_paise, v_order_total_paise);
  if p_expected_coins_used_paise <> v_coins_used_paise then
    raise exception 'COIN_BALANCE_CHANGED: the available coin balance changed after the quote.' using errcode = '40001';
  end if;

  if v_coins_used_paise > 0 then
    perform public.check_and_debit_retailer_wallet(
      p_retailer_id,
      v_order.id,
      v_coins_used_paise,
      'order:' || v_order.id::text,
      coalesce(p_collected_by, p_retailer_id),
      'Order ' || v_order.order_number || ' — ₹' || to_char(p_grand_total, 'FM999999990.00')
    );
  end if;
$automatic$;
  v_balance_current text := $current_balance$
  v_coins_balance_after_paise := null;
  update public.orders
     set coins_used_paise = v_coins_used_paise
   where id = v_order.id;
  if v_coins_used_paise > 0 then
    v_coins_balance_after_paise := greatest(
      0,
      public.get_retailer_available_credit_paise(p_retailer_id)
    );
    update public.orders
       set coins_balance_after_paise = v_coins_balance_after_paise
     where id = v_order.id;
  end if;
$current_balance$;
  v_balance_old text := $old_balance$
  v_coins_balance_after_paise := greatest(
    0,
    public.get_retailer_available_credit_paise(p_retailer_id)
  );
  update public.orders
     set coins_balance_after_paise = v_coins_balance_after_paise
   where id = v_order.id;
$old_balance$;
  v_replay_current text := $current_replay$
    if v_existing.coins_used_paise is not null then
      v_ledger_coins_paise := v_existing.coins_used_paise;
    else
      select coalesce(sum(w.amount_paise), 0)
        into v_ledger_coins_paise
        from public.retailer_wallet_ledger w
       where w.retailer_id = p_retailer_id
         and w.reference_type = 'order'
         and w.reference_id = v_existing.id
         and w.transaction_type = 'ORDER_DEBIT'
         and not w.is_reversed;
    end if;
$current_replay$;
  v_replay_old text := $old_replay$
    select coalesce(sum(w.amount_paise), 0)
      into v_ledger_coins_paise
      from public.retailer_wallet_ledger w
     where w.retailer_id = p_retailer_id
       and w.reference_type = 'order'
       and w.reference_id = v_existing.id
       and w.transaction_type = 'ORDER_DEBIT'
       and not w.is_reversed;
$old_replay$;
begin
  v_definition := pg_get_functiondef(v_signature);
  if position(v_current in v_definition) = 0
     or position(v_balance_current in v_definition) = 0
     or position(v_replay_current in v_definition) = 0 then
    raise exception '0125 rollback: create_order_atomic source changed; refusing unsafe rewrite';
  end if;
  v_definition := replace(v_definition, v_current, v_automatic);
  v_definition := replace(v_definition, v_balance_current, v_balance_old);
  v_definition := replace(v_definition, v_replay_current, v_replay_old);
  execute v_definition;
  alter table public.orders drop column coins_used_paise;
end;
$rollback_optional_coins$;

commit;
