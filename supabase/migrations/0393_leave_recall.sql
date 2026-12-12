-- 联动修补 e 线（四）：人离开、研究单元结束时收回资源
-- 订阅 t0 线的 person.left：收回名下全部资源（个人 API 额度与密钥、资产），在办的资源申领撤回并告知单元负责人，
--   集群账号记为不符并登记一张「停用集群账号」单，由集群同步程序经 /mcp 办理后回告
-- 订阅 c 线的 unit.ended：删研究单元的 API key（对账暂停）、撤回未办的 key 操作；未用完的卡时即日作废

create table if not exists cluster_close (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references app_user(id),
  username   text not null,
  reason     text not null check (length(reason) <= 200),
  status     text not null default 'open' check (status in ('open', 'done', 'failed')),
  note       text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(),
  done_by    uuid,
  done_at    timestamptz
);
create unique index if not exists cluster_close_open on cluster_close (user_id) where status = 'open';
select seal('cluster_close');
create trigger audit after insert or update or delete on cluster_close for each row execute function trg_audit();

create or replace view api.cluster_close as
  select c.id, c.user_id, u.name as user_name, c.username, c.reason, c.status, c.note, c.created_at, c.done_at
  from cluster_close c join app_user u on u.id = c.user_id
  where has_perm('cluster.sync') or has_perm('read.resource');
grant select on api.cluster_close to app_api;

