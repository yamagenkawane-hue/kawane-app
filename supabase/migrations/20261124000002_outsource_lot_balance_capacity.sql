CREATE OR REPLACE FUNCTION public.save_outsource_remainder_schedule(p_id uuid, p_order_process_id uuid, p_quantity integer, p_sent_date date, p_expected_date date, p_returned_date date, p_note text, p_updated_at timestamp with time zone, p_cancelled boolean)
 RETURNS outsource_remainder_schedules
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_source order_processes%rowtype;
  v_record outsource_remainder_schedules%rowtype;
  v_in_process bigint;
  v_post uuid; v_other_reserved integer; v_dispatch_no integer;
begin perform app_private.assert_access('f');
  select post_id into v_post from order_processes where id=p_order_process_id;
  perform 1 from posts where id=v_post and "delete" is not true for update;
  if not found then raise exception '有効な注番が見つかりません'; end if;
  select * into v_source from order_processes where id=p_order_process_id for update;
  if v_source.locked then raise exception 'ロックされた工程の日程は変更できません'; end if;
  if not (v_source.subcontractor_id is not null or v_source.process_name ~ '外注|メッキ'
    or exists(select 1 from product_processes pp join process_master pm on pm.id=pp.process_master_id
      where pp.id=v_source.product_process_id and pm.outsourcing is true)) then raise exception '外注加工の工程ではありません'; end if;
  select * into v_record from outsource_remainder_schedules where id=p_id for update;
  if found then
    if v_record.order_process_id<>p_order_process_id or v_record.cancelled then raise exception '追加日程の対象が一致しません'; end if;
    if v_record.updated_at is distinct from p_updated_at then raise exception '追加日程が更新されています。再読み込みしてください'; end if;
    if v_record.moved_amount>0 and (p_cancelled or v_record.sent_date is distinct from p_sent_date
      or v_record.expected_date is distinct from p_expected_date or v_record.returned_date is distinct from p_returned_date) then
      raise exception '工程移動済みの日程は変更・取消できません';
    end if;
  elsif p_updated_at is not null or p_cancelled then raise exception '追加日程が見つかりません';
  end if;
  if not p_cancelled then
    if p_quantity is null or p_quantity<=0 or p_quantity<coalesce(v_record.moved_amount,0) then raise exception '対象数量を確認してください'; end if;
    if p_sent_date>(now() at time zone 'Asia/Tokyo')::date or p_returned_date>(now() at time zone 'Asia/Tokyo')::date then raise exception '出し日・実績日は本日以前の日付を入力してください'; end if;
    if (p_returned_date is not null and p_sent_date is null) or p_expected_date<p_sent_date or p_returned_date<p_sent_date then raise exception '出し日・予定日・実績日の前後関係を確認してください'; end if;
    select coalesce(sum(quantity-moved_amount),0)::integer into v_other_reserved from outsource_remainder_schedules
      where order_process_id=p_order_process_id and not cancelled and id<>p_id;
    select coalesce(sum(b.quantity), 0) into v_in_process
      from public.lot_process_balance b
      join public.lots l on l.id = b.lot_id and not coalesce(l.deleted, false)
      where b.order_process_id = p_order_process_id and b.quantity > 0;
    if p_quantity-coalesce(v_record.moved_amount,0) >
       greatest(v_source.planned_amount-v_source.completed_amount, v_in_process) - v_other_reserved then
      raise exception '未登録の残数量を超えています。他の追加日程の数量も確認してください';
    end if;
  end if;
  select coalesce(v_record.dispatch_no,coalesce(max(dispatch_no),0)+1) into v_dispatch_no
    from outsource_remainder_schedules where order_process_id=p_order_process_id;
  insert into outsource_remainder_schedules(id,order_process_id,dispatch_no,quantity,sent_date,expected_date,returned_date,note,cancelled)
    values(p_id,p_order_process_id,v_dispatch_no,p_quantity,p_sent_date,p_expected_date,p_returned_date,coalesce(p_note,''),p_cancelled)
    on conflict(id) do update set quantity=excluded.quantity,sent_date=excluded.sent_date,expected_date=excluded.expected_date,
      returned_date=excluded.returned_date,note=excluded.note,cancelled=excluded.cancelled,updated_at=clock_timestamp()
    returning * into v_record;
  -- Preserve initial dates; mirror the current dispatch status for existing screens/guards.
  update order_processes set outsource_status=case
      when exists(select 1 from outsource_remainder_schedules where order_process_id=p_order_process_id and not cancelled and sent_date is not null and returned_date is null) then 'sent'
      when v_source.outsource_returned_date is not null or exists(select 1 from outsource_remainder_schedules where order_process_id=p_order_process_id and not cancelled and returned_date is not null) then 'returned'
      when v_source.outsource_sent_date is not null then 'sent' else 'not_sent' end,
    updated_at=now() where id=p_order_process_id;
  return v_record;
end $function$;

