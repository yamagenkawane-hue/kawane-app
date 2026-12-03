create function app_private.start_returned_lot(p_receipt uuid,p_date date,p_lot text,p_quantity integer,p_key uuid,p_material text)
returns void language plpgsql security definer set search_path='' as $$
declare
  receipt public.outsource_receipts;
  dest public.order_processes;
  src public.order_processes;
  prior public.outsource_starts;
  lot public.lots;
  result_id uuid;
  after_qty integer;
begin
  perform app_private.assert_access(false);
  p_lot:=nullif(btrim(p_lot),'');
  select * into strict receipt from public.outsource_receipts where id=p_receipt for update;
  select * into prior from public.outsource_starts where id=p_key;
  if found then
    if (prior.receipt_id,prior.started_date,prior.lot_no,prior.quantity) is distinct from (p_receipt,p_date,p_lot,p_quantity)
      then raise exception '登録内容が前回と異なります'; end if;
    return;
  end if;
  if p_lot is null or p_date is null or p_date<receipt.returned_date or p_date>(now() at time zone 'Asia/Tokyo')::date
      or coalesce(p_quantity,0)<=0 or p_quantity>receipt.remaining then raise exception '開始日・ロットNo・製造待ち数量を確認してください'; end if;
  perform 1 from public.posts where id=receipt.post_id and "delete" is not true and shipment_closed_at is null for update;
  if not found then raise exception '有効な受注が見つかりません'; end if;
  select * into strict dest from public.order_processes where id=receipt.target_id for update;
  select * into strict src from public.order_processes where id=receipt.source_id;
  if dest.locked then raise exception '製造工程がロックされています'; end if;
  select * into lot from public.lots where post_id=receipt.post_id and lot_no=p_lot and coalesce(material_lot_no,'')=coalesce(p_material,'') and not coalesce(deleted,false) for update;
  if not found then
    insert into public.lots(post_id,order_no,product_id,customer_id,product_code,product_name,customer_name,lot_no,material_lot_no,lot_type,quantity,measured_amount,status,measured_at)
    values(src.post_id,src.order_no,src.product_id,src.customer_id,src.product_code,src.product_name,src.customer_name,p_lot,p_material,'normal',p_quantity,p_quantity,'in_process',p_date) returning * into lot;
  else
    if not exists(select 1 from public.outsource_starts where lot_id=lot.id and started_date=p_date) then raise exception '別の開始日のロットNoが使用されています'; end if;
    update public.lots set quantity=quantity+p_quantity,measured_amount=coalesce(measured_amount,0)+p_quantity,updated_at=now() where id=lot.id;
  end if;
  insert into public.production_results(post_id,lot_id,order_process_id,process_id,process_name,date,amount)
    values(src.post_id,lot.id,src.id,src.id::text,src.process_name,receipt.returned_date,p_quantity) returning id into result_id;
  insert into public.lot_process_balance(post_id,order_process_id,lot_id,process_name,process_order,quantity,source_result_id)
    values(src.post_id,dest.id,lot.id,dest.process_name,dest.process_order,p_quantity,result_id)
    on conflict(lot_id,order_process_id) do update set quantity=public.lot_process_balance.quantity+excluded.quantity,
    source_result_id=excluded.source_result_id,updated_at=now() returning quantity into after_qty;
  insert into public.process_transfer_history(post_id,lot_id,from_order_process_id,to_order_process_id,from_process_name,to_process_name,
    from_process_order,to_process_order,quantity,movement_type,source_result_id,before_to_quantity,after_to_quantity,reason,idempotency_key)
    values(src.post_id,lot.id,src.id,dest.id,src.process_name,dest.process_name,src.process_order,dest.process_order,p_quantity,'process_transfer',
    result_id,after_qty-p_quantity,after_qty,format('外注戻り %s ／ 製造開始 %s',receipt.returned_date,p_date),p_key::text);
  insert into public.outsource_starts values(p_key,p_receipt,lot.id,p_lot,p_date,p_quantity);
  update public.outsource_receipts set remaining=remaining-p_quantity where id=p_receipt;
end $$;
revoke all on function app_private.start_returned_lot(uuid,date,text,integer,uuid,text) from public,anon,authenticated;

create or replace function public.start_returned_manufacturing(p_receipt uuid,p_date date,p_lot text,p_quantity integer,p_key uuid)
returns void language sql security definer set search_path='' as $$
  select app_private.start_returned_lot(p_receipt,p_date,p_lot,p_quantity,p_key,null)
$$;

create function public.register_returned_manufacturing_result(
  p_order_process_id uuid,p_schedule_id uuid,p_date date,p_amount integer,p_lot_no text,p_material_lot_no text,p_idempotency_key text
) returns void language plpgsql security definer set search_path='' as $$
declare
  dest public.order_processes;
  src public.order_processes;
  lot public.lots;
  prior public.process_transfer_history;
  receipt public.outsource_receipts;
  schedule public.production_schedules;
  balance integer;
  needed integer;
  portion integer;
  history_id uuid;
  key text := 'returned-result:'||p_idempotency_key;
