-- 0646 联席会议第 16 号决议（2026-12-17 通过）的职责，由正则按主线任务的办法下达（director_task / director_task_item）
--   一、每种职责一条 director_task（code 以 duty_ 开头），各有开关 duty_<名>_on，默认关，中心负责人逐项打开；
--       主线任务的总开关 director_task_on 同样要开着。下达只看截止在以后的，不补发以前的。
--   二、对象：按身份（高一级身份同时担低一级的职责，Director 不下）；秘书岗的职责下给有秘书岗权限（budget.evaluate）、不是中心负责人的人。
--       长期不在岗标记的不下。职责的条目进本人「等你」、到期未完成的记逾期，按 0645 的学期计次办理；岗位职责（秘书岗）不算身份，
--       同一学期满 duty_post_removal_count 次提出免去岗位的议题。助理岗照旧按 12-10 的轮转规则，不另下条目。
--   三、完成：能从正则已有记录判定的自动判定（见每条的 auto）；没有记录可判的，由中心负责人确认完成（manual），进中心负责人的待办。
--       人工确认的，到期中心负责人还没确认的不算本人逾期，条目留着、继续在「职责待确认」提醒；中心负责人标「未完成」后才记逾期。
--   四、数值都是规则参数，取第 16 号决议草案的数：按时投票 2 名义币（任务发币规则 duty_vote），PI 每学年新带学生 1 名、新项目 1 项等。
-- 学期按 0645（council_term）；学年为 9 月 1 日至次年 8 月 31 日；预算期为中心季度（center_quarter）；期为双周（token_period）。
-- 指南：已同步（web/src/guide.tsx「主线任务」一条；docs/manual 的 member、director 两册）

alter table director_task add column if not exists min_rank text check (min_rank in ('intern','assistant','researcher','rising_star','pi'));
alter table director_task add column if not exists manual boolean not null default false;
alter table director_task add column if not exists on_key text;
alter table director_task add column if not exists auto_src text;
alter table director_task_item add column if not exists obj_id uuid;
alter table director_task_item add column if not exists confirmed_by uuid references app_user(id);
alter table director_task_item add column if not exists confirmed_at timestamptz;
alter table director_task_item add column if not exists not_done_at timestamptz;

create or replace function dtask_recur(p_cond text) returns text language sql immutable as $$
  select case when p_cond = 'thesis_unit' then 'once' when p_cond = 'thesis_biweekly' then 'period' when p_cond like 'duty\_%' then 'duty' end
$$;
-- 逾期以后还能做完的（留在待办、记 overdue）；做不了的（按期、按场次）记 missed
create or replace function dtask_keep_late(p_cond text) returns boolean language sql immutable as $$
  select p_cond in ('thesis_unit', 'duty_open', 'duty_unit_consent', 'duty_group', 'duty_ra_check', 'duty_topic_budget', 'duty_outcome', 'duty_funds', 'duty_pi_project',
                    'duty_sec_progress', 'duty_sec_minutes', 'duty_sec_finmeet', 'duty_sec_parallel', 'duty_sec_outcome', 'duty_sec_motion_move')
