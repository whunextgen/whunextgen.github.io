-- 研究线（c）三：正则 → Aldine 的同步排队（worker 定时取出，经 Aldine 的接口办，再回报结果）
-- create_project：研究单元成立时按中心模板建项目、以研究单元命名、绑定；建成后共享给名单
-- share_add / share_remove：名单增减、成员离开（t0 的 person.left）时加进或移出绑定的项目
-- comment_add：研讨会上记入的质疑写成绑定项目里的批注，指派给研究单元负责人；批注的回复和解决由定时任务读回（aldine_comment_sync）
-- 正则登录 Aldine 一律以研究单元负责人的身份（与智能体交稿同一条单点登录），Aldine 一侧不改

insert into path_param (key, value) values
  ('aldine_auto_create', 'true'),                    -- 研究单元成立时自动建 Aldine 项目
  ('aldine_unit_template', '"clain-arxiv"'),         -- 中心模板在 Aldine 模板库里的编号（「CLAIN arXiv preprint」）
  ('aldine_resolve_closes_query', 'false')           -- Aldine 上解决批注是否直接把质疑记为已回应（现行：只记回应情况，已回应仍按研讨会规则）
on conflict (key) do nothing;

create table if not exists aldine_op (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind       text not null check (kind in ('create_project', 'share_add', 'share_remove', 'comment_add')),
  unit_id    uuid not null references project(id),
  user_id    uuid references app_user(id),
  query_id   uuid references query(id) on delete cascade,
  payload    jsonb not null default '{}'::jsonb,
  status     text not null default 'pending' check (status in ('pending', 'done', 'failed', 'skipped')),
  tries      int not null default 0,
  last_error text,
  result     jsonb,
  done_at    timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists aldine_op_pending on aldine_op (id) where status = 'pending';
create unique index if not exists aldine_op_once on aldine_op (kind, unit_id, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(query_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'pending';

alter table query add column if not exists aldine_comment_id text;
alter table query add column if not exists aldine_state text check (aldine_state in ('open', 'replied', 'resolved'));
alter table query add column if not exists aldine_replies int not null default 0;
alter table query add column if not exists aldine_reply text;
alter table query add column if not exists aldine_reply_by text;
alter table query add column if not exists aldine_synced_at timestamptz;

create or replace function aldine_queue(p_kind text, p_unit uuid, p_user uuid default null, p_query uuid default null, p_payload jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare v bigint;
begin
  insert into aldine_op (kind, unit_id, user_id, query_id, payload) values (p_kind, p_unit, p_user, p_query, coalesce(p_payload, '{}'::jsonb))
  on conflict do nothing returning id into v;
  if v is not null then perform emit_event('unit', p_unit, 'aldine_queued', null, p_kind, jsonb_build_object('op', v, 'user', p_user, 'query', p_query)); end if;
  return v;
end $$;

-- ---------- 订阅 ----------
create or replace function c_aldine_on_established(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.layer <> 'paper' or p.aldine_project_id is not null then return; end if;
  if not coalesce((c_param('aldine_auto_create', 'true') #>> '{}')::boolean, true) then return; end if;
  perform aldine_queue('create_project', p.id, null, null, jsonb_build_object('name', p.name, 'template', c_param('aldine_unit_template', '"clain-arxiv"') #>> '{}'));
end $$;

-- 绑定后（自动建成、负责人绑定、交稿写回）：把名单里的人都加进去
create or replace function c_aldine_on_bound(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; p project;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.aldine_project_id is null or not p.active then return; end if;
  for r in select distinct m.user_id from project_member m where m.project_id = p.id and m.left_on is null and m.user_id is not null and m.user_id is distinct from p.owner_id loop
    perform aldine_queue('share_add', p.id, r.user_id);
  end loop;
end $$;

create or replace function c_aldine_on_member(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; u uuid := (e.data ->> 'user')::uuid;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.layer <> 'paper' or u is null or u = p.owner_id then return; end if;
  -- 还没绑定的不排：绑定时按当时的名单一并加
  if p.aldine_project_id is null then return; end if;
  if e.event = 'member_added' then
    delete from aldine_op where kind = 'share_remove' and unit_id = p.id and user_id = u and status = 'pending';
    perform aldine_queue('share_add', p.id, u);
  else
    if exists (select 1 from project_member m where m.project_id = p.id and m.user_id = u and m.left_on is null) then return; end if;
    delete from aldine_op where kind = 'share_add' and unit_id = p.id and user_id = u and status = 'pending';
    perform aldine_queue('share_remove', p.id, u);
  end if;
end $$;

-- 成员离开中心（t0 的统一离开办理发 person.left）：从他待过的所有绑定项目里移出
create or replace function c_aldine_on_person_left(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u uuid; r record;
begin
  select user_id into u from person where id = e.obj_id;
  u := coalesce(u, (e.data ->> 'user_id')::uuid, (e.data ->> 'user')::uuid);
  if u is null then return; end if;
  for r in select distinct p.id from project p join project_member m on m.project_id = p.id
           where m.user_id = u and p.layer = 'paper' and p.aldine_project_id is not null and p.owner_id is distinct from u loop
    delete from aldine_op where kind = 'share_add' and unit_id = r.id and user_id = u and status = 'pending';
    perform aldine_queue('share_remove', r.id, u);
  end loop;
end $$;

-- 质疑记入：写成批注（研究单元已绑定的）
create or replace function trg_c_query_created() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('query', new.id, 'created', null, new.status, jsonb_build_object('unit', new.project_id, 'pitch', new.pitch_id, 'axis', new.axis, 'parent', new.parent_id));
  return null;
end $$;
drop trigger if exists zz_c_query_created on query;
create trigger zz_c_query_created after insert on query for each row execute function trg_c_query_created();

create or replace function c_aldine_on_query(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare q query; p project;
begin
  select * into q from query where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  if not found or p.layer <> 'paper' or p.aldine_project_id is null then return; end if;
  perform aldine_queue('comment_add', p.id, p.owner_id, q.id);
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('unit', 'established', 'c_aldine_on_established', '研究单元成立：按中心模板建 Aldine 项目'),
  ('unit', 'aldine_bound', 'c_aldine_on_bound', '绑定 Aldine 项目后共享给名单'),
  ('unit', 'member_added', 'c_aldine_on_member', '名单加人：加进 Aldine 项目'),
  ('unit', 'member_removed', 'c_aldine_on_member', '名单移出：移出 Aldine 项目'),
  ('person', 'left', 'c_aldine_on_person_left', '成员离开：移出所有绑定的 Aldine 项目'),
  ('query', 'created', 'c_aldine_on_query', '质疑记入：写成 Aldine 批注')
on conflict do nothing;

-- ---------- worker 取、回报 ----------
create or replace function aldine_op_take(p_limit int default 20)
returns table (id bigint, kind text, unit_id uuid, unit_name text, aldine text, act_as uuid, owner_name text,
               user_id uuid, user_name text, email text, query_id uuid, body text, payload jsonb)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 研究单元已结束或负责人账号停用的：不再办
  update aldine_op o set status = 'skipped', last_error = '研究单元已结束或负责人账号已停用', updated_at = now()
  from project p left join app_user u on u.id = p.owner_id
  where o.status = 'pending' and p.id = o.unit_id and o.kind in ('create_project', 'comment_add') and (not p.active or not coalesce(u.active, false));
  -- 还没有绑定、也没有在建的：共享和批注无从办
  update aldine_op o set status = 'skipped', last_error = '研究单元还没有绑定 Aldine 项目', updated_at = now()
  from project p
  where o.status = 'pending' and p.id = o.unit_id and o.kind <> 'create_project' and p.aldine_project_id is null
    and not exists (select 1 from aldine_op c where c.unit_id = o.unit_id and c.kind = 'create_project' and c.status = 'pending');
  return query
    select o.id, o.kind, o.unit_id, p.name, p.aldine_project_id, p.owner_id, ou.name,
           o.user_id, mu.name, mu.email, o.query_id,
           case when o.kind = 'comment_add' then format(E'研讨会质疑（%s）：%s%s\n提出：%s；记入：%s', axis_label(q.axis), q.body,
             coalesce((select format('（阶段稿第 %s 页）', d.page) from query_draft d where d.query_id = q.id and d.page is not null limit 1), ''),
             coalesce((select name from app_user where id = q.raised_by), '—'), coalesce((select name from app_user where id = q.recorded_by), '—')) end,
           o.payload
    from aldine_op o join project p on p.id = o.unit_id left join app_user ou on ou.id = p.owner_id
      left join app_user mu on mu.id = o.user_id left join query q on q.id = o.query_id
    where o.status = 'pending' and o.tries < 5 and (o.kind = 'create_project' or p.aldine_project_id is not null)
    order by o.id limit greatest(coalesce(p_limit, 20), 1);
end $$;

create or replace function aldine_op_done(p_id bigint, p_ok boolean, p_result jsonb default null, p_error text default null, p_final boolean default false) returns void
language plpgsql security definer set search_path to 'public' as $$
declare o aldine_op; p project; aid text; other text; nm text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into o from aldine_op where id = p_id for update;
  if not found or o.status <> 'pending' then return; end if;
  select * into p from project where id = o.unit_id for update;
  if coalesce(p_ok, false) then
    update aldine_op set status = 'done', result = p_result, last_error = null, done_at = now(), updated_at = now() where id = p_id;
    if o.kind = 'create_project' then
      aid := lower(p_result ->> 'id');
      if aid is null or aid !~ '^[a-z0-9]{4,20}$' then
        update aldine_op set status = 'failed', last_error = 'Aldine 没有给出项目编号' where id = p_id;
      elsif p.aldine_project_id is null then
        other := aldine_bound_elsewhere(p.id, aid);
        if other is null then
          update project set aldine_project_id = aid where id = p.id;
          perform emit_event('unit', p.id, 'aldine_bound', null, aid, jsonb_build_object('by', 'auto_create'));
          perform notify_sys(p.owner_id, format('研究单元「%s」的 Aldine 项目已按中心模板建好并绑定（%s），名单里的人随后会加进去：%s', p.name, aid, aldine_project_link(aid)));
        end if;
      end if;
    elsif o.kind = 'comment_add' then
      update query set aldine_comment_id = p_result ->> 'comment_id', aldine_state = 'open', aldine_synced_at = now() where id = o.query_id;
      perform emit_event('query', o.query_id, 'aldine_commented', null, 'open', jsonb_build_object('comment', p_result ->> 'comment_id', 'assigned', p_result ->> 'assigned'));
    else
      perform emit_event('unit', o.unit_id, case when o.kind = 'share_add' then 'aldine_shared' else 'aldine_unshared' end, null, null, jsonb_build_object('user', o.user_id));
    end if;
    return;
  end if;
  update aldine_op set tries = tries + 1, last_error = left(coalesce(p_error, '未知原因'), 1000), updated_at = now(),
    status = case when p_final or tries + 1 >= 5 then 'failed' else 'pending' end where id = p_id returning * into o;
  if o.status = 'failed' then
    perform emit_event('unit', o.unit_id, 'aldine_failed', null, o.kind, jsonb_build_object('op', o.id, 'error', o.last_error));
    select name into nm from app_user where id = o.user_id;
    perform notify_sys(p.owner_id, case o.kind
      when 'create_project' then format('研究单元「%s」的 Aldine 项目没能自动建成（%s）。请在 Aldine 按中心模板「CLAIN arXiv preprint」新建项目，再回研究单元主页绑定', p.name, o.last_error)
      when 'share_add' then format('没能把 %s 加进研究单元「%s」的 Aldine 项目（%s），请在 Aldine 的分享设置里手动加', coalesce(nm, '—'), p.name, o.last_error)
      when 'share_remove' then format('没能把 %s 移出研究单元「%s」的 Aldine 项目（%s），请在 Aldine 的分享设置里手动移出', coalesce(nm, '—'), p.name, o.last_error)
      else format('研讨会质疑没能写进研究单元「%s」的 Aldine 项目（%s）', p.name, o.last_error) end);
  end if;
end $$;

-- 要读回的批注：已写进 Aldine、质疑还没回应的
create or replace function aldine_comment_watch()
returns table (query_id uuid, unit_id uuid, aldine text, comment_id text, act_as uuid)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select q.id, p.id, p.aldine_project_id, q.aldine_comment_id, p.owner_id
    from query q join project p on p.id = q.project_id join app_user u on u.id = p.owner_id and u.active
    where q.aldine_comment_id is not null and q.status = 'open' and p.aldine_project_id is not null and p.active
      and coalesce(q.aldine_state, 'open') <> 'resolved'
    order by p.id, q.recorded_at;
end $$;

-- 读回：有新回复、解决了的，记下并告诉提出人和记入的组织者
create or replace function aldine_comment_sync(p_query uuid, p_resolved boolean, p_replies int, p_last_reply text default null, p_last_by text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare q query; p project; st text; closes boolean := coalesce((c_param('aldine_resolve_closes_query', 'false') #>> '{}')::boolean, false);
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into q from query where id = p_query for update;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  st := case when p_resolved then 'resolved' when coalesce(p_replies, 0) > 0 then 'replied' else 'open' end;
  update query set aldine_synced_at = now(), aldine_state = st, aldine_replies = coalesce(p_replies, 0),
    aldine_reply = coalesce(left(p_last_reply, 500), aldine_reply), aldine_reply_by = coalesce(left(p_last_by, 100), aldine_reply_by) where id = p_query;
  if st is not distinct from coalesce(q.aldine_state, 'open') and coalesce(p_replies, 0) <= q.aldine_replies then return; end if;
  perform emit_event('query', p_query, case when st = 'resolved' then 'aldine_resolved' else 'aldine_replied' end, q.aldine_state, st, jsonb_build_object('replies', p_replies));
  if st = 'resolved' and closes and q.status = 'open' then
    update query set status = 'resolved', resolved_period = token_period(app_today()) where id = p_query;
  end if;
  perform notify_sys(u, format('质疑有回应：研究单元「%s」在 Aldine 上%s了这条质疑（%s：%s）%s', p.name,
      case when st = 'resolved' then '解决' else '回复' end, axis_label(q.axis), left(q.body, 60), coalesce('：' || left(p_last_reply, 120), '')))
    from unnest(array[q.raised_by, q.recorded_by]) u where u is not null and u is distinct from p.owner_id;
end $$;

-- 页面看：本研究单元的 Aldine 同步情况（负责人、名单里的人、中心负责人）
create or replace view api.aldine_op as
  select o.id, o.created_at, o.kind, o.unit_id, o.user_id, (select name from app_user where id = o.user_id) as user_name, o.query_id,
         o.status, o.tries, o.last_error, o.done_at
  from aldine_op o
  where app_role() is not null and (can_manage_unit(o.unit_id) or is_on_project(o.unit_id));
grant select on api.aldine_op to app_api;
