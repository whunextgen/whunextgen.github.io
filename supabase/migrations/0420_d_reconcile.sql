-- 0420 会议线（d）与已合并各线的对齐：几处函数 d 线（0380–0384）和别的线都改过。
-- 线上 0380–0384 晚于已上线的 0390–0413 执行，新建的库按编号执行，两边各自留下的版本不同；这里按「各线改动的并集」统一重建，两边结果一致。
--   coin_task_tick：e 线 0392 的币数参数（coin_rule_amt、respond_coin_to）＋ d 线 0382 的组织者按当天、补登不重复、录音整理待核对、授课给讲者、补登参数
--   biweekly_task_plan：c 线 0371 的研究单元结束即撤任务 ＋ d 线 0383 的跟着负责人改派
--   outbox_resend：用 t1 线 0341 的版本（权限更全、记审计、清退避），d 线 0383 的同名函数作废；outbox_can_resend 补上空值按否
--   trg_task_motion_progress、task_progress、council_progress_remind：按 f 线 0402 的任务状态（待验收、退回）调整

create or replace function coin_task_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare since timestamptz; x record; n int := 0; k int; v numeric; ou uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select s.since into since from coin_task_setting s;
  -- 组织研讨会、录音整理：按开会那天的组织者平分（0382）；同一研讨会同一天补登的另一场不再发；录音整理等组织者核对完
  for x in select e.id, e.seminar, e.held_on, event_organizers(e) as orgs,
                  exists (select 1 from meeting_transcript t where t.event_id = e.id and t.extracted_at is not null and t.confirmed_at is not null) as tr
           from attend_event e where e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since
             and not (e.started_at is null and exists (select 1 from attend_event y where y.kind = 'seminar' and y.seminar = e.seminar and y.held_on = e.held_on and y.id <> e.id
                                                       and (y.started_at is not null or (y.recorded_at, y.id) < (e.recorded_at, e.id)))) loop
    k := coalesce(array_length(x.orgs, 1), 0);
    if k > 0 then
      foreach ou in array x.orgs loop
        perform coin_task_give(ou, 'organize', x.id::text, coin_rule_amt('organize', 60) / k, format('组织研讨会 %s', to_char(x.held_on, 'MM-DD')));
        if x.tr then perform coin_task_give(ou, 'transcript', x.id::text, coin_rule_amt('transcript', 20) / k, format('研讨会录音整理 %s', to_char(x.held_on, 'MM-DD'))); end if;
      end loop;
    end if;
  end loop;
  -- 记入质疑：每人每份提交最多 20 条
  perform coin_task_give(z.recorded_by, 'record_query', z.id::text, coin_rule_amt('record_query', 2)) from (
    select q.id, q.recorded_by, row_number() over (partition by q.recorded_by, q.pitch_id order by q.recorded_at) rn
    from query q where q.recorded_by is not null and q.recorded_at >= since) z where z.rn <= 20;
  -- 提质疑被记入
  perform coin_task_give(q.raised_by, 'raise_query', q.id::text, coin_rule_amt('raise_query', 8)) from query q where q.raised_by is not null and q.recorded_at >= since;
  -- 汇报：讨论结束的口头报告、海报，发给提交阶段稿的人
  perform coin_task_give(s.submitted_by, p.format, p.id::text, case p.format when 'oral' then coin_rule_amt('oral', 40) else coin_rule_amt('poster', 20) end, case p.format when 'oral' then '口头报告' else '海报' end)
  from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = 'closed' and p.format is not null and p.closed_at >= since;
  -- 阶段稿：每个研究单元每期一次
  perform coin_task_give(s.submitted_by, 'snapshot', s.project_id || ':' || s.period_start, coin_rule_amt('snapshot', 10)) from snapshot s where s.submitted_at >= since;
  -- 到场签到：研讨会、讲座、联席会议计 attend，训练课程计 course_attend；补签不算
  perform coin_task_give(a.user_id, case when e.kind = 'training' then 'course_attend' else 'attend' end, e.id::text, case when e.kind = 'training' then coin_rule_amt('course_attend', 6) else coin_rule_amt('attend', 4) end,
                         format('%s %s', case e.kind when 'training' then '训练课程出勤' else '到场签到' end, to_char(e.held_on, 'MM-DD')))
  from attend a join attend_event e on e.id = a.event_id
  where a.status = 'present' and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','training','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
    and (e.started_at is not null or d_param_bool('makeup_attend_coins', true));   -- 补登的发不发：计划 4-11 待定，默认照旧发
  -- 训练课程授课：开完课，发给建这节课的人
  perform coin_task_give(e.speaker_id, 'course_teach', e.id::text, coin_rule_amt('course_teach', 60), format('训练课程授课 %s', to_char(e.held_on, 'MM-DD')))   -- 发给讲者（0382）
  from attend_event e where e.kind = 'training' and e.ended_at is not null and e.ended_at >= since and e.speaker_id is not null;
  -- 双周表
  perform coin_task_give(b.submitted_by, 'biweekly', b.project_id || ':' || b.period_start, coin_rule_amt('biweekly', 10)) from biweekly_report b where b.submitted_at >= since;
  -- 日常：每期最多 10 天
  perform coin_task_give(z.user_id, 'daily', z.day::text, coin_rule_amt('daily', 2)) from (
    select d.user_id, d.day, row_number() over (partition by d.user_id, token_period(d.day) order by d.day) rn
    from (select distinct user_id, day from daily_rev where created_at >= since) d) z where z.rn <= 10;
  -- 阶段稿点评、点评被采纳
  perform coin_task_give(r.author_id, 'review_note', r.id::text, coin_rule_amt('review_note', 20)) from review_note r where r.created_at >= since;
  perform coin_task_give(r.author_id, 'review_adopted', r.id::text, coin_rule_amt('review_adopted', 10)) from review_note r where r.adopted_at is not null and r.adopted_at >= since;
  -- 投稿登记、ARR 担保
  perform coin_task_give(s.created_by, 'submission', s.id::text, coin_rule_amt('submission', 6)) from submission s where s.created_by is not null and s.imported_at >= since;
  perform coin_task_give(c.sponsor_id, 'arr', c.id::text, coin_rule_amt('arr', 20)) from arr_claim c where c.status = 'agreed' and c.decided_at >= since;
  -- 联席会议
  perform coin_task_give(m.proposer_id, 'motion', m.id::text, coin_rule_amt('motion', 20)) from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and m.ref_kind is distinct from 'assist_removal' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(m.seconder_id, 'second', m.id::text, coin_rule_amt('second', 4)) from motion m where m.seconder_id is not null and m.status <> 'withdrawn' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(v.user_id, 'vote', v.motion_id || ':' || v.round, coin_rule_amt('vote', 4)) from motion_vote v where v.at >= since;
  perform coin_task_give(s.user_id, 'speech', s.id::text, coin_rule_amt('speech', 4)) from motion_speech s where s.spoke_at is not null and s.spoke_at >= since;
  -- 双选与试做期
  perform coin_task_give(i.user_id, 'interest', i.id::text, coin_rule_amt('interest', 2)) from recruit_interest i where i.created_at >= since;
  perform coin_task_give(t.started_by, 'trial_start', t.id::text, coin_rule_amt('trial_start', 20)) from trial t where t.created_at >= since and t.started_by is not null;
  perform coin_task_give(t.mentor_id, 'trial_file', t.id::text, coin_rule_amt('trial_file', 20)) from trial t where t.concluded_at is not null and t.concluded_at >= since;
  -- 学期考核
  perform coin_task_give(c.author_id, 'term_comment', c.review_id || ':' || c.author_id, coin_rule_amt('term_comment', 10)) from term_comment c where c.created_at >= since;
  perform coin_task_give(r.user_id, 'term_sign', r.review_id::text, coin_rule_amt('term_sign', 10)) from term_reviewer r where r.signed_at is not null and r.signed_at >= since;
  -- 反馈转成议题

  -- 回应质疑：结清时记入池子份额（nominal_entry）的同时，按同样的数发可花的名义币
  perform coin_task_give(e.user_id, 'respond', e.id::text, e.coins, '回应质疑') from nominal_entry e where e.created_at >= since and e.coins > 0 and e_param('respond_coin_to', 'person') = 'person';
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
             where (a.status = 'present' or (a.status = 'leave' and old_attend_rules(e.held_on))) and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
             union select l.user_id, coin_period_idx(token_period(l.held_on)) from leave_request l where l.created_at >= since and old_attend_rules(l.held_on)) z group by u loop
    n := n + coin_streak_give(x.u, 's_attend', x.idx); end loop;
  -- 连续组织：按开会那天的组织者（0382）
  for x in select o.u, array_agg(distinct coin_period_idx(token_period(e.held_on))) idx from attend_event e cross join lateral unnest(event_organizers(e)) o(u)
           where o.u is not null and e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_organize', x.idx); end loop;
  for x in select user_id u, array_agg(distinct coin_period_idx(period_start)) idx from nominal_entry where created_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_respond', x.idx); end loop;
  return n;