$$;
create or replace function bj0(p_day date) returns timestamptz language sql immutable as $$ select p_day::timestamp at time zone 'Asia/Shanghai' $$;
create or replace function duty_year(p_day date) returns int language sql immutable as
$$ select case when extract(month from p_day) >= 9 then extract(year from p_day)::int else extract(year from p_day)::int - 1 end $$;
create or replace function duty_num(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path = public as
$$ select coalesce(d_param_num(p_key, p_default), p_default) $$;

-- ---------- 一、职责 ----------
-- 名、对象（min_rank 或 post）、周期、完成的判定来源
drop table if exists pg_temp._duty;
create temp table _duty (code text, title text, min_rank text, post text, manual boolean, src text, detail text, coin text, sort int);
insert into _duty values
  ('duty_open', '加入后第一期内提交开题稿', 'intern', null, false, '成长主线「开题」的认定记录（path_done ri-open）',
   '加入中心后第一期内写出开题稿，在会上展示并接受质疑。截止为加入那一期之后再过 {duty_open_periods} 期的登记日 0 时（北京时间）。', null, 1),
  ('duty_edit', '本期在研究单元阶段稿中有本人改动', 'intern', null, false, '研究单元本期快照的改动成员（snapshot_author）',
   '所在研究单元本期的阶段稿（快照）中写明有本人的改动。每期一条，截止为下一期登记日 0 时。', null, 2),
  ('duty_biweekly', '负责的研究单元在登记日登记双周表', 'assistant', null, false, '双周表（biweekly_report）',
   '本人负责的研究单元每期登记日登记双周表，当天 24:00 截止。毕业论文研究单元已由主线任务下达的，不重复下。', null, 3),
  ('duty_stage', '负责的研究单元本期提交阶段稿', 'assistant', null, false, '研究单元本期快照（snapshot）',
   '本人负责的研究单元每期提交一次阶段稿（快照），截止为下一期登记日 0 时。', null, 4),
  ('duty_present', '本学期至少报告一次', 'assistant', null, false, '周日讲座、训练课程的报告人（meeting_session / attend_event 的 speaker_id）',
   '每学期至少在周日讲座或训练课程上报告 {duty_present_min} 次，学期末截止。', null, 5),
  ('duty_has_unit', '本学期有进行中的研究单元', 'assistant', null, false, '本人负责的进行中的研究单元（project）',
   '本学期内负责至少一个进行中的研究单元，学期末截止。', null, 6),
  ('duty_vote', '联席会议表决按时投票', 'researcher', null, false, '表决记录（motion_vote），弃权也算',
   '有表决权的每次表决都投票，弃权也算，表决截止时为止。按时投票计名义币（任务发币规则「职责：联席会议按时投票」）。提前结束的表决，没投的不算逾期。', 'duty_vote', 7),
  ('duty_unit_consent', '所挂课题的研究单元申请在登记日办理', 'researcher', null, false, '研究单元申请的同意或退回（project.parent_ok_at、return_note）',
   '本人负责的课题之下有研究单元申请的，在登记日当天（24:00 前）同意或退回。', null, 8),
  ('duty_group', '进展小组意见按时出具', 'researcher', null, false, '学期考核进展小组的签署（term_reviewer.signed_at）',
   '被指定为进展小组成员的，自学期考核发起起 {duty_group_days} 天内审阅并签署意见。', null, 9),
  ('duty_ra_check', 'RA 考核按时认定', 'researcher', null, false, 'RA 考核的认定结论（assessment_examiner）',
   '担任 RA 考核认定人的，在小任务截止后 {duty_ra_days} 天内给出认定结论（没写截止的，自加入认定起 14 天）。', null, 10),
  ('duty_seminar_host', '研讨会组织者按时接收、安排、主持', 'researcher', null, false, '研讨会场次的举办（meeting_session.status = done）',
   '担任主题研讨会组织者的，每场在举办当天办完：接收报告、排好议程、按时开会并散会。取消的场次不算。', null, 11),
  ('duty_unit_student', '负责的研究单元中有学生', 'researcher', null, false, '研究单元名单（project_member）与人员档案类别（博士、硕士研究生）',
   '本学期内本人负责的研究单元或本人课题之下的研究单元，至少一个的名单中有博士或硕士研究生，学期末截止。', null, 12),
  ('duty_topic_budget', '课题预算与本预算期复盘', 'researcher', null, true, null,
   '负责课题的，按预算期编报预算并完成复盘。正则没有可判定的记录，由中心负责人确认完成。', null, 13),
  ('duty_outcome', '成果在正则登记并经核对', 'rising_star', null, true, null,
   '本学期取得的成果在正则登记并经核对。正则无从知道未登记的成果，由中心负责人确认完成。', null, 14),
  ('duty_funds', '经费按预算行使用，本预算期复盘', 'rising_star', null, true, null,
   '经费按预算行使用，每个预算期复盘。由中心负责人确认完成。', null, 15),
  ('duty_pi_student', '本学年新带来学生', 'pi', null, false, '加入推荐（admission，本人推荐、已接收）',
   '每学年（9 月 1 日至次年 8 月 31 日）至少带来 {duty_pi_students} 名新学生：本人推荐、已接收加入中心。', null, 16),
  ('duty_pi_project', '本学年新增项目', 'pi', null, true, null,
   '每学年至少新增 {duty_pi_projects} 项项目（新经费或对外合作）。正则没有可判定的记录，由中心负责人确认完成。', null, 17),
  ('duty_sec_progress', '会前填写决议执行进度', null, 'secretary', true, null,
   '每次联席会议开始前填好决议执行进度。各项决议是否都已填写，由中心负责人确认完成。', null, 21),
  ('duty_sec_hold', '联席会议按时开会、表决、散会', null, 'secretary', false, '联席会议场次已举办（meeting_session.status = done）',
   '每次联席会议在当天按时开会、主持表决、散会。取消的场次不算。', null, 22),
  ('duty_sec_minutes', '联席会议纪要 24 小时内发出', null, 'secretary', false, '会议纪要（meeting_minutes）',
   '联席会议散会后 {duty_minutes_hours} 小时内在正则登记纪要。', null, 23),
  ('duty_sec_finmeet', '财务人事会议纪要按时登记', null, 'secretary', false, '财务人事会议的纪要（meeting_minutes）',
   '财务人事会议散会后 {duty_minutes_hours} 小时内在正则登记纪要（交办事项在纪要中写明）。', null, 24),
  ('duty_sec_parallel', '平行投稿报备按时登记', null, 'secretary', false, '平行投稿报备的受理（parallel_report.decided_at）',
   '平行投稿报备提交后 {duty_parallel_days} 天内受理或退回。', null, 25),
  ('duty_sec_outcome', '成果等级按时核对', null, 'secretary', false, '成果核对（outcome.checked_at）',
   '成果提交后 {duty_outcome_days} 天内核对等级。', null, 26),
  ('duty_sec_motion_move', '会议取消时转附议的议题', null, 'secretary', true, null,
   '联席会议取消的，两天内把已附议的议题转到下一次会议或在线表决。正则没有可判定的记录，由中心负责人确认完成。', null, 27);

insert into director_task (code, title, detail, assigner_id, kinds, cond, coin_code, overdue, active, min_rank, post, manual, on_key, auto_src)
select d.code, d.title, d.detail, (select id from app_user where role = 'director' and active order by created_at limit 1), '{}'::text[], d.code, d.coin,
       case when d.post is null then 'meet' else 'none' end, true, d.min_rank, d.post, d.manual, d.code || '_on', d.src
from _duty d where not exists (select 1 from director_task t where t.code = d.code);

insert into path_param (key, value) select d.code || '_on', 'false'::jsonb from _duty d on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort)
select d.code || '_on', '职责', d.title || case when d.post = 'secretary' then '（秘书岗）' else '（' || initcap(replace(d.min_rank, '_', ' ')) || ' 起）' end,
       'bool', null, null, false, 'false',
       '第 16 号决议的职责，打开后由正则下达；' || case when d.manual then '完成由中心负责人确认' else '完成按' || d.src || '自动判定' end, 100 + d.sort
