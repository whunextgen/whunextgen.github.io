-- 集群用户名自动同步、集群账号自动申请（黄济民 2026-11-29「集群用户名自动同步，并开通集群用户自动申请」）
--   一、集群一侧每天整份上报集群上的用户清单（report_cluster_users）。正则据此：
--       待核对的登记，清单里有这个用户且有 Slurm 账户关联的自动通过；已通过的，用户从集群上消失或没了关联的改为未通过；
--       还没登记的成员，按邮箱（唯一）或姓名（两边都唯一）自动对上集群用户名，记为自动对应并通知本人，不对的本人可改。
--   二、没有集群账号的在岗、非编成员，在正则提交申请（用户名 + SSH 公钥），不经人工审批；
--       集群一侧每次同步读取待开通的申请，建账号、加 Slurm 用户后报回（finish_cluster_request），登记随即生效。
--       正则不存也不传任何集群密码，只存公钥。

-- ---------- 一、用户清单与自动对应 ----------
alter table cluster_account add column source text not null default 'self' check (source in ('self', 'auto', 'request'));

-- 集群用户清单的快照：只留用户名和是否有 Slurm 账户关联，上报里的姓名、邮箱只用来对应，不存
create table cluster_user_seen (
  username    text primary key check (username ~ '^[a-z_][a-z0-9_.-]{0,31}$'),
  has_assoc   boolean not null,
  reported_at timestamptz not null default now()
);
select seal('cluster_user_seen');

