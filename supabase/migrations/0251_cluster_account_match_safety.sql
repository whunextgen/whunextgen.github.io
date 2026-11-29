-- 集群用户名自动同步、集群账号自动申请：在 0250 的基础上收紧对应依据（议题 #189）
--   0250 的问题：
--     1. 按姓名自动对应：姓名不唯一、也不是集群上可靠的信息，同名或重名会把别人的集群账号挂到成员名下，进而挂上研究单元的 QOS；
--     2. 本人登记的集群用户名，集群上有且有关联就当即通过，等于谁都可以认领集群上任何一个现有账号；
--     3. 自动对应错了，本人改走或管理员退回之后，下一次同步又会按同样的依据对回来；
--     4. 待开通申请的用户名一出现在清单里就视同开通，用户名被别人抢先建出来时，申请人会被登记到别人的账号上，
--        且他的公钥并没有装上；清单里有一处冲突还会让整份同步报错；
--     5. 公钥后面的备注原样交给集群一侧，备注是任意文本。
--   改为：
--     自动对应只认邮箱：集群一侧上报的邮箱与中台成员的飞书企业邮箱一致（两边都唯一）才自动对应，姓名一律不用于对应；
--     本人登记的用户名，只有集群上登记的邮箱就是本人的才当即生效，其余待集群管理员核对（check_cluster_account），登记的邮箱属于另一位成员的不收；
--     自动对应错了的（本人改走、撤销，或管理员退回），记下这一对，以后不再自动对回；
--     申请只由集群一侧报回（finish_cluster_request）才算开通，同步时清单里出现了用户名不再视同开通；
--     公钥只存「类型 + 密钥」，不存备注，长度也有下限；自动对应上的成员有了登记，待开通的申请随即作废。

-- ---------- 清单快照多记一样：邮箱对上的是哪位成员（上报的邮箱本身仍不存） ----------
alter table cluster_user_seen add column owner_user uuid references app_user(id) on delete set null;

-- 自动对应错了的：记下（成员, 用户名），不再自动对回。本人明确登记同一个用户名不受影响
create table cluster_match_block (
  user_id    uuid not null references app_user(id) on delete cascade,
  username   text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, username)
);
select seal('cluster_match_block');

-- 管理员逐个核对：未通过的若是自动对应的，记下这一对
create or replace function check_cluster_account(p_user uuid, p_username text, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare old cluster_account; u text := lower(btrim(coalesce(p_username, ''))); n text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  if p_ok is null then raise exception '须写明是否通过'; end if;
  if not p_ok and n is null then raise exception '未通过的须写明原因'; end if;
  select * into old from cluster_account where user_id = p_user and username = u for update;
  if not found then raise exception '没有这条登记，或本人已改了用户名，请重新读取 cluster_account'; end if;
  if not p_ok and old.source = 'auto' then
    insert into cluster_match_block (user_id, username) values (p_user, u) on conflict do nothing;
  end if;
  perform cluster_account_verdict(p_user, p_ok, n);
end $$;

-- 集群一侧整份上报：[{username, assoc, email?, name?}]。name 不用于对应（保留是为了兼容已有脚本）
create or replace function report_cluster_users(p_users jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; u text; names text[] := '{}'; r record; n_ok int := 0; n_bad int := 0; n_auto int := 0;
begin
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
    perform notify_user(r.owner_user, format('正则按集群上登记的邮箱，把集群用户名 %s 对应到你。你所在研究单元换得的 GPU 卡时，集群会按研究单元的 QOS 挂到这个账号上。不是你的账号，请到所在研究单元页的「GPU 卡时」改正。', r.username));
    n_auto := n_auto + 1;
  end loop;
  return jsonb_build_object('users', array_length(names, 1), 'verified', n_ok, 'revoked', n_bad, 'matched', n_auto);
end $$;

-- 本人登记：集群上没有的用户名不收（清单已上报时）；登记的邮箱属于另一位成员的不收；
-- 集群上登记的邮箱就是本人的当即生效，其余待集群管理员核对
create or replace function set_cluster_account(p_username text) returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(btrim(coalesce(p_username, ''))); me uuid := app_uid(); old cluster_account; s cluster_user_seen; seen boolean;
begin
  if me is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into old from cluster_account where user_id = me;
  if u = '' then
    if old.source = 'auto' then insert into cluster_match_block (user_id, username) values (me, old.username) on conflict do nothing; end if;
    delete from cluster_account where user_id = me; return;
  end if;
  if u !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '集群用户名格式有误：小写字母、数字、下划线、点或连字符，以字母或下划线开头，最长 32 位'; end if;
  if exists (select 1 from cluster_account where username = u and user_id <> me and status <> 'bad') then
    raise exception '这个集群用户名已有其他成员登记。确属本人的，请联系集群管理员核对';
  end if;
  seen := exists (select 1 from cluster_user_seen);
  select * into s from cluster_user_seen where username = u;
  if seen and s.username is null then
    raise exception '集群上没有这个用户。还没有集群账号的，请改为申请集群账号';
  end if;
  if s.owner_user is not null and s.owner_user <> me then
    raise exception '集群上这个用户登记的邮箱属于另一位成员。确属本人的，请联系集群管理员核对';
  end if;
  if old.source = 'auto' and old.username <> u then
    insert into cluster_match_block (user_id, username) values (me, old.username) on conflict do nothing;
  end if;
  insert into cluster_account (user_id, username, source) values (me, u, 'self')
  on conflict (user_id) do update set username = excluded.username, status = 'pending', source = 'self', note = null, set_at = now(), checked_by = null, checked_at = null
    where cluster_account.username <> excluded.username or cluster_account.status = 'bad';
  if s.owner_user = me and s.has_assoc then
    update cluster_account set status = 'ok', checked_at = now() where user_id = me and username = u and status = 'pending';
  end if;
end $$;

-- 申请集群账号：公钥只存「类型 + 密钥」，备注丢弃
create or replace function request_cluster_account(p_username text, p_ssh_key text) returns uuid language plpgsql security definer set search_path = public as $$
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
  if length(k) > 2000 or k !~ '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]{40,}={0,3}( .*)?$' then
    raise exception 'SSH 公钥格式有误：请粘贴 .pub 文件的整行内容（以 ssh-ed25519 或 ssh-rsa 开头），不要粘贴私钥';
  end if;
  k := split_part(k, ' ', 1) || ' ' || split_part(k, ' ', 2);
  insert into cluster_request (user_id, username, ssh_key) values (me, u, k) returning id into v;
  return v;
end $$;
