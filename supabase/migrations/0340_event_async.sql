-- 联动底座加固（计划 1-2）：事件分发分同步、异步两种；按对象查事件（各对象页的「动态」）
-- 一、event_rule.mode：sync（默认，与 0328 相同，在同一事务里调用）或 async（写进 event_queue，由定时任务逐条办，失败重试、留下错误）
--     异步处理函数仍是 handler(object_event) returns void；名字以 worker: 开头的，由 worker 取走在库外办（调外部系统），办完回写
-- 二、分发时把事件对象记在事务级设置 fp.obj_kind / fp.obj_id 里，处理函数里写的通知自动挂上这个对象（见 0341）
-- 三、api.object_events：按对象列事件，给正则各对象页和 MCP 用

alter table event_rule add column if not exists mode text not null default 'sync';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'event_rule_mode_check') then
    alter table event_rule add constraint event_rule_mode_check check (mode in ('sync', 'async'));
  end if;
end $$;

create table if not exists event_queue (
  id         bigint generated always as identity primary key,
  event_id   bigint not null references object_event(id) on delete cascade,
  handler    text not null,
  status     text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts   int not null default 0,
  next_at    timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, handler)
);
create index if not exists event_queue_due on event_queue (next_at) where status = 'queued';
select seal('event_queue');

-- 重试参数：最多几次、第一次重试隔几分钟（之后每次翻倍）
insert into path_param (key, value) values ('event_queue_max_attempts', '6'), ('event_queue_backoff_min', '2') on conflict (key) do nothing;

-- 分发：同步的照旧在本事务里调用；异步的入队。处理期间记下当前对象，处理完复原
create or replace function object_event_dispatch() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; ok text := current_setting('fp.obj_kind', true); oi text := current_setting('fp.obj_id', true);
begin
  for r in select handler, mode from event_rule
           where active and obj_kind = new.obj_kind and (event = new.event or event = '*')
           order by id loop
    if r.mode = 'async' then
      insert into event_queue (event_id, handler) values (new.id, r.handler) on conflict do nothing;
    else
      perform set_config('fp.obj_kind', new.obj_kind, true);
      perform set_config('fp.obj_id', coalesce(new.obj_id::text, ''), true);
      execute format('select %s($1)', r.handler) using new;
      perform set_config('fp.obj_kind', coalesce(ok, ''), true);
      perform set_config('fp.obj_id', coalesce(oi, ''), true);
    end if;
  end loop;
  return null;
end $$;

