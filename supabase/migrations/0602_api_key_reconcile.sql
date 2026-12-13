-- 红皇后办 key 操作单、回报心跳、回写平台余额
--   一、调额度上限的操作单带上平台 key 编号：0390 起只有「删除 key」的单子记了编号，调额度上限的单子只到研究单元，
--       机器人还得自己去找平台上是哪一把 key。这里在登记时一并记下（e_api_provision），已经开着的按中台登记的平台编号补上。
--   二、api.unit_key_op 末尾加列 current_key_id、api_unit、resource_id、resource_name：机器人读这一张视图就知道
--       办哪一单、平台上是哪一把 key、上限设到多少、按什么计价单位、key 开在哪个接口资源上，不用再去对几张表。
--   三、平台余额回写：新增 report_resource_balance —— 接口资源（kind = 'api'）的服务商账户余额和日期由对账机器人每天写回，
--       不再由财务岗手工填。权限点与心跳同一项（secret.manage），经 /mcp 办成的也记一次心跳。
--   四、说明：心跳（sync_heartbeat）与操作单的办结（finish_unit_key_op）0390 起已有，这里只把余额回写接上同一套。
-- 指南：已同步（web/src/guide.tsx「用名义币换 API 额度和 GPU 卡时」、docs/manual/resource.md 第九节 API）

-- ---------- 一、调额度上限的操作单带上平台 key 编号 ----------
create or replace function e_api_provision(p_project uuid, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v uuid; kid text;
begin
  if exists (select 1 from unit_key_off where project_id = p_project) then return null; end if;
  -- 平台上的 key 按编号认：调额度上限的单子也记下来，机器人照单办理
  select key_id into kid from unit_key_ext where project_id = p_project;
  if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then
    if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op = 'quota') then return null; end if;
    insert into unit_key_op (project_id, op, key_id, note, created_by)
    values (p_project, 'quota', kid, left(p_note, 300), app_uid()) returning id into v;
  else
    if exists (select 1 from unit_key_op where project_id = p_project and status = 'open' and op <> 'quota') then return null; end if;
    insert into unit_key_op (project_id, op, note, created_by) values (p_project, 'create', left(p_note, 300), app_uid()) returning id into v;
  end if;
  perform emit_event('unit_key_op', v, 'created', null, 'open', jsonb_build_object('project_id', p_project, 'auto', true));
  return v;
end $$;

-- 已经开着的调额度单按中台登记的平台编号补上
update unit_key_op o set key_id = x.key_id from unit_key_ext x
 where x.project_id = o.project_id and o.op = 'quota' and o.status = 'open' and o.key_id is null;

-- ---------- 二、操作单带上机器人办事要用的信息 ----------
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
    ( SELECT COALESCE(sum(g.quota), (0)::numeric) FROM api_grant g WHERE g.project_id = o.project_id) AS api_quota,
    -- 中台现在登记的这把 key 的平台编号（删过的、还没建的为空；换过 key 的以这里为准）
    ( SELECT x.key_id FROM unit_key_ext x WHERE x.project_id = o.project_id) AS current_key_id,
    -- 额度按 key 所在接口资源的计价单位，和机器人设上限用的单位一致
    ( SELECT r.unit FROM resource r WHERE r.unit_key AND r.kind = 'api' AND r.active) AS api_unit,
    ( SELECT r.id FROM resource r WHERE r.unit_key AND r.kind = 'api' AND r.active) AS resource_id,
    ( SELECT r.name FROM resource r WHERE r.unit_key AND r.kind = 'api' AND r.active) AS resource_name
   FROM (unit_key_op o
     JOIN project p ON ((p.id = o.project_id)))
  WHERE has_perm('secret.manage'::text);
grant select on api.unit_key_op to app_api;

-- ---------- 三、平台余额回写 ----------
-- 接口资源带上「是不是研究单元 key 所在的那个平台账户」，机器人照这一项找要回写余额的资源
create or replace view api.resource as
 SELECT id,
    kind,
    name,
    ref,
    total,
    unit,
    note,
    active,
    COALESCE(( SELECT sum(a.quota) AS sum
           FROM resource_allocation a
          WHERE ((a.resource_id = r.id) AND (a.returned_on IS NULL) AND ((a.to_date IS NULL) OR (a.to_date >= app_today())))), (0)::numeric) AS allocated,
    (( SELECT count(*) AS count
           FROM resource_allocation a
          WHERE ((a.resource_id = r.id) AND (a.returned_on IS NULL) AND ((a.to_date IS NULL) OR (a.to_date >= app_today())))))::integer AS holders,
    provider,
    model,
    currency,
    balance,
    balance_on,
    category,
    spec,
    unit_price,
    bundle,
    location,
    COALESCE(( SELECT sum(a.used) AS sum
           FROM resource_allocation a
          WHERE (a.resource_id = r.id)), (0)::numeric) AS used,
    COALESCE(( SELECT sum(COALESCE(q.approved_amount, q.amount)) AS sum
           FROM resource_request q
          WHERE ((q.resource_id = r.id) AND (q.status = ANY (ARRAY['pending'::text, 'reviewed'::text, 'approved'::text])))), (0)::numeric) AS asked,
    (EXISTS ( SELECT 1
           FROM secret s
          WHERE ((s.owner_kind = 'resource'::text) AND (s.owner_id = r.id)))) AS has_secret,
    ( SELECT s.hint
           FROM secret s
          WHERE ((s.owner_kind = 'resource'::text) AND (s.owner_id = r.id))) AS secret_hint,
    fx_rate,
    fx_on,
    COALESCE(( SELECT sum(g.quota) AS sum
           FROM api_grant g
          WHERE (g.resource_id = r.id)), (0)::numeric) AS unit_granted,
    unit_key
   FROM resource r
  WHERE has_perm('read.resource'::text);
grant select on api.resource to app_api;

-- 对账机器人每天把平台上这个账户的余额写回来；取不到的那天不要报，页面显示的仍是上一次回写的数
create or replace function report_resource_balance(p_resource uuid, p_balance numeric, p_on date default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r resource; d date := coalesce(p_on, app_today()); old_bal numeric;
begin
  perform need_perm('secret.manage');
  select * into r from resource where id = p_resource for update;
  if not found then raise exception '资源不存在'; end if;
  if r.kind <> 'api' then raise exception '只有接口额度有平台账户余额，资产不记余额'; end if;
  if p_balance is null or p_balance < 0 then raise exception '余额不能为负；取不到的那一次不要报'; end if;
  if p_balance <> round(p_balance, 2) then raise exception '余额最多两位小数'; end if;
  if d > app_today() then raise exception '回写的日期不能在今天以后（按北京时间）'; end if;
  old_bal := r.balance;
  update resource set balance = p_balance, balance_on = d where id = p_resource;
  perform emit_event('resource', p_resource, 'balance_reported', old_bal::text, p_balance::text,
    jsonb_build_object('resource', r.name, 'unit', r.unit, 'balance', p_balance, 'on', d));
end $$;
select expose('report_resource_balance(uuid, numeric, date)');

-- ---------- 四、回写余额也算一次 apikey 心跳 ----------
create or replace function trg_api_call_beat() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not new.ok then return null; end if;
  if new.action in ('report_cluster_users', 'report_cluster_usage', 'report_cluster_nodes', 'ack_cluster_quota', 'finish_cluster_request',
                    'check_cluster_account', 'import_cluster_bindings', 'finish_cluster_close') then
    perform e_beat('cluster');
  elsif new.action in ('set_unit_key', 'finish_unit_key_op', 'report_resource_balance') then
    perform e_beat('apikey');
  end if;
  return null;
end $$;
