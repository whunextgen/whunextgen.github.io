-- 提交报告申请一步办（0275，黄济民批准）：征稿卡片的按钮直达某个研讨会的某一场，在一个对话框里选本期阶段稿（还没交的当场提交）即提交报告申请。
--   一、#/iterate/apply/<研讨会>/<场次> 用的三个函数：apply_info（对话框要的东西）、apply_submit（用已有的阶段稿）、apply_new（当场提交阶段稿并提交报告申请，一个事务）。
--       截止（cfp_until）以后不收，指向这个研讨会排好的下一场；同一份阶段稿不重复提交同一个研讨会。
--   二、征稿卡片、截止提醒：主按钮「提交报告申请」直达这一场；「报告申请」一栏一句话说明白。已发出、截止还没到的卡片原地改。
--   三、我的待办、阶段稿与质疑页的研讨会卡片用 api.apply_open；每日卡片 48 小时内截止的加「提交报告申请」按钮。
--   四、没有提交的会议宣布取消：研讨会到报告截止时一份报告申请都没有的，定时任务自动取消（只管上线以后截止的；中心负责人可关）。

-- ---------- 一、判断与链接 ----------
create function apply_url(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select '#/iterate/apply/' || m.seminar || '/' || m.id from meeting_session m where m.id = p_session
$$;
create function apply_line(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select format('点下方「提交报告申请」，选本期阶段稿（还没交的可以当场提交），截止 %s', bj_at(m.cfp_until)) from meeting_session m where m.id = p_session
$$;
-- 本人能拿来申请的阶段稿：本人稿件的，或本人负责、在名单里的研究单元的
create function apply_mine(p_user uuid, p_snapshot uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snapshot s join project p on p.id = s.project_id where s.id = p_snapshot
    and case when s.person_id is not null then s.person_id = p_user
             else p.owner_id = p_user or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = p_user and pm.left_on is null) end)
$$;
-- 这一场本人（或所在研究单元）已经提交过报告申请
create function apply_done(p_user uuid, p_session uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_session m join snapshot_pitch x on x.seminar = m.seminar join snapshot s on s.id = x.snapshot_id
    where m.id = p_session and s.period_start = token_period(m.held_on) and apply_mine(p_user, s.id))
$$;
-- 会提交报告申请的人：在研究单元里，或交过本人稿件的阶段稿
create function apply_eligible(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project p where p.layer = 'paper' and p.active and not p.proposed
                   and (p.owner_id = p_user or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = p_user and pm.left_on is null)))
      or exists (select 1 from snapshot s where s.person_id = p_user)
$$;
-- 这一场还收不收：收的返回空，不收的返回原因
create function apply_closed(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case when m.id is null then '这个研讨会还没有排下一场'
              when m.status <> 'scheduled' then '本场已经开会或取消了'
              when m.cfp_until is null or m.cfp_until <= app_now() then '本场报告申请已截止'
              when token_period(m.held_on) <> token_period(app_today()) then format('本场在 %s 起的一期，那一期开始后再提交', bj_day(token_period(m.held_on))) end
  from (select 1) z left join meeting_session m on m.id = p_session
$$;
-- apply_url、apply_done、apply_eligible 在视图里用，不收回（只读，只看得出本人的情况）
revoke all on function apply_line(uuid), apply_mine(uuid, uuid), apply_closed(uuid) from public;

-- ---------- 二、对话框 ----------
-- 不指定场次的：这个研讨会接下来最早的一场
create function apply_info(p_seminar text, p_session uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sm seminar; m meeting_session; nx meeting_session; why text; per date := token_period(app_today()); u uuid := app_uid();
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
  if why is not null then
    select * into nx from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and cfp_until > app_now()
      and (m.id is null or (starts_at > m.starts_at and id <> m.id)) order by starts_at limit 1;
  end if;
  return jsonb_build_object(
    'seminar', jsonb_build_object('code', sm.code, 'name', sm.name),
    'session', case when m.id is not null then jsonb_build_object('id', m.id, 'starts_at', bj_at(m.starts_at), 'cfp_until', bj_at(m.cfp_until)) end,
    'closed', why,
    'next', case when nx.id is not null then jsonb_build_object('id', nx.id, 'starts_at', bj_at(nx.starts_at), 'cfp_until', bj_at(nx.cfp_until), 'url', apply_url(nx.id)) end,
    -- 本期能拿来申请的阶段稿；applied：已提交过这个研讨会的（状态）
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', case when s.person_id is null then 'unit' else 'person' end,
        'label', case when s.person_id is null then p.name else coalesce(s.title, '稿件') || ' · 课题 ' || p.name end, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar)) order by s.person_id nulls first, p.code)
      from snapshot s join project p on p.id = s.project_id where s.period_start = per and apply_mine(u, s.id)), '[]'),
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
end $$;

