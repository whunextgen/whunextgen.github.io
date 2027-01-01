-- 0809 GPU 集群的同步由正则自己的程序办
--   原来由外部程序经 /mcp 读写。现在集群上跑一个小同步程序（deploy/cluster），每分钟主动来正则取单、办完报回。
--   正则不连集群，不存集群的地址、口令和私钥。
--   一、方式三档 cluster_sync_state.mode：off 关（默认，照旧由外部程序办）、shadow 试看（只读集群，报回准备怎么改，不写业务数据）、on 开。只有中心负责人在网页上能换。
--   二、专用令牌 scope = cluster：只有中心负责人在网页上能建，只能取单和报回，读不到任何视图、调不了任何别的操作（接口层和这里各核一遍）。
--   三、报回时仍走原来的函数（report_cluster_*、ack_cluster_quota、finish_cluster_*），权限、通知、记录不变；每轮内容一样的不重复记回执。
--   四、开着的时候，经普通访问令牌来的同一类回写一律不收，免得两个程序同时办；网页照旧。
--   五、开账号默认要有「直接授予资源额度」权限的人同意才进取单，中心负责人可以改成不用同意。不进待办，也不另发通知。
--   六、过期的卡时不再被过期以后的用量抵掉：每天记一次已用累计，用量只从当天还有效的各笔里扣。此前没有任何一笔到过期，现有的数不变。
--   可重复执行。
-- 指南：已同步（web/src/guide.tsx「GPU 卡时：集群账号、额度和用量」、docs/manual/resource.md 9.1、docs/manual/director.md 第六节、docs/cluster-sync.md）

-- ---------- 一、表 ----------
create table if not exists cluster_sync_state (
  only_one    boolean primary key default true check (only_one),
  mode        text not null default 'off' check (mode in ('off', 'shadow', 'on')),
  auto_open   boolean not null default false,                         -- 开账号不用人同意
  seen_at     timestamptz,                                            -- 程序最近一次来取单
  local_write boolean,                                                -- 集群那台机器上是否允许改动
  last_at     timestamptz,
  last_ok     boolean,
  last_mode   text,
  counts      jsonb not null default '{}',                            -- 节点、研究单元、用户各多少
  plan        jsonb not null default '[]',                            -- 试看时准备做的
  items       jsonb not null default '[]',                            -- 对不上、停手的
  errors      jsonb not null default '[]',                            -- 没办成的，逐条一句话
  shadow_at   timestamptz,
  shadow_open int
);
insert into cluster_sync_state (only_one) values (true) on conflict (only_one) do nothing;
select seal('cluster_sync_state');

-- 已经做过的改动，一条一行
create table if not exists cluster_sync_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  kind       text not null check (kind ~ '^[a-z_]{1,30}$'),
  project_id uuid references project(id) on delete set null,
  username   text check (length(username) <= 32),
  a          numeric,
  b          numeric,
  note       text check (length(note) <= 200)
);
create index if not exists cluster_sync_log_at on cluster_sync_log (at desc);
select seal('cluster_sync_log');

alter table cluster_request add column if not exists approved_by uuid references app_user(id);
alter table cluster_request add column if not exists approved_at timestamptz;

alter table api_token drop constraint if exists api_token_scope_check;
alter table api_token add constraint api_token_scope_check check (scope in ('full', 'talent_ingest', 'mail_sync', 'mail_delivery', 'cluster'));

-- ---------- 二、共用的判断 ----------
create or replace function cluster_sync_mode() returns text language sql stable security definer set search_path = public as
$$ select coalesce((select mode from cluster_sync_state), 'off') $$;

-- 新申请是不是要等人同意
create or replace function cluster_sync_wait() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select mode = 'on' and not auto_open from cluster_sync_state), false) $$;

create or replace function cluster_sync_director() returns void language plpgsql stable set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  if app_via() like 'token:%' then raise exception '请在网页「资源 › 集群」办理' using errcode = '42501'; end if;
end $$;

