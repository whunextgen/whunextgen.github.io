-- 在 Zoom 上开的会（中心负责人 2026-11-30）：中心日历上的日程都自动附了飞书会议，但人文社会研讨会（「AI+人文会议」）实际在 Zoom 上开，
-- 说明里写着「zoom ID: …」和密码。原来读日历只认飞书会议，征稿卡片给的是飞书链接。
--   一、读日历时认出标题、说明、地点里的 Zoom（Zoom 链接，或「zoom ID」「Zoom 会议号」后面的 9 到 12 位数字，可带空格、短横；可另有密码一行）。
--       认出的以 Zoom 为准：会议链接用写着的 Zoom 链接，没有就用会议号拼；密码另存（不进链接）；这一场记为 Zoom 会，开会时挂 Zoom 会议号，
--       出勤和录音走 Zoom（与讲座相同），不找飞书会议和妙记。每次读日历都按日程更新，已有的场次下一轮就改。正则自己建的日程不变，日历上的飞书会议也不动。
--   二、卡片（征稿、截止提醒、联席会议通知、讲座预告、签到通知）：Zoom 会的「加入会议」指向 Zoom，另列「Zoom 会议号 / 密码」；文字版同样。
--   三、发出去的卡片原地改：每条发出的消息记下飞书的消息编号；发件队列里带 edit_of 的一条，按自己的卡片内容改掉原来那条消息，不另发新的；
--       原来那条没记编号的（本迁移以前发的），按发出时间到群里找正则发的、标题对得上的那条卡片。改不成的记为失败，写明原因，不会改发新消息。
--   四、征稿、截止提醒、讲座预告发出以后，这一场的会议链接、时间、时长、报告截止、Zoom 会议号或密码、主题、说明变了的，
--       把发出的那几条卡片（各个群）原地改成现在的样子；只改链接的不另发更改通知。本迁移以前发的卡片没记是哪一场的，按卡片上的会名和开会时间对上。

alter table meeting_session add column zoom_id text check (zoom_id is null or zoom_id ~ '^[0-9]{9,12}$'),
  add column zoom_pwd text check (zoom_pwd is null or zoom_pwd ~ '^[A-Za-z0-9]{1,20}$');
alter table feishu_outbox add column message_id text check (message_id is null or length(message_id) <= 100);

