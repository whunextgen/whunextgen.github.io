-- i 线：待办补齐（列固定：user_id, kind, obj_kind, obj_id, title, link, since, due；kind 一律以 i_ 开头）
--   1. 晋级考核各环节：可认领的 Researcher、考核人布置和认定小任务、本人做小任务、联席会议推荐后中心负责人决定
--   2. 任务到期前提醒办理人、逾期提醒指派人（新定时 i_tick，按任务和期限去重；逾期进指派人待办）
--   3. 质疑：未回应的进单元负责人和队员待办；入队申请记下来进负责人待办，负责人可以加人或不加
--   4. 个人信息收集链接过期未提交：经办人「重发链接」
--   5. 收信进程超过规定小时数没报心跳：人事岗待办
--   6. 预算期落后（截至上一期末入账不足计划的规定比例）：课题负责人待办
--   7. 结余上缴的待办链到项目页，项目页可登记已上缴
--   8. 岗位授权到期前提醒授权人和本人，到期记事件
--   9. 学校驳回或少给：涉及的课题负责人、财务岗待办，再报学校后了结
--  10. 研究单元名义币快作废：单元负责人待办（每日卡片也列）
-- 通知一律由事件规则发出：i_tick 只写事件，处理函数私信。数字放在 path_param。

insert into path_param (key, value) values
  ('task_due_remind_days', to_jsonb(2)),          -- 任务到期前几天提醒办理人
  ('assess_task_remind_days', to_jsonb(3)),       -- RA 考核小任务到期前几天提醒本人
  ('query_todo_after_days', to_jsonb(14)),        -- 质疑记入满几天还没回应，进单元负责人和队员待办
  ('mail_runner_stale_hours', to_jsonb(24)),      -- 收信进程超过几小时没报心跳，进人事岗待办
  ('review_behind_ratio', to_jsonb(0.7)),         -- 截至上一期末入账不足计划的这个比例，算落后
  ('grant_expiry_notice_days', to_jsonb(7))       -- 岗位授权到期前几天提醒
on conflict (key) do nothing;

create or replace function i_param_num(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric
                               when jsonb_typeof(value) = 'string' and value #>> '{}' ~ '^[0-9]+(\.[0-9]+)?$' then (value #>> '{}')::numeric end
                   from path_param where key = p_key), p_default)
$$;
revoke all on function i_param_num(text, numeric) from public;

-- 定时提醒的去重：一个键只提醒一次（键里带期限，改了期限会再提醒）
create table if not exists i_notice_once (key text primary key, at timestamptz not null default now());
select seal('i_notice_once');

