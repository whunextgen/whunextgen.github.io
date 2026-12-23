-- 0710 正则 MCP 并入 Aldine 写作工具：总开关、成员的 Aldine 授权
--   成员的智能体只接正则一个 MCP，就能用 Aldine 的读写工具（worker/src/aldine-tools.ts）。
--   一、总开关 aldine_mcp_on。关掉后这些工具不列出，调用时说明已停用；aldine_projects、aldine_changes、aldine_snapshot、aldine_accepted 不受影响。
--   二、成员的 Aldine 授权（中心负责人 2026-12-23 定）：成员在正则点一次「连接 Aldine」，在 Aldine 自己的同意页上亲自点同意，正则加密保存他的令牌。
--       这一条取代 0480 与 worker/src/aldine-sync.ts 里「正则不替任何人取、存 Aldine 令牌；只用登录会话」的规矩。
--       Aldine 的 /mcp 只认访问令牌，不认登录会话，只用会话的办法从来没有办成过。
--       仍然不变的：没有本人点同意不取令牌；发起的人和授权回来的 Aldine 账号须是同一个人；本人随时可断开，离开中心或账号停用即作废并删除。
--   三、aldine_op 的建项目、写批注改用负责人的授权。负责人没连接的留在排队里（waiting_since 记从何时起等），提示他一次，不记失败、不耗次数。
--       以前失败了的不自动重跑。共享仍没有接口，照旧手动。
--   只依赖已在 nas-rewrite 上的迁移，可重复执行。
-- 指南：已同步（智能体接入、Aldine 两节）

-- ---------- 一、总开关 ----------
insert into path_param (key, value) values ('aldine_mcp_on', 'true') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('aldine_mcp_on', '智能体接入', '正则 MCP 并入 Aldine 写作工具', 'bool', null, null, false, 'true',
   '打开时，接了正则 MCP 的智能体可以直接读写 Aldine 稿件；关掉后这些工具不列出、不能调用，交阶段稿等原有工具不受影响', 1)
on conflict (key) do nothing;

create or replace function aldine_mcp_on() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::boolean from path_param where key = 'aldine_mcp_on'), true) $$;

-- ---------- 二、成员的 Aldine 授权 ----------
-- 正则在 Aldine 登记的客户端编号（公开客户端，没有密钥）
create table if not exists aldine_oauth_client (
  only_one      boolean primary key default true check (only_one),
  client_id     text not null check (length(client_id) between 1 and 200),
  registered_at timestamptz not null default now()
);
select seal('aldine_oauth_client');

-- 令牌加密后才进来（与密钥同一套：VAULT_KEY，AES-GCM，附加数据 aldine_connection:<成员>）。这张表不进任何 api 视图
create table if not exists aldine_connection (
  user_id            uuid primary key references app_user(id) on delete cascade,
  aldine_user_id     text not null check (length(aldine_user_id) between 1 and 200),
  client_id          text not null check (length(client_id) between 1 and 200),
  status             text not null default 'active' check (status in ('active', 'error')),   -- error：须重新连接
  access_cipher      text check (access_cipher like 'v1.%' and length(access_cipher) <= 4000),
  refresh_cipher     text check (refresh_cipher like 'v1.%' and length(refresh_cipher) <= 4000),
  access_expires_at  timestamptz,
  refresh_expires_at timestamptz,
  version            int not null default 1,
  refresh_lock_until timestamptz,          -- 正在换新的那一路占着，到时自动放开
  connected_at       timestamptz not null default now(),
  refreshed_at       timestamptz not null default now(),
  last_error         text check (length(last_error) <= 300)
);
select seal('aldine_connection');

-- 待到 Aldine 一侧作废的刷新令牌（作废它即作废这次授权的全部令牌）；办完即删
create table if not exists aldine_revoke (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,                -- 解密用的附加数据；账号删了也要能作废，不设外键
  cipher     text not null,
  tries      int not null default 0,
  tried_at   timestamptz,
  last_error text check (length(last_error) <= 300),
  created_at timestamptz not null default now()
);
select seal('aldine_revoke');

-- 已提示过去连接 Aldine 的人（连接成功后清掉，下次失效时再提示一次）
create table if not exists aldine_connect_prompt (
  user_id     uuid primary key references app_user(id) on delete cascade,
  prompted_at timestamptz not null default now()
);
select seal('aldine_connect_prompt');

