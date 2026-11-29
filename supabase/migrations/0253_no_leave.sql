-- 出勤只记签到（中心负责人 2026-11-29）：周日讲座、主题研讨会、联席会议、训练课程都不设请假，也不记缺席。
--   签到即得到场的名义币；没签到的什么也不记，不扣分。
--   一、入口停用：请假（ask_leave）、本人登记补看回放（report_makeup）、经办登记补看（mark_made_up）一律拒绝；
--       会后补登出勤（record_attendance、record_training）只收出席名单；散会不再记请假，周日讲座也不再把没签到的在岗人员记为缺席。
--   二、历史保留：已有的请假申请（leave_request）和出勤里的「请假」「缺席」「已补看」不删；以后不能再写入（触发器拦住）。
--   三、计算：自本迁移所在的那一期起，出勤不再是要求：每期日常任务里讲座、研讨会、联席会议这几项，签了到即记完成，没签到的不适用；
--       「出勤按学期计，各不低于三分之二」和「周日讲座连续三次缺席」须过问不再适用；学期考核的出勤统计改为签到几次 / 开了几次。
--       此前已结束的各期照旧（请假并补看回放的计为出勤）。
--       涉及：daily_check、api.period_record、course_done、api.term_record、coin_task_tick（连续到场）、api.path_alert。

