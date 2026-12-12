-- issue #300：双周阶段稿用于 weekly 研讨会时，同一份稿件系列允许申请同一期不同场次；重复拦截只按具体场次。
-- 旧口径把 x.seminar + coalesce(target_period, period_start) 当成“同一场”，会把另一 weekly 场次的申请误判为重复。
-- 这里统一改走 0291 的 pitch_session(x.id)：同一场次仍拦截，不同场次放行；提前申请和前端显示也按场次判断。

CREATE OR REPLACE FUNCTION public.apply_done(p_user uuid, p_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from meeting_session m
    join snapshot_pitch x on x.seminar = m.seminar
    join snapshot s on s.id = x.snapshot_id
    where m.id = p_session
      and pitch_session(x.id) = m.id
      and apply_mine(p_user, s.id)
  )
$function$;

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
  sp := coalesce(token_period(m.held_on), per);
  if why is not null then
    select * into nx from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and cfp_until > app_now()
      and (m.id is null or (starts_at > m.starts_at and id <> m.id)) order by starts_at limit 1;
  end if;
  return jsonb_build_object(
    'seminar', jsonb_build_object('code', sm.code, 'name', sm.name),
    'session', case when m.id is not null then jsonb_build_object('id', m.id, 'starts_at', bj_at(m.starts_at), 'cfp_until', bj_at(m.cfp_until), 'period', to_char(sp, 'MM-DD')) end,
    'closed', why,
    'next', case when nx.id is not null then jsonb_build_object('id', nx.id, 'starts_at', bj_at(nx.starts_at), 'cfp_until', bj_at(nx.cfp_until), 'url', apply_url(nx.id)) end,
    -- 能拿来申请的阶段稿：本场那一期的，或上一期的（提前申请）；early/applied 都按具体场次判断
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', case when s.person_id is null then 'unit' else 'person' end,
        'period', case when s.period_start = per then '本期阶段稿' else '上一期阶段稿' end || '（' || to_char(s.period_start, 'MM-DD') || ' 起一期）',
        'early', exists (select 1 from snapshot_pitch x2 join snapshot s2 on s2.id = x2.snapshot_id
                          where x2.seminar = p_seminar and s2.id <> s.id and s2.project_id = s.project_id
                            and s2.person_id is not distinct from s.person_id and pitch_session(x2.id) = m.id),
        'label', case when s.person_id is null then p.name else coalesce(s.title, '稿件') || ' · 课题 ' || p.name end, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar and pitch_session(x.id) = m.id)) order by s.period_start desc, s.person_id nulls first, p.code)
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
  if exists (select 1 from snapshot_pitch x where x.snapshot_id = p_snapshot and x.seminar = m.seminar and pitch_session(x.id) = m.id) then raise exception '这份阶段稿已经提交过这个研讨会的报告申请'; end if;
  select * into s from snapshot where id = p_snapshot;
  select * into p from project where id = s.project_id;
  select * into sm from seminar where code = m.seminar;
  sp := token_period(m.held_on);
  if s.period_start not in (sp, sp - 14) then raise exception '只能用本场那一期或上一期的阶段稿'; end if;
  -- 同一份稿件（研究单元的，或本人的同一个课题之下的）这一场只申请一次：提前申请过的，新一期的阶段稿不再重复申请；不同 weekly 场次互不影响
  if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = m.seminar and s2.project_id = s.project_id
             and s2.person_id is not distinct from s.person_id and pitch_session(x.id) = m.id) then
    raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id) values (s.id, m.seminar, case when s.period_start <> sp then sp end, m.id) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：%s的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为口头报告、海报',
    case when s.person_id is null then '研究单元「' || p.name || '」' else (select name from app_user where id = s.person_id) || ' 的稿件「' || coalesce(s.title, '稿件') || '」' end, s.seq, sm.name,
    case when s.period_start <> sp then format('（%s 那一场，用上一期的阶段稿提前申请）', bj_at(m.starts_at)) else '' end));
  return v;
end $function$;
