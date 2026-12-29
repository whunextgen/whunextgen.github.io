-- 0783 双周表和研究单元停滞都取消（中心负责人 2026-12-23 定取消双周表；停滞当时只取消冻结资源，这次把判定和标记一并去掉）
-- 一、双周表：上线起不再登记，也不再特批；待办、首页、每日卡片、登记日群通报、飞书任务、主线和职责条目都不再出现。
--     历次双周表照旧保留、可以查看（api.biweekly_report）。发币规则的数额不动，没有登记自然不再发。
-- 二、停滞：不再判定、标记、通报，也不再送终止；兑换、GPU 卡时、API 额度、考核、发币都不看它。终止研究单元由中心负责人自己决定。
--     unit_stall 恒为 active；unit_stall_tick、unit_pause_sync 保留，旧调用不出错。stall_notice、object_event 的历史记录不动。
-- 三、本期只写事实：api.unit_progress 末尾加最近一次提交、最近一次研讨会汇报。成长主线里 Assistant 的一项按现行规矩看：
--     这一期稿件有修订、并在研讨会上汇报（没有研讨会的不看），不再看双周表；0621 口径起算（progress_dual_from）以前的各期照旧。
-- 为旧页面、MCP 保留的字段固定返回正常值：research_unit、unit_progress、unit_status 的停滞恒为 active，at_risk 恒为 false，
--     biweekly_in 恒为空（不适用），biweekly_missed、missed 恒为 0，can_fill、open 恒为 false。
-- 按库里当前的函数体替换，可以重跑；不依赖 0780、0781、0782。
-- 指南：已同步（web/src/guide.tsx；docs/manual/ 各册）

create or replace function pg_temp.fn_cut(p_fn text, p_re text, p_to text default '') returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text := regexp_replace(d, p_re, p_to, 'g');
begin
  if x <> d then execute x; end if;
  if pg_get_functiondef(p_fn::regprocedure) ~ '双周表|停滞|stall_pause_on|biweekly_status' then raise exception '0783：% 里还有双周表或停滞', p_fn; end if;
end $$;

-- ---------- 一、双周表：不再登记 ----------
create or replace function biweekly_open(p_period date) returns boolean language sql stable security definer set search_path = public as $$ select false $$;
create or replace function special_biweekly_ok(p_project uuid, p_period date) returns boolean language sql stable security definer set search_path = public as $$ select false $$;
create or replace function save_biweekly_report(p_project uuid, p_period date, p_stage text, p_question text, p_done text, p_changed text, p_issues text, p_division text, p_next text) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  raise exception '双周表已经取消，不用再登记；以前登记的在研究单元页「稿子」里可以查看';
end $$;
create or replace function special_biweekly(p_unit uuid, p_reason text) returns integer
language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '特批由中心负责人办理' using errcode = '42501'; end if;
  raise exception '双周表已经取消，不用再特批';
end $$;

