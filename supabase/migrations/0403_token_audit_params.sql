-- f 线四：令牌与审计、规则参数。
-- 1. 访问令牌：被别人停用、快到期、已到期都告诉本人；新建、停用、到期写 object_event（obj_kind = api_token）
-- 2. 审计：api_token（不记哈希）、rbac_grant、rbac_role、rbac_role_perm、path_param 挂 audit
-- 3. 改角色的权限点：告诉持有这个角色的人，写事件（obj_kind = rbac_role）
-- 4. talent_ingest 令牌：入口早已拒绝，建令牌的函数删掉
-- 5. 代币参数里没人读的四项（phase、split、reserve、resubmit）删掉；助理轮转、财务人事会议、任务的参数在「设置 › 规则参数」可改

-- ---------- 一、审计 ----------
create or replace function trg_audit_token() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old) - 'hash'; n jsonb := to_jsonb(new) - 'hash';
begin
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), tg_op, tg_table_name, coalesce(new.id, old.id),
          case tg_op when 'UPDATE' then jsonb_build_object('old', o, 'new', n) when 'DELETE' then o else n end);
  return coalesce(new, old);
end $$;
drop trigger if exists audit on api_token;
create trigger audit after insert or update or delete on api_token for each row execute function trg_audit_token();
do $$ declare t text; begin
  foreach t in array array['rbac_grant', 'rbac_role', 'rbac_role_perm', 'path_param'] loop
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after insert or update or delete on %I for each row execute function trg_audit()', t);
  end loop;
end $$;

-- ---------- 二、令牌：事件与通知 ----------
alter table api_token add column if not exists expiry_warned_at timestamptz;
alter table api_token add column if not exists expired_noted_at timestamptz;
-- 已过期的不补发
update api_token set expired_noted_at = now(), expiry_warned_at = coalesce(expiry_warned_at, now()) where expires_at <= now() and expired_noted_at is null;

create or replace function trg_api_token_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform emit_event('api_token', new.id, 'created', null, 'active', jsonb_build_object('user_id', new.user_id, 'scope', new.scope, 'can_write', new.can_write, 'expires_at', new.expires_at));
  elsif old.revoked_at is null and new.revoked_at is not null then
    perform emit_event('api_token', new.id, 'revoked', 'active', 'revoked', jsonb_build_object('user_id', new.user_id, 'by', new.revoked_by));
    if new.revoked_by is distinct from new.user_id then
      perform f_tell(new.user_id, format('访问令牌已停用：「%s」（末四位 %s）%s停用，用它的智能体不能再调用正则', new.name, new.tail,
        case when new.revoked_by is null then '由正则' else '由 ' || coalesce((select name from app_user where id = new.revoked_by), '—') || ' ' end), '#/agent', '查看令牌');
    end if;
  end if;
  return null;
end $$;
drop trigger if exists api_token_event on api_token;
create trigger api_token_event after insert or update of revoked_at on api_token for each row execute function trg_api_token_event();

