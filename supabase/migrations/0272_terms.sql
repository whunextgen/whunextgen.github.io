-- 叫法统一（#204）：按 web/src/terms.ts 由 scripts/terms-sql.mjs 生成，只改文字。
-- 把第 %s 次快照提交给「%s」主题研讨会 → 的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请；主线草稿：%s 在课题 → 本人稿件：%s 在课题；待记入的质疑草稿 → 待记入的质疑；本人主线上的草稿 → 本人的稿件；快照草稿打不开 → 阶段稿打不开；查看现场与草稿 → 查看会议现场；本人主线草稿 → 本人稿件；改回投稿待定 → 改回待定；提交研讨会 → 提交报告申请；还没投稿的 → 还没提交报告申请的；我的事项 → 我的待办；提交快照 → 提交阶段稿；主线草稿 → 稿件；写作草稿 → 稿件；报告材料 → 附件；写质疑卡 → 写质疑；'结算' → '办结'；篇投稿 → 份报告申请；质疑卡 → 质疑；快照 → 阶段稿；草稿 → 稿件；投稿 → 报告申请

-- accept_query_draft
CREATE OR REPLACE FUNCTION public.accept_query_draft(p_id uuid, p_accept boolean, p_raised_by uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d query_draft; x snapshot_pitch; s snapshot; qid uuid; who uuid; ax text;
begin
  select * into d from query_draft where id = p_id for update;
  if not found then raise exception '质疑不存在'; end if;
  select * into x from snapshot_pitch where id = d.pitch_id;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者记入' using errcode = '42501'; end if;
  if d.status <> 'pending' then raise exception '这一条已处理'; end if;
  if not p_accept then update query_draft set status = 'dropped' where id = p_id; return; end if;
  who := coalesce(p_raised_by, d.author_id);
  ax := coalesce(d.axis, d.suggested_axis);
  if x.status = 'accepted' then
    qid := add_query(d.pitch_id, case when d.parent_id is null then ax end, d.body, who, d.parent_id);
  elsif x.status = 'closed' and d.parent_id is null and x.closed_at > now() - interval '7 days' then
    if ax is null then raise exception '请先指明针对理、据、体、用中的哪一问'; end if;
    select * into s from snapshot where id = x.snapshot_id;
    insert into query (project_id, person_id, pitch_id, period_start, axis, body, raised_by, status, recorded_by, answered_on_site)
    values (s.project_id, s.person_id, d.pitch_id, s.period_start, ax, d.body, who, 'open', app_uid(), coalesce(d.responded = 'live', false)) returning query.id into qid;
  else
    raise exception '这份阶段稿的讨论已结束；会后补记须在结束后 7 天内';
  end if;
  update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
  update query_draft set status = 'accepted', query_id = qid where id = p_id;
end $function$;

-- add_query
CREATE OR REPLACE FUNCTION public.add_query(p_pitch uuid, p_axis text, p_body text, p_raised_by uuid DEFAULT NULL::uuid, p_parent uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; s snapshot; q query; b text := btrim(coalesce(p_body, '')); ax text := p_axis; v_id uuid;
begin
  select * into x from snapshot_pitch where id = p_pitch;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '质疑由该研讨会的组织者记入' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论、尚未结束的阶段稿可以记入质疑'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if b = '' then raise exception '请写明质疑'; end if;
  if length(b) > 500 then raise exception '质疑不得超过 500 个字'; end if;
  if p_parent is not null then
    select * into q from query where id = p_parent;
    if not found or q.project_id <> s.project_id or q.person_id is distinct from s.person_id or q.parent_id is not null then raise exception '原来那一条不属于这份稿子'; end if;
    if q.status <> 'open' then raise exception '原来那一条已回应，请作为新的质疑记入'; end if;
    if q.period_start >= s.period_start then raise exception '本期提出的质疑不必再次提出'; end if;
    ax := coalesce(ax, q.axis);
  end if;
  if ax is null or axis_label(ax) is null then raise exception '请指明针对理、据、体、用中的哪一问'; end if;
  insert into query (project_id, person_id, pitch_id, period_start, axis, body, raised_by, parent_id, status, recorded_by)
  values (s.project_id, s.person_id, p_pitch, s.period_start, ax, b, p_raised_by, p_parent, case when p_parent is null then 'open' else 'again' end, app_uid()) returning query.id into v_id;
  return v_id;
end $function$;

-- add_query_member
CREATE OR REPLACE FUNCTION public.add_query_member(p_query uuid, p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q query; p project;
begin
  select * into q from query where id = p_query;
  if not found or q.parent_id is not null then raise exception '质疑不存在'; end if;
  select * into p from project where id = q.project_id;
  if not (case when q.person_id is not null then q.person_id = app_uid() else p.owner_id = app_uid() end or app_role() = 'director') then raise exception '入队由研究单元的负责人加人；本人稿件的质疑由本人加人' using errcode = '42501'; end if;
  if q.status <> 'open' then raise exception '这条质疑已回应'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '人员不存在'; end if;
  insert into query_member (query_id, user_id, from_period, added_by) values (p_query, p_user, token_period(app_today()) + 14, app_uid());
  if not found then raise exception '已在队里'; end if;
  if q.person_id is null and p.layer = 'paper' and p.active and p.kind <> 'public' and p.owner_id is distinct from p_user
     and not exists (select 1 from project_member where project_id = p.id and user_id = p_user and left_on is null) then
    insert into project_member (project_id, user_id, joined_on, added_by) values (p.id, p_user, app_today(), app_uid());
    perform notify_user_link(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），同时进入该研究单元的成员名单，自下一期起参与分配，可从该研究单元提交支出申请、申领资源', p.name, axis_label(q.axis), left(q.body, 60)), '#/project/' || p.id);
  else
    perform notify_user(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），自下一期起参与分配', p.name, axis_label(q.axis), left(q.body, 60)));
  end if;
exception when unique_violation then raise exception '已在队里';
end $function$;

-- apply_assessment
CREATE OR REPLACE FUNCTION public.apply_assessment(p_kind text, p_link text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pr person; a uuid; lk text := nullif(btrim(coalesce(p_link, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); c record; left_n int;
begin
  select * into pr from person where user_id = app_uid() and status in ('active','offroll') order by updated_at desc nulls last limit 1;
  if not found then raise exception '本人的人员档案尚未对应中台账号'; end if;
  if assess_label(p_kind) is null then raise exception '考核类别不对'; end if;
  if pr.rank <> assess_from(p_kind) then raise exception '%由 % 申请', assess_label(p_kind), rank_label(assess_from(p_kind)); end if;
  select count(*) into left_n from path_task t left join path_done d on d.person_id = pr.id and d.task_code = t.code
    left join lateral path_auto(pr.id, t.code) x on t.verify = 'auto'
    where t.rank = pr.rank and d.task_code is null and not (t.verify = 'auto' and coalesce(x.done, false));
  if left_n > 0 then raise exception '本级主线任务还有 % 条未完成，任务没有做完的不能申请考核', left_n; end if;
  select * into c from daily_check(app_uid(), token_period(app_today()));
  if not c.change_ok then raise exception '申请当期的本期任务须已完成：本期阶段稿里还没有本人的改动'; end if;
  if c.biweekly_ok is false then raise exception '申请当期的本期任务须已完成：负责的研究单元本期还没有登记双周表并在会上展示阶段稿'; end if;
  if exists (select 1 from assessment where person_id = pr.id and kind = p_kind and status = 'failed' and period_start = token_period(app_today())) then
    raise exception '未通过的，可在下一期重新申请'; end if;
  if p_kind <> 'ra' and lk is null then raise exception '请附上%的材料链接', case p_kind when 'researcher' then '课题提案' when 'rising_star' then '研究报告' else '聘任或立项文件' end; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  insert into assessment (person_id, kind, period_start, link, note) values (pr.id, p_kind, token_period(app_today()), lk, nt) returning id into a;
  if p_kind = 'ra' then
    perform notify_user(first_mentor(app_uid()), format('考核申请：%s 申请 RA 考核，待两名 Researcher 认领并布置小任务', pr.name));
  else
    perform notify_directors(format('考核申请：%s 申请%s，待联席会议表决', pr.name, assess_label(p_kind)));
  end if;
  return a;
exception when unique_violation then raise exception '已有一项考核在办理中';
end $function$;

-- ask_snapshot_access
CREATE OR REPLACE FUNCTION public.ask_snapshot_access(p_snapshot uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s snapshot; t text; who uuid; n int := 0; me text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  me := (select name from app_user where id = app_uid());
  t := format('阶段稿打不开：%s 打不开你的「%s」第 %s 次阶段稿的稿件。请在飞书里把这份文档的分享设为「组织内获得链接的人可阅读」，大家才能读稿、提质疑',
    me, coalesce(s.title, (select name from project where id = s.project_id)), s.seq);
  for who in select distinct x from (select a.user_id x from snapshot_author a where a.snapshot_id = s.id union select s.person_id union select s.submitted_by) z where x is not null and x <> app_uid() loop
    perform notify_user_link(who, t, '#/snapshot/' || s.id);
    n := n + 1;
  end loop;
  if n = 0 then raise exception '这份阶段稿的作者就是本人，或者没有登记作者'; end if;
  return n;
end $function$;

-- calendar_push_todo
CREATE OR REPLACE FUNCTION public.calendar_push_todo()
 RETURNS TABLE(job_id bigint, act text, session_id uuid, cal_event_id text, summary text, description text, start_ts bigint, end_ts bigint, all_day date, owner_union_id text, calendar_id text, page text, own_event boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    with t as (
      update calendar_job j set attempts = j.attempts + 1
      where j.id in (select q.id from calendar_job q where q.status = 'queued' order by q.id limit 10 for update skip locked)
      returning j.id, j.act, j.session_id)
    select t.id, t.act, m.id, m.cal_event_id, session_summary(m),
      concat_ws(E'\n',
        case when m.kind = 'seminar' then format('报告截止：%s（北京时间）', bj_at(m.cfp_until)) end,
        case when m.kind = 'seminar' then '报告申请：在正则「阶段稿与质疑」页提交本期阶段稿，再点「提交报告申请」。' end,
        m.note, '由正则排期，改时间请在正则里改或直接改这个日程。'),
      extract(epoch from m.starts_at)::bigint, extract(epoch from session_end(m))::bigint,
      case when m.starts_at is null then m.held_on end,
      (select coalesce(u.feishu_union_id, u.feishu_open_id) from app_user u where u.id = coalesce((select (value #>> '{}')::uuid from path_param where key = 'calendar_vc_owner'), m.scheduled_by) and u.active),
      (select value #>> '{}' from path_param where key = 'calendar_id'),
      case when m.kind = 'seminar' then '#/seminar/' || m.seminar end, m.own_event
    from t join meeting_session m on m.id = t.session_id order by t.id;
end $function$;

-- close_pitch
CREATE OR REPLACE FUNCTION public.close_pitch(p_pitch uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; s snapshot; p project; q record; n int := 0; k int; share numeric; m record; d query_draft; qid uuid; ax text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者结束讨论' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论的阶段稿可以结束讨论'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  -- 默认记入：剩下的质疑（没删、没被合并的）
  for d in select * from query_draft where pitch_id = p_pitch and status = 'pending' and source = 'card' order by created_at for update loop
    ax := coalesce(d.axis, d.suggested_axis);
    if d.parent_id is null and ax is null then continue; end if;
    qid := add_query(p_pitch, case when d.parent_id is null then ax end, d.body, d.author_id, d.parent_id);
    update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
    update query_draft set status = 'accepted', query_id = qid where id = d.id;
  end loop;
  update snapshot_pitch set status = 'closed', closed_by = app_uid(), closed_at = now() where id = p_pitch;
  for q in select * from query where project_id = s.project_id and person_id is not distinct from s.person_id and status = 'open' and parent_id is null and period_start < s.period_start order by recorded_at loop
    if exists (select 1 from query a where a.parent_id = q.id and a.period_start = s.period_start) then continue; end if;   -- 本期有人再次提出
    select count(*) into k from query_member where query_id = q.id and from_period <= s.period_start;
    if k = 0 then continue; end if;                                                                                         -- 还没有可参与分配的队员
    share := round(16.0 / k, 2);
    update query set status = 'resolved', resolved_period = s.period_start, resolved_pitch = p_pitch where id = q.id;
    for m in select user_id from query_member where query_id = q.id and from_period <= s.period_start loop
      insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) values (s.project_id, m.user_id, q.id, s.period_start, q.axis, share);
      perform notify_user(m.user_id, format('质疑已回应：研究单元「%s」的质疑（%s：%s）本期无人再提，记 %s 名义币，进入研究单元的池子', p.name, axis_label(q.axis), left(q.body, 60), share));
    end loop;
    n := n + 1;
  end loop;
  perform notify_user(coalesce(s.person_id, p.owner_id), format('研讨会讨论结束：%s「%s」第 %s 次阶段稿的讨论已结束，本期新记质疑 %s 条、再次提出 %s 条，已回应 %s 条', case when s.person_id is null then '研究单元' else '本人稿件 · 课题' end, p.name, s.seq,
    (select count(*) from query where pitch_id = p_pitch and status <> 'again'), (select count(*) from query where pitch_id = p_pitch and status = 'again'), n));
  return n;
end $function$;

-- coin_task_tick
CREATE OR REPLACE FUNCTION public.coin_task_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- 汇报：讨论结束的口头报告、海报，发给提交阶段稿的人
  perform coin_task_give(s.submitted_by, p.format, p.id::text, case p.format when 'oral' then 40 else 20 end, case p.format when 'oral' then '口头报告' else '海报' end)
  from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = 'closed' and p.format is not null and p.closed_at >= since;
  -- 阶段稿：每个研究单元每期一次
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
  -- 阶段稿点评、点评被采纳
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
end $function$;

-- daily_card_json
CREATE OR REPLACE FUNCTION public.daily_card_json(p_user uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u app_user; per date := token_period(p_day); units uuid[]; sections jsonb := '[]'; items text[]; q query; qp project; s snapshot; sp project;
  daily_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'daily'); review_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'review_note');
  r record; n int; reg date; earned numeric; left_days int;
begin
  select * into u from app_user where id = p_user;
  if not found then return null; end if;
  select coalesce(array_agg(p.id), '{}') into units from project p where p.layer = 'paper' and p.active and not p.proposed
    and (p.owner_id = p_user or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p_user and m.left_on is null));
  -- 一、当日三项
  items := '{}';
  if cardinality(units) > 0 then
    items := items || format('修订稿件：%s（日常登记，记 %s 名义币）', case when exists (select 1 from daily_rev where user_id = p_user and day = p_day) then '已登记' else '还没登记' end, daily_amt);
  end if;
  select * into q from query where id = today_pick_query(p_user, p_day);
  if found then
    select * into qp from project where id = q.project_id;
    items := items || format('推进质疑：%s · %s「%s」：%s（回应后按队伍分 16 名义币）', qp.name, axis_label(q.axis), left(q.body, 30),
      case when exists (select 1 from daily_rev where user_id = p_user and day = p_day and query_id = q.id) then '今天已推进' else '今天还没推进' end);
  end if;
  select * into s from snapshot where id = today_pick_snapshot(p_user, p_day);
  if found then
    select * into sp from project where id = s.project_id;
    items := items || format('审阅阶段稿：%s 第 %s 次阶段稿：%s（写点评，记 %s 名义币）', sp.name, s.seq,
      case when exists (select 1 from review_note where author_id = p_user and day = p_day) then '已提交意见' else '还没提交意见' end, review_amt);
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '当日三项', 'items', to_jsonb(items))); end if;
  -- 二、今天的会：讲座、研讨会人人可去；联席会议给有表决权的、中心负责人和中心助理
  items := '{}';
  for r in select m.* from meeting_session m where m.held_on = p_day and m.status in ('scheduled','open')
             and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))
           order by m.starts_at nulls last loop
    items := items || concat_ws(' · ', coalesce(to_char(r.starts_at at time zone 'Asia/Shanghai', 'HH24:MI'), '时间未定'), session_short(r.kind, r.seminar) || coalesce('：' || r.theme, ''),
      case when session_meet_url(r.id) is not null then '会议链接 ' || session_meet_url(r.id) end,
      case when r.zoom_id is not null then 'Zoom 会议号 ' || r.zoom_id || coalesce('，密码 ' || r.zoom_pwd, '') end);
  end loop;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '今天的会（签到在会上）', 'items', to_jsonb(items))); end if;
  -- 三、48 小时内截止的
  items := '{}';
  for r in select m.* from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' order by m.cfp_until loop
    items := items || format('%s的报告 %s 截止（北京时间）', session_name(r.kind, r.seminar), bj_at(r.cfp_until));
  end loop;
  if cardinality(units) > 0 and per + 13 <= p_day + 1
     and exists (select 1 from unnest(units) x where not exists (select 1 from snapshot sn where sn.project_id = x and sn.period_start = per)) then
    items := items || format('本回合阶段稿 %s截止：所在研究单元还有没交的', bj_day(per + 13));
  end if;
  -- 登记日：每期第一天；今天起两天内（48 小时内开始）的
  reg := (select min(x) from generate_series(p_day, p_day + 2, interval '1 day') g(t), lateral (select g.t::date as x) y where token_period(x) = x);
  if reg is not null then
    if exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = reg)) then
      items := items || format('双周表登记日 %s：只在这一天登记，不补登', bj_day(reg));
    end if;
    if user_rank_at_least(p_user, 'assistant') then items := items || format('研究单元申请 %s：只在这一天办理', bj_day(reg)); end if;
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '48 小时内截止', 'items', to_jsonb(items))); end if;
  -- 四、待我办理
  items := '{}';
  select count(*) into n from motion m where m.status = 'voting' and m.online and motion_can_vote(m.id, p_user)
    and not exists (select 1 from motion_vote v where v.motion_id = m.id and v.round = m.round and v.user_id = p_user);
  if n > 0 then items := items || format('待表决（会外）%s 项', n); end if;
  select count(*) into n from motion m where m.status = 'proposed' and m.proposer_id <> p_user and council_voter(p_user) and not (p_user = any(m.subjects));
  if n > 0 then items := items || format('待附议 %s 项', n); end if;
  select count(*) into n from snapshot_pitch x join snapshot sn on sn.id = x.snapshot_id
    where x.status = 'pending' and sn.period_start = per and exists (select 1 from seminar_organizer o where o.seminar = x.seminar and o.user_id = p_user);
  if n > 0 then items := items || format('待决定接收的报告申请 %s 份', n); end if;
  select count(*) into n from query_draft d join snapshot_pitch x on x.id = d.pitch_id
    where d.status = 'pending' and exists (select 1 from seminar_organizer o where o.seminar = x.seminar and o.user_id = p_user);
  if n > 0 then items := items || format('待记入的质疑 %s 条', n); end if;
  select count(*) into n from term_reviewer t join term_review r2 on r2.id = t.review_id where t.user_id = p_user and t.signed_at is null and r2.status = 'open';
  if n > 0 then items := items || format('学期考核待出具意见 %s 份', n); end if;
  select count(*) into n from task t where t.assignee = p_user and t.status = 'open';
  if n > 0 then items := items || format('派给本人的任务 %s 项', n); end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '待我办理', 'items', to_jsonb(items))); end if;
  -- 五、一行账
  select coalesce(sum(a.amount), 0) into earned from coin_task_award a where a.user_id = p_user and (a.created_at at time zone 'Asia/Shanghai')::date = p_day - 1;
  left_days := per + 13 - p_day + 1;
  return jsonb_build_object('title', '今日 · ' || bj_day(p_day), 'tone', 'fyi', 'tag', '每日',
    'fields', jsonb_build_array(jsonb_build_array('昨天得名义币', trim_scale(earned)::text), jsonb_build_array('本回合还剩', left_days || ' 天')),
    'sections', sections,
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的待办', 'url', '#/', 'primary', true)));
end $function$;

-- decide_pitch
CREATE OR REPLACE FUNCTION public.decide_pitch(p_pitch uuid, p_accept boolean, p_note text DEFAULT NULL::text, p_format text DEFAULT 'oral'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; s snapshot; p project; sm seminar; nt text := nullif(btrim(coalesce(p_note, '')), ''); fm text := coalesce(p_format, 'oral'); fl text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者决定' using errcode = '42501'; end if;
  if x.status <> 'pending' then raise exception '这份提交已处理'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if s.period_start <> token_period(app_today()) then raise exception '往期的提交不再处理'; end if;
  if p_accept and fm not in ('oral','poster') then raise exception '接收的形式只有口头报告和海报两种'; end if;
  select * into p from project where id = s.project_id; select * into sm from seminar where code = x.seminar;
  update snapshot_pitch set status = case when p_accept then 'accepted' else 'declined' end, note = nt, decided_by = app_uid(), decided_at = now(),
    format = case when p_accept then fm end, minutes = case when p_accept then case fm when 'oral' then sm.oral_minutes else sm.poster_minutes end end where id = p_pitch;
  fl := case when p_accept then case fm when 'oral' then format('（口头报告，%s 分钟）', sm.oral_minutes) else format('（海报，%s 分钟）', sm.poster_minutes) end else '' end;
  perform notify_user(s.submitted_by, format('阶段稿%s：研究单元「%s」的第 %s 次阶段稿%s「%s」主题研讨会讨论%s', case when p_accept then '已接收' else '未接收' end,
    p.name, s.seq, case when p_accept then '已由' else '未被' end, sm.name, fl || case when nt is null then '' else '。说明：' || nt end));
  if p.owner_id is distinct from s.submitted_by then
    perform notify_user(p.owner_id, format('阶段稿%s：研究单元「%s」的第 %s 次阶段稿，「%s」主题研讨会%s', case when p_accept then '已接收' else '未接收' end, p.name, s.seq, sm.name, case when p_accept then '接收讨论' else '本期未接收，可在下一期重新提交' end));
  end if;
end $function$;

-- director_grant_failed
CREATE OR REPLACE FUNCTION public.director_grant_failed(p_version integer, p_error text, p_dead boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g feishu_user_grant; oid text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_user_grant set last_error = left(coalesce(p_error, '换新令牌失败'), 300), status = case when p_dead then 'error' else status end
  where purpose = 'director' and version = p_version returning * into g;
  if not found or not p_dead or g.error_notified_at is not null then return; end if;
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = g.user_id and active;
  if oid is not null then
    insert into feishu_outbox (target, payload, user_id) values (oid, jsonb_build_object('text',
      format('授权待重新办理：正则以你的身份管理中心日历和会议妙记的授权已失效（%s）。在此之前，中心日历写不进去、会议妙记读不到。请在「阶段稿与质疑」页点「授权正则」重新授权', left(coalesce(p_error, ''), 80)),
      'url', '#/iterate', 'btn', '重新授权', 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), g.user_id);
  end if;
  update feishu_user_grant set error_notified_at = now() where purpose = 'director';
end $function$;

-- draft_merge
CREATE OR REPLACE FUNCTION public.draft_merge(p_keep uuid, p_others uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k query_draft := draft_for_organizer(p_keep); o uuid; d query_draft; first_at timestamptz := k.created_at; first_by uuid := k.author_id; others uuid[] := '{}';
begin
  if coalesce(array_length(p_others, 1), 0) = 0 then raise exception '请选择要并进来的质疑'; end if;
  foreach o in array p_others loop
    if o = p_keep then continue; end if;
    d := draft_for_organizer(o);
    if d.pitch_id <> k.pitch_id then raise exception '只能合并同一份阶段稿的质疑'; end if;
    if d.created_at < first_at and d.author_id is not null then first_at := d.created_at; first_by := d.author_id; end if;
    others := others || d.author_id;
    update query_draft set status = 'merged', merged_into = p_keep where id = o;
  end loop;
  others := array(select distinct x from unnest(others || k.author_id) x where x is not null and x is distinct from first_by);
  update query_draft set author_id = first_by, axis = coalesce(axis, (select d2.axis from query_draft d2 where d2.id = any(p_others) and d2.axis is not null limit 1)),
    merged_authors = array(select distinct x from unnest(merged_authors || others) x), created_at = least(created_at, first_at)
  where id = p_keep;
end $function$;

-- material_save
CREATE OR REPLACE FUNCTION public.material_save(p_pitch uuid, p_token text, p_name text, p_kind text, p_size bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare old text;
begin
  if not material_can_upload(p_pitch) then raise exception '附件由报告人（接收以后）或该研讨会的组织者上传' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  select file_token into old from pitch_material where pitch_id = p_pitch;
  insert into pitch_material (pitch_id, file_token, name, kind, size, uploaded_by) values (p_pitch, p_token, left(btrim(p_name), 200), p_kind, p_size, app_uid())
  on conflict (pitch_id) do update set file_token = excluded.file_token, name = excluded.name, kind = excluded.kind, size = excluded.size, uploaded_by = excluded.uploaded_by, uploaded_at = now();
  return case when old is distinct from p_token then old end;
end $function$;

-- material_upload_meta
CREATE OR REPLACE FUNCTION public.material_upload_meta(p_pitch uuid)
 RETURNS TABLE(can_upload boolean, label text, title text, seq integer, period_start date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select material_can_upload(x.id), coalesce((select u.name from app_user u where u.id = s.person_id), p.name),
    case when s.person_id is not null then coalesce(s.title, '稿件') end, s.seq, s.period_start
  from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id where x.id = p_pitch;
end $function$;

-- meeting_live_tick
CREATE OR REPLACE FUNCTION public.meeting_live_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; e attend_event; k int := 0; st jsonb; h text; u text; ag text; c text;
  guard timestamptz := coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'schedule_live_from'), '-infinity');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 签到通知（上线保护时段里开始的不发）
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id
            where s.status = 'open' and s.signin_sent_at is null and x.ended_at is null and coalesce(s.starts_at, x.started_at) >= guard for update of s loop
    select * into e from attend_event where id = m.event_id;
    u := session_meet_url(m.id);
    ag := case when m.kind in ('seminar','council') then session_agenda_text(m.id) else '' end;
    perform session_post(session_targets(m.id), format('签到通知：%s已开始（%s 北京时间）%s。签到：打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的待办」点「签到」输入。线上参会、挂了飞书会议的自动签到。%s%s',
      session_name(m.kind, m.seminar), bj_at(e.started_at), case when m.theme is not null then '，主题：' || m.theme else '' end,
      case when u is not null then E'\n' || coalesce(session_meet_line(m.id), '') else '' end,
      case when m.kind = 'lecture' then '' when ag = '' then case when m.kind = 'council' then E'\n议程：没有待表决的议题。' else E'\n今日议程：还没有接收的阶段稿。' end else E'\n今日议程：\n' || ag end), '#/live/' || e.id, '进入会议现场',
      jsonb_strip_nulls(jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 已开会，请签到', 'tone', 'todo', 'tag', '签到',
        'fields', jsonb_build_array(jsonb_build_array('开始（北京时间）', bj_at(e.started_at)), jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')),
          jsonb_build_array('签到', '打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的待办」点「签到」输入。线上参会、挂了飞书会议的自动签到')),
        'list', case when m.kind <> 'lecture' then jsonb_build_object('title', '今日议程', 'items', session_items(m.id)) end,
        'buttons', session_buttons(jsonb_build_array(jsonb_build_object('text', '去签到', 'url', '#/live/' || e.id, 'primary', true)), m.id))));
    update meeting_session set signin_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 现场卡片：研讨会发本研讨会的群，联席会议发联席会议的群；没选群的不发
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id left join seminar sm on sm.code = s.seminar
            where s.kind in ('seminar','council') and s.status = 'open' and x.ended_at is null and coalesce(s.starts_at, x.started_at) >= guard
              and (case when s.kind = 'council' then council_chat() else sm.chat_id end) is not null for update of s loop
    st := case when m.kind = 'council' then council_live_state(m.id) else session_live_state(m.id) end; h := md5(st::text);
    if h is distinct from m.live_hash and (m.live_sent_at is null or app_now() - m.live_sent_at >= interval '1 minute') then
      perform session_live_queue(m.id, st);
      update meeting_session set live_hash = h, live_sent_at = app_now() where id = m.id;
      k := k + 1;
    end if;
  end loop;
  -- 散会：卡片收尾，在那个群发散会小结
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id
            where s.kind in ('seminar','council') and s.status = 'done' and s.final_sent_at is null and x.ended_at is not null for update of s loop
    c := case when m.kind = 'council' then council_chat() else (select chat_id from seminar where code = m.seminar) end;
    if c is not null and m.live_hash is not null then
      st := case when m.kind = 'council' then council_live_state(m.id) else session_live_state(m.id) end;
      perform session_live_queue(m.id, st);
      if m.kind = 'council' then
        perform session_post(array[c], format('联席会议散会：联席会议已散会。出席 %s 人；议程 %s 项，已表决或办结 %s 项。', st->>'present', st->>'total', st->>'done'), st->>'url', '查看会议现场');
      else
        perform session_post(array[c], format('研讨会散会：%s已散会。出席 %s 人；讨论完 %s / %s 份阶段稿，记入质疑 %s 条；待记入的质疑 %s 条，由组织者在会议现场页核对记入。',
          st->>'name', st->>'present', st->>'done', st->>'total', st->>'queries', st->>'drafts'), st->>'url', '查看会议现场');
      end if;
    end if;
    update meeting_session set final_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end $function$;

-- meeting_schedule_tick
CREATE OR REPLACE FUNCTION public.meeting_schedule_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; e attend_event; k int := 0; v_id uuid; who uuid; cal boolean := (select value #>> '{}' from path_param where key = 'calendar_id') is not null;
  guard timestamptz := (select (value #>> '{}')::timestamptz from path_param where key = 'schedule_live_from');
  aguard timestamptz := coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'agenda_from'), '-infinity');
  h text; pend int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  k := k + series_materialize();
  -- 设了中心日历以后，还没上日历的往后各场补写
  if cal then
    for m in select * from meeting_session s where s.status = 'scheduled' and s.held_on >= app_today() and s.cal_event_id is null
              and not exists (select 1 from calendar_job j where j.session_id = s.id) loop
      perform calendar_enqueue(m.id, 'upsert');
    end loop;
  end if;
  -- 到点自动开会：同一类会已经有人手动开着的，挂上那一场。上线保护时段里开始的不自动开
  for m in select * from meeting_session where status = 'scheduled' and starts_at is not null and starts_at <= app_now() and app_now() < session_end(meeting_session)
            and starts_at >= coalesce(guard, '-infinity') for update loop
    select * into e from attend_event where kind = m.kind and seminar is not distinct from m.seminar and ended_at is null and not exists (select 1 from meeting_session x where x.event_id = attend_event.id) order by started_at desc limit 1;
    if found then perform session_link_event(m.id, e.id); k := k + 1; continue; end if;
    who := coalesce(m.scheduled_by, (select updated_by from meeting_series where id = m.series_id),
      (select user_id from seminar_organizer where seminar = m.seminar order by set_at, user_id limit 1),
      (select id from app_user where role = 'director' and active order by id limit 1));
    if who is null then continue; end if;
    insert into attend_event (kind, seminar, held_on, title, recorded_by, started_at, code, code_until)
    values (m.kind, m.seminar, (m.starts_at at time zone 'Asia/Shanghai')::date, case when m.kind <> 'seminar' then m.theme end, who, app_now(), meeting_new_code(),
      greatest(app_now() + interval '3 hours', session_end(m) + interval '1 hour')) returning id into v_id;
    perform session_link_event(m.id, v_id);
    update meeting_session set auto_opened = true where id = m.id;
    k := k + 1;
  end loop;
  -- 开会时间已过、没有开的
  update meeting_session set status = 'missed', updated_at = now()
  where status = 'scheduled' and ((starts_at is not null and app_now() >= session_end(meeting_session)) or (starts_at is null and held_on < app_today()));
  -- 超时自动散会：开始后时长加 60 分钟（时间未定的讲座按开会时刻算）
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id
            where s.status = 'open' and x.ended_at is null and app_now() >= coalesce(s.starts_at, x.started_at) + make_interval(mins => s.minutes + 60) loop
    perform meeting_close(m.event_id);
    update meeting_session set auto_ended = true where id = m.id;
    k := k + 1;
  end loop;
  -- 征稿（联席会议通知）：开会前 72 小时；日历上的视频会议建好了、或没设日历、或写日历出了问题、或已等了 10 分钟
  for m in select * from meeting_session s where s.kind in ('seminar','council') and s.status = 'scheduled' and s.cfp_sent_at is null
            and session_soon(s.starts_at) and s.starts_at > app_now()
            and (s.cal_url is not null or not cal or s.created_at < app_now() - interval '10 minutes'
                 or exists (select 1 from calendar_job j where j.session_id = s.id and j.status = 'failed')
                 or not exists (select 1 from calendar_job j where j.session_id = s.id and j.status = 'queued')) loop
    perform session_send_cfp(m.id); k := k + 1;
  end loop;
  -- 截止前约 24 小时提醒一次；截止距征稿（或改截止）不足 24 小时的不提醒
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and cfp_sent_at is not null and remind_sent_at is null
            and app_now() >= cfp_until - interval '24 hours' and app_now() < cfp_until and cfp_until - greatest(cfp_sent_at, coalesce(cfp_basis, cfp_sent_at)) > interval '24 hours' for update loop
    perform session_card_send(m.id, 'remind');
    update meeting_session set remind_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 报告申请截止时：还有待决定的报告申请的，私信该研讨会的组织者一次（截止没填的不发，只在议程发出时提醒）
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and starts_at is not null and cfp_until is not null and host_remind_sent_at is null
            and app_now() >= cfp_until and app_now() < starts_at - interval '1 hour' and cfp_until >= aguard and session_soon(starts_at) for update loop
    pend := session_pending_pitches(m.id);
    if pend = 0 then continue; end if;
    perform session_host_dm(m.id, format('研讨会报告申请待处理：%s征稿已截止，本场还有 %s 份报告申请待你决定接收（口头报告或海报），请在开会前一小时议程发出前处理完。', session_name(m.kind, m.seminar), pend));
    update meeting_session set host_remind_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 开会前一小时：议程发到研讨会的群和大群；还有待决定的报告申请的，再私信组织者
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and starts_at is not null and agenda_sent_at is null
            and app_now() >= starts_at - interval '1 hour' and app_now() < starts_at and starts_at - interval '1 hour' >= aguard and session_soon(starts_at) for update loop
    perform session_card_send(m.id, 'agenda');
    update meeting_session set agenda_sent_at = app_now(), agenda_edit_at = app_now(), agenda_hash = md5(session_items(m.id)::text),
      agenda_outbox = (select array_agg(o.id order by o.id) from feishu_outbox o where o.payload->'ref'->>'session' = m.id::text and o.payload->'ref'->>'kind' = 'agenda' and not (o.payload ? 'edit_of'))
    where id = m.id;
    pend := session_pending_pitches(m.id);
    if pend > 0 then
      perform session_host_dm(m.id, format('研讨会报告申请待处理：%s的议程已发出，还有 %s 篇没处理；现在接收的会更新到议程卡片上。', session_name(m.kind, m.seminar), pend));
      update meeting_session set host_remind2_sent_at = app_now() where id = m.id;
    end if;
    k := k + 1;
  end loop;
  -- 议程发出以后、开会以前，接收的报告有变的：原地改议程卡片，至多每分钟一次
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and agenda_sent_at is not null and app_now() < starts_at
            and (agenda_edit_at is null or app_now() - agenda_edit_at >= interval '1 minute') for update loop
    h := md5(session_items(m.id)::text);
    if h is not distinct from m.agenda_hash then continue; end if;
    perform session_refresh_agenda(m.id);
    update meeting_session set agenda_hash = h, agenda_edit_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 讲座预告：前一天上午十点以后发到大群
  for m in select * from meeting_session where kind = 'lecture' and status = 'scheduled' and starts_at is not null and preview_sent_at is null
            and app_now() >= ((held_on - 1) + time '10:00') at time zone 'Asia/Shanghai' and app_now() < starts_at and session_soon(starts_at) for update loop
    perform session_card_send(m.id, 'preview');
    update meeting_session set preview_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end $function$;

-- pitch_snapshot
CREATE OR REPLACE FUNCTION public.pitch_snapshot(p_snapshot uuid, p_seminars text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s snapshot; p project; c text; n int := 0; sm seminar;
begin
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (case when s.person_id is not null then s.person_id = app_uid() else p.owner_id = app_uid() or is_on_project(p.id) end) then raise exception '只有研究单元的负责人和名单里的人、或本人稿件的本人可以提交' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能提交本期的阶段稿'; end if;
  if coalesce(array_length(p_seminars, 1), 0) = 0 then raise exception '请选择研讨会'; end if;
  foreach c in array p_seminars loop
    select * into sm from seminar where code = c;
    if not found then raise exception '研讨会不存在'; end if;
    insert into snapshot_pitch (snapshot_id, seminar) values (s.id, c) on conflict do nothing;
    if found then
      n := n + 1;
      if true then
        perform notify_seminar(c, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请，请决定不接收，或接收为口头报告、海报', p.name, s.seq, sm.name));
      end if;
    end if;
  end loop;
  return n;
end $function$;

-- record_turn
CREATE OR REPLACE FUNCTION public.record_turn(p_pitch uuid, p_user uuid, p_result text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch;
begin
  select * into x from snapshot_pitch where id = p_pitch;
  if not found then raise exception '报告申请不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者点名' using errcode = '42501'; end if;
  if p_result not in ('query','pass') then raise exception '结果只有提了质疑、跳过两种'; end if;
  insert into speak_turn (pitch_id, user_id, result) values (p_pitch, p_user, p_result)
  on conflict (pitch_id, user_id) do update set result = case when speak_turn.result = 'query' then 'query' else excluded.result end, at = now();
end $function$;

-- save_personal_snapshot
CREATE OR REPLACE FUNCTION public.save_personal_snapshot(p_topic uuid, p_title text, p_link text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p project; per date := token_period(app_today()); s snapshot; t text := btrim(coalesce(p_title, '')); lk text := btrim(coalesce(p_link, '')); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_topic;
  if not found or p.layer = 'paper' or p.kind = 'public' or not p.active or p.proposed then raise exception '本人的稿件挂在一个已立项的课题之下'; end if;
  if t = '' or length(t) > 60 then raise exception '请写明是哪一项成果，如开题稿、综述、方案报告、立场论文，不超过 60 个字'; end if;
  if lk !~ '^https?://' then raise exception '请填写稿件的链接'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  select * into s from snapshot where project_id = p_topic and person_id = app_uid() and period_start = per for update;
  if found then
    if exists (select 1 from snapshot_pitch where snapshot_id = s.id and status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
    update snapshot set title = t, link = lk, note = nt, submitted_at = now() where id = s.id;
  else
    insert into snapshot (project_id, person_id, title, period_start, seq, link, note, submitted_by)
    values (p_topic, app_uid(), t, per, coalesce((select max(seq) from snapshot where project_id = p_topic and person_id = app_uid()), 0) + 1, lk, nt, app_uid()) returning * into s;
    insert into snapshot_author (snapshot_id, user_id) values (s.id, app_uid());
    perform notify_user(p.owner_id, format('本人稿件：%s 在课题「%s」之下交了本人稿件「%s」的第 %s 次阶段稿，由课题负责人指导', (select name from app_user where id = app_uid()), p.name, t, s.seq));
  end if;
  return s.id;
end $function$;

-- save_snapshot
CREATE OR REPLACE FUNCTION public.save_snapshot(p_project uuid, p_link text, p_note text DEFAULT NULL::text, p_authors uuid[] DEFAULT NULL::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p project; per date := token_period(app_today()); s snapshot; a uuid; lk text := btrim(coalesce(p_link, '')); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '阶段稿只由已成立的研究单元提交'; end if;
  if not (p.owner_id = app_uid() or is_on_project(p_project)) then raise exception '只有研究单元的负责人和名单里的人可以提交阶段稿' using errcode = '42501'; end if;
  if lk !~ '^https?://' then raise exception '请填写稿件的链接'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  foreach a in array coalesce(p_authors, array[app_uid()]) loop
    if not (is_on_project(p_project, a) or p.owner_id = a) then raise exception '有改动的人须在研究单元的名单里'; end if;
  end loop;
  select * into s from snapshot where project_id = p_project and period_start = per for update;
  if found then
    if exists (select 1 from snapshot_pitch where snapshot_id = s.id and status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
    update snapshot set link = lk, note = nt, submitted_by = app_uid(), submitted_at = now() where id = s.id;
    delete from snapshot_author where snapshot_id = s.id;
  else
    insert into snapshot (project_id, period_start, seq, link, note, submitted_by)
    values (p_project, per, coalesce((select max(seq) from snapshot where project_id = p_project), 0) + 1, lk, nt, app_uid()) returning * into s;
  end if;
  insert into snapshot_author (snapshot_id, user_id) select s.id, x from unnest(coalesce(p_authors, array[app_uid()])) x on conflict do nothing;
  return s.id;
end $function$;

-- session_agenda
CREATE OR REPLACE FUNCTION public.session_agenda(p_session uuid)
 RETURNS TABLE(pitch_id uuid, ord integer, label text, fmt text, status text, minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select x.id, (row_number() over (order by case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id))::int,
         coalesce(case when s.person_id is not null then (select name from app_user where id = s.person_id) || ' · ' || coalesce(s.title, '稿件') end, p.name),
         case x.format when 'oral' then '口头报告' when 'poster' then '海报' else '' end, x.status, x.minutes
  from meeting_session m
  join snapshot_pitch x on x.seminar = m.seminar and x.status in ('accepted','closed')
  join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
  where m.id = p_session and m.kind = 'seminar' and s.period_start = token_period(m.held_on)
    and (x.meeting_id is null or x.meeting_id is not distinct from m.event_id)
$function$;

-- session_card_json
CREATE OR REPLACE FUNCTION public.session_card_json(p_session uuid, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  if p_kind = 'cfp' and m.kind = 'seminar' then
    return jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 征稿', 'tone', 'post', 'tag', '征稿',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('报告截止（北京时间）', bj_at(m.cfp_until)), jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')),
        jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('说明', coalesce(m.note, '')),
        jsonb_build_array('报告申请办法', '「阶段稿与质疑」页提交本期阶段稿，再点「提交报告申请」，勾选「' || (select name from seminar where code = m.seminar) || '」')),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      -- 征稿卡片只有一个按钮：提交阶段稿
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交阶段稿', 'url', '#/iterate', 'primary', true)));
  elsif p_kind = 'cfp' then
    return jsonb_build_object('title', '联席会议 · 通知', 'tone', 'post', 'tag', '通知',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('说明', coalesce(m.note, ''))),
      'list', jsonb_build_object('title', '议程（已附议、待会上表决的议题；开会前附议的一并列入）', 'items', session_items(m.id)),
      'buttons', session_buttons(jsonb_build_array(jsonb_build_object('text', '查看议程', 'url', '#/council', 'primary', true)), m.id));
  elsif p_kind = 'agenda' then
    -- 开会前一小时的议程：口头报告在前、海报在后；还没有接收的写一行
    return jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 议程', 'tone', 'post', 'tag', '议程',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('主题', coalesce(m.theme, ''))),
      'list', case when jsonb_array_length(session_items(m.id)) = 0 then jsonb_build_object('title', '议程', 'items', jsonb_build_array('本场还没有接收的报告。'), 'muted', true)
                   else jsonb_build_object('title', '议程', 'items', session_items(m.id)) end,
      'buttons', session_buttons(jsonb_build_array(jsonb_build_object('text', '查看议程', 'url', '#/seminar/' || m.seminar, 'primary', true)), m.id));
  elsif p_kind = 'remind' then
    return jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 征稿提醒', 'tone', 'remind', 'tag', '提醒',
      'fields', jsonb_build_array(jsonb_build_array('报告截止（北京时间）', bj_at(m.cfp_until)), jsonb_build_array('开会（北京时间）', bj_at(m.starts_at)),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), ''))),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交阶段稿', 'url', '#/iterate', 'primary', true)));
  else
    return jsonb_build_object('title', '周日讲座 · 预告', 'tone', 'post', 'tag', '预告',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('题目', coalesce(m.theme, ''))),
      'buttons', session_buttons('[]'::jsonb, m.id));
  end if;
end $function$;

-- session_card_text
CREATE OR REPLACE FUNCTION public.session_card_text(p_session uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; ag text;
begin
  select * into m from meeting_session where id = p_session;
  if p_kind = 'cfp' and m.kind = 'seminar' then return session_cfp_text(m.id);
  elsif p_kind = 'cfp' then
    ag := session_agenda_text(m.id);
    return format('联席会议通知：联席会议定于 %s（北京时间）召开，时长 %s 分钟。%s%s', bj_at(m.starts_at), m.minutes, coalesce(session_meet_line(m.id), ''),
      case when ag = '' then E'\n议程：还没有已附议待表决的议题，开会前附议的列入。' else E'\n议程：\n' || ag end);
  elsif p_kind = 'agenda' then
    ag := session_agenda_text(m.id);
    return format('研讨会议程：%s %s（北京时间）开会，时长 %s 分钟。%s', session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, coalesce(session_meet_line(m.id), ''))
      || E'\n议程：' || case when ag = '' then '本场还没有接收的报告。' else E'\n' || ag end;
  elsif p_kind = 'remind' then
    return format('研讨会征稿提醒：%s的报告 %s（北京时间）截止，会议 %s（北京时间）召开。还没提交报告申请的，在正则「阶段稿与质疑」页提交本期阶段稿，再点「提交报告申请」。',
      session_name(m.kind, m.seminar), bj_at(m.cfp_until), bj_at(m.starts_at));
  else
    return format('讲座预告：周日讲座 %s（北京时间）%s，时长 %s 分钟。%s', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, m.minutes,
      coalesce(session_meet_line(m.id), ''));
  end if;
end $function$;

-- session_cfp_text
CREATE OR REPLACE FUNCTION public.session_cfp_text(p_session uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select format('研讨会征稿：%s定于 %s（北京时间）召开，时长 %s 分钟。报告截止：%s（北京时间）。%s%s%s', session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until),
    case when m.theme is not null then '主题：' || m.theme || '。' else '' end, case when m.note is not null then m.note || '。' else '' end,
    coalesce(session_meet_line(m.id), ''))
    || E'\n' || format('报告申请办法：在正则「阶段稿与质疑」页提交本期阶段稿，再点「提交报告申请」，勾选「%s」；组织者决定接收为口头报告或海报，接收的列入这一场的议程。', (select name from seminar where code = m.seminar))
  from meeting_session m where m.id = p_session
$function$;

-- session_host_dm
CREATE OR REPLACE FUNCTION public.session_host_dm(p_session uuid, p_text text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  insert into feishu_outbox (target, payload, user_id)
  select coalesce(u.feishu_union_id, u.feishu_open_id),
         jsonb_build_object('text', p_text, 'url', '#/iterate', 'btn', '去处理报告申请', 'kind', 'todo', 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
           'ref', jsonb_build_object('session', p_session, 'kind', 'host')), u.id
  from meeting_session m join seminar_organizer o on o.seminar = m.seminar join app_user u on u.id = o.user_id
  where m.id = p_session and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null;
  get diagnostics n = row_count;
  return n;
end $function$;

-- session_live_state
CREATE OR REPLACE FUNCTION public.session_live_state(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; e attend_event; cur uuid; act timestamptz; ph text; pres text; pos jsonb; k text;
begin
  select * into m from meeting_session where id = p_session;
  select * into e from attend_event where id = m.event_id;
  select d.pos into pos from meeting_deck d where d.event_id = e.id;
  k := split_part(coalesce(pos->>'key', ''), ':', 1);
  if k in ('title','prior','pages','queries','pick','settle') then
    select a.pitch_id into cur from session_agenda(p_session) a join snapshot_pitch x on x.id = a.pitch_id
    where a.pitch_id::text = split_part(pos->>'key', ':', 2) and x.status = 'accepted';
  end if;
  if cur is not null then
    ph := case when k in ('queries','pick') then '质疑' when k = 'settle' then '办结' else '报告' end;
  else
    select a.pitch_id, (select max(d.created_at) from query_draft d where d.pitch_id = x.id and d.source = 'card') into cur, act
    from session_agenda(p_session) a join snapshot_pitch x on x.id = a.pitch_id
    where x.status = 'accepted' order by 2 desc nulls last, a.ord limit 1;
    ph := '报告';
  end if;
  if cur is not null then
    select coalesce((select name from app_user where id = s.person_id), (select string_agg(u.name, '、' order by u.name) from snapshot_author sa join app_user u on u.id = sa.user_id where sa.snapshot_id = s.id))
      into pres from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id = cur;
  end if;
  return jsonb_build_object(
    'name', session_name(m.kind, m.seminar), 'theme', m.theme, 'started', bj_at(e.started_at), 'url', '#/live/' || e.id, 'ended', e.ended_at is not null,
    'present', (select count(*) from attend where event_id = e.id and status = 'present'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('label', a.label, 'fmt', a.fmt, 'done', a.status = 'closed', 'cur', a.pitch_id = cur) order by a.ord), '[]') from session_agenda(p_session) a),
    'done', (select count(*) from session_agenda(p_session) a where a.status = 'closed'),
    'total', (select count(*) from session_agenda(p_session)),
    'cur', case when cur is not null then jsonb_build_object('label', (select a.label from session_agenda(p_session) a where a.pitch_id = cur), 'phase', ph, 'presenter', pres,
      'queries', (select count(*) from query_draft d where d.pitch_id = cur and d.source = 'card' and d.status in ('pending','accepted'))) end,
    'queue', '[]'::jsonb,
    'queries', (select count(*) from query qq join session_agenda(p_session) a on a.pitch_id = qq.pitch_id),
    'drafts', (select count(*) from query_draft d join session_agenda(p_session) a on a.pitch_id = d.pitch_id where d.status = 'pending'));
end $function$;

-- session_notify_cancel
CREATE OR REPLACE FUNCTION public.session_notify_cancel(p_session uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; why text := case when nullif(btrim(coalesce(p_reason, '')), '') is not null then '原因：' || btrim(p_reason) || '。' else '' end;
begin
  select * into m from meeting_session where id = p_session;
  -- 只通知 72 小时内的；研讨会、联席会议还没发过通知的也不发
  if m.kind = 'seminar' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(session_targets(m.id), format('研讨会取消：原定 %s（北京时间）的%s取消。%s已接收的阶段稿可等下一场，或交给其他研讨会。', bj_at(m.starts_at), session_name(m.kind, m.seminar), why), '#/seminar/' || m.seminar, '查看研讨会');
  elsif m.kind = 'council' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(array['group'], format('联席会议取消：原定 %s（北京时间）的联席会议取消。%s议程上的议题转到下次会议。', bj_at(m.starts_at), why), '#/council', '查看联席会议');
  elsif m.kind = 'lecture' and (session_soon(m.starts_at) or (m.starts_at is null and m.held_on <= app_today() + 3)) then
    perform session_post(array['group'], format('讲座取消：原定 %s 的周日讲座取消。%s', case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, why));
  end if;
end $function$;

-- set_card_round
CREATE OR REPLACE FUNCTION public.set_card_round(p_pitch uuid, p_open boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者开始或结束写卡' using errcode = '42501'; end if;
  if p_open and x.status <> 'accepted' then raise exception '只有接收讨论、尚未结束的阶段稿可以写卡'; end if;
  if p_open then update snapshot_pitch set card_round = false where seminar = x.seminar and card_round and id <> p_pitch; end if;
  update snapshot_pitch set card_round = coalesce(p_open, false) where id = p_pitch;
end $function$;

-- set_seminar_organizers
CREATE OR REPLACE FUNCTION public.set_seminar_organizers(p_seminar text, p_users uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s seminar; u uuid;
begin
  if app_role() is distinct from 'director' then raise exception '组织者由中心负责人指定' using errcode = '42501'; end if;
  select * into s from seminar where code = p_seminar for update;
  if not found then raise exception '研讨会不存在'; end if;
  if coalesce(array_length(p_users, 1), 0) < 2 then raise exception '每个研讨会至少两位组织者'; end if;
  foreach u in array p_users loop
    if not organizer_rank_ok(u) then raise exception '组织者由 Researcher 及以上担任，Director 不参与组织：%', (select name from app_user where id = u); end if;
  end loop;
  for u in select user_id from seminar_organizer where seminar = p_seminar and not (user_id = any(p_users)) loop
    delete from seminar_organizer where seminar = p_seminar and user_id = u;
  end loop;
  foreach u in array p_users loop
    insert into seminar_organizer (seminar, user_id, set_by) values (p_seminar, u, app_uid()) on conflict do nothing;
    if found then perform notify_user(u, format('研讨会组织者：你已被指定为「%s」主题研讨会的组织者之一，与其他组织者一起接收报告申请、决定口头报告或海报、开会并记入质疑', s.name)); end if;
  end loop;
  update seminar set updated_at = now() where code = p_seminar;
end $function$;

-- snapshot_pdf_todo
CREATE OR REPLACE FUNCTION public.snapshot_pdf_todo()
 RETURNS TABLE(snapshot_id uuid, link text, status text, ticket text, doc_token text, doc_type text, label text, title text, seq integer, period_start date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query with t as (
    update snapshot_pdf j set tries = j.tries + 1, updated_at = now()
    where j.snapshot_id in (select k.snapshot_id from snapshot_pdf k where k.status in ('queued','running') order by k.updated_at limit 5 for update skip locked)
    returning j.snapshot_id, j.link, j.status, j.ticket, j.doc_token, j.doc_type)
  select t.snapshot_id, t.link, t.status, t.ticket, t.doc_token, t.doc_type, coalesce((select u.name from app_user u where u.id = s.person_id), p.name),
    case when s.person_id is not null then coalesce(s.title, '稿件') end, s.seq, s.period_start
  from t join snapshot s on s.id = t.snapshot_id join project p on p.id = s.project_id;
end $function$;

-- submit_query_card
CREATE OR REPLACE FUNCTION public.submit_query_card(p_pitch uuid, p_axis text, p_body text, p_page integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; b text := btrim(coalesce(p_body, '')); ax text := nullif(btrim(coalesce(p_axis, '')), ''); v_id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch;
  if not found or x.status <> 'accepted' then raise exception '只能对正在讨论的阶段稿提质疑'; end if;
  if ax is not null and axis_label(ax) is null then raise exception '理、据、体、用之外的归类不对'; end if;
  if b = '' or length(b) > 500 then raise exception '请写明质疑，不超过 500 个字'; end if;
  if p_page is not null and (p_page < 1 or p_page > 5000) then raise exception '页码不对'; end if;
  insert into query_draft (pitch_id, axis, body, author_id, page) values (p_pitch, ax, b, app_uid(), p_page) returning query_draft.id into v_id;
  return v_id;
end $function$;

-- submit_query_draft
CREATE OR REPLACE FUNCTION public.submit_query_draft(p_pitch uuid, p_axis text, p_body text, p_parent uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; b text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch;
  if not found or x.status <> 'accepted' then raise exception '只能对正在讨论的阶段稿提质疑'; end if;
  if axis_label(p_axis) is null then raise exception '请指明针对理、据、体、用中的哪一问'; end if;
  if b = '' or length(b) > 500 then raise exception '请写明质疑，不超过 500 个字'; end if;
  insert into query_draft (pitch_id, axis, body, parent_id, author_id) values (p_pitch, p_axis, b, p_parent, app_uid()) returning query_draft.id into v_id;
  return v_id;
end $function$;

-- submit_review
CREATE OR REPLACE FUNCTION public.submit_review(p_snapshot uuid, p_body text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s snapshot; p project; b text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if p.owner_id = app_uid() or is_on_project(p.id) then raise exception '审阅的是其他研究单元的阶段稿'; end if;
  if b = '' or length(b) > 500 then raise exception '请写明意见，不超过 500 个字'; end if;
  insert into review_note (snapshot_id, author_id, day, body) values (p_snapshot, app_uid(), app_today(), b) returning review_note.id into v_id;
  perform notify_user(p.owner_id, format('审阅意见：%s 对研究单元「%s」的第 %s 次阶段稿提了意见：%s', (select name from app_user where id = app_uid()), p.name, s.seq, left(b, 80)));
  return v_id;
end $function$;

-- transcript_extract_todo
CREATE OR REPLACE FUNCTION public.transcript_extract_todo()
 RETURNS TABLE(event_id uuid, seminar_name text, held_on date, body text, pitches jsonb, attendees jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select t.event_id, sm.name, e.held_on, t.body,
    (select coalesce(jsonb_agg(jsonb_build_object('id', x.id,
        'label', coalesce((select name from app_user where id = s.person_id) || ' · ' || coalesce(s.title, '稿件'), p.name),
        'format', x.format, 'authors', (select coalesce(jsonb_agg(u.name order by u.name), '[]') from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id))
        order by x.format nulls last, x.decided_at), '[]')
     from meeting_pitches(t.event_id) x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id),
    (select coalesce(jsonb_agg(u.name order by u.name), '[]') from attend a join app_user u on u.id = a.user_id where a.event_id = t.event_id and a.status = 'present')
  from meeting_transcript t join attend_event e on e.id = t.event_id join seminar sm on sm.code = e.seminar
  where t.body is not null and t.extracted_at is null
  order by t.fetched_at limit 1;
end $function$;

-- trg_organizer_pending
CREATE OR REPLACE FUNCTION public.trg_organizer_pending()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
begin
  if new.user_id is null or (tg_op = 'UPDATE' and old.user_id is not distinct from new.user_id) then return new; end if;
  for r in select p.seminar, s.name from seminar_organizer_pending p join seminar s on s.code = p.seminar where p.person_id = new.id loop
    if organizer_rank_ok(new.user_id) then
      insert into seminar_organizer (seminar, user_id, set_by) select r.seminar, new.user_id, p.set_by from seminar_organizer_pending p where p.seminar = r.seminar and p.person_id = new.id on conflict do nothing;
      perform notify_sys(new.user_id, format('研讨会组织者：你已被指定为「%s」主题研讨会的组织者之一，与其他组织者一起接收报告申请、决定口头报告或海报、开会并记入质疑', r.name));
    end if;
    delete from seminar_organizer_pending where seminar = r.seminar and person_id = new.id;
  end loop;
  return new;
end $function$;

-- undo_pitch_decision
CREATE OR REPLACE FUNCTION public.undo_pitch_decision(p_pitch uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x snapshot_pitch; s snapshot; p project; sm seminar; was text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者撤回' using errcode = '42501'; end if;
  if x.status = 'closed' then raise exception '已结束讨论的不能撤回'; end if;
  if x.status not in ('accepted','declined') then raise exception '这份提交还没有决定'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if s.period_start <> token_period(app_today()) then raise exception '往期的提交不再处理'; end if;
  if x.status = 'accepted' then
    if x.card_round then raise exception '正在写卡，先收卡'; end if;
    if exists (select 1 from query where pitch_id = p_pitch)
       or exists (select 1 from query_draft where pitch_id = p_pitch and status in ('pending','accepted'))
       or exists (select 1 from speak_turn where pitch_id = p_pitch) then
      raise exception '这份已开始讨论（记入过质疑、有人交了质疑或点过名），不能撤回接收';
    end if;
  end if;
  was := x.status;
  update snapshot_pitch set status = 'pending', note = null, decided_by = null, decided_at = null, format = null, minutes = null where id = p_pitch;
  select * into p from project where id = s.project_id; select * into sm from seminar where code = x.seminar;
  perform notify_user(s.submitted_by, format('阶段稿改回待定：研究单元「%s」的第 %s 次阶段稿，「%s」主题研讨会的组织者撤回了%s的决定，改回待定，将重新决定',
    p.name, s.seq, sm.name, case when was = 'accepted' then '接收' else '不接收' end));
  if p.owner_id is distinct from s.submitted_by then
    perform notify_user(p.owner_id, format('阶段稿改回待定：研究单元「%s」的第 %s 次阶段稿，「%s」主题研讨会改回待定，将重新决定', p.name, s.seq, sm.name));
  end if;
end $function$;

-- withdraw_snapshot
CREATE OR REPLACE FUNCTION public.withdraw_snapshot(p_snapshot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s snapshot; p project; x record; lbl text;
begin
  select * into s from snapshot where id = p_snapshot for update;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (case when s.person_id is not null then s.person_id = app_uid() else p.owner_id = app_uid() or is_on_project(p.id) end) then
    raise exception '只有研究单元的负责人和名单里的人、或本人稿件的本人可以撤回阶段稿' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能撤回本期的阶段稿'; end if;
  if exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status in ('accepted','closed')) then raise exception '已被研讨会接收的阶段稿不能撤回；可以修改阶段稿'; end if;
  if exists (select 1 from review_note r where r.snapshot_id = s.id) then raise exception '已有人审阅这份阶段稿，不能撤回；可以修改阶段稿'; end if;
  lbl := case when s.person_id is not null then format('%s 的稿件「%s」', (select name from app_user where id = s.person_id), coalesce(s.title, '稿件')) else format('研究单元「%s」', p.name) end;
  for x in select k.id, k.seminar, (select name from seminar where code = k.seminar) as sname from snapshot_pitch k where k.snapshot_id = s.id and k.status = 'pending' loop
    perform notify_user(o.user_id, format('报告申请已撤回：%s撤回了第 %s 次阶段稿，投到「%s」主题研讨会的报告申请一并撤回，不必再决定', lbl, s.seq, x.sname)) from seminar_organizer o where o.seminar = x.seminar;
  end loop;
  delete from pitch_material where pitch_id in (select k.id from snapshot_pitch k where k.snapshot_id = s.id);
  delete from snapshot_pitch where snapshot_id = s.id;
  delete from snapshot where id = s.id;
end $function$;

