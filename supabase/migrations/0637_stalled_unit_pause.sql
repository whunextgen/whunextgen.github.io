-- 0637 停滞的研究单元暂停兑换、GPU 和 API（中心负责人 2026-12-16 定）
--   凡是停滞的研究单元（unit_stall 为 'stalled' 或 'terminate'）：
--     一、不能兑换 GPU 卡时和 API 额度：buy_compute、buy_compute_real、buy_api_quota、buy_api_quota_real 开头即拦；
--         资源岗、财务岗直接加的（grant_compute_hours、grant_api_quota）不拦。
--     二、集群 QOS 暂停：api.cluster_quota 的 cluster_users 返回空数组，同步程序下一轮（一分钟内）把名单内账号的这个 QOS 撤下（QOS-=），
--         没有别的可用研究单元 QOS 的账号落到 no_gpu，交不了作业。末尾加列 paused。已换得的卡时不扣，granted_hours 等其余列不变。
--     三、API 访问暂停：api.unit_key_op 的 api_quota 返回 0.01，并登记一张「调 key 的额度上限」，对账机器人把 key 上限压到已用之下，
--         key 就用不了。末尾加列 paused_stalled、quota_total（真实累计额度）。api.unit_api_key 也加这两列，页面照此显示。
--         不借用 unit_key_off（那是资源岗的「暂停对账」，key 删除、恢复都走人工）。
--   恢复：本期三项推进（双周表、Aldine 提交、专题会讨论）做齐，unit_stall 回到 'active'，即自动恢复：名单重新挂上 QOS，
--         再登记一张调额度单把 key 上限改回真实累计额度；兑换随判定即时恢复。
--   判定：新表 unit_pause 记当前暂停的研究单元；unit_pause_sync() 每小时随定时任务跑一次（cron_hourly_sql，耗时长，与 unit_stall_tick
--         一样交给 worker 分开调），状态有变化时登记调额度单、私信负责人（暂停、恢复各一次）。本迁移末尾先跑一次。
--   集群同步程序和对账机器人两侧的程序都不用改：都只读原有的列。
--   unit_key_op.created_by 放开非空：定时任务登记的调额度单没有发起人（正则自己登记）。
-- 指南：已同步（web/src/guide.tsx「研究单元」双周表与停滞、docs/manual/unit-owner.md 停滞一节、docs/cluster-sync.md、docs/api-key-sync.md）

-- ---------- 表 ----------
create table if not exists unit_pause (
  project_id uuid primary key references project(id) on delete cascade,
  since      timestamptz not null default now(),
  reason     text not null check (reason in ('stalled', 'terminate'))   -- 暂停时的 unit_stall 判定
);
select seal('unit_pause');
drop trigger if exists audit on unit_pause;
create trigger audit after insert or update or delete on unit_pause for each row execute function trg_audit();

alter table unit_key_op alter column created_by drop not null;

create or replace function unit_paused(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from unit_pause where project_id = p_project)
$$;