end $function$;

create or replace function biweekly_task_plan(p_create boolean default true)
returns table(act text, project_id uuid, period_start date, target_id text, summary text, due date, task_guid text, old_target_id text)
language plpgsql security definer set search_path = public as $$
declare cur date := token_period(app_today());
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_create and biweekly_open(cur) then
    insert into biweekly_task (project_id, period_start, user_id)
    select p.id, cur, p.owner_id from project p join app_user u on u.id = p.owner_id
    where p.layer = 'paper' and p.active and not p.proposed and biweekly_from(p.id) <= cur
      and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
      and not exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = cur)
    on conflict do nothing;
  end if;
  -- 换了负责人、还没建任务的：直接改到新负责人名下（0383）
  update biweekly_task t set user_id = p.owner_id, updated_at = now()
  from project p join app_user u on u.id = p.owner_id and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
  where p.id = t.project_id and t.state = 'new' and p.active and t.user_id is distinct from p.owner_id;
  return query
    select case when t.state = 'new' then 'create'
                when exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start) then 'done'
                when not biweekly_open(t.period_start) or not p.active then 'drop'   -- 研究单元结束的当即撤（0371）
                else 'reassign' end,
           t.project_id, t.period_start,
           coalesce(case when t.state = 'open' and t.user_id is distinct from p.owner_id then coalesce(o.feishu_union_id, o.feishu_open_id) end, coalesce(u.feishu_union_id, u.feishu_open_id)),
           '登记双周表：' || p.name || '（' || to_char(t.period_start, 'MM-DD') || ' 登记日，当天 24:00 截止）',
           t.period_start, t.task_guid,
           case when t.state = 'open' and t.user_id is distinct from p.owner_id then coalesce(u.feishu_union_id, u.feishu_open_id) end
    from biweekly_task t join project p on p.id = t.project_id join app_user u on u.id = t.user_id
    left join app_user o on o.id = p.owner_id and o.active
    where t.attempts < 5 and (
      (t.state = 'new' and p_create and p.active and biweekly_open(t.period_start)
        and not exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and (not biweekly_open(t.period_start) or not p.active))
      or (t.state = 'open' and p.active and biweekly_open(t.period_start) and t.user_id is distinct from p.owner_id and coalesce(o.feishu_union_id, o.feishu_open_id) is not null))
    order by t.period_start, p.code limit 30;