-- 开着的时候不收普通访问令牌来的回写；同步程序自己的通道是 cluster
create or replace function cluster_sync_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if app_via() like 'token:%' and current_setting('app.channel', true) is distinct from 'cluster' and cluster_sync_mode() = 'on' then
    raise exception 'GPU 集群现在由正则自己的同步程序办，不再收外部程序的回写。请停掉外部同步程序；要人工办理请在网页「资源 › 集群」';
  end if;
end $$;

-- 取单、报回只认这一种令牌：范围对、没停用、没过期、持有人仍是中心负责人
create or replace function cluster_sync_token(p_token uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' or current_setting('app.channel', true) is distinct from 'cluster'
     or not exists (select 1 from api_token where id = p_token and user_id = app_uid() and scope = 'cluster' and revoked_at is null and expires_at > now()) then
    raise exception '请使用集群同步专用令牌' using errcode = '42501';
  end if;
end $$;

-- 程序报来的清单只留认得的几项，长度、条数都有上限
create or replace function cluster_sync_clean(p jsonb) returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', v->>'kind',
      'project', case when v->>'project' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then v->>'project' end,
      'user', case when v->>'user' ~ '^[a-z_][a-z0-9_.-]{0,31}$' then v->>'user' end,
      'a', case when jsonb_typeof(v->'a') = 'number' then v->'a' end, 'b', case when jsonb_typeof(v->'b') = 'number' then v->'b' end,
      'note', left(v->>'note', 200))) order by n), '[]')
  from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]' end) with ordinality x(v, n)
  where n <= 300 and jsonb_typeof(v) = 'object' and v->>'kind' ~ '^[a-z_]{1,30}$'
$$;

-- ---------- 三、网页上办的 ----------
create or replace function create_cluster_token(p_name text, p_hash text, p_tail text, p_days int) returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  perform cluster_sync_director();
  rid := create_api_token(p_name, p_hash, p_tail, true, p_days);
  update api_token set scope = 'cluster' where id = rid;
  return rid;
end $$;