-- 核对结果落到登记上；只在结果变化时通知本人
create function cluster_account_verdict(p_user uuid, p_ok boolean, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare a cluster_account; s text := case when p_ok then 'ok' else 'bad' end;
begin
  select * into a from cluster_account where user_id = p_user for update;
  if not found then return; end if;
  update cluster_account set status = s, note = case when p_ok then null else left(p_note, 300) end, checked_by = app_uid(), checked_at = now() where user_id = p_user;
  if a.status is distinct from s then
    perform notify_user(p_user, case when p_ok
      then format('你的集群用户名 %s 已核对通过。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。', a.username)
      else format('你登记的集群用户名 %s 没有通过核对：%s。请到所在研究单元页的「GPU 卡时」改正，或申请集群账号。', a.username, p_note) end);
  end if;
end $$;

create or replace function check_cluster_account(p_user uuid, p_username text, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare old text; u text := lower(btrim(coalesce(p_username, ''))); n text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_ok is null then raise exception '须写明是否通过'; end if;
  if not p_ok and n is null then raise exception '未通过的须写明原因'; end if;
  select status into old from cluster_account where user_id = p_user and username = u for update;
  if old is null then raise exception '没有这条登记，或本人已改了用户名，请重新读取 cluster_account'; end if;
  perform cluster_account_verdict(p_user, p_ok, n);
end $$;

-- 集群一侧整份上报：[{username, assoc, name?, email?}]。返回各类处理的人数
create function report_cluster_users(p_users jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; u text; names text[] := '{}'; r record; n_ok int := 0; n_bad int := 0; n_auto int := 0; n_req int := 0; uid uuid;
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_users is null or jsonb_typeof(p_users) <> 'array' or jsonb_array_length(p_users) = 0 then raise exception '用户清单须为非空数组'; end if;
  if jsonb_array_length(p_users) > 5000 then raise exception '用户清单过长'; end if;
  create temp table if not exists _cu (username text primary key, assoc boolean, name text, email text) on commit drop;
  delete from _cu;
  for e in select * from jsonb_array_elements(p_users) loop
    if jsonb_typeof(e) <> 'object' then raise exception '用户清单的每一项须为对象'; end if;
    u := lower(btrim(coalesce(e ->> 'username', '')));
    if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '用户名有误：%', left(coalesce(e ->> 'username', '（空）'), 40); end if;
    if u = any(names) then raise exception '用户重复：%', u; end if;
    if jsonb_typeof(e -> 'assoc') is distinct from 'boolean' then raise exception '用户 % 须写明 assoc（是否有 Slurm 账户关联）', u; end if;
    names := names || u;
    insert into _cu values (u, (e ->> 'assoc')::boolean, nullif(btrim(left(coalesce(e ->> 'name', ''), 60)), ''), nullif(lower(btrim(left(coalesce(e ->> 'email', ''), 200))), ''));
  end loop;
  -- 清单不完整的保护：一次要让一半以上（且超过 5 个）已核对的用户失效的，疑似读漏，整份不生效
  if (select count(*) from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc)) > 5
     and (select count(*) from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc)) * 2
         > (select count(*) from cluster_account where status = 'ok') then
    raise exception '清单里缺了一半以上已核对的用户，疑似读取不完整，整份不生效；确需批量撤销的请联系中心负责人';
  end if;
  delete from cluster_user_seen;
  insert into cluster_user_seen (username, has_assoc) select username, assoc from _cu;

  -- 已开通的申请：用户出现在清单里且有关联，视同集群一侧已报回
  for r in select q.id from cluster_request q join _cu c on c.username = q.username and c.assoc where q.status = 'open' loop
    perform cluster_request_done(r.id); n_req := n_req + 1;
  end loop;
  -- 待核对的：有关联即通过；清单里没有的先留着待核对（账号可能还没建）
  for r in select a.user_id from cluster_account a join _cu c on c.username = a.username and c.assoc where a.status = 'pending' loop
    perform cluster_account_verdict(r.user_id, true, null); n_ok := n_ok + 1;
  end loop;
  -- 已通过的：集群上没了这个用户或没了关联
  for r in select a.user_id, (c.username is null) as gone from cluster_account a left join _cu c on c.username = a.username where a.status = 'ok' and (c.username is null or not c.assoc) loop
    perform cluster_account_verdict(r.user_id, false, case when r.gone then '集群上已没有这个用户' else '集群上这个用户没有 Slurm 账户关联' end); n_bad := n_bad + 1;
  end loop;
  -- 自动对应：没被认领的集群用户，按邮箱、再按姓名对唯一一位在用、尚未有效登记的成员
  for r in select c.* from _cu c where c.assoc and not exists (select 1 from cluster_account a where a.username = c.username and a.status <> 'bad') loop
    uid := null;
    if r.email is not null then
      select min(x.id::text)::uuid into uid from app_user x where x.active and lower(x.email) = r.email
        and not exists (select 1 from cluster_account a where a.user_id = x.id and a.status <> 'bad')
      having count(*) = 1;
    end if;
    if uid is null and r.name is not null and (select count(*) from _cu y where y.name = r.name) = 1 then
      select min(x.id::text)::uuid into uid from app_user x where x.active and btrim(x.name) = r.name
        and not exists (select 1 from cluster_account a where a.user_id = x.id and a.status <> 'bad')
      having count(*) = 1;
      -- 同名的账号不止一个（含停用的）不对
      if uid is not null and (select count(*) from app_user x where btrim(x.name) = r.name) > 1 then uid := null; end if;
    end if;
    if uid is not null then
      insert into cluster_account (user_id, username, status, source, checked_by, checked_at) values (uid, r.username, 'ok', 'auto', app_uid(), now())
      on conflict (user_id) do update set username = excluded.username, status = 'ok', source = 'auto', note = null, set_at = now(), checked_by = excluded.checked_by, checked_at = now();
      perform notify_user(uid, format('正则已按集群上的用户清单，把集群用户名 %s 对应到你。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。不是你的账号，请到所在研究单元页的「GPU 卡时」改正。', r.username));
      n_auto := n_auto + 1;
    end if;
  end loop;
  return jsonb_build_object('users', array_length(names, 1), 'verified', n_ok, 'revoked', n_bad, 'matched', n_auto, 'requests_done', n_req);
end $$;

-- 本人登记：集群上没有的用户名不收（清单已上报时）；被认领的照旧拦
create or replace function set_cluster_account(p_username text) returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(btrim(coalesce(p_username, ''))); me uuid := app_uid();
begin
  if me is null then raise exception '请先登录' using errcode = '42501'; end if;
  if u = '' then delete from cluster_account where user_id = me; return; end if;
  if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '集群用户名格式有误：小写字母、数字、下划线、点或连字符，以字母或下划线开头，最长 32 位'; end if;
  if exists (select 1 from cluster_account where username = u and user_id <> me and status <> 'bad') then
    raise exception '这个集群用户名已有其他成员登记。确属本人的，请联系集群管理员核对';
  end if;
  if exists (select 1 from cluster_user_seen) and not exists (select 1 from cluster_user_seen where username = u) then
    raise exception '集群上没有这个用户。还没有集群账号的，请改为申请集群账号';
  end if;
  insert into cluster_account (user_id, username, source) values (me, u, 'self')
  on conflict (user_id) do update set username = excluded.username, status = 'pending', source = 'self', note = null, set_at = now(), checked_by = null, checked_at = null
    where cluster_account.username <> excluded.username or cluster_account.status = 'bad';
  -- 清单里有且有关联的，当即通过
  if exists (select 1 from cluster_user_seen where username = u and has_assoc) then
    update cluster_account set status = 'ok', checked_at = now() where user_id = me and status = 'pending';
  end if;
end $$;

-- ---------- 二、申请集群账号 ----------
create table cluster_request (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id),
  username    text not null check (username ~ '^[a-z_][a-z0-9_.-]{0,31}$'),
  ssh_key     text not null check (length(ssh_key) <= 2000 and ssh_key ~ '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]+={0,3}( [^\r\n]{0,200})?$'),
  status      text not null default 'open' check (status in ('open', 'done', 'failed', 'cancelled')),
  note        text check (note is null or length(note) <= 300),
  created_at  timestamptz not null default now(),
  done_by     uuid references app_user(id),
  done_at     timestamptz
);
create unique index cluster_request_one_open on cluster_request (user_id) where status = 'open';
create unique index cluster_request_username on cluster_request (username) where status = 'open';
select seal('cluster_request');
create trigger audit after insert or update or delete on cluster_request for each row execute function trg_audit();

