-- 研讨会开会前一小时发议程，并提醒组织者处理完投稿（中心负责人 2026-11-30 批准）。只管研讨会，联席会议不变。
--   一、开会前一小时，把这一场的议程（接收的报告，口头报告在前、海报在后；还没有的写「本场还没有接收的报告。」）连同时间、时长、
--       会议链接（Zoom 会给会议号和密码）发到研讨会的群和大群，与征稿卡片发到同样的地方；发出的消息编号记在这一场上。
--       议程发出以后、开会以前，接收的报告有变的（接收、改形式、撤回），原地改那几张议程卡片，至多每分钟一次。
--   二、提醒组织者（该研讨会的组织者，私信）：投稿截止时还有待决定接收的投稿的，提醒一次；开会前一小时议程发出时仍有的，再提醒一次。
--       没有待决定的不发；截止没填的只在议程发出时提醒。待决定的投稿与议程取同一期、同一个研讨会。
--   三、上线保护：上线以前就该发的（开会前一小时、截止已过的）不补发。

alter table meeting_session add column agenda_sent_at timestamptz, add column agenda_outbox bigint[], add column agenda_hash text, add column agenda_edit_at timestamptz,
  add column host_remind_sent_at timestamptz, add column host_remind2_sent_at timestamptz;
insert into path_param (key, value) values ('agenda_from', to_jsonb(now())) on conflict (key) do update set value = excluded.value;

-- 这一场待决定接收的投稿：与议程同一个研讨会、同一期（还没讨论完的）
create function session_pending_pitches(p_session uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from meeting_session m join snapshot_pitch x on x.seminar = m.seminar and x.status = 'pending'
    join snapshot s on s.id = x.snapshot_id
  where m.id = p_session and m.kind = 'seminar' and s.period_start = token_period(m.held_on)
$$;

-- 私信该研讨会的组织者（在岗、有飞书账号的）；按钮到「快照与质疑」页的本期投稿
create function session_host_dm(p_session uuid, p_text text) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into feishu_outbox (target, payload, user_id)
  select coalesce(u.feishu_union_id, u.feishu_open_id),
         jsonb_build_object('text', p_text, 'url', '#/iterate', 'btn', '去处理投稿', 'kind', 'todo', 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
           'ref', jsonb_build_object('session', p_session, 'kind', 'host')), u.id
  from meeting_session m join seminar_organizer o on o.seminar = m.seminar join app_user u on u.id = o.user_id
  where m.id = p_session and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null;
  get diagnostics n = row_count;
  return n;
end $$;

-- 原地改议程卡片：还没发出的直接换内容；已发出的排一条 edit_of（同一条还没改的换成最新的）
create function session_refresh_agenda(p_session uuid) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; pl jsonb; n int := 0; txt text; card jsonb;
begin
  select * into m from meeting_session where id = p_session;
  txt := session_card_text(m.id, 'agenda'); card := session_card_clean(session_card_json(m.id, 'agenda'));
  for r in select o.id, o.target, o.status, o.payload from feishu_outbox o where o.id = any(coalesce(m.agenda_outbox, '{}')) loop
    if r.status = 'queued' then
      update feishu_outbox set payload = payload || jsonb_build_object('text', txt, 'card', card) where id = r.id;
    elsif r.status = 'sent' then
      pl := jsonb_strip_nulls(jsonb_build_object('edit_of', r.id, 'text', txt, 'card', card, 'url', r.payload->'url', 'btn', r.payload->'btn',
        'ref', jsonb_build_object('session', m.id, 'kind', 'agenda'), 'by', '正则', 'at', r.payload->>'at'));
      update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = r.id::text;
      if not found then insert into feishu_outbox (target, payload) values (r.target, pl); end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
do $$ declare f text; begin
  foreach f in array array['session_pending_pitches(uuid)', 'session_host_dm(uuid, text)', 'session_refresh_agenda(uuid)'] loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;

create or replace function public.session_card_text(p_session uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
    return format('研讨会征稿提醒：%s的报告 %s（北京时间）截止，会议 %s（北京时间）召开。还没投稿的，在正则「快照与质疑」页提交本期快照，再点「提交研讨会」。',
      session_name(m.kind, m.seminar), bj_at(m.cfp_until), bj_at(m.starts_at));
  else
    return format('讲座预告：周日讲座 %s（北京时间）%s，时长 %s 分钟。%s', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, m.minutes,
      coalesce(session_meet_line(m.id), ''));
  end if;
end $$;

create or replace function public.session_card_json(p_session uuid, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  if p_kind = 'cfp' and m.kind = 'seminar' then
    return jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 征稿', 'tone', 'post', 'tag', '征稿',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('报告截止（北京时间）', bj_at(m.cfp_until)), jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')),
        jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('说明', coalesce(m.note, '')),
        jsonb_build_array('投稿办法', '「快照与质疑」页提交本期快照，再点「提交研讨会」，勾选「' || (select name from seminar where code = m.seminar) || '」')),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      -- 征稿卡片只有一个按钮：提交快照
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交快照', 'url', '#/iterate', 'primary', true)));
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
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交快照', 'url', '#/iterate', 'primary', true)));
  else
    return jsonb_build_object('title', '周日讲座 · 预告', 'tone', 'post', 'tag', '预告',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('题目', coalesce(m.theme, ''))),
      'buttons', session_buttons('[]'::jsonb, m.id));
  end if;
end $$;

create or replace function public.meeting_schedule_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
  -- 投稿截止时：还有待决定的投稿的，私信该研讨会的组织者一次（截止没填的不发，只在议程发出时提醒）
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and starts_at is not null and cfp_until is not null and host_remind_sent_at is null
            and app_now() >= cfp_until and app_now() < starts_at - interval '1 hour' and cfp_until >= aguard and session_soon(starts_at) for update loop
    pend := session_pending_pitches(m.id);
    if pend = 0 then continue; end if;
    perform session_host_dm(m.id, format('研讨会投稿待处理：%s征稿已截止，本场还有 %s 篇投稿待你决定接收（口头报告或海报），请在开会前一小时议程发出前处理完。', session_name(m.kind, m.seminar), pend));
    update meeting_session set host_remind_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 开会前一小时：议程发到研讨会的群和大群；还有待决定的投稿的，再私信组织者
  for m in select * from meeting_session where kind = 'seminar' and status = 'scheduled' and starts_at is not null and agenda_sent_at is null
            and app_now() >= starts_at - interval '1 hour' and app_now() < starts_at and starts_at - interval '1 hour' >= aguard and session_soon(starts_at) for update loop
    perform session_card_send(m.id, 'agenda');
    update meeting_session set agenda_sent_at = app_now(), agenda_edit_at = app_now(), agenda_hash = md5(session_items(m.id)::text),
      agenda_outbox = (select array_agg(o.id order by o.id) from feishu_outbox o where o.payload->'ref'->>'session' = m.id::text and o.payload->'ref'->>'kind' = 'agenda' and not (o.payload ? 'edit_of'))
    where id = m.id;
    pend := session_pending_pitches(m.id);
    if pend > 0 then
      perform session_host_dm(m.id, format('研讨会投稿待处理：%s的议程已发出，还有 %s 篇没处理；现在接收的会更新到议程卡片上。', session_name(m.kind, m.seminar), pend));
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
end $$;