end $$;
select expose('biweekly_task_plan(boolean)');

-- 判断里 app_role() 取不到（非中心负责人）时整句为空，空值不拦人；按 false 算
create or replace function outbox_can_resend(o feishu_outbox) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(o.status = 'failed' and app_uid() is not null and (
    app_role() is not distinct from 'director' or has_perm('read.admin')
    or ((o.target in ('group', 'assist') or o.target ~ '^oc_') and promotion_can_notice(app_uid()))), false)
$$;

create or replace function outbox_resend(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare o feishu_outbox;
begin
  select * into o from feishu_outbox where id = p_id for update;
  if not found then raise exception '没有这条消息'; end if;
  if o.status <> 'failed' then raise exception '这条消息不是发送失败的，不用重发'; end if;
  if not outbox_can_resend(o) then raise exception '只有中心负责人、群通知的审批人或能看通知记录的人可以重发' using errcode = '42501'; end if;
  update feishu_outbox set status = 'queued', attempts = 0, next_at = null, requeued_at = now(), alerted_at = null,
    last_error = '已重新排队（' || coalesce((select name from app_user where id = app_uid()), '') || '）', updated_at = now()
  where id = p_id;
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'UPDATE', 'feishu_outbox', null, jsonb_build_object('id', p_id, 'op', 'resend', 'target', o.target, 'last_error', o.last_error));
end $$;
select expose('outbox_resend(bigint)');