from _duty d on conflict (key) do nothing;
drop table _duty;
insert into path_param (key, value) values ('duty_open_periods', '1'), ('duty_present_min', '1'), ('duty_group_days', '14'), ('duty_ra_days', '7'),
  ('duty_minutes_hours', '24'), ('duty_parallel_days', '3'), ('duty_outcome_days', '7'), ('duty_pi_students', '1'), ('duty_pi_projects', '1'), ('duty_ahead_days', '14')
on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('duty_open_periods', '职责', '开题稿：加入后几期内', 'number', 1, 6, true, '1', '截止为加入那一期之后再过这么多期的登记日 0 时', 140),
  ('duty_present_min', '职责', '每学期至少报告几次', 'number', 1, 10, true, '1', 'Assistant 起，周日讲座或训练课程', 141),
  ('duty_group_days', '职责', '进展小组出具意见（天）', 'number', 1, 60, true, '14', '自学期考核发起起', 142),
  ('duty_ra_days', '职责', 'RA 考核认定（天）', 'number', 1, 60, true, '7', '小任务截止之后', 143),
  ('duty_minutes_hours', '职责', '会议纪要（小时）', 'number', 1, 168, true, '24', '散会之后', 144),
  ('duty_parallel_days', '职责', '平行投稿报备受理（天）', 'number', 1, 30, true, '3', '提交之后', 145),
  ('duty_outcome_days', '职责', '成果等级核对（天）', 'number', 1, 60, true, '7', '提交之后', 146),
  ('duty_pi_students', '职责', 'PI 每学年新带学生（名）', 'number', 1, 10, true, '1', '本人推荐、已接收', 147),
  ('duty_pi_projects', '职责', 'PI 每学年新增项目（项）', 'number', 1, 10, true, '1', '新经费或对外合作，中心负责人确认', 148),
  ('duty_ahead_days', '职责', '按场次的职责提前几天下达', 'number', 1, 30, true, '14', '联席会议、研讨会场次', 149)
on conflict (key) do nothing;
insert into coin_task_rule (code, label, amount, quarter_cap, sort) values ('duty_vote', '职责：联席会议按时投票', 2, null, 41) on conflict (code) do nothing;

-- ---------- 二、下达 ----------
-- 能下给此人：账号、档案在岗，不是中心负责人，没有长期不在岗标记
create or replace function duty_can(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u join person p on p.user_id = u.id where u.id = p_user and u.active and u.role <> 'director'
                   and p.status in ('active', 'offroll') and p.away_since is null and p.rank <> 'director')
$$;
create or replace function duty_secretary(p_user uuid) returns boolean language sql stable security definer set search_path = public as
$$ select duty_can(p_user) and user_perm(p_user, 'budget.evaluate') $$;
create or replace function duty_put(p_task uuid, p_key text, p_user uuid, p_project uuid, p_obj uuid, p_period date, p_due timestamptz) returns int
language plpgsql security definer set search_path = public as $$
declare k int;
begin
  if p_due is null or p_due <= app_now() or not duty_can(p_user) then return 0; end if;
  insert into director_task_item (task_id, key, user_id, project_id, obj_id, period_start, due_at)
  values (p_task, p_key, p_user, p_project, p_obj, p_period, p_due) on conflict (task_id, key) do nothing;
  get diagnostics k = row_count;
  return k;
