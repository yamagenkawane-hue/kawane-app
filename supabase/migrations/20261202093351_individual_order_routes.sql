begin;

-- Membership survives shipment and cancellation; operational rows are never archived here.
create table public.individual_order_routes (
  post_id uuid primary key references public.posts(id) on delete cascade
);
alter table public.individual_order_routes enable row level security;
revoke all on public.individual_order_routes from public, anon, authenticated;
grant select, insert on public.individual_order_routes to authenticated;
create policy route_manager_read on public.individual_order_routes for select to authenticated
  using ((select app_private.is_member(true)));
create policy route_manager_insert on public.individual_order_routes for insert to authenticated
  with check ((select app_private.is_member(true)));

create view public.v_active_order_routes with (security_invoker=true) as
select p.id, p.order_no, p.product_name, p.customer_name,
       r.post_id is not null as individual
from public.v_posts_with_master p
left join public.individual_order_routes r on r.post_id=p.id
where p."delete" is not true and p.shipment_closed_at is null
  and p.order_amount > (select coalesce(sum(s.quantity),0) from public.shipments s
    where s.cancelled is not true and (s.post_id=p.id or (s.post_id is null and s.order_no=p.order_no)));

create view public.v_order_route_started with (security_invoker=true) as
select op.post_id, max(op.process_order) as last_started
from public.order_processes op
where op.locked or op.completed_amount > 0 or op.completed_date is not null
   or op.outsource_sent_date is not null or op.outsource_returned_date is not null
   or exists (select 1 from public.lot_process_balance b where b.order_process_id=op.id)
   or exists (select 1 from public.production_results pr where pr.order_process_id=op.id)
group by op.post_id;
revoke all on public.v_active_order_routes, public.v_order_route_started from public,anon,authenticated;
grant select on public.v_active_order_routes, public.v_order_route_started to authenticated;

create function public.ensure_order_route(p_post_id uuid) returns void
language plpgsql security invoker set search_path=public as $$
begin
  perform app_private.assert_access(false);
  perform 1 from posts where id=p_post_id for update;
  if not exists(select 1 from order_processes where post_id=p_post_id) then
    perform create_order_processes_for_post(p_post_id);
  end if;
end $$;

create function public.edit_individual_order_route(
  p_post_id uuid, p_action text, p_process_id uuid default null,
  p_name text default null, p_amount integer default null, p_ids uuid[] default null
) returns void language plpgsql security invoker set search_path=public as $$
declare
  target posts%rowtype;
  step order_processes%rowtype;
  boundary integer;
  last_position integer;
  movable uuid[];
  positions integer[];
  idx integer;
begin
  perform app_private.assert_access(true);
  select * into strict target from posts where id=p_post_id for update;
  if not exists(select 1 from v_active_order_routes where id=p_post_id) then
    raise exception '出荷済みまたは対象外の注番です';
  end if;
  if p_action='activate' then
    perform ensure_order_route(p_post_id);
    insert into individual_order_routes(post_id) values(p_post_id) on conflict do nothing;
    return;
  end if;
  if not exists(select 1 from individual_order_routes where post_id=p_post_id) then
    raise exception '先に対象注番を追加してください';
  end if;
  perform 1 from order_processes where post_id=p_post_id order by id for update;
  select coalesce(max(last_started),0) into boundary from v_order_route_started where post_id=p_post_id;
  select coalesce(max(process_order),0) into last_position from order_processes where post_id=p_post_id;
  if p_action in ('save','add') and coalesce(btrim(p_name),'')='' then
    raise exception '工程名を入力してください';
  end if;
  if p_action='add' then
    insert into order_processes(post_id,order_no,product_id,customer_id,product_code,product_name,
      customer_name,process_name,process_order,planned_amount)
    values(target.id,target.order_no,target.product_id,target.customer_id,target.product_code,
      target.product_name,target.customer_name,btrim(p_name),last_position+1,target.order_amount);
  elsif p_action='reorder' then
    select array_agg(id order by process_order), array_agg(process_order order by process_order)
      into movable,positions from order_processes where post_id=p_post_id and process_order>boundary;
    if movable is null or p_ids is null or cardinality(movable)<>cardinality(p_ids)
      or not (p_ids @> movable and movable @> p_ids) then
      raise exception '未着手の工程を再読み込みしてください';
    end if;
    update order_processes set process_order=process_order+last_position where id=any(movable);
    for idx in 1..cardinality(p_ids) loop
      update order_processes set process_order=positions[idx],updated_at=now() where id=p_ids[idx];
    end loop;
  elsif p_action in ('save','delete') then
    select * into strict step from order_processes where id=p_process_id and post_id=p_post_id;
    if step.process_order<=boundary then raise exception '着手済みの工程は変更できません'; end if;
    if p_action='save' then
      if p_amount is null or p_amount<0 then raise exception '予定数量を確認してください'; end if;
      update order_processes set process_name=btrim(p_name),planned_amount=p_amount,
        product_process_id=case when process_name=btrim(p_name) then product_process_id end,
        subcontractor_id=case when process_name=btrim(p_name) then subcontractor_id end,
        updated_at=now() where id=step.id;
    else
      if (select count(*) from order_processes where post_id=p_post_id)=1 then
        raise exception '少なくとも1工程を残してください';
      end if;
      delete from order_processes where id=step.id;
      for step in select * from order_processes where post_id=p_post_id and process_order>step.process_order order by process_order loop
        update order_processes set process_order=step.process_order-1 where id=step.id;
      end loop;
    end if;
  else
    raise exception '指定された操作は実行できません';
  end if;
end $$;
revoke all on function public.ensure_order_route(uuid), public.edit_individual_order_route(uuid,text,uuid,text,integer,uuid[]) from public,anon;
grant execute on function public.ensure_order_route(uuid), public.edit_individual_order_route(uuid,text,uuid,text,integer,uuid[]) to authenticated,service_role;
commit;