-- 卡片上的「Zoom 会议号 / 密码」；不是 Zoom 会的为空（卡片整理时去掉）
create function session_zoom_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select m.zoom_id || coalesce(' / ' || m.zoom_pwd, '') from meeting_session m where m.id = p_session and m.zoom_id is not null
$$;
-- 文字版的会议链接一行：Zoom 会另写会议号和密码
create function session_meet_line(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select '会议链接：' || session_meet_url(m.id) || '。' || case when m.zoom_id is not null then format('Zoom 会议号 %s%s。', m.zoom_id, coalesce('，密码 ' || m.zoom_pwd, '')) else '' end
  from meeting_session m where m.id = p_session and session_meet_url(m.id) is not null
$$;

-- 发件：p_ref 记下是哪一场的哪一种卡片（征稿、提醒、预告），以后这一场变了好原地改
drop function session_post(text[], text, text, text, jsonb);
create function session_post(p_targets text[], p_text text, p_url text default null, p_btn text default null, p_card jsonb default null, p_ref jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  foreach t in array coalesce(p_targets, '{}') loop
    insert into feishu_outbox (target, payload)
    values (t, jsonb_strip_nulls(jsonb_build_object('text', p_text, 'url', p_url, 'btn', p_btn, 'card', session_card_clean(p_card), 'ref', p_ref, 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
  end loop;
end $$;

-- 征稿（研讨会）、联席会议通知、截止提醒、讲座预告：文字、卡片、发到哪、按钮链接，发出和原地改都从这里取
create function session_card_text(p_session uuid, p_kind text) returns text language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; ag text;
begin
  select * into m from meeting_session where id = p_session;
  if p_kind = 'cfp' and m.kind = 'seminar' then return session_cfp_text(m.id);
  elsif p_kind = 'cfp' then
    ag := session_agenda_text(m.id);
    return format('联席会议通知：联席会议定于 %s（北京时间）召开，时长 %s 分钟。%s%s', bj_at(m.starts_at), m.minutes, coalesce(session_meet_line(m.id), ''),
      case when ag = '' then E'\n议程：还没有已附议待表决的议题，开会前附议的列入。' else E'\n议程：\n' || ag end);
  elsif p_kind = 'remind' then
    return format('研讨会征稿提醒：%s的报告 %s（北京时间）截止，会议 %s（北京时间）召开。还没投稿的，在正则「快照与质疑」页提交本期快照，再点「提交研讨会」。',
      session_name(m.kind, m.seminar), bj_at(m.cfp_until), bj_at(m.starts_at));
  else
    return format('讲座预告：周日讲座 %s（北京时间）%s，时长 %s 分钟。%s', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, m.minutes,
      coalesce(session_meet_line(m.id), ''));
  end if;
end $$;

create function session_card_json(p_session uuid, p_kind text) returns jsonb language plpgsql stable security definer set search_path = public as $$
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

create function session_card_send(p_session uuid, p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  perform session_post(case when p_kind = 'preview' or (p_kind = 'cfp' and m.kind <> 'seminar') then array['group'] else session_targets(m.id) end,
    session_card_text(m.id, p_kind),
    case when m.kind = 'seminar' then '#/seminar/' || m.seminar when m.kind = 'council' then '#/council' end,
    case when m.kind = 'seminar' then '查看研讨会' when m.kind = 'council' then '查看联席会议' end,
    session_card_json(m.id, p_kind), jsonb_build_object('session', m.id, 'kind', p_kind));
end $$;

-- 发出去的卡片原地改：这一场发过的征稿、提醒、预告（各个群），各排一条 edit_of；同一条还没改的，换成最新的内容。
-- 本迁移以前发的卡片没记是哪一场的：按卡片上的会名和开会时间（改之前的）对上
create function session_refresh_cards(p_session uuid, p_old_start timestamptz) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; k text; pl jsonb; n int := 0;
begin
  select * into m from meeting_session where id = p_session;
  if m.status not in ('scheduled','open') then return 0; end if;
  for r in select o.id, o.target, o.payload, coalesce(o.payload->'ref'->>'kind',
             case when o.payload->>'text' like '研讨会征稿：' || session_name(m.kind, m.seminar) || '定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when m.kind = 'council' and o.payload->>'text' like '联席会议通知：联席会议定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when o.payload->>'text' like '研讨会征稿提醒：' || session_name(m.kind, m.seminar) || '的报告 %会议 ' || bj_at(p_old_start) || '%' then 'remind'
                  when m.kind = 'lecture' and o.payload->>'text' like '讲座预告：周日讲座 ' || bj_at(p_old_start) || '%' then 'preview' end) as kind
           from feishu_outbox o
           where o.status = 'sent' and not (o.payload ? 'edit_of') and o.payload ? 'card'
             and (o.payload->'ref'->>'session' = m.id::text or (o.payload->'ref' is null and o.created_at > now() - interval '30 days')) loop
    k := r.kind;
    if k is null or (r.payload->'ref'->>'session' is not null and r.payload->'ref'->>'session' <> m.id::text) then continue; end if;
    pl := jsonb_strip_nulls(jsonb_build_object('edit_of', r.id, 'text', session_card_text(m.id, k), 'card', session_card_clean(session_card_json(m.id, k)),
      'url', r.payload->'url', 'btn', r.payload->'btn', 'ref', jsonb_build_object('session', m.id, 'kind', k), 'by', '正则', 'at', r.payload->>'at'));
    update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = r.id::text;
    if not found then insert into feishu_outbox (target, payload) values (r.target, pl); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create function trg_session_refresh_cards() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.cfp_sent_at is not null or new.remind_sent_at is not null or new.preview_sent_at is not null)
     and (old.cal_url, old.zoom_id, old.zoom_pwd, old.starts_at, old.minutes, old.cfp_until, old.theme, old.note)
         is distinct from (new.cal_url, new.zoom_id, new.zoom_pwd, new.starts_at, new.minutes, new.cfp_until, new.theme, new.note) then
    perform session_refresh_cards(new.id, old.starts_at);
  end if;
  return null;
end $$;

-- 定时任务：发出后记下飞书的消息编号；改原消息用；改不成的记为失败，不重试也不改发新消息
create function outbox_sent_msg(p_id bigint, p_msg text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_msg, '') !~ '^[A-Za-z0-9_-]{1,100}$' then return; end if;
  update feishu_outbox set message_id = p_msg where id = p_id and message_id is null;
end $$;
create function outbox_edit_target(p_id bigint) returns table (target text, message_id text, sent_at timestamptz, title text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select o.target, o.message_id, o.sent_at, o.payload->'card'->>'title' from feishu_outbox o where o.id = p_id and o.status = 'sent';
end $$;
create function outbox_fail(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = left(coalesce(p_reason, '改不成'), 300) where id = p_id and status = 'queued';
end $$;

create or replace function public.session_meet_url(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case when m.zoom_id is not null then case when m.cal_url ~* 'zoom\.(us|com\.cn)/j/' then m.cal_url else 'https://zoom.us/j/' || m.zoom_id end
    else coalesce(m.cal_url, case when e.feishu_no is not null then 'https://vc.feishu.cn/j/' || e.feishu_no end, case when e.zoom_id is not null then 'https://zoom.us/j/' || e.zoom_id end) end
  from meeting_session m left join attend_event e on e.id = m.event_id where m.id = p_session
$$;

create or replace function public.session_cfp_text(p_session uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  select format('研讨会征稿：%s定于 %s（北京时间）召开，时长 %s 分钟。报告截止：%s（北京时间）。%s%s%s', session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until),
    case when m.theme is not null then '主题：' || m.theme || '。' else '' end, case when m.note is not null then m.note || '。' else '' end,
    coalesce(session_meet_line(m.id), ''))
    || E'\n' || format('投稿办法：在正则「快照与质疑」页提交本期快照，再点「提交研讨会」，勾选「%s」；组织者决定接收为口头报告或海报，接收的列入这一场的议程。', (select name from seminar where code = m.seminar))
  from meeting_session m where m.id = p_session
$$;

create or replace function public.session_send_cfp(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session for update;
  if m.kind not in ('seminar','council') or m.cfp_sent_at is not null or m.status <> 'scheduled' then return; end if;
  perform session_card_send(m.id, 'cfp');
  -- 征稿到截止的间隔从发出征稿算
  update meeting_session set cfp_sent_at = app_now(), cfp_basis = app_now() where id = m.id;
end $$;

create or replace function public.meeting_schedule_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare m meeting_session; e attend_event; k int := 0; v_id uuid; who uuid; cal boolean := (select value #>> '{}' from path_param where key = 'calendar_id') is not null;
  guard timestamptz := (select (value #>> '{}')::timestamptz from path_param where key = 'schedule_live_from');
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
  -- 讲座预告：前一天上午十点以后发到大群
  for m in select * from meeting_session where kind = 'lecture' and status = 'scheduled' and starts_at is not null and preview_sent_at is null
            and app_now() >= ((held_on - 1) + time '10:00') at time zone 'Asia/Shanghai' and app_now() < starts_at and session_soon(starts_at) for update loop
    perform session_card_send(m.id, 'preview');
    update meeting_session set preview_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end $$;

create or replace function public.meeting_live_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
    perform session_post(session_targets(m.id), format('签到通知：%s已开始（%s 北京时间）%s。签到：在会议现场页查看签到办法，签到码在会上共享的屏幕上，在正则「我的事项」点「签到」输入；线上参会、挂了飞书会议的自动签到。%s%s',
      session_name(m.kind, m.seminar), bj_at(e.started_at), case when m.theme is not null then '，主题：' || m.theme else '' end,
      case when u is not null then E'\n' || coalesce(session_meet_line(m.id), '') else '' end,
      case when m.kind = 'lecture' then '' when ag = '' then case when m.kind = 'council' then E'\n议程：没有待表决的议题。' else E'\n今日议程：还没有接收的快照。' end else E'\n今日议程：\n' || ag end), '#/live/' || e.id, '进入会议现场',
      jsonb_strip_nulls(jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 已开会，请签到', 'tone', 'todo', 'tag', '签到',
        'fields', jsonb_build_array(jsonb_build_array('开始（北京时间）', bj_at(e.started_at)), jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')),
          jsonb_build_array('签到', '签到码在会上共享的屏幕上，在「我的事项」点「签到」输入；线上参会、挂了飞书会议的自动签到')),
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
        perform session_post(array[c], format('研讨会散会：%s已散会。出席 %s 人；讨论完 %s / %s 份快照，记入质疑 %s 条；待记入的质疑草稿 %s 条，由组织者在会议现场页核对记入。',
          st->>'name', st->>'present', st->>'done', st->>'total', st->>'queries', st->>'drafts'), st->>'url', '查看现场与草稿');
      end if;
    end if;
    update meeting_session set final_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end $$;

create or replace function public.session_link_event(p_session uuid, p_event uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  update meeting_session set status = 'open', event_id = p_event, updated_at = now() where id = p_session;
  -- 联席会议：已附议、待会上表决的议题挂到这场会上
  if m.kind = 'council' then
    update motion set meeting_id = p_event where status = 'seconded' and not online and meeting_id is null;
  end if;
  if m.zoom_id is not null then
    update attend_event set zoom_id = m.zoom_id, feishu_no = null, sync_note = '已从中心日历的日程挂上 Zoom 会议'
    where id = p_event and zoom_id is null;
  elsif m.cal_url ~ '(feishu|larksuite)' and length(regexp_replace(m.cal_url, '[^0-9]', '', 'g')) >= 9 then
    update attend_event set feishu_no = right(regexp_replace(m.cal_url, '[^0-9]', '', 'g'), 9), sync_note = '已从中心日历的日程挂上飞书会议'
    where id = p_event and feishu_no is null and zoom_id is null;
  elsif m.cal_url ~ 'zoom\.(us|com\.cn)/j/[0-9]{9,12}' then
    update attend_event set zoom_id = substring(m.cal_url from 'zoom\.(?:us|com\.cn)/j/([0-9]{9,12})'), sync_note = '已从中心日历的日程挂上 Zoom 会议'
    where id = p_event and feishu_no is null and zoom_id is null;
  end if;
end $$;

create or replace function public.calendar_pull_save(p_items jsonb)
 RETURNS TABLE(session_id uuid, cal_event_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare it jsonb; m meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; v_id uuid; cfp timestamptz; u text; d date; zid text; zpw text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(x->>'id'), '{}') into ids from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce(x->>'status', '') <> 'cancelled';
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'id', '') = '' or length(it->>'id') > 200 then continue; end if;
    st := case when jsonb_typeof(it->'start') = 'number' then to_timestamp((it->>'start')::bigint) end;
    en := case when jsonb_typeof(it->'end') = 'number' then to_timestamp((it->>'end')::bigint) end;
    mins := case when st is not null and en is not null then least(480, greatest(15, (extract(epoch from en - st) / 60)::int)) end;
    u := case when it->>'url' ~ '^https://\S+$' and length(it->>'url') <= 500 then it->>'url' end;
    -- 日程里写着 Zoom 的：以 Zoom 为准，链接用写着的 Zoom 链接，没有就用会议号拼；密码另存，不进链接
    zid := case when regexp_replace(coalesce(it->>'zoom_id', ''), '[ -]', '', 'g') ~ '^[0-9]{9,12}$' then regexp_replace(it->>'zoom_id', '[ -]', '', 'g') end;
    zpw := case when zid is not null and it->>'zoom_pwd' ~ '^[A-Za-z0-9]{1,20}$' then it->>'zoom_pwd' end;
    if zid is not null then
      u := case when it->>'zoom_url' ~* '^https://([a-z0-9-]+\.)*zoom\.(us|com\.cn)/j/[0-9]{9,12}$' then it->>'zoom_url' else 'https://zoom.us/j/' || zid end;
    end if;
    select * into m from meeting_session where meeting_session.cal_event_id = it->>'id' for update;
    if not found then
      if it->>'status' = 'cancelled' or st is null or st <= app_now() then continue; end if;
      select * into mk from calendar_match(it->>'summary');
      if mk.kind is null then continue; end if;
      d := (st at time zone 'Asia/Shanghai')::date;
      select * into m from meeting_session x where x.kind = mk.kind and x.seminar is not distinct from mk.seminar and x.status = 'scheduled'
        and (x.cal_event_id is null or not (x.cal_event_id = any(ids)))
        and ((x.starts_at is not null and abs(extract(epoch from x.starts_at - st)) < 7200) or (x.held_on = d and (x.starts_at is null or x.cal_event_id is not null)))
        order by (x.cal_event_id is null), abs(extract(epoch from coalesce(x.starts_at, st) - st)) limit 1 for update;
      if not found then
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        if cfp <= app_now() then cfp := app_now() + (st - app_now()) / 2; end if;
        insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, source, cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, cfp_basis, zoom_id, zoom_pwd)
        values (mk.kind, mk.seminar, d, st, coalesce(mins, 60), cfp, 'calendar', it->>'id', u, st, en, now(), case when mk.kind = 'seminar' then app_now() end, zid, zpw);
        continue;
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), zoom_id = zid, zoom_pwd = zpw,
      cal_url = case when zid is null and m.zoom_id is not null then u else coalesce(u, cal_url) end
    where id = m.id;
    if it->>'status' = 'cancelled' then perform calendar_event_gone(m.id); continue; end if;
    if m.status = 'scheduled' and st is not null and (st is distinct from m.cal_start or en is distinct from m.cal_end or m.cal_event_id is distinct from it->>'id')
       and not exists (select 1 from calendar_job j where j.session_id = m.id and j.status = 'queued') then
      update meeting_session set cal_start = st, cal_end = en where id = m.id;
      if st > app_now() and (st is distinct from m.starts_at or mins is distinct from m.minutes) then
        cfp := case when m.kind = 'seminar' then case when m.cfp_until = m.starts_at - interval '2 hours' then st - interval '2 hours' when m.cfp_until < st then m.cfp_until else st - (m.starts_at - m.cfp_until) end end;
        if m.kind = 'seminar' and (cfp >= st or cfp is null) then cfp := st - interval '1 hour'; end if;
        update meeting_session set held_on = (st at time zone 'Asia/Shanghai')::date, starts_at = st, minutes = coalesce(mins, minutes), cfp_until = cfp, moved = true, updated_at = now() where id = m.id;
        perform session_notify_change(m.id, m.starts_at, m.cfp_until);
      end if;
    end if;
  end loop;
  return query select x.id, x.cal_event_id from meeting_session x
    where x.cal_event_id is not null and x.status = 'scheduled' and not (x.cal_event_id = any(ids)) and x.held_on between app_today() and app_today() + 59
      and not exists (select 1 from calendar_job j where j.session_id = x.id and j.status = 'queued');
end $$;

create trigger session_refresh_cards after update on meeting_session for each row execute function trg_session_refresh_cards();

select expose('outbox_sent_msg(bigint, text)', 'outbox_edit_target(bigint)', 'outbox_fail(bigint, text)');
do $$ declare f text; begin
  foreach f in array array['session_zoom_text(uuid)', 'session_meet_line(uuid)', 'session_post(text[], text, text, text, jsonb, jsonb)', 'session_card_text(uuid, text)',
    'session_card_json(uuid, text)', 'session_card_send(uuid, text)', 'session_refresh_cards(uuid, timestamptz)', 'trg_session_refresh_cards()'] loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;
