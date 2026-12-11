-- 联动修补第二轮 o 线：系统与手册
--   一、审计日志可查：api.audit_log（权限点 audit.read，预置给中心负责人），敏感字段不出；投稿表补审计
--   二、退出登录让会话真正作废：session_logout() 把登录版本号加一，本人所有浏览器会话随即失效；本人的访问令牌跟着换版本，不受影响
--   三、各类起始日期写进规则参数（设置 › 规则参数「起始日期」一组），可看可改；不能留空
--   四、在途事项覆盖所有在办对象：api.track_open 由各线待办（my_todo_all）汇成，每件事列出在等谁
--   五、模型：用量记到 API 资源（llm_usage）；没有可用模型时每天提醒中心负责人一次；TokRouter 余额不足或限流提醒资源岗；
--       录音补漏用哪个资源按编号取（path_param.transcript_llm_resource），不再按名称
--   六、指南里的数字读规则参数：api.guide_param 汇总规则参数、代币参数、任务发币规则，指南里写 {p:键}

-- ---------- 一、审计日志 ----------
insert into rbac_perm (code, name, grp, scope, sort) values
  ('audit.read', '查看审计日志', '规则与系统', 'global', 78)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm) select r.id, 'audit.read' from rbac_role r where r.code = 'director' on conflict do nothing;

create index if not exists audit_log_entity on audit_log (entity, id desc);
create index if not exists audit_log_actor on audit_log (actor, id desc);
create index if not exists audit_log_entity_id on audit_log (entity_id, id desc);

