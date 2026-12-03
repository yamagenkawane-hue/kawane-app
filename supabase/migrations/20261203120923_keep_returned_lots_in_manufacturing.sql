create table app_private.returned_lot_registrations (request_key text primary key, payload jsonb not null);
alter table app_private.returned_lot_registrations enable row level security;
revoke all on app_private.returned_lot_registrations from public,anon,authenticated;

create or replace function public.register_returned_manufacturing_result(
  p_order_process_id uuid,p_schedule_id uuid,p_date date,p_amount integer,p_lot_no text,p_material_lot_no text,p_idempotency_key text
) returns void language plpgsql security definer set search_path='' as $$
declare
  dest public.order_processes;
  src public.order_processes;
  input jsonb;
  saved jsonb;
  prior public.process_transfer_history;
  receipt public.outsource_receipts;
  schedule public.production_schedules;

  needed integer;
  portion integer;

  key text := 'returned-result:'||p_idempotency_key;
begin
  perform app_private.assert_access(false);
  p_lot_no:=nullif(btrim(p_lot_no),'');
  p_material_lot_no:=nullif(btrim(p_material_lot_no),'');
  if p_lot_no is null or coalesce(p_amount,0)<=0 or nullif(btrim(p_idempotency_key),'') is null or p_date is null
    or p_date>(now() at time zone 'Asia/Tokyo')::date then raise exception '製造日・ロットNo・数量を確認してください'; end if;
  perform pg_advisory_xact_lock(hashtextextended(key,0));
  input:=jsonb_build_array(p_order_process_id,p_schedule_id,p_date,p_amount,p_lot_no,p_material_lot_no);
  select payload into saved from app_private.returned_lot_registrations where request_key=key;
  if found then
    if saved<>input then raise exception '前回と異なる登録内容です'; end if;
    return;
  end if;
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
  if dest.locked or src.completed_amount<=0 or src.outsource_sent_date is null
    or dest.id is distinct from (select id from public.order_processes where post_id=src.post_id and process_order>1 order by process_order limit 1)
    or dest.subcontractor_id is not null or dest.process_name ~ '外注|メッキ'
    or not coalesce((select not coalesce(pm.outsourcing,false) and case when pm.process_id in ('manufacturing','cleaning','inspection','measurement','packaging')
      then pm.process_id='manufacturing' else dest.process_name ~ '製造|プレス' end from public.product_processes pp
      join public.process_master pm on pm.id=pp.process_master_id where pp.id=dest.product_process_id),dest.process_name ~ '製造|プレス',false)
    then raise exception '外注戻り後の製造工程を選択してください'; end if;
  if p_schedule_id is not null then
    select * into strict schedule from public.production_schedules where id=p_schedule_id for update;
    if not (schedule.post_id is not distinct from dest.post_id or (schedule.post_id is null and schedule.order_no=dest.order_no
      and app_private.same_lot_product(schedule.product_id,null,schedule.product_name,dest.product_id,dest.product_code,dest.product_name))) is true
      then raise exception '製造予定と注番が一致しません'; end if;
  end if;
  needed:=p_amount;
  for receipt in select * from public.outsource_receipts where target_id=dest.id and source_id=src.id and remaining>0
    and returned_date<=p_date order by returned_date,id for update loop
    exit when needed=0;
    portion:=least(needed,receipt.remaining);
    perform app_private.start_returned_lot(receipt.id,p_date,p_lot_no,portion,gen_random_uuid(),p_material_lot_no);
    needed:=needed-portion;
  end loop;
  if needed>0 then raise exception '指定した製造日に登録できる外注戻り・対象ロットの数量を超えています'; end if;
  insert into app_private.returned_lot_registrations(request_key,payload) values(key,input);
end $$;
revoke all on function public.register_returned_manufacturing_result(uuid,uuid,date,integer,text,text,text) from public,anon;
grant execute on function public.register_returned_manufacturing_result(uuid,uuid,date,integer,text,text,text) to authenticated;
notify pgrst,'reload schema';