end $$;
revoke execute on function duty_can(uuid), duty_secretary(uuid), duty_put(uuid, text, uuid, uuid, uuid, date, timestamptz) from public;

create or replace function duty_issue() returns int language plpgsql security definer set search_path = public as $$
declare tk director_task; r record; n int := 0; td date := app_today(); cur date := token_period(app_today()); tm text := dtask_term(app_now());
  tend timestamptz := bj0(upper(term_bounds(dtask_term(app_now())))); ay int := duty_year(app_today()); qend timestamptz := bj0(coin_quarter_end(app_today()) + 1);
  ahead int := duty_num('duty_ahead_days', 14)::int; boss uuid;
begin
  select id into boss from app_user where active and role = 'director' order by created_at limit 1;
  update director_task set assigner_id = boss where code like 'duty\_%' and assigner_id is null and boss is not null;
  for tk in select * from director_task where code like 'duty\_%' and active and d_param_bool(on_key, false) order by code loop
    -- 按人（身份）
    if tk.min_rank is not null and tk.code in ('duty_present', 'duty_has_unit', 'duty_unit_student', 'duty_outcome') then
      for r in select u.id from app_user u where duty_can(u.id) and user_rank_at_least(u.id, tk.min_rank) loop
        n := n + duty_put(tk.id, r.id || ':' || tm, r.id, null, null, null, tend);
      end loop;
    elsif tk.code in ('duty_topic_budget', 'duty_funds') then
      for r in select u.id from app_user u where duty_can(u.id) and user_rank_at_least(u.id, tk.min_rank)
                 and (tk.code <> 'duty_topic_budget' or exists (select 1 from project t where t.owner_id = u.id and t.layer = 'big' and t.active and not t.proposed)) loop
        n := n + duty_put(tk.id, r.id || ':' || center_quarter(td), r.id, null, null, null, qend);
      end loop;
    elsif tk.code in ('duty_pi_student', 'duty_pi_project') then
      for r in select u.id from app_user u where duty_can(u.id) and user_rank_at_least(u.id, 'pi') loop
        n := n + duty_put(tk.id, r.id || ':' || ay, r.id, null, null, null, bj0(make_date(ay + 1, 9, 1)));
      end loop;
    elsif tk.code = 'duty_open' then
      for r in select p.user_id, p.id, p.joined_on from person p where p.user_id is not null and p.joined_on is not null
                 and not exists (select 1 from path_done d where d.person_id = p.id and d.task_code = 'ri-open') loop
        n := n + duty_put(tk.id, r.user_id::text, r.user_id, null, r.id, null, bj0(token_period(r.joined_on) + 14 * (1 + duty_num('duty_open_periods', 1)::int)));
      end loop;
    elsif tk.code = 'duty_edit' then
      for r in select u.id from app_user u where duty_can(u.id) and exists (select 1 from project q where q.layer = 'paper' and q.active and not q.proposed
                 and (q.owner_id = u.id or exists (select 1 from project_member m where m.project_id = q.id and m.user_id = u.id and m.left_on is null))) loop
        n := n + duty_put(tk.id, r.id || ':' || cur, r.id, null, null, cur, bj0(cur + 14));
      end loop;
    elsif tk.code in ('duty_biweekly', 'duty_stage') then
      if tk.code = 'duty_stage' or td = cur then
        for r in select p.id, p.owner_id from project p where p.layer = 'paper' and p.active and not p.proposed and biweekly_from(p.id) <= cur
                   and user_rank_at_least(p.owner_id, 'assistant')
                   and not (tk.code = 'duty_biweekly' and p.thesis and exists (select 1 from director_task x where x.code = 'thesis_biweekly' and x.active) and d_param_bool('director_task_on', false)) loop
          n := n + duty_put(tk.id, r.id || ':' || cur, r.owner_id, r.id, null, cur, case when tk.code = 'duty_biweekly' then bj0(cur + 1) else bj0(cur + 14) end);
        end loop;
      end if;
    elsif tk.code = 'duty_vote' then
      for r in select m.id, m.round, m.vote_until, u.id as uid from motion m cross join app_user u
               where m.status = 'voting' and m.vote_until > app_now() and duty_can(u.id) and user_rank_at_least(u.id, 'researcher') and motion_can_vote(m.id, u.id) loop
        n := n + duty_put(tk.id, r.id || ':' || r.round || ':' || r.uid, r.uid, null, r.id, null, r.vote_until);
      end loop;
    elsif tk.code = 'duty_unit_consent' then
      for r in select p.id, p.applied_at, t.owner_id from project p join project t on t.id = p.parent_id
               where p.layer = 'paper' and p.proposed and p.active and p.applied_at is not null and p.parent_ok_at is null and p.return_note is null
                 and t.owner_id is distinct from p.owner_id and user_rank_at_least(t.owner_id, 'researcher') loop
        n := n + duty_put(tk.id, r.id || ':' || extract(epoch from r.applied_at)::bigint, r.owner_id, r.id, r.id, null,
          bj0(case when token_period((r.applied_at at time zone 'Asia/Shanghai')::date) = (r.applied_at at time zone 'Asia/Shanghai')::date
                   then (r.applied_at at time zone 'Asia/Shanghai')::date else token_period((r.applied_at at time zone 'Asia/Shanghai')::date) + 14 end + 1));
      end loop;
    elsif tk.code = 'duty_group' then
      for r in select t.id, t.created_at, x.user_id from term_review t join term_reviewer x on x.review_id = t.id
               where t.track = 'group' and t.status in ('open', 'voting') and x.signed_at is null and user_rank_at_least(x.user_id, 'researcher') loop
        n := n + duty_put(tk.id, r.id || ':' || r.user_id, r.user_id, null, r.id, null, r.created_at + make_interval(days => duty_num('duty_group_days', 14)::int));
      end loop;
    elsif tk.code = 'duty_ra_check' then
      for r in select a.id, a.task_due, e.user_id, e.joined_at from assessment a join assessment_examiner e on e.assessment_id = a.id
               where a.kind = 'ra' and a.status in ('applied', 'examining') and e.decided_at is null loop
        n := n + duty_put(tk.id, r.id || ':' || r.user_id, r.user_id, null, r.id, null,
          coalesce(bj0(r.task_due + duty_num('duty_ra_days', 7)::int), r.joined_at + interval '14 days'));
      end loop;
    elsif tk.code = 'duty_seminar_host' then
      for r in select s.id, s.held_on, o.user_id from meeting_session s join seminar_organizer o on o.seminar = s.seminar
               where s.kind = 'seminar' and s.status in ('scheduled', 'open') and s.held_on between td and td + ahead loop
        n := n + duty_put(tk.id, r.id || ':' || r.user_id, r.user_id, null, r.id, null, bj0(r.held_on + 1));
      end loop;
    elsif tk.post = 'secretary' then
      for r in select x.id, x.due, u.id as uid from app_user u cross join lateral (
                 select s.id, case tk.code when 'duty_sec_progress' then s.starts_at else bj0(s.held_on + 1) end as due from meeting_session s
                   where tk.code in ('duty_sec_progress', 'duty_sec_hold') and s.kind = 'council' and s.status in ('scheduled', 'open') and s.held_on between td and td + ahead
                 union all
                 select s.id, bj0(s.held_on + 2) from meeting_session s where tk.code = 'duty_sec_motion_move' and s.kind = 'council' and s.status = 'cancelled' and s.held_on >= td - 2
                 union all
                 select e.id, e.ended_at + make_interval(hours => duty_num('duty_minutes_hours', 24)::int) from attend_event e
                   where ((tk.code = 'duty_sec_minutes' and e.kind = 'council') or (tk.code = 'duty_sec_finmeet' and e.kind = 'finance')) and e.ended_at is not null
                 union all
                 select p.id, p.submitted_at + make_interval(days => duty_num('duty_parallel_days', 3)::int) from parallel_report p where tk.code = 'duty_sec_parallel' and p.status = 'pending'
                 union all
                 select o.id, o.submitted_at + make_interval(days => duty_num('duty_outcome_days', 7)::int) from outcome o
                   where tk.code = 'duty_sec_outcome' and o.checked_at is null and not o.rejected and o.withdrawn_at is null) x
               where duty_secretary(u.id) loop
        n := n + duty_put(tk.id, r.id || ':' || r.uid, r.uid, null, r.id, null, r.due);
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function duty_issue() from public;