create or replace function i_once(p_key text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into i_notice_once (key) values (p_key) on conflict do nothing;
  return found;
end $$;
revoke all on function i_once(text) from public;

-- 私信：办事人触发的用办事人的名义，定时任务里的用正则的名义
create or replace function i_tell(p_user uuid, p_text text, p_url text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  if app_uid() is null then perform notify_sys_link(p_user, p_text, p_url, null);
  else perform notify_user_link(p_user, p_text, p_url, null); end if;
end $$;
revoke all on function i_tell(uuid, text, text) from public;

-- ---------- 1. 晋级考核 ----------
create or replace view todo_src_i_assess as
  -- RA 考核还缺考核人：可认领的 Researcher（不是本人、不是本人所在研究单元的负责人、还没认领）
  select r.id as user_id, 'i_assess_claim'::text as kind, 'assessment'::text as obj_kind, a.id as obj_id,
         format('RA 考核待认领：%s 申请 RA 考核，还差 %s 名考核人', p.name, 2 - (select count(*) from assessment_examiner e where e.assessment_id = a.id)) as title,
         '#/assessment/' || a.id as link, a.applied_at as since, null::date as due
  from assessment a join person p on p.id = a.person_id
  join app_user r on r.active and r.id is distinct from p.user_id and user_rank_at_least(r.id, 'researcher')
  where a.kind = 'ra' and a.status = 'applied'
    and (select count(*) from assessment_examiner e where e.assessment_id = a.id) < 2
    and not exists (select 1 from assessment_examiner e where e.assessment_id = a.id and e.user_id = r.id)
    and not exists (select 1 from project_member m join project x on x.id = m.project_id
                    where m.user_id = p.user_id and m.left_on is null and x.layer = 'paper' and x.owner_id = r.id)
  union all
  -- 两名考核人齐了：布置小任务
  select e.user_id, 'i_assess_set_task', 'assessment', a.id, format('RA 考核：给 %s 布置小任务', p.name),
         '#/assessment/' || a.id, (select max(x.joined_at) from assessment_examiner x where x.assessment_id = a.id), null::date
  from assessment a join person p on p.id = a.person_id join assessment_examiner e on e.assessment_id = a.id
  where a.kind = 'ra' and a.status = 'applied' and (select count(*) from assessment_examiner x where x.assessment_id = a.id) >= 2
  union all
  -- 小任务进行中：本人做，期限即小任务期限
  select p.user_id, 'i_assess_do_task', 'assessment', a.id, format('RA 考核小任务「%s」：到期前向两名考核人汇报', a.task_title),
         '#/assessment/' || a.id, a.applied_at, a.task_due
  from assessment a join person p on p.id = a.person_id
  where a.kind = 'ra' and a.status = 'examining' and p.user_id is not null
  union all
  -- 小任务进行中：还没认定的考核人
  select e.user_id, 'i_assess_judge', 'assessment', a.id, format('RA 考核：认定 %s 的小任务「%s」', p.name, a.task_title),
         '#/assessment/' || a.id, a.applied_at, a.task_due
  from assessment a join person p on p.id = a.person_id join assessment_examiner e on e.assessment_id = a.id and e.verdict is null
  where a.kind = 'ra' and a.status = 'examining'
  union all
  -- 联席会议已推荐：中心负责人决定
  select d.id, 'i_assess_decide', 'assessment', a.id, format('考核待决定：联席会议推荐 %s 通过%s', p.name, assess_label(a.kind)),
         '#/assessment/' || a.id, coalesce(a.council_on::timestamptz, a.applied_at), null::date
  from assessment a join person p on p.id = a.person_id join app_user d on d.active and d.role = 'director' and d.id is distinct from p.user_id
  where a.status = 'recommended';

-- ---------- 2. 任务逾期：指派人待办 ----------
create or replace view todo_src_i_task_overdue as
  select t.created_by as user_id, 'i_task_overdue'::text as kind, 'task'::text as obj_kind, t.id as obj_id,
         format('任务已逾期 %s 天：%s（办理人 %s）', app_today() - t.due_date, t.title, coalesce(u.name, '—')) as title,
         '#/tasks/' || t.id as link, t.due_date::timestamptz as since, t.due_date as due
  from task t left join app_user u on u.id = t.assignee
  where t.status in ('open', 'returned', 'unclaimed') and t.assignee is not null and t.due_date is not null and t.due_date < app_today()
    and t.created_by is not null and t.created_by is distinct from t.assignee
    and not exists (select 1 from hr_work_item w where w.task_id = t.id);

-- ---------- 3. 质疑 ----------
-- 入队申请：记下来，负责人加人或不加之前一直在待办里
create table if not exists query_join_ask (
  query_id    uuid not null references query(id) on delete cascade,
  user_id     uuid not null references app_user(id),
  note        text,
  asked_at    timestamptz not null default now(),
  closed_at   timestamptz,
  closed_by   uuid references app_user(id),
  outcome     text check (outcome in ('added', 'declined', 'withdrawn')),
  primary key (query_id, user_id)
);
select seal('query_join_ask');

create or replace function ask_join_query(p_query uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare q query; p project; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into q from query where id = p_query;
  if not found or q.parent_id is not null then raise exception '质疑不存在'; end if;
  if q.status <> 'open' then raise exception '这条质疑已回应'; end if;
  if exists (select 1 from query_member where query_id = p_query and user_id = app_uid()) then raise exception '已在队里'; end if;
  select * into p from project where id = q.project_id;
  if nt is not null and length(nt) > 300 then raise exception '说明不得超过 300 个字'; end if;
  if exists (select 1 from query_join_ask where query_id = p_query and user_id = app_uid() and closed_at is null) then raise exception '已申请，等负责人办理'; end if;
  insert into query_join_ask (query_id, user_id, note) values (p_query, app_uid(), nt)
  on conflict (query_id, user_id) do update set note = excluded.note, asked_at = now(), closed_at = null, closed_by = null, outcome = null;
  perform emit_event('query', p_query, 'join_asked', null, null, jsonb_build_object('user', app_uid(), 'note', nt));
end $$;
select expose('ask_join_query(uuid, text)');

create or replace function i_on_query_join_asked(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare q query; p project; nt text := nullif(e.data->>'note', '');
begin
  select * into q from query where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  perform i_tell(p.owner_id, format('入队申请：%s 申请加入研究单元「%s」的质疑小队（%s：%s）%s。在质疑页加人或不加', (select name from app_user where id = (e.data->>'user')::uuid),
    p.name, axis_label(q.axis), left(q.body, 60), case when nt is null then '' else '。说明：' || nt end), '#/query/' || q.id);
end $$;
revoke all on function i_on_query_join_asked(object_event) from public;

-- 负责人不加：申请了结，告诉申请人
create or replace function decline_query_join(p_query uuid, p_user uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare q query; p project; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into q from query where id = p_query;
  if not found or q.parent_id is not null then raise exception '质疑不存在'; end if;
  select * into p from project where id = q.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '入队由研究单元的负责人办理' using errcode = '42501'; end if;
  if nt is not null and length(nt) > 300 then raise exception '说明不得超过 300 个字'; end if;
  update query_join_ask set closed_at = now(), closed_by = app_uid(), outcome = 'declined' where query_id = p_query and user_id = p_user and closed_at is null;
  if not found then raise exception '没有待办理的入队申请'; end if;
  perform emit_event('query', p_query, 'join_declined', null, null, jsonb_build_object('user', p_user, 'note', nt));
end $$;
select expose('decline_query_join(uuid, uuid, text)');

create or replace function i_on_query_join_declined(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare q query; p project; nt text := nullif(e.data->>'note', '');
begin
  select * into q from query where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  perform i_tell((e.data->>'user')::uuid, format('入队申请：研究单元「%s」的负责人这次没有加你进质疑小队（%s：%s）%s', p.name, axis_label(q.axis), left(q.body, 60),
    case when nt is null then '' else '。说明：' || nt end), '#/query/' || q.id);
end $$;
revoke all on function i_on_query_join_declined(object_event) from public;

-- 加了人：申请随之了结
create or replace function i_on_query_member_added(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  update query_join_ask set closed_at = now(), closed_by = e.actor, outcome = 'added'
  where query_id = e.obj_id and user_id = (e.data->>'user')::uuid and closed_at is null;
end $$;
revoke all on function i_on_query_member_added(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('query', 'join_asked', 'i_on_query_join_asked', '申请入队：私信单元负责人（待办见 todo_src_i_query）'),
  ('query', 'join_declined', 'i_on_query_join_declined', '入队申请不加：私信申请人'),
  ('query', 'member_added', 'i_on_query_member_added', '加人后入队申请了结')
on conflict do nothing;

-- 页面：质疑的入队申请（负责人、中心负责人、申请人本人可见）
create or replace view api.query_join_ask as
  select a.query_id, a.user_id, u.name as user_name, a.note, a.asked_at
  from query_join_ask a join query q on q.id = a.query_id join project p on p.id = q.project_id join app_user u on u.id = a.user_id
  where a.closed_at is null and q.status = 'open'
    and (p.owner_id = app_uid() or app_role() = 'director' or a.user_id = app_uid());
grant select on api.query_join_ask to app_api;

create or replace view todo_src_i_query as
  -- 未回应的质疑：记入满规定天数，单元负责人和队员
  select x.uid as user_id, 'i_query_open'::text as kind, 'query'::text as obj_kind, q.id as obj_id,
         format('质疑待回应：%s · %s「%s」', p.name, axis_label(q.axis), left(q.body, 40)) as title,
         '#/query/' || q.id as link, q.recorded_at as since, null::date as due
  from query q join project p on p.id = q.project_id and p.active
  cross join lateral (select p.owner_id as uid union select m.user_id from query_member m where m.query_id = q.id) x
  join app_user u on u.id = x.uid and u.active
  where q.parent_id is null and q.status = 'open'
    and q.recorded_at < now() - make_interval(days => i_param_num('query_todo_after_days', 14)::int)
  union all
  -- 入队申请：负责人
  select p.owner_id, 'i_query_join', 'query', q.id,
         format('入队申请：%s 申请加入「%s」的质疑小队（%s）', u.name, p.name, left(q.body, 30)),
         '#/query/' || q.id, a.asked_at, null::date
  from query_join_ask a join query q on q.id = a.query_id join project p on p.id = q.project_id join app_user u on u.id = a.user_id
  where a.closed_at is null and q.status = 'open' and p.owner_id is not null;

-- ---------- 4. 个人信息收集链接过期未提交 ----------
alter table hr_personal_link add column if not exists created_by uuid default app_uid();
alter table hr_personal_link add column if not exists created_at timestamptz default now();

create or replace view todo_src_i_personal_link as
  select h.uid as user_id, 'i_personal_relink'::text as kind, 'person'::text as obj_kind, p.id as obj_id,
         format('重发链接：%s 的资料收集链接 %s 已过期，还没提交', p.name, to_char(l.expires_at at time zone 'Asia/Shanghai', 'MM-DD')) as title,
         coalesce('#/hr/onboarding?case=' || o.id, '#/hr/people') as link, l.expires_at as since, null::date as due
  from hr_personal_link l join person p on p.id = l.person_id and p.status in ('active', 'offroll', 'pending')
  left join lateral (select x.id, x.owner_id from hr_onboarding x where x.person_id = p.id order by x.created_at desc limit 1) o on true
  cross join lateral (select coalesce(case when l.created_by is distinct from p.user_id then l.created_by end, o.owner_id,
                                      (select custodian_id from hr_private_settings limit 1), hr_default_handler('hr.manage')) as uid) h
  where not l.revoked and l.used_at is null and l.expires_at < now() and h.uid is not null
    and not exists (select 1 from hr_personal_private s where s.person_id = p.id and s.submitted_at >= coalesce(l.created_at, l.expires_at - interval '7 days'));

-- ---------- 5. 收信进程停了 ----------
create or replace view todo_src_i_mail_runner as
  select o.uid as user_id, 'i_mail_runner_stale'::text as kind, 'hr_mail_runner'::text as obj_kind, null::uuid as obj_id,
         '收信进程停了：上次心跳 ' || to_char(s.seen_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || '，请检查收信进程' as title,
         '#/hr/recruit' as link, s.seen_at as since, null::date as due
  from hr_mail_runner_state s cross join lateral (select hr_mail_owner() as uid) o
  where (s.sync_enabled or s.extract_enabled) and s.seen_at < now() - make_interval(hours => i_param_num('mail_runner_stale_hours', 24)::int)
    and o.uid is not null and user_perm(o.uid, 'recruit.manage');

-- ---------- 6. 预算期落后 ----------
-- 截至第 p_upto 期末的计划：每行按申报时的分期比例分摊核定数（与复盘页同一算法）
create or replace function topic_plan_upto(p_year int, p_project uuid, p_upto int) returns table (plan numeric, posted numeric)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when (coalesce(l.q1,0) + coalesce(l.q2,0) + coalesce(l.q3,0) + coalesce(l.q4,0)) > 0
           then round(coalesce(l.fixed, 0) * ((case when p_upto >= 1 then coalesce(l.q1,0) else 0 end) + (case when p_upto >= 2 then coalesce(l.q2,0) else 0 end)
                + (case when p_upto >= 3 then coalesce(l.q3,0) else 0 end) + (case when p_upto >= 4 then coalesce(l.q4,0) else 0 end))
                / (coalesce(l.q1,0) + coalesce(l.q2,0) + coalesce(l.q3,0) + coalesce(l.q4,0)), 2)
           else coalesce(l.fixed, 0) * least(p_upto, 4) / 4 end), 0),
         coalesce(sum(l.actual), 0)
  from v_line l where l.year = p_year and l.project_id = p_project
$$;
revoke all on function topic_plan_upto(int, uuid, int) from public;

create or replace view todo_src_i_review_behind as
  select p.owner_id as user_id, 'i_review_behind'::text as kind, 'topic'::text as obj_kind, p.id as obj_id,
         format('预算执行落后：%s 截至 %s 年第 %s 期末计划 %s 元，已入账 %s 元（不足 %s%%）。请在本期预算里写明原因和措施', p.name, y.year, q.q - 1,
           to_char(n.plan, 'FM999,999,990.00'), to_char(n.posted, 'FM999,999,990.00'), trim_scale(i_param_num('review_behind_ratio', 0.7) * 100)) as title,
         '#/project/' || p.id as link, now() as since, null::date as due
  from budget_year y
    join project_budget b on b.year = y.year and b.status = 'submitted' and b.issued_at is not null
    join project p on p.id = b.project_id and p.layer = 'big' and p.kind <> 'public' and p.active and p.owner_id is not null
    cross join lateral (select budget_q(y.year, app_today()) as q) q
    cross join lateral topic_plan_upto(y.year, p.id, q.q - 1) n
  where y.stage = 'issued' and app_today() between budget_year_start(y.year) and budget_year_end(y.year) and q.q >= 2
    and n.plan > 0 and n.posted < n.plan * i_param_num('review_behind_ratio', 0.7)
    and not exists (select 1 from period_report r where r.year = y.year and r.quarter = q.q and r.project_id = p.id);

-- ---------- 7. 结余上缴：待办链到项目页 ----------
create or replace view todo_src_a_project_return as
  select u.id as user_id, 'fund_return'::text as kind, 'fund_project'::text as obj_kind, p.id as obj_id,
         format('结余上缴：项目「%s」%s 元', p.name, to_char(p.returned, 'FM999,999,990.00')) as title,
         '#/fund/' || p.id as link, p.updated_at as since, null::date as due
  from fund_project p cross join lateral (select x.id from app_user x where x.active and user_perm(x.id, 'card.manage')) u
  where p.status = 'closed' and coalesce(p.returned, 0) > 0 and p.returned_on is null;

-- ---------- 8. 岗位授权到期 ----------
create or replace view todo_src_i_grant_expiry as
  select x.uid as user_id, 'i_grant_expiring'::text as kind, 'rbac_grant'::text as obj_kind, g.id as obj_id,
         format('授权快到期：%s 的「%s」%s 到期%s', u.name, r.name, to_char(g.to_date, 'YYYY-MM-DD'),
           case when x.uid = g.user_id then '，要续请找授权人' else '，要续请重新授权' end) as title,
         '#/admin' as link, (g.to_date - i_param_num('grant_expiry_notice_days', 7)::int)::timestamptz as since, g.to_date as due
  from rbac_grant g join rbac_role r on r.id = g.role_id join app_user u on u.id = g.user_id and u.active
  cross join lateral (select g.user_id as uid union select g.granted_by where g.granted_by is not null) x
  join app_user xu on xu.id = x.uid and xu.active
  where g.revoked_at is null and g.to_date is not null
    and g.to_date between app_today() and app_today() + i_param_num('grant_expiry_notice_days', 7)::int;

-- ---------- 9. 学校驳回或少给 ----------
create or replace view todo_src_i_school_reject as
  select o as user_id, 'i_school_reject'::text as kind, 'school_apply_reject'::text as obj_kind, r.id as obj_id,
         format('%s：项目「%s」%s 年度报学校的预算。涉及本课题，需要调减的在课题页申请调整，财务岗重报后了结', case r.kind when 'rejected' then '学校驳回' else '学校少给' end, f.name, r.year) as title,
         '#/budget-year/' || r.year as link, r.registered_at as since, null::date as due
  from school_apply_reject r join fund_project f on f.id = r.fund_project_id
  cross join lateral project_year_owners(r.year, r.fund_project_id) o
  where r.resolved_at is null
  union all
  select h.id, 'i_school_reject_redo', 'school_apply_reject', r.id,
         format('%s：项目「%s」%s 年度。在第 04 步调整核算，再到第 05 步重新报学校', case r.kind when 'rejected' then '学校驳回' else '学校少给' end, f.name, r.year),
         '#/budget-year/' || r.year || '/04', r.registered_at, null::date
  from school_apply_reject r join fund_project f on f.id = r.fund_project_id cross join lateral budget_issue_holders() h
  where r.resolved_at is null;

-- ---------- 10. 研究单元账上的名义币快作废：单元负责人待办（与 e_coin_warn_tick 的私信同一口径） ----------
create or replace view todo_src_i_coin_expiry as
  select p.owner_id as user_id, 'i_coin_expiry'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('名义币快作废：研究单元「%s」有 %s 名义币 %s 作废，作废前可换 GPU 卡时或 API 额度', p.name, trim_scale(sum(c.remain)), to_char(c.expires_on, 'YYYY-MM-DD')) as title,
         '#/unit/' || p.id as link, (c.expires_on - e_param('coin_expiry_warn_days', '7')::int)::timestamptz as since, c.expires_on as due
  from unit_coin c join project p on p.id = c.project_id and p.active and p.owner_id is not null
  where c.remain > 0 and c.expires_on >= app_today() and c.expires_on <= app_today() + e_param('coin_expiry_warn_days', '7')::int
  group by p.id, p.name, p.owner_id, c.expires_on;

-- ---------- 定时：任务、考核小任务、授权到期（只写事件，通知由事件规则发） ----------
create or replace function i_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare n int := 0; t record; d int := i_param_num('task_due_remind_days', 2)::int; da int := i_param_num('assess_task_remind_days', 3)::int;
  dg int := i_param_num('grant_expiry_notice_days', 7)::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 任务：到期前提醒办理人，逾期提醒指派人（人事事项随人事流程提醒，不在这里）
  for t in select * from task x where x.status in ('open', 'returned', 'unclaimed') and x.assignee is not null and x.due_date is not null
             and x.due_date <= app_today() + d and not exists (select 1 from hr_work_item w where w.task_id = x.id) loop
    if t.due_date >= app_today() then
      if i_once('task_due:' || t.id || ':' || t.due_date) then
        perform emit_event('task', t.id, 'due_soon', t.status, t.status, jsonb_build_object('due', t.due_date, 'assignee', t.assignee)); n := n + 1;
      end if;
    elsif i_once('task_overdue:' || t.id || ':' || t.due_date) then
      perform emit_event('task', t.id, 'overdue', t.status, t.status, jsonb_build_object('due', t.due_date, 'assignee', t.assignee, 'by', t.created_by)); n := n + 1;
    end if;
  end loop;
  -- RA 考核小任务：到期前提醒本人，过期还没认定的提醒考核人
  for t in select * from assessment a where a.kind = 'ra' and a.status = 'examining' and a.task_due is not null and a.task_due <= app_today() + da loop
    if t.task_due >= app_today() then
      if i_once('assess_due:' || t.id || ':' || t.task_due) then
        perform emit_event('assessment', t.id, 'task_due_soon', t.status, t.status, jsonb_build_object('due', t.task_due)); n := n + 1;
      end if;
    elsif i_once('assess_overdue:' || t.id || ':' || t.task_due) then
      perform emit_event('assessment', t.id, 'task_overdue', t.status, t.status, jsonb_build_object('due', t.task_due)); n := n + 1;
    end if;
  end loop;
  -- 岗位授权：到期前提醒，到期记事件
  for t in select * from rbac_grant g where g.revoked_at is null and g.to_date is not null and g.to_date <= app_today() + dg loop
    if t.to_date >= app_today() then
      if i_once('grant_soon:' || t.id || ':' || t.to_date) then
        perform emit_event('rbac_grant', t.id, 'expiring', 'active', 'active', jsonb_build_object('to_date', t.to_date, 'user_id', t.user_id)); n := n + 1;
      end if;
    elsif i_once('grant_expired:' || t.id || ':' || t.to_date) then
      perform emit_event('rbac_grant', t.id, 'expired', 'active', 'expired', jsonb_build_object('to_date', t.to_date, 'user_id', t.user_id)); n := n + 1;
    end if;
  end loop;
  return n;
end $$;
select expose('i_tick()');

create or replace function i_on_task_due(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare t task; who text;
begin
  select * into t from task where id = e.obj_id;
  if not found or t.status not in ('open', 'returned', 'unclaimed') then return; end if;
  if e.event = 'due_soon' then
    perform i_tell(t.assignee, format('任务「%s」%s 到期，请按时办完', t.title, to_char(t.due_date, 'YYYY-MM-DD')), '#/tasks/' || t.id);
  else
    who := coalesce((select name from app_user where id = t.assignee), '—');
    if t.created_by is not null and t.created_by is distinct from t.assignee then
      perform i_tell(t.created_by, format('你交办的任务「%s」已过期限 %s，办理人 %s 还没办完', t.title, to_char(t.due_date, 'YYYY-MM-DD'), who), '#/tasks/' || t.id);
    end if;
    perform i_tell(t.assignee, format('任务「%s」已过期限 %s，请尽快办完或和交办人商量新的期限', t.title, to_char(t.due_date, 'YYYY-MM-DD')), '#/tasks/' || t.id);
  end if;
end $$;
revoke all on function i_on_task_due(object_event) from public;

create or replace function i_on_assess_task_due(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare a assessment; pr person; u uuid;
begin
  select * into a from assessment where id = e.obj_id;
  if not found or a.status <> 'examining' then return; end if;
  select * into pr from person where id = a.person_id;
  if e.event = 'task_due_soon' then
    perform i_tell(pr.user_id, format('RA 考核：小任务「%s」%s 到期，请在到期前向两名考核人汇报', a.task_title, to_char(a.task_due, 'YYYY-MM-DD')), '#/assessment/' || a.id);
  else
    for u in select user_id from assessment_examiner where assessment_id = a.id and verdict is null loop
      perform i_tell(u, format('RA 考核：%s 的小任务「%s」已于 %s 到期，请认定是否通过', pr.name, a.task_title, to_char(a.task_due, 'YYYY-MM-DD')), '#/assessment/' || a.id);
    end loop;
  end if;
end $$;
revoke all on function i_on_assess_task_due(object_event) from public;

create or replace function i_on_grant_expiry(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare g rbac_grant; rn text; un text; m text;
begin
  select * into g from rbac_grant where id = e.obj_id;
  if not found or g.revoked_at is not null then return; end if;
  select name into rn from rbac_role where id = g.role_id;
  select name into un from app_user where id = g.user_id;
  if e.event = 'expiring' then
    perform i_tell(g.user_id, format('你的岗位授权「%s」%s 到期，到期后相应的权限随之失效。要续请找授权人', rn, to_char(g.to_date, 'YYYY-MM-DD')), '#/admin');
    if g.granted_by is distinct from g.user_id then
      perform i_tell(g.granted_by, format('你给 %s 的岗位授权「%s」%s 到期。要续请重新授权', un, rn, to_char(g.to_date, 'YYYY-MM-DD')), '#/admin');
    end if;
  else
    perform i_tell(g.user_id, format('你的岗位授权「%s」已于 %s 到期，相应的权限已失效', rn, to_char(g.to_date, 'YYYY-MM-DD')), '#/admin');
    if g.granted_by is distinct from g.user_id then
      perform i_tell(g.granted_by, format('你给 %s 的岗位授权「%s」已于 %s 到期', un, rn, to_char(g.to_date, 'YYYY-MM-DD')), '#/admin');
    end if;
  end if;
end $$;
revoke all on function i_on_grant_expiry(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('task', 'due_soon', 'i_on_task_due', '任务到期前：私信办理人'),
  ('task', 'overdue', 'i_on_task_due', '任务逾期：私信指派人和办理人（指派人待办见 todo_src_i_task_overdue）'),
  ('assessment', 'task_due_soon', 'i_on_assess_task_due', 'RA 考核小任务到期前：私信本人'),
  ('assessment', 'task_overdue', 'i_on_assess_task_due', 'RA 考核小任务过期：私信还没认定的考核人'),
  ('rbac_grant', 'expiring', 'i_on_grant_expiry', '岗位授权到期前：私信本人和授权人'),
  ('rbac_grant', 'expired', 'i_on_grant_expiry', '岗位授权到期：私信本人和授权人')
on conflict do nothing;

-- 待办的标签和每日卡片写法
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('i_assess_claim',       '考核待认领', 'pri',  '认领', 60, 'RA 考核待认领考核人 {n} 项'),
  ('i_assess_set_task',    '布置小任务', 'warn', '布置', 61, 'RA 考核待布置小任务 {n} 项'),
  ('i_assess_do_task',     '考核小任务', 'pri',  '查看', 62, 'RA 考核小任务进行中 {n} 项'),
  ('i_assess_judge',       '认定小任务', 'warn', '认定', 63, 'RA 考核小任务待认定 {n} 项'),
  ('i_assess_decide',      '考核待决定', 'warn', '决定', 64, '考核待中心负责人决定 {n} 项'),
  ('i_task_overdue',       '任务逾期',   'bad',  '查看', 15, '交办的任务逾期 {n} 项'),
  ('i_query_open',         '质疑待回应', 'pri',  '查看', 70, '未回应的质疑 {n} 条'),
  ('i_query_join',         '入队申请',   'warn', '办理', 71, '质疑小队入队申请 {n} 条'),
  ('i_personal_relink',    '重发链接',   'warn', '重发', 80, '资料收集链接过期待重发 {n} 条'),
  ('i_mail_runner_stale',  '收信进程',   'bad',  '查看', 81, '收信进程停了'),
  ('i_review_behind',      '执行落后',   'bad',  '查看', 30, '预算执行落后的课题 {n} 个'),
  ('i_grant_expiring',     '授权到期',   'warn', '查看', 90, '岗位授权快到期 {n} 项'),
  ('i_school_reject',      '学校驳回',   'bad',  '查看', 31, '学校驳回或少给的项目 {n} 个'),
  ('i_school_reject_redo', '重报学校',   'bad',  '办理', 32, '学校驳回或少给待重报 {n} 个'),
  ('i_coin_expiry',        '名义币作废', 'warn', '兑换', 50, '研究单元名义币快作废 {n} 笔')
on conflict (kind) do nothing;

select rebuild_my_todo();