create or replace function set_cluster_sync_mode(p_mode text, p_confirm boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare s cluster_sync_state;
begin
  perform cluster_sync_director();
  if p_mode is null or p_mode not in ('off', 'shadow', 'on') then raise exception '方式只能是关、试看或开'; end if;
  select * into s from cluster_sync_state for update;
  if s.mode = p_mode then return; end if;
  if p_mode <> 'off' and not exists (select 1 from api_token t join app_user u on u.id = t.user_id
      where t.scope = 'cluster' and t.revoked_at is null and t.expires_at > now() and u.active and u.role = 'director') then
    raise exception '先建集群同步令牌';
  end if;
  if p_mode = 'on' and not coalesce(p_confirm, false) then
    if s.shadow_at is null or s.shadow_at < now() - interval '24 hours' then raise exception '最近 24 小时没有试看过。先试看一轮，或确认后直接打开'; end if;
    if coalesce(s.shadow_open, 0) > 0 then raise exception '试看里还有 % 处对不上。先处理，或确认后直接打开', s.shadow_open; end if;
  end if;
  update cluster_sync_state set mode = p_mode;
  insert into audit_log (actor, action, entity, detail) values (app_uid(), 'update', 'cluster_sync_state', jsonb_build_object('from', s.mode, 'to', p_mode, 'confirm', coalesce(p_confirm, false)));
end $$;

create or replace function set_cluster_auto_open(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform cluster_sync_director();
  if p_on is null then raise exception '须写明要不要人同意'; end if;
  update cluster_sync_state set auto_open = p_on where auto_open <> p_on;
  if found then insert into audit_log (actor, action, entity, detail) values (app_uid(), 'update', 'cluster_sync_state', jsonb_build_object('auto_open', p_on)); end if;
end $$;

-- 同意给这个人开集群账号。要本人在网页上点，令牌不能代点
create or replace function approve_cluster_request(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('resource.grant');
  if app_via() like 'token:%' then raise exception '请在网页「资源 › 集群」办理' using errcode = '42501'; end if;
  update cluster_request set approved_by = app_uid(), approved_at = now() where id = p_id and status = 'open' and approved_at is null;
  if not found and not exists (select 1 from cluster_request where id = p_id and status = 'open') then raise exception '没有这份待开通的申请，可能已经撤回或办结'; end if;
end $$;

-- ---------- 四、取单 ----------
-- 只给同步要用的：研究单元只有编号和 QOS 名，人只有集群用户名。研究单元名称、姓名、邮箱都不给
create or replace function cluster_sync_take(p_token uuid, p_write boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare s cluster_sync_state; cur date := token_period(app_today()); prev date := token_period(app_today()) - 14;
begin
  perform cluster_sync_token(p_token);
  update cluster_sync_state set seen_at = now(), local_write = coalesce(p_write, false) returning * into s;
  if s.mode is null or s.mode = 'off' then return jsonb_build_object('mode', 'off'); end if;
  return jsonb_build_object('mode', s.mode, 'period', cur, 'prev', prev,
    'period_at', extract(epoch from cur::timestamp at time zone 'Asia/Shanghai')::bigint, 'now', extract(epoch from now())::bigint,
    'units', coalesce((select jsonb_agg(to_jsonb(u) order by u.qos) from (
      select p.id, coalesce(p.cluster_qos, cluster_qos_name(p.code)) as qos, p.active,
        greatest(0, floor((g.hours - unit_hours_expired(p.id)) * 60))::bigint as minutes, cluster_gpu_cap() as cap,
        coalesce((select sum(c.hours) from cluster_usage c where c.project_id = p.id), 0)::float8 as used,
        coalesce((select c.hours from cluster_usage c where c.project_id = p.id and c.period_start = cur), 0)::float8 as used_cur,
        coalesce((select c.hours from cluster_usage c where c.project_id = p.id and c.period_start = prev), 0)::float8 as used_prev,
        case when p.active then coalesce((select jsonb_agg(a.username order by a.username) from cluster_account a join app_user m on m.id = a.user_id
          where a.status = 'ok' and m.active and (m.id = p.owner_id or exists (select 1 from project_member x where x.project_id = p.id and x.user_id = m.id and x.left_on is null))), '[]') else '[]' end as users
      from project p left join lateral (select coalesce(sum(c.hours), 0) as hours, max(c.expires_on) as last_on from compute_grant c where c.project_id = p.id) g on true
      -- 结束不久的也给：名单空着，把挂着的人撤下来，并把最后的用量报齐
      where p.layer = 'paper' and not p.proposed and (p.active or g.last_on >= app_today() - 28)) u), '[]'),
    'keep', coalesce((select jsonb_agg(jsonb_build_object('user', a.username, 'ok', a.status = 'ok') order by a.username) from cluster_account a join app_user m on m.id = a.user_id where m.active and a.status <> 'bad'), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'user', r.username, 'key', r.ssh_key) order by r.created_at) from cluster_request r where r.status = 'open' and (s.auto_open or r.approved_at is not null)), '[]'),
    'closes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'user', c.username) order by c.created_at) from cluster_close c where c.status = 'open'), '[]'));
end $$;

-- ---------- 五、报回 ----------
-- 业务数据只在方式是「开」、程序这一轮也确实动了手（mode = on 且 write）时写，各段互不牵连：一段不合格只记这一段没办成。
-- 其余情形只记结果（准备做什么、对不上的、没办成的）
create or replace function cluster_sync_report(p_token uuid, p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare s cluster_sync_state; m text := p->>'mode'; live boolean; e jsonb; k cluster_ack; h numeric; pid uuid; n int := 0; errs jsonb; found_items jsonb; bad text[] := '{}';
begin
  perform cluster_sync_token(p_token);
  if jsonb_typeof(p) is distinct from 'object' or m is null or m not in ('shadow', 'on') then raise exception '报回的内容有误'; end if;
  select * into s from cluster_sync_state for update;
  -- 已经做了的改动不管方式这会儿改没改，都留一行
  insert into cluster_sync_log (kind, project_id, username, a, b, note)
  select v->>'kind', (select id from project where id = (v->>'project')::uuid), v->>'user', (v->>'a')::numeric, (v->>'b')::numeric, v->>'note' from jsonb_array_elements(cluster_sync_clean(p->'done')) v where m = 'on';
  if s.mode is null or s.mode = 'off' then return jsonb_build_object('mode', 'off', 'applied', 0); end if;
  live := m = 'on' and p->'write' = 'true'::jsonb and s.mode = 'on';
  if live then
    if jsonb_typeof(p->'nodes') = 'array' then
      begin perform report_cluster_nodes(p->'nodes'); exception when others then bad := bad || ('节点：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end if;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p->'requests') = 'array' then p->'requests' else '[]' end) loop
      begin
        if exists (select 1 from cluster_request where id = (e->>'id')::uuid and status = 'open') then perform finish_cluster_request((e->>'id')::uuid, (e->>'ok')::boolean, e->>'note'); n := n + 1; end if;
      exception when others then bad := bad || ('开通申请：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end loop;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p->'closes') = 'array' then p->'closes' else '[]' end) loop
      begin
        if exists (select 1 from cluster_close where id = (e->>'id')::uuid and status = 'open') then perform finish_cluster_close((e->>'id')::uuid, (e->>'ok')::boolean, e->>'note'); n := n + 1; end if;
      exception when others then bad := bad || ('停用单：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end loop;
    if jsonb_typeof(p->'users') = 'array' then
      begin perform report_cluster_users(p->'users'); exception when others then bad := bad || ('用户清单：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end if;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p->'usage') = 'array' then p->'usage' else '[]' end) loop
      begin
        pid := (e->>'project')::uuid; h := (e->>'hours')::numeric;
        -- 一直是 0 的不建行
        if h > 0 or exists (select 1 from cluster_usage where project_id = pid and period_start = (e->>'period')::date) then perform report_cluster_usage(pid, (e->>'period')::date, h); end if;
      exception when others then bad := bad || ('用量：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end loop;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(p->'acks') = 'array' then p->'acks' else '[]' end) loop
      begin
        pid := (e->>'project')::uuid; h := round((e->>'hours')::numeric, 2);
        select * into k from cluster_ack where project_id = pid order by reported_at desc limit 1;
        -- 和上一次一样的不再记：办成的看总额度和名单有没有动，没办成的只看总额度，同一件事只提醒一次
        if k.id is null or k.ok is distinct from (e->>'ok')::boolean or round(k.hours, 2) <> h or (k.ok and e->'changed' = 'true'::jsonb) then
          perform ack_cluster_quota(pid, h, (e->>'ok')::boolean, e->>'note'); n := n + 1;
        end if;
      exception when others then bad := bad || ('执行回执：' || cluster_sync_err(sqlstate, sqlerrm)); end;
    end loop;
    perform e_beat('cluster', '正则自己的同步程序');
  end if;
  found_items := cluster_sync_clean(p->'items');
  select coalesce(jsonb_agg(x), '[]') into errs from (
    select left(v, 300) as x from jsonb_array_elements_text(case when jsonb_typeof(p->'errors') = 'array' then p->'errors' else '[]' end) v limit 20) z;
  errs := errs || to_jsonb(bad[1:20]);
  update cluster_sync_state set last_at = now(), last_ok = jsonb_array_length(errs) = 0, last_mode = case when live then 'on' else 'shadow' end,
    counts = (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(case when jsonb_typeof(p->'counts') = 'object' then p->'counts' else '{}' end) where key in ('nodes', 'units', 'users') and jsonb_typeof(value) = 'number'),
    plan = cluster_sync_clean(p->'plan'), items = found_items, errors = errs,
    shadow_at = case when m = 'shadow' and p->'full' = 'true'::jsonb then now() else shadow_at end,
    shadow_open = case when m = 'shadow' and p->'full' = 'true'::jsonb
      then jsonb_array_length(errs) + (select count(*)::int from jsonb_array_elements(found_items) v where v->>'kind' not in ('busy', 'default_other')) else shadow_open end;
  return jsonb_build_object('mode', s.mode, 'applied', n, 'errors', to_jsonb(bad));
end $$;

create or replace function cluster_sync_err(p_state text, p_msg text) returns text language sql immutable as
$$ select case when p_state in ('P0001', '42501') then left(p_msg, 200) else '数据不合法' end $$;

-- ---------- 六、页面 ----------
create or replace view api.cluster_sync as
  select s.mode, s.auto_open, s.seen_at, s.local_write, s.last_at, s.last_ok, s.last_mode, s.counts, s.errors, s.shadow_at, s.shadow_open,
    (select coalesce(jsonb_agg(v || jsonb_build_object('code', p.code, 'name', p.name) order by n), '[]') from jsonb_array_elements(s.plan) with ordinality x(v, n) left join project p on p.id::text = v->>'project') as plan,
    (select coalesce(jsonb_agg(v || jsonb_build_object('code', p.code, 'name', p.name) order by n), '[]') from jsonb_array_elements(s.items) with ordinality x(v, n) left join project p on p.id::text = v->>'project') as items,
    (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'kind', l.kind, 'user', l.username, 'a', l.a, 'b', l.b, 'note', l.note, 'code', p.code, 'name', p.name) order by l.id desc), '[]')
       from (select * from cluster_sync_log order by id desc limit 30) l left join project p on p.id = l.project_id) as done,
    (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'user_name', u.name, 'username', r.username, 'created_at', r.created_at, 'approved_at', r.approved_at, 'approved_by_name', b.name) order by r.created_at), '[]')
       from cluster_request r join app_user u on u.id = r.user_id left join app_user b on b.id = r.approved_by where r.status = 'open') as requests,
    (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'tail', t.tail, 'expires_at', t.expires_at, 'last_used_at', t.last_used_at) order by t.created_at), '[]')
       from api_token t where t.scope = 'cluster' and t.revoked_at is null and t.expires_at > now()) as tokens,
    app_role() = 'director' as can_act, has_perm('resource.grant') as can_open
  from cluster_sync_state s
  where has_perm('cluster.sync') or has_perm('resource.grant');
