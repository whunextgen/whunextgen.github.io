-- 联动修补 p 线（第二轮）：代币规则 D2 / D3 / D4 / D6 与代币相关的通知、待办
--   D2 实际币可直接换 GPU 卡时和 API 额度，价格都读本季度公布的兑换数（coin_quarter），季中不能单独改卡时标价
--   D3 持有实际币的人离开：实际币冻结（不删、不转），回来时恢复；冻结的不能投、不能换
--   D4 论文撤回：已记的支持币保留，撤回后不再新记支持
--   D6 面试官交了面试评价：按任务规则表 interview 计名义币
--   其他：助理议题币读规则表并告知助理；名义币作废前后告知持有人；铸造率未定进中心负责人待办；
--         投入、铸币、成果核对告知相关人（事件规则）；公布兑换数告知研究单元负责人；直接加 API 额度与兑换同一上限，有 key 的自动登记调额度单

-- ============ D2：本季度一张价表 ============
-- 卡时标价：本季度公布了兑换数的，读公布的卡时标价；没公布的，读参数 price（公布时也写回参数，两者一致）
create or replace function coin_gpu_price() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select gpu_price from coin_quarter where q_start = center_quarter(app_today())),
                  nullif((select value #>> '{}' from token_param where key = 'price'), '')::numeric)
$$;

insert into path_param (key, value) values ('real_coin_compute', '"on"') on conflict (key) do update set value = excluded.value;

-- ============ D3：实际币冻结 ============
alter table coin_ledger add column if not exists frozen_at timestamptz;

create or replace function coin_balance(p_user uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(remain), 0) from coin_ledger where user_id = p_user and remain > 0 and frozen_at is null and (expires_on is null or expires_on >= app_today())
$$;

-- 人已离开时铸给他的实际币，入账即冻结
create or replace function trg_coin_ledger_frozen() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'mint' and coalesce(new.remain, 0) > 0 and new.frozen_at is null
     and exists (select 1 from person where user_id = new.user_id and status = 'left')
     and not exists (select 1 from person where user_id = new.user_id and status in ('active', 'offroll')) then
    new.frozen_at := now();
  end if;
  return new;
end $$;
drop trigger if exists coin_ledger_frozen on coin_ledger;
create trigger coin_ledger_frozen before insert on coin_ledger for each row execute function trg_coin_ledger_frozen();

create or replace function p_person_left_coins(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := coalesce((e.data ->> 'user_id')::uuid, (select user_id from person where id = e.obj_id)); amt numeric;
begin
  if uid is null then return; end if;
  update coin_ledger set frozen_at = now() where user_id = uid and kind = 'mint' and remain > 0 and frozen_at is null;
  select coalesce(sum(remain), 0) into amt from coin_ledger where user_id = uid and kind = 'mint' and remain > 0 and frozen_at is not null;
  if amt > 0 then
    perform emit_event('coin', uid, 'frozen', null, null, jsonb_build_object('user_id', uid, 'amount', amt));
  end if;
end $$;

create or replace function p_person_returned_coins(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := coalesce((e.data ->> 'user_id')::uuid, (select user_id from person where id = e.obj_id)); amt numeric;
begin
  if uid is null then return; end if;
  select coalesce(sum(remain), 0) into amt from coin_ledger where user_id = uid and kind = 'mint' and remain > 0 and frozen_at is not null;
  if amt <= 0 then return; end if;
  update coin_ledger set frozen_at = null where user_id = uid and kind = 'mint' and frozen_at is not null;
  perform emit_event('coin', uid, 'unfrozen', null, null, jsonb_build_object('user_id', uid, 'amount', amt));
  perform e_tell(uid, format('你重新在岗，离开时冻结的实际币 %s 已恢复，可以投给研究单元或换卡时、API 额度。', trim_scale(amt)), '#/token');
end $$;

-- 本人的余额：实际币只算没冻结的；末尾加冻结数；卡时标价读本季度价表
create or replace view api.coin_mine as
SELECT coin_balance(app_uid()) AS balance,
    COALESCE(( SELECT sum(coin_ledger.remain) AS sum
           FROM coin_ledger
          WHERE ((coin_ledger.user_id = app_uid()) AND (coin_ledger.remain > (0)::numeric) AND ((coin_ledger.expires_on >= app_today()) AND (coin_ledger.expires_on <= (app_today() + 60))))), (0)::numeric) AS expiring,
    ( SELECT min(coin_ledger.expires_on) AS min
           FROM coin_ledger
          WHERE ((coin_ledger.user_id = app_uid()) AND (coin_ledger.remain > (0)::numeric) AND (coin_ledger.expires_on >= app_today()))) AS next_expiry,
    coin_gpu_price() AS price,
    (NULLIF(( SELECT (token_param.value #>> '{}'::text[])
           FROM token_param
          WHERE (token_param.key = 'rate'::text)), ''::text))::numeric AS rate,
    (NULLIF(( SELECT (token_param.value ->> ( SELECT person.rank
                   FROM person
                  WHERE ((person.user_id = app_uid()) AND (person.status = ANY (ARRAY['active'::text, 'offroll'::text])))
                  ORDER BY person.updated_at DESC NULLS LAST
                 LIMIT 1))
           FROM token_param
          WHERE (token_param.key = 'salary'::text)), ''::text))::numeric AS salary,
    COALESCE(( SELECT sum(coin_ledger.remain) FROM coin_ledger
          WHERE coin_ledger.user_id = app_uid() AND coin_ledger.remain > 0 AND coin_ledger.kind <> 'mint' AND (coin_ledger.expires_on IS NULL OR coin_ledger.expires_on >= app_today())), (0)::numeric) AS nominal,
    COALESCE(( SELECT sum(coin_ledger.remain) FROM coin_ledger
          WHERE coin_ledger.user_id = app_uid() AND coin_ledger.remain > 0 AND coin_ledger.kind = 'mint' AND coin_ledger.frozen_at IS NULL), (0)::numeric) AS real,
    COALESCE(( SELECT sum(coin_ledger.remain) FROM coin_ledger
          WHERE coin_ledger.user_id = app_uid() AND coin_ledger.remain > 0 AND coin_ledger.kind = 'mint' AND coin_ledger.frozen_at IS NOT NULL), (0)::numeric) AS real_frozen
  WHERE (app_uid() IS NOT NULL);
grant select on api.coin_mine to app_api;

-- ============ 投入研究单元：冻结的实际币不能投；告知负责人改走事件规则 ============
create or replace function invest_coins(p_project uuid, p_amount numeric, p_note text DEFAULT NULL::text) returns void
language plpgsql security definer set search_path = public as $$
declare p project; left_n numeric; r record; take numeric; nt text := nullif(btrim(coalesce(p_note, '')), ''); inv numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '代币只能投给已成立的研究单元'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '投入的数目须大于 0'; end if;
  if nt is not null and length(nt) > 200 then raise exception '说明不得超过 200 个字'; end if;
  if coin_balance(app_uid()) < p_amount then raise exception '代币不足：余额 %', coin_balance(app_uid()); end if;
  if e_param('pool_cap_enforce', 'off') = 'on' and p.pool_cap is not null then
    select coalesce(sum(amount), 0) into inv from unit_coin where project_id = p_project and kind = 'invest';
    if inv + p_amount > p.pool_cap then
      raise exception '研究单元「%」的池子上限 %，已投入 %，最多还能投 %', p.name, p.pool_cap, inv, greatest(p.pool_cap - inv, 0);
    end if;
  end if;
  left_n := p_amount;
  for r in select id, remain, expires_on from coin_ledger where user_id = app_uid() and remain > 0 and frozen_at is null and (expires_on is null or expires_on >= app_today())
           order by expires_on nulls last, created_at for update loop
    take := least(r.remain, left_n);
    update coin_ledger set remain = remain - take where id = r.id;
    -- 投入研究单元的一律成为名义币：名义币沿用原到期日，实际币（不过期）投入时到当季最后一天作废
    insert into unit_coin (project_id, kind, amount, user_id, note, remain, expires_on) values (p_project, 'invest', take, app_uid(), nt, take, coalesce(r.expires_on, coin_quarter_end(app_today())));
    left_n := left_n - take;
    exit when left_n <= 0;
  end loop;
  insert into coin_ledger (user_id, kind, amount, project_id, note) values (app_uid(), 'invest', -p_amount, p_project, coalesce(nt, format('投给研究单元「%s」', p.name)));
  perform emit_event('unit_coin', p_project, 'invested', null, null, jsonb_build_object('user_id', app_uid(), 'amount', p_amount, 'note', nt));
end $$;

create or replace function p_unit_invested_tell(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare p project; who uuid := (e.data ->> 'user_id')::uuid; nt text := e.data ->> 'note';
begin
  select * into p from project where id = e.obj_id;
  if not found or p.owner_id is null or p.owner_id = who then return; end if;
  perform e_tell(p.owner_id, format('代币投入：%s 向研究单元「%s」投入 %s 币，记入池子份额%s', coalesce((select name from app_user where id = who), '—'), p.name,
    trim_scale((e.data ->> 'amount')::numeric), case when nt is null then '' else '。' || nt end), '#/unit/' || p.id);
end $$;

-- ============ 换卡时：名义币和实际币都按本季度价表 ============
create or replace function buy_compute(p_project uuid, p_hours numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare price numeric := coin_gpu_price(); p project; need numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时由研究单元换'; end if;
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

-- 扣本人没冻结的实际币，按入账先后
create or replace function coin_real_take(p_user uuid, p_need numeric) returns void
language plpgsql security definer set search_path = public as $$
declare have numeric; left_n numeric := p_need; r record; take numeric;
begin
  select coalesce(sum(remain), 0) into have from coin_ledger where user_id = p_user and kind = 'mint' and remain > 0 and frozen_at is null;
  if have < p_need then
    raise exception '%', format('实际币不足：需要 %s，账上可用 %s%s', trim_scale(p_need), trim_scale(have),
      case when exists (select 1 from coin_ledger where user_id = p_user and kind = 'mint' and remain > 0 and frozen_at is not null) then '（另有冻结的实际币，离开期间不能用）' else '' end);
  end if;
  for r in select id, remain from coin_ledger where user_id = p_user and kind = 'mint' and remain > 0 and frozen_at is null order by created_at for update loop
    take := least(r.remain, left_n);
    update coin_ledger set remain = remain - take where id = r.id;
    left_n := left_n - take;
    exit when left_n <= 0;
  end loop;
end $$;
revoke all on function coin_real_take(uuid, numeric) from public;

create or replace function buy_compute_real(p_project uuid, p_hours numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare price numeric := coin_gpu_price(); p project; need numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if e_param('real_coin_compute', 'on') <> 'on' then raise exception '实际币直接换卡时已暂停：请先投给研究单元，再由负责人换卡时'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时只能换给在用、已成立的研究单元'; end if;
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

-- 实际币直接换 API 额度：比例和全中心上限与名义币兑换同一张表
create or replace function buy_api_quota_real(p_project uuid, p_coins numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare q coin_quarter; p project; r resource; fx numeric; amt numeric; used_q numeric; cap numeric; room numeric; v_id uuid; v_op uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if e_param('real_coin_api', 'on') <> 'on' then raise exception '实际币直接换 API 额度已暂停：请先投给研究单元，再由负责人换'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，请等财务岗公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception 'API 额度只能换给在用、已成立的研究单元'; end if;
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
select expose('buy_api_quota_real(uuid, numeric)');

-- 直接加 API 额度：与兑换同一上限（不再另加库存）；研究单元已有 key 的，自动登记调额度单交对账机器人
create or replace function grant_api_quota(p_project uuid, p_amount numeric, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare q coin_quarter; p project; r resource; used_q numeric; cap numeric; n text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; v_op uuid;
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
  select coalesce(sum(quota), 0) into used_q from api_grant where q_start = q.q_start;
  cap := api_quarter_cap(q, false);
  if used_q + p_amount > cap then
    raise exception '本季度全中心可换 API 额度 % %（充值额折算，与名义币兑换同一上限），已换 %，剩余 %；直接加的额度也计入这个上限，这次要加 %',
      cap, r.unit, used_q, greatest(cap - used_q, 0), p_amount;
  end if;
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate, kind, note)
  values (p_project, p_amount, 0, q.api_rate, q.q_start, app_uid(), r.id,
    case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end, 'grant', n)
  returning id into v_id;
  perform emit_event('api_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'quota', p_amount, 'kind', 'grant'));
  if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then
    v_op := e_api_provision(p_project, format('直接加 %s %s（%s），自动交对账机器人', p_amount, r.unit, n));
  end if;
  perform notify_user(p.owner_id, format('研究单元「%s」直接加了 %s %s API 额度（%s）。%s', p.name, p_amount, r.unit, n,
    case when v_op is not null then '已自动登记「调额度上限」，对账机器人办结后回告。' else '对账机器人下一次对账时把研究单元 key 的上限调上去。' end));
  perform notify_role('finance', format('研究单元「%s」直接加了 %s %s API 额度（%s），未经名义币兑换，由 %s 办理。', p.name, p_amount, r.unit, n, coalesce((select name from app_user where id = app_uid()), '资源岗')));
  return v_id;
end $$;

-- 卡时标价随季度公布：本季度已公布兑换数的，不能在参数里单独改
create or replace function set_token_param(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v text;
  function_keys constant jsonb := '{"levels": ["r1", "t1", "l2", "l3", "l4"]}';
begin
  perform need_perm('budget.approve');
  if p_key = 'nominal' then
    if jsonb_typeof(p_value) <> 'object' then raise exception '各身份的名义币格式有误'; end if;
    for k, v in select * from jsonb_each_text(p_value) loop
      if k not in ('postdoc', 'phd', 'master', 'ra', 'ri', 'visitor') then raise exception '身份有误'; end if;
      if v !~ '^\d+(\.\d+)?$' or v::numeric > 1000 then raise exception '名义币须为 0 到 1000 之间的数'; end if;
    end loop;
  elsif p_key = 'levels' then
    if jsonb_typeof(p_value) <> 'object' then raise exception '参数格式有误'; end if;
    for k in select jsonb_array_elements_text(function_keys -> p_key) loop
      if not (p_value ? k) or jsonb_typeof(p_value -> k) <> 'number' then raise exception '参数不完整'; end if;
    end loop;
    if (select count(*) from jsonb_object_keys(p_value)) <> jsonb_array_length(function_keys -> p_key) then raise exception '参数有多余的项'; end if;
    if exists (select 1 from jsonb_each_text(p_value) e where e.value::numeric < 0 or e.value::numeric > 20) then raise exception '各级系数须在 0 到 20 之间'; end if;
  elsif p_key = 'valid' then
    if jsonb_typeof(p_value) <> 'number' or p_value::text::numeric not between 1 and 36 then raise exception '有效期须在 1 到 36 个月之间'; end if;
  elsif p_key = 'rate' then
    if jsonb_typeof(p_value) not in ('null', 'number') or (jsonb_typeof(p_value) = 'number' and p_value::text::numeric <= 0) then raise exception '挂牌铸造率须大于 0'; end if;
  elsif p_key = 'salary' then
    if jsonb_typeof(p_value) <> 'object' then raise exception '各身份的发放额度格式有误'; end if;
    for k, v in select * from jsonb_each_text(p_value) loop
      if rank_label(k) is null then raise exception '身份不在六种之内'; end if;
      if v is not null and (v !~ '^\d+(\.\d+)?$' or v::numeric > 100000) then raise exception '每期发放须为 0 到 100000 之间的数，未定的留空'; end if;
    end loop;
  elsif p_key = 'salary_periods' then
    if jsonb_typeof(p_value) <> 'number' or p_value::text::numeric not between 1 and 6 or p_value::text::numeric <> trunc(p_value::text::numeric) then raise exception '按期发放的有效期须为 1 到 6 期'; end if;
  elsif p_key = 'gpu_cap' then
    if jsonb_typeof(p_value) <> 'number' or p_value::text::numeric not between 1 and 240 or p_value::text::numeric <> trunc(p_value::text::numeric) then raise exception '并发上限须为 1 到 240 之间的整数'; end if;
  elsif p_key = 'hours_days' then
    if jsonb_typeof(p_value) <> 'number' or p_value::text::numeric not between 7 and 365 or p_value::text::numeric <> trunc(p_value::text::numeric) then raise exception '卡时的有效期须为 7 到 365 天'; end if;
  elsif p_key = 'price' then
    if jsonb_typeof(p_value) not in ('null', 'number') or (jsonb_typeof(p_value) = 'number' and p_value::text::numeric <= 0) then raise exception '卡时标价须大于 0，未定的留空'; end if;
    if exists (select 1 from coin_quarter where q_start = center_quarter(app_today())) then
      raise exception '本季度的兑换数已公布，卡时标价随季度公布：请在「预算兑换名义币」里修改本季度（已有兑换的，下季度重新公布）';
    end if;
  else
    raise exception '该参数不可在此修改';
  end if;
  update token_param set value = p_value, updated_by = app_uid(), updated_at = now() where key = p_key;
end $$;

-- ============ D4：论文撤回后不再新记支持（已记的币保留，不收回） ============
create or replace function trg_paper_support_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from paper_post where id = new.paper_post_id and status = 'withdrawn') then
    raise exception '这篇论文已撤回，不再记支持；撤回前已记的支持币保留';
  end if;
  return new;
end $$;
drop trigger if exists paper_support_guard on paper_support;
create trigger paper_support_guard before insert on paper_support for each row execute function trg_paper_support_guard();

-- ============ D6：面试官交面试评价计名义币 ============
insert into coin_task_rule (code, label, amount, quarter_cap, sort)
values ('interview', '担任面试官（交了面试评价，每场一次）', 20, null, 74) on conflict (code) do nothing;

create or replace function trg_hr_score_interview_coin() returns trigger
language plpgsql security definer set search_path = public as $$
declare a hr_application; amt numeric;
begin
  select * into a from hr_application where id = new.application_id;
  if not found or new.judge_id is null or new.judge_id not in (coalesce(a.judge1_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(a.judge2_id, '00000000-0000-0000-0000-000000000000'::uuid)) then
    return null;
  end if;
  amt := coin_task_give(new.judge_id, 'interview', 'interview:' || new.application_id, coin_rule_amt('interview', 20), '担任面试官，交了面试评价');
  perform emit_event('hr_application', new.application_id, 'interviewer_credited', null, null,
    jsonb_build_object('user_id', new.judge_id, 'amount', amt, 'code', 'interview'));
  return null;
end $$;
drop trigger if exists hr_score_interview_coin on hr_score;
create trigger hr_score_interview_coin after insert on hr_score for each row execute function trg_hr_score_interview_coin();

-- ============ 助理议题币：数额读规则表，发出后告知助理 ============
create or replace function assist_award_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; k int := 0; c text; amt numeric; aid uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select x.* from assist_rows() x where x.finished_at is not null and x.finished_at <= app_now() - interval '7 days'
             and not exists (select 1 from coin_task_award w where w.user_id = x.user_id and w.code in ('issue_ontime','issue_late') and w.source_key = 'issue:' || x.issue) loop
    c := case when r.on_time then 'issue_ontime' else 'issue_late' end;
    amt := coin_task_give(r.user_id, c, 'issue:' || r.issue, coin_rule_amt(c, case when r.on_time then 20 else 10 end),
      format('议题 #%s %s', r.issue, case when r.on_time then '按期完成' else '逾期完成' end));
    select id into aid from coin_task_award where user_id = r.user_id and code = c and source_key = 'issue:' || r.issue;
    if aid is not null then
      perform emit_event('coin_task_award', aid, 'awarded', null, null, jsonb_build_object('user_id', r.user_id, 'code', c, 'amount', amt, 'issue', r.issue));
    end if;
    k := k + 1;
  end loop;
  return k;
end $$;

create or replace function p_coin_award_tell(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare w coin_task_award;
begin
  select * into w from coin_task_award where id = e.obj_id;
  if not found then return; end if;
  perform e_tell(w.user_id, case when w.amount > 0 then format('记名义币 %s：%s。', trim_scale(w.amount), w.note) || coalesce(w.capped, '')
                                 else format('%s：%s', w.note, coalesce(w.capped, '这一次不计币')) end, '#/token');
end $$;

-- ============ 名义币作废：作废前提醒（个人和研究单元），作废后告知 ============
create or replace function e_coin_warn_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare x record; n int := 0; d int := e_param('coin_expiry_warn_days', '7')::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for x in select c.project_id, c.expires_on, sum(c.remain) as amt, p.name, p.owner_id
           from unit_coin c join project p on p.id = c.project_id
           where c.remain > 0 and c.expires_on >= app_today() and c.expires_on <= app_today() + d and p.active
           group by c.project_id, c.expires_on, p.name, p.owner_id loop
    if e_once('unit_coin_expiry:' || x.project_id || ':' || x.expires_on) then
      perform e_tell(x.owner_id, format('研究单元「%s」账上有 %s 名义币将于 %s 作废（季末清零）。可在作废前换成 GPU 卡时或 API 额度。',
        x.name, trim_scale(x.amt), to_char(x.expires_on, 'YYYY-MM-DD')), '#/unit/' || x.project_id);
      n := n + 1;
    end if;
  end loop;
  -- 个人账上的名义币
  for x in select l.user_id, l.expires_on, sum(l.remain) as amt
           from coin_ledger l join app_user u on u.id = l.user_id and u.active
           where l.remain > 0 and l.frozen_at is null and l.expires_on >= app_today() and l.expires_on <= app_today() + d
           group by l.user_id, l.expires_on loop
    if e_once('coin_expiry:' || x.user_id || ':' || x.expires_on) then
      perform e_tell(x.user_id, format('你账上有 %s 名义币将于 %s 作废。可在作废前投给研究单元（记入池子份额）。',
        trim_scale(x.amt), to_char(x.expires_on, 'YYYY-MM-DD')), '#/token');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function coin_expire_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; got jsonb := '{}'::jsonb; k text; v text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select * from coin_ledger where remain > 0 and expires_on < app_today() for update loop
    insert into coin_ledger (user_id, kind, amount, note) values (r.user_id, 'expire', -r.remain, format('%s 到期作废', to_char(r.expires_on, 'YYYY-MM-DD')));
    update coin_ledger set remain = 0 where id = r.id;
    got := jsonb_set(got, array[r.user_id::text], to_jsonb(coalesce((got ->> r.user_id::text)::numeric, 0) + r.remain));
    n := n + 1;
  end loop;
  -- 本次作废的，按人告知一次
  for k, v in select * from jsonb_each_text(got) loop
    perform emit_event('coin', k::uuid, 'expired', null, null, jsonb_build_object('user_id', k, 'amount', v::numeric));
  end loop;
  return n;
end $$;

create or replace function p_coin_expired_tell(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_user where id = (e.data ->> 'user_id')::uuid and active) then return; end if;
  perform e_tell((e.data ->> 'user_id')::uuid, format('你账上 %s 名义币已到期作废（名义币当季有效）。', trim_scale((e.data ->> 'amount')::numeric)), '#/token');
end $$;

-- ============ 铸币、成果核对：告知研究单元负责人和投入人 ============
create or replace function p_outcome_minted_owner(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare o outcome; p project;
begin
  select * into o from outcome where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = o.project_id;
  if p.owner_id is null or not e_once('outcome_minted_owner:' || o.id) then return; end if;
  perform e_tell(p.owner_id, format('研究单元「%s」的%s成果核对通过，已按池子份额给投入的人铸造实际币。', p.name, (array['一级', '二级', '三级', '四级'])[o.level]), '#/unit/' || p.id);
end $$;

create or replace function p_outcome_checked_investors(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare o outcome; p project; u uuid; ok boolean := e.event = 'checked'; rate numeric := nullif((select value #>> '{}' from token_param where key = 'rate'), '')::numeric;
begin
  select * into o from outcome where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = o.project_id;
  for u in select distinct c.user_id from unit_coin c where c.project_id = o.project_id and c.kind = 'invest' and c.user_id is not null
             and c.user_id is distinct from o.submitted_by and c.user_id is distinct from p.owner_id loop
    perform e_tell(u, case when ok then format('你投入过的研究单元「%s」的%s成果核对通过，%s', p.name, (array['一级', '二级', '三级', '四级'])[o.level],
                                         case when coalesce(rate, 0) > 0 then '将按你的份额铸造实际币。' else '铸造率尚未挂牌，挂牌后按你的份额铸造实际币。' end)
                           else format('你投入过的研究单元「%s」提交的%s成果被退回：%s', p.name, (array['一级', '二级', '三级', '四级'])[o.level], coalesce(o.check_note, '—')) end,
      '#/unit/' || p.id);
  end loop;
end $$;

-- ============ 公布兑换数：告知研究单元负责人（课题负责人在公布函数里已告知） ============
create or replace function p_coin_quarter_units(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid; q date := (e.data ->> 'q_start')::date;
begin
  for u in select distinct p.owner_id from project p
           where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null
             and not exists (select 1 from project_budget_line l join project_budget b on b.id = l.budget_id join project t on t.id = b.project_id
                             join budget_category c on c.id = l.category_id
                             where c.coin and b.year = extract(year from app_today())::int and l.rejected_at is null and t.active and t.owner_id = p.owner_id) loop
    perform e_tell(u, format('%s 本季度兑换数已%s：名义币兑 API 1 币 = %s 元，卡时标价 %s 币/小时%s。研究单元账上的名义币、本人的实际币都按这个价换卡时和 API 额度。',
      to_char(q, 'YYYY-MM'), case when e.event = 'published' then '公布' else '更新' end, e.data ->> 'api_rate', e.data ->> 'gpu_price',
      case when e.data ->> 'gpu_hours' is not null then format('，本季度可供卡时 %s 小时', e.data ->> 'gpu_hours') else '' end), '#/token');
  end loop;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'p_person_left_coins', 'p 线：离开时冻结实际币（D3）'),
  ('person', 'returned', 'p_person_returned_coins', 'p 线：重新在岗时恢复冻结的实际币（D3）'),
  ('unit_coin', 'invested', 'p_unit_invested_tell', 'p 线：投入研究单元告知负责人'),
  ('coin_task_award', 'awarded', 'p_coin_award_tell', 'p 线：议题币发出后告知助理'),
  ('coin', 'expired', 'p_coin_expired_tell', 'p 线：名义币作废后告知持有人'),
  ('outcome', 'minted', 'p_outcome_minted_owner', 'p 线：铸币后告知研究单元负责人（每项成果一次）'),
  ('outcome', 'checked', 'p_outcome_checked_investors', 'p 线：成果核对通过告知投入人'),
  ('outcome', 'rejected', 'p_outcome_checked_investors', 'p 线：成果退回告知投入人'),
  ('coin_quarter', 'published', 'p_coin_quarter_units', 'p 线：公布兑换数告知研究单元负责人'),
  ('coin_quarter', 'revised', 'p_coin_quarter_units', 'p 线：更新兑换数告知研究单元负责人')
on conflict do nothing;

-- ============ 待办 ============
-- 中心负责人：已有核对通过的成果待铸币，但铸造率未定，铸币暂停
create or replace view todo_src_p_mint_rate as
  select u.id as user_id, 'coin_mint_rate'::text as kind, 'token_param'::text as obj_kind, null::uuid as obj_id,
         format('铸造率未定，铸币暂停：已有 %s 项核对通过的成果等着按份额铸造实际币，请在代币参数里挂牌铸造率', x.n) as title,
         '#/token'::text as link, x.since, null::date as due
  from app_user u
  cross join lateral (select count(*)::int as n, min(o.checked_at) as since from outcome o
                      where o.checked_at is not null and not o.rejected and o.withdrawn_at is null
                        and exists (select 1 from unit_coin c where c.project_id = o.project_id and c.kind = 'invest')
                        and not exists (select 1 from coin_ledger l where l.kind = 'mint' and l.outcome_id = o.id)) x
  where u.active and u.role = 'director' and x.n > 0
    and coalesce(nullif((select value #>> '{}' from token_param where key = 'rate'), '')::numeric, 0) <= 0;

-- 持币人：名义币作废前（研究单元负责人看单元账，个人看本人账）
create or replace view todo_src_p_coin_expiry as
  select p.owner_id as user_id, 'unit_coin_expiry'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('研究单元「%s」账上 %s 名义币将于 %s 作废：作废前可换 GPU 卡时或 API 额度', p.name, trim_scale(sum(c.remain)), to_char(min(c.expires_on), 'YYYY-MM-DD')) as title,
         '#/unit/' || p.id as link, (min(c.expires_on) - e_param('coin_expiry_warn_days', '7')::int)::timestamp at time zone 'Asia/Shanghai' as since, min(c.expires_on) as due
  from unit_coin c join project p on p.id = c.project_id
  where c.remain > 0 and c.expires_on >= app_today() and c.expires_on <= app_today() + e_param('coin_expiry_warn_days', '7')::int and p.active and p.owner_id is not null
  group by p.id, p.name, p.owner_id
  union all
  select l.user_id, 'coin_expiry'::text, 'coin'::text, l.user_id,
         format('本人账上 %s 名义币将于 %s 作废：作废前可投给研究单元', trim_scale(sum(l.remain)), to_char(min(l.expires_on), 'YYYY-MM-DD')),
         '#/token', (min(l.expires_on) - e_param('coin_expiry_warn_days', '7')::int)::timestamp at time zone 'Asia/Shanghai', min(l.expires_on)
  from coin_ledger l join app_user u on u.id = l.user_id and u.active
  where l.remain > 0 and l.frozen_at is null and l.expires_on >= app_today() and l.expires_on <= app_today() + e_param('coin_expiry_warn_days', '7')::int
  group by l.user_id;

select rebuild_my_todo();