-- 定时任务办异步队列（库内处理函数）：每条在自己的子事务里办，出错只回滚这一条，记下错误，按退避时间重试
create or replace function event_queue_tick(p_limit int default 50) returns int
language plpgsql security definer set search_path to 'public' as $$
declare q record; e object_event; n int := 0; maxa int; back int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  maxa := coalesce((select (value #>> '{}')::int from path_param where key = 'event_queue_max_attempts'), 6);
  back := coalesce((select (value #>> '{}')::int from path_param where key = 'event_queue_backoff_min'), 2);
  -- 取走后半小时没有回音的（worker 中途停了），放回队列
  update event_queue set status = 'queued', updated_at = now() where status = 'running' and updated_at < now() - interval '30 minutes';
  for q in select * from event_queue where status = 'queued' and next_at <= now() and handler !~ '^worker:'
           order by id limit greatest(1, least(coalesce(p_limit, 50), 500)) for update skip locked loop
    select * into e from object_event where id = q.event_id;
    begin
      perform set_config('fp.obj_kind', e.obj_kind, true);
      perform set_config('fp.obj_id', coalesce(e.obj_id::text, ''), true);
      execute format('select %s($1)', q.handler) using e;
      update event_queue set status = 'done', attempts = attempts + 1, last_error = null, updated_at = now() where id = q.id;
    exception when others then
      update event_queue set attempts = attempts + 1, last_error = left(sqlerrm, 300), updated_at = now(),
        status = case when attempts + 1 >= maxa then 'failed' else 'queued' end,
        next_at = now() + make_interval(mins => back * (2 ^ least(attempts, 10))::int)
      where id = q.id;
    end;
    perform set_config('fp.obj_kind', '', true);
    perform set_config('fp.obj_id', '', true);
    n := n + 1;
  end loop;
  return n;
end $$;

-- worker 在库外办的（handler 以 worker: 开头）：取走、回写
create or replace function event_queue_take(p_limit int default 20)
returns table(id bigint, handler text, event jsonb)
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    with t as (
      update event_queue q set status = 'running', updated_at = now()
      where q.id in (select x.id from event_queue x where x.status = 'queued' and x.next_at <= now() and x.handler ~ '^worker:'
                     order by x.id limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked)
      returning q.id, q.handler, q.event_id)
    select t.id, t.handler, to_jsonb(e) from t join object_event e on e.id = t.event_id order by t.id;
end $$;

create or replace function event_queue_done(p_id bigint, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare maxa int; back int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  maxa := coalesce((select (value #>> '{}')::int from path_param where key = 'event_queue_max_attempts'), 6);
  back := coalesce((select (value #>> '{}')::int from path_param where key = 'event_queue_backoff_min'), 2);
  update event_queue set attempts = attempts + 1, updated_at = now(),
    status = case when p_ok then 'done' when attempts + 1 >= maxa then 'failed' else 'queued' end,
    last_error = case when p_ok then null else left(coalesce(p_error, '办理失败'), 300) end,
    next_at = case when p_ok then next_at else now() + make_interval(mins => back * (2 ^ least(attempts, 10))::int) end
  where id = p_id and status in ('running', 'queued');
end $$;

-- 失败的重新排队（中心负责人或有 read.admin 的人）
create or replace function event_queue_retry(p_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not (app_role() = 'director' or has_perm('read.admin')) then raise exception '只有中心负责人能重办' using errcode = '42501'; end if;
  update event_queue set status = 'queued', attempts = 0, next_at = now(), updated_at = now() where id = p_id and status = 'failed';
  if not found then raise exception '这一条不是办理失败的'; end if;
  insert into audit_log (actor, action, entity, entity_id, detail) values (app_uid(), 'UPDATE', 'event_queue', null, jsonb_build_object('id', p_id, 'op', 'retry'));
end $$;

revoke all on function event_queue_tick(int), event_queue_take(int), event_queue_done(bigint, boolean, text) from public;
select expose('event_queue_retry(bigint)');

-- ---------- 按对象查事件 ----------
-- 谁能看哪类对象的事件：人事类要能看人员档案（或就是本人），经费类要能看经费，其余登录即可看
create or replace function object_event_visible(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select app_role() is not null and (
    app_role() = 'director' or has_perm('read.admin')
    or case
      when p_kind in ('person', 'hr', 'salary', 'payroll', 'labor', 'labor_entry', 'term_review', 'assessment', 'admission', 'talent', 'candidate')
        then has_perm('read.people') or exists (select 1 from person x where x.id = p_id and x.user_id = app_uid())
      when p_kind in ('fund_card', 'card', 'fund_project', 'budget_change', 'fund_event')
        then can_see_card(p_id) or has_perm('read.finance')
      when p_kind in ('expense', 'request', 'petty_cash')
        then has_perm('read.finance') or exists (select 1 from expense_request r where r.id = p_id and (r.requested_by = app_uid() or can_see_project(r.project_id)))
             or exists (select 1 from petty_cash c where c.id = p_id and (c.requested_by = app_uid() or can_see_project(c.project_id)))
      else true
    end)
$$;

create or replace view api.object_events as
  select e.id, e.at, e.obj_kind, e.obj_id, e.event, e.from_state, e.to_state,
         e.actor as actor_id, (select name from app_user where id = e.actor) as actor_name,
         e.data
  from object_event e
  where object_event_visible(e.obj_kind, e.obj_id)
  order by e.at desc, e.id desc;
grant select on api.object_events to app_api;

-- 异步队列：给中心负责人和 read.admin 看（设置页、MCP）
create or replace view api.event_queue as
  select q.id, q.handler, q.status, q.attempts, q.next_at, q.last_error, q.created_at, q.updated_at,
         e.obj_kind, e.obj_id, e.event, e.at as event_at
  from event_queue q join object_event e on e.id = q.event_id
  where app_role() = 'director' or has_perm('read.admin')
  order by q.id desc;
grant select on api.event_queue to app_api;
