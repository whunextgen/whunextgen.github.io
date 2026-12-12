-- 待办合并去重：几条线各自登记的待办来源可能指向同一件事（例如劳务待确认），
-- 同一人、同一种待办、同一对象只留一条（取最早的 since）。
create or replace function rebuild_my_todo() returns void
language plpgsql security definer set search_path to 'public' as $$
declare q text;
begin
  select string_agg(format('select user_id, kind, obj_kind, obj_id, title, link, since, due from %I', viewname), ' union all ' order by viewname)
    into q from pg_views where schemaname = 'public' and viewname like 'todo\_src\_%';
  if q is null then
    q := 'select null::uuid as user_id, null::text as kind, null::text as obj_kind, null::uuid as obj_id, null::text as title, null::text as link, null::timestamptz as since, null::date as due where false';
  end if;
  execute 'create or replace view my_todo_all as select distinct on (user_id, kind, obj_kind, coalesce(obj_id::text, title)) user_id, kind, obj_kind, obj_id, title, link, since, due from ('
       || q || ') s order by user_id, kind, obj_kind, coalesce(obj_id::text, title), since nulls last';
end $$;

select rebuild_my_todo();
