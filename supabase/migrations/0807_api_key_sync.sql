-- 0807 研究单元的 API key 由正则自己对账
--   换得额度后的新建、调上限、停用 key，原来由外部的对账机器人读操作单、在平台上办、再报回来。现在由正则的定时任务直接调平台的账户接口。
--   一、方式三档 api_sync_state.mode：off 关（默认，照旧由外部程序办）、shadow 试看（只读平台，记下会怎么办，什么都不改）、on 开。只有中心负责人能换。
--   二、平台授权：中心负责人在 API 页点「连接 GreatRouter」，令牌加密保存（VAULT_KEY，附加数据 api_sync_conn），不进任何 api 视图。
--   三、定时：登记 key 操作时叫醒 apiSync，另外每 4 小时核对一遍（由每小时的 api_sync_tick 判断）；没有事的那一轮不多一次往返。
--   四、办不成的先留着再试，隔 15、30、60、120 分钟，满 5 次才记「没有办成」。新 key 先加密存下再登记，存不进去的下一轮接着存，不重复建。
--   五、开着的时候，经访问令牌来的 set_secret（研究单元）、set_unit_key_id、finish_unit_key_op 一律不收，免得两个程序同时办；网页照旧。
--   六、上限只往上自动调。往下调要有人在网页上点「按累计额度改上限」（unit_key_op.by_hand）。
--   可重复执行。
-- 指南：已同步（web/src/guide.tsx「用名义币换 API 额度和 GPU 卡时」、docs/manual/resource.md 9.2、docs/api-key-sync.md）

-- ---------- 一、表 ----------
create table if not exists api_sync_state (
  only_one      boolean primary key default true check (only_one),
  mode          text not null default 'off' check (mode in ('off', 'shadow', 'on')),
  running_until timestamptz,                                            -- 正在跑的那一轮占着，到时自动放开
  last_at       timestamptz,
  last_ok       boolean,
  last_ok_at    timestamptz,
  last_mode     text,
  last_result   text check (length(last_result) <= 500),
  items         jsonb not null default '[]',                            -- 对不上的研究单元
  keys          jsonb not null default '[]',                            -- 平台上没有归属的 key（名称、尾号、上限、已用）
  shadow_at     timestamptz,
  shadow_open   int
);
insert into api_sync_state (only_one) values (true) on conflict (only_one) do nothing;
select seal('api_sync_state');

-- 平台授权，全中心一份。这张表不进任何 api 视图
create table if not exists api_sync_conn (
  only_one           boolean primary key default true check (only_one),
  status             text not null default 'active' check (status in ('active', 'error')),   -- error：须重新连接
  client_id          text not null check (length(client_id) between 1 and 200),
  access_cipher      text check (access_cipher like 'v1.%' and length(access_cipher) <= 8000),
  refresh_cipher     text check (refresh_cipher like 'v1.%' and length(refresh_cipher) <= 8000),
  access_expires_at  timestamptz,
  version            int not null default 1,
  refresh_lock_until timestamptz,
  connected_by       uuid not null references app_user(id),
  connected_at       timestamptz not null default now(),
  last_error         text check (length(last_error) <= 300)
);
select seal('api_sync_conn');

-- 正在新建的 key，一个研究单元一行，存进中台后删掉。
-- sending：已经请平台建，还没收到回话，再试用同一个 operation_id，平台不会多建；made：拿到了，加密存着，等登记
create table if not exists api_sync_create (
  project_id   uuid primary key references project(id) on delete cascade,
  op_id        uuid not null,
  operation_id text not null check (operation_id ~ '^[A-Za-z0-9_-]{16,80}$'),
  amount       numeric not null check (amount > 0),
  state        text not null default 'sending' check (state in ('sending', 'made')),
  key_id       text check (length(key_id) between 1 and 120),
  cipher       text check (cipher like 'v1.%'),
  hint         text check (length(hint) <= 40),
  tries        int not null default 0,
  next_at      timestamptz,
  created_at   timestamptz not null default now()
);
select seal('api_sync_create');

-- 没办成、留着再试的操作单
create table if not exists api_sync_try (
  op_id   uuid primary key references unit_key_op(id) on delete cascade,
  tries   int not null default 0,
  next_at timestamptz,
  error   text check (length(error) <= 300)
);
select seal('api_sync_try');

alter table unit_key_op add column if not exists by_hand boolean not null default false;
comment on column unit_key_op.by_hand is '调上限：有人在网页上点了「按累计额度改上限」，可以往下调';

