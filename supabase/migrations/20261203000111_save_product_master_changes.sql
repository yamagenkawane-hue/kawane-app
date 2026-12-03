begin;

create function public.save_product_master_changes(changes jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  change jsonb;
  patch jsonb;
  previous public.product_master%rowtype;
  updated public.product_master%rowtype;
  customer text;
  column_name text;
begin
  if app_private.is_member(true) is not true then
    raise exception '管理者権限が必要です' using errcode = '42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' then
    raise exception '変更一覧が不正です';
  end if;
  for change in select value from jsonb_array_elements(changes) order by value->>'id' loop
    patch := change->'values';
    if jsonb_typeof(patch) is distinct from 'object' or patch = '{}' or
       jsonb_typeof(change->'expected') is distinct from 'object' then
      raise exception '変更項目が不正です';
    end if;
    select * into previous from public.product_master
      where id = (change->>'id')::uuid for update;
    if not found then raise exception '製品が変更または削除されています。再読込してください'; end if;
    for column_name in select jsonb_object_keys(patch) loop
      if column_name not in ('product_code','product_name','customer_id','standard','unit','unit_weight','plan_amount') then
        raise exception '変更できない項目です';
      end if;
      if to_jsonb(previous)->column_name is distinct from (change->'expected')->column_name then
        raise exception '製品 % は他の操作で変更されています。再読込してください', previous.product_code;
      end if;
    end loop;
    updated := jsonb_populate_record(previous, patch);
    if (patch ? 'product_code' and coalesce(btrim(updated.product_code),'') = '') or
       (patch ? 'product_name' and coalesce(btrim(updated.product_name),'') = '') then
      raise exception '製品コードと製品名を入力してください';
    end if;
    if patch ? 'customer_id' then
      select customer_name into customer from public.customer_master where id = updated.customer_id;
      if updated.customer_id is not null and not found then raise exception '得意先が見つかりません'; end if;
      updated.customer_name := customer;
    end if;
    update public.product_master set
      product_code = updated.product_code, product_name = updated.product_name,
      customer_id = updated.customer_id, customer_name = updated.customer_name,
      standard = updated.standard, unit = updated.unit, unit_weight = updated.unit_weight,
      plan_amount = updated.plan_amount where id = previous.id;
    if not found then raise exception '製品を更新できません'; end if;
  end loop;
end;
$$;
revoke all on function public.save_product_master_changes(jsonb) from public, anon;
grant execute on function public.save_product_master_changes(jsonb) to authenticated;

commit;