grant select on api.cluster_sync to app_api;

-- ---------- 七、卡时到期以后，用量不再从过期的那几笔里扣 ----------
-- 原来只看累计已用、按先买先扣：第一笔过期作废以后再用的卡时，会先去抵作废的那部分，作废的数变小、剩余不减，集群上的总额度跟着往上走。
-- 现在每天记下当期累计（只在数变了时写），按天扣：那一天还有效的各笔才能扣
create table if not exists cluster_usage_day (
  project_id   uuid not null references project(id) on delete cascade,
  period_start date not null,
  on_day       date not null,
  hours        numeric not null,
  primary key (project_id, period_start, on_day)
);
select seal('cluster_usage_day');

create or replace function trg_cluster_usage_day() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.hours = old.hours then return null; end if;
  insert into cluster_usage_day (project_id, period_start, on_day, hours) values (new.project_id, new.period_start, greatest(new.period_start, least(app_today(), new.period_start + 13)), new.hours)
  on conflict (project_id, period_start, on_day) do update set hours = excluded.hours;
  return null;
end $$;
drop trigger if exists usage_day on cluster_usage;
create trigger usage_day after insert or update on cluster_usage for each row execute function trg_cluster_usage_day();
insert into cluster_usage_day (project_id, period_start, on_day, hours)
select project_id, period_start, greatest(period_start, least((reported_at at time zone 'Asia/Shanghai')::date, period_start + 13)), hours from cluster_usage
on conflict do nothing;

