-- 允许用本期阶段稿提前申请（0276，黄济民）：下一期一开头的研讨会（如 12-07 17:00、12-08 21:00），征稿在上一期就发出，
-- 现在可以用上一期的阶段稿提前提交报告申请。
--   一、snapshot_pitch.target_period：提前申请的那一场所在的那一期（阶段稿是上一期的）；平常为空。凡是按「哪一期」挑报告申请的地方，
--       一律按 coalesce(target_period, 阶段稿的那一期)：议程、待决定的条数、自动取消、会议现场、本人是否已申请、日常任务的「在会上展示」、每日卡片。
--       提前申请的只算那一场所在的一期，不出现在本期同一研讨会的场次里。
--   二、提交报告申请：本场那一期或上一期的阶段稿都可以；同一份稿件同一场只申请一次（提前申请过的，新一期的阶段稿不再重复）；再往后一期的场次仍不收。
--   三、组织者决定、撤回按本场那一期判断「往期」，提前申请的在上一期里也能处理。
--   四、办结（close_pitch）不变：质疑记在阶段稿那一期，此前未回应的按阶段稿那一期判断，名义币照旧。

alter table snapshot_pitch add column target_period date check (target_period is null or target_period = token_period(target_period));

-- apply_closed
CREATE OR REPLACE FUNCTION public.apply_closed(p_session uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when m.id is null then '这个研讨会还没有排下一场'
              when m.status <> 'scheduled' then '本场已经开会或取消了'
              when m.cfp_until is null or m.cfp_until <= app_now() then '本场报告申请已截止'
              when token_period(m.held_on) > token_period(app_today()) + 14 then format('本场在 %s 起的一期，还早；上一期开始后可以用那一期的阶段稿提前申请', bj_day(token_period(m.held_on)))
              when token_period(m.held_on) < token_period(app_today()) then '本场已经过去了' end
  from (select 1) z left join meeting_session m on m.id = p_session
$function$;

-- apply_done
CREATE OR REPLACE FUNCTION public.apply_done(p_user uuid, p_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from meeting_session m join snapshot_pitch x on x.seminar = m.seminar join snapshot s on s.id = x.snapshot_id
    where m.id = p_session and coalesce(x.target_period, s.period_start) = token_period(m.held_on) and apply_mine(p_user, s.id))
$function$;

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
  where m.id = p_session and m.kind = 'seminar' and coalesce(x.target_period, s.period_start) = token_period(m.held_on)
    and (x.meeting_id is null or x.meeting_id is not distinct from m.event_id)
$function$;

-- meeting_pitches
CREATE OR REPLACE FUNCTION public.meeting_pitches(p_event uuid)
 RETURNS SETOF snapshot_pitch
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select x.* from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join attend_event e on e.id = p_event
  where e.kind = 'seminar' and x.seminar = e.seminar and x.status in ('accepted','closed')
    and (x.meeting_id = p_event or (x.meeting_id is null and coalesce(x.target_period, s.period_start) = token_period(e.held_on)))
$function$;

-- session_pending_pitches
CREATE OR REPLACE FUNCTION public.session_pending_pitches(p_session uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*)::int from meeting_session m join snapshot_pitch x on x.seminar = m.seminar and x.status = 'pending'
    join snapshot s on s.id = x.snapshot_id
  where m.id = p_session and m.kind = 'seminar' and coalesce(x.target_period, s.period_start) = token_period(m.held_on)
$function$;

-- session_auto_cancel_empty
CREATE OR REPLACE FUNCTION public.session_auto_cancel_empty()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce((select (value #>> '{}')::boolean from path_param where key = 'auto_cancel_empty_seminar'), true) is not true then return 0; end if;
  for m in select s.* from meeting_session s where s.kind = 'seminar' and s.status = 'scheduled' and s.auto_cancel and s.cfp_until is not null
             and s.cfp_until <= app_now() and app_now() < s.starts_at
             and not exists (select 1 from snapshot_pitch x join snapshot sn on sn.id = x.snapshot_id
                             where x.seminar = s.seminar and x.status in ('pending','accepted') and coalesce(x.target_period, sn.period_start) = token_period(s.held_on)
                               and (x.meeting_id is null or x.meeting_id is not distinct from s.event_id)) loop
    perform cancel_session(m.id, '本场截止时没有报告申请');
    n := n + 1;
  end loop;
  return n;
end $function$;

-- apply_info
CREATE OR REPLACE FUNCTION public.apply_info(p_seminar text, p_session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sm seminar; m meeting_session; nx meeting_session; why text; per date := token_period(app_today()); u uuid := app_uid(); sp date;
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into sm from seminar where code = p_seminar;
  if not found then raise exception '研讨会不存在'; end if;
  if p_session is not null then
    select * into m from meeting_session where id = p_session and kind = 'seminar' and seminar = p_seminar;
    if not found then raise exception '这一场不是这个研讨会的'; end if;
  else
    select * into m from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and starts_at > app_now() order by (cfp_until > app_now()) desc, starts_at limit 1;
  end if;
  why := apply_closed(m.id);
  sp := coalesce(token_period(m.held_on), per);   -- 本场那一期；可以用这一期或上一期的阶段稿（0276：提前申请）
  if why is not null then
    select * into nx from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and cfp_until > app_now()
      and (m.id is null or (starts_at > m.starts_at and id <> m.id)) order by starts_at limit 1;
  end if;
  return jsonb_build_object(
    'seminar', jsonb_build_object('code', sm.code, 'name', sm.name),
    'session', case when m.id is not null then jsonb_build_object('id', m.id, 'starts_at', bj_at(m.starts_at), 'cfp_until', bj_at(m.cfp_until), 'period', to_char(sp, 'MM-DD')) end,
    'closed', why,
    'next', case when nx.id is not null then jsonb_build_object('id', nx.id, 'starts_at', bj_at(nx.starts_at), 'cfp_until', bj_at(nx.cfp_until), 'url', apply_url(nx.id)) end,
    -- 能拿来申请的阶段稿：本场那一期的，或上一期的（提前申请）；applied：已提交过这个研讨会的（状态）；early：这一场已用同一份稿件的另一期阶段稿申请过
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', case when s.person_id is null then 'unit' else 'person' end,
        'period', case when s.period_start = per then '本期阶段稿' else '上一期阶段稿' end || '（' || to_char(s.period_start, 'MM-DD') || ' 起一期）',
        'early', exists (select 1 from snapshot_pitch x2 join snapshot s2 on s2.id = x2.snapshot_id where x2.seminar = p_seminar and s2.id <> s.id and s2.project_id = s.project_id
                          and s2.person_id is not distinct from s.person_id and coalesce(x2.target_period, s2.period_start) = sp),
        'label', case when s.person_id is null then p.name else coalesce(s.title, '稿件') || ' · 课题 ' || p.name end, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar)) order by s.period_start desc, s.person_id nulls first, p.code)
      from snapshot s join project p on p.id = s.project_id where s.period_start in (sp, sp - 14) and s.period_start <= per and apply_mine(u, s.id)), '[]'),
    -- 本期还没交阶段稿、本人可以替它交的研究单元（当场提交用），附名单
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'roster', (select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name) from app_user a
                   where a.id = p.owner_id or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = a.id and pm.left_on is null))) order by p.code)
      from project p where p.layer = 'paper' and p.active and not p.proposed
        and (p.owner_id = u or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = u and pm.left_on is null))
        and not exists (select 1 from snapshot s where s.project_id = p.id and s.person_id is null and s.period_start = per)), '[]'),
    -- 本人稿件可以挂的课题（当场提交用）
    'topics', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'label', p.code || ' ' || p.name) order by p.code)
      from project p where p.layer <> 'paper' and p.kind <> 'public' and p.active and not p.proposed), '[]'));