-- ---------- 三、完成与是否仍成立 ----------
-- 返回完成的时刻；没完成为空。人工确认的看 confirmed_at
create or replace function dtask_item_done(p_item uuid) returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare i director_task_item; t director_task; tb daterange; ay int;
begin
  select * into i from director_task_item where id = p_item;
  if not found then return null; end if;
  select * into t from director_task where id = i.task_id;
  if t.code is null or t.code not like 'duty\_%' then return dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start); end if;
  if t.manual then return i.confirmed_at; end if;
  if t.code = 'duty_present' then tb := term_bounds(split_part(i.key, ':', 2)); end if;
  return case t.code
    when 'duty_open' then (select bj0(d.done_on) from path_done d where d.person_id = i.obj_id and d.task_code = 'ri-open')
    when 'duty_edit' then (select min(s.submitted_at) from snapshot s join snapshot_author a on a.snapshot_id = s.id where a.user_id = i.user_id and s.period_start = i.period_start)
    when 'duty_biweekly' then (select min(r.submitted_at) from biweekly_report r where r.project_id = i.project_id and r.period_start = i.period_start)
    when 'duty_stage' then (select min(s.submitted_at) from snapshot s where s.project_id = i.project_id and s.period_start = i.period_start)
    when 'duty_present' then (select case when count(*) >= duty_num('duty_present_min', 1) then bj0(max(x.d)) end from (
        select s.held_on as d from meeting_session s where s.speaker_id = i.user_id and s.status = 'done' and (s.kind = 'lecture' or s.course is not null) and s.held_on <@ tb
        union select e.held_on from attend_event e where e.speaker_id = i.user_id and (e.kind in ('lecture', 'training') or e.course is not null) and e.held_on <@ tb and e.held_on <= app_today()) x)
    when 'duty_has_unit' then case when exists (select 1 from project q where q.owner_id = i.user_id and q.layer = 'paper' and q.active and not q.proposed) then app_now() end
    when 'duty_unit_student' then case when exists (select 1 from project q join project_member m on m.project_id = q.id and m.left_on is null join person pp on pp.id = m.person_id
        where q.layer = 'paper' and q.active and not q.proposed and (q.owner_id = i.user_id or exists (select 1 from project tt where tt.id = q.parent_id and tt.owner_id = i.user_id))
          and pp.kind in ('phd', 'master') and pp.user_id is distinct from i.user_id) then app_now() end
    when 'duty_vote' then (select v.at from motion_vote v where v.motion_id = i.obj_id and v.user_id = i.user_id and v.round = split_part(i.key, ':', 2)::int)
    when 'duty_unit_consent' then (select case when p.parent_ok_at is not null then p.parent_ok_at when p.return_note is not null or not p.proposed then app_now() end from project p where p.id = i.obj_id)
    when 'duty_group' then (select x.signed_at from term_reviewer x where x.review_id = i.obj_id and x.user_id = i.user_id)
    when 'duty_ra_check' then (select e.decided_at from assessment_examiner e where e.assessment_id = i.obj_id and e.user_id = i.user_id)
    when 'duty_seminar_host' then (select case when s.status = 'done' then coalesce((select e.ended_at from attend_event e where e.id = s.event_id), app_now()) end from meeting_session s where s.id = i.obj_id)
    when 'duty_pi_student' then (select case when count(*) >= duty_num('duty_pi_students', 1) then max(a.decided_at) end from admission a
        where a.recommender = i.user_id and a.status = 'admitted' and a.decided_at >= bj0(make_date(split_part(i.key, ':', 2)::int, 9, 1)))
    when 'duty_sec_hold' then (select case when s.status = 'done' then coalesce((select e.ended_at from attend_event e where e.id = s.event_id), app_now()) end from meeting_session s where s.id = i.obj_id)
    when 'duty_sec_minutes' then (select m.updated_at from meeting_minutes m where m.event_id = i.obj_id and (m.link is not null or m.body is not null))
    when 'duty_sec_finmeet' then (select m.updated_at from meeting_minutes m where m.event_id = i.obj_id and (m.link is not null or m.body is not null))
    when 'duty_sec_parallel' then (select case when p.status in ('accepted', 'returned') then coalesce(p.decided_at, app_now()) end from parallel_report p where p.id = i.obj_id)
    when 'duty_sec_outcome' then (select coalesce(o.checked_at, case when o.rejected then app_now() end) from outcome o where o.id = i.obj_id)
  end;