create or replace function unit_hours_split(p_project uuid) returns table (left_hours numeric, expired_hours numeric) language plpgsql stable security definer set search_path = public as $$
declare today date := app_today(); used numeric := coalesce((select sum(hours) from cluster_usage where project_id = p_project), 0);
  rem numeric[]; till date[]; d record; need numeric; take numeric; over numeric := 0; i int; l numeric := 0; x numeric := 0;
begin
  select array_agg(hours order by bought_at, id), array_agg(expires_on order by bought_at, id) into rem, till from compute_grant where project_id = p_project;
  if rem is null then return query select 0::numeric, 0::numeric; return; end if;
  if not exists (select 1 from unnest(till) t where t < today) then
    return query select greatest(0, (select sum(r) from unnest(rem) r) - used), 0::numeric;
    return;
  end if;
  for d in select y.on_day, y.cum - coalesce(lag(y.cum) over (partition by y.period_start order by y.on_day), 0) as hours
           from (select period_start, on_day, min(hours) over (partition by period_start order by on_day desc) as cum from cluster_usage_day where project_id = p_project) y order by y.on_day loop
    need := d.hours;
    for i in 1 .. array_length(rem, 1) loop
      exit when need <= 0;
      if till[i] >= d.on_day then take := least(rem[i], need); rem[i] := rem[i] - take; need := need - take; end if;
    end loop;
    over := over + greatest(need, 0);
  end loop;
  -- 超出当天有效各笔的：先扣还有效的，再扣过期的，换得 − 过期 = 已用 + 剩余仍然成立
  for i in 1 .. array_length(rem, 1) loop if till[i] >= today then take := least(rem[i], over); rem[i] := rem[i] - take; over := over - take; end if; end loop;
  for i in 1 .. array_length(rem, 1) loop if till[i] < today then take := least(rem[i], over); rem[i] := rem[i] - take; over := over - take; end if; end loop;
  for i in 1 .. array_length(rem, 1) loop if till[i] >= today then l := l + rem[i]; else x := x + rem[i]; end if; end loop;
  return query select l, x;