-- ---------- 二、共用的判断 ----------
create or replace function api_sync_mode() returns text language sql stable security definer set search_path = public as
$$ select coalesce((select mode from api_sync_state), 'off') $$;

create or replace function api_usd(p_unit text) returns boolean language sql immutable as
$$ select lower(btrim(coalesce(p_unit, ''))) in ('美元', 'usd', '$', 'us$') $$;

create or replace function api_sync_system() returns void language plpgsql stable set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;

create or replace function api_sync_director() returns void language plpgsql stable set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  if app_via() like 'token:%' then raise exception '请在网页「资源 › API」办理' using errcode = '42501'; end if;
end $$;

-- 开着的时候不收访问令牌来的回写
create or replace function api_sync_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if app_via() like 'token:%' and api_sync_mode() = 'on' then
    raise exception '研究单元的 key 现在由正则自己对账，不再收外部程序的回写。请停掉外部对账程序；要改 key 请在网页「资源 › API」办理';
  end if;
end $$;

-- 定时任务借连接人的身份办事：存 key、办结都走原来的函数，权限、通知和记录不变
create or replace function api_sync_actor() returns uuid language sql stable security definer set search_path = public as $$
  select u.id from api_sync_conn c join app_user u on u.id = c.connected_by where c.status = 'active' and u.active and u.role = 'director'