-- 只认签到的起点：本迁移所在那一期的第一天（此前结束的各期照旧）
insert into path_param (key, value) values ('signin_only_from', to_jsonb(token_period(app_today()))) on conflict (key) do nothing;
create function old_attend_rules(p_on date) returns boolean language sql stable security definer set search_path = public as $$
  select p_on < coalesce((select (value #>> '{}')::date from path_param where key = 'signin_only_from'), date '2026-11-23')
$$;

-- ---------- 一、不能再写入请假、补看和缺席 ----------
create function trg_no_leave() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'leave_request' then raise exception '中心不设请假，出勤以签到为准'; end if;
  if new.status = 'leave' and (tg_op = 'INSERT' or old.status is distinct from 'leave') then raise exception '中心不设请假，出勤以签到为准'; end if;
  if new.status = 'absent' and (tg_op = 'INSERT' or old.status is distinct from 'absent') then raise exception '出勤只记签到，不记未到'; end if;
  if new.made_up and (tg_op = 'INSERT' or not old.made_up) then raise exception '中心不设请假，出勤以签到为准'; end if;
  return new;
end $$;
create trigger no_leave before insert or update on attend for each row execute function trg_no_leave();
create trigger no_leave before insert on leave_request for each row execute function trg_no_leave();

create or replace function ask_leave(p_kind text, p_on date, p_seminar text default null, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '中心不设请假，出勤以签到为准'; end $$;
create or replace function report_makeup(p_event uuid) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '中心不设请假，出勤以签到为准'; end $$;
create or replace function mark_made_up(p_event uuid, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '中心不设请假，出勤以签到为准'; end $$;

-- 会后补登出勤：只登记出席
create or replace function record_attendance(p_kind text, p_seminar text, p_on date, p_title text, p_present uuid[], p_leave uuid[] default null, p_absent uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_kind = 'lecture' and not (has_perm('people.manage') or app_role() = 'director') then raise exception '周日讲座的出勤由人事岗登记' using errcode = '42501'; end if;
  if p_kind = 'seminar' and not is_organizer(p_seminar) then raise exception '研讨会的出勤由组织者登记' using errcode = '42501'; end if;
  if p_kind = 'council' and not (has_perm('budget.evaluate') or app_role() = 'director') then raise exception '联席会议的出勤由中心助理登记' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council') then raise exception '会议类别不对'; end if;
  if coalesce(array_length(p_leave, 1), 0) > 0 then raise exception '中心不设请假，出勤以签到为准'; end if;
  if coalesce(array_length(p_absent, 1), 0) > 0 then raise exception '出勤只记签到，不记未到'; end if;
  if p_on is null or p_on > app_today() then raise exception '日期不能晚于今天'; end if;
  if p_title is not null and length(p_title) > 120 then raise exception '题目不得超过 120 个字'; end if;
  insert into attend_event (kind, seminar, held_on, title, recorded_by) values (p_kind, case when p_kind = 'seminar' then p_seminar end, p_on, nullif(btrim(coalesce(p_title, '')), ''), app_uid()) returning attend_event.id into v_id;
  insert into attend (event_id, user_id, status) select v_id, x, 'present' from unnest(coalesce(p_present, '{}')) x on conflict do nothing;
  return v_id;
end $$;

create or replace function record_training(p_course text, p_on date, p_present uuid[], p_leave uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not (has_perm('people.manage') or app_role() = 'director') then raise exception '课程出勤由人事岗登记' using errcode = '42501'; end if;
  if not exists (select 1 from course where code = p_course) then raise exception '课程不存在'; end if;
  if coalesce(array_length(p_leave, 1), 0) > 0 then raise exception '中心不设请假，出勤以签到为准'; end if;
  if p_on is null or p_on > app_today() then raise exception '日期不能晚于今天'; end if;
  insert into attend_event (kind, course, held_on, title, recorded_by) values ('training', p_course, p_on, (select name from course where code = p_course), app_uid()) returning attend_event.id into v_id;
  insert into attend (event_id, user_id, status) select v_id, x, 'present' from unnest(coalesce(p_present, '{}')) x on conflict do nothing;
  return v_id;
end $$;

-- 散会（0252 的 meeting_close）：只作废签到码；不记请假，也不记未到
create or replace function meeting_close(p_event uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event for update;
  if not found then raise exception '会议不存在'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  update attend_event set ended_at = now(), code_until = now() where id = p_event;
  return jsonb_build_object(
    'present', (select count(*) from attend where event_id = p_event and status = 'present'),
    'leave', 0,
    'absent', 0,
    'closed', (select count(*) from snapshot_pitch where meeting_id = p_event));
end $$;

-- ---------- 二、计算：此后只认签到 ----------
-- 每期日常任务：此前的各期照旧；本迁移那一期起，讲座、研讨会、联席会议签了到即记完成，没签到的不适用（不算没完成）
create or replace function daily_check(p_user uuid, p_period date) returns table (lecture_ok boolean, seminar_ok boolean, change_ok boolean, biweekly_ok boolean, council_ok boolean, done boolean)
language sql stable security definer set search_path = public as $$
  with r as (select user_rank(p_user) as rk, old_attend_rules(p_period) as old),
  ev as (select e.kind, a.status, (a.status = 'present' or (a.status = 'leave' and a.made_up)) as ok
         from attend_event e left join attend a on a.event_id = e.id and a.user_id = p_user
         where e.held_on between p_period and p_period + 13),
  c as (select
    case when (select old from r) then
           case when not exists (select 1 from ev where kind = 'lecture') then null
                else not exists (select 1 from ev where kind = 'lecture' and not coalesce(ok, false)) end
         else case when exists (select 1 from ev where kind = 'lecture' and status = 'present') then true end end as lecture_ok,
    case when (select old from r) then
           case when not exists (select 1 from ev where kind = 'seminar') then null
                else exists (select 1 from ev where kind = 'seminar' and ok) end
         else case when exists (select 1 from ev where kind = 'seminar' and status = 'present') then true end end as seminar_ok,
    exists (select 1 from snapshot s join snapshot_author a on a.snapshot_id = s.id where a.user_id = p_user and s.period_start = p_period) as change_ok,
    case when (select rk from r) not in ('assistant','researcher','pi','director')
           or not exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed) then null
         else not exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed
                            and not (exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = p_period)
                                     and exists (select 1 from snapshot s join snapshot_pitch x on x.snapshot_id = s.id where s.project_id = p.id and s.period_start = p_period and x.status in ('accepted','closed')))) end as biweekly_ok,
    case when (select rk from r) not in ('researcher','pi','director') then null
         when (select old from r) then
           case when not exists (select 1 from ev where kind = 'council') then null else exists (select 1 from ev where kind = 'council' and ok) end
         else case when exists (select 1 from ev where kind = 'council' and status = 'present') then true end end as council_ok
  )
  select lecture_ok, seminar_ok, change_ok, biweekly_ok, council_ok,
         coalesce(lecture_ok, true) and coalesce(seminar_ok, true) and change_ok and coalesce(biweekly_ok, true) and coalesce(council_ok, true)
  from c
$$;

create or replace function course_done(p_user uuid, p_course text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from attend_event e join attend a on a.event_id = e.id where e.kind = 'training' and e.course = p_course and a.user_id = p_user
                 and (a.status = 'present' or (a.status = 'leave' and a.made_up and old_attend_rules(e.held_on))))
$$;

-- 做任务换币的连续到场：只认签到（全文照 0180 的最新版，只改到场一段）
create or replace function coin_task_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare since timestamptz; x record; n int := 0; k int; v numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select s.since into since from coin_task_setting s;
  -- 组织研讨会、录音整理：开完会的研讨会，组织者平分
  for x in select e.id, e.seminar, e.held_on, (select count(*) from seminar_organizer o where o.seminar = e.seminar) as k,
                  exists (select 1 from meeting_transcript t where t.event_id = e.id and t.extracted_at is not null) as tr
           from attend_event e where e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since loop
    if x.k > 0 then
      perform coin_task_give(o.user_id, 'organize', x.id::text, 60.0 / x.k, format('组织研讨会 %s', to_char(x.held_on, 'MM-DD'))) from seminar_organizer o where o.seminar = x.seminar;
      if x.tr then perform coin_task_give(o.user_id, 'transcript', x.id::text, 20.0 / x.k, format('研讨会录音整理 %s', to_char(x.held_on, 'MM-DD'))) from seminar_organizer o where o.seminar = x.seminar; end if;
    end if;
  end loop;
  -- 记入质疑：每人每份提交最多 20 条
  perform coin_task_give(z.recorded_by, 'record_query', z.id::text, 2) from (
    select q.id, q.recorded_by, row_number() over (partition by q.recorded_by, q.pitch_id order by q.recorded_at) rn
    from query q where q.recorded_by is not null and q.recorded_at >= since) z where z.rn <= 20;
  -- 提质疑被记入
  perform coin_task_give(q.raised_by, 'raise_query', q.id::text, 8) from query q where q.raised_by is not null and q.recorded_at >= since;
  -- 汇报：讨论结束的口头报告、海报，发给提交快照的人
  perform coin_task_give(s.submitted_by, p.format, p.id::text, case p.format when 'oral' then 40 else 20 end, case p.format when 'oral' then '口头报告' else '海报' end)
  from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = 'closed' and p.format is not null and p.closed_at >= since;
  -- 快照：每个研究单元每期一次
  perform coin_task_give(s.submitted_by, 'snapshot', s.project_id || ':' || s.period_start, 10) from snapshot s where s.submitted_at >= since;
  -- 到场签到：研讨会、讲座、联席会议计 attend，训练课程计 course_attend；补签不算
  perform coin_task_give(a.user_id, case when e.kind = 'training' then 'course_attend' else 'attend' end, e.id::text, case when e.kind = 'training' then 6 else 4 end,
                         format('%s %s', case e.kind when 'training' then '训练课程出勤' else '到场签到' end, to_char(e.held_on, 'MM-DD')))
  from attend a join attend_event e on e.id = a.event_id
  where a.status = 'present' and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','training') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since;
  -- 训练课程授课：开完课，发给建这节课的人
  perform coin_task_give(e.recorded_by, 'course_teach', e.id::text, 60, format('训练课程授课 %s', to_char(e.held_on, 'MM-DD')))
  from attend_event e where e.kind = 'training' and e.ended_at is not null and e.ended_at >= since and e.recorded_by is not null;
  -- 双周表
  perform coin_task_give(b.submitted_by, 'biweekly', b.project_id || ':' || b.period_start, 10) from biweekly_report b where b.submitted_at >= since;
  -- 日常：每期最多 10 天
  perform coin_task_give(z.user_id, 'daily', z.day::text, 2) from (
    select d.user_id, d.day, row_number() over (partition by d.user_id, token_period(d.day) order by d.day) rn
    from (select distinct user_id, day from daily_rev where created_at >= since) d) z where z.rn <= 10;
  -- 快照点评、点评被采纳
  perform coin_task_give(r.author_id, 'review_note', r.id::text, 20) from review_note r where r.created_at >= since;
  perform coin_task_give(r.author_id, 'review_adopted', r.id::text, 10) from review_note r where r.adopted_at is not null and r.adopted_at >= since;
  -- 投稿登记、ARR 担保
  perform coin_task_give(s.created_by, 'submission', s.id::text, 6) from submission s where s.created_by is not null and s.imported_at >= since;
  perform coin_task_give(c.sponsor_id, 'arr', c.id::text, 20) from arr_claim c where c.status = 'agreed' and c.decided_at >= since;
  -- 联席会议
  perform coin_task_give(m.proposer_id, 'motion', m.id::text, 20) from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(m.seconder_id, 'second', m.id::text, 4) from motion m where m.seconder_id is not null and m.status <> 'withdrawn' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(v.user_id, 'vote', v.motion_id || ':' || v.round, 4) from motion_vote v where v.at >= since;
  perform coin_task_give(s.user_id, 'speech', s.id::text, 4) from motion_speech s where s.spoke_at is not null and s.spoke_at >= since;
  -- 双选与试做期
  perform coin_task_give(i.user_id, 'interest', i.id::text, 2) from recruit_interest i where i.created_at >= since;
  perform coin_task_give(t.started_by, 'trial_start', t.id::text, 20) from trial t where t.created_at >= since and t.started_by is not null;
  perform coin_task_give(t.mentor_id, 'trial_file', t.id::text, 20) from trial t where t.concluded_at is not null and t.concluded_at >= since;
  -- 学期考核
  perform coin_task_give(c.author_id, 'term_comment', c.review_id || ':' || c.author_id, 10) from term_comment c where c.created_at >= since;
  perform coin_task_give(r.user_id, 'term_sign', r.review_id::text, 10) from term_reviewer r where r.signed_at is not null and r.signed_at >= since;
  -- 反馈转成议题
  perform coin_task_give(f.user_id, 'feedback', f.id::text, 6) from feedback f where f.issue_number is not null and f.created_at >= since;

  -- 回应质疑：结清时记入池子份额（nominal_entry）的同时，按同样的数发可花的名义币
  perform coin_task_give(e.user_id, 'respond', e.id::text, e.coins, '回应质疑') from nominal_entry e where e.created_at >= since and e.coins > 0;
  -- 连续奖励
  for x in select user_id, array_agg(distinct coin_workday_idx(day)) idx from daily_rev where created_at >= since and extract(isodow from day) < 6 group by 1 loop
    n := n + coin_streak_give(x.user_id, 's_daily', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from biweekly_report where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_biweekly', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from snapshot where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_snapshot', x.idx); end loop;
  -- 到场：本期有签到。中心不设请假（0253）：此前各期请了假的照旧不算断
  for x in select u, array_agg(distinct i) idx from (
             select a.user_id u, coin_period_idx(token_period(e.held_on)) i from attend a join attend_event e on e.id = a.event_id
             where (a.status = 'present' or (a.status = 'leave' and old_attend_rules(e.held_on))) and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
             union select l.user_id, coin_period_idx(token_period(l.held_on)) from leave_request l where l.created_at >= since and old_attend_rules(l.held_on)) z group by u loop
    n := n + coin_streak_give(x.u, 's_attend', x.idx); end loop;
  for x in select o.user_id u, array_agg(distinct coin_period_idx(token_period(e.held_on))) idx from attend_event e join seminar_organizer o on o.seminar = e.seminar
           where e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_organize', x.idx); end loop;
  for x in select user_id u, array_agg(distinct coin_period_idx(period_start)) idx from nominal_entry where created_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_respond', x.idx); end loop;
  return n;
end $$;

-- 本人各期记录：2 签到，1 请假并补看、0 未到（只有此前的各期）；本迁移那一期起没签到的空着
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
    (select case when count(*) = 0 then null
                 when bool_and(exists (select 1 from biweekly_report b where b.project_id = m.id and b.period_start = d.period_start)) then 2 else 0 end
     from mine m) as biweekly,
    case when exists (select 1 from snapshot s join snapshot_author a on a.snapshot_id = s.id where a.user_id = app_uid() and s.period_start = d.period_start) then 2 else 0 end as snapshot
  from (select token_period(app_today()) - g.g * 14 as period_start from generate_series(0, 5) g(g)) d
  where app_uid() is not null;

-- 学期考核的出勤统计：签到几次 / 学期里开了几次（此前的各期请假并补看的照旧算出席）
create or replace view api.term_record as
  select t.id, t.term, lower(term_bounds(t.term)) as term_from, upper(term_bounds(t.term)) - 1 as term_to,
    (select string_agg(format('%s%s', q.name, case when q.owner_id = t.user_id then '（负责）' else '' end), '、' order by q.name)
     from project q where q.layer = 'paper' and q.active and (q.owner_id = t.user_id or exists (select 1 from project_member m where m.project_id = q.id and m.user_id = t.user_id and m.left_on is null))) as units,
    (select count(*)::int from biweekly_report b join project q on q.id = b.project_id where q.owner_id = t.user_id and b.period_start <@ term_bounds(t.term)) as biweekly_count,
    (select count(*)::int from path_done d where d.person_id = t.person_id and d.done_on <@ term_bounds(t.term)) as path_done,
    (select string_agg(k.title, '、' order by d.done_on) from path_done d join path_task k on k.code = d.task_code where d.person_id = t.person_id and d.done_on <@ term_bounds(t.term)) as path_titles,
    (select count(*)::int from snapshot_author a join snapshot s on s.id = a.snapshot_id where a.user_id = t.user_id and s.period_start <@ term_bounds(t.term)) as snapshots,
    (select count(*)::int from query_member qm join query qq on qq.id = qm.query_id where qm.user_id = t.user_id and qq.period_start <@ term_bounds(t.term)) as queries,
    (select count(*)::int from query qq where qq.raised_by = t.user_id and qq.period_start <@ term_bounds(t.term)) as queries_raised,
    (select coalesce(sum(r.amount), 0) from expense_request r where r.requested_by = t.user_id and r.created_at::date <@ term_bounds(t.term) and r.status <> all (array['returned','released'])) as spent,
    (select count(*)::int from expense_request r where r.requested_by = t.user_id and r.created_at::date <@ term_bounds(t.term) and r.status <> all (array['returned','released'])) as spent_count,
    (select count(*)::int from attend_event e where e.kind = 'lecture' and e.held_on <@ term_bounds(t.term) and e.held_on <= app_today()) as lecture_total,
    (select count(*)::int from attend a join attend_event e on e.id = a.event_id where a.user_id = t.user_id and e.kind = 'lecture' and e.held_on <@ term_bounds(t.term)
       and (a.status = 'present' or (a.made_up and old_attend_rules(e.held_on)))) as lecture_ok,
    (select count(*)::int from attend_event e where e.kind = 'seminar' and e.held_on <@ term_bounds(t.term) and e.held_on <= app_today()) as seminar_total,
    (select count(*)::int from attend a join attend_event e on e.id = a.event_id where a.user_id = t.user_id and e.kind = 'seminar' and e.held_on <@ term_bounds(t.term)
       and (a.status = 'present' or (a.made_up and old_attend_rules(e.held_on)))) as seminar_ok
  from term_review t
  where app_role() is not null and (t.user_id = app_uid() or council_chair() or app_role() = 'director' or exists (select 1 from term_reviewer x where x.review_id = t.id and x.user_id = app_uid()));

-- 须过问的情形：出勤只记签到，「周日讲座连续三次缺席」一项不再列出
create or replace view api.path_alert as
  with per as (select token_period(app_today()) - 14 as p1, token_period(app_today()) - 28 as p2),
  started as (select (select (value #>> '{}')::date from path_param where key = 'daily_from') <= (select p2 from per) as ok)
  select 'person' as kind, pr.id as person_id, pr.name as subject, null::uuid as project_id,
         '连续两期快照里没有本人的改动' as what
  from person pr, per, started
  where started.ok and pr.status = 'active' and pr.user_id is not null and pr.rank in ('intern','assistant','researcher')
    and not exists (select 1 from snapshot s join snapshot_author a on a.snapshot_id = s.id where a.user_id = pr.user_id and s.period_start in (per.p1, per.p2))
    and (has_perm('people.manage') or app_role() = 'director')
  union all
  select 'unit', null, p.name, p.id, '连续两期未登记双周表，转为停滞，负责人须到联席会议说明'
  from project p, per, started
  where started.ok and p.layer = 'paper' and p.active and not p.proposed and (has_perm('people.manage') or has_perm('budget.evaluate') or app_role() = 'director')
    and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start in (per.p1, per.p2))
  union all
  select 'unit', null, p.name, p.id, '连续两期没有向主题研讨会提交快照，或提交了未被接收，由联席会议过问'
  from project p, per, started
  where started.ok and p.layer = 'paper' and p.active and not p.proposed and (has_perm('people.manage') or has_perm('budget.evaluate') or app_role() = 'director')
    and not exists (select 1 from snapshot s join snapshot_pitch x on x.snapshot_id = s.id where s.project_id = p.id and s.period_start in (per.p1, per.p2) and x.status in ('accepted','closed'));

-- 本人的请假申请：不再列出（历史数据保留在表里）
create or replace view api.leave_mine as
  select l.id, l.kind, l.seminar, l.held_on, l.note from leave_request l where l.user_id = app_uid() and false;