end $$;

-- ---------- 八、原有的函数：回写前看一眼方式 ----------
CREATE OR REPLACE FUNCTION public.report_cluster_nodes(p_nodes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e jsonb; nm text; g text; parts text[]; names text[] := '{}';
begin
  perform cluster_sync_guard();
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
end $function$;

CREATE OR REPLACE FUNCTION public.report_cluster_users(p_users jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e jsonb; u text; names text[] := '{}'; r record; n_ok int := 0; n_bad int := 0; n_auto int := 0;
begin
  perform cluster_sync_guard();
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_users is null or jsonb_typeof(p_users) <> 'array' or jsonb_array_length(p_users) = 0 then raise exception '用户清单须为非空数组'; end if;
  if jsonb_array_length(p_users) > 5000 then raise exception '用户清单过长'; end if;
  create temp table if not exists _cu (username text primary key, assoc boolean, email text) on commit drop;
  delete from _cu;
  for e in select * from jsonb_array_elements(p_users) loop
    if jsonb_typeof(e) <> 'object' then raise exception '用户清单的每一项须为对象'; end if;
    u := lower(btrim(coalesce(e ->> 'username', '')));
    if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '用户名有误：%', left(coalesce(e ->> 'username', '（空）'), 40); end if;
    if u = any(names) then raise exception '用户重复：%', u; end if;
    if jsonb_typeof(e -> 'assoc') is distinct from 'boolean' then raise exception '用户 % 须写明 assoc（是否有 Slurm 账户关联）', u; end if;
    names := names || u;
    insert into _cu (username, assoc, email) values (u, (e ->> 'assoc')::boolean, nullif(lower(btrim(left(coalesce(e ->> 'email', ''), 200))), ''));
  end loop;
  -- 清单不完整的保护：一次要让一半以上（且超过 5 个）已核对的用户失效的，疑似读漏，整份不生效
  if (select count(*) from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc)) > 5
     and (select count(*) from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc)) * 2
         > (select count(*) from cluster_account where status = 'ok') then
    raise exception '清单里缺了一半以上已核对的用户，疑似读取不完整，整份不生效；确需批量撤销的请联系中心负责人';
  end if;
  -- 快照：邮箱与某位在用成员的飞书企业邮箱一致、且清单里没有第二个用户用同一个邮箱的，记下这位成员
  delete from cluster_user_seen;
  insert into cluster_user_seen (username, has_assoc, owner_user)
  select c.username, c.assoc,
         case when c.email is not null and (select count(*) from _cu y where y.email = c.email) = 1
              then (select min(x.id::text)::uuid from app_user x where x.active and lower(x.email) = c.email having count(*) = 1) end
  from _cu c;

  -- 待核对的（本人登记的）：集群上有关联且邮箱就是本人的，通过；邮箱属于另一位成员的，不通过；其余留给集群管理员逐个核对
  for r in select a.user_id, s.owner_user from cluster_account a join cluster_user_seen s on s.username = a.username and s.has_assoc
           where a.status = 'pending' and s.owner_user is not null loop
    if r.owner_user = r.user_id then
      perform cluster_account_verdict(r.user_id, true, null); n_ok := n_ok + 1;
    else
      perform cluster_account_verdict(r.user_id, false, '集群上这个用户登记的邮箱属于另一位成员'); n_bad := n_bad + 1;
    end if;
  end loop;
  -- 已通过的：集群上没了这个用户或没了关联
  for r in select a.user_id, (c.username is null) as gone from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc) loop
    perform cluster_account_verdict(r.user_id, false, case when r.gone then '集群上已没有这个用户' else '集群上这个用户没有 Slurm 账户关联' end); n_bad := n_bad + 1;
  end loop;
  -- 自动对应：还没被认领、有关联、邮箱对上了成员，而该成员还没有有效登记，也没被退回过这一对
  for r in select s.username, s.owner_user from cluster_user_seen s
           where s.has_assoc and s.owner_user is not null
             and not exists (select 1 from cluster_account a where a.username = s.username and a.status <> 'bad')
             and not exists (select 1 from cluster_account a where a.user_id = s.owner_user and a.status <> 'bad')
             and not exists (select 1 from cluster_match_block b where b.user_id = s.owner_user and b.username = s.username) loop
    insert into cluster_account (user_id, username, status, source, checked_by, checked_at) values (r.owner_user, r.username, 'ok', 'auto', app_uid(), now())
    on conflict (user_id) do update set username = excluded.username, status = 'ok', source = 'auto', note = null, set_at = now(), checked_by = excluded.checked_by, checked_at = now();
    -- 集群上已有本人的账号，待开通的申请不必再开
    update cluster_request set status = 'cancelled', note = '集群上已有你的账号，已自动对应', done_at = now() where user_id = r.owner_user and status = 'open';
    perform notify_user(/*lv*/('token:info')::name, /*lv*/r.owner_user, format('正则按集群上登记的邮箱，把集群用户名 %s 对应到你。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。不是你的账号，请到所在研究单元页的「GPU 卡时」改正。', r.username));
    n_auto := n_auto + 1;
  end loop;
  return jsonb_build_object('users', array_length(names, 1), 'verified', n_ok, 'revoked', n_bad, 'matched', n_auto);
