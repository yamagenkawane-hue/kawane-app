create function public.register_first_outsource(
  p_process uuid, p_sent date, p_expected date, p_returned date,
  p_lot text, p_quantity integer, p_key text
) returns void language plpgsql security invoker set search_path = public as $$
declare
  step public.order_processes;
  today date := (now() at time zone 'Asia/Tokyo')::date;
  replay boolean;
begin
  perform app_private.assert_access(false);
  if p_sent is null or p_sent > today or p_expected < p_sent
     or p_returned < p_sent or p_returned > today then
    raise exception '外注の日付を確認してください';
  end if;
  select * into strict step from public.order_processes where id=p_process for update;
  if step.process_order <> 1 or not (step.subcontractor_id is not null
      or coalesce(step.process_name,'') ~ '外注|メッキ'
      or exists (select 1 from public.product_processes pp join public.process_master pm
        on pm.id=pp.process_master_id where pp.id=step.product_process_id and pm.outsourcing)) then
    raise exception '第1工程が外注の受注を選択してください';
  end if;
  if step.locked then raise exception 'ロックされた工程です'; end if;
  if p_returned is not null then
    if nullif(trim(p_lot),'') is null or coalesce(p_quantity,0)<=0 then
      raise exception 'ロットNoと戻った数量を入力してください';
    end if;
    select exists(select 1 from public.process_transfer_history where idempotency_key=p_key) into replay;
    if not replay and p_quantity > step.planned_amount-coalesce(step.completed_amount,0) then
      raise exception '戻った数量が外注残数を超えています';
    end if;
    perform public.register_manufacturing_lot_result(p_process,null,p_returned,p_quantity,p_lot,null,p_key);
    if replay then return; end if;
  elsif nullif(trim(p_lot),'') is not null or p_quantity is not null then
    raise exception '戻り日を入力してください';
  end if;
  update public.order_processes set outsource_sent_date=p_sent, outsource_expected_return_date=p_expected,
    outsource_returned_date=case when completed_amount>=planned_amount then greatest(outsource_returned_date,p_returned) else null end,
    outsource_status=case when completed_amount>=planned_amount then 'returned' else 'sent' end,
    updated_at=now() where id=p_process;
end;
$$;
revoke all on function public.register_first_outsource(uuid,date,date,date,text,integer,text) from public,anon;
grant execute on function public.register_first_outsource(uuid,date,date,date,text,integer,text) to authenticated;