-- 用过的授权 state（只存哈希）：同一次回调只办一次。拿用过的授权码再去换，Aldine 会把这次授权的令牌全部作废
create table if not exists aldine_state_used (
  hash    text primary key check (length(hash) <= 100),
  used_at timestamptz not null default now()
);
select seal('aldine_state_used');

-- 删掉连接（断开、离开、停用、重新连接换下旧的）都从这里排作废
create or replace function trg_aldine_connection_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.refresh_cipher is not null then
    insert into aldine_revoke (user_id, cipher) values (old.user_id, old.refresh_cipher);
    perform due_wake('aldineSync');
  end if;
  insert into audit_log (actor, action, entity, entity_id, detail) values (app_uid(), 'delete', 'aldine_connection', old.user_id, jsonb_build_object('connected_at', old.connected_at));
  return null;
end $$;
drop trigger if exists aldine_connection_gone on aldine_connection;
create trigger aldine_connection_gone after delete on aldine_connection for each row execute function trg_aldine_connection_gone();

create or replace function trg_aldine_user_off() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from aldine_connection where user_id = new.id;
  return null;
end $$;
drop trigger if exists aldine_user_off on app_user;
create trigger aldine_user_off after update of active on app_user for each row when (old.active and not new.active) execute function trg_aldine_user_off();

create or replace function aldine_system_only() returns void language plpgsql stable set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;

create or replace function aldine_client_get() returns text language plpgsql stable security definer set search_path = public as $$
begin
  perform aldine_system_only();
  return (select client_id from aldine_oauth_client);
