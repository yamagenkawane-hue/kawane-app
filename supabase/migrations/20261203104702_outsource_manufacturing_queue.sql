create table public.outsource_receipts (
  id uuid primary key,
  post_id uuid not null references public.posts on delete cascade,
  source_id uuid not null references public.order_processes on delete cascade,
  target_id uuid not null references public.order_processes on delete cascade,
  returned_date date not null,
  quantity integer not null check (quantity > 0),
  remaining integer not null check (remaining between 0 and quantity)
);
create index on public.outsource_receipts(post_id) where remaining > 0;
create table public.outsource_starts (
  id uuid primary key,
  receipt_id uuid not null references public.outsource_receipts on delete cascade,
  lot_id uuid not null references public.lots on delete cascade,
  lot_no text not null,
  started_date date not null,
  quantity integer not null check (quantity > 0)
);
alter table public.outsource_receipts enable row level security;
alter table public.outsource_starts enable row level security;
revoke all on public.outsource_receipts,public.outsource_starts from public,anon,authenticated;
grant select on public.outsource_receipts,public.outsource_starts to authenticated;
create policy member_read on public.outsource_receipts for select to authenticated using ((select app_private.is_member(false)));
create policy member_read on public.outsource_starts for select to authenticated using ((select app_private.is_member(false)));

create function public.receive_for_manufacturing(p_process uuid,p_sent date,p_expected date,p_returned date,p_quantity integer,p_key uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  src public.order_processes;
  dest public.order_processes;
  prior public.outsource_receipts;
begin
  perform app_private.assert_access(false);
  select * into strict src from public.order_processes where id=p_process for update;
  select * into prior from public.outsource_receipts where id=p_key;
  if found then
    if (prior.source_id,prior.quantity,prior.returned_date) is distinct from (p_process,p_quantity,p_returned) then
      raise exception '登録内容が前回と異なります';
    end if;
    return;
  end if;
  select * into strict dest from public.order_processes where post_id=src.post_id and process_order>src.process_order order by process_order limit 1;
  if dest.subcontractor_id is not null or dest.process_name ~ '外注|メッキ' or not coalesce((
    select not coalesce(pm.outsourcing,false) and case when pm.process_id in ('manufacturing','cleaning','inspection','measurement','packaging')
      then pm.process_id='manufacturing' else dest.process_name ~ '製造|プレス' end
    from public.product_processes pp join public.process_master pm on pm.id=pp.process_master_id where pp.id=dest.product_process_id
  ),dest.process_name ~ '製造|プレス',false) then raise exception '次工程が製造の受注を選択してください'; end if;
  -- Share the first-step, access, dispatch date and lock checks with the dispatch form.
  perform public.register_first_outsource(p_process,p_sent,p_expected,null,null,null,p_key::text);
  if p_returned is null or p_returned<p_sent or p_returned>(now() at time zone 'Asia/Tokyo')::date
    or coalesce(p_quantity,0)<=0 or p_quantity>src.planned_amount-coalesce(src.completed_amount,0)
    then raise exception '戻り日と外注残数を確認してください'; end if;
  insert into public.outsource_receipts values(p_key,src.post_id,src.id,dest.id,p_returned,p_quantity,p_quantity);
  update public.order_processes set completed_amount=coalesce(completed_amount,0)+p_quantity,
    completed_date=greatest(completed_date,p_returned),
    outsource_returned_date=case when coalesce(completed_amount,0)+p_quantity>=planned_amount then greatest(completed_date,p_returned) end,
    outsource_status=case when coalesce(completed_amount,0)+p_quantity>=planned_amount then 'returned' else 'sent' end
    where id=src.id;
end $$;

create function public.start_returned_manufacturing(p_receipt uuid,p_date date,p_lot text,p_quantity integer,p_key uuid)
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
  select * into lot from public.lots where post_id=receipt.post_id and lot_no=p_lot and coalesce(material_lot_no,'')='' and not coalesce(deleted,false) for update;
  if not found then
    insert into public.lots(post_id,order_no,product_id,customer_id,product_code,product_name,customer_name,lot_no,lot_type,quantity,measured_amount,status,measured_at)
    values(src.post_id,src.order_no,src.product_id,src.customer_id,src.product_code,src.product_name,src.customer_name,p_lot,'normal',p_quantity,p_quantity,'in_process',p_date) returning * into lot;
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
revoke all on function public.receive_for_manufacturing(uuid,date,date,date,integer,uuid),public.start_returned_manufacturing(uuid,date,text,integer,uuid) from public,anon;
grant execute on function public.receive_for_manufacturing(uuid,date,date,date,integer,uuid),public.start_returned_manufacturing(uuid,date,text,integer,uuid) to authenticated;
