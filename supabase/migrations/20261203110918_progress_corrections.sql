create table public.progress_corrections (
  id uuid primary key,
  post_id uuid not null references public.posts on delete cascade,
  lot_id uuid references public.lots on delete cascade,
  kind text not null, target_id uuid not null, quantity integer,
  old_no text, new_no text, detail text not null,
  actor_id uuid not null, actor_name text not null,
  created_at timestamptz not null default now()
);
create index on public.progress_corrections(kind,target_id);
create index on public.progress_corrections(post_id);
alter table public.progress_corrections enable row level security;
revoke all on public.progress_corrections from public,anon,authenticated;
grant select on public.progress_corrections to authenticated;
create policy member_read on public.progress_corrections for select to authenticated using ((select app_private.is_member(false)));

create view public.progress_reversible_moves with(security_invoker=true) as
with inbound as (
 select h.id,h.post_id,h.lot_id,l.lot_no,h.created_at,
   case when h.movement_type='quantity_correction' then coalesce(h.correction_quantity,0) else 0 end as original_loss,
   coalesce(h.from_order_process_id,r.order_process_id) as source_id,h.to_order_process_id dest_id,
   s.id as start_id,
   case when s.id is not null then '製造待ち'
        when h.from_order_process_id is null and src.outsource_sent_date is null then format('第%s工程 %s（実績登録前）',src.process_order,src.process_name)
        else format('第%s工程 %s',src.process_order,src.process_name) end as source_name,
   case when dst.id is null then '梱包在庫' else format('第%s工程 %s',dst.process_order,dst.process_name) end as dest_name,
   least(r.amount,h.quantity-coalesce((select sum(c.quantity) from public.progress_corrections c where c.kind='move' and c.target_id=h.id),0)) as unreturned,
   case when h.to_order_process_id is null then (select sum(greatest(0,i.current_stock-i.allocated_stock)) from public.inventory_items i where i.lot_id=h.lot_id)
        else b.quantity end as at_destination
 from public.process_transfer_history h join public.production_results r on r.id=h.source_result_id and r.post_id=h.post_id and r.lot_id=h.lot_id
 join public.order_processes src on src.id=r.order_process_id and src.post_id=h.post_id
 join public.lots l on l.id=h.lot_id and l.post_id=h.post_id and not coalesce(l.deleted,false)
 left join public.order_processes dst on dst.id=h.to_order_process_id
 left join public.outsource_starts s on s.id::text=h.idempotency_key
 left join public.lot_process_balance b on b.lot_id=h.lot_id and b.order_process_id=h.to_order_process_id
 where h.movement_type in ('process_transfer','quantity_correction','manufacturing_result','stock_in')
)
select *, greatest(0,least(unreturned,coalesce(at_destination,0)-coalesce(sum(unreturned) over
 (partition by lot_id,dest_id order by created_at desc,id desc rows between unbounded preceding and 1 preceding),0)))::integer as available
from inbound;
revoke all on public.progress_reversible_moves from public,anon;
grant select on public.progress_reversible_moves to authenticated;

