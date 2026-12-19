-- 0655（原在 finance-portal 分支编号 0625，与 nas-rewrite 的 0625_badges 撞号）。pitch_snapshot、apply_submit、apply_info 的最新定义在 0304，apply_done 在 0275；
-- nas-rewrite 此后没有再改这四个函数（0645 只调用 apply_done），这里的定义就是在最新定义上按场次判断的改动。
-- 指南：不涉及（入口、按钮、步骤、权限和日期规则不变；报告申请一贯按「这一场」判定，这一版把阶段稿页面和申请对话框的判断也改成按具体的场次）
-- 议题 #300：研讨会两周一期、例会每周一场时，一期里有两场（如 12-10、12-12 同属 12-07 起的一期）。
--   上一周用上一期（11-23 起）的阶段稿提前申请了 12-10 那一场；12-12 想用本期（12-07 起）的阶段稿申请，
--   报「这一场已经用这份稿件的另一期阶段稿提交过报告申请」（在征稿卡片/迭代页申请），或对话框里选不到本期阶段稿。
--   原因：apply_submit 的重复判断、场次卡片上的「本人已提交」（apply_done）、申请对话框里的「提前申请过」（apply_info 的 early）
--     都按「哪一期」判断（coalesce(target_period, 阶段稿的那一期) = 这一场那一期），同一期的两场被算成同一场；
--     阶段稿页面直接提交（pitch_snapshot）也只按 target_period 认「这一期已有提前申请」，不看那条提前申请挂在哪一场（0291 的 pitch_session）。
--   改法：以上四处都改走 pitch_session(x.id)，按具体的 meeting_session 判断。
--     同一场次的重复仍拦；同一份稿件的另一期阶段稿在同一场次仍拦；同一期里的不同场次互不影响。
--     pitch_snapshot 只在那条提前申请挂的场次还没开（scheduled、open）时拦；那一场已经开过（done）、取消或没开（cancelled、missed）、
--     已经没有可挂的场次、或那条提前申请已改挂到别的期次的场次时，本期阶段稿可以申请。
--   阶段稿与场次的绑定、议程、征稿和自动取消的规则不变。

create or replace function pitch_snapshot(p_snapshot uuid, p_seminars text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; c text; n int := 0; sm seminar;
begin
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (p.owner_id = app_uid() or is_on_project(p.id)) then raise exception '只有研究单元的负责人和名单里的人可以提交' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能提交本期的阶段稿'; end if;
  if coalesce(array_length(p_seminars, 1), 0) = 0 then raise exception '请选择研讨会'; end if;
  foreach c in array p_seminars loop
    select * into sm from seminar where code = c;
    if not found then raise exception '研讨会不存在'; end if;
    -- 这个研究单元已用上一期的阶段稿提前申请了本期这个研讨会的：那条提前申请挂的那一场还没开才不重复（0276、0291）。
    -- 那一场已经开过、取消或没开、已经没有可挂的场次、或已改挂到别的期次的场次时，这份本期的阶段稿可以申请。
    -- 用 left join 显式处理算不出场次（pitch_session 为 NULL）的情形：没有可挂的场次，不拦。
    -- 场次状态按「还没开完」判断（scheduled、open）：将来加了新的中间状态也算还没开，不会静默放行。
    if exists (select 1 from snapshot_pitch x
                 join snapshot s2 on s2.id = x.snapshot_id
                 left join meeting_session m2 on m2.id = pitch_session(x.id)
               where x.seminar = c and s2.id <> s.id and s2.project_id = s.project_id
                 and x.target_period = s.period_start
                 and m2.id is not null                                             -- 没有可挂的场次
                 and (m2.held_on is null or token_period(m2.held_on) = s.period_start)   -- 只算本期的场次
                 and m2.status not in ('done','missed','cancelled')) then          -- 那一场还没开完
      raise exception '「%」主题研讨会这一期已经用这份稿件上一期的阶段稿提前申请过', sm.name; end if;
    insert into snapshot_pitch (snapshot_id, seminar) values (s.id, c) on conflict do nothing;
    if found then
      n := n + 1;
      perform notify_seminar(c, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请，请决定不接收，或接收为口头报告、海报', p.name, s.seq, sm.name));
    end if;
  end loop;
  return n;
end $$;

create or replace function apply_submit(p_session uuid, p_snapshot uuid) returns uuid
language plpgsql security definer set search_path = public as $$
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
  -- 同一份稿件（研究单元的，或本人的同一个课题之下的）这一场只申请一次：按具体的场次判断（0291 的 pitch_session）。
  -- 提前申请过的只算它挂的那一场；同一期里的另一场不受影响，申请那一场时另算（#300）
  if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id
             where x.seminar = m.seminar and s2.project_id = s.project_id and s2.person_id is not distinct from s.person_id
               and pitch_session(x.id) = m.id) then
    raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id) values (s.id, m.seminar, case when s.period_start <> sp then sp end, m.id) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：%s的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为口头报告、海报',
    case when s.person_id is null then '研究单元「' || p.name || '」' else (select name from app_user where id = s.person_id) || ' 的稿件「' || coalesce(s.title, '稿件') || '」' end, s.seq, sm.name,
    case when s.period_start <> sp then format('（%s 那一场，用上一期的阶段稿提前申请）', bj_at(m.starts_at)) else '' end));
  return v;
end $$;

-- 这一场本人提交过报告申请：按具体的场次判断（0291），同一期里的另一场不算（#300）
create or replace function apply_done(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_session m join snapshot_pitch x on x.seminar = m.seminar join snapshot s on s.id = x.snapshot_id
    where m.id = p_session and pitch_session(x.id) = m.id and apply_mine(p_user, s.id))
$$;

create or replace function apply_info(p_seminar text, p_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
    -- 能拿来申请的阶段稿：本场那一期的，或上一期的（提前申请）；applied：这份阶段稿已提交过这个研讨会的（状态，同一份阶段稿对同一个研讨会只交一次）；
    -- early：同一研究单元的另一期阶段稿已经提交过这一场（按具体的场次判断，0291；同一期里的另一场不算）
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'unit',
        'period', case when s.period_start = per then '本期阶段稿' else '上一期阶段稿' end || '（' || to_char(s.period_start, 'MM-DD') || ' 起一期）',
        'early', exists (select 1 from snapshot_pitch x2 join snapshot s2 on s2.id = x2.snapshot_id where x2.seminar = p_seminar and s2.id <> s.id and s2.project_id = s.project_id
                          and m.id is not null and pitch_session(x2.id) = m.id),
        'label', p.name, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar)) order by s.period_start desc, p.code)
      from snapshot s join project p on p.id = s.project_id where s.period_start in (sp, sp - 14) and s.period_start <= per and apply_mine(u, s.id)), '[]'),
    -- 本期还没交阶段稿、本人可以替它交的研究单元（当场提交用），附名单
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'roster', (select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name) from app_user a
                   where a.id = p.owner_id or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = a.id and pm.left_on is null))) order by p.code)
      from project p where p.layer = 'paper' and p.active and not p.proposed
        and (p.owner_id = u or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = u and pm.left_on is null))
        and not exists (select 1 from snapshot s where s.project_id = p.id and s.period_start = per)), '[]'),
    -- 本人稿件已并入研究单元（0304）：不再列可挂的课题，键留给旧页面
    'topics', '[]'::jsonb);
end $$;
