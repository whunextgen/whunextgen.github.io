-- 资源岗直接操作（承 #245）：直接加 GPU 卡时、直接加 API 额度、新建和删除研究单元的 key。
--   一、直接加卡时：不经名义币购买，记一笔 compute_grant（kind = 'grant'，coins = 0），须写明原因。
--       中台只记账，集群一侧下一次同步读 cluster_quota 时按新的 granted_hours 设 QOS，照常报回执。
--   二、直接加 API 额度：记一笔 api_grant（kind = 'grant'，coins = 0），计入本季度已兑换，受全中心季度上限约束，
--       满额即止。红皇后的对账按累计额度调 key 的上限。
--   三、新建和删除 key：中台没有 GreatRouter 的凭据，登记成请求（unit_key_op），由红皇后在对账时执行并回填结果。
--       删除的同时暂停这个单元的对账（unit_key_off），否则下一轮「有额度没 key」会自动重建；
--       恢复时点「恢复对账」，有额度的下一轮再自动建 key。

-- ---------- 一、直接加卡时 ----------
alter table compute_grant add column kind text not null default 'buy' check (kind in ('buy', 'grant'));
alter table compute_grant add column note text check (note is null or length(note) <= 300);
alter table compute_grant drop constraint compute_grant_coins_check;
alter table compute_grant add constraint compute_grant_coins_check
  check ((kind = 'buy' and coins > 0) or (kind = 'grant' and coins = 0));

