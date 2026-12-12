-- 联动底座的约定（并行开工前先落地，各条线都在它上面接）
-- 1. 对象状态一变，就调用 emit_event 写一条事件
-- 2. 联动写成处理函数，登记进 event_rule；事件写入后按规则逐个调用
-- 3. 各条线的待办写成视图 todo_src_<线名>，列固定；rebuild_my_todo() 把它们合成 my_todo_all

create table if not exists object_event (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  obj_kind  text not null,
  obj_id    uuid,
  event     text not null,
  from_state text,
  to_state  text,
  actor     uuid,
  data      jsonb not null default '{}'::jsonb
);
create index if not exists object_event_obj on object_event (obj_kind, obj_id, at);
create index if not exists object_event_ev on object_event (obj_kind, event, at);

create table if not exists event_rule (
  id        bigint generated always as identity primary key,
  obj_kind  text not null,
  event     text not null,          -- '*' 表示该对象的全部事件
  handler   text not null,          -- 函数名，签名为 handler(object_event) returns void
  note      text,
  active    boolean not null default true,
  unique (obj_kind, event, handler)
);

create or replace function emit_event(p_obj_kind text, p_obj_id uuid, p_event text,
                                      p_from text default null, p_to text default null,
                                      p_data jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare eid bigint;
begin
  insert into object_event (obj_kind, obj_id, event, from_state, to_state, actor, data)
  values (p_obj_kind, p_obj_id, p_event, p_from, p_to, app_uid(), coalesce(p_data, '{}'::jsonb))
  returning id into eid;
  return eid;
end $$;

-- 同步分发：同一事务里调用各处理函数；处理函数出错整笔回滚，所以处理函数里只做必须一致的事，
-- 发消息一律写 feishu_outbox / notify_user（本身是入队）
create or replace function object_event_dispatch() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  for r in select handler from event_rule
           where active and obj_kind = new.obj_kind and (event = new.event or event = '*')
           order by id loop
    execute format('select %s($1)', r.handler) using new;
  end loop;
  return null;
end $$;

drop trigger if exists object_event_dispatch on object_event;
create trigger object_event_dispatch after insert on object_event
  for each row execute function object_event_dispatch();

-- 待办来源视图的固定列：user_id uuid, kind text, obj_kind text, obj_id uuid,
--   title text, link text, since timestamptz, due date
create or replace function rebuild_my_todo() returns void
language plpgsql security definer set search_path to 'public' as $$
declare q text;
begin
  select string_agg(format('select user_id, kind, obj_kind, obj_id, title, link, since, due from %I', viewname), ' union all ' order by viewname)
    into q from pg_views where schemaname = 'public' and viewname like 'todo\_src\_%';
  if q is null then
    q := 'select null::uuid as user_id, null::text as kind, null::text as obj_kind, null::uuid as obj_id, null::text as title, null::text as link, null::timestamptz as since, null::date as due where false';
  end if;
  execute 'create or replace view my_todo_all as ' || q;
end $$;

select rebuild_my_todo();