-- 用已有的阶段稿提交报告申请
create function apply_submit(p_session uuid, p_snapshot uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare m meeting_session; why text; v uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session and kind = 'seminar';
  if not found then raise exception '这一场不存在'; end if;
  why := apply_closed(m.id);
  if why is not null then raise exception '%', why; end if;
  if not apply_mine(app_uid(), p_snapshot) then raise exception '只有研究单元的负责人和名单里的人、或本人稿件的本人可以提交' using errcode = '42501'; end if;
  if exists (select 1 from snapshot_pitch where snapshot_id = p_snapshot and seminar = m.seminar) then raise exception '这份阶段稿已经提交过这个研讨会的报告申请'; end if;
  if (select period_start from snapshot where id = p_snapshot) <> token_period(m.held_on) then raise exception '这份阶段稿不是本场那一期的'; end if;
  perform pitch_snapshot(p_snapshot, array[m.seminar]);
  select id into v from snapshot_pitch where snapshot_id = p_snapshot and seminar = m.seminar;
  return v;
end $$;

-- 当场提交阶段稿（与「提交阶段稿」同样的字段和检查）并提交报告申请；一个事务，任何一步不成都不留下
create function apply_new(p_session uuid, p_unit uuid, p_topic uuid, p_title text, p_link text, p_note text, p_authors uuid[], p_shared boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare why text; sid uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  why := apply_closed(p_session);
  if why is not null then raise exception '%', why; end if;
  if not coalesce(p_shared, false) then raise exception '请先在飞书里把稿件的分享设为「组织内获得链接的人可阅读」，再勾选确认'; end if;
  if (p_unit is null) = (p_topic is null) then raise exception '请选研究单元，或本人稿件挂在哪个课题之下'; end if;
  if p_unit is not null then
    if exists (select 1 from snapshot where project_id = p_unit and person_id is null and period_start = token_period(app_today())) then raise exception '这个研究单元本期已经交了阶段稿，直接选它即可'; end if;
    sid := save_snapshot(p_unit, p_link, p_note, p_authors);
  else
    sid := save_personal_snapshot(p_topic, p_title, p_link, p_note);
  end if;
  return apply_submit(p_session, sid);
end $$;

-- 开着征稿的场次（本期、截止还没到），附本人是否已提交、是否会提交报告申请
create view api.apply_open as
  select m.id as session_id, m.seminar, (select name from seminar where code = m.seminar) as seminar_name, bj_at(m.starts_at) as starts_at, bj_at(m.cfp_until) as cfp_until,
         m.cfp_until as cfp_until_at, apply_done(app_uid(), m.id) as applied, apply_eligible(app_uid()) as eligible, apply_url(m.id) as url
  from meeting_session m
  where app_role() is not null and m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null and m.cfp_until > app_now()
    and token_period(m.held_on) = token_period(app_today());
grant select on api.apply_open to app_api;
select expose('apply_info(text, uuid)', 'apply_submit(uuid, uuid)', 'apply_new(uuid, uuid, uuid, text, text, text, uuid[], boolean)');

-- ---------- 二、卡片（只改了征稿、截止提醒、每日卡片里报告申请的部分） ----------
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
        jsonb_build_array('报告申请', apply_line(m.id))),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      -- 征稿卡片只有一个按钮：提交报告申请，直达这一场（0275）
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id), 'primary', true)));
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
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('报告申请', apply_line(m.id))),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id), 'primary', true)));
  else
    return jsonb_build_object('title', '周日讲座 · 预告', 'tone', 'post', 'tag', '预告',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('题目', coalesce(m.theme, ''))),
      'buttons', session_buttons('[]'::jsonb, m.id));
  end if;