create function grant_compute_hours(p_project uuid, p_hours numeric, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; n text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
begin
  perform need_perm('resource.grant');
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时只能加给在用、已成立的研究单元'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours, 2) then raise exception '卡时须大于 0，最多两位小数'; end if;
  if p_hours > 100000 then raise exception '一次最多加 100000 小时'; end if;
  if n is null then raise exception '须写明直接加卡时的原因'; end if;
  insert into compute_grant (project_id, hours, coins, bought_by, kind, note)
  values (p_project, p_hours, 0, app_uid(), 'grant', n) returning id into v_id;
  perform notify_user(p.owner_id, format('研究单元「%s」直接加了 %s 小时 GPU 卡时（%s）。集群下一次同步时按新的额度设 QOS，执行回执在研究单元页「GPU 卡时」看得到。', p.name, p_hours, n));
  perform notify_role('finance', format('研究单元「%s」直接加了 %s 小时 GPU 卡时（%s），未经名义币兑换，由 %s 办理。', p.name, p_hours, n, coalesce((select name from app_user where id = app_uid()), '资源岗')));
  return v_id;
end $$;

-- ---------- 二、直接加 API 额度 ----------
alter table api_grant add column kind text not null default 'buy' check (kind in ('buy', 'grant'));
alter table api_grant add column note text check (note is null or length(note) <= 300);
alter table api_grant drop constraint api_grant_coins_check;
alter table api_grant add constraint api_grant_coins_check
  check ((kind = 'buy' and coins > 0) or (kind = 'grant' and coins = 0));

create function grant_api_quota(p_project uuid, p_amount numeric, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare q coin_quarter; p project; r resource; fx numeric; used_q numeric; cap numeric; n text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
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
  cap := round(q.total / fx, 2) + coalesce(q.api_stock, 0);
  if used_q + p_amount > cap then
    raise exception '本季度全中心可换 API 额度 % %（充值额折 % 加库存 %），已换 %，剩余 %；直接加的额度也计入这个上限，这次要加 %',
      cap, r.unit, round(q.total / fx, 2), coalesce(q.api_stock, 0), used_q, greatest(cap - used_q, 0), p_amount;
  end if;
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate, kind, note)
  values (p_project, p_amount, 0, q.api_rate, q.q_start, app_uid(), r.id,
    case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end, 'grant', n)
  returning id into v_id;
  perform notify_user(p.owner_id, format('研究单元「%s」直接加了 %s %s API 额度（%s）。红皇后下一次对账时把研究单元 key 的上限调上去。', p.name, p_amount, r.unit, n));
  perform notify_role('finance', format('研究单元「%s」直接加了 %s %s API 额度（%s），未经名义币兑换，由 %s 办理。', p.name, p_amount, r.unit, n, coalesce((select name from app_user where id = app_uid()), '资源岗')));
  return v_id;
end $$;

-- ---------- 三、新建和删除 key ----------
create table unit_key_op (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references project,
  op          text not null check (op in ('create', 'delete')),
  status      text not null default 'open' check (status in ('open', 'done', 'failed', 'cancelled')),
  key_tail    text check (key_tail is null or length(key_tail) <= 12),  -- 删除时记下中台存的 key 尾号，红皇后据此在平台上认 key
  note        text check (note is null or length(note) <= 300),
  created_by  uuid not null references app_user,
  created_at  timestamptz not null default now(),
  done_by     uuid references app_user,
  done_at     timestamptz,
  result      text check (result is null or length(result) <= 300)
);
create index on unit_key_op (project_id, status);
create unique index unit_key_op_open on unit_key_op (project_id) where status = 'open';
select seal('unit_key_op');
create trigger audit after insert or update or delete on unit_key_op for each row execute function trg_audit();

-- 暂停对账：删了 key 的单元先停在这里，恢复后才自动建
create table unit_key_off (
  project_id uuid primary key references project,
  reason     text check (reason is null or length(reason) <= 300),
  by         uuid references app_user,
  at         timestamptz not null default now()
);
select seal('unit_key_off');
create trigger audit after insert or update or delete on unit_key_off for each row execute function trg_audit();

-- 资源岗发起：新建或删除研究单元的 key。删除时同时清掉中台存的 key、暂停对账，并私聊负责人
create function request_unit_key_op(p_project uuid, p_op text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; s secret; n text := nullif(btrim(coalesce(p_note, '')), ''); q numeric; v_id uuid;
begin
  perform need_perm('secret.manage');
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '研究单元不存在或已停用'; end if;
  if p_op not in ('create', 'delete') then raise exception '操作只能是新建或删除'; end if;
  if exists (select 1 from unit_key_op where project_id = p_project and status = 'open') then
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
    insert into unit_key_off (project_id, reason, by) values (p_project, coalesce(n, '删除 key'), app_uid())
    on conflict (project_id) do update set reason = excluded.reason, by = excluded.by, at = now();
    insert into unit_key_op (project_id, op, key_tail, note, created_by)
    values (p_project, 'delete', s.hint, n, app_uid()) returning id into v_id;
    delete from secret where owner_kind = 'unit' and owner_id = p_project;
    perform notify_user(p.owner_id, format('研究单元「%s」的 API key 已停用，名单内成员暂时取不到 key。要恢复请找资源岗；恢复后有额度的会重新建 key。', p.name));
  end if;
  return v_id;
end $$;

-- 恢复对账：删掉暂停记录。有额度、没 key 的，红皇后下一轮自动建
create function resume_unit_key(p_project uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p project;
begin
  perform need_perm('secret.manage');
  select * into p from project where id = p_project;
  if not found then raise exception '研究单元不存在'; end if;
  delete from unit_key_off where project_id = p_project;
  if not found then raise exception '这个研究单元的对账没有暂停'; end if;
  perform notify_user(p.owner_id, format('研究单元「%s」的 API key 对账已恢复。有额度的，红皇后会在下一次对账时建好 key 并通知名单内成员。', p.name));
end $$;

-- 红皇后办结：成功或失败都写回
create function finish_unit_key_op(p_id uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('secret.manage');
  if p_ok is null then raise exception '须写明是否办成'; end if;
  update unit_key_op set status = case when p_ok then 'done' else 'failed' end, done_by = app_uid(), done_at = now(),
    result = left(nullif(btrim(coalesce(p_note, '')), ''), 300)
  where id = p_id and status = 'open';
  if not found then raise exception '没有这项待办的 key 操作，可能已经办结'; end if;
end $$;

select expose('grant_compute_hours(uuid, numeric, text)', 'grant_api_quota(uuid, numeric, text)',
  'request_unit_key_op(uuid, text, text)', 'resume_unit_key(uuid)', 'finish_unit_key_op(uuid, boolean, text)');

-- 资源岗看 key 操作和暂停状态
create view api.unit_key_op as
  select o.id, o.project_id, p.code as project_code, p.name as project_name, o.op, o.status, o.key_tail, o.note,
         (select name from app_user where id = o.created_by) as created_by_name, o.created_at, o.done_at, o.result,
         exists (select 1 from unit_key_off f where f.project_id = o.project_id) as paused
  from unit_key_op o join project p on p.id = o.project_id
  where has_perm('secret.manage');
grant select on api.unit_key_op to app_api;

-- 研究单元的 key：末尾加 paused，红皇后的对账据此跳过
create or replace view api.unit_api_key as
  select p.id as project_id, p.code as project_code, p.name as project_name, (select name from app_user where id = p.owner_id) as owner_name,
         coalesce((select sum(g.quota) from api_grant g where g.project_id = p.id), 0) as api_quota,
         (select r.unit from api_grant g join resource r on r.id = g.resource_id where g.project_id = p.id order by g.bought_at desc limit 1) as api_unit,
         (select max(g.bought_at) from api_grant g where g.project_id = p.id) as last_bought_at,
         s.owner_id is not null as has_key, s.hint as key_hint, s.set_at as key_set_at,
         d.since as rotate_since, d.who as rotate_who,
         (has_perm('secret.view') or on_unit_roster(p.id, app_uid())) as can_get,
         exists (select 1 from unit_key_off f where f.project_id = p.id) as paused
  from project p
  left join secret s on s.owner_kind = 'unit' and s.owner_id = p.id
  left join unit_key_due d on d.project_id = p.id
  where p.layer = 'paper' and p.active and not p.proposed and app_role() is not null
    and (s.owner_id is not null or exists (select 1 from api_grant g where g.project_id = p.id))
    and (has_perm('read.resource') or on_unit_roster(p.id, app_uid()));
grant select on api.unit_api_key to app_api;

-- 兑换明细带上来源和说明：直接加的标「调配」
create or replace view api.api_grant as
  select g.id, g.project_id, p.code as project_code, p.name as project_name, g.quota, g.coins, g.rate, g.q_start,
         (select name from app_user where id = g.bought_by) as bought_by_name, g.bought_at,
         g.resource_id, r.name as resource_name, r.unit, g.fx_rate, g.kind, g.note
  from api_grant g join project p on p.id = g.project_id join resource r on r.id = g.resource_id where app_role() is not null;
grant select on api.api_grant to app_api;