begin
  perform app_private.assert_access(false);
  p_lot_no:=nullif(btrim(p_lot_no),'');
  p_material_lot_no:=nullif(btrim(p_material_lot_no),'');
  if p_lot_no is null or coalesce(p_amount,0)<=0 or nullif(btrim(p_idempotency_key),'') is null or p_date is null
    or p_date>(now() at time zone 'Asia/Tokyo')::date then raise exception '製造日・ロットNo・数量を確認してください'; end if;
  perform pg_advisory_xact_lock(hashtextextended(key,0));
  select * into prior from public.process_transfer_history where idempotency_key=key;
  if found then
    if prior.from_order_process_id is distinct from p_order_process_id or prior.quantity<>p_amount or not exists(
      select 1 from public.production_results r join public.lots l on l.id=r.lot_id where r.id=prior.source_result_id
      and r.date=p_date and r.schedule_id is not distinct from p_schedule_id and l.lot_no=p_lot_no
      and nullif(l.material_lot_no,'') is not distinct from p_material_lot_no) then raise exception '前回と異なる登録内容です'; end if;
    return;
  end if;
  select * into strict dest from public.order_processes where id=p_order_process_id for update;
  perform 1 from public.posts where id=dest.post_id and "delete" is not true and shipment_closed_at is null for update;
  if not found then raise exception '有効な受注が見つかりません'; end if;
  select * into strict src from public.order_processes where post_id=dest.post_id and process_order=1 for update;
  if dest.locked or src.planned_amount<=0 or src.completed_amount<src.planned_amount or src.outsource_sent_date is null
    or dest.id is distinct from (select id from public.order_processes where post_id=src.post_id and process_order>1 order by process_order limit 1)
    or dest.subcontractor_id is not null or dest.process_name ~ '外注|メッキ'
    or not coalesce((select not coalesce(pm.outsourcing,false) and case when pm.process_id in ('manufacturing','cleaning','inspection','measurement','packaging')
      then pm.process_id='manufacturing' else dest.process_name ~ '製造|プレス' end from public.product_processes pp
      join public.process_master pm on pm.id=pp.process_master_id where pp.id=dest.product_process_id),dest.process_name ~ '製造|プレス',false)
    then raise exception '全数戻り後の製造工程を選択してください'; end if;
  if p_schedule_id is not null then
    select * into strict schedule from public.production_schedules where id=p_schedule_id for update;
    if not (schedule.post_id is not distinct from dest.post_id or (schedule.post_id is null and schedule.order_no=dest.order_no
      and app_private.same_lot_product(schedule.product_id,null,schedule.product_name,dest.product_id,dest.product_code,dest.product_name))) is true
      then raise exception '製造予定と注番が一致しません'; end if;
  end if;
  select * into lot from public.lots where post_id=dest.post_id and lot_no=p_lot_no and coalesce(material_lot_no,'')=coalesce(p_material_lot_no,'')
    and not coalesce(deleted,false) for update;
  if lot.measured_at>p_date then raise exception '製造開始日以降を指定してください'; end if;
  select quantity into balance from public.lot_process_balance where lot_id=lot.id and order_process_id=dest.id for update;
  needed:=greatest(0,p_amount-coalesce(balance,0));
  for receipt in select * from public.outsource_receipts where target_id=dest.id and source_id=src.id and remaining>0
    and returned_date<=p_date order by returned_date,id for update loop
    exit when needed=0;
    portion:=least(needed,receipt.remaining);
    perform app_private.start_returned_lot(receipt.id,p_date,p_lot_no,portion,gen_random_uuid(),p_material_lot_no);
    needed:=needed-portion;
  end loop;
  if needed>0 then raise exception '指定した製造日に登録できる外注戻り・対象ロットの数量を超えています'; end if;
  select * into strict lot from public.lots where post_id=dest.post_id and lot_no=p_lot_no and coalesce(material_lot_no,'')=coalesce(p_material_lot_no,'') and not coalesce(deleted,false);
  select quantity into strict balance from public.lot_process_balance where lot_id=lot.id and order_process_id=dest.id for update;
  -- Reserve the untouched portion while the standard transfer consumes the submitted quantity.
  update public.lot_process_balance set quantity=p_amount where lot_id=lot.id and order_process_id=dest.id;
  select movement_history_id into strict history_id from public.transfer_lot_to_next_process(lot.id,dest.id,p_amount,null,key,p_date);
  update public.lot_process_balance set quantity=balance-p_amount where lot_id=lot.id and order_process_id=dest.id;
  update public.process_transfer_history set before_from_quantity=balance,after_from_quantity=balance-p_amount where id=history_id;
  if p_schedule_id is not null then
    update public.production_results set schedule_id=p_schedule_id where id=(select source_result_id from public.process_transfer_history where id=history_id);
    update public.production_schedules set press_completed_amount=coalesce(press_completed_amount,0)+p_amount,
      press_completed_date=greatest(press_completed_date,p_date),updated_at=now() where id=p_schedule_id;
  end if;
end $$;
revoke all on function public.register_returned_manufacturing_result(uuid,uuid,date,integer,text,text,text) from public,anon;
grant execute on function public.register_returned_manufacturing_result(uuid,uuid,date,integer,text,text,text) to authenticated;
notify pgrst,'reload schema';
