alter table public.posts add column shipping_date_override date;
grant update (shipping_date_override) on public.posts to authenticated;

do $migration$
declare
  view_sql text := rtrim(pg_get_viewdef('public.v_posts_with_master'::regclass), E'; \n\r\t');
  packet_sql text;
  packet_oid regprocedure;
begin
  execute format('create or replace view public.v_posts_with_master with (security_invoker=true) as
    select existing.*, p.shipping_date_override from (%s) existing join public.posts p on p.id=existing.id', view_sql);

  -- Keep previously downloaded archives comparable when the optional date is unset.
  packet_oid := coalesce(to_regprocedure('app_private.history_packet_before_actors(uuid)'),
                         'app_private.history_packet(uuid)'::regprocedure);
  packet_sql := pg_get_functiondef(packet_oid);
  if position('to_jsonb(p)' in packet_sql) = 0 then
    raise exception 'Unexpected order archive definition';
  end if;
  execute replace(packet_sql, 'to_jsonb(p)',
    '(case when p.shipping_date_override is null then to_jsonb(p)-''shipping_date_override'' else to_jsonb(p) end)');
end $migration$;
notify pgrst, 'reload schema';