end $function$;

-- apply_submit
CREATE OR REPLACE FUNCTION public.apply_submit(p_session uuid, p_snapshot uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; why text; v uuid; s snapshot; p project; sp date; sm seminar;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session and kind = 'seminar';
  if not found then raise exception '这一场不存在'; end if;
  why := apply_closed(m.id);
  if why is not null then raise exception '%', why; end if;
  if not apply_mine(app_uid(), p_snapshot) then raise exception '只有研究单元的负责人和名单里的人、或本人稿件的本人可以提交' using errcode = '42501'; end if;
  if exists (select 1 from snapshot_pitch where snapshot_id = p_snapshot and seminar = m.seminar) then raise exception '这份阶段稿已经提交过这个研讨会的报告申请'; end if;
  select * into s from snapshot where id = p_snapshot;
  select * into p from project where id = s.project_id;
  select * into sm from seminar where code = m.seminar;
  sp := token_period(m.held_on);
  -- 本场那一期的阶段稿，或上一期的（提前申请，0276）
  if s.period_start not in (sp, sp - 14) then raise exception '只能用本场那一期或上一期的阶段稿'; end if;
  -- 同一份稿件（研究单元的，或本人的同一个课题之下的）这一场只申请一次：提前申请过的，新一期的阶段稿不再重复申请
  if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = m.seminar and s2.project_id = s.project_id
             and s2.person_id is not distinct from s.person_id and coalesce(x.target_period, s2.period_start) = sp) then
    raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period) values (s.id, m.seminar, case when s.period_start <> sp then sp end) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：%s的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为口头报告、海报',
    case when s.person_id is null then '研究单元「' || p.name || '」' else (select name from app_user where id = s.person_id) || ' 的稿件「' || coalesce(s.title, '稿件') || '」' end, s.seq, sm.name,
    case when s.period_start <> sp then format('（%s 那一场，用上一期的阶段稿提前申请）', bj_at(m.starts_at)) else '' end));
  return v;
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
    -- 这份稿件已用上一期的阶段稿提前申请了本期这个研讨会的：不重复（0276）
    if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = c and s2.id <> s.id and s2.project_id = s.project_id
               and s2.person_id is not distinct from s.person_id and x.target_period = s.period_start) then
      raise exception '「%」主题研讨会这一期已经用这份稿件上一期的阶段稿提前申请过', sm.name; end if;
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
  if coalesce(x.target_period, s.period_start) < token_period(app_today()) then raise exception '往期的提交不再处理'; end if;   -- 提前申请的按本场那一期（0276）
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
  if coalesce(x.target_period, s.period_start) < token_period(app_today()) then raise exception '往期的提交不再处理'; end if;   -- 提前申请的按本场那一期（0276）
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