-- 集群同步程序办结停用：失败提醒资源岗（进待办）
create or replace function finish_cluster_close(p_id uuid, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c cluster_close; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_ok is null then raise exception '须写明是否办成'; end if;
  update cluster_close set status = case when p_ok then 'done' else 'failed' end, note = nt, done_by = app_uid(), done_at = now()
  where id = p_id and status = 'open' returning * into c;
  if not found then raise exception '没有这张待办的停用单'; end if;
  perform emit_event('cluster_account', c.user_id, case when p_ok then 'closed' else 'close_failed' end, null, null, jsonb_build_object('username', c.username, 'note', nt));
  if not p_ok then
    perform e_tell_perm('resource.grant', format('集群账号 %s 没能停用%s，请资源岗与集群管理员核对', c.username, coalesce('：' || nt, '')), '#/resource/cluster');
  end if;
end $$;

create or replace view todo_src_e_cluster_close as
  select u.id as user_id, 'cluster_close_failed'::text as kind, 'cluster_close'::text as obj_kind, c.id as obj_id,
         format('集群账号 %s 停用没办成', c.username) as title, '#/resource/cluster'::text as link, c.done_at as since, null::date as due
  from cluster_close c join app_user u on u.active and user_perm(u.id, 'resource.grant')
  where c.status = 'failed'
    and not exists (select 1 from cluster_close x where x.user_id = c.user_id and x.created_at > c.created_at);

-- 人离开：obj_id 是人员档案编号（也认账号编号，或 data.user_id）
create or replace function e_person_left(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare uid uuid; nm text; a record; q record; ca cluster_account; n_alloc int := 0; n_req int := 0; lines text[] := '{}'; closing text;
begin
  select user_id, name into uid, nm from person where id = e.obj_id;
  if uid is null and exists (select 1 from app_user where id = e.obj_id) then uid := e.obj_id; end if;
  if uid is null then uid := nullif(e.data->>'user_id', '')::uuid; end if;
  if uid is null then return; end if;
  nm := coalesce(nm, (select name from app_user where id = uid), '成员');
  -- 名下资源全部收回（个人密钥由 trg_allocation_returned 随之删除）
  for a in select x.id, r.name, r.kind from resource_allocation x join resource r on r.id = x.resource_id where x.user_id = uid and x.returned_on is null for update of x loop
    update resource_allocation set returned_on = app_today() where id = a.id;
    perform emit_event('allocation', a.id, 'returned', 'active', 'returned', jsonb_build_object('by', 'left'));
    lines := lines || (a.name || case when a.kind = 'asset' then '（实物待交还）' else '' end);
    n_alloc := n_alloc + 1;
  end loop;
  -- 在办的申领撤回，告知研究单元负责人
  for q in select x.id, x.status, x.purpose, p.owner_id from resource_request x left join project p on p.id = x.project_id
           where x.requested_by = uid and x.status in ('pending', 'reviewed', 'approved') for update of x loop
    update resource_request set status = 'withdrawn', decide_note = concat_ws('；', decide_note, '申请人已离开，自动撤回'), updated_at = now() where id = q.id;
    perform emit_event('resource_request', q.id, 'withdrawn', q.status, 'withdrawn', jsonb_build_object('by', 'left'));
    perform e_tell(q.owner_id, format('%s 已离开，其资源申领「%s」已自动撤回', nm, q.purpose), '#/resource/pool');
    n_req := n_req + 1;
  end loop;
  -- 集群账号：记为不符，登记停用单交同步程序；未开通的开户申请撤回
  select * into ca from cluster_account where user_id = uid;
  if found and ca.status <> 'bad' then
    update cluster_account set status = 'bad', note = '已离开，账号停用', checked_at = now() where user_id = uid;
    insert into cluster_close (user_id, username, reason) values (uid, ca.username, '成员离开') on conflict do nothing;
    closing := ca.username;
  end if;
  update cluster_request set status = 'cancelled', done_at = now(), note = '申请人已离开' where user_id = uid and status = 'open';
  if n_alloc > 0 or n_req > 0 or closing is not null then
    perform e_tell_perm('resource.grant', format('%s 已离开：收回名下资源 %s 项%s；撤回在办申领 %s 项%s', nm, n_alloc,
      case when array_length(lines, 1) > 0 then '（' || array_to_string(lines, '、') || '）' else '' end, n_req,
      case when closing is not null then format('；集群账号 %s 已交同步程序停用', closing) else '' end), '#/resource/stock');
  end if;
end $$;

-- 研究单元结束：obj_id 是研究单元编号
create or replace function e_unit_ended(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; s secret; kid text; hrs numeric; v uuid;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.layer <> 'paper' then return; end if;
  -- API key：撤回未办的操作，删 key、暂停对账，交对账机器人在平台上作废
  update unit_key_op set status = 'cancelled', done_by = app_uid(), done_at = now(), result = '研究单元已结束'
  where project_id = p.id and status = 'open';
  select * into s from secret where owner_kind = 'unit' and owner_id = p.id;
  if found or exists (select 1 from api_grant where project_id = p.id) then
    select key_id into kid from unit_key_ext where project_id = p.id;
    insert into unit_key_off (project_id, reason, by) values (p.id, '研究单元结束', app_uid())
    on conflict (project_id) do update set reason = excluded.reason, by = excluded.by, at = now();
    if s.owner_id is not null then
      insert into unit_key_op (project_id, op, key_tail, key_id, note, created_by)
      values (p.id, 'delete', s.hint, kid, '研究单元结束，收回 key', app_uid()) returning id into v;
      delete from secret where owner_kind = 'unit' and owner_id = p.id;
      perform emit_event('unit_key_op', v, 'created', null, 'open', jsonb_build_object('project_id', p.id, 'op', 'delete', 'by', 'unit_ended'));
    end if;
  end if;
  -- 卡时：未用完、未到期的即日作废（集群侧 api.cluster_quota 也不再列出已结束的单元）
  hrs := unit_hours_left(p.id);
  update compute_grant set expires_on = app_today() - 1 where project_id = p.id and expires_on >= app_today();
  if s.owner_id is not null or hrs > 0 then
    perform e_tell_perm('resource.grant', format('研究单元「%s」已结束：%s%s', p.name,
      case when s.owner_id is not null then 'API key 已删除、对账暂停，已交对账机器人在平台上作废' else '' end,
      case when hrs > 0 then format('%s未用的 %s 小时卡时作废', case when s.owner_id is not null then '；' else '' end, trim_scale(hrs)) else '' end), '#/resource/api');
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'e_person_left', 'e 线：离开时收回资源、撤回申领、停用集群账号'),
  ('unit', 'ended', 'e_unit_ended', 'e 线：研究单元结束时收回 API key 和卡时')
on conflict do nothing;

select rebuild_my_todo();