end $$;
revoke execute on function dtask_item_done(uuid) from public;
grant execute on function dtask_item_done(uuid) to app_api;

-- 不再成立的（撤销，不算逾期）
create or replace function dtask_item_valid(p_item uuid) returns boolean language plpgsql stable security definer set search_path = public as $$
declare i director_task_item; t director_task;
begin
  select * into i from director_task_item where id = p_item;
  if not found then return false; end if;
  select * into t from director_task where id = i.task_id;
  if t.code is null or t.code not like 'duty\_%' then return dtask_valid(t.cond, i.user_id, i.project_id); end if;
  if not exists (select 1 from app_user where id = i.user_id and active) then return false; end if;
  return case t.code
    when 'duty_biweekly' then exists (select 1 from project p where p.id = i.project_id and p.active and p.owner_id = i.user_id)
    when 'duty_stage' then exists (select 1 from project p where p.id = i.project_id and p.active and p.owner_id = i.user_id)
    -- 提前结束的表决、本人回避或成为表决对象的，不算
    when 'duty_vote' then motion_can_vote(i.obj_id, i.user_id) and exists (select 1 from motion m where m.id = i.obj_id
        and ((m.status = 'voting' and m.round = split_part(i.key, ':', 2)::int) or (m.decided_at is not null and m.decided_at >= i.due_at)))
    when 'duty_unit_consent' then exists (select 1 from project p where p.id = i.obj_id and p.active)
    when 'duty_group' then exists (select 1 from term_reviewer x where x.review_id = i.obj_id and x.user_id = i.user_id)
    when 'duty_ra_check' then exists (select 1 from assessment a join assessment_examiner e on e.assessment_id = a.id where a.id = i.obj_id and e.user_id = i.user_id and a.status <> 'withdrawn')
    when 'duty_seminar_host' then exists (select 1 from meeting_session s where s.id = i.obj_id and s.status <> 'cancelled')
    when 'duty_sec_hold' then exists (select 1 from meeting_session s where s.id = i.obj_id and s.status <> 'cancelled')
    when 'duty_sec_parallel' then exists (select 1 from parallel_report p where p.id = i.obj_id and p.status <> 'withdrawn')
    when 'duty_sec_outcome' then exists (select 1 from outcome o where o.id = i.obj_id and o.withdrawn_at is null)
    else true end;