end $function$;

CREATE OR REPLACE FUNCTION public.report_cluster_usage(p_project uuid, p_period date, p_hours numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform cluster_sync_guard();
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if not exists (select 1 from project where id = p_project and layer = 'paper') then raise exception '研究单元不存在'; end if;
  if p_period is null or p_period <> token_period(p_period) or p_period > token_period(app_today()) then raise exception '期次有误：须为某一期的第一天，且不晚于本期'; end if;
  if p_hours is null or p_hours < 0 then raise exception '卡时不能为负'; end if;
  insert into cluster_usage (project_id, period_start, hours, reported_by) values (p_project, p_period, p_hours, app_uid())
  on conflict (project_id, period_start) do update set hours = excluded.hours, reported_by = excluded.reported_by, reported_at = now();
end $function$;

CREATE OR REPLACE FUNCTION public.ack_cluster_quota(p_project uuid, p_hours numeric, p_ok boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p project; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300); aid uuid; who uuid; txt text;
begin
  perform cluster_sync_guard();
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  select * into p from project where id = p_project and layer = 'paper';
  if not found then raise exception '研究单元不存在'; end if;
  if p_hours is null or p_hours < 0 then raise exception '卡时不能为负'; end if;
  insert into cluster_ack (project_id, hours, ok, note, reported_by) values (p_project, p_hours, coalesce(p_ok, false), nt, app_uid()) returning id into aid;
  perform emit_event('cluster_quota', p_project, case when coalesce(p_ok, false) then 'applied' else 'failed' end, null, null,
    jsonb_build_object('ack_id', aid, 'hours', p_hours, 'note', nt));
  if not coalesce(p_ok, false) then
    txt := format('集群没能按新额度设好研究单元「%s」的 QOS（%s，%s 小时）%s。请资源岗核对后重办；办好后集群下一轮回执会更新。',
      p.name, coalesce(p.cluster_qos, cluster_qos_name(p.code)), p_hours, coalesce('：' || nt, ''));
    perform e_tell_perm(/*lv*/('token:log')::name, /*lv*/'resource.grant', txt, '#/resource/cluster');
    perform e_tell(/*lv*/('token:log')::name, /*lv*/p.owner_id, txt, '#/unit/' || p.id);
    select bought_by into who from compute_grant where project_id = p_project order by bought_at desc limit 1;
    if who is distinct from p.owner_id then perform e_tell(/*lv*/('token:log')::name, /*lv*/who, txt, '#/unit/' || p.id); end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.finish_cluster_request(p_id uuid, p_ok boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q cluster_request; n text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  perform cluster_sync_guard();
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  select * into q from cluster_request where id = p_id for update;
  if not found or q.status <> 'open' then raise exception '没有这份待开通的申请'; end if;
  if p_ok is null then raise exception '须写明是否开通'; end if;
  if p_ok then perform cluster_request_done(p_id); return; end if;
  if n is null then raise exception '没开通的须写明原因'; end if;
  update cluster_request set status = 'failed', note = n, done_by = app_uid(), done_at = now() where id = p_id;
  perform notify_user(/*lv*/('token:info')::name, /*lv*/q.user_id, format('你申请的集群账号 %s 没有开通：%s。可以改正后重新申请。', q.username, n));
end $function$;

CREATE OR REPLACE FUNCTION public.finish_cluster_close(p_id uuid, p_ok boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c cluster_close; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  perform cluster_sync_guard();
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_ok is null then raise exception '须写明是否办成'; end if;
  update cluster_close set status = case when p_ok then 'done' else 'failed' end, note = nt, done_by = app_uid(), done_at = now()
  where id = p_id and status = 'open' returning * into c;
  if not found then raise exception '没有这张待办的停用单'; end if;
  perform emit_event('cluster_account', c.user_id, case when p_ok then 'closed' else 'close_failed' end, null, null, jsonb_build_object('username', c.username, 'note', nt));
  if not p_ok then
    perform e_tell_perm(/*lv*/('token:action')::name, /*lv*/'resource.grant', format('集群账号 %s 没能停用%s，请资源岗与集群管理员核对', c.username, coalesce('：' || nt, '')), '#/resource/cluster');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.sync_heartbeat(p_name text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p_name = 'cluster' then
    perform cluster_sync_guard();
    if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  elsif p_name = 'apikey' then
    if not has_perm('secret.manage') then raise exception '需要权限：secret.manage' using errcode = '42501'; end if;
  else raise exception '只能是 cluster 或 apikey';
  end if;
  perform e_beat(p_name, nullif(btrim(coalesce(p_note, '')), ''));
end $function$;

CREATE OR REPLACE FUNCTION public.trg_cluster_request_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare nm text; u uuid;
begin
  if tg_op = 'INSERT' then
    select name into nm from app_user where id = new.user_id;
    perform emit_event('cluster_request', new.id, 'created', null, 'open', jsonb_build_object('user_id', new.user_id, 'username', new.username));
    for u in select id from app_user where active and (user_perm(id, 'resource.grant') or user_perm(id, 'cluster.sync')) loop
      perform e_tell(/*lv*/('token:log')::name, /*lv*/u, format('%s 申请开集群账号（用户名 %s），%s', coalesce(nm, '成员'), new.username,
        case when cluster_sync_wait() then '请在「资源 › 集群」的「自动同步」里点「同意开通」' else '集群同步程序下一轮开通；没开通的会回报原因' end), '#/resource/cluster');
    end loop;
  elsif new.status is distinct from old.status then
    perform emit_event('cluster_request', new.id, case new.status when 'done' then 'done' when 'failed' then 'failed' when 'cancelled' then 'cancelled' else new.status end, old.status, new.status);
  end if;
  return null;
end $function$;

revoke all on function cluster_sync_mode(), cluster_sync_wait(), cluster_sync_director(), cluster_sync_guard(), cluster_sync_token(uuid), cluster_sync_clean(jsonb), cluster_sync_err(text, text), trg_cluster_usage_day() from public;
select expose('create_cluster_token(text, text, text, int)', 'set_cluster_sync_mode(text, boolean)', 'set_cluster_auto_open(boolean)', 'approve_cluster_request(uuid)',
  'cluster_sync_take(uuid, boolean)', 'cluster_sync_report(uuid, jsonb)');