-- 飞书任务：不再建、不再回读。函数留着，上线那一刻旧程序还会调
create or replace function biweekly_task_plan(p_create boolean default true)
returns table(act text, project_id uuid, period_start date, target_id text, summary text, due date, task_guid text, old_target_id text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;
create or replace function biweekly_task_check_list() returns table(project_id uuid, period_start date, task_guid text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;
create or replace function biweekly_task_checked(p_project uuid, p_period date, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;
create or replace function biweekly_task_mark(p_project uuid, p_period date, p_act text, p_ok boolean, p_guid text default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
end $$;
delete from event_rule where event = 'biweekly_task_ticked';
drop function if exists h_n_biweekly_task_ticked(object_event);
select pg_temp.fn_cut('cron_hourly_worker()', '''biweeklyTasks'', ''biweeklyTaskCheck'', ');

-- 登记日的群通报只说双周表，不再发
create or replace function group_digest_tick() returns text language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return null;
end $$;

-- 主线、职责：停用两条，没办结的撤销，不记逾期，也不再排面谈；这个完成条件不能再选
update director_task set active = false, overdue = 'none', updated_at = now() where cond in ('thesis_biweekly', 'duty_biweekly') and (active or overdue <> 'none');
update director_task_item i set status = 'cancelled' from director_task t where t.id = i.task_id and t.cond in ('thesis_biweekly', 'duty_biweekly') and i.status in ('open', 'overdue');
create or replace function dtask_recur(p_cond text) returns text language sql immutable as $$
  select case when p_cond = 'thesis_unit' then 'once' when p_cond like 'duty\_%' then 'duty' when p_cond = 'assist_github' then 'post' end
$$;

-- ---------- 二、停滞：不再判定 ----------
create or replace function unit_stall(p_project uuid) returns text language sql stable security definer set search_path = public as $$ select 'active'::text $$;
comment on function unit_stall(uuid) is '停滞已取消（0783），恒为 active；只为旧页面和 MCP 的字段保留';
-- 每天一次：停滞不再判；研究单元任务的核对（到期没投的记一次）原来就挂在这里，照旧
create or replace function unit_stall_tick() returns integer language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  perform unit_task_sweep(null);
  return 0;
end $$;
create or replace function unit_pause_sync() returns integer language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return 0;
end $$;
-- 还停着的（正常没有，0705 起已不暂停）：放开，有 key 的登记一张调额度单，把上限改回来
do $$
declare r record;
begin
  for r in delete from unit_pause returning project_id loop
    if exists (select 1 from secret where owner_kind = 'unit' and owner_id = r.project_id) then
      perform e_api_provision(r.project_id, '停滞已取消，key 上限改回累计额度');
    end if;
  end loop;
end $$;
-- 因停滞送来、还没决定的终止：撤下
update center_decision set status = 'withdrawn', note = '停滞已取消，这一项撤下', decided_at = now() where kind = 'project_end' and ref_code = 'stall' and status = 'open';
select pg_temp.fn_cut(f, '\n  if stall_pause_on\(\)[^\n]*')
from unnest(array['buy_compute(uuid,numeric)', 'buy_compute_real(uuid,numeric)', 'buy_api_quota(uuid,numeric)', 'buy_api_quota_real(uuid,numeric)']) f;

-- ---------- 三、一期的口径：不看双周表 ----------
create or replace function unit_period_parts(p_unit uuid, p_per date)
returns table(biweekly boolean, commits integer, authors text[], seminars integer, discussed boolean, dual boolean, ok boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
return query
  with x as (
    select exists (select 1 from biweekly_report b where b.project_id = p_unit and b.period_start = p_per) as bw,
           (select count(*) from aldine_commit_seen s where s.unit_id = p_unit
              and s.committed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and s.committed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai'))::int as n,
           (select coalesce(array_agg(distinct coalesce(u.name, nullif(btrim(s.author), ''), '—')), '{}') from aldine_commit_seen s left join app_user u on u.id = s.user_id
             where s.unit_id = p_unit and s.committed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and s.committed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai')) as who,
           seminar_held_in(p_per) as sem,
           exists (select 1 from snapshot_pitch k join snapshot s on s.id = k.snapshot_id
                   where s.project_id = p_unit and k.status = 'closed' and k.format in ('oral', 'poster')
                     and k.closed_at >= (p_per::timestamp at time zone 'Asia/Shanghai') and k.closed_at < ((p_per + 14)::timestamp at time zone 'Asia/Shanghai')) as talk,
           p_per >= progress_dual_from() as dual)
  select bw, n, who, sem, talk, dual,
         case when dual then n > 0 and (sem = 0 or talk) else bw or n > 0 end
  from x;
end $$;
-- 每期自查里原来的「登记双周表并展示阶段稿」：同一期起只看阶段稿有没有在会上展示
do $$
declare d text := pg_get_functiondef('daily_check(uuid,date)'::regprocedure); n text;
begin
  if d ~ 'p_period >= progress_dual_from\(\) or' then return; end if;
  n := replace(d, 'not (exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = p_period)',
                  'not ((p_period >= progress_dual_from() or exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = p_period))');
  if n = d then raise exception '0783：daily_check 找不到要改的地方'; end if;
  execute n;
end $$;
do $$
declare d text := pg_get_functiondef('promote_missing(uuid)'::regprocedure);
begin
  if d ~ '研究单元推进' then execute replace(d, '研究单元推进', '稿件修订和研讨会汇报'); end if;
end $$;
update badge_tier set rule = '稿件有修订并在研讨会上汇报的最长连续期数' where code = 'push';

-- ---------- 四、视图 ----------
create or replace view api.biweekly_status as
  select p.id as project_id, p.code as unit_code, p.name as unit_name, p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
         p.owner_id as leader_id, (select name from app_user where id = p.owner_id) as leader_name,
         s.cur as period_start, s.cur + 13 as period_end,
         exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = s.cur) as filled,
         exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = s.cur - 14) as prev_filled,
         false as prev_open, l.period_start as last_period, l.stage as last_stage,
         0 as missed, false as can_fill, false as open, null::date as register_day
  from project p left join project t on t.id = p.parent_id
  cross join lateral (select token_period(app_today()) as cur) s
  left join lateral (select r.period_start, r.stage from biweekly_report r where r.project_id = p.id order by r.period_start desc limit 1) l on true
  where p.layer = 'paper' and p.active and not p.proposed and app_role() is not null;
comment on view api.biweekly_status is '双周表已取消（0783）：只为旧调用保留。missed 恒为 0，can_fill、open 恒为 false，register_day 恒为空；filled 只表示这一期以前登记过';

create or replace view api.research_unit as
select p.id, p.code, p.name,
       p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
       p.owner_id, u.name as owner_name,
       p.unit_status, p.recruiting, p.aldine_main,
       token_period(app_today()) as period_start,
       s.id as snapshot_id, (s.id is not null) as snapshot_in,
       null::boolean as biweekly_in, 0 as biweekly_missed,
       m.venue as milestone_venue, m.cycle as milestone_cycle, m.status as milestone_status, m.relation as milestone_relation,
       (p.owner_id = app_uid() or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null)) as mine,
       m.kind as milestone_kind, m.on_date as milestone_on,
       'active'::text as stall
  from project p
  left join project t on t.id = p.parent_id
  left join app_user u on u.id = p.owner_id
  left join lateral (select x.id from snapshot x where x.project_id = p.id and x.person_id is null and x.period_start = token_period(app_today())
                     order by x.seq desc limit 1) s on true
  left join lateral (select x.venue, x.cycle, x.relation, x.kind, x.on_date,
                            case when x.kind in ('submit', 'review') then y.status
                                 when x.kind = 'reject' then case when x.desk then 'desk_reject' else 'rejected' end
                                 else case x.kind when 'accept' then 'accepted' when 'publish' then 'published' when 'withdraw' then 'withdrawn' else x.kind end end as status
                       from milestone x left join submission y on y.id = x.submission_id
                      where x.project_id = p.id and x.relation = 'self'
                      order by coalesce(x.on_date, y.submitted_on, x.cycle, (x.created_at at time zone 'Asia/Shanghai')::date) desc, milestone_kind_ord(x.kind) desc, x.created_at desc limit 1) m on true
 where p.layer = 'paper' and app_role() is not null
   and (p.active or has_perm('budget.setup') or p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null));
comment on column api.research_unit.biweekly_in is '双周表已取消（0783），恒为空';
comment on column api.research_unit.biweekly_missed is '双周表已取消（0783），恒为 0';
comment on column api.research_unit.stall is '停滞已取消（0783），恒为 active';
comment on view api.unit_status is '停滞已取消（0783），status 恒为 active；只为旧调用保留';

create or replace view api.unit_progress as
  with u as (
    select p.id, p.aldine_project_id, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or app_role() = 'director'
           or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null)
           or exists (select 1 from project t where t.id = p.parent_id and t.owner_id = app_uid()))
  )
  select u.id as project_id, u.per as period_start, progress_dual_from() as dual_from, c.dual, u.aldine_project_id is not null as bound,
         null::boolean as biweekly, c.commits, c.authors, c.seminars, c.discussed, c.ok,
         unit_period_ok(u.id, u.per - 14) as prev_ok, 'active'::text as stall, false as at_risk,
         (select coalesce(array_agg(distinct btrim(s.author)), '{}') from aldine_commit_seen s
           where s.unit_id = u.id and s.user_id is null and s.committed_at >= now() - interval '28 days'
             and nullif(btrim(s.author), '') is not null and btrim(s.author) not in ('Assistant', 'Claude')) as unclaimed,
         (select max(s.committed_at) from aldine_commit_seen s where s.unit_id = u.id) as last_commit_at,
         (select max(coalesce(e.held_on, (k.closed_at at time zone 'Asia/Shanghai')::date)) from snapshot_pitch k join snapshot s on s.id = k.snapshot_id left join attend_event e on e.id = k.meeting_id
           where s.project_id = u.id and k.status = 'closed' and k.format in ('oral', 'poster')) as last_talk_on
  from u cross join lateral unit_period_parts(u.id, u.per) c;
comment on column api.unit_progress.biweekly is '双周表已取消（0783），恒为空';
comment on column api.unit_progress.stall is '停滞已取消（0783），恒为 active';
comment on column api.unit_progress.at_risk is '停滞已取消（0783），恒为 false';

-- 研究单元任务只剩绑定 Aldine、投稿目标、按期投稿；「本期有推进」「停滞提醒」两项和它们的待办去掉
create or replace view api.unit_task as
  with u as (
    select p.*, (p.owner_id = app_uid()) as is_owner, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))
  )
  select u.id as project_id, u.is_owner, x.code, x.label, x.done, x.missed, x.due, x.coins, x.link, x.sort, u.target_venue, u.target_due
  from u cross join lateral (values
    ('aldine', '绑定 Aldine 项目', u.aldine_project_id is not null, false, null::date, coin_rule_amt('unit_aldine', 10), '#/unit/' || u.id, 1),
    ('target', '设定投稿目标', u.target_venue is not null and u.target_due is not null, false, null::date, coin_rule_amt('unit_target', 6), '#/unit/' || u.id, 2),
    ('ontime', '按期投稿', unit_ontime_sub(u.id) is not null,
       u.target_due is not null and u.target_due < app_today() and unit_ontime_sub(u.id) is null,
       u.target_due, coin_rule_amt('unit_ontime', 30), '#/unit/' || u.id || '/outcome', 4)
  ) x(code, label, done, missed, due, coins, link, sort)
  where x.code <> 'ontime' or u.target_due is not null;

create or replace view todo_src_u_unit_task as
with u as (
  select p.id, p.name, p.owner_id, p.aldine_project_id, p.target_venue, p.target_due, coalesce(p.checked_at, p.created_at) as since
  from project p join app_user au on au.id = p.owner_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
)
select u.owner_id as user_id, 'unit_task_aldine'::text as kind, 'unit'::text as obj_kind, u.id as obj_id,
       format('研究单元「%s」绑定 Aldine 项目：阶段稿、录用稿从这个项目交', u.name) as title, '#/unit/' || u.id as link, u.since, null::date as due
from u where u.aldine_project_id is null
union all
select u.owner_id, 'unit_task_target', 'unit', u.id,
       format('研究单元「%s」设定投稿目标：目标会议和投稿截止日', u.name), '#/unit/' || u.id, u.since, null::date
from u where u.target_venue is null or u.target_due is null
union all
select u.owner_id, 'unit_task_ontime', 'unit', u.id,
       format('研究单元「%s」按期投稿：%s，%s 前登记投稿', u.name, u.target_venue, to_char(u.target_due, 'YYYY-MM-DD')), '#/unit/' || u.id || '/outcome', u.since, u.target_due
from u where u.target_venue is not null and u.target_due is not null and u.target_due >= app_today() and unit_ontime_sub(u.id) is null;

create or replace view todo_src_r_unit as
select u.id as user_id, 'unit_key_setup'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
       format('研究单元「%s」已有 API 额度，尚未发放 key，请核对建 key 结果', p.name) as title,
       '#/resource/api'::text as link, funding.since, null::date as due
from project p
join (select project_id, min(bought_at) as since from api_grant where quota > 0 group by project_id) funding on funding.project_id = p.id
join app_user u on u.active and user_perm(u.id, 'secret.manage')
where p.layer = 'paper' and p.active and not p.proposed and p.kind <> 'public' and coalesce(p.unit_status, 'active') = 'active'
  and not exists (select 1 from secret s where s.owner_kind = 'unit' and s.owner_id = p.id)
  and not exists (select 1 from unit_key_off f where f.project_id = p.id)
  and not exists (select 1 from unit_key_op o where o.project_id = p.id and o.status = 'open' and o.op = 'create')
  and not exists (select 1 from unit_key_op o join todo_src_e_key_failed f on f.obj_id = o.id and f.user_id = u.id where o.project_id = p.id and o.op = 'create');
drop function if exists unit_progress(uuid, date);
delete from todo_kind where kind in ('biweekly_open', 'biweekly_late', 'biweekly_task_failed', 'unit_stalled', 'unit_task_progress');

-- 本人各期记录：登记过的照旧记，没登记的为空，不记缺
create or replace view api.period_record as
  with mine as materialized (
    select p.id from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and (p.owner_id = app_uid() or is_on_project(p.id)))
  select d.period_start,
    (select case when count(*) = 0 then null
                 when not old_attend_rules(d.period_start) then case when bool_or(a.status = 'present') then 2 end
                 when bool_and(a.status = 'present') then 2
                 when bool_and(a.status = 'present' or (a.status = 'leave' and a.made_up)) then 1 else 0 end
     from attend_event e left join attend a on a.event_id = e.id and a.user_id = app_uid()
     where e.kind = 'lecture' and e.held_on >= d.period_start and e.held_on <= d.period_start + 13) as lecture,
    (select case when count(*) = 0 then null when bool_or(a.status = 'present') then 2
                 when not old_attend_rules(d.period_start) then null
                 when bool_or(a.status = 'leave' and a.made_up) then 1 else 0 end
     from attend_event e left join attend a on a.event_id = e.id and a.user_id = app_uid()
     where e.kind = 'seminar' and e.held_on >= d.period_start and e.held_on <= d.period_start + 13) as seminar,
    (select case when bool_and(exists (select 1 from biweekly_report b where b.project_id = m.id and b.period_start = d.period_start)) then 2 end from mine m) as biweekly,
    case when exists (select 1 from snapshot s join snapshot_author a on a.snapshot_id = s.id where a.user_id = app_uid() and s.period_start = d.period_start) then 2 else 0 end as snapshot
  from (select token_period(app_today()) - g.g * 14 as period_start from generate_series(0, 5) g(g)) d
  where app_uid() is not null;

-- 成长主线的提醒：去掉「连续两期未登记双周表」（按人的一支 0712 起已停用）
create or replace view api.path_alert as
  with per as (select token_period(app_today()) - 14 as p1, token_period(app_today()) - 28 as p2)
  select 'unit'::text as kind, null::uuid as person_id, p.name as subject, p.id as project_id,
         '连续两期没有向主题研讨会提交报告申请，或提交了未被接收'::text as what
  from project p, per
  where (select (value #>> '{}')::date from path_param where key = 'daily_from') <= per.p2
    and p.layer = 'paper' and p.active and not p.proposed and (has_perm('people.manage') or has_perm('budget.evaluate') or app_role() = 'director')
    and not exists (select 1 from snapshot s join snapshot_pitch x on x.snapshot_id = s.id
                    where s.project_id = p.id and s.period_start in (per.p1, per.p2) and x.status in ('accepted', 'closed'));

-- 任务发币规则：双周表的三条不再列出来；规则和数额留在 coin_task_rule，以前发过的照旧写得出名目
create or replace view api.coin_task_rule as
  select code, label, amount, quarter_cap, streak, unit, sort, (select cap from coin_task_setting) as quarter_total_cap
  from coin_task_rule r
  where app_role() is not null and code not in ('biweekly', 's_biweekly', 'dtask_thesis_biweekly');
comment on column api.unit_key_op.paused_stalled is '停滞已取消（0783），恒为 false';
comment on column api.unit_api_key.paused_stalled is '停滞已取消（0783），恒为 false';

-- ---------- 五、卡片、待办、消息里的几句 ----------
select pg_temp.fn_cut('daily_card_json(uuid,date)', '\n  -- 登记日：每期第一天[^\n]*\n  reg := [^\n]*\n  if reg is not null then\n[^\n]*\n[^\n]*\n[^\n]*双周表登记日[^\n]*\n    end if;\n  end if;');
select pg_temp.fn_cut('todo_t1_home(uuid)', '\n    -- 双周表：登记日当天未登记的[^\n]*\n.*?from api\.biweekly_status s where[^\n]*');
select pg_temp.fn_cut('end_unit(uuid)', '不再登记双周表、交阶段稿', '不再交阶段稿');
select pg_temp.fn_cut('council_parts(timestamptz,jsonb)', '双周表与阶段稿缺交通报', '阶段稿缺交通报');
select pg_temp.fn_cut('council_part3_lines(jsonb)', '双周表与阶段稿缺交通报', '阶段稿缺交通报');
create or replace function council_register_miss()
returns table(project_id uuid, code text, name text, report_period date, snapshot_period date, no_report boolean, no_snapshot boolean, line text)
language sql stable security definer set search_path = public as $$
  with k as (select token_period(app_today()) - 14 as s, coalesce((select (value #>> '{}')::date from path_param where key = 'snapshot_notice_from'), date '2026-12-07') as snap_d)
  select p.id, p.code, p.name, null::date, k.s, false, true,
    format('%s %s（%s，%s）：%s 一期未交阶段稿', p.code, p.name, coalesce(o.name, '—'), coalesce(po.name, '—'), to_char(k.s, 'MM-DD'))
  from project p cross join k
  left join app_user o on o.id = p.owner_id
  left join project t on t.id = p.parent_id left join app_user po on po.id = t.owner_id
  where p.layer = 'paper' and p.active and not p.proposed and k.s >= k.snap_d
    and not exists (select 1 from snapshot x where x.project_id = p.id and x.period_start = k.s)
  order by p.code
$$;

-- ---------- 六、不再用的 ----------
drop trigger if exists stall_resume on biweekly_report;
drop function if exists trg_stall_resume();
drop function if exists stall_motions(uuid, text);
drop function if exists unit_stall_risk(uuid);
drop function if exists unit_stall_run(uuid, date);
drop function if exists unit_stall_since(uuid);
drop function if exists stall_from();
drop function if exists stall_pause_on();
-- 规则参数从设置页去掉（path_param 里存过的值不删）
delete from rule_param_def where key in ('stall_periods', 'stall_from', 'stall_pause_on', 'duty_biweekly_on', 'progress_dual_from');
delete from feedback_route where page = 'biweekly';
update course set name = replace(name, '、双周表', '') where name like '%、双周表%';
