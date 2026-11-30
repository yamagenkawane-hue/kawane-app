begin;
create function public.save_daily_department_date(p_post_id uuid, p_department text,
  p_date date, p_schedule_id uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  p public.posts;
  schedule_id uuid;
  remaining integer;
begin
  perform app_private.assert_access(false);
  if p_department is null or p_department not in ('製造G','品質管理G','梱包出荷G') then
    raise exception '部署の指定が正しくありません';
  end if;
  select * into p from public.posts where id=p_post_id for update;
  if not found or p."delete" is true or p.shipment_closed_at is not null then
    raise exception '有効な注番が見つかりません';
  end if;
  select id into schedule_id from public.production_schedules
    where (post_id=p.id or (post_id is null and order_no=p.order_no))
      and coalesce(department,'製造G')=p_department
      and (p_schedule_id is null or id=p_schedule_id)
    order by created_at desc,id limit 1 for update;
  if found then
    update public.production_schedules set press_completed_date=p_date, updated_at=now()
      where id=schedule_id;
  elsif p_schedule_id is not null then
    raise exception '対象の部署予定が見つかりません';
  elsif p_date is not null then
    select greatest(coalesce(p.order_amount,0)-coalesce(sum(quantity),0),0)::integer into remaining
      from public.shipments where post_id=p.id and cancelled is not true;
    insert into public.production_schedules(post_id,order_no,customer_name,product_name,product_id,customer_id,
      press_number,lot_no,planned_start_date,plan_amount,press_completed_amount,press_completed_date,
      shipping_scheduled_end,department,updated_at)
    values(p.id,p.order_no,p.customer_name,p.product_name,p.product_id,p.customer_id,
      '',coalesce(p.lot_no,''),p.planned_start_date,remaining,0,p_date,p.delivery_date,p_department,now());
  end if;
end $$;
revoke all on function public.save_daily_department_date(uuid,text,date,uuid) from public,anon;
grant execute on function public.save_daily_department_date(uuid,text,date,uuid) to authenticated,service_role;
commit;