end $$;
create or replace function aldine_client_set(p_client text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  insert into aldine_oauth_client (client_id) values (p_client) on conflict (only_one) do update set client_id = excluded.client_id, registered_at = now();
end $$;

create or replace function aldine_state_use(p_hash text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  delete from aldine_state_used where used_at < now() - interval '1 day';
  insert into aldine_state_used (hash) values (p_hash) on conflict do nothing;
  return found;
end $$;

-- 存一次新的授权。旧的连接先删（随之作废）
create or replace function aldine_connection_set(p_user uuid, p_aldine_user text, p_client text, p_access text, p_refresh text, p_access_expires timestamptz, p_refresh_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  if not exists (select 1 from app_user where id = p_user and active for share) then raise exception '账号已停用，不能连接 Aldine'; end if;
  if p_access is null or p_refresh is null then raise exception 'Aldine 没有给可以续期的令牌'; end if;
  delete from aldine_connection where user_id = p_user;
  insert into aldine_connection (user_id, aldine_user_id, client_id, access_cipher, refresh_cipher, access_expires_at, refresh_expires_at)
  values (p_user, p_aldine_user, p_client, p_access, p_refresh, p_access_expires, p_refresh_expires);
  insert into audit_log (actor, action, entity, entity_id, detail) values (p_user, 'insert', 'aldine_connection', p_user, '{}'::jsonb);
  delete from aldine_connect_prompt where user_id = p_user;
  perform due_wake('aldineSync');
end $$;

-- 接口层取用（密文）；停用的账号取不到
create or replace function aldine_connection_get(p_user uuid)
returns table (status text, version int, client_id text, access_cipher text, refresh_cipher text, access_expires_at timestamptz, refresh_expires_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform aldine_system_only();
  return query select c.status, c.version, c.client_id, c.access_cipher, c.refresh_cipher, c.access_expires_at, c.refresh_expires_at
    from aldine_connection c join app_user u on u.id = c.user_id and u.active where c.user_id = p_user;
end $$;

-- 换新前先占住：Aldine 的刷新令牌只能用一次，两路同时拿同一个去换，整次授权都会被它作废
create or replace function aldine_connection_lock(p_user uuid, p_version int) returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  update aldine_connection set refresh_lock_until = clock_timestamp() + interval '30 seconds'
  where user_id = p_user and version = p_version and status = 'active' and (refresh_lock_until is null or refresh_lock_until < clock_timestamp());
  return found;
end $$;

create or replace function aldine_connection_refreshed(p_user uuid, p_version int, p_access text, p_refresh text, p_access_expires timestamptz, p_refresh_expires timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  update aldine_connection set access_cipher = p_access, refresh_cipher = p_refresh, access_expires_at = p_access_expires, refresh_expires_at = p_refresh_expires,
    version = version + 1, refresh_lock_until = null, refreshed_at = now(), last_error = null
  where user_id = p_user and version = p_version and status = 'active';
  return found;
end $$;

-- 没换成：p_dead 是 Aldine 明确不认了，删掉密文、标为须重新连接；其余只放开占位，下次再试
create or replace function aldine_connection_failed(p_user uuid, p_version int, p_error text, p_dead boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  update aldine_connection set refresh_lock_until = null, last_error = left(p_error, 300),
    status = case when p_dead then 'error' else status end,
    access_cipher = case when p_dead then null else access_cipher end, refresh_cipher = case when p_dead then null else refresh_cipher end
  where user_id = p_user and version = p_version;
end $$;

-- 本人看自己的连接：只有状态、何时连接、到期；本人断开
create or replace function aldine_connection_status() returns table (state text, connected_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select case when c.status = 'active' and c.refresh_expires_at > now() then 'active' else 'error' end, c.connected_at, c.refresh_expires_at
  from aldine_connection c where c.user_id = app_uid()
$$;
create or replace function aldine_connection_drop() returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  delete from aldine_connection where user_id = app_uid();
end $$;

-- 作废：接口层取出来、解密、告诉 Aldine。没通的隔一会儿再试；刷新令牌最长 30 天，过了自然失效，不再留
create or replace function aldine_revoke_take(p_user uuid default null) returns table (id bigint, user_id uuid, cipher text)
language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  delete from aldine_revoke r where r.created_at < now() - interval '31 days';
  return query update aldine_revoke r set tries = r.tries + 1, tried_at = now()
    where r.id in (select x.id from aldine_revoke x where (p_user is null or x.user_id = p_user) and (x.tried_at is null or x.tried_at < now() - interval '4 minutes')
                   order by x.id limit 20 for update skip locked)
    returning r.id, r.user_id, r.cipher;
end $$;
-- 没通、解不开的：留着，记下原因，满 31 天才删
create or replace function aldine_revoke_failed(p_id bigint, p_error text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  update aldine_revoke set last_error = left(p_error, 300) where id = p_id;
end $$;
-- 拿到了却没有存成连接的令牌：当场作废不了的也排进来
create or replace function aldine_revoke_add(p_user uuid, p_cipher text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  insert into aldine_revoke (user_id, cipher) values (p_user, p_cipher);
  perform due_wake('aldineSync');
end $$;
-- 改稿件之前当场核对正则令牌：没停用、没到期、可写，持有人在岗且登录版本没变（条件同 api_token_login_n），不走接口层的缓存
create or replace function aldine_token_can_write(p_token uuid) returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from api_token t join app_user u on u.id = t.user_id
    where t.id = p_token and t.user_id = app_uid() and t.can_write and coalesce(t.scope, 'full') = 'full' and t.revoked_at is null and t.expires_at > now()
      and u.active and u.session_version = coalesce(t.user_version, u.session_version));
end $$;
create or replace function aldine_revoke_done(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  perform aldine_system_only();
  delete from aldine_revoke where id = p_id;
end $$;

-- ---------- 三、aldine_op：没连接的等授权 ----------
alter table aldine_op add column if not exists waiting_since timestamptz;

create or replace function aldine_connected(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from aldine_connection c join app_user u on u.id = c.user_id and u.active
                 where c.user_id = p_user and c.status = 'active' and c.refresh_expires_at > now())
$$;

create or replace function aldine_op_take(p_limit int default 20)
returns table (id bigint, kind text, unit_id uuid, unit_name text, aldine text, act_as uuid, owner_name text,
               user_id uuid, user_name text, email text, query_id uuid, body text, payload jsonb)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
declare w uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 研究单元已结束或负责人账号停用的：不再办
  update aldine_op o set status = 'skipped', last_error = '研究单元已结束或负责人账号已停用', updated_at = now()
  from project p left join app_user u on u.id = p.owner_id
  where o.status = 'pending' and p.id = o.unit_id and o.kind in ('create_project', 'comment_add') and (not p.active or not coalesce(u.active, false));
  -- 等授权期间自己绑定了项目、质疑已经回应的：不必再办
  update aldine_op o set status = 'skipped', last_error = '等待连接 Aldine 期间已绑定项目', updated_at = now()
  from project p where o.status = 'pending' and o.waiting_since is not null and p.id = o.unit_id and o.kind = 'create_project' and p.aldine_project_id is not null;
  update aldine_op o set status = 'skipped', last_error = '等待连接 Aldine 期间质疑已回应', updated_at = now()
  from query q where o.status = 'pending' and o.waiting_since is not null and q.id = o.query_id and o.kind = 'comment_add' and q.status <> 'open';
  -- 还没有绑定、也没有在建的：共享和批注无从办
  update aldine_op o set status = 'skipped', last_error = '研究单元还没有绑定 Aldine 项目', updated_at = now()
  from project p
  where o.status = 'pending' and p.id = o.unit_id and o.kind <> 'create_project' and p.aldine_project_id is null
    and not exists (select 1 from aldine_op c where c.unit_id = o.unit_id and c.kind = 'create_project' and c.status = 'pending');
  -- 负责人没连接 Aldine 的：留着等，每人提示一次
  update aldine_op o set waiting_since = null, last_error = null, updated_at = now()
  from project p where o.status = 'pending' and o.waiting_since is not null and p.id = o.unit_id and aldine_connected(p.owner_id);
  update aldine_op o set waiting_since = now(), last_error = '等负责人连接 Aldine', updated_at = now()
  from project p where o.status = 'pending' and o.waiting_since is null and p.id = o.unit_id and o.kind in ('create_project', 'comment_add') and not aldine_connected(p.owner_id);
  for w in select distinct p.owner_id from aldine_op o join project p on p.id = o.unit_id where o.status = 'pending' and o.waiting_since is not null and p.owner_id is not null loop
    insert into aldine_connect_prompt (user_id) values (w) on conflict do nothing;
    if found then
      perform notify_sys(w, '你负责的研究单元有事要写到 Aldine（按中心模板建项目，或把研讨会质疑写成批注），须先由你授权。请到「智能体接入」页点「连接 Aldine」；连接后正则自动接着办');
    end if;
  end loop;
  return query
    select o.id, o.kind, o.unit_id, p.name, p.aldine_project_id, p.owner_id, ou.name,
           o.user_id, mu.name, mu.email, o.query_id,
           case when o.kind = 'comment_add' then format(E'研讨会质疑（%s）：%s%s\n提出：%s；记入：%s', axis_label(q.axis), q.body,
             coalesce((select format('（阶段稿第 %s 页）', d.page) from query_draft d where d.query_id = q.id and d.page is not null limit 1), ''),
             coalesce((select name from app_user where id = q.raised_by), '—'), coalesce((select name from app_user where id = q.recorded_by), '—')) end,
           o.payload
    from aldine_op o join project p on p.id = o.unit_id left join app_user ou on ou.id = p.owner_id
      left join app_user mu on mu.id = o.user_id left join query q on q.id = o.query_id
    where o.status = 'pending' and o.waiting_since is null and o.tries < 5 and (o.kind = 'create_project' or p.aldine_project_id is not null)
    order by o.id limit greatest(coalesce(p_limit, 20), 1);
end $$;

-- 待办「绑定 Aldine 项目」：自动建项目在等授权的，也要让负责人看到
create or replace view todo_src_c_aldine_bind as
  select p.owner_id as user_id, 'unit_aldine_bind'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('研究单元「%s」还没有绑定 Aldine 项目：按中心模板「CLAIN arXiv preprint」建项目后在研究单元主页绑定', p.name)
           || case when exists (select 1 from aldine_op o where o.unit_id = p.id and o.kind = 'create_project' and o.status = 'pending')
                   then '；或到「智能体接入」页连接 Aldine，由正则自动建' else '' end as title,
         '#/unit/' || p.id as link, coalesce(p.checked_at, p.created_at) as since, null::date as due
  from project p
  where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is null and p.owner_id is not null
    and not exists (select 1 from aldine_op o where o.unit_id = p.id and o.kind = 'create_project' and o.status = 'pending' and o.waiting_since is null);

revoke all on function trg_aldine_connection_gone(), trg_aldine_user_off(), aldine_system_only(), aldine_connected(uuid) from public;
select expose('aldine_mcp_on()', 'aldine_client_get()', 'aldine_client_set(text)', 'aldine_state_use(text)',
  'aldine_connection_set(uuid, text, text, text, text, timestamptz, timestamptz)', 'aldine_connection_get(uuid)', 'aldine_connection_lock(uuid, int)',
  'aldine_connection_refreshed(uuid, int, text, text, timestamptz, timestamptz)', 'aldine_connection_failed(uuid, int, text, boolean)',
  'aldine_connection_status()', 'aldine_connection_drop()', 'aldine_revoke_take(uuid)', 'aldine_revoke_done(bigint)', 'aldine_revoke_failed(bigint, text)', 'aldine_revoke_add(uuid, text)', 'aldine_token_can_write(uuid)');