-- daily_check
CREATE OR REPLACE FUNCTION public.daily_check(p_user uuid, p_period date)
 RETURNS TABLE(lecture_ok boolean, seminar_ok boolean, change_ok boolean, biweekly_ok boolean, council_ok boolean, done boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                                     and exists (select 1 from snapshot s join snapshot_pitch x on x.snapshot_id = s.id where s.project_id = p.id and coalesce(x.target_period, s.period_start) = p_period and x.status in ('accepted','closed')))) end as biweekly_ok,
    case when (select rk from r) not in ('researcher','pi','director') then null
         when (select old from r) then
           case when not exists (select 1 from ev where kind = 'council') then null else exists (select 1 from ev where kind = 'council' and ok) end
         else case when exists (select 1 from ev where kind = 'council' and status = 'present') then true end end as council_ok
  )
  select lecture_ok, seminar_ok, change_ok, biweekly_ok, council_ok,
         coalesce(lecture_ok, true) and coalesce(seminar_ok, true) and change_ok and coalesce(biweekly_ok, true) and coalesce(council_ok, true)
  from c
$function$;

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
    items := items || format('%s的报告申请 %s 截止（北京时间）%s', session_name(r.kind, r.seminar), bj_at(r.cfp_until), case when apply_done(p_user, r.id) then '，本人已提交' else '' end);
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
    where x.status = 'pending' and coalesce(x.target_period, sn.period_start) >= per and exists (select 1 from seminar_organizer o where o.seminar = x.seminar and o.user_id = p_user);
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
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的待办', 'url', '#/', 'primary', true))
      -- 48 小时内截止、本人还没提交报告申请的那一场：直达提交（0275）
      || coalesce((select jsonb_agg(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id))) from (
           select m.id from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' and apply_eligible(p_user) and not apply_done(p_user, m.id)
           order by m.cfp_until limit 1) m), '[]'::jsonb));
end $function$;

-- 报告申请：附本场那一期（提前申请的）和按哪一期算
create or replace view api.snapshot_pitch as
  SELECT x.id,
    x.snapshot_id,
    s.project_id,
    p.code AS project_code,
    p.name AS project_name,
    s.seq,
    s.period_start,
    s.link,
    x.seminar,
    sm.name AS seminar_name,
    x.status,
    x.note,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = x.decided_by) AS decided_by_name,
    x.decided_at,
    x.closed_at,
    is_organizer(x.seminar) AS can_run,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.pitch_id = x.id AND q.status <> 'again'::text) AS new_queries,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.pitch_id = x.id AND q.status = 'again'::text) AS again_queries,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.resolved_pitch = x.id) AS resolved,
    s.person_id,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = s.person_id) AS person_name,
    s.title,
    x.format,
    x.minutes,
    x.card_round,
    ( SELECT count(*)::integer AS count
           FROM query_draft d
          WHERE d.pitch_id = x.id AND d.status = 'pending'::text AND is_organizer(x.seminar)) AS pending_drafts,
    ( SELECT count(DISTINCT d.author_id)::integer AS count
           FROM query_draft d
          WHERE d.pitch_id = x.id AND d.source = 'card'::text) AS card_authors,
    x.target_period,
    COALESCE(x.target_period, s.period_start) AS meet_period
   FROM snapshot_pitch x
     JOIN snapshot s ON s.id = x.snapshot_id
     JOIN project p ON p.id = s.project_id
     JOIN seminar sm ON sm.code = x.seminar
  WHERE app_role() IS NOT NULL;

-- 开着征稿的场次：本期的，和下一期的（可以提前申请）
create or replace view api.apply_open as
  SELECT id AS session_id,
    seminar,
    ( SELECT seminar.name
           FROM seminar
          WHERE seminar.code = m.seminar) AS seminar_name,
    bj_at(starts_at) AS starts_at,
    bj_at(cfp_until) AS cfp_until,
    cfp_until AS cfp_until_at,
    apply_done(app_uid(), id) AS applied,
    apply_eligible(app_uid()) AS eligible,
    apply_url(id) AS url
   FROM meeting_session m
  WHERE app_role() IS NOT NULL AND kind = 'seminar'::text AND status = 'scheduled'::text AND cfp_sent_at IS NOT NULL AND cfp_until > app_now() AND token_period(held_on) >= token_period(app_today()) AND token_period(held_on) <= token_period(app_today()) + 14;

