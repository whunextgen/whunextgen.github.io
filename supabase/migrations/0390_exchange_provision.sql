-- 联动修补 e 线（一）：兑换后自动开通集群卡时与 API 额度
-- 1. 公用小件：取规则参数、只提醒一次、按权限点提醒（定时任务里也发得出）
-- 2. QOS 名存在研究单元上，改编号不再换 QOS
-- 3. 平台 key 按编号认，不再按尾号
-- 4. 换卡时受本季度可供卡时约束；两处 API 季度上限同一处算；比例锁定把 API 兑换算进去
-- 5. 兑换后自动开通：卡时经 api.cluster_quota 下发，API 额度经 key 操作单（新增「调额度」）交给对账机器人；
--    集群回执失败、key 操作失败都提醒资源岗和申请人，并进资源岗待办
-- 6. 同步程序与对账机器人心跳，久不来就提醒资源岗
-- 7. 卡时到期前提醒单元负责人，心跳失联提醒（e_cluster_tick，由 resource_tick 每轮调用）

-- ---------- 1. 公用小件 ----------
create or replace function e_param(p_key text, p_default text) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif((select value #>> '{}' from path_param where key = p_key), ''), p_default)
$$;

create table if not exists e_notice_once (key text primary key, at timestamptz not null default now());
select seal('e_notice_once');

-- 同一件事只提醒一次：第一次返回 true
create or replace function e_once(p_key text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into e_notice_once (key) values (p_key) on conflict do nothing;
  return found;
end $$;

-- 发给一个人：用户操作里走 notify_user_link（署名办理人），定时任务里走 notify_sys_link（署名正则）
create or replace function e_tell(p_user uuid, p_text text, p_url text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if p_user is null then return; end if;
  if app_uid() is null then perform notify_sys_link(p_user, p_text, p_url, null);
  else perform notify_user_link(p_user, p_text, p_url, null); end if;
end $$;

-- 发给持有某权限点的全部在用账号
create or replace function e_tell_perm(p_perm text, p_text text, p_url text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u uuid;
begin
  for u in select id from app_user where active and user_perm(id, p_perm) loop
    perform e_tell(u, p_text, p_url);
  end loop;
end $$;

insert into path_param (key, value) values
  ('compute_expiry_notice_days', '7'),     -- 卡时到期前几天提醒单元负责人
  ('sync_stale_hours', '24'),              -- 同步程序或对账机器人多久没来算失联
  ('resource_grant_cap', '"current"')      -- 资源岗直接加额度的季度上限：current 照旧（API 另加库存、卡时不封顶）；exchange 与兑换同一上限
on conflict (key) do nothing;

-- ---------- 2. QOS 名存在研究单元上 ----------
alter table project add column if not exists cluster_qos text;
update project set cluster_qos = cluster_qos_name(code) where layer = 'paper' and cluster_qos is null and code is not null;

create or replace function trg_project_qos() returns trigger
language plpgsql as $$
begin
  if new.layer = 'paper' and new.cluster_qos is null and new.code is not null then new.cluster_qos := cluster_qos_name(new.code); end if;
  return new;
end $$;
drop trigger if exists project_qos on project;
create trigger project_qos before insert or update of layer, code, cluster_qos on project for each row execute function trg_project_qos();

-- 集群管理员改 QOS 名（集群上已改名时对上）
create or replace function set_unit_qos(p_unit uuid, p_qos text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v text := btrim(coalesce(p_qos, '')); p project;
begin
  if not (has_perm('cluster.sync') or has_perm('resource.grant')) then raise exception '需要权限：cluster.sync 或 resource.grant' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if v !~ '^[A-Za-z0-9_.-]{1,64}$' then raise exception 'QOS 名只能用字母、数字、下划线、点和连字符，最长 64 位'; end if;
  if exists (select 1 from project where cluster_qos = v and id <> p_unit) then raise exception 'QOS 名 % 已被别的研究单元占用', v; end if;
  update project set cluster_qos = v where id = p_unit;
  perform emit_event('unit', p_unit, 'qos_set', p.cluster_qos, v);
end $$;

-- ---------- 3. 平台 key 按编号认 ----------
create table if not exists unit_key_ext (
  project_id uuid primary key references project(id) on delete cascade,
  key_id     text not null check (length(key_id) between 1 and 120),
  set_by     uuid,
  set_at     timestamptz not null default now()
);
select seal('unit_key_ext');
alter table unit_key_op add column if not exists key_id text;

-- 中台里的 key 换了或删了，旧的平台编号随之作废；由对账机器人在 set_unit_key 时一并回存新编号
create or replace function trg_secret_unit_key() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare k text; o uuid;
begin
  if tg_op = 'DELETE' then k := old.owner_kind; o := old.owner_id; else k := new.owner_kind; o := new.owner_id; end if;
  if k <> 'unit' then return null; end if;
  if tg_op = 'DELETE' or tg_op = 'INSERT' or old.cipher is distinct from new.cipher then
    delete from unit_key_ext where project_id = o;
  end if;
  if tg_op <> 'DELETE' then
    -- 存回 key 即办结待办的「新建 key」
    update unit_key_op set status = 'done', done_by = app_uid(), done_at = now(), result = '已存回 key'
    where project_id = o and op = 'create' and status = 'open';
    perform emit_event('unit_key', o, case when tg_op = 'INSERT' then 'issued' else 'rotated' end);
  else
    perform emit_event('unit_key', o, 'removed');
  end if;
  return null;
end $$;
drop trigger if exists secret_unit_key on secret;
create trigger secret_unit_key after insert or update or delete on secret for each row execute function trg_secret_unit_key();

create or replace function set_unit_key_id(p_project uuid, p_key_id text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v text := btrim(coalesce(p_key_id, ''));
begin
  perform need_perm('secret.manage');
  if v = '' or length(v) > 120 then raise exception '平台 key 编号有误'; end if;
  if not exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then raise exception '这个研究单元在中台还没有 key，先存 key 再登记编号'; end if;
  insert into unit_key_ext (project_id, key_id, set_by) values (p_project, v, app_uid())
  on conflict (project_id) do update set key_id = excluded.key_id, set_by = excluded.set_by, set_at = now();
end $$;

-- ---------- 4. 上限与比例 ----------
alter table compute_grant add column if not exists q_start date;
update compute_grant set q_start = center_quarter((bought_at at time zone 'Asia/Shanghai')::date) where q_start is null;
create or replace function trg_compute_grant_expiry() returns trigger
language plpgsql as $$
begin
  if new.expires_on is null then new.expires_on := app_today() + compute_hours_days(); end if;
  if new.q_start is null then new.q_start := center_quarter(app_today()); end if;
  return new;
end $$;

-- 本季度全中心 API 额度上限，一处算：充值总额按 key 所在接口的汇率折算；p_with_stock 时另加登记的库存
create or replace function api_quarter_cap(p_q coin_quarter, p_with_stock boolean default false) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select round(p_q.total / coalesce((select unit_key_fx(r) from resource r where r.unit_key and r.kind = 'api' and r.active limit 1), 1), 2)
         + case when p_with_stock then coalesce(p_q.api_stock, 0) else 0 end
$$;

-- 本季度已换出的卡时（兑换和直接加的都算）
create or replace function gpu_quarter_used(p_q date) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(hours), 0) from compute_grant where q_start = p_q
$$;

-- ---------- 5. 兑换后自动开通 ----------
alter table unit_key_op drop constraint if exists unit_key_op_op_check;
alter table unit_key_op add constraint unit_key_op_op_check check (op in ('create', 'delete', 'quota'));
-- 调额度的操作单不挡新建、删除 key：各自同时只许一项未办
drop index if exists unit_key_op_open;
create unique index if not exists unit_key_op_open on unit_key_op (project_id) where status = 'open' and op <> 'quota';
create unique index if not exists unit_key_op_open_quota on unit_key_op (project_id) where status = 'open' and op = 'quota';

create or replace function unit_key_op_label(p_op text) returns text
language sql immutable as $$
  select case p_op when 'create' then '新建 key' when 'delete' then '删除 key' when 'quota' then '调 key 的额度上限' else p_op end
$$;

create or replace function buy_compute(p_project uuid, p_hours numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare price numeric := nullif((select value #>> '{}' from token_param where key = 'price'), '')::numeric; p project; need numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时由研究单元换'; end if;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '由研究单元的负责人办理' using errcode = '42501'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours) then raise exception '卡时须为正整数'; end if;
  -- 本季度公布了可供卡时的，换满即止
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if found and q.gpu_hours is not null then
    used := gpu_quarter_used(q.q_start);
    if used + p_hours > q.gpu_hours then
      raise exception '本季度全中心可供卡时 % 小时，已换出 %，剩余 %；这次要换 %（换满即止）', q.gpu_hours, used, greatest(q.gpu_hours - used, 0), p_hours;
    end if;
  end if;
  need := p_hours * price;
  if unit_coin_balance(p_project) < need then raise exception '研究单元的名义币不足：需要 %，账上 %', need, unit_coin_balance(p_project); end if;
  insert into unit_coin (project_id, kind, amount, user_id, note) values (p_project, 'compute', -need, app_uid(), format('换 %s 卡时', p_hours));
  insert into compute_grant (project_id, hours, coins, bought_by) values (p_project, p_hours, need, app_uid()) returning compute_grant.id into v_id;
  perform emit_event('compute_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'hours', p_hours, 'kind', 'buy'));
  perform e_tell_perm('resource.grant', format('研究单元「%s」用名义币换了 %s 小时 GPU 卡时，集群同步程序下一轮按新额度设 QOS（%s）；回执失败会再提醒。',
    p.name, p_hours, coalesce(p.cluster_qos, cluster_qos_name(p.code))), '#/resource/cluster');
  return v_id;
end $$;

create or replace function grant_compute_hours(p_project uuid, p_hours numeric, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare p project; n text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; q coin_quarter; used numeric;
begin
  perform need_perm('resource.grant');
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时只能加给在用、已成立的研究单元'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours, 2) then raise exception '卡时须大于 0，最多两位小数'; end if;
  if p_hours > 100000 then raise exception '一次最多加 100000 小时'; end if;
  if n is null then raise exception '须写明直接加卡时的原因'; end if;
  -- 与兑换同一上限（规则参数 resource_grant_cap = exchange 时）
  if e_param('resource_grant_cap', 'current') = 'exchange' then
    select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
    if found and q.gpu_hours is not null then
      used := gpu_quarter_used(q.q_start);
      if used + p_hours > q.gpu_hours then
        raise exception '本季度全中心可供卡时 % 小时，已换出 %，剩余 %；直接加的卡时也计入这个上限，这次要加 %', q.gpu_hours, used, greatest(q.gpu_hours - used, 0), p_hours;
      end if;
    end if;
  end if;
  insert into compute_grant (project_id, hours, coins, bought_by, kind, note)
  values (p_project, p_hours, 0, app_uid(), 'grant', n) returning id into v_id;
  perform emit_event('compute_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'hours', p_hours, 'kind', 'grant'));
  perform notify_user(p.owner_id, format('研究单元「%s」直接加了 %s 小时 GPU 卡时（%s）。集群下一次同步时按新的额度设 QOS，执行回执在研究单元页「GPU 卡时」看得到。', p.name, p_hours, n));
  perform notify_role('finance', format('研究单元「%s」直接加了 %s 小时 GPU 卡时（%s），未经名义币兑换，由 %s 办理。', p.name, p_hours, n, coalesce((select name from app_user where id = app_uid()), '资源岗')));
  return v_id;
end $$;

-- API 额度：换得后自动交给对账机器人。没有 key 的登记「新建 key」，有 key 的登记「调额度上限」；对账已暂停的只提醒
create or replace function e_api_provision(p_project uuid, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v uuid;
begin
  if exists (select 1 from unit_key_off where project_id = p_project) then return null; end if;
  if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then
    if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op = 'quota') then return null; end if;
    insert into unit_key_op (project_id, op, note, created_by) values (p_project, 'quota', left(p_note, 300), app_uid()) returning id into v;
  else
    if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op <> 'quota') then return null; end if;
    insert into unit_key_op (project_id, op, note, created_by) values (p_project, 'create', left(p_note, 300), app_uid()) returning id into v;
  end if;
  perform emit_event('unit_key_op', v, 'created', null, 'open', jsonb_build_object('project_id', p_project, 'auto', true));
  return v;
end $$;

create or replace function buy_api_quota(p_project uuid, p_coins numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare q coin_quarter; p project; r resource; fx numeric; amt numeric; used_q numeric; cap numeric; room numeric; v_id uuid; v_op uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，请等财务岗公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception 'API 额度由研究单元换'; end if;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '由研究单元的负责人办理' using errcode = '42501'; end if;
  select * into r from resource where unit_key and kind = 'api' and active;
  if not found then raise exception '财务岗尚未指定研究单元的 key 开在哪个接口资源上，请等财务岗在「资产盘点 › 研究单元 API key」登记'; end if;
  if p_coins is null or p_coins <= 0 or p_coins <> round(p_coins, 2) then raise exception '换出的名义币须大于 0，最多两位小数'; end if;
  if unit_coin_balance(p_project) < p_coins then raise exception '研究单元的名义币不足：需要 %，账上 %', p_coins, unit_coin_balance(p_project); end if;
  fx := unit_key_fx(r);
  amt := round(p_coins * q.api_rate / fx, 2);
  if amt <= 0 then raise exception '换得的额度不足 0.01 %', r.unit; end if;
  select coalesce(sum(quota), 0) into used_q from api_grant where q_start = q.q_start;
  -- 本季度可换的 API 额度就是公布的总额对应的额度；库存只做登记和对账（0175）
  cap := api_quarter_cap(q, false);
  room := cap - used_q;
  if amt > room then
    raise exception '本季度全中心可换 API 额度 % %（总额 % 元折算），已换 %，剩余 %，最多还能用 % 名义币换；这次要换 %（换满即止）',
      cap, r.unit, q.total, used_q, greatest(room, 0), greatest(floor(room * fx / q.api_rate * 100) / 100, 0), amt;
  end if;
  insert into unit_coin (project_id, kind, amount, user_id, note) values (p_project, 'api', -p_coins, app_uid(), format('换 %s %s API 额度', amt, r.unit));
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate)
  values (p_project, amt, p_coins, q.api_rate, q.q_start, app_uid(), r.id, case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end) returning api_grant.id into v_id;
  perform emit_event('api_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'quota', amt, 'kind', 'buy'));
  v_op := e_api_provision(p_project, format('名义币换得 %s %s，自动交对账机器人', amt, r.unit));
  perform e_tell_perm('secret.manage', format('研究单元「%s」用名义币换了 %s %s API 额度（%s）。%s', p.name, amt, r.unit, r.name,
    case when exists (select 1 from unit_key_off where project_id = p_project) then '这个研究单元的对账已暂停，恢复对账后才会开通。'
         when v_op is not null and exists (select 1 from unit_key_op k where k.id = v_op and k.op = 'create') then '这个研究单元还没有 key，已自动登记「新建 key」，对账机器人建好后通知负责人。'
         else '已自动登记「调额度上限」，对账机器人办结后回告；失败会再提醒。' end), '#/resource/api');
  return v_id;
end $$;

create or replace function grant_api_quota(p_project uuid, p_amount numeric, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare q coin_quarter; p project; r resource; fx numeric; used_q numeric; cap numeric; n text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; same boolean;
begin
  perform need_perm('resource.grant');
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，公布后再加 API 额度'; end if;
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '额度只能加给在用、已成立的研究单元'; end if;
  select * into r from resource where unit_key and kind = 'api' and active;
  if not found then raise exception '财务岗尚未指定研究单元的 key 开在哪个接口资源上，请先在「资产盘点 › 研究单元 API key」登记'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception '额度须大于 0，最多两位小数'; end if;
  if n is null then raise exception '须写明直接加 API 额度的原因'; end if;
  fx := unit_key_fx(r);
  select coalesce(sum(quota), 0) into used_q from api_grant where q_start = q.q_start;
  -- 规则参数 resource_grant_cap：current 照旧另加库存；exchange 与兑换同一上限
  same := e_param('resource_grant_cap', 'current') = 'exchange';
  cap := api_quarter_cap(q, not same);
  if used_q + p_amount > cap then
    raise exception '本季度全中心可换 API 额度 % %（%），已换 %，剩余 %；直接加的额度也计入这个上限，这次要加 %',
      cap, r.unit, format('充值额折 %s%s', api_quarter_cap(q, false), case when same then '' else format(' 加库存 %s', coalesce(q.api_stock, 0)) end),
      used_q, greatest(cap - used_q, 0), p_amount;
  end if;
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate, kind, note)
  values (p_project, p_amount, 0, q.api_rate, q.q_start, app_uid(), r.id,
    case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end, 'grant', n)
  returning id into v_id;
  perform emit_event('api_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'quota', p_amount, 'kind', 'grant'));
  perform notify_user(p.owner_id, format('研究单元「%s」直接加了 %s %s API 额度（%s）。红皇后下一次对账时把研究单元 key 的上限调上去。', p.name, p_amount, r.unit, n));
  perform notify_role('finance', format('研究单元「%s」直接加了 %s %s API 额度（%s），未经名义币兑换，由 %s 办理。', p.name, p_amount, r.unit, n, coalesce((select name from app_user where id = app_uid()), '资源岗')));
  return v_id;
end $$;

-- 集群回执：失败提醒资源岗、单元负责人和最近一次换卡时的人
create or replace function ack_cluster_quota(p_project uuid, p_hours numeric, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300); aid uuid; who uuid; txt text;
begin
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
    perform e_tell_perm('resource.grant', txt, '#/resource/cluster');
    perform e_tell(p.owner_id, txt, '#/unit/' || p.id);
    select bought_by into who from compute_grant where project_id = p_project order by bought_at desc limit 1;
    if who is distinct from p.owner_id then perform e_tell(who, txt, '#/unit/' || p.id); end if;
  end if;
end $$;

create or replace function request_unit_key_op(p_project uuid, p_op text, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare p project; s secret; n text := nullif(btrim(coalesce(p_note, '')), ''); q numeric; v_id uuid; kid text;
begin
  perform need_perm('secret.manage');
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '研究单元不存在或已停用'; end if;
  if p_op not in ('create', 'delete') then raise exception '操作只能是新建或删除'; end if;
  if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op <> 'quota') then
    raise exception '这个研究单元有一项 key 操作还没办完，等红皇后对账办结后再试';
  end if;
  select coalesce(sum(g.quota), 0) into q from api_grant g where g.project_id = p_project;

  if p_op = 'create' then
    if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then raise exception '这个研究单元已经有 key'; end if;
    if exists (select 1 from unit_key_off where project_id = p_project) then raise exception '这个研究单元的对账已暂停，先点「恢复对账」'; end if;
    if q <= 0 then raise exception '这个研究单元还没有 API 额度，先在「加额度」里加，或由负责人兑换'; end if;
    insert into unit_key_op (project_id, op, note, created_by) values (p_project, 'create', n, app_uid()) returning id into v_id;
    perform notify_role('finance', format('研究单元「%s」要新建 API key（%s），已交给红皇后，下一次对账时建好并私聊负责人。', p.name, coalesce(n, '资源岗发起')));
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
    perform notify_user(p.owner_id, format('研究单元「%s」的 API key 已停用，名单内成员暂时取不到 key。要恢复请找资源岗；恢复后有额度的会重新建 key。', p.name));
  end if;
  perform emit_event('unit_key_op', v_id, 'created', null, 'open', jsonb_build_object('project_id', p_project, 'op', p_op));
  return v_id;
end $$;

create or replace function cancel_unit_key_op(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare o unit_key_op; p project;
begin
  perform need_perm('secret.manage');
  select * into o from unit_key_op where id = p_id and status = 'open';
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结或撤回'; end if;
  select * into p from project where id = o.project_id;
  update unit_key_op set status = 'cancelled', done_by = app_uid(), done_at = now(),
    result = left(case when o.op = 'delete' then '资源岗撤回；对账仍暂停，要恢复请点「恢复对账」' else '资源岗撤回' end, 300)
  where id = p_id;
  perform emit_event('unit_key_op', p_id, 'cancelled', 'open', 'cancelled', jsonb_build_object('project_id', o.project_id, 'op', o.op));
  if o.created_by is not null and o.created_by <> app_uid() then
    perform notify_user(o.created_by, format('研究单元「%s」的 key 操作（%s）已被资源岗撤回，不会再执行。',
      coalesce(p.name, '研究单元'), unit_key_op_label(o.op)));
  end if;
end $$;

-- 办结或失败都回告发起人和单元负责人；失败另提醒资源岗（进待办）
create or replace function finish_unit_key_op(p_id uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare o unit_key_op; p project; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 300); txt text;
begin
  perform need_perm('secret.manage');
  if p_ok is null then raise exception '须写明是否办成'; end if;
  update unit_key_op set status = case when p_ok then 'done' else 'failed' end, done_by = app_uid(), done_at = now(), result = nt
  where id = p_id and status = 'open' returning * into o;
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结'; end if;
  select * into p from project where id = o.project_id;
  perform emit_event('unit_key_op', p_id, case when p_ok then 'done' else 'failed' end, 'open', o.status, jsonb_build_object('project_id', o.project_id, 'op', o.op, 'note', nt));
  txt := format('研究单元「%s」的 key 操作（%s）%s%s', p.name, unit_key_op_label(o.op), case when p_ok then '已办成' else '没有办成' end, coalesce('：' || nt, ''));
  perform e_tell(o.created_by, txt, '#/resource/api');
  if p.owner_id is distinct from o.created_by and o.op <> 'create' then perform e_tell(p.owner_id, txt, '#/unit/' || p.id); end if;
  if not p_ok then perform e_tell_perm('secret.manage', txt || '。请核对后重新发起。', '#/resource/api'); end if;
end $$;

-- 比例锁定：本季度有预算兑换或名义币换 API 额度后，比例不再改；公布后通知持有算力与模型接口预算行的课题负责人
create or replace function publish_coin_quarter(p_total numeric, p_rate numeric, p_api_rate numeric, p_gpu_price numeric, p_gpu_hours numeric default null, p_note text default null)
returns date language plpgsql security definer set search_path to 'public' as $$
declare q date := center_quarter(app_today()); old coin_quarter; n text := nullif(btrim(coalesce(p_note, '')), ''); used numeric; api_used boolean; fresh boolean; u uuid;
begin
  perform need_perm('budget.issue');
  if p_total is null or p_total < 0 then raise exception '可兑换总额不能为负'; end if;
  if coalesce(p_rate, 0) <= 0 or coalesce(p_api_rate, 0) <= 0 or coalesce(p_gpu_price, 0) <= 0 then raise exception '三个兑换比例都须大于 0'; end if;
  if p_gpu_hours is not null and p_gpu_hours < 0 then raise exception '可供卡时不能为负'; end if;
  if length(n) > 300 then raise exception '说明不超过 300 个字'; end if;
  select * into old from coin_quarter where q_start = q for update;
  fresh := not found;
  if found then
    select coalesce(sum(amount), 0) into used from budget_coin_exchange where q_start = q;
    api_used := exists (select 1 from api_grant where q_start = q and kind = 'buy');
    if (used > 0 or api_used) and (p_rate <> old.rate or p_api_rate <> old.api_rate or p_gpu_price <> old.gpu_price) then
      raise exception '本季度已有兑换（%），兑换比例不能再改；比例下季度重新公布',
        concat_ws('、', case when used > 0 then '预算兑名义币' end, case when api_used then '名义币换 API 额度' end);
    end if;
    if p_total < used then raise exception '本季度已兑换 %，总额不能低于该数', used; end if;
    if p_gpu_hours is not null and p_gpu_hours < gpu_quarter_used(q) then raise exception '本季度已换出 % 小时卡时，可供卡时不能低于该数', gpu_quarter_used(q); end if;
    update coin_quarter set total = p_total, rate = p_rate, api_rate = p_api_rate, gpu_price = p_gpu_price, gpu_hours = coalesce(p_gpu_hours, gpu_hours), note = coalesce(n, note),
           published_by = app_uid(), published_at = now() where q_start = q;
  else
    insert into coin_quarter (q_start, total, rate, api_rate, gpu_price, gpu_hours, note, published_by) values (q, p_total, p_rate, p_api_rate, p_gpu_price, p_gpu_hours, n, app_uid());
  end if;
  insert into token_param (key, value) values ('price', to_jsonb(p_gpu_price)) on conflict (key) do update set value = excluded.value;
  perform emit_event('coin_quarter', null, case when fresh then 'published' else 'revised' end, null, null,
    jsonb_build_object('q_start', q, 'total', p_total, 'rate', p_rate, 'api_rate', p_api_rate, 'gpu_price', p_gpu_price, 'gpu_hours', p_gpu_hours));
  for u in select distinct p.owner_id from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id
           join budget_category c on c.id = l.category_id
           where c.coin and b.year = extract(year from app_today())::int and l.rejected_at is null and p.active and p.owner_id is not null loop
    perform e_tell(u, format('%s 本季度兑换数已%s：可兑换总额 %s 元，预算兑名义币 1 元 = %s 币，名义币兑 API 1 币 = %s 元，卡时标价 %s 币/小时%s。课题的算力与模型接口预算行可以按此兑给研究单元。',
      to_char(q, 'YYYY-MM'), case when fresh then '公布' else '更新' end, p_total, p_rate, p_api_rate, p_gpu_price,
      case when coalesce(p_gpu_hours, old.gpu_hours) is not null then format('，本季度可供卡时 %s 小时', coalesce(p_gpu_hours, old.gpu_hours)) else '' end), '#/token');
  end loop;
  return q;
end $$;

-- ---------- 6. 心跳 ----------
create table if not exists sync_heartbeat (
  name       text primary key check (name in ('cluster', 'apikey')),
  last_at    timestamptz not null default now(),
  note       text check (note is null or length(note) <= 200),
  by_user    uuid,
  alerted_at timestamptz
);
select seal('sync_heartbeat');

create or replace function e_beat(p_name text, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into sync_heartbeat (name, last_at, note, by_user) values (p_name, now(), left(p_note, 200), app_uid())
  on conflict (name) do update set last_at = now(), note = coalesce(excluded.note, sync_heartbeat.note), by_user = excluded.by_user, alerted_at = null;
end $$;

-- 外部程序每一轮都报一次（没有待办的轮次也报）：cluster 要 cluster.sync，apikey 要 secret.manage
create or replace function sync_heartbeat(p_name text, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if p_name = 'cluster' then
    if not has_perm('cluster.sync') then raise exception '需要权限：cluster.sync' using errcode = '42501'; end if;
  elsif p_name = 'apikey' then
    if not has_perm('secret.manage') then raise exception '需要权限：secret.manage' using errcode = '42501'; end if;
  else raise exception '只能是 cluster 或 apikey';
  end if;
  perform e_beat(p_name, nullif(btrim(coalesce(p_note, '')), ''));
end $$;

-- 经 /mcp 办成的回写也算一次心跳
create or replace function trg_api_call_beat() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not new.ok then return null; end if;
  if new.action in ('report_cluster_users', 'report_cluster_usage', 'report_cluster_nodes', 'ack_cluster_quota', 'finish_cluster_request',
                    'check_cluster_account', 'import_cluster_bindings', 'finish_cluster_close') then
    perform e_beat('cluster');
  elsif new.action in ('set_unit_key', 'finish_unit_key_op') then
    perform e_beat('apikey');
  end if;
  return null;
end $$;
drop trigger if exists api_call_beat on api_call;
create trigger api_call_beat after insert on api_call for each row execute function trg_api_call_beat();

create or replace view api.sync_heartbeat as
  select h.name, case h.name when 'cluster' then '集群同步程序' else 'API 对账机器人' end as label, h.last_at, h.note,
         (select name from app_user where id = h.by_user) as by_name,
         h.last_at < now() - make_interval(hours => e_param('sync_stale_hours', '24')::int) as stale
  from sync_heartbeat h
  where has_perm('read.resource') or has_perm('cluster.sync') or has_perm('secret.manage');
grant select on api.sync_heartbeat to app_api;

-- ---------- 视图：QOS 取存档、key 带平台编号 ----------
create or replace view api.cluster_quota as
 SELECT id AS project_id,
    code AS project_code,
    name AS project_name,
    COALESCE(( SELECT sum(g.hours) AS sum
           FROM compute_grant g
          WHERE (g.project_id = p.id)), (0)::numeric) AS granted_hours,
    COALESCE(( SELECT sum(u.hours) AS sum
           FROM cluster_usage u
          WHERE (u.project_id = p.id)), (0)::numeric) AS used_hours,
    unit_hours_left(id) AS left_hours,
    ( SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', u.id, 'name', u.name, 'owner', (u.id = p.owner_id), 'cluster_user', ( SELECT a.username
                   FROM cluster_account a
                  WHERE ((a.user_id = u.id) AND (a.status = 'ok'::text)))) ORDER BY u.name), '[]'::jsonb) AS "coalesce"
           FROM app_user u
          WHERE (u.active AND ((u.id = p.owner_id) OR (EXISTS ( SELECT 1
                   FROM project_member m
                  WHERE ((m.project_id = p.id) AND (m.user_id = u.id) AND (m.left_on IS NULL))))))) AS members,
    ( SELECT jsonb_build_object('hours', a.hours, 'ok', a.ok, 'note', a.note, 'at', a.reported_at) AS jsonb_build_object
           FROM cluster_ack a
          WHERE (a.project_id = p.id)
          ORDER BY a.reported_at DESC
         LIMIT 1) AS last_ack,
    unit_hours_expired(id) AS expired_hours,
    ( SELECT min(g.expires_on) AS min
           FROM compute_grant g
          WHERE ((g.project_id = p.id) AND (g.expires_on >= app_today()))) AS next_expiry,
    COALESCE(cluster_qos, cluster_qos_name(code)) AS qos,
    cluster_gpu_cap() AS gpu_cap,
    ( SELECT COALESCE(array_agg(a.username ORDER BY a.username), '{}'::text[]) AS "coalesce"
           FROM (cluster_account a
             JOIN app_user u ON ((u.id = a.user_id)))
          WHERE ((a.status = 'ok'::text) AND u.active AND ((u.id = p.owner_id) OR (EXISTS ( SELECT 1
                   FROM project_member m
                  WHERE ((m.project_id = p.id) AND (m.user_id = u.id) AND (m.left_on IS NULL))))))) AS cluster_users,
    parent_id AS topic_id
   FROM project p
  WHERE ((layer = 'paper'::text) AND active AND (NOT proposed) AND (app_role() IS NOT NULL));

create or replace view api.unit_api_key as
 SELECT p.id AS project_id,
    p.code AS project_code,
    p.name AS project_name,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = p.owner_id)) AS owner_name,
    COALESCE(( SELECT sum(g.quota) AS sum
           FROM api_grant g
          WHERE (g.project_id = p.id)), (0)::numeric) AS api_quota,
    ( SELECT r.unit
           FROM (api_grant g
             JOIN resource r ON ((r.id = g.resource_id)))
          WHERE (g.project_id = p.id)
          ORDER BY g.bought_at DESC
         LIMIT 1) AS api_unit,
    ( SELECT max(g.bought_at) AS max
           FROM api_grant g
          WHERE (g.project_id = p.id)) AS last_bought_at,
    (s.owner_id IS NOT NULL) AS has_key,
    s.hint AS key_hint,
    s.set_at AS key_set_at,
    d.since AS rotate_since,
    d.who AS rotate_who,
    (has_perm('secret.view'::text) OR on_unit_roster(p.id, app_uid())) AS can_get,
    (EXISTS ( SELECT 1
           FROM unit_key_off f
          WHERE (f.project_id = p.id))) AS paused,
    ( SELECT x.key_id FROM unit_key_ext x WHERE x.project_id = p.id AND has_perm('secret.manage'::text)) AS key_id
   FROM ((project p
     LEFT JOIN secret s ON (((s.owner_kind = 'unit'::text) AND (s.owner_id = p.id))))
     LEFT JOIN unit_key_due d ON ((d.project_id = p.id)))
  WHERE ((p.layer = 'paper'::text) AND p.active AND (NOT p.proposed) AND (app_role() IS NOT NULL) AND ((s.owner_id IS NOT NULL) OR (EXISTS ( SELECT 1
           FROM api_grant g
          WHERE (g.project_id = p.id)))) AND (has_perm('read.resource'::text) OR on_unit_roster(p.id, app_uid())));

create or replace view api.unit_key_op as
 SELECT o.id,
    o.project_id,
    p.code AS project_code,
    p.name AS project_name,
    o.op,
    o.status,
    o.key_tail,
    o.note,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = o.created_by)) AS created_by_name,
    o.created_at,
    o.done_at,
    o.result,
    (EXISTS ( SELECT 1
           FROM unit_key_off f
          WHERE (f.project_id = o.project_id))) AS paused,
    o.key_id,
    ( SELECT COALESCE(sum(g.quota), (0)::numeric) FROM api_grant g WHERE g.project_id = o.project_id) AS api_quota
   FROM (unit_key_op o
     JOIN project p ON ((p.id = o.project_id)))
  WHERE has_perm('secret.manage'::text);

-- ---------- 待办：回执失败、key 操作失败、同步失联 ----------
create or replace view todo_src_e_cluster_failed as
  select u.id as user_id, 'cluster_failed'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('集群没按新额度设好「%s」的 QOS', p.name) as title, '#/resource/cluster'::text as link, a.reported_at as since, null::date as due
  from project p
  join lateral (select * from cluster_ack k where k.project_id = p.id order by k.reported_at desc limit 1) a on not a.ok
  join app_user u on u.active and user_perm(u.id, 'resource.grant')
  where p.layer = 'paper' and p.active;

create or replace view todo_src_e_key_failed as
  select u.id as user_id, 'unit_key_failed'::text as kind, 'unit_key_op'::text as obj_kind, o.id as obj_id,
         format('「%s」的 key 操作（%s）没有办成', p.name, unit_key_op_label(o.op)) as title, '#/resource/api'::text as link, o.done_at as since, null::date as due
  from unit_key_op o join project p on p.id = o.project_id
  join app_user u on u.active and user_perm(u.id, 'secret.manage')
  where o.status = 'failed' and p.active
    and not exists (select 1 from unit_key_op x where x.project_id = o.project_id and x.op = o.op and x.created_at > o.created_at);

create or replace view todo_src_e_sync_stale as
  select u.id as user_id, 'sync_stale'::text as kind, 'sync'::text as obj_kind, null::uuid as obj_id,
         format('%s 已 %s 小时没有回音', case h.name when 'cluster' then '集群同步程序' else 'API 对账机器人' end,
                floor(extract(epoch from now() - h.last_at) / 3600)::int) as title,
         case h.name when 'cluster' then '#/resource/cluster' else '#/resource/api' end as link, h.last_at as since, null::date as due
  from sync_heartbeat h join app_user u on u.active and user_perm(u.id, 'resource.grant')
  where h.last_at < now() - make_interval(hours => e_param('sync_stale_hours', '24')::int);

-- ---------- 7. 定时：卡时到期提醒、心跳失联提醒 ----------
create or replace function e_cluster_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n int := 0; g record; h record; d int := e_param('compute_expiry_notice_days', '7')::int; lft numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 卡时到期前提醒单元负责人：每笔一次，还有剩余的才提醒
  for g in select c.id, c.project_id, c.hours, c.expires_on, p.name, p.owner_id from compute_grant c join project p on p.id = c.project_id
           where p.active and p.layer = 'paper' and c.expires_on >= app_today() and c.expires_on <= app_today() + d loop
    lft := unit_hours_left(g.project_id);
    if lft > 0 and e_once('compute_expiry:' || g.id) then
      perform e_tell(g.owner_id, format('研究单元「%s」有一笔 %s 小时的 GPU 卡时 %s 到期，研究单元现有剩余 %s 小时。到期未用的作废，请在到期前用完。',
        g.name, trim_scale(g.hours), to_char(g.expires_on, 'YYYY-MM-DD'), trim_scale(lft)), '#/unit/' || g.project_id);
      n := n + 1;
    end if;
  end loop;
  -- 同步程序或对账机器人失联：每次失联提醒一次
  for h in select * from sync_heartbeat where alerted_at is null and last_at < now() - make_interval(hours => e_param('sync_stale_hours', '24')::int) loop
    perform e_tell_perm('resource.grant', format('%s 自 %s 起没有回音（超过 %s 小时）。%s',
      case h.name when 'cluster' then '集群同步程序' else 'API 对账机器人' end, to_char(h.last_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), e_param('sync_stale_hours', '24'),
      case h.name when 'cluster' then '换得的卡时、开户和名单不会下发到集群，请检查同步程序。' else '换得的 API 额度和 key 操作不会办理，请检查对账机器人。' end),
      case h.name when 'cluster' then '#/resource/cluster' else '#/resource/api' end);
    update sync_heartbeat set alerted_at = now() where name = h.name;
    n := n + 1;
  end loop;
  return n;
end $$;

-- 资源与代币的定时提醒：worker 每轮在 coin_tick 之后调用；后续迁移在这里接上各项
create or replace function resource_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return e_cluster_tick();
end $$;

select rebuild_my_todo();