create function public.correct_progress(p_post uuid,p_kind text,p_target uuid,p_quantity integer,p_new_no text,p_key uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  previous public.progress_corrections;
  move public.process_transfer_history;
  choice public.progress_reversible_moves;
  receipt public.outsource_receipts;
  lot public.lots;
  src public.order_processes;
  res public.production_results;
  stock public.inventory_items;
  actor text;
  description text;
  restored_loss integer := 0;
begin
  perform app_private.assert_access(false);
  if p_key is null or p_kind is null or p_kind not in ('move','receipt','rename')
    or (p_kind='rename' and p_quantity is not null) or (p_kind<>'rename' and p_new_no is not null)
    then raise exception '訂正内容を確認してください'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key::text,0));
  select * into previous from public.progress_corrections where id=p_key;
  if found then
    if (previous.post_id,previous.kind,previous.target_id,previous.quantity,previous.new_no)
      is distinct from (p_post,p_kind,p_target,p_quantity,nullif(trim(p_new_no),'')) then raise exception '処理内容が一致しません'; end if;
    return;
  end if;
  perform 1 from public.posts where id=p_post and "delete" is not true and shipment_closed_at is null for update;
  if not found then raise exception '対象受注が見つかりません'; end if;
  select coalesce(nullif(display_name,''),login_id) into strict actor from public.app_profiles where id=auth.uid();
  if p_kind<>'rename' and coalesce(p_quantity,0)<=0 then raise exception '戻す数量を入力してください'; end if;

  if p_kind='receipt' then
    select * into strict receipt from public.outsource_receipts where id=p_target and post_id=p_post for update;
    if exists(select 1 from public.order_processes where id=receipt.source_id and locked) then raise exception '外注工程がロックされています'; end if;
    if p_quantity>receipt.remaining then raise exception '製造待ちの数量を超えています'; end if;
    update public.outsource_receipts set remaining=remaining-p_quantity where id=p_target;
    update public.order_processes set completed_amount=completed_amount-p_quantity, outsource_returned_date=null,
      completed_date=(select max(r.returned_date) from public.outsource_receipts r where r.source_id=receipt.source_id
        and r.quantity>coalesce((select sum(c.quantity) from public.progress_corrections c where c.kind='receipt' and c.target_id=r.id),0)
          +case when r.id=p_target then p_quantity else 0 end),
      outsource_status='sent',updated_at=now() where id=receipt.source_id and completed_amount>=p_quantity;
    if not found then raise exception '外注実績が変更されています'; end if;
    description:=format('外注戻り %s の取消（製造待ち → 外注中）',receipt.returned_date);
  elsif p_kind='rename' then
    select * into strict lot from public.lots where id=p_target and post_id=p_post and not coalesce(deleted,false) for update;
    p_new_no:=nullif(trim(p_new_no),'');
    if p_new_no is null or p_new_no=lot.lot_no then raise exception '訂正後のロットNoを入力してください'; end if;
    update public.lots set lot_no=p_new_no,updated_at=now() where id=lot.id;
    update public.inventory_items set lot_no=p_new_no where lot_id=lot.id;
    update public.inventory_allocations set lot_no=p_new_no where lot_id=lot.id;
    update public.shipments set lot_no=p_new_no where lot_id=lot.id;
    if not exists(select 1 from public.lots where id<>lot.id and post_id=p_post and lot_no=lot.lot_no and not coalesce(deleted,false)) then
      update public.posts set lot_no=p_new_no where id=p_post and lot_no=lot.lot_no;
      update public.production_schedules set lot_no=p_new_no where post_id=p_post and lot_no=lot.lot_no;
    end if;
    description:=format('ロットNo訂正：%s → %s',lot.lot_no,p_new_no);
  elsif p_kind='move' then
    select * into strict move from public.process_transfer_history where id=p_target and post_id=p_post for update;
    select * into strict lot from public.lots where id=move.lot_id and not coalesce(deleted,false) for update;
    select * into strict res from public.production_results where id=move.source_result_id for update;
    select * into strict src from public.order_processes where id=res.order_process_id for update;
    if src.locked or exists(select 1 from public.order_processes where id=move.to_order_process_id and locked) then raise exception '対象工程がロックされています'; end if;
    if move.to_order_process_id is not null then
      perform 1 from public.lot_process_balance where lot_id=lot.id and order_process_id=move.to_order_process_id for update;
    else
      select * into strict stock from public.inventory_items where lot_id=lot.id for update;
    end if;
    select * into strict choice from public.progress_reversible_moves where id=move.id;
    if p_quantity>choice.available then raise exception '戻せる数量を超えています。次工程・出荷・引当の状況を確認してください'; end if;
    if move.movement_type='quantity_correction' and p_quantity=choice.unreturned then
      restored_loss:=coalesce(move.correction_quantity,0);
    end if;
    if choice.dest_id is not null then
      update public.lot_process_balance set quantity=quantity-p_quantity,updated_at=now()
        where lot_id=lot.id and order_process_id=choice.dest_id and quantity>=p_quantity;
    else
      update public.inventory_items set current_stock=current_stock-p_quantity,updated_at=now() where id=stock.id and current_stock-allocated_stock>=p_quantity;
      if not found then raise exception '出荷・引当済みの数量は戻せません'; end if;
      update public.lots set inventory_amount=inventory_amount-p_quantity,status='in_process',updated_at=now() where id=lot.id and inventory_amount>=p_quantity;
    end if;
    if not found then raise exception '対象の残数が変更されています'; end if;

    if choice.start_id is not null then
      update public.outsource_receipts set remaining=remaining+p_quantity where id=(select receipt_id from public.outsource_starts where id=choice.start_id);
      update public.lots set quantity=quantity-p_quantity,measured_amount=measured_amount-p_quantity,updated_at=now() where id=lot.id;
    else
      if move.from_order_process_id is null then
        -- The original registration created the lot quantity. Its normal entry point
        -- creates that quantity again when the corrected result is registered.
        update public.lots set quantity=quantity-p_quantity,measured_amount=measured_amount-p_quantity,updated_at=now() where id=lot.id;
      else
        insert into public.lot_process_balance(post_id,order_process_id,lot_id,process_name,process_order,quantity)
        values(p_post,src.id,lot.id,src.process_name,src.process_order,p_quantity+restored_loss)
        on conflict(lot_id,order_process_id) do update set quantity=public.lot_process_balance.quantity+excluded.quantity,updated_at=now();
      end if;
      update public.order_processes set completed_amount=completed_amount-p_quantity,updated_at=now()
        where id=src.id and completed_amount>=p_quantity;
      if not found then raise exception '工程実績が変更されています'; end if;
      if res.schedule_id is not null then
        update public.production_schedules set press_completed_amount=greatest(0,press_completed_amount-p_quantity) where id=res.schedule_id;
      end if;
      if move.outsource_remainder_schedule_id is not null then
        update public.outsource_remainder_schedules set moved_amount=moved_amount-p_quantity,
          returned_date=case when moved_amount>p_quantity then returned_date end,updated_at=now()
          where id=move.outsource_remainder_schedule_id and moved_amount>=p_quantity;
        if not found then raise exception '追加日程の実績が変更されています'; end if;
      elsif src.outsource_sent_date is not null then
        update public.order_processes set outsource_returned_date=null,outsource_status='sent' where id=src.id;
      end if;
    end if;
    if res.amount=p_quantity then delete from public.production_results where id=res.id;
    else update public.production_results set amount=amount-p_quantity where id=res.id; end if;
    if choice.start_id is null then
      update public.order_processes set completed_date=(select max(date) from public.production_results where order_process_id=src.id)
        where id=src.id;
      if res.schedule_id is not null then
        update public.production_schedules set press_completed_date=(select max(date) from public.production_results where schedule_id=res.schedule_id)
          where id=res.schedule_id;
      end if;
    end if;
    description:=format('%s ／ %s：%s → %s（元の移動 %s）',lot.lot_no,case when choice.start_id is null then '工程戻し' else '製造開始取消' end,
      choice.dest_name,choice.source_name,move.created_at at time zone 'Asia/Tokyo');
    if restored_loss>0 then description:=description||format(' ／ 同時に差し引いた%s個も前工程へ復元',restored_loss); end if;
  else raise exception '操作が不正です'; end if;
  insert into public.progress_corrections(id,post_id,lot_id,kind,target_id,quantity,old_no,new_no,detail,actor_id,actor_name)
    values(p_key,p_post,lot.id,p_kind,p_target,p_quantity,lot.lot_no,p_new_no,description,auth.uid(),actor);
end $$;
revoke all on function public.correct_progress(uuid,text,uuid,integer,text,uuid) from public,anon;
grant execute on function public.correct_progress(uuid,text,uuid,integer,text,uuid) to authenticated;
notify pgrst,'reload schema';