end $function$;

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
    return format('研讨会征稿提醒：%s的报告 %s（北京时间）截止，会议 %s（北京时间）召开。还没提交报告申请的，在卡片上点「提交报告申请」，选本期阶段稿（还没交的可以当场提交）。',
      session_name(m.kind, m.seminar), bj_at(m.cfp_until), bj_at(m.starts_at));
  else
    return format('讲座预告：周日讲座 %s（北京时间）%s，时长 %s 分钟。%s', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, m.minutes,
      coalesce(session_meet_line(m.id), ''));
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.session_cfp_text(p_session uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select format('研讨会征稿：%s定于 %s（北京时间）召开，时长 %s 分钟。报告截止：%s（北京时间）。%s%s%s', session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until),
    case when m.theme is not null then '主题：' || m.theme || '。' else '' end, case when m.note is not null then m.note || '。' else '' end,
    coalesce(session_meet_line(m.id), ''))
    || E'\n' || format('报告申请：%s。组织者决定接收为口头报告或海报，接收的列入这一场的议程。', apply_line(m.id))
  from meeting_session m where m.id = p_session
$function$;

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
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的待办', 'url', '#/', 'primary', true))
      -- 48 小时内截止、本人还没提交报告申请的那一场：直达提交（0275）
      || coalesce((select jsonb_agg(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id))) from (
           select m.id from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' and apply_eligible(p_user) and not apply_done(p_user, m.id)
           order by m.cfp_until limit 1) m), '[]'::jsonb));
end $function$;