-- 审计明细里去掉密文、哈希、密钥、证件和银行账号一类的字段（顶层和 old / new 两层）
create or replace function audit_redact(p jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then p
    else (select coalesce(jsonb_object_agg(k, case when k in ('old', 'new') and jsonb_typeof(v) = 'object' then audit_redact(v)
                                                when k ~* '(cipher|hash|secret|token|password|passwd|id_no|id_card|idcard|bank|account_no|card_no)' then to_jsonb('（不显示）'::text)
                                                else v end), '{}'::jsonb)
          from jsonb_each(p) e(k, v))
  end
$$;

create or replace view api.audit_log as
  select a.id, a.at, a.actor, u.name as actor_name, a.action, a.entity, a.entity_id, a.via, audit_redact(a.detail) as detail
    from audit_log a left join app_user u on u.id = a.actor
   where has_perm('audit.read')
   order by a.id desc;
grant select on api.audit_log to app_api;

-- 投稿表补审计（feishu_outbox 是发信队列，每条消息本身就是记录，不另挂）
drop trigger if exists audit on submission;
create trigger audit after insert or update or delete on submission for each row execute function trg_audit();

-- ---------- 二、退出登录 ----------
-- 登录版本号加一：签着旧版本号的会话（包括复制出去的 cookie）都失效；本人在用的访问令牌换成新版本号，继续有效
create or replace function session_logout() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := app_uid(); old_v int; new_v int;
begin
  if me is null then return; end if;
  update app_user set session_version = session_version + 1 where id = me returning session_version - 1, session_version into old_v, new_v;
  update api_token set user_version = new_v where user_id = me and revoked_at is null and coalesce(user_version, old_v) = old_v;
  insert into audit_log (actor, action, entity, entity_id, detail) values (me, 'LOGOUT', 'app_user', me, jsonb_build_object('session_version', new_v));
end $$;
select expose('session_logout()');

-- ---------- 三、起始日期参数 ----------
alter table rule_param_def drop constraint if exists rule_param_def_kind_check;
alter table rule_param_def add constraint rule_param_def_kind_check check (kind in ('number', 'time', 'bool', 'date'));
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('daily_from', '起始日期', '日常任务记录起算', 'date', null, null, false, 'null', '这一期（含）以后的各期才统计日常任务、当日三项和期末考核', 50),
  ('signin_only_from', '起始日期', '只看签到起算', 'date', null, null, false, 'null', '这一天以后的会只看签到领币，不再有出勤比例的规矩', 51),
  ('snapshot_notice_from', '起始日期', '阶段稿提醒起算', 'date', null, null, false, 'null', '这一天以后的各期才提醒交阶段稿、记未交', 52),
  ('council_live_from', '起始日期', '联席会议在正则上开起算', 'date', null, null, false, 'null', '这一天以前提交的申请，修改时可以保留原来填的日期', 53),
  ('schedule_live_from', '起始日期', '排期通知起算', 'time', null, null, false, 'null', '这个时间以后开始的会才自动开会、发会前通知', 54),
  ('agenda_from', '起始日期', '研讨会议程起算', 'time', null, null, false, 'null', '这个时间以后的研讨会才自动排议程', 55)
on conflict (key) do nothing;

create or replace function set_rule_param(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare d rule_param_def; old jsonb; x numeric;
begin
  perform need_perm('rule.param');
  select * into d from rule_param_def where key = p_key;
  if not found then raise exception '该参数不可在此修改'; end if;
  -- 起始日期一组：函数直接读这些数，不能留空
  if d.grp = '起始日期' and (p_value is null or jsonb_typeof(p_value) = 'null') then raise exception '「%」不能留空', d.label; end if;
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
  elsif d.kind = 'date' then
    if jsonb_typeof(p_value) <> 'string' or (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '「%」须是日期', d.label; end if;
    begin perform (p_value #>> '{}')::date; exception when others then raise exception '「%」须是日期', d.label; end;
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

-- ---------- 四、在途事项 ----------
-- 每件在办的事（各线待办里带对象编号的）一行：在等谁、从什么时候起、期限。
-- 看得到的：中心负责人看全部；其余的人看自己在等的，和自己经手过的（对象事件里有本人）
-- my_todo_all 里的函数只开给正则内部，经 security definer 的函数读（同 my_todo_mine）
create or replace function track_open_rows()
returns table(obj_kind text, obj_id uuid, kind text, tag text, title text, link text, since timestamptz, due date, waiting_on text, waiting_n int, mine boolean)
language sql stable security definer set search_path = public as $$
  with t as (
    select a.obj_kind, a.obj_id,
           (array_agg(a.kind order by a.since nulls last))[1] as kind,
           (array_agg(a.title order by a.since nulls last))[1] as title,
           (array_agg(a.link order by a.since nulls last))[1] as link,
           min(a.since) as since, min(a.due) as due,
           array_agg(distinct a.user_id) as waiters
      from my_todo_all a
     where a.obj_id is not null and a.user_id is not null
     group by a.obj_kind, a.obj_id)
  select t.obj_kind, t.obj_id, t.kind, coalesce(k.tag, '待办'), t.title, t.link, t.since, t.due,
         (select string_agg(u.name, '、' order by u.name) from app_user u where u.id = any (t.waiters)),
         cardinality(t.waiters),
         (app_uid() = any (t.waiters))
    from t left join todo_kind k on k.kind = t.kind
   where app_role() is not null
     and (app_role() = 'director' or app_uid() = any (t.waiters)
          or exists (select 1 from object_event e where e.obj_kind = t.obj_kind and e.obj_id = t.obj_id and e.actor = app_uid()))
   order by t.since nulls last
$$;
select expose('track_open_rows()');
create or replace view api.track_open as select * from track_open_rows();
grant select on api.track_open to app_api;

-- ---------- 五、模型 ----------
create table if not exists llm_usage (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  resource_id   uuid references resource(id),
  provider      text,
  model         text,
  purpose       text not null,
  input_tokens  int,
  output_tokens int,
  ok            boolean not null default true,
  error         text,
  by_user       uuid references app_user(id)
);
create index if not exists llm_usage_res on llm_usage (resource_id, at desc);
select seal('llm_usage');

create table if not exists llm_alert (
  kind  text not null,
  day   date not null,
  primary key (kind, day)
);
select seal('llm_alert');

-- 录音补漏用哪个 API 资源：按编号。原来按名称「录音补漏」取的，换成那个资源的编号
insert into path_param (key, value)
select 'transcript_llm_resource', to_jsonb(x.id::text) from resource x where x.kind = 'api' and x.name = '录音补漏'
on conflict (key) do nothing;

create or replace function transcript_llm()
returns table(id uuid, provider text, model text, ref text, note text, cipher text)
language plpgsql security definer set search_path = public as $$
declare r record; rid uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  begin rid := (select (value #>> '{}')::uuid from path_param where key = 'transcript_llm_resource'); exception when others then rid := null; end;
  select x.id, x.provider, x.model, x.ref, x.note, s.cipher into r from resource x join secret s on s.owner_kind = 'resource' and s.owner_id = x.id
  where x.kind = 'api' and x.active and (x.id = rid or (rid is null and x.name = '录音补漏')) limit 1;
  if r.id is null then return; end if;
  insert into secret_access (owner_kind, owner_id, user_id) values ('resource', r.id, null);
  return query select r.id, r.provider, r.model, r.ref, r.note, r.cipher;
end $$;
revoke all on function transcript_llm() from public;
grant execute on function transcript_llm() to app_api;

-- 资源岗指定录音补漏用哪个 API 资源（须有密钥）
create or replace function set_transcript_llm(p_resource uuid) returns void
language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  perform need_perm('resource.manage');
  if not exists (select 1 from resource x join secret s on s.owner_kind = 'resource' and s.owner_id = x.id where x.id = p_resource and x.kind = 'api' and x.active) then
    raise exception '只能选在用、已登记密钥的 API 资源';
  end if;
  select value into old from path_param where key = 'transcript_llm_resource';
  insert into path_param (key, value) values ('transcript_llm_resource', to_jsonb(p_resource::text)) on conflict (key) do update set value = excluded.value;
  perform emit_event('resource', p_resource, 'llm_selected', old #>> '{}', p_resource::text, jsonb_build_object('use', 'transcript'));
end $$;
select expose('set_transcript_llm(uuid)');

-- 记一次模型调用（Worker 以系统身份调）。TokRouter 一类的中转余额不足（402）或限流（429）时，当天提醒资源岗一次
create or replace function llm_usage_log(p_resource uuid, p_provider text, p_model text, p_purpose text, p_in int, p_out int,
                                         p_ok boolean default true, p_error text default null, p_user uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid; prov text := left(coalesce(nullif(btrim(p_provider), ''), '模型'), 60); rid uuid := p_resource;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 没给资源编号的（如人事抽取邮件用的 TokRouter）：按服务商对上在用的 API 资源
  if rid is null and prov <> 'Anthropic' then
    select x.id into rid from resource x where x.kind = 'api' and x.active and (x.provider ilike prov or x.name ilike '%' || prov || '%') order by x.created_at limit 1;
  end if;
  insert into llm_usage (resource_id, provider, model, purpose, input_tokens, output_tokens, ok, error, by_user)
  values (rid, prov, left(p_model, 120), left(coalesce(p_purpose, '?'), 40), greatest(p_in, 0), greatest(p_out, 0), coalesce(p_ok, true), left(p_error, 300), p_user);
  if not coalesce(p_ok, true) and p_error ~ '(402|429|余额不足|请求受限)' then
    insert into llm_alert (kind, day) values ('quota:' || lower(prov), app_today()) on conflict do nothing;
    if found then
      for u in select x.id from app_user x where x.active and user_perm(x.id, 'resource.manage') loop
        perform notify_sys_link(u, format('%s %s：%s 调用失败，可能需要充值或等限流解除', prov,
          case when p_error ~ '(402|余额不足)' then '余额不足' else '请求受限' end, coalesce(p_purpose, '模型')), '#/resource/api', '查看 API 资源');
      end loop;
      perform emit_event('resource', rid, 'llm_quota', null, null, jsonb_build_object('provider', prov, 'error', left(p_error, 120)));
    end if;
  end if;
end $$;
revoke all on function llm_usage_log(uuid, text, text, text, int, int, boolean, text, uuid) from public;
grant execute on function llm_usage_log(uuid, text, text, text, int, int, boolean, text, uuid) to app_api;

-- 有活要模型做、却没有可用的模型时（Worker 以系统身份调），当天提醒中心负责人一次
create or replace function llm_missing_alert(p_purpose text) returns boolean
language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into llm_alert (kind, day) values ('missing', app_today()) on conflict do nothing;
  if not found then return false; end if;
  for d in select id from app_user where active and role = 'director' loop
    perform notify_sys_link(d, format('没有可用的模型：%s在等模型处理，但没有配置模型密钥，也没有指定录音补漏用的 API 资源。请资源岗在 API 资源里登记密钥并指定', coalesce(nullif(btrim(p_purpose), ''), '自动处理')),
      '#/resource/api', '查看 API 资源');
  end loop;
  perform emit_event('llm', null, 'missing', null, null, jsonb_build_object('purpose', p_purpose));
  return true;
end $$;
revoke all on function llm_missing_alert(text) from public;
grant execute on function llm_missing_alert(text) to app_api;

create or replace view api.llm_usage as
  select l.id, l.at, l.resource_id, r.name as resource_name, l.provider, l.model, l.purpose, l.input_tokens, l.output_tokens, l.ok, l.error,
         l.by_user, u.name as by_name
    from llm_usage l left join resource r on r.id = l.resource_id left join app_user u on u.id = l.by_user
   where has_perm('read.resource') or app_role() = 'director'
   order by l.id desc;
grant select on api.llm_usage to app_api;

-- 录音补漏当前用的资源（给资源页显示「录音补漏在用」）
create or replace view api.transcript_llm_setting as
  select x.id as resource_id, x.name as resource_name
    from resource x
   where (has_perm('read.resource') or app_role() = 'director')
     and x.id = (select case when (value #>> '{}') ~ '^[0-9a-f-]{36}$' then (value #>> '{}')::uuid end from path_param where key = 'transcript_llm_resource');
grant select on api.transcript_llm_setting to app_api;

-- ---------- 六、指南里的数字 ----------
-- 键：规则参数用参数名（比例另给 <名>_pct）；任务发币规则用 coin.<代码>，每季度上限 coin.<代码>.cap；代币参数用 token.<名>
create or replace view api.guide_param as
  select s.key, s.value from (
  select d.key, coalesce(p.value, d.dflt) #>> '{}' as value from rule_param_def d left join path_param p on p.key = d.key
  union all
  select d.key || '_pct', (round((coalesce(p.value, d.dflt) #>> '{}')::numeric * 100))::text
    from rule_param_def d left join path_param p on p.key = d.key
   where d.kind = 'number' and d.hi = 1 and jsonb_typeof(coalesce(p.value, d.dflt)) = 'number'
  union all
  select 'coin.' || c.code, trim(trailing '.' from trim(trailing '0' from c.amount::text)) from coin_task_rule c
  union all
  select 'coin.' || c.code || '.cap', c.quarter_cap::text from coin_task_rule c where c.quarter_cap is not null
  union all
  select 'token.' || t.key, t.value #>> '{}' from token_param t where jsonb_typeof(t.value) in ('number', 'string')
  ) s where app_role() is not null;
grant select on api.guide_param to app_api;