$$;
create or replace function api_sync_as(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  if not p_on then perform set_config('app.uid', '', true); return; end if;
  perform api_sync_system();
  a := api_sync_actor();
  if a is null then raise exception '平台还没有连接'; end if;
  perform set_config('app.uid', a::text, true);
end $$;

-- ---------- 三、叫醒 ----------
create or replace function trg_api_sync_op() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if api_sync_mode() <> 'off' then perform due_wake('apiSync'); end if;
  return null;
end $$;
drop trigger if exists api_sync_op on unit_key_op;
create trigger api_sync_op after insert or update of by_hand on unit_key_op for each row when (new.status = 'open') execute function trg_api_sync_op();

-- 每小时在库里看一次：满 4 小时没有核对过的、到了再试时间却没叫醒的，叫醒 apiSync
create or replace function api_sync_tick() returns int language plpgsql security definer set search_path = public as $$
declare s api_sync_state;
begin
  perform api_sync_system();
  select * into s from api_sync_state;
  if s.mode is null or s.mode = 'off' or api_sync_actor() is null or s.running_until > now() then return 0; end if;
  if s.last_ok_at is null or s.last_ok_at < now() - interval '235 minutes'
     or (s.mode = 'on' and api_sync_next() <= now()) then
    perform due_wake('apiSync');
    return 1;
  end if;
  return 0;
end $$;

-- 开着时，下一件要办的事在什么时候
create or replace function api_sync_next() returns timestamptz language sql stable security definer set search_path = public as $$
  select min(x.t) from (
    select coalesce(t.next_at, o.created_at) as t from unit_key_op o left join api_sync_try t on t.op_id = o.id
     where o.status = 'open' and (o.op = 'delete' or not exists (select 1 from unit_key_off f where f.project_id = o.project_id))
       and not exists (select 1 from api_sync_create c where c.project_id = o.project_id and c.state = 'made' and o.op = 'create')   -- 已经建好、等着登记的，按下面那一行的时间
    union all
    select coalesce(c.next_at, c.created_at) from api_sync_create c
     where c.state = 'made' and not exists (select 1 from unit_key_off f where f.project_id = c.project_id)) x
$$;

create or replace function cron_hourly_sql() returns text[] language sql immutable as $$
  select array['event_queue_tick', 'hr_process_due', 'h_tick', 'i_tick', 'f_tick', 'meeting_schedule_tick', 'meeting_live_tick', 'site_live_tick',
               'coin_tick', 'path_latch_tick', 'resource_tick', 'snapshot_pdf_remind_tick', 'outbox_card_done_tick', 'outbox_alert_tick', 'unit_pause_sync', 'api_sync_tick']
$$;

-- ---------- 四、授权 ----------
-- 存一次新的授权；返回换下来的旧刷新令牌（密文），由接口层到平台作废
create or replace function api_sync_conn_set(p_user uuid, p_client text, p_access text, p_refresh text, p_expires timestamptz) returns table (client_id text, cipher text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare was api_sync_conn;
begin
  perform api_sync_system();
  if not exists (select 1 from app_user where id = p_user and active and role = 'director') then raise exception '由中心负责人办理'; end if;
  if p_access is null or p_refresh is null then raise exception '平台没有给可以续期的令牌'; end if;
  select * into was from api_sync_conn for update;
  insert into api_sync_conn (only_one, client_id, access_cipher, refresh_cipher, access_expires_at, connected_by)
  values (true, p_client, p_access, p_refresh, p_expires, p_user)
  on conflict (only_one) do update set status = 'active', client_id = excluded.client_id, access_cipher = excluded.access_cipher, refresh_cipher = excluded.refresh_cipher,
    access_expires_at = excluded.access_expires_at, version = api_sync_conn.version + 1, refresh_lock_until = null, connected_by = excluded.connected_by, connected_at = now(), last_error = null;
  insert into audit_log (actor, action, entity, detail) values (p_user, 'insert', 'api_sync_conn', '{}'::jsonb);
  if api_sync_mode() <> 'off' then perform due_wake('apiSync'); end if;
  return query select was.client_id, was.refresh_cipher where was.refresh_cipher is not null;
end $$;

create or replace function api_sync_conn_get() returns table (status text, version int, client_id text, access_cipher text, refresh_cipher text, access_expires_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform api_sync_system();
  return query select c.status, c.version, c.client_id, c.access_cipher, c.refresh_cipher, c.access_expires_at from api_sync_conn c;
end $$;

-- 换新前先占住：刷新令牌用过即换，两路同时拿同一个去换，整次授权可能作废
create or replace function api_sync_conn_lock(p_version int) returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  update api_sync_conn set refresh_lock_until = clock_timestamp() + interval '60 seconds'
  where version = p_version and status = 'active' and (refresh_lock_until is null or refresh_lock_until < clock_timestamp());
  return found;
end $$;
create or replace function api_sync_conn_refreshed(p_version int, p_access text, p_refresh text, p_expires timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  update api_sync_conn set access_cipher = p_access, refresh_cipher = coalesce(p_refresh, refresh_cipher), access_expires_at = p_expires,
    version = version + 1, refresh_lock_until = null, last_error = null
  where version = p_version and status = 'active';
  return found;
end $$;
-- p_dead：平台明确不认了，删掉密文、标为须重新连接；其余只放开占位
create or replace function api_sync_conn_failed(p_version int, p_error text, p_dead boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  update api_sync_conn set refresh_lock_until = null, last_error = left(p_error, 300),
    status = case when p_dead then 'error' else status end,
    access_cipher = case when p_dead then null else access_cipher end, refresh_cipher = case when p_dead then null else refresh_cipher end
  where version = p_version;
end $$;

-- 断开：删掉授权，方式回到「关」；返回刷新令牌的密文，由接口层到平台作废
create or replace function api_sync_drop() returns table (client_id text, cipher text) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare was api_sync_conn;
begin
  perform api_sync_director();
  delete from api_sync_conn returning * into was;
  insert into audit_log (actor, action, entity, detail) values (app_uid(), 'delete', 'api_sync_conn', jsonb_build_object('mode', api_sync_mode()));
  update api_sync_state set mode = 'off';
  return query select was.client_id, was.refresh_cipher where was.refresh_cipher is not null;
end $$;

-- ---------- 五、方式、手工对应 ----------
create or replace function set_api_sync_mode(p_mode text, p_confirm boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare s api_sync_state;
begin
  perform api_sync_director();
  if p_mode is null or p_mode not in ('off', 'shadow', 'on') then raise exception '方式只能是关、试看或开'; end if;
  select * into s from api_sync_state for update;
  if s.mode = p_mode then return; end if;
  if p_mode <> 'off' and api_sync_actor() is null then raise exception '先连接 GreatRouter'; end if;
  if p_mode = 'on' and not coalesce(p_confirm, false) then
    if s.shadow_at is null or s.shadow_at < now() - interval '24 hours' then raise exception '最近 24 小时没有试看过。先试看一轮，或确认后直接打开'; end if;
    if coalesce(s.shadow_open, 0) > 0 then raise exception '试看里还有 % 个研究单元对不上。先处理，或确认后直接打开', s.shadow_open; end if;
  end if;
  update api_sync_state set mode = p_mode, last_ok_at = null;
  insert into audit_log (actor, action, entity, detail) values (app_uid(), 'update', 'api_sync_state', jsonb_build_object('from', s.mode, 'to', p_mode, 'confirm', coalesce(p_confirm, false)));
  if p_mode <> 'off' then perform due_wake('apiSync'); end if;
end $$;

-- 按尾号认不出的，由中心负责人指定是平台上的哪一把。只能选最近一次核对里没有归属的
create or replace function bind_unit_key(p_project uuid, p_key_id text) returns void language plpgsql security definer set search_path = public as $$
declare v text := btrim(coalesce(p_key_id, ''));
begin
  perform api_sync_director();
  if not exists (select 1 from api_sync_state s, jsonb_array_elements(s.keys) k where k->>'id' = v) then raise exception '平台上没有这把 key，或已有归属。等下一次核对后再选'; end if;
  if exists (select 1 from unit_key_ext where key_id = v and project_id <> p_project) then raise exception '这把 key 已经对应别的研究单元'; end if;
  perform set_unit_key_id(p_project, v);
  insert into audit_log (actor, action, entity, entity_id, detail) values (app_uid(), 'update', 'unit_key_ext', p_project, jsonb_build_object('key_id', v));
  update api_sync_state set keys = coalesce((select jsonb_agg(k) from jsonb_array_elements(keys) k where k->>'id' <> v), '[]'),
    items = coalesce((select jsonb_agg(i) from jsonb_array_elements(items) i where i->>'project_id' <> p_project::text), '[]');
  if api_sync_mode() <> 'off' then perform due_wake('apiSync'); end if;
end $$;

-- ---------- 六、一轮对账用到的 ----------
-- 开始：占住这一轮，一次给全要用的东西。busy：另一轮还在跑；connected = false：没连接，什么都不办
create or replace function api_sync_begin() returns jsonb language plpgsql security definer set search_path = public as $$
declare s api_sync_state; need record;
begin
  perform api_sync_system();
  select * into s from api_sync_state for update;
  if s.mode is null or s.mode = 'off' then return jsonb_build_object('mode', 'off'); end if;
  if s.running_until > clock_timestamp() then perform due_wake('apiSync', now() + interval '5 minutes'); return jsonb_build_object('mode', s.mode, 'busy', true); end if;
  if api_sync_actor() is null then
    update api_sync_conn set status = 'error', access_cipher = null, refresh_cipher = null, last_error = '连接的人已不是中心负责人' where status = 'active';
    return jsonb_build_object('mode', s.mode, 'connected', false);
  end if;
  update api_sync_state set running_until = clock_timestamp() + interval '10 minutes';
  -- 有额度、没有 key、也没有登记过的（恢复对账的、还没有 key 就直接加了额度的）：登记「新建 key」。办砸过、撤回过的不再自动登记
  if s.mode = 'on' then
    for need in select p.id from project p
             where p.layer = 'paper' and p.active and not p.proposed
               and not exists (select 1 from secret x where x.owner_kind = 'unit' and x.owner_id = p.id)
               and not exists (select 1 from unit_key_off f where f.project_id = p.id)
               and not exists (select 1 from unit_key_op o where o.project_id = p.id and o.status = 'open' and o.op <> 'quota')
               and (select sum(g.quota) from api_grant g where g.project_id = p.id) > 0
               and not exists (select 1 from unit_key_op o where o.project_id = p.id and o.op = 'create' and o.status in ('failed', 'cancelled')
                                and o.created_at >= (select max(g.bought_at) from api_grant g where g.project_id = p.id)) loop
      perform e_api_provision(need.id, '有额度还没有 key，对账时登记');
    end loop;
  end if;
  return jsonb_build_object('mode', s.mode, 'connected', true,
    'units', coalesce((select jsonb_agg(to_jsonb(u) order by u.code) from (
      select p.id as project_id, p.code, p.name, x.owner_id is not null as has_key, x.hint, e.key_id,
             coalesce(g.quota, 0)::float8 as quota, coalesce(g.usd, (select api_usd(r.unit) from resource r where r.unit_key and r.kind = 'api' and r.active), false) as usd,
             exists (select 1 from unit_key_off f where f.project_id = p.id) as paused
      from project p left join secret x on x.owner_kind = 'unit' and x.owner_id = p.id left join unit_key_ext e on e.project_id = p.id
        left join lateral (select sum(a.quota) as quota, bool_and(api_usd(r.unit)) as usd from api_grant a join resource r on r.id = a.resource_id where a.project_id = p.id) g on true
      where p.layer = 'paper' and p.active and not p.proposed and (x.owner_id is not null or g.quota > 0)) u), '[]'),
    'claimed', coalesce((select jsonb_object_agg(e.key_id, e.project_id) from unit_key_ext e), '{}'),
    'ops', coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at) from (
      select k.id, k.project_id, p.code, p.name, k.op, k.key_id, k.key_tail, k.by_hand, k.created_at,
             (k.created_by is not null or not p.active or coalesce(p.unit_status, 'active') <> 'active') as by_person,
             exists (select 1 from unit_key_off f where f.project_id = p.id) as paused,
             coalesce(t.next_at <= now(), true) and not exists (select 1 from api_sync_create c where c.project_id = k.project_id and c.state = 'made' and k.op = 'create') as due
      from unit_key_op k join project p on p.id = k.project_id left join api_sync_try t on t.op_id = k.id where k.status = 'open') o), '[]'),
    'made', coalesce((select jsonb_agg(c.project_id) from api_sync_create c where c.state = 'made' and coalesce(c.next_at <= now(), true) and not exists (select 1 from unit_key_off f where f.project_id = c.project_id)), '[]'),
    'resource', (select jsonb_build_object('id', r.id, 'usd', api_usd(r.unit), 'due', r.balance_on is null or r.balance_on < app_today()) from resource r where r.unit_key and r.kind = 'api' and r.active));
end $$;

-- 建 key 之前先占一行；上一次没收到回话的，返回原来的编号和数额
create or replace function api_sync_claim(p_op uuid, p_amount numeric) returns table (operation_id text, amount float8, fresh boolean, old boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare pid uuid; isnew boolean;
begin
  perform api_sync_system();
  select o.project_id into pid from unit_key_op o where o.id = p_op and o.op = 'create' and o.status = 'open' for update;
  if pid is null or api_sync_mode() <> 'on' then return; end if;   -- 这会儿撤回了或关掉了：不办
  insert into api_sync_create (project_id, op_id, operation_id, amount) values (pid, p_op, 'zz_' || replace(p_op::text, '-', ''), p_amount) on conflict (project_id) do nothing;
  isnew := found;
  return query select c.operation_id, c.amount::float8, isnew, c.created_at < now() - interval '24 hours' from api_sync_create c where c.project_id = pid and c.state = 'sending';
end $$;
create or replace function api_sync_made(p_project uuid, p_key_id text, p_cipher text, p_hint text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  update api_sync_create set state = 'made', key_id = p_key_id, cipher = p_cipher, hint = p_hint where project_id = p_project and state = 'sending';
end $$;
-- 平台明确没有建成的：不留占位
create or replace function api_sync_unclaim(p_project uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  delete from api_sync_create where project_id = p_project and state = 'sending';
end $$;
-- 把加密存着的新 key 登记进中台，和网页上保存走同一个函数，随之办结「新建 key」。建的这会儿又换了额度的，接着登记调上限
create or replace function api_sync_store(p_project uuid) returns text language plpgsql security definer set search_path = public as $$
declare c api_sync_create; q numeric;
begin
  perform api_sync_system();
  select * into c from api_sync_create where project_id = p_project and state = 'made' for update;
  if not found then return 'none'; end if;
  if exists (select 1 from unit_key_off where project_id = p_project) then return 'paused'; end if;
  if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then
    delete from api_sync_create where project_id = p_project;
    return 'has_key';
  end if;
  perform api_sync_as(true);
  perform set_secret('unit', p_project, c.cipher, c.hint);
  perform set_unit_key_id(p_project, c.key_id);
  delete from api_sync_create where project_id = p_project;
  perform api_sync_as(false);
  select coalesce(sum(quota), 0) into q from api_grant where project_id = p_project;
  if round(q, 2) > c.amount then perform e_api_provision(p_project, '建 key 时又换了额度'); end if;
  return 'stored';
end $$;
create or replace function api_sync_store_failed(p_project uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  update api_sync_create set next_at = now() + least(interval '4 minutes' * power(2, tries), interval '4 hours'), tries = tries + 1 where project_id = p_project;
end $$;

-- 按尾号认出来的，把平台编号存下
create or replace function api_sync_matched(p_project uuid, p_key_id text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  if exists (select 1 from unit_key_ext where key_id = p_key_id and project_id <> p_project) then return; end if;
  perform api_sync_as(true);
  perform set_unit_key_id(p_project, p_key_id);
  perform api_sync_as(false);
end $$;

-- 办结。p_quota：在平台上设成了多少；这会儿累计额度又变了的不办结，下一轮接着调
create or replace function api_sync_finish(p_op uuid, p_ok boolean, p_note text, p_quota numeric default null) returns boolean language plpgsql security definer set search_path = public as $$
declare o unit_key_op;
begin
  perform api_sync_system();
  select * into o from unit_key_op where id = p_op and status = 'open' for update;
  if not found then return false; end if;
  if p_quota is not null and round(p_quota, 2) is distinct from (select round(coalesce(sum(quota), 0), 2) from api_grant where project_id = o.project_id) then return false; end if;
  perform api_sync_as(true);
  perform finish_unit_key_op(p_op, p_ok, p_note);
  perform api_sync_as(false);
  delete from api_sync_try where op_id = p_op;
  return true;
end $$;
-- 平台没通、报错：留着再试，满 5 次记「没有办成」。返回是否已经不再试
create or replace function api_sync_retry(p_op uuid, p_error text) returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform api_sync_system();
  if not exists (select 1 from unit_key_op where id = p_op and status = 'open') then return true; end if;
  insert into api_sync_try as t (op_id, tries, next_at, error) values (p_op, 1, now() + interval '15 minutes', left(p_error, 300))
  on conflict (op_id) do update set tries = t.tries + 1, next_at = now() + interval '15 minutes' * power(2, t.tries), error = excluded.error
  returning tries into n;
  if n < 5 then return false; end if;
  perform api_sync_finish(p_op, false, format('试了 %s 次没有办成：%s', n, left(p_error, 200)));
  return true;
end $$;

create or replace function api_sync_balance(p_resource uuid, p_balance numeric) returns void language plpgsql security definer set search_path = public as $$
begin
  perform api_sync_system();
  perform api_sync_as(true);
  perform report_resource_balance(p_resource, p_balance, null);
  perform api_sync_as(false);
end $$;

-- 收尾：记结果，放开占位，排下一次。p_hold：隔多少分钟再来（平台返回的列表不对时用），不填按还没办的单子排
create or replace function api_sync_end(p_mode text, p_ok boolean, p_result text, p_items jsonb default null, p_keys jsonb default null, p_open int default 0, p_hold int default null)
returns void language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  perform api_sync_system();
  update api_sync_state set running_until = null, last_at = now(), last_ok = p_ok, last_mode = p_mode, last_result = left(p_result, 500),
    last_ok_at = case when p_ok and mode = p_mode then now() else last_ok_at end,
    items = coalesce(p_items, items), keys = coalesce(p_keys, keys),
    shadow_at = case when p_ok and p_mode = 'shadow' then now() else shadow_at end, shadow_open = case when p_ok and p_mode = 'shadow' then p_open else shadow_open end;
  if p_mode <> 'on' or api_sync_mode() <> 'on' then return; end if;
  if p_ok then perform e_beat('apikey', '正则自己对账'); end if;
  if api_sync_actor() is null then return; end if;
  t := case when p_hold is null then api_sync_next() else now() + make_interval(mins => p_hold) end;
  if t is not null then perform due_wake('apiSync', greatest(t, now())); end if;
end $$;

-- ---------- 七、页面 ----------
create or replace view api.api_sync as
  select s.mode, coalesce(c.status, 'none') as state, c.connected_at, (select name from app_user where id = c.connected_by) as connected_by_name, c.last_error as conn_error,
         s.last_at, s.last_ok, s.last_mode, s.last_result, s.items, s.keys, s.shadow_at, s.shadow_open,
         r.balance, r.balance_on, r.unit as balance_unit, app_role() = 'director' as can_act
  from api_sync_state s left join api_sync_conn c on true left join resource r on r.unit_key and r.kind = 'api' and r.active
  where has_perm('secret.manage');
grant select on api.api_sync to app_api;

-- ---------- 八、原有的函数 ----------
CREATE OR REPLACE FUNCTION public.set_secret(p_kind text, p_id uuid, p_cipher text, p_hint text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare un project; fresh boolean;
begin
  perform need_perm('secret.manage');
  if p_kind = 'resource' then
    if not exists (select 1 from resource where id = p_id) then raise exception '资源不存在'; end if;
  elsif p_kind = 'allocation' then
    if not exists (select 1 from resource_allocation where id = p_id and returned_on is null) then raise exception '分配记录不存在或已经收回'; end if;
  elsif p_kind = 'unit' then
    perform api_sync_guard();
    select * into un from project where id = p_id;
    if not found or un.layer <> 'paper' or not un.active or un.proposed then raise exception '研究单元不存在或未成立'; end if;
    if p_cipher is not null and p_cipher <> '' and exists (select 1 from unit_key_off where project_id = p_id) then
      raise exception '这个研究单元的对账已暂停（key 已删除），先点「恢复对账」再保存 key';
    end if;
  else raise exception '无效对象';
  end if;
  if p_cipher is null or p_cipher = '' then
    -- 研究单元的 key 清空与「删除 key」同一条路（0430）：写 unit_key_off、建操作单交对账机器人作废、通知负责人
    if p_kind = 'unit' then
      if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_id) then perform request_unit_key_op(p_id, 'delete', '资源岗清空 key'); end if;
      return;
    end if;
    delete from secret where owner_kind = p_kind and owner_id = p_id;
    return;
  end if;
  if p_cipher !~ '^v1\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$' then raise exception '密钥未经加密，拒绝保存'; end if;
  if length(p_hint) > 40 then raise exception '掩码过长'; end if;
  fresh := not exists (select 1 from secret where owner_kind = p_kind and owner_id = p_id);
  insert into secret (owner_kind, owner_id, cipher, hint, set_by) values (p_kind, p_id, p_cipher, p_hint, app_uid())
  on conflict (owner_kind, owner_id) do update set cipher = excluded.cipher, hint = excluded.hint, set_by = excluded.set_by, set_at = now();
  if p_kind = 'unit' then
    delete from unit_key_due where project_id = p_id;
    perform notify_user(/*lv*/('token:info')::name, /*lv*/x.u, format('研究单元「%s」的 API key %s，名单内成员在研究单元页「池子与成果 › 名义币」取用，每次取用均有记录', un.name, case when fresh then '已发放' else '已更换，旧 key 作废' end))
    from (select un.owner_id as u where un.owner_id is not null
          union select m.user_id from project_member m where m.project_id = p_id and m.left_on is null) x;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.set_unit_key_id(p_project uuid, p_key_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text := btrim(coalesce(p_key_id, ''));
begin
  perform need_perm('secret.manage');
  perform api_sync_guard();
  if v = '' or length(v) > 120 then raise exception '平台 key 编号有误'; end if;
  if not exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then raise exception '这个研究单元在中台还没有 key，先存 key 再登记编号'; end if;
  insert into unit_key_ext (project_id, key_id, set_by) values (p_project, v, app_uid())
  on conflict (project_id) do update set key_id = excluded.key_id, set_by = excluded.set_by, set_at = now();
end $function$;

CREATE OR REPLACE FUNCTION public.finish_unit_key_op(p_id uuid, p_ok boolean, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o unit_key_op; p project; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300); txt text;
begin
  perform need_perm('secret.manage');
  perform api_sync_guard();
  if p_ok is null then raise exception '须写明是否办成'; end if;
  update unit_key_op set status = case when p_ok then 'done' else 'failed' end, done_by = app_uid(), done_at = now(), result = nt
  where id = p_id and status = 'open' returning * into o;
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结'; end if;
  select * into p from project where id = o.project_id;
  perform emit_event('unit_key_op', p_id, case when p_ok then 'done' else 'failed' end, 'open', o.status, jsonb_build_object('project_id', o.project_id, 'op', o.op, 'note', nt));
  txt := format('研究单元「%s」的 key 操作（%s）%s%s', p.name, unit_key_op_label(o.op), case when p_ok then '已办成' else '没有办成' end, coalesce('：' || nt, ''));
  perform e_tell(/*lv*/('token:log')::name, /*lv*/o.created_by, txt, '#/resource/api');
  if p.owner_id is distinct from o.created_by and o.op <> 'create' then perform e_tell(/*lv*/('token:log')::name, /*lv*/p.owner_id, txt, '#/unit/' || p.id); end if;
  if not p_ok then perform e_tell_perm(/*lv*/('token:action')::name, /*lv*/'secret.manage', txt || '。请核对后重新发起。', '#/resource/api'); end if;
end $function$;

CREATE OR REPLACE FUNCTION public.request_unit_key_op(p_project uuid, p_op text, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p project; s secret; n text := nullif(btrim(coalesce(p_note, '')), ''); q numeric; v_id uuid; kid text;
begin
  perform need_perm('secret.manage');
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '研究单元不存在或已停用'; end if;
  if p_op not in ('create', 'delete', 'quota') then raise exception '操作只能是新建、删除或调额度上限'; end if;
  if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op <> 'quota') then
    raise exception '这个研究单元有一项 key 操作还没办完，等对账办结后再试';
  end if;
  select coalesce(sum(g.quota), 0) into q from api_grant g where g.project_id = p_project;

  if p_op = 'quota' then
    -- 有人点的「按累计额度改上限」：可以往下调；已有自动登记、还没办的，改成按人点的办
    if api_sync_mode() <> 'on' then raise exception '自动对账开着时才能按累计额度改上限'; end if;
    if app_via() like 'token:%' then raise exception '请在网页「资源 › API」办理'; end if;
    perform api_sync_director();
    if not exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then raise exception '这个研究单元没有 key'; end if;
    if exists (select 1 from unit_key_off where project_id = p_project) then raise exception '这个研究单元的对账已暂停，先点「恢复对账」'; end if;
    if q <= 0 then raise exception '这个研究单元没有 API 额度'; end if;
    select key_id into kid from unit_key_ext where project_id = p_project;
    insert into unit_key_op (project_id, op, key_id, note, created_by, by_hand) values (p_project, 'quota', kid, n, app_uid(), true)
    on conflict (project_id) where status = 'open' and op = 'quota' do update set by_hand = true, note = coalesce(excluded.note, unit_key_op.note), created_by = excluded.created_by
    returning id into v_id;
  elsif p_op = 'create' then
    if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then raise exception '这个研究单元已经有 key'; end if;
    if exists (select 1 from unit_key_off where project_id = p_project) then raise exception '这个研究单元的对账已暂停，先点「恢复对账」'; end if;
    if q <= 0 then raise exception '这个研究单元还没有 API 额度，先在「加额度」里加，或由负责人兑换'; end if;
    insert into unit_key_op (project_id, op, note, created_by) values (p_project, 'create', n, app_uid()) returning id into v_id;
    perform notify_role(/*lv*/('token:log')::name, /*lv*/'finance', format('研究单元「%s」要新建 API key（%s），下一次对账时建好并通知负责人。', p.name, coalesce(n, '资源岗发起')));
  else
    select * into s from secret where owner_kind = 'unit' and owner_id = p_project;
    if not found and not exists (select 1 from unit_key_off where project_id = p_project) then raise exception '这个研究单元没有 key'; end if;
    select key_id into kid from unit_key_ext where project_id = p_project;
    insert into unit_key_off (project_id, reason, by) values (p_project, coalesce(n, '删除 key'), app_uid())
    on conflict (project_id) do update set reason = excluded.reason, by = excluded.by, at = now();
    -- 删 key 后，还没办的调额度一并撤回
    update unit_key_op set status = 'cancelled', done_by = app_uid(), done_at = now(), result = 'key 已删除，调额度不再执行'
    where project_id = p_project and op = 'quota' and status = 'open';
    insert into unit_key_op (project_id, op, key_tail, key_id, note, created_by)
    values (p_project, 'delete', s.hint, kid, n, app_uid()) returning id into v_id;
    delete from secret where owner_kind = 'unit' and owner_id = p_project;
    perform notify_user(/*lv*/('token:info')::name, /*lv*/p.owner_id, format('研究单元「%s」的 API key 已停用，名单内成员暂时取不到 key。要恢复请找资源岗；恢复后有额度的会重新建 key。', p.name));
  end if;
  perform emit_event('unit_key_op', v_id, 'created', null, 'open', jsonb_build_object('project_id', p_project, 'op', p_op));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.resume_unit_key(p_project uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p project;
begin
  perform need_perm('secret.manage');
  select * into p from project where id = p_project;
  if not found then raise exception '研究单元不存在'; end if;
  delete from unit_key_off where project_id = p_project;
  if not found then raise exception '这个研究单元的对账没有暂停'; end if;
  if api_sync_mode() <> 'off' then perform due_wake('apiSync'); end if;
  perform notify_user(/*lv*/('token:info')::name, /*lv*/p.owner_id, format('研究单元「%s」的 API key 对账已恢复。有额度的，下一次对账时建好 key 并通知名单内成员。', p.name));
end $function$;

revoke all on function api_sync_mode(), api_sync_system(), api_sync_director(), api_sync_guard(), api_sync_actor(), api_sync_as(boolean), trg_api_sync_op(), api_sync_tick(), api_sync_next() from public;
select expose('api_sync_conn_set(uuid, text, text, text, timestamptz)', 'api_sync_conn_get()', 'api_sync_conn_lock(int)',
  'api_sync_conn_refreshed(int, text, text, timestamptz)', 'api_sync_conn_failed(int, text, boolean)', 'api_sync_drop()', 'set_api_sync_mode(text, boolean)', 'bind_unit_key(uuid, text)',
  'api_sync_begin()', 'api_sync_claim(uuid, numeric)', 'api_sync_made(uuid, text, text, text)', 'api_sync_unclaim(uuid)', 'api_sync_store(uuid)', 'api_sync_store_failed(uuid)',
  'api_sync_matched(uuid, text)', 'api_sync_finish(uuid, boolean, text, numeric)', 'api_sync_retry(uuid, text)', 'api_sync_balance(uuid, numeric)',
  'api_sync_end(text, boolean, text, jsonb, jsonb, int, int)');