-- ---------- 四、没有提交的会议宣布取消（0275，黄济民）：研讨会到报告截止时一份报告申请都没有的，自动取消 ----------
-- 只管上线以后截止的：已过截止的场次不追溯（auto_cancel = false）；中心负责人可以整体关掉（path_param auto_cancel_empty_seminar）
insert into path_param (key, value) values ('auto_cancel_empty_seminar', 'true') on conflict (key) do nothing;
alter table meeting_session add column auto_cancel boolean not null default true;
update meeting_session set auto_cancel = false where cfp_until is null or cfp_until <= now();
create function set_auto_cancel_empty_seminar(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  update path_param set value = to_jsonb(coalesce(p_on, true)) where key = 'auto_cancel_empty_seminar';
end $$;
create function session_auto_cancel_empty() returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce((select (value #>> '{}')::boolean from path_param where key = 'auto_cancel_empty_seminar'), true) is not true then return 0; end if;
  for m in select s.* from meeting_session s where s.kind = 'seminar' and s.status = 'scheduled' and s.auto_cancel and s.cfp_until is not null
             and s.cfp_until <= app_now() and app_now() < s.starts_at
             and not exists (select 1 from snapshot_pitch x join snapshot sn on sn.id = x.snapshot_id
                             where x.seminar = s.seminar and x.status in ('pending','accepted') and sn.period_start = token_period(s.held_on)
                               and (x.meeting_id is null or x.meeting_id is not distinct from s.event_id)) loop
    perform cancel_session(m.id, '本场截止时没有报告申请');
    n := n + 1;
  end loop;
  return n;
end $$;
select expose('set_auto_cancel_empty_seminar(boolean)', 'session_auto_cancel_empty()');

-- 取消：系统身份（自动取消）也可以办，其余照旧由排期的岗位
CREATE OR REPLACE FUNCTION public.cancel_session(p_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not (app_uid() is null or can_run_meeting(m.kind, m.seminar)) then raise exception '由排期的岗位取消' using errcode = '42501'; end if;
  if m.status <> 'scheduled' then raise exception '已经开会、散会或取消的不能再取消'; end if;
  if p_reason is not null and length(p_reason) > 200 then raise exception '原因不得超过 200 个字'; end if;
  update meeting_session set status = 'cancelled', updated_at = now() where id = p_id;
  perform session_notify_cancel(p_id, p_reason);
  perform calendar_enqueue(p_id, 'delete');
end $function$;

-- 取消通知：因为没有报告申请取消的，不说「已接收的阶段稿可等下一场」，说下一场照常征稿（有排好的附时间）
CREATE OR REPLACE FUNCTION public.session_notify_cancel(p_session uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; nx meeting_session; why text := case when nullif(btrim(coalesce(p_reason, '')), '') is not null then '原因：' || btrim(p_reason) || '。' else '' end; tail text;
begin
  select * into m from meeting_session where id = p_session;
  -- 只通知 72 小时内的；研讨会、联席会议还没发过通知的也不发
  if m.kind = 'seminar' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    if btrim(coalesce(p_reason, '')) = '本场截止时没有报告申请' then
      select * into nx from meeting_session where kind = 'seminar' and seminar = m.seminar and status = 'scheduled' and starts_at > m.starts_at order by starts_at limit 1;
      tail := '下一场照常征稿' || coalesce('，定于 ' || bj_at(nx.starts_at) || '（北京时间）', '') || '。';
    else
      tail := '已接收的阶段稿可等下一场，或交给其他研讨会。';
    end if;
    perform session_post(session_targets(m.id), format('研讨会取消：原定 %s（北京时间）的%s取消。%s%s', bj_at(m.starts_at), session_name(m.kind, m.seminar), why, tail), '#/seminar/' || m.seminar, '查看研讨会');
  elsif m.kind = 'council' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(array['group'], format('联席会议取消：原定 %s（北京时间）的联席会议取消。%s议程上的议题转到下次会议。', bj_at(m.starts_at), why), '#/council', '查看联席会议');
  elsif m.kind = 'lecture' and (session_soon(m.starts_at) or (m.starts_at is null and m.held_on <= app_today() + 3)) then
    perform session_post(array['group'], format('讲座取消：原定 %s 的周日讲座取消。%s', case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, why));
  end if;
end $function$;

-- 0272 漏了的：成长主线提醒里的「快照」（视图，只改文字）
create or replace view api.path_alert as
  WITH per AS (
         SELECT token_period(app_today()) - 14 AS p1,
            token_period(app_today()) - 28 AS p2
        ), started AS (
         SELECT (( SELECT (path_param.value #>> '{}'::text[])::date AS date
                   FROM path_param
                  WHERE path_param.key = 'daily_from'::text)) <= (( SELECT per.p2
                   FROM per)) AS ok
        )
 SELECT 'person'::text AS kind,
    pr.id AS person_id,
    pr.name AS subject,
    NULL::uuid AS project_id,
    '连续两期阶段稿里没有本人的改动'::text AS what
   FROM person pr,
    per,
    started
  WHERE started.ok AND pr.status = 'active'::text AND pr.user_id IS NOT NULL AND (pr.rank = ANY (ARRAY['intern'::text, 'assistant'::text, 'researcher'::text])) AND NOT (EXISTS ( SELECT 1
           FROM snapshot s
             JOIN snapshot_author a ON a.snapshot_id = s.id
          WHERE a.user_id = pr.user_id AND (s.period_start = ANY (ARRAY[per.p1, per.p2])))) AND (has_perm('people.manage'::text) OR app_role() = 'director'::text)
UNION ALL
 SELECT 'unit'::text AS kind,
    NULL::uuid AS person_id,
    p.name AS subject,
    p.id AS project_id,
    '连续两期未登记双周表，转为停滞，负责人须到联席会议说明'::text AS what
   FROM project p,
    per,
    started
  WHERE started.ok AND p.layer = 'paper'::text AND p.active AND NOT p.proposed AND (has_perm('people.manage'::text) OR has_perm('budget.evaluate'::text) OR app_role() = 'director'::text) AND NOT (EXISTS ( SELECT 1
           FROM biweekly_report b
          WHERE b.project_id = p.id AND (b.period_start = ANY (ARRAY[per.p1, per.p2]))))
UNION ALL
 SELECT 'unit'::text AS kind,
    NULL::uuid AS person_id,
    p.name AS subject,
    p.id AS project_id,
    '连续两期没有向主题研讨会提交报告申请，或提交了未被接收，由联席会议过问'::text AS what
   FROM project p,
    per,
    started
  WHERE started.ok AND p.layer = 'paper'::text AND p.active AND NOT p.proposed AND (has_perm('people.manage'::text) OR has_perm('budget.evaluate'::text) OR app_role() = 'director'::text) AND NOT (EXISTS ( SELECT 1
           FROM snapshot s
             JOIN snapshot_pitch x ON x.snapshot_id = s.id
          WHERE s.project_id = p.id AND (s.period_start = ANY (ARRAY[per.p1, per.p2])) AND (x.status = ANY (ARRAY['accepted'::text, 'closed'::text]))));

-- 定时任务（只加了自动取消这一步）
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
  -- 截止时一份报告申请都没有的研讨会，自动取消（0275）
  k := k + session_auto_cancel_empty();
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

-- 已发出、截止还没到的征稿和截止提醒：原地改成新的按钮和说明
create function apply_refresh_cfp_cards() returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and cfp_sent_at is not null and cfp_until > app_now() loop
    n := n + session_refresh_cards(m.id, m.starts_at);
  end loop;
  return n;
end $$;
select expose('apply_refresh_cfp_cards()');
do $$ begin perform set_config('app.uid', '', true); perform apply_refresh_cfp_cards(); end $$;