-- ---------- 同步：停滞的暂停，恢复的解除 ----------
create or replace function unit_pause_sync() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r record; st text; was text; n int := 0; paused boolean;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 已结束、撤销的研究单元：key 和卡时由单元结束的流程收回，这里只清掉记录，不发消息
  delete from unit_pause u where not exists (select 1 from project p where p.id = u.project_id and p.layer = 'paper' and p.active and not p.proposed);
  for r in select id, name, owner_id from project where layer = 'paper' and active and not proposed loop
    st := unit_stall(r.id);
    select reason into was from unit_pause where project_id = r.id;
    if st <> 'active' then
      if was is not null then
        if was <> st then update unit_pause set reason = st where project_id = r.id; end if;
        continue;
      end if;
      insert into unit_pause (project_id, reason) values (r.id, st);
      paused := true;
    else
      if was is null then continue; end if;
      delete from unit_pause where project_id = r.id;
      paused := false;
    end if;
    -- API：有 key 的登记一张调额度单（已有未办的不重复登记，机器人读到的 api_quota 是实时值）；暂停对账的由 e_api_provision 跳过
    if exists (select 1 from secret where owner_kind = 'unit' and owner_id = r.id) then
      perform e_api_provision(r.id, case when paused then '研究单元停滞，暂停 API：key 上限压到 0.01' else '研究单元恢复有推进，key 上限改回累计额度' end);
    end if;
    perform e_tell(r.owner_id, case when paused
      then format('研究单元「%s」已停滞：GPU 卡时和 API 额度暂停使用（集群作业交不了，key 用不了），也不能再兑换；已换得的卡时和额度不扣。本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即自动恢复。', r.name)
      else format('研究单元「%s」已恢复有推进：GPU 卡时和 API 额度恢复使用（集群一分钟内重新挂上 QOS，key 的上限由对账机器人改回），兑换也已恢复。', r.name) end,
      '#/unit/' || r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- 每小时一次；判定要逐个算 unit_stall，与 unit_stall_tick 一样交给 worker 分开调
create or replace function cron_hourly_sql() returns text[] language sql immutable as $$
  select array['event_queue_tick', 'hr_process_due', 'council_tick', 'h_tick', 'i_tick', 'f_tick', 'meeting_schedule_tick', 'meeting_live_tick', 'site_live_tick',
               'coin_tick', 'path_latch_tick', 'resource_tick', 'snapshot_pdf_remind_tick', 'outbox_card_done_tick', 'outbox_alert_tick', 'unit_pause_sync']
$$;
create or replace function cron_solo() returns text[] language sql immutable as $$
  select array['coin_tick', 'path_latch_tick', 'outbox_card_done_tick', 'daily_card_tick', 'unit_stall_tick', 'group_digest_tick', 'unit_pause_sync']
$$;

-- ---------- 视图：集群 ----------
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
    -- 停滞暂停的研究单元：名单为空，同步程序把 QOS 从各账号撤下
    CASE WHEN (EXISTS ( SELECT 1 FROM unit_pause z WHERE (z.project_id = p.id))) THEN '{}'::text[]
    ELSE ( SELECT COALESCE(array_agg(a.username ORDER BY a.username), '{}'::text[]) AS "coalesce"
           FROM (cluster_account a
             JOIN app_user u ON ((u.id = a.user_id)))
          WHERE ((a.status = 'ok'::text) AND u.active AND ((u.id = p.owner_id) OR (EXISTS ( SELECT 1
                   FROM project_member m
                  WHERE ((m.project_id = p.id) AND (m.user_id = u.id) AND (m.left_on IS NULL))))))) END AS cluster_users,
    parent_id AS topic_id,
    (EXISTS ( SELECT 1 FROM unit_pause z WHERE (z.project_id = p.id))) AS paused
   FROM project p
  WHERE ((layer = 'paper'::text) AND active AND (NOT proposed) AND (app_role() IS NOT NULL));
grant select on api.cluster_quota to app_api;

-- ---------- 视图：API key ----------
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
    -- 停滞暂停的研究单元：上限压到 0.01，低于已用，key 就用不了；恢复后回到真实累计额度
    CASE WHEN (EXISTS ( SELECT 1 FROM unit_pause z WHERE (z.project_id = o.project_id))) THEN 0.01
    ELSE ( SELECT COALESCE(sum(g.quota), (0)::numeric) AS "coalesce"
           FROM api_grant g
          WHERE (g.project_id = o.project_id)) END AS api_quota,
    ( SELECT x.key_id
           FROM unit_key_ext x
          WHERE (x.project_id = o.project_id)) AS current_key_id,
    ( SELECT r.unit
           FROM resource r
          WHERE (r.unit_key AND (r.kind = 'api'::text) AND r.active)) AS api_unit,
    ( SELECT r.id
           FROM resource r
          WHERE (r.unit_key AND (r.kind = 'api'::text) AND r.active)) AS resource_id,
    ( SELECT r.name
           FROM resource r
          WHERE (r.unit_key AND (r.kind = 'api'::text) AND r.active)) AS resource_name,
    (EXISTS ( SELECT 1 FROM unit_pause z WHERE (z.project_id = o.project_id))) AS paused_stalled,
    ( SELECT COALESCE(sum(g.quota), (0)::numeric) FROM api_grant g WHERE (g.project_id = o.project_id)) AS quota_total
   FROM (unit_key_op o
     JOIN project p ON ((p.id = o.project_id)))
  WHERE has_perm('secret.manage'::text);
grant select on api.unit_key_op to app_api;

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
    ( SELECT x.key_id
           FROM unit_key_ext x
          WHERE ((x.project_id = p.id) AND has_perm('secret.manage'::text))) AS key_id,
    (EXISTS ( SELECT 1 FROM unit_pause z WHERE (z.project_id = p.id))) AS paused_stalled,
    COALESCE(( SELECT sum(g.quota) AS sum FROM api_grant g WHERE (g.project_id = p.id)), (0)::numeric) AS quota_total
   FROM ((project p
     LEFT JOIN secret s ON (((s.owner_kind = 'unit'::text) AND (s.owner_id = p.id))))
     LEFT JOIN unit_key_due d ON ((d.project_id = p.id)))
  WHERE ((p.layer = 'paper'::text) AND p.active AND (NOT p.proposed) AND (app_role() IS NOT NULL) AND ((s.owner_id IS NOT NULL) OR (EXISTS ( SELECT 1
           FROM api_grant g
          WHERE (g.project_id = p.id)))) AND (has_perm('read.resource'::text) OR on_unit_roster(p.id, app_uid())));
grant select on api.unit_api_key to app_api;

-- ---------- 兑换：停滞的研究单元不能换（整个函数体照最新版本，只加停滞一处） ----------
CREATE OR REPLACE FUNCTION public.buy_compute(p_project uuid, p_hours numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare price numeric := coin_gpu_price(); p project; need numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时由研究单元换'; end if;
  if unit_stall(p_project) <> 'active' then raise exception '研究单元「%」已停滞，暂停兑换 GPU 卡时和 API 额度；本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复', p.name; end if;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '由研究单元的负责人办理' using errcode = '42501'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours) then raise exception '卡时须为正整数'; end if;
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

CREATE OR REPLACE FUNCTION public.buy_compute_real(p_project uuid, p_hours numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare price numeric := coin_gpu_price(); p project; need numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if e_param('real_coin_compute', 'on') <> 'on' then raise exception '实际币直接换卡时已暂停：请先投给研究单元，再由负责人换卡时'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时只能换给在用、已成立的研究单元'; end if;
  if unit_stall(p_project) <> 'active' then raise exception '研究单元「%」已停滞，暂停兑换 GPU 卡时和 API 额度；本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复', p.name; end if;
  if not on_unit_roster(p_project, app_uid()) then raise exception '只能给本人所在的研究单元换卡时' using errcode = '42501'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours) then raise exception '卡时须为正整数'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if found and q.gpu_hours is not null then
    used := gpu_quarter_used(q.q_start);
    if used + p_hours > q.gpu_hours then raise exception '本季度全中心可供卡时 % 小时，已换出 %，剩余 %', q.gpu_hours, used, greatest(q.gpu_hours - used, 0); end if;
  end if;
  need := p_hours * price;
  perform coin_real_take(app_uid(), need);
  insert into coin_ledger (user_id, kind, amount, project_id, note) values (app_uid(), 'adjust', -need, p_project, format('实际币换研究单元「%s」%s 小时卡时', p.name, p_hours));
  insert into compute_grant (project_id, hours, coins, bought_by, note) values (p_project, p_hours, need, app_uid(), '实际币直接换') returning id into v_id;
  perform emit_event('compute_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'hours', p_hours, 'kind', 'buy', 'real', true));
  if p.owner_id is distinct from app_uid() then
    perform notify_user(p.owner_id, format('%s 用实际币给研究单元「%s」换了 %s 小时 GPU 卡时', (select name from app_user where id = app_uid()), p.name, p_hours));
  end if;
  perform e_tell_perm('resource.grant', format('研究单元「%s」用实际币换了 %s 小时 GPU 卡时，集群同步程序下一轮按新额度设 QOS', p.name, p_hours), '#/resource/cluster');
  return v_id;
end $$;

CREATE OR REPLACE FUNCTION public.buy_api_quota_real(p_project uuid, p_coins numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare q coin_quarter; p project; r resource; fx numeric; amt numeric; used_q numeric; cap numeric; room numeric; v_id uuid; v_op uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if e_param('real_coin_api', 'on') <> 'on' then raise exception '实际币直接换 API 额度已暂停：请先投给研究单元，再由负责人换'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，请等财务岗公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception 'API 额度只能换给在用、已成立的研究单元'; end if;
  if unit_stall(p_project) <> 'active' then raise exception '研究单元「%」已停滞，暂停兑换 GPU 卡时和 API 额度；本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复', p.name; end if;
  if not on_unit_roster(p_project, app_uid()) then raise exception '只能给本人所在的研究单元换 API 额度' using errcode = '42501'; end if;
  select * into r from resource where unit_key and kind = 'api' and active;
  if not found then raise exception '财务岗尚未指定研究单元的 key 开在哪个接口资源上，请等财务岗在「资产盘点 › 研究单元 API key」登记'; end if;
  if p_coins is null or p_coins <= 0 or p_coins <> round(p_coins, 2) then raise exception '换出的实际币须大于 0，最多两位小数'; end if;
  fx := unit_key_fx(r);
  amt := round(p_coins * q.api_rate / fx, 2);
  if amt <= 0 then raise exception '换得的额度不足 0.01 %', r.unit; end if;
  select coalesce(sum(quota), 0) into used_q from api_grant where q_start = q.q_start;
  cap := api_quarter_cap(q, false);
  room := cap - used_q;
  if amt > room then
    raise exception '本季度全中心可换 API 额度 % %（总额 % 元折算），已换 %，剩余 %，最多还能用 % 实际币换；这次要换 %（换满即止）',
      trim_scale(cap), r.unit, trim_scale(q.total), trim_scale(used_q), trim_scale(greatest(room, 0)), trim_scale(greatest(floor(room * fx / q.api_rate * 100) / 100, 0)), trim_scale(amt);
  end if;
  perform coin_real_take(app_uid(), p_coins);
  insert into coin_ledger (user_id, kind, amount, project_id, note) values (app_uid(), 'adjust', -p_coins, p_project, format('实际币换研究单元「%s」%s %s API 额度', p.name, amt, r.unit));
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate, note)
  values (p_project, amt, p_coins, q.api_rate, q.q_start, app_uid(), r.id, case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end, '实际币直接换') returning api_grant.id into v_id;
  perform emit_event('api_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'quota', amt, 'kind', 'buy', 'real', true));
  v_op := e_api_provision(p_project, format('实际币换得 %s %s，自动交对账机器人', amt, r.unit));
  if p.owner_id is distinct from app_uid() then
    perform notify_user(p.owner_id, format('%s 用实际币给研究单元「%s」换了 %s %s API 额度', (select name from app_user where id = app_uid()), p.name, trim_scale(amt), r.unit));
  end if;
  perform e_tell_perm('secret.manage', format('研究单元「%s」用实际币换了 %s %s API 额度（%s）。%s', p.name, trim_scale(amt), r.unit, r.name,
    case when exists (select 1 from unit_key_off where project_id = p_project) then '这个研究单元的对账已暂停，恢复对账后才会开通。'
         when v_op is not null and exists (select 1 from unit_key_op k where k.id = v_op and k.op = 'create') then '这个研究单元还没有 key，已自动登记「新建 key」，对账机器人建好后通知负责人。'
         else '已自动登记「调额度上限」，对账机器人办结后回告；失败会再提醒。' end), '#/resource/api');
  return v_id;
end $$;

CREATE OR REPLACE FUNCTION public.buy_api_quota(p_project uuid, p_coins numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare q coin_quarter; p project; r resource; fx numeric; amt numeric; used_q numeric; cap numeric; room numeric; v_id uuid; v_op uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，请等财务岗公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception 'API 额度由研究单元换'; end if;
  if unit_stall(p_project) <> 'active' then raise exception '研究单元「%」已停滞，暂停兑换 GPU 卡时和 API 额度；本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复', p.name; end if;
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

-- ---------- 上线即按当前判定暂停一次 ----------
-- 以登录身份跑迁移的（如测试里按人回放）跳过，由每小时的定时任务补上
do $$ begin if app_uid() is null then perform unit_pause_sync(); end if; end $$;