end $$;
revoke execute on function dtask_item_valid(uuid) from public;

-- 人工确认：中心负责人确认完成（p_done = true），或在截止之后标为未完成（p_done = false，下一次判定时记逾期、按学期计次）。确认或标未完成之前，条目一直留在待确认
create or replace function dtask_confirm(p_item uuid, p_done boolean) returns void language plpgsql security definer set search_path = public as $$
declare i director_task_item; t director_task;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人确认' using errcode = '42501'; end if;
  select * into i from director_task_item where id = p_item for update;
  if not found then raise exception '条目不存在'; end if;
  select * into t from director_task where id = i.task_id;
  if not t.manual then raise exception '这一项由正则按记录判定，不需确认'; end if;
  if i.status not in ('open', 'overdue') then raise exception '这一条已办结'; end if;
  if coalesce(p_done, false) then
    update director_task_item set confirmed_at = app_now(), confirmed_by = app_uid(), not_done_at = null where id = p_item;
  else
    if app_now() <= i.due_at then raise exception '截止之后才能标为未完成'; end if;
    update director_task_item set not_done_at = app_now(), confirmed_by = app_uid(), confirmed_at = null where id = p_item;
  end if;
end $$;
select expose('dtask_confirm(uuid, boolean)');
-- ---------- 四、director_task_tick（0615）：下达跳过长期不在岗的；加下达职责；完成和是否成立按条目判定（职责、人工确认）
create or replace function director_task_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; tk director_task; it record; cur date := token_period(app_today()); due timestamptz; done timestamptz; amt numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not d_param_bool('director_task_on', false) then return 0; end if;
  -- 一、下达
  for tk in select * from director_task where active and (starts_on is null or starts_on <= app_today()) loop
    if dtask_recur(tk.cond) = 'once' then
      if tk.due_at is not null and tk.due_at > app_now() then
        insert into director_task_item (task_id, key, user_id, due_at)
        select tk.id, u.id::text, u.id, tk.due_at from app_user u
        where u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active') and not dtask_away(u.id)
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    elsif dtask_recur(tk.cond) = 'period' and app_today() = cur then
      due := (cur + 1)::timestamp at time zone 'Asia/Shanghai';
      if app_now() < due then
        insert into director_task_item (task_id, key, user_id, project_id, period_start, due_at)
        select tk.id, p.id || ':' || cur, p.owner_id, p.id, cur, due from project p join app_user u on u.id = p.owner_id
        where p.layer = 'paper' and p.thesis and p.active and not p.proposed and biweekly_from(p.id) <= cur
          and u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active') and not dtask_away(u.id)
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    end if;
  end loop;
  n := n + duty_issue();
  -- 二、判定完成；不再成立的撤销；到期没做完的记逾期（记逾期的事件上挂着 0645 的按学期计次）
  for it in select i.*, t.cond, t.coin_code, t.title, t.code, t.manual from director_task_item i join director_task t on t.id = i.task_id where i.status in ('open', 'overdue') loop
    done := dtask_item_done(it.id);
    if done is not null then
      amt := 0;
      if it.status = 'open' and done <= it.due_at and it.coin_code is not null then
        amt := coin_task_give(it.user_id, it.coin_code, 'dtask:' || it.id, coin_rule_amt(it.coin_code, 0), case when it.code like 'duty\_%' then '职责：' else '主线任务：' end || it.title);
      end if;
      update director_task_item set status = 'done', done_at = done, coins = amt where id = it.id;
      n := n + 1;
    elsif not dtask_item_valid(it.id) then
      update director_task_item set status = 'cancelled' where id = it.id;
      n := n + 1;
    -- 人工确认的：到期没确认的留着等确认，不记逾期；中心负责人标了未完成才记（记为 missed）
    elsif it.status = 'open' and app_now() > it.due_at and (not coalesce(it.manual, false) or it.not_done_at is not null) then
      update director_task_item set status = case when not coalesce(it.manual, false) and dtask_keep_late(it.cond) then 'overdue' else 'missed' end, overdue_at = app_now() where id = it.id;
      perform emit_event('director_task_item', it.id, 'overdue', 'open', case when not coalesce(it.manual, false) and dtask_keep_late(it.cond) then 'overdue' else 'missed' end,
        jsonb_build_object('task', it.task_id, 'user_id', it.user_id, 'due', it.due_at));
      n := n + 1;
    end if;
  end loop;
  -- 三、逾期的排面谈（0615，开关 dmeet_on）
  n := n + dmeet_pending();
  return n;