-- 定时：到期前 3 天提醒一次，到期时再告诉一次（本人在用、令牌没停用的）
create or replace function api_token_expiry_tick() returns int
language plpgsql security definer set search_path = public as $$
declare t api_token; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for t in select * from api_token x where x.revoked_at is null and x.expiry_warned_at is null and x.expires_at > now() and x.expires_at <= now() + interval '3 days'
             and exists (select 1 from app_user u where u.id = x.user_id and u.active) for update loop
    update api_token set expiry_warned_at = now() where id = t.id;
    perform notify_sys_link(t.user_id, format('访问令牌快到期：「%s」（末四位 %s）%s 到期，到期后用它的智能体不能再调用正则。需要的话在「智能体接入」新建一个', t.name, t.tail,
      to_char(t.expires_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/agent', '查看令牌');
    k := k + 1;
  end loop;
  for t in select * from api_token x where x.revoked_at is null and x.expired_noted_at is null and x.expires_at <= now() for update loop
    update api_token set expired_noted_at = now() where id = t.id;
    perform emit_event('api_token', t.id, 'expired', 'active', 'expired', jsonb_build_object('user_id', t.user_id));
    if exists (select 1 from app_user u where u.id = t.user_id and u.active) then
      perform notify_sys_link(t.user_id, format('访问令牌已到期：「%s」（末四位 %s），用它的智能体不能再调用正则', t.name, t.tail), '#/agent', '查看令牌');
    end if;
    k := k + 1;
  end loop;
  return k;
end $$;
select expose('api_token_expiry_tick()');

-- f 线的定时一并在这里：令牌到期
create or replace function f_tick() returns int
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return api_token_expiry_tick();
end $$;
select expose('f_tick()');

-- ---------- 三、talent_ingest：入口早已拒绝，不再能建 ----------
drop function if exists create_hr_ingest_token(text, text, text, integer);

-- ---------- 四、改角色的权限点：写事件，告诉持有人 ----------
create or replace function role_holders(p_role uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from app_user a join rbac_role r on r.code = a.role where r.id = p_role and a.active
  union
  select g.user_id from rbac_grant g join app_user a on a.id = g.user_id and a.active
  where g.role_id = p_role and g.revoked_at is null and (g.to_date is null or g.to_date >= app_today())
$$;
revoke all on function role_holders(uuid) from public;

create or replace function f_on_role_perms_changed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid; txt text;
begin
  txt := format('角色权限有变：你持有的「%s」%s%s。以后办事按新的权限', e.data->>'name',
    coalesce('，新增：' || nullif(e.data->>'added', ''), ''), coalesce('，移除：' || nullif(e.data->>'removed', ''), ''));
  for u in select * from role_holders(e.obj_id) loop
    perform f_tell(u, txt, '#/admin', '查看权限');
  end loop;
end $$;
revoke all on function f_on_role_perms_changed(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('rbac_role', 'perms_changed', 'f_on_role_perms_changed', '改角色的权限点：告诉持有这个角色的人')
on conflict do nothing;

create or replace function save_role(p_id uuid, p_name text, p_note text, p_perms jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare r rbac_role; rid uuid; nm text := btrim(coalesce(p_name, '')); nt text := nullif(btrim(coalesce(p_note, '')), '');
        bad text; added text; removed text; who text;
begin
  perform need_perm('rbac.manage');
  if nm = '' then raise exception '请填写角色名称'; end if;
  if length(nm) > 20 then raise exception '角色名称不得超过 20 个字'; end if;
  if length(nt) > 200 then raise exception '说明不得超过 200 个字'; end if;
  if p_perms is null or jsonb_typeof(p_perms) <> 'array' then raise exception '请勾选权限点'; end if;
  if exists (select 1 from jsonb_array_elements_text(p_perms) e where not exists (select 1 from rbac_perm where code = e)) then
    raise exception '含无效权限点';
  end if;
  select c.note into bad from rbac_conflict c where p_perms ? c.a and p_perms ? c.b limit 1;
  if bad is not null then raise exception '职责分离：%，不得放入同一角色', bad; end if;
  if exists (select 1 from rbac_role where name = nm and id is distinct from p_id) then raise exception '已存在同名角色'; end if;
  if p_id is null then
    insert into rbac_role (code, name, note) values ('c_' || replace(gen_random_uuid()::text, '-', ''), nm, nt) returning id into rid;
    insert into rbac_role_perm (role_id, perm) select rid, e from jsonb_array_elements_text(p_perms) e group by e;
    insert into rbac_log (actor, action, summary) values (app_uid(), 'role_new', format('新建角色「%s」，%s 个权限点', nm, jsonb_array_length(p_perms)));
    perform emit_event('rbac_role', rid, 'created', null, 'active', jsonb_build_object('name', nm, 'perms', p_perms));
    return rid;
  end if;
  select * into r from rbac_role where id = p_id for update;
  if not found then raise exception '角色不存在'; end if;
  if r.locked then raise exception '「%」角色不得修改，以免授权管理被锁死', r.name; end if;
  if r.builtin and nm <> r.name then raise exception '预置角色不得改名'; end if;
  select string_agg(p.name, '、' order by p.sort) into added from rbac_perm p
  where p_perms ? p.code and not exists (select 1 from rbac_role_perm x where x.role_id = p_id and x.perm = p.code);
  select string_agg(p.name, '、' order by p.sort) into removed from rbac_perm p
  where not p_perms ? p.code and exists (select 1 from rbac_role_perm x where x.role_id = p_id and x.perm = p.code);
  update rbac_role set name = nm, note = nt where id = p_id;
  delete from rbac_role_perm where role_id = p_id and not p_perms ? perm;
  insert into rbac_role_perm (role_id, perm) select p_id, e from jsonb_array_elements_text(p_perms) e group by e on conflict do nothing;
  select u.name || '：' || rbac_conflict_of(u.id) into who from app_user u where u.active and rbac_conflict_of(u.id) is not null limit 1;
  if who is not null then raise exception '职责分离：修改后 %', who; end if;
  if added is not null or removed is not null or nm <> r.name then
    insert into rbac_log (actor, action, summary) values (app_uid(), 'role_edit',
      format('修改角色「%s」%s%s', nm, coalesce('，新增：' || added, ''), coalesce('，移除：' || removed, '')));
  end if;
  if added is not null or removed is not null then
    perform emit_event('rbac_role', p_id, 'perms_changed', null, null, jsonb_build_object('name', nm, 'added', added, 'removed', removed));
  end if;
  return p_id;
end $$;

-- ---------- 五、代币参数：没人读的四项删掉 ----------
delete from token_param where key in ('phase', 'split', 'reserve', 'resubmit');
create or replace function set_token_param(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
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
  else
    raise exception '该参数不可在此修改';
  end if;
  update token_param set value = p_value, updated_by = app_uid(), updated_at = now() where key = p_key;
end $$;

-- ---------- 六、规则参数：path_param 里的规则在设置页可改 ----------
insert into rbac_perm (code, name, grp, scope, sort) values
  ('rule.param', '修改规则参数（助理轮转、财务人事会议、任务）', '规则与系统', 'global', 77)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm) select r.id, 'rule.param' from rbac_role r where r.code = 'director' on conflict do nothing;

create table if not exists rule_param_def (
  key      text primary key,
  grp      text not null,
  label    text not null,
  kind     text not null check (kind in ('number', 'time', 'bool')),
  lo       numeric,
  hi       numeric,
  integer  boolean not null default false,
  dflt     jsonb not null,
  note     text,
  sort     int not null default 100
);
select seal('rule_param_def');
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('assist_hours', '助理轮转', '议题完成时限（小时）', 'number', 1, 720, true, '48', '自指派起多少小时内完成；PR 等待审查期间暂停计时', 10),
  ('assist_rate_min', '助理轮转', '按期完成率下限', 'number', 0, 1, false, '0.5', '最近一个结束的一期低于这个比例的，正则自动提出免去助理岗位', 11),
  ('assist_overdue_days', '助理轮转', '逾期天数上限', 'number', 1, 60, false, '3', '有议题逾期超过这么多天的，正则自动提出免去助理岗位', 12),
  ('assist_cooldown_days', '助理轮转', '再次提出的间隔（天）', 'number', 1, 365, true, '28', '提出过的，这么多天内不再提', 13),
  ('assist_review_from', '助理轮转', '轮转计时起算', 'time', null, null, false, 'null', '这个时间以后指派的议题才计时；空着表示还没开始', 14),
  ('finmeet_submit_hours', '财务人事会议', '会前提交事项截止（小时）', 'number', 1, 168, true, '24', '开会前多少小时截止提交事项', 20),
  ('finmeet_window_days', '财务人事会议', '没有上次会议时看的天数', 'number', 1, 60, true, '7', '议程数据从上次财务人事会议算起；没有上次的看最近这么多天', 21),
  ('finmeet_request_days', '财务人事会议', '支出申请久等（天）', 'number', 1, 90, true, '14', '支出申请开着超过这么多天的，自动列入待决定', 22),
  ('finmeet_card_days', '财务人事会议', '经费卡临近截止（天）', 'number', 1, 90, true, '7', '经费卡这么多天内截止的，自动列入待决定', 23),
  ('finmeet_petty_days', '财务人事会议', '备用金未结清（天）', 'number', 1, 180, true, '30', '备用金借出超过这么多天未结清的，自动列入待决定', 24),
  ('finmeet_expiry_days', '财务人事会议', '列出到期经费卡（天）', 'number', 1, 180, true, '30', '财务部分列出这么多天内到期的经费卡', 25),
  ('finmeet_summary_minutes', '财务人事会议', '散会小结（分钟）', 'number', 1, 600, true, '30', '散会后多少分钟私信散会小结', 26),
  ('finmeet_issue_days', '财务人事会议', '课题待核算（天）', 'number', 1, 90, true, '7', '课题待核算超过这么多天的，自动列入待决定', 27),
  ('finmeet_sync_days', '财务人事会议', '学校账未同步（天）', 'number', 1, 90, true, '7', '学校账超过这么多天没同步的，标出并自动列入', 28),
  ('finmeet_wait_days', '财务人事会议', '待办久等（天）', 'number', 1, 60, true, '7', '预算待批、资源申领、劳务、人事审批、考核与加入、平行投稿报备超过这么多天的，自动列入', 29),
  ('finmeet_settle_days', '财务人事会议', '到期未结清（天）', 'number', 1, 90, true, '14', '经费卡到期超过这么多天还没结清的，自动列入', 30),
  ('task_coin_enabled', '任务', '办结任务发名义币', 'bool', null, null, false, 'false', '规矩待定（第 4 阶段 4-2）：打开后，记了币数的任务办结（要验收的验收通过）时发给办理人', 40)
on conflict (key) do nothing;

create or replace view api.rule_param as
  select d.key, d.grp, d.label, d.kind, d.lo, d.hi, d.integer, d.dflt, coalesce(p.value, d.dflt) as value, d.note, d.sort,
         has_perm('rule.param') as can_edit
  from rule_param_def d left join path_param p on p.key = d.key
  where app_role() is not null;
grant select on api.rule_param to app_api;

create or replace function set_rule_param(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare d rule_param_def; old jsonb; x numeric;
begin
  perform need_perm('rule.param');
  select * into d from rule_param_def where key = p_key;
  if not found then raise exception '该参数不可在此修改'; end if;
  if d.kind = 'number' then
    if jsonb_typeof(p_value) <> 'number' then raise exception '「%」须是数', d.label; end if;
    x := p_value::text::numeric;
    if (d.lo is not null and x < d.lo) or (d.hi is not null and x > d.hi) then raise exception '「%」须在 % 到 % 之间', d.label, d.lo, d.hi; end if;
    if d.integer and x <> trunc(x) then raise exception '「%」须是整数', d.label; end if;
  elsif d.kind = 'bool' then
    if jsonb_typeof(p_value) <> 'boolean' then raise exception '「%」只能开或关', d.label; end if;
  elsif d.kind = 'time' then
    if jsonb_typeof(p_value) not in ('null', 'string') then raise exception '「%」须是时间', d.label; end if;
    if jsonb_typeof(p_value) = 'string' then
      begin perform (p_value #>> '{}')::timestamptz; exception when others then raise exception '「%」须是时间', d.label; end;
    end if;
  end if;
  select value into old from path_param where key = p_key;
  if d.kind = 'time' and jsonb_typeof(p_value) = 'null' then delete from path_param where key = p_key;
  else insert into path_param (key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value; end if;
  -- 任务发币：打开时补上发币规则（数额按各任务上记的币数）
  if p_key = 'task_coin_enabled' and p_value = 'true'::jsonb then
    insert into coin_task_rule (code, label, amount, sort) values ('task_done', '办结任务', 0, 90) on conflict (code) do nothing;
  end if;
  perform emit_event('rule_param', null, 'changed', old::text, p_value::text, jsonb_build_object('key', p_key));
end $$;
select expose('set_rule_param(text, jsonb)');

-- 任务类型：要不要领取、要不要验收、默认币数
create or replace function set_task_type(p_code text, p_label text, p_need_claim boolean, p_need_accept boolean, p_coin numeric)
returns void language plpgsql security definer set search_path = public as $$
declare c text := lower(btrim(coalesce(p_code, ''))); l text := btrim(coalesce(p_label, ''));
begin
  perform need_perm('rule.param');
  if c !~ '^[a-z][a-z0-9_]{1,30}$' then raise exception '类型代码用小写字母、数字和下划线'; end if;
  if l = '' or length(l) > 20 then raise exception '类型名称不超过 20 个字'; end if;
  if coalesce(p_coin, 0) < 0 or coalesce(p_coin, 0) > 1000 then raise exception '币数在 0 到 1000 之间'; end if;
  insert into task_type (code, label, need_claim, need_accept, coin, updated_by, updated_at)
  values (c, l, coalesce(p_need_claim, false), coalesce(p_need_accept, false), coalesce(p_coin, 0), app_uid(), now())
  on conflict (code) do update set label = excluded.label, need_claim = excluded.need_claim, need_accept = excluded.need_accept,
    coin = excluded.coin, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform emit_event('task_type', null, 'saved', null, null, jsonb_build_object('code', c, 'need_claim', p_need_claim, 'need_accept', p_need_accept, 'coin', p_coin));
end $$;
select expose('set_task_type(text, text, boolean, boolean, numeric)');