-- 在岗、非编的成员可以申请，不经人工审批；已有有效集群用户名的不必申请
create function request_cluster_account(p_username text, p_ssh_key text) returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := app_uid(); u text := lower(btrim(coalesce(p_username, ''))); k text := regexp_replace(btrim(coalesce(p_ssh_key, '')), '\s+', ' ', 'g'); has text; v uuid;
begin
  if me is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from person where user_id = me and status in ('active', 'offroll')) then raise exception '在岗或非编的成员才能申请集群账号；人员档案待确认的，请先由人事确认'; end if;
  select username into has from cluster_account where user_id = me and status <> 'bad';
  if has is not null then raise exception '你已登记集群用户名 %，不必再申请', has; end if;
  if exists (select 1 from cluster_request where user_id = me and status = 'open') then raise exception '你已有一份待开通的申请'; end if;
  if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '用户名格式有误：小写字母、数字、下划线、点或连字符，以字母或下划线开头，最长 32 位'; end if;
  if u in ('root', 'admin', 'slurm', 'daemon', 'nobody', 'bin', 'sys', 'sync', 'mail', 'www-data', 'ubuntu') then raise exception '这个用户名是系统保留的，请换一个'; end if;
  if exists (select 1 from cluster_user_seen where username = u) or exists (select 1 from cluster_account where username = u and status <> 'bad')
     or exists (select 1 from cluster_request where username = u and status = 'open') then raise exception '这个用户名在集群上已被占用，请换一个'; end if;
  if k !~ '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]+={0,3}( [^\r\n]{0,200})?$' or length(k) > 2000 then
    raise exception 'SSH 公钥格式有误：请粘贴 .pub 文件的整行内容（以 ssh-ed25519 或 ssh-rsa 开头），不要粘贴私钥';
  end if;
  insert into cluster_request (user_id, username, ssh_key) values (me, u, k) returning id into v;
  return v;
end $$;

create function cancel_cluster_request(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update cluster_request set status = 'cancelled', done_at = now() where id = p_id and user_id = app_uid() and status = 'open';
  if not found then raise exception '没有你的这份待开通申请'; end if;
end $$;

-- 开通完成：登记集群用户名，直接通过
create function cluster_request_done(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare q cluster_request;
begin
  select * into q from cluster_request where id = p_id and status = 'open' for update;
  if not found then return; end if;
  if exists (select 1 from cluster_account where username = q.username and user_id <> q.user_id and status <> 'bad') then
    raise exception '用户名 % 已被其他成员登记，请先核对', q.username;
  end if;
  update cluster_request set status = 'done', done_by = app_uid(), done_at = now() where id = p_id;
  insert into cluster_account (user_id, username, status, source, checked_by, checked_at) values (q.user_id, q.username, 'ok', 'request', app_uid(), now())
  on conflict (user_id) do update set username = excluded.username, status = 'ok', source = 'request', note = null, set_at = now(), checked_by = excluded.checked_by, checked_at = now();
  perform notify_user(q.user_id, format('你申请的集群账号 %s 已开通，用你提交的 SSH 公钥对应的私钥登录。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。', q.username));
end $$;

-- 集群一侧报回：建好了报 ok；建不了写明原因
create function finish_cluster_request(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare q cluster_request; n text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  select * into q from cluster_request where id = p_id for update;
  if not found or q.status <> 'open' then raise exception '没有这份待开通的申请'; end if;
  if p_ok is null then raise exception '须写明是否开通'; end if;
  if p_ok then perform cluster_request_done(p_id); return; end if;
  if n is null then raise exception '没开通的须写明原因'; end if;
  update cluster_request set status = 'failed', note = n, done_by = app_uid(), done_at = now() where id = p_id;
  perform notify_user(q.user_id, format('你申请的集群账号 %s 没有开通：%s。可以改正后重新申请。', q.username, n));
end $$;

-- 内部用的两个不对外
revoke all on function cluster_account_verdict(uuid, boolean, text) from public;
revoke all on function cluster_request_done(uuid) from public;
select expose('report_cluster_users(jsonb)', 'request_cluster_account(text, text)', 'cancel_cluster_request(uuid)', 'finish_cluster_request(uuid, boolean, text)');

-- 本人看自己的申请；集群同步的使用人看全部（据此开通）
create view api.cluster_request as
  select q.id, q.user_id, u.name as user_name, q.username, q.ssh_key, q.status, q.note, q.created_at, q.done_at
  from cluster_request q join app_user u on u.id = q.user_id
  where q.user_id = app_uid() or has_perm('cluster.sync');
grant select on api.cluster_request to app_api;

-- 登记多一列：来源（本人登记 / 自动对应 / 申请开通）
create or replace view api.cluster_account as
  select a.user_id, u.name as user_name, a.username, a.status, a.note, a.set_at, a.checked_at, a.source
  from cluster_account a join app_user u on u.id = a.user_id
  where a.user_id = app_uid() or has_perm('cluster.sync');