end $$;
revoke execute on function director_task_tick() from public;


-- ---------- 五、页面 ----------
-- 任务：末尾加按学期计的开关、职责的对象、人工确认、开关键、判定来源、此项开关
create or replace view api.director_task as
  select t.id, t.code, t.title, t.detail, t.assigner_id, a.name as assigner_name, t.kinds, t.cond, dtask_recur(t.cond) as recur, dtask_cond_label(t.cond) as cond_label,
         t.starts_on, t.due_at, t.coin_code, coin_rule_amt(t.coin_code, 0) as coins, t.overdue, t.active, d_param_bool('director_task_on', false) as switch_on,
         (select count(*)::int from director_task_item i where i.task_id = t.id) as n_items,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status = 'done') as n_done,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status in ('overdue', 'missed')) as n_late,
         d_param_bool('dtask_down_on', false) as down_on,
         t.min_rank, t.post, t.manual, t.on_key, t.auto_src, case when t.on_key is not null then d_param_bool(t.on_key, false) end as duty_on
  from director_task t left join app_user a on a.id = t.assigner_id
  where app_uid() is not null and (t.active or app_role() = 'director');
-- 条目：末尾加按学期计的第几次和办理、职责标记、人工确认
create or replace view api.director_task_item as
  select i.id, i.task_id, t.title, t.cond, i.user_id, u.name as user_name, u.kind as user_kind, i.project_id, p.name as project_name, i.period_start, i.due_at,
         case when i.status in ('open', 'overdue') and dtask_item_done(i.id) is not null then 'done' else i.status end as status,
         coalesce(i.done_at, case when i.status in ('open', 'overdue') then dtask_item_done(i.id) end) as done_at,
         i.overdue_at, i.coins, i.issued_at,
         l.seq as late_seq, l.action as late_action, l.to_rank as late_to, l.term as late_term,
         t.code as task_code, t.manual, t.post, i.confirmed_at, i.not_done_at
  from director_task_item i join director_task t on t.id = i.task_id join app_user u on u.id = i.user_id left join project p on p.id = i.project_id
  left join dtask_late l on l.item_id = i.id
  where app_uid() is not null and (i.user_id = app_uid() or app_role() = 'director');
grant select on api.director_task, api.director_task_item to app_api;

-- 等你：在办、还没完成的；职责写明「职责」，人工确认的写明由中心负责人确认。中心负责人另有「待确认」
create or replace view todo_src_w_dtask as
  select i.user_id, case when i.status = 'overdue' then 'w_dtask_late' else 'w_dtask' end as kind, 'director_task_item'::text as obj_kind, i.id as obj_id,
         format('%s%s：%s（%s 截止%s）', case when t.code like 'duty\_%' then '职责' else '主线任务' end, case when i.status = 'overdue' then '已逾期' else '' end,
                t.title, to_char(i.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), case when t.manual then '，由中心负责人确认完成' else '' end) as title,
         case when t.cond in ('thesis_biweekly', 'duty_biweekly') and i.project_id is not null then '#/unit/' || i.project_id || '/biweekly'
              when t.cond = 'duty_stage' and i.project_id is not null then '#/unit/' || i.project_id else '#/tasks/main' end as link,
         i.issued_at as since, (i.due_at at time zone 'Asia/Shanghai')::date as due
  from director_task_item i join director_task t on t.id = i.task_id join app_user u on u.id = i.user_id and u.active
  where i.status in ('open', 'overdue') and dtask_item_done(i.id) is null;
create or replace view todo_src_w_dtask_confirm as
  select d.id as user_id, 'w_dtask_confirm'::text as kind, 'director_task'::text as obj_kind, t.id as obj_id,
         format('职责待确认：%s，%s 人（最早 %s 截止）', t.title, count(*), to_char(min(i.due_at) at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')) as title,
         '#/tasks/main'::text as link, min(i.issued_at) as since, (min(i.due_at) at time zone 'Asia/Shanghai')::date as due
  from director_task_item i join director_task t on t.id = i.task_id and t.manual
  cross join app_user d
  where d.active and d.role = 'director' and i.status in ('open', 'overdue') and i.confirmed_at is null and i.not_done_at is null
  group by d.id, t.id, t.title;
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('w_dtask_confirm', '职责待确认', 'warn', '确认', 13, '待确认完成的职责 {n} 项')
on conflict (kind) do nothing;
select rebuild_my_todo();