-- 决议的执行任务：待验收、退回也记一条执行进度（0402 的任务状态）
create or replace function trg_task_motion_progress() returns trigger language plpgsql security definer set search_path = public as $$
declare m motion; st text; pr text;
begin
  select * into m from motion where exec_task = new.id;
  if not found then return null; end if;
  if new.status = old.status and new.progress is not distinct from old.progress then return null; end if;
  st := case new.status when 'done' then 'done' when 'cancelled' then 'blocked' else 'in_progress' end;
  pr := case when new.progress is distinct from old.progress and new.progress is not null then new.progress
             when new.status = 'done' then coalesce(nullif(btrim(new.close_note), ''), '执行任务已办结')
             when new.status = 'cancelled' then '执行任务已撤销' || coalesce('：' || nullif(btrim(new.close_note), ''), '')
             when new.status = 'review' then '执行人已办完，等验收' || coalesce('：' || nullif(btrim(new.close_note), ''), '')
             when new.status = 'returned' then '验收退回' || coalesce('：' || nullif(btrim(new.return_note), ''), '')
             else '执行任务重新开启' end;
  insert into motion_progress (motion_id, state, progress, plan, by_id, at) values (m.id, st, left(pr, 2000), null, coalesce(app_uid(), new.assignee), app_now());
  perform emit_event('motion', m.id, 'progress_reported', null, st, jsonb_build_object('task', new.id));
  return null;
end $$;

create or replace function task_progress(p_task uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare t task; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_task for update;
  if not found then raise exception '任务不存在'; end if;
  if not (t.assignee = app_uid() or can_manage_task(t)) then raise exception '由办理人或指派人更新进度' using errcode = '42501'; end if;
  if t.status not in ('open', 'returned') then raise exception '办理中或退回的任务才更新进度'; end if;
  if nt is null or length(nt) > 300 then raise exception '请写明进度，不超过 300 字'; end if;
  update task set progress = nt, progress_at = app_now() where id = p_task;
  perform notify_user(t.created_by, format('任务进度：%s 更新了「%s」的进度：%s', (select name from app_user where id = app_uid()), t.title, nt));
end $$;

-- 会前提醒执行人：办理中、退回的执行任务（0402）
create or replace function council_progress_remind(p_session uuid) returns integer language plpgsql security definer set search_path = public as $$
declare m meeting_session; lst text; k int; one uuid; u uuid; n int := 0; txt text; ex record;
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'council' then return 0; end if;
  select string_agg(format('第 %s 号「%s」', r.seq, r.title), '、' order by r.seq), count(*), min(r.motion_id::text)::uuid into lst, k, one
  from council_report(council_session_prev(p_session)) r where not r.fresh;
  if coalesce(k, 0) = 0 then return 0; end if;
  txt := format('联席会议决议执行汇报待填写：联席会议定于 %s（北京时间）召开，议程第一项由秘书岗汇报决议执行进度。上次会议以来还没有汇报的决议 %s 份：%s。请在开会前到议题页「执行进度」填写执行状态、进展和下一步计划。',
    bj_at(m.starts_at), k, lst);
  for u in select id from app_user where active and user_perm(id, 'budget.evaluate') order by id loop
    perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
  end loop;
  if n = 0 then
    for u in select id from app_user where active and role = 'director' order by id loop
      perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
    end loop;
  end if;
  for ex in select x.executor_id, x.exec_task, string_agg(format('第 %s 号「%s」', x.seq, x.title), '、' order by x.seq) l
           from council_report(council_session_prev(p_session)) c join motion x on x.id = c.motion_id
           join task t on t.id = x.exec_task and t.status in ('open', 'returned')
           where not c.fresh and x.executor_id is not null group by x.executor_id, x.exec_task loop
    perform notify_sys_link(ex.executor_id, format('联席会议决议执行进度：联席会议定于 %s（北京时间）召开，会上汇报决议执行进度。你负责执行的%s上次会议以来还没有更新进度，请在开会前到任务里更新。',
      bj_at(m.starts_at), ex.l), '#/tasks/' || ex.exec_task, '更新进度');
    n := n + 1;
  end loop;
  return n;
end $$;
