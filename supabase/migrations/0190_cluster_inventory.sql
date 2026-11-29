-- 算力进中台（#186）：集群节点盘点、中台成员与集群用户名的对应、每个研究单元在集群上的 QOS、按课题汇总卡时。
-- 中台仍只记账，Slurm 里的设置由集群一侧执行（docs/cluster-sync.md）：
--   节点由集群一侧每天整份上报（report_cluster_nodes），「代币系统」页据此显示总卡数和可用卡数；
--   集群用户名由成员本人登记（set_cluster_account），集群一侧核对账号存在后才生效（check_cluster_account）；
--   每个研究单元在集群上用一个 QOS，名称由中台定（cluster_qos_name），名单内已核对的集群用户名挂上这个 QOS。

-- ---------- 一、节点盘点 ----------
-- 每天整份覆盖：清单里没有的节点删掉。数据是集群的快照，不进审计日志
create table cluster_node (
  name        text primary key check (name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  partitions  text[] not null default '{}',
  gpu_model   text check (gpu_model is null or length(gpu_model) <= 40),
  gpus        int not null check (gpus between 0 and 64),
  state       text not null check (length(state) between 1 and 60),
  reported_by uuid not null references app_user(id),
  reported_at timestamptz not null default now()
);
select seal('cluster_node');

-- 节点是否可用：按 Slurm 的 State 判断（如 IDLE、MIXED、ALLOCATED 可用；DOWN、DRAIN、FAIL、MAINT 等不可用）
create function cluster_node_usable(p_state text) returns boolean language sql immutable as $$
  select p_state is not null and lower(p_state) !~ '(down|drain|fail|maint|unk|not_resp|power|reboot|inval|futur)'
$$;

create function report_cluster_nodes(p_nodes jsonb) returns int language plpgsql security definer set search_path = public as $$
declare e jsonb; nm text; g text; parts text[]; names text[] := '{}';
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_nodes is null or jsonb_typeof(p_nodes) <> 'array' or jsonb_array_length(p_nodes) = 0 then raise exception '节点清单须为非空数组'; end if;
  if jsonb_array_length(p_nodes) > 1000 then raise exception '节点清单过长'; end if;
  for e in select * from jsonb_array_elements(p_nodes) loop
    if jsonb_typeof(e) <> 'object' then raise exception '节点清单的每一项须为对象'; end if;
    nm := e ->> 'name';
    if nm is null or nm !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' then raise exception '节点名有误：%', left(coalesce(nm, '（空）'), 70); end if;
    if nm = any(names) then raise exception '节点重复：%', nm; end if;
    names := names || nm;
    g := e ->> 'gpus';
    if g is null or g !~ '^\d{1,2}$' or g::int > 64 then raise exception '节点 % 的卡数有误', nm; end if;
    if coalesce(btrim(e ->> 'state'), '') = '' or length(btrim(e ->> 'state')) > 60 then raise exception '节点 % 的状态有误', nm; end if;
    if length(coalesce(btrim(e ->> 'gpu_model'), '')) > 40 then raise exception '节点 % 的卡型过长', nm; end if;
    if e ? 'partitions' and jsonb_typeof(e -> 'partitions') not in ('array', 'null') then raise exception '节点 % 的分区须为数组', nm; end if;
    parts := coalesce((select array_agg(distinct p order by p) from jsonb_array_elements_text(case when jsonb_typeof(e -> 'partitions') = 'array' then e -> 'partitions' else '[]' end) p), '{}');
    if exists (select 1 from unnest(parts) p where p !~ '^[A-Za-z0-9._-]{1,40}$') then raise exception '节点 % 的分区名有误', nm; end if;
    insert into cluster_node (name, partitions, gpu_model, gpus, state, reported_by, reported_at)
    values (nm, parts, nullif(btrim(e ->> 'gpu_model'), ''), g::int, btrim(e ->> 'state'), app_uid(), now())
    on conflict (name) do update set partitions = excluded.partitions, gpu_model = excluded.gpu_model, gpus = excluded.gpus, state = excluded.state,
      reported_by = excluded.reported_by, reported_at = excluded.reported_at;
  end loop;
  delete from cluster_node where not (name = any(names));
  return array_length(names, 1);
end $$;
select expose('report_cluster_nodes(jsonb)');

create view api.cluster_node as
  select n.name, n.partitions, n.gpu_model, n.gpus, n.state, cluster_node_usable(n.state) as usable, n.reported_at
  from cluster_node n where app_role() is not null;
grant select on api.cluster_node to app_api;

-- ---------- 二、中台成员 ↔ 集群用户名 ----------
-- 本人登记，集群一侧核对账号在集群上存在后才生效（status = 'ok'）。改了用户名要重新核对。
-- 被他人误登的，由集群管理员按「未通过」核对，用户名随即让出（唯一性只管没被退回的登记）
create table cluster_account (
  user_id     uuid primary key references app_user(id),
  username    text not null check (username ~ '^[a-z_][a-z0-9_.-]{0,31}$'),
  status      text not null default 'pending' check (status in ('pending', 'ok', 'bad')),
  note        text check (note is null or length(note) <= 300),
  set_at      timestamptz not null default now(),
  checked_by  uuid references app_user(id),
  checked_at  timestamptz
);
create unique index cluster_account_username on cluster_account (username) where status <> 'bad';
select seal('cluster_account');
create trigger audit after insert or update or delete on cluster_account for each row execute function trg_audit();

-- 本人登记或更改集群用户名；留空即撤销
create function set_cluster_account(p_username text) returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(btrim(coalesce(p_username, ''))); me uuid := app_uid();
begin
  if me is null then raise exception '请先登录' using errcode = '42501'; end if;
  if u = '' then delete from cluster_account where user_id = me; return; end if;
  if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '集群用户名格式有误：小写字母、数字、下划线、点或连字符，以字母或下划线开头，最长 32 位'; end if;
  if exists (select 1 from cluster_account where username = u and user_id <> me and status <> 'bad') then
    raise exception '这个集群用户名已有其他成员登记。确属本人的，请联系集群管理员核对';
  end if;
  insert into cluster_account (user_id, username) values (me, u)
  on conflict (user_id) do update set username = excluded.username, status = 'pending', note = null, set_at = now(), checked_by = null, checked_at = null
    where cluster_account.username <> excluded.username or cluster_account.status = 'bad';
end $$;

-- 集群一侧核对：账号在集群上存在才算通过。带上读到的用户名，本人已改过的，这次核对不算
create function check_cluster_account(p_user uuid, p_username text, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare old text; u text := lower(btrim(coalesce(p_username, ''))); n text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_ok is null then raise exception '须写明是否通过'; end if;
  if not p_ok and n is null then raise exception '未通过的须写明原因'; end if;
  select status into old from cluster_account where user_id = p_user and username = u for update;
  if old is null then raise exception '没有这条登记，或本人已改了用户名，请重新读取 cluster_account'; end if;
  update cluster_account set status = case when p_ok then 'ok' else 'bad' end, note = n, checked_by = app_uid(), checked_at = now() where user_id = p_user;
  -- 只在结果变化时通知本人，集群一侧每天复核不会重复打扰
  if old is distinct from (case when p_ok then 'ok' else 'bad' end) then
    perform notify_user(p_user, case when p_ok
      then format('你登记的集群用户名 %s 已核对通过。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。', u)
      else format('你登记的集群用户名 %s 没有通过核对：%s。请到所在研究单元页的「GPU 卡时」改正后重新登记。', u, n) end);
  end if;
end $$;
select expose('set_cluster_account(text)', 'check_cluster_account(uuid, text, boolean, text)');

-- 本人看自己的登记；集群同步的使用人看全部（据此核对待核对的）
create view api.cluster_account as
  select a.user_id, u.name as user_name, a.username, a.status, a.note, a.set_at, a.checked_at
  from cluster_account a join app_user u on u.id = a.user_id
  where a.user_id = app_uid() or has_perm('cluster.sync');
grant select on api.cluster_account to app_api;

-- ---------- 三、研究单元的 QOS ----------
-- 一个研究单元一个 QOS，名称由研究单元编号推出：P-10-03 → unit_p_10_03（Slurm 的 QOS 名不分大小写）
create function cluster_qos_name(p_code text) returns text language sql immutable as $$
  select 'unit_' || trim(both '_' from lower(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]+', '_', 'g')))
$$;

-- 末尾加列：qos（QOS 名称）、cluster_users（名单内已核对的集群用户名）、topic_id（所属课题）；members 每人加 cluster_user（已核对的才有）
create or replace view api.cluster_quota as
  select p.id as project_id, p.code as project_code, p.name as project_name,
         coalesce((select sum(hours) from compute_grant g where g.project_id = p.id), 0) as granted_hours,
         coalesce((select sum(hours) from cluster_usage u where u.project_id = p.id), 0) as used_hours,
         unit_hours_left(p.id) as left_hours,
         (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'name', u.name, 'owner', u.id = p.owner_id,
                   'cluster_user', (select a.username from cluster_account a where a.user_id = u.id and a.status = 'ok')) order by u.name), '[]')
            from app_user u where u.active and (u.id = p.owner_id or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = u.id and m.left_on is null))) as members,
         (select jsonb_build_object('hours', a.hours, 'ok', a.ok, 'note', a.note, 'at', a.reported_at) from cluster_ack a where a.project_id = p.id order by a.reported_at desc limit 1) as last_ack,
         unit_hours_expired(p.id) as expired_hours,
         (select min(g.expires_on) from compute_grant g where g.project_id = p.id and g.expires_on >= app_today()) as next_expiry,
         cluster_qos_name(p.code) as qos,
         (select coalesce(array_agg(a.username order by a.username), '{}') from cluster_account a join app_user u on u.id = a.user_id
           where a.status = 'ok' and u.active and (u.id = p.owner_id or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = u.id and m.left_on is null))) as cluster_users,
         p.parent_id as topic_id
  from project p where p.layer = 'paper' and p.active and not p.proposed and app_role() is not null;

-- ---------- 四、按课题汇总 ----------
create view api.cluster_topic as
  select t.id as topic_id, t.code as topic_code, t.name as topic_name, count(*)::int as units,
         sum(q.granted_hours) as granted_hours, sum(q.used_hours) as used_hours, sum(q.left_hours) as left_hours, sum(q.expired_hours) as expired_hours
  from api.cluster_quota q join project t on t.id = q.topic_id
  group by t.id, t.code, t.name;
grant select on api.cluster_topic to app_api;
