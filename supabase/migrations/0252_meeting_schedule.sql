-- 会议排期（中心负责人 2026-11-29）：主题研讨会、周日讲座（联席会议可选）先排期，再由中台按时开会、散会、发通知。
--   一、排期：研讨会由该研讨会的组织者（中心负责人亦可）排下一次：开始时间（北京时间）、时长、报告截止（早于开始）、主题和说明（选填）；
--       开会前可以改、可以取消。周日讲座由人事岗按「每两周一次」的规则排（锚定 2026-03-15，周日），中台自动排出往后八周，
--       单次可以改期或取消（如节假日）。讲座的开始时间未定前，日历照样标出这一天，但不自动开会、不发预告。
--       现在各研讨会（每周）、讲座（每两周）、联席会议都已在中心日历上，以日历为准：中台不预置规则，规则只在中心日历上没有的时候用。
--   二、通知只发开会前 72 小时内的：研讨会开会前 72 小时（排期时已不足 72 小时的当即）向该研讨会的飞书群和全员大群发征稿通知；
--       征稿到报告截止超过 24 小时的，截止前约 24 小时再提醒一次；72 小时内改时间或截止发更改通知，取消发取消通知；更远的改动、取消不发，
--       到时征稿写的就是新的时间。讲座不征稿，前一天上午十点后向大群发讲座预告。从中心日历读进来的，报告截止默认为开会前 24 小时。
--       联席会议同样：开会前 72 小时向大群发联席会议通知（时间、会议链接、议程：已附议待表决的议题），开会时发签到通知。
--       上线时（迁移执行后 30 分钟内）开始的会，不自动开会、不发签到通知，免得上线当中突然发出。
--   三、研讨会的飞书群：定时任务每小时读正则所在的群，组织者或中心负责人在研讨会页选定本研讨会的群；没选的只发大群。
--   四、自动开会、散会：到开始时间中台自动开会（与「开会」一样有签到码，记在排期的人名下），开始后时长加 60 分钟仍未散会的自动散会。
--       组织者手动「开会」时，前后两小时内有排期的，挂到那一场上，不另开一场。
--   五、开会后向研讨会群和大群发签到通知（讲座只发大群），附会议现场页和飞书会议链接、当天议程。签到码只在会上共享的屏幕上，不进通知。
--       开会期间，研讨会群里有一张现场卡片，中台按现场的变化原地更新（至多每分钟一次）：当前哪一份、谁在报告、处在报告/写卡/质疑哪一段、
--       发言顺序、签到人数、已讨论几份；散会后卡片改为已散会，另发一条散会小结。
--   六、中心日历：正则里排的每一场（含讲座）由定时任务写到中心日历上（附飞书视频会议，尽量开自动录制），改、取消同步过去；
--       组织者直接在中心日历上加的、改的、删的研讨会和讲座，下一轮同步时进正则（重复日程按每一次展开）；哪个日程标题对应哪个会，
--       由中心负责人在对照表里维护（已按现在日历上的标题预置）。日历上已有的那一次不另建日程。日历写入经队列办理，失败的重试。
--   七、议程：研讨会某一场的议程，是这个研讨会在开会那一期接收讨论的快照（口头报告在前、海报在后）；联席会议的议程是已附议、
--       待会上表决的议题（附议即列入下次会议），开会时把这些议题挂到这场会上（motion.meeting_id）。都不另建对象。
--   八、中心日历上的标题对照：只预置核对过时间的几项（医疗、金融两个研讨会的例会，联席会议，周日讲座）；认知基础、人文社会的研讨会
--       不在日历上，由组织者在正则排期、写到日历上。

-- ---------- 时钟 ----------
-- 定时任务和排期用的「现在」。线上即 now()；测试里可设 app.now
create function app_now() returns timestamptz language sql stable as
$$ select coalesce(nullif(current_setting('app.now', true), '')::timestamptz, now()) $$;

-- 北京时间的写法：12月6日（周日）14:00
create function bj_at(p timestamptz) returns text language sql stable as $$
  select case when p is null then '时间未定' else
    to_char(p at time zone 'Asia/Shanghai', 'FMMM"月"FMDD"日"') || '（' || (array['周日','周一','周二','周三','周四','周五','周六'])[extract(dow from p at time zone 'Asia/Shanghai')::int + 1] || '）'
    || to_char(p at time zone 'Asia/Shanghai', 'HH24:MI') end
$$;
create function bj_day(p date) returns text language sql immutable as $$
  select to_char(p, 'FMMM"月"FMDD"日"') || '（' || (array['周日','周一','周二','周三','周四','周五','周六'])[extract(dow from p)::int + 1] || '）'
$$;

-- ---------- 正则所在的飞书群 ----------
create table feishu_chat (
  id      text primary key check (id ~ '^oc_[0-9a-z]{10,64}$'),
  name    text not null default '' check (length(name) <= 200),
  seen_at timestamptz not null default now()
);
select seal('feishu_chat');

alter table seminar add column chat_id text references feishu_chat(id) on delete set null;

-- 定时任务：存正则所在的群（每小时一次）
create function feishu_chat_save(p_items jsonb) returns int language plpgsql security definer set search_path = public as $$
declare it jsonb; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'chat_id', '') !~ '^oc_[0-9a-z]{10,64}$' then continue; end if;
    insert into feishu_chat (id, name, seen_at) values (it->>'chat_id', left(coalesce(it->>'name', ''), 200), now())
    on conflict (id) do update set name = excluded.name, seen_at = excluded.seen_at;
    k := k + 1;
  end loop;
  return k;
end $$;

-- 研讨会的群：该研讨会的组织者或中心负责人选定；空着即只发大群
create function set_seminar_chat(p_seminar text, p_chat text) returns void language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_chat, '')), '');
begin
  if not is_organizer(p_seminar) then raise exception '由该研讨会的组织者或中心负责人选定' using errcode = '42501'; end if;
  if c is not null and not exists (select 1 from feishu_chat where id = c) then raise exception '正则不在这个群里，请先把正则加进群，一小时内出现在列表里'; end if;
  update seminar set chat_id = c, updated_at = now() where code = p_seminar;
  if not found then raise exception '研讨会不存在'; end if;
end $$;

-- ---------- 排期 ----------
create table meeting_series (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null unique check (kind in ('lecture','council')),
  rule       text not null default 'biweekly' check (rule = 'biweekly'),   -- 每两周一次，与锚定日同一个星期几
  anchor     date not null,
  start_time time,                                                       -- 北京时间；未定的为空
  minutes    int not null default 120 check (minutes between 15 and 480),
  title      text check (title is null or length(title) <= 120),
  active     boolean not null default true,
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);
select seal('meeting_series');
create trigger audit after insert or update or delete on meeting_series for each row execute function trg_audit();
-- 不预置规则：周日讲座（每两周，与 2026-03-15 同一节奏）已在中心日历上，按日历读进来

create table meeting_session (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('lecture','seminar','council')),
  seminar      text references seminar(code),
  series_id    uuid references meeting_series(id),
  slot         date,                                    -- 按规则排出的那一天；改期后不变，不再按规则补排
  held_on      date not null,                           -- 北京时间的日期
  starts_at    timestamptz,                             -- 讲座的时间未定时为空
  minutes      int not null default 120 check (minutes between 15 and 480),
  cfp_until    timestamptz,                             -- 报告截止
  theme        text check (theme is null or length(theme) <= 120),
  note         text check (note is null or length(note) <= 500),
  status       text not null default 'scheduled' check (status in ('scheduled','open','done','cancelled','missed')),
  event_id     uuid unique references attend_event(id),
  moved        boolean not null default false,          -- 单独改过的，按规则改时间时不跟着改
  source       text not null default 'zhengze' check (source in ('zhengze','series','calendar')),
  scheduled_by uuid references app_user(id),
  created_at   timestamptz not null default app_now(),
  updated_at   timestamptz not null default now(),
  cfp_basis    timestamptz,                             -- 征稿或最近一次改截止的时间，据此判断要不要截止前提醒
  cfp_sent_at timestamptz, remind_sent_at timestamptz, preview_sent_at timestamptz, signin_sent_at timestamptz, final_sent_at timestamptz,
  auto_opened  boolean not null default false,
  auto_ended   boolean not null default false,
  live_msg_id  text check (live_msg_id is null or length(live_msg_id) <= 100),   -- 研讨会群里现场卡片的消息编号
  live_hash    text,
  live_sent_at timestamptz,
  cal_event_id text unique check (cal_event_id is null or length(cal_event_id) <= 200),   -- 中心日历上的日程
  cal_url      text check (cal_url is null or (cal_url ~ '^https://' and length(cal_url) <= 500)),   -- 日程上的飞书视频会议
  cal_start    timestamptz,                             -- 日历上最近一次写入或读到的时间，据此分辨谁改的
  cal_end      timestamptz,
  cal_seen_at  timestamptz,
  own_event    boolean not null default false,          -- 日程是正则建的（不是日历上原有的那一次）：改时连标题、说明一起改
  check ((kind = 'seminar') = (seminar is not null)),
  check (kind <> 'seminar' or (starts_at is not null and cfp_until is not null and cfp_until < starts_at)),
  check (series_id is null or kind <> 'seminar'),
  unique (series_id, slot)
);
create index meeting_session_upcoming on meeting_session (status, starts_at);
select seal('meeting_session');
create trigger audit after insert or update or delete on meeting_session for each row execute function trg_audit();

-- 中心日历的写入队列：一场会至多一条待办，删除盖过写入
create table calendar_job (
  id         bigint generated always as identity primary key,
  session_id uuid not null references meeting_session(id) on delete cascade,
  act        text not null check (act in ('upsert','delete')),
  status     text not null default 'queued' check (status in ('queued','done','failed')),
  attempts   int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index calendar_job_queued on calendar_job (status, id);
select seal('calendar_job');

-- 日历日程标题对应哪个会：标题里含这一段（不计空格和大小写）即是。中心负责人维护
create table calendar_title_map (
  pattern text primary key check (length(btrim(pattern)) between 2 and 80),
  kind    text not null check (kind in ('lecture','seminar','council')),
  seminar text references seminar(code),
  set_by  uuid references app_user(id),
  set_at  timestamptz not null default now(),
  check ((kind = 'seminar') = (seminar is not null))
);
select seal('calendar_title_map');
create trigger audit after insert or update or delete on calendar_title_map for each row execute function trg_audit();
insert into calendar_title_map (pattern, kind, seminar) values
  ('AI+医疗多模态', 'seminar', 'med'), ('AI +金融项目会', 'seminar', 'fin'), ('联席会议', 'council', null), ('The Fin AI Webinar Series', 'lecture', null);

create function save_calendar_title(p_pattern text, p_kind text, p_seminar text default null) returns void language plpgsql security definer set search_path = public as $$
declare pt text := btrim(coalesce(p_pattern, ''));
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人维护' using errcode = '42501'; end if;
  if length(pt) not between 2 and 80 then raise exception '标题片段 2 到 80 个字'; end if;
  if p_kind not in ('lecture','seminar','council') then raise exception '会议类别不对'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  insert into calendar_title_map (pattern, kind, seminar, set_by) values (pt, p_kind, case when p_kind = 'seminar' then p_seminar end, app_uid())
  on conflict (pattern) do update set kind = excluded.kind, seminar = excluded.seminar, set_by = excluded.set_by, set_at = now();
end $$;
create function remove_calendar_title(p_pattern text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人维护' using errcode = '42501'; end if;
  delete from calendar_title_map where pattern = p_pattern;
  if not found then raise exception '对照表里没有这一条'; end if;
end $$;

-- 上线保护：迁移执行后 30 分钟内开始的会，不自动开会、不发签到通知
insert into path_param (key, value) values ('schedule_live_from', to_jsonb(now() + interval '30 minutes')) on conflict (key) do update set value = excluded.value;
-- 联席会议的飞书群：中心负责人选定；选了的，开会期间现场卡片发到这个群
insert into path_param (key, value) values ('council_chat', 'null') on conflict (key) do nothing;
create function set_council_chat(p_chat text) returns void language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_chat, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人选定' using errcode = '42501'; end if;
  if c is not null and not exists (select 1 from feishu_chat where id = c) then raise exception '正则不在这个群里，请先把正则加进群，一小时内出现在列表里'; end if;
  update path_param set value = to_jsonb(c) where key = 'council_chat';
end $$;
create function council_chat() returns text language sql stable security definer set search_path = public as $$
  select value #>> '{}' from path_param where key = 'council_chat'
$$;
-- 开会前 72 小时内（通知只发这一段里的会）
create function session_soon(p_start timestamptz) returns boolean language sql stable as $$
  select p_start is not null and p_start <= app_now() + interval '72 hours'
$$;

-- 视频会议的主持人（日历上开自动录制要用）：中心负责人可以指定一人；没指定的用排期的人
insert into path_param (key, value) values ('calendar_vc_owner', 'null') on conflict (key) do nothing;
create function set_calendar_vc_owner(p_user uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人指定' using errcode = '42501'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '人员不存在'; end if;
  update path_param set value = to_jsonb(p_user) where key = 'calendar_vc_owner';
end $$;

-- ---------- 内部：名称、对象、发送 ----------
create function session_name(p_kind text, p_seminar text) returns text language sql stable security definer set search_path = public as $$
  select case p_kind when 'seminar' then '「' || (select name from seminar where code = p_seminar) || '」主题研讨会' when 'lecture' then '周日讲座' else '联席会议' end
$$;
-- 日历上的标题
create function session_summary(s meeting_session) returns text language sql stable security definer set search_path = public as $$
  select case s.kind when 'seminar' then (select name from seminar where code = s.seminar) || '主题研讨会' when 'lecture' then '周日讲座' else '联席会议' end
    || case when s.theme is not null then '：' || s.theme else '' end
$$;
create function session_end(s meeting_session) returns timestamptz language sql stable as $$
  select s.starts_at + make_interval(mins => s.minutes)
$$;
-- 会议链接：日历上的飞书视频会议，或这场会挂上的飞书、Zoom 会议
create function session_meet_url(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce(m.cal_url, case when e.feishu_no is not null then 'https://vc.feishu.cn/j/' || e.feishu_no end, case when e.zoom_id is not null then 'https://zoom.us/j/' || e.zoom_id end)
  from meeting_session m left join attend_event e on e.id = m.event_id where m.id = p_session
$$;
-- 发到哪些群：研讨会发本研讨会的群（选了的话）和大群；讲座、联席会议只发大群
create function session_targets(p_session uuid) returns text[] language sql stable security definer set search_path = public as $$
  select case when m.kind = 'seminar' and sm.chat_id is not null then array[sm.chat_id, 'group'] else array['group'] end
  from meeting_session m left join seminar sm on sm.code = m.seminar where m.id = p_session
$$;
-- p_card：通知卡片 {title, tone, tag, fields: [[名, 值]], list: {title, items}, buttons: [{text, url, primary}]}；text 仍是卡片发不出时的文字版
create function session_post(p_targets text[], p_text text, p_url text default null, p_btn text default null, p_card jsonb default null) returns void language plpgsql security definer set search_path = public as $$
declare t text;
begin
  foreach t in array coalesce(p_targets, '{}') loop
    insert into feishu_outbox (target, payload)
    values (t, jsonb_strip_nulls(jsonb_build_object('text', p_text, 'url', p_url, 'btn', p_btn, 'card', p_card, 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
  end loop;
end $$;

-- 卡片的按钮：会议链接知道的才放「加入会议」
create function session_buttons(p_first jsonb, p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select p_first || case when session_meet_url(p_session) is not null then jsonb_build_array(jsonb_build_object('text', '加入会议', 'url', session_meet_url(p_session))) else '[]'::jsonb end
$$;
-- 卡片的标题：「医疗主题研讨会」「周日讲座」「联席会议」
create function session_short(p_kind text, p_seminar text) returns text language sql stable security definer set search_path = public as $$
  select case p_kind when 'seminar' then (select name from seminar where code = p_seminar) || '主题研讨会' when 'lecture' then '周日讲座' else '联席会议' end
$$;
create function session_items(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(to_jsonb(string_to_array(nullif(session_agenda_text(p_session), ''), E'\n')), '[]'::jsonb);
end $$;

-- 一场研讨会的议程：这个研讨会在开会那一期接收讨论的快照；已在别的会上讨论完的不算
create function session_agenda(p_session uuid) returns table (pitch_id uuid, ord int, label text, fmt text, status text, minutes int)
language sql stable security definer set search_path = public as $$
  select x.id, (row_number() over (order by case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id))::int,
         coalesce(case when s.person_id is not null then (select name from app_user where id = s.person_id) || ' · ' || coalesce(s.title, '主线草稿') end, p.name),
         case x.format when 'oral' then '口头报告' when 'poster' then '海报' else '' end, x.status, x.minutes
  from meeting_session m
  join snapshot_pitch x on x.seminar = m.seminar and x.status in ('accepted','closed')
  join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
  where m.id = p_session and m.kind = 'seminar' and s.period_start = token_period(m.held_on)
    and (x.meeting_id is null or x.meeting_id is not distinct from m.event_id)
$$;
-- 联席会议的议程：已附议、待会上表决的议题；开了会的，加上挂在这场会上的
create function council_agenda(p_session uuid) returns table (motion_id uuid, seq int, title text, rule text, status text)
language sql stable security definer set search_path = public as $$
  select x.id, x.seq, x.title,
         case when x.mtype = 'inquiry' then '过问，不表决' else (case x.threshold when 'two_thirds' then '三分之二' when 'abs_majority' then '全体过半数' else '过半数' end) || ' · ' || case x.ballot when 'secret' then '不记名' else '记名' end end,
         x.status
  from meeting_session m join motion x on (x.status = 'seconded' and not x.online and m.status = 'scheduled') or (m.event_id is not null and x.meeting_id = m.event_id)
    or (x.status = 'seconded' and not x.online and m.status = 'open')
  where m.id = p_session and m.kind = 'council'
$$;

create function session_agenda_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case when (select kind from meeting_session where id = p_session) = 'council' then
    (select coalesce(string_agg(format('%s. 第 %s 号议题「%s」（%s）', r.n, r.seq, r.title, r.rule), E'\n' order by r.n), '')
     from (select a.*, row_number() over (order by a.seq) as n from council_agenda(p_session) a) r)
  else
    (select coalesce(string_agg(format('%s. %s%s', a.ord, a.label, case when a.fmt <> '' then format('（%s %s 分钟）', a.fmt, a.minutes) else '' end), E'\n' order by a.ord), '')
     from session_agenda(p_session) a) end
$$;

-- 日历写入入队；没设中心日历的不入队
create function calendar_enqueue(p_session uuid, p_act text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  if (select value #>> '{}' from path_param where key = 'calendar_id') is null then return; end if;
  select * into m from meeting_session where id = p_session;
  if not found then return; end if;
  if p_act = 'delete' and m.cal_event_id is null then
    delete from calendar_job where session_id = p_session and status = 'queued';
    return;
  end if;
  update calendar_job set act = p_act, attempts = 0, last_error = null where session_id = p_session and status = 'queued';
  if not found then insert into calendar_job (session_id, act) values (p_session, p_act); end if;
end $$;

-- ---------- 内部：各类通知 ----------
create function session_cfp_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select format('研讨会征稿：%s定于 %s（北京时间）召开，时长 %s 分钟。报告截止：%s（北京时间）。%s%s%s', session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until),
    case when m.theme is not null then '主题：' || m.theme || '。' else '' end, case when m.note is not null then m.note || '。' else '' end,
    case when session_meet_url(m.id) is not null then '会议链接：' || session_meet_url(m.id) || '。' else '' end)
    || E'\n' || format('投稿办法：在正则「快照与质疑」页提交本期快照，再点「提交研讨会」，勾选「%s」；组织者决定接收为口头报告或海报，接收的列入这一场的议程。', (select name from seminar where code = m.seminar))
  from meeting_session m where m.id = p_session
$$;

create function session_send_cfp(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; ag text; u text;
begin
  select * into m from meeting_session where id = p_session for update;
  if m.kind not in ('seminar','council') or m.cfp_sent_at is not null or m.status <> 'scheduled' then return; end if;
  if m.kind = 'seminar' then
    perform session_post(session_targets(m.id), session_cfp_text(m.id), '#/seminar/' || m.seminar, '查看研讨会', jsonb_build_object(
      'title', session_short(m.kind, m.seminar) || ' · 征稿', 'tone', 'post', 'tag', '征稿',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
        jsonb_build_array('报告截止（北京时间）', bj_at(m.cfp_until)), jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('说明', coalesce(m.note, '')),
        jsonb_build_array('投稿办法', '「快照与质疑」页提交本期快照，再点「提交研讨会」，勾选「' || (select name from seminar where code = m.seminar) || '」')),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      -- 征稿卡片只有一个按钮：提交快照
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交快照', 'url', '#/iterate', 'primary', true))));
  else
    ag := session_agenda_text(m.id); u := session_meet_url(m.id);
    perform session_post(array['group'], format('联席会议通知：联席会议定于 %s（北京时间）召开，时长 %s 分钟。%s%s', bj_at(m.starts_at), m.minutes,
      case when u is not null then '会议链接：' || u || '。' else '' end,
      case when ag = '' then E'\n议程：还没有已附议待表决的议题，开会前附议的列入。' else E'\n议程：\n' || ag end), '#/council', '查看联席会议', jsonb_build_object(
      'title', '联席会议 · 通知', 'tone', 'post', 'tag', '通知',
      'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'), jsonb_build_array('说明', coalesce(m.note, ''))),
      'list', jsonb_build_object('title', '议程（已附议、待会上表决的议题；开会前附议的一并列入）', 'items', session_items(m.id)),
      'buttons', session_buttons(jsonb_build_array(jsonb_build_object('text', '查看议程', 'url', '#/council', 'primary', true)), m.id)));
  end if;
  -- 征稿到截止的间隔从发出征稿算
  update meeting_session set cfp_sent_at = app_now(), cfp_basis = app_now() where id = m.id;
end $$;

create function session_notify_change(p_session uuid, p_old_start timestamptz, p_old_cfp timestamptz) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; soon boolean;
begin
  select * into m from meeting_session where id = p_session for update;
  -- 原来或现在的时间在 72 小时内的才通知；更远的不发，到时的通知写的就是新的时间
  soon := session_soon(least(m.starts_at, p_old_start));
  if m.kind in ('seminar','council') then
    -- 征稿（联席会议通知）还没发的，发出时就是新的时间，不另发更改
    if m.cfp_sent_at is null or (m.starts_at is not distinct from p_old_start and m.cfp_until is not distinct from p_old_cfp) then return; end if;
    if m.cfp_until is distinct from p_old_cfp then update meeting_session set cfp_basis = app_now(), remind_sent_at = null where id = m.id; end if;
    -- 改到 72 小时以外的，到时重发征稿
    if not session_soon(m.starts_at) then update meeting_session set cfp_sent_at = null, cfp_basis = null, remind_sent_at = null where id = m.id; end if;
    if not soon then return; end if;
    if m.kind = 'seminar' then
      perform session_post(session_targets(m.id), format('研讨会时间更改：%s改为 %s（北京时间）召开，时长 %s 分钟；报告截止 %s（北京时间）。原定 %s 召开、%s 截止。',
        session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until), bj_at(p_old_start), bj_at(p_old_cfp)), '#/seminar/' || m.seminar, '查看研讨会');
    else
      perform session_post(array['group'], format('联席会议时间更改：联席会议改为 %s（北京时间）召开，时长 %s 分钟。原定 %s。', bj_at(m.starts_at), m.minutes, bj_at(p_old_start)), '#/council', '查看联席会议');
    end if;
  elsif m.kind = 'lecture' then
    -- 头一回定下时间的不算更改；改到另一天的，预告重发
    if p_old_start is null or m.starts_at is not distinct from p_old_start then return; end if;
    if (p_old_start at time zone 'Asia/Shanghai')::date <> m.held_on then update meeting_session set preview_sent_at = null where id = m.id; end if;
    if not soon then return; end if;
    perform session_post(array['group'], format('讲座时间更改：周日讲座改为 %s（北京时间）%s。原定 %s。', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, bj_at(p_old_start)));
  end if;
end $$;

create function session_notify_cancel(p_session uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; why text := case when nullif(btrim(coalesce(p_reason, '')), '') is not null then '原因：' || btrim(p_reason) || '。' else '' end;
begin
  select * into m from meeting_session where id = p_session;
  -- 只通知 72 小时内的；研讨会、联席会议还没发过通知的也不发
  if m.kind = 'seminar' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(session_targets(m.id), format('研讨会取消：原定 %s（北京时间）的%s取消。%s已接收的快照可等下一场，或交给其他研讨会。', bj_at(m.starts_at), session_name(m.kind, m.seminar), why), '#/seminar/' || m.seminar, '查看研讨会');
  elsif m.kind = 'council' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(array['group'], format('联席会议取消：原定 %s（北京时间）的联席会议取消。%s议程上的议题转到下次会议。', bj_at(m.starts_at), why), '#/council', '查看联席会议');
  elsif m.kind = 'lecture' and (session_soon(m.starts_at) or (m.starts_at is null and m.held_on <= app_today() + 3)) then
    perform session_post(array['group'], format('讲座取消：原定 %s 的周日讲座取消。%s', case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, why));
  end if;
end $$;

-- ---------- 排期的办理 ----------
create function session_ts(p_on date, p_time text) returns timestamptz language plpgsql stable as $$
begin
  if p_on is null then raise exception '请填写日期'; end if;
  if p_time is null or btrim(p_time) = '' then return null; end if;
  if btrim(p_time) !~ '^[0-9]{1,2}:[0-9]{2}(:00)?$' then raise exception '时间请写成 时:分，如 14:00'; end if;
  return (p_on + btrim(p_time)::time) at time zone 'Asia/Shanghai';
end $$;

-- 同一类会（同一个研讨会）前后两小时内不排两场
create function session_clash(p_kind text, p_seminar text, p_start timestamptz, p_on date, p_except uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_session m where m.kind = p_kind and m.seminar is not distinct from p_seminar and m.status in ('scheduled','open') and m.id is distinct from p_except
    and ((p_start is not null and m.starts_at is not null and abs(extract(epoch from m.starts_at - p_start)) < 7200)
      or ((p_start is null or m.starts_at is null) and m.held_on = p_on)))
$$;

create function schedule_session(p_kind text, p_seminar text, p_on date, p_time text, p_minutes int, p_cfp_on date default null, p_cfp_time text default null,
  p_theme text default null, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; sem text := case when p_kind = 'seminar' then p_seminar end;
begin
  if not can_run_meeting(p_kind, p_seminar) then raise exception '研讨会由该研讨会的组织者、讲座由人事岗、联席会议由中心助理排期' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council') then raise exception '会议类别不对'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  st := session_ts(p_on, p_time);
  if st is null then raise exception '请填写开始时间（北京时间）'; end if;
  if st <= app_now() then raise exception '开始时间须晚于现在'; end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if p_kind = 'seminar' then
    if p_cfp_on is null then raise exception '请填写报告截止的日期'; end if;
    cfp := session_ts(p_cfp_on, coalesce(nullif(btrim(coalesce(p_cfp_time, '')), ''), '23:59'));
    if cfp >= st then raise exception '报告截止须早于开会时间'; end if;
    if cfp <= app_now() then raise exception '报告截止须晚于现在'; end if;
  end if;
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if session_clash(p_kind, sem, st, p_on, null) then raise exception '前后两小时内已排了一场，请改那一场'; end if;
  insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, theme, note, scheduled_by, cfp_basis)
  values (p_kind, sem, p_on, st, p_minutes, cfp, th, nt, app_uid(), null) returning id into v_id;
  perform calendar_enqueue(v_id, 'upsert');
  -- 征稿（联席会议通知）在开会前 72 小时由定时任务发，日历上的视频会议建好后连同会议链接一起发；已不足 72 小时、又没设中心日历的当即发
  if session_soon(st) and (select value #>> '{}' from path_param where key = 'calendar_id') is null then perform session_send_cfp(v_id); end if;
  return v_id;
end $$;

create function edit_session(p_id uuid, p_on date, p_time text, p_minutes int, p_cfp_on date default null, p_cfp_time text default null,
  p_theme text default null, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not can_run_meeting(m.kind, m.seminar) then raise exception '由排期的岗位修改' using errcode = '42501'; end if;
  if m.status <> 'scheduled' then raise exception '已经开会、散会或取消的不能再改'; end if;
  st := session_ts(p_on, p_time);
  if st is null and m.kind <> 'lecture' then raise exception '请填写开始时间（北京时间）'; end if;
  if st is not null and st <= app_now() then raise exception '开始时间须晚于现在'; end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if m.kind = 'seminar' then
    if p_cfp_on is null then raise exception '请填写报告截止的日期'; end if;
    cfp := session_ts(p_cfp_on, coalesce(nullif(btrim(coalesce(p_cfp_time, '')), ''), '23:59'));
    if cfp >= st then raise exception '报告截止须早于开会时间'; end if;
    if cfp is distinct from m.cfp_until and cfp <= app_now() then raise exception '报告截止须晚于现在'; end if;
  end if;
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if session_clash(m.kind, m.seminar, st, p_on, m.id) then raise exception '前后两小时内已排了一场'; end if;
  update meeting_session set held_on = p_on, starts_at = st, minutes = p_minutes, cfp_until = cfp, theme = th, note = nt, moved = true, updated_at = now() where id = p_id;
  perform session_notify_change(p_id, m.starts_at, m.cfp_until);
  perform calendar_enqueue(p_id, 'upsert');
end $$;

create function cancel_session(p_id uuid, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not can_run_meeting(m.kind, m.seminar) then raise exception '由排期的岗位取消' using errcode = '42501'; end if;
  if m.status <> 'scheduled' then raise exception '已经开会、散会或取消的不能再取消'; end if;
  if p_reason is not null and length(p_reason) > 200 then raise exception '原因不得超过 200 个字'; end if;
  update meeting_session set status = 'cancelled', updated_at = now() where id = p_id;
  perform session_notify_cancel(p_id, p_reason);
  perform calendar_enqueue(p_id, 'delete');
end $$;

-- 按规则排出往后八周（含本期已过的几天）；已取消或改期的那一天不再补排
create function series_materialize() returns int language plpgsql security definer set search_path = public as $$
declare r meeting_series; d date; k int := 0; v_id uuid; from_d date := token_period(app_today());
begin
  for r in select * from meeting_series where active loop
    d := r.anchor + (greatest(0, ceil((from_d - r.anchor) / 14.0))::int * 14);
    while d <= app_today() + 56 loop
      v_id := null;
      insert into meeting_session (kind, series_id, slot, held_on, starts_at, minutes, theme, source)
      values (r.kind, r.id, d, d, case when r.start_time is not null then (d + r.start_time) at time zone 'Asia/Shanghai' end, r.minutes, r.title, 'series')
      on conflict (series_id, slot) do nothing returning id into v_id;
      if v_id is not null then k := k + 1; perform calendar_enqueue(v_id, 'upsert'); end if;
      d := d + 14;
    end loop;
  end loop;
  return k;
end $$;

-- 规则：讲座由人事岗、联席会议由中心助理设；改时间或时长时，没单独改过的往后各场跟着改；停用的，往后没发过通知的各场撤掉
create function save_meeting_series(p_kind text, p_anchor date, p_time text, p_minutes int, p_title text default null, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare r meeting_series; tm time; th text := nullif(btrim(coalesce(p_title, '')), ''); m meeting_session; st timestamptz;
begin
  if not can_run_meeting(p_kind, null) then raise exception '讲座由人事岗、联席会议由中心助理设规则' using errcode = '42501'; end if;
  if p_kind not in ('lecture','council') then raise exception '按规则排期的只有周日讲座和联席会议'; end if;
  if p_anchor is null then raise exception '请填写第一次的日期'; end if;
  if nullif(btrim(coalesce(p_time, '')), '') is not null then
    if btrim(p_time) !~ '^[0-9]{1,2}:[0-9]{2}(:00)?$' then raise exception '时间请写成 时:分，如 14:00'; end if;
    tm := btrim(p_time)::time;
  end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if th is not null and length(th) > 120 then raise exception '题目不得超过 120 个字'; end if;
  insert into meeting_series (kind, anchor, start_time, minutes, title, active, updated_by)
  values (p_kind, p_anchor, tm, p_minutes, th, coalesce(p_active, true), app_uid())
  on conflict (kind) do update set anchor = excluded.anchor, start_time = excluded.start_time, minutes = excluded.minutes, title = excluded.title,
    active = excluded.active, updated_by = excluded.updated_by, updated_at = now()
  returning * into r;
  -- 往后没单独改过的各场：不在新规则上的、或规则停用的，撤掉（发过通知的改为取消）；在规则上的跟着改时间
  for m in select * from meeting_session where series_id = r.id and status = 'scheduled' and not moved and held_on >= app_today() for update loop
    if not r.active or (m.slot - r.anchor) % 14 <> 0 then
      if m.preview_sent_at is null and m.cal_event_id is null then delete from calendar_job where session_id = m.id; delete from meeting_session where id = m.id;
      else update meeting_session set status = 'cancelled', updated_at = now() where id = m.id; perform session_notify_cancel(m.id, '排期规则改了'); perform calendar_enqueue(m.id, 'delete'); end if;
      continue;
    end if;
    st := case when tm is not null then (m.held_on + tm) at time zone 'Asia/Shanghai' end;
    if st is distinct from m.starts_at or r.minutes <> m.minutes or th is distinct from m.theme then
      update meeting_session set starts_at = st, minutes = r.minutes, theme = th, updated_at = now() where id = m.id;
      perform session_notify_change(m.id, m.starts_at, m.cfp_until);
      perform calendar_enqueue(m.id, 'upsert');
    end if;
  end loop;
  perform series_materialize();
  return r.id;
end $$;

-- ---------- 开会与散会 ----------
-- 散会的办理（原 end_meeting 的正文，不查权限）；定时任务自动散会也走这里
create function meeting_close(p_event uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event for update;
  if not found then raise exception '会议不存在'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  update attend_event set ended_at = now(), code_until = now() where id = p_event;
  insert into attend (event_id, user_id, status)
  select p_event, l.user_id, 'leave' from leave_request l where l.kind = e.kind and l.held_on = e.held_on and (e.kind <> 'seminar' or l.seminar is null or l.seminar = e.seminar)
  on conflict do nothing;
  if e.kind = 'lecture' then
    insert into attend (event_id, user_id, status)
    select p_event, pr.user_id, 'absent' from person pr join app_user u on u.id = pr.user_id where pr.status = 'active' and u.active
    on conflict do nothing;
  end if;
  return jsonb_build_object(
    'present', (select count(*) from attend where event_id = p_event and status = 'present'),
    'leave', (select count(*) from attend where event_id = p_event and status = 'leave'),
    'absent', (select count(*) from attend where event_id = p_event and status = 'absent'),
    'closed', (select count(*) from snapshot_pitch where meeting_id = p_event));
end $$;

create or replace function end_meeting(p_event uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人散会' using errcode = '42501'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  return meeting_close(p_event);
end $$;

-- 散会了，排期的那一场记为已开
create function trg_session_ended() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.ended_at is null and new.ended_at is not null then
    update meeting_session set status = 'done', updated_at = now() where event_id = new.id and status = 'open';
  end if;
  return null;
end $$;
create trigger session_ended after update of ended_at on attend_event for each row execute function trg_session_ended();

create function meeting_new_code() returns text language plpgsql volatile security definer set search_path = public as $$
declare c text;
begin
  loop
    c := lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from attend_event where code = c and ended_at is null);
  end loop;
  return c;
end $$;

-- 排期的那一场开会：日历上的飞书视频会议号一并挂上（线上参会自动签到）
create function session_link_event(p_session uuid, p_event uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  update meeting_session set status = 'open', event_id = p_event, updated_at = now() where id = p_session;
  -- 联席会议：已附议、待会上表决的议题挂到这场会上
  if m.kind = 'council' then
    update motion set meeting_id = p_event where status = 'seconded' and not online and meeting_id is null;
  end if;
  if m.cal_url ~ '(feishu|larksuite)' and length(regexp_replace(m.cal_url, '[^0-9]', '', 'g')) >= 9 then
    update attend_event set feishu_no = right(regexp_replace(m.cal_url, '[^0-9]', '', 'g'), 9), sync_note = '已从中心日历的日程挂上飞书会议'
    where id = p_event and feishu_no is null and zoom_id is null;
  elsif m.cal_url ~ 'zoom\.(us|com\.cn)/j/[0-9]{9,12}' then
    update attend_event set zoom_id = substring(m.cal_url from 'zoom\.(?:us|com\.cn)/j/([0-9]{9,12})'), sync_note = '已从中心日历的日程挂上 Zoom 会议'
    where id = p_event and feishu_no is null and zoom_id is null;
  end if;
end $$;

-- 开会：前后两小时内有排期的（讲座时间未定的，当天有排期的），挂到那一场上；那一场已经自动开了的，直接进那一场
create or replace function open_meeting(p_kind text, p_seminar text default null, p_title text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; c text; t text := nullif(btrim(coalesce(p_title, '')), ''); ss meeting_session; sem text := case when p_kind = 'seminar' then p_seminar end;
begin
  if p_kind not in ('lecture','seminar','council','other') then raise exception '会议类别不对'; end if;
  if p_kind = 'other' and t is null then raise exception '自建会议请写明题目'; end if;
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if p_kind <> 'other' and not can_run_meeting(p_kind, p_seminar) then raise exception '讲座由人事岗、研讨会由组织者、联席会议由中心助理开会' using errcode = '42501'; end if;
  if t is not null and length(t) > 120 then raise exception '题目不得超过 120 个字'; end if;
  if p_kind <> 'other' then
    select e.id into v_id from attend_event e join meeting_session m on m.event_id = e.id where e.kind = p_kind and e.seminar is not distinct from sem and e.ended_at is null limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  if exists (select 1 from attend_event where kind = p_kind and seminar is not distinct from sem and ended_at is null
             and (p_kind <> 'other' or recorded_by = app_uid())) then
    raise exception '这一类会还有一场没有散会，请先散会'; end if;
  if p_kind <> 'other' then
    select * into ss from meeting_session m where m.kind = p_kind and m.seminar is not distinct from sem and m.status = 'scheduled'
      and ((m.starts_at is not null and m.starts_at between app_now() - interval '2 hours' and app_now() + interval '2 hours') or (m.starts_at is null and m.held_on = app_today()))
      order by abs(extract(epoch from coalesce(m.starts_at, app_now()) - app_now())) limit 1 for update;
  end if;
  c := meeting_new_code();
  insert into attend_event (kind, seminar, held_on, title, recorded_by, started_at, code, code_until)
  values (p_kind, sem, app_today(), coalesce(t, case when p_kind <> 'seminar' then ss.theme end), app_uid(), now(), c, now() + interval '3 hours') returning attend_event.id into v_id;
  if ss.id is not null then perform session_link_event(ss.id, v_id); end if;
  return v_id;
end $$;

-- ---------- 定时任务：排期 ----------
-- 每轮（5 分钟）：按规则补排、补写日历；到点自动开会；开过头没开的记为未开；超时自动散会；征稿、截止前提醒、讲座预告
create function meeting_schedule_tick() returns int language plpgsql security definer set search_path = public as $$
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
    perform session_post(session_targets(m.id), format('研讨会征稿提醒：%s的报告 %s（北京时间）截止，会议 %s（北京时间）召开。还没投稿的，在正则「快照与质疑」页提交本期快照，再点「提交研讨会」。',
      session_name(m.kind, m.seminar), bj_at(m.cfp_until), bj_at(m.starts_at)), '#/seminar/' || m.seminar, '查看研讨会', jsonb_build_object(
      'title', session_short(m.kind, m.seminar) || ' · 征稿提醒', 'tone', 'remind', 'tag', '提醒',
      'fields', jsonb_build_array(jsonb_build_array('报告截止（北京时间）', bj_at(m.cfp_until)), jsonb_build_array('开会（北京时间）', bj_at(m.starts_at))),
      'list', jsonb_build_object('title', '已接收的报告', 'items', session_items(m.id)),
      -- 征稿卡片只有一个按钮：提交快照
      'buttons', jsonb_build_array(jsonb_build_object('text', '提交快照', 'url', '#/iterate', 'primary', true))));
    update meeting_session set remind_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  -- 讲座预告：前一天上午十点以后发到大群
  for m in select * from meeting_session where kind = 'lecture' and status = 'scheduled' and starts_at is not null and preview_sent_at is null
            and app_now() >= ((held_on - 1) + time '10:00') at time zone 'Asia/Shanghai' and app_now() < starts_at and session_soon(starts_at) for update loop
    perform session_post(array['group'], format('讲座预告：周日讲座 %s（北京时间）%s，时长 %s 分钟。%s', bj_at(m.starts_at),
      case when m.theme is not null then '，主题：' || m.theme else '' end, m.minutes, case when session_meet_url(m.id) is not null then '会议链接：' || session_meet_url(m.id) || '。' else '' end),
      null, null, jsonb_build_object('title', '周日讲座 · 预告', 'tone', 'post', 'tag', '预告',
        'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'), jsonb_build_array('题目', coalesce(m.theme, ''))),
        'buttons', session_buttons('[]'::jsonb, m.id)));
    update meeting_session set preview_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end $$;

-- ---------- 定时任务：现场 ----------
create function session_live_state(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; e attend_event; cur uuid; card boolean; act timestamptz; ph text; pres text; q jsonb;
begin
  select * into m from meeting_session where id = p_session;
  select * into e from attend_event where id = m.event_id;
  select a.pitch_id, x.card_round,
         greatest((select max(t.at) from speak_turn t where t.pitch_id = x.id), (select max(qq.recorded_at) from query qq where qq.pitch_id = x.id), (select max(d.created_at) from query_draft d where d.pitch_id = x.id and d.source = 'card'))
    into cur, card, act
  from session_agenda(p_session) a join snapshot_pitch x on x.id = a.pitch_id
  where x.status = 'accepted'
  order by x.card_round desc, 3 desc nulls last, a.ord limit 1;
  if cur is not null then
    ph := case when card then '写质疑卡' when act is not null then '质疑' else '报告' end;
    select coalesce((select name from app_user where id = s.person_id), (select string_agg(u.name, '、' order by u.name) from snapshot_author sa join app_user u on u.id = sa.user_id where sa.snapshot_id = s.id))
      into pres from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id = cur;
    -- 发言顺序：到场的人（汇报人除外）里这一份还没轮到的，近 60 天轮到次数少的在前
    select coalesce(jsonb_agg(z.name order by z.n, z.name), '[]') into q from (
      select u.name, (select count(*) from speak_turn t where t.user_id = a.user_id and t.at > app_now() - interval '60 days') as n
      from attend a join app_user u on u.id = a.user_id
      where a.event_id = e.id and a.status = 'present'
        and not exists (select 1 from snapshot_pitch x join snapshot_author sa on sa.snapshot_id = x.snapshot_id where x.id = cur and sa.user_id = a.user_id)
        and not exists (select 1 from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id = cur and s.person_id = a.user_id)
        and not exists (select 1 from speak_turn t where t.pitch_id = cur and t.user_id = a.user_id)
      order by 2, 1 limit 8) z;
  end if;
  return jsonb_build_object(
    'name', session_name(m.kind, m.seminar), 'theme', m.theme, 'started', bj_at(e.started_at), 'url', '#/live/' || e.id, 'ended', e.ended_at is not null,
    'present', (select count(*) from attend where event_id = e.id and status = 'present'),
    'leave', (select count(*) from attend where event_id = e.id and status = 'leave'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('label', a.label, 'fmt', a.fmt, 'done', a.status = 'closed', 'cur', a.pitch_id = cur) order by a.ord), '[]') from session_agenda(p_session) a),
    'done', (select count(*) from session_agenda(p_session) a where a.status = 'closed'),
    'total', (select count(*) from session_agenda(p_session)),
    'cur', case when cur is not null then jsonb_build_object('label', (select a.label from session_agenda(p_session) a where a.pitch_id = cur), 'phase', ph, 'presenter', pres,
      'queries', (select count(*) from query where pitch_id = cur)) end,
    'queue', coalesce(q, '[]'),
    'queries', (select count(*) from query qq join session_agenda(p_session) a on a.pitch_id = qq.pitch_id),
    'drafts', (select count(*) from query_draft d join session_agenda(p_session) a on a.pitch_id = d.pitch_id where d.status = 'pending'));
end $$;

-- 联席会议的现场：当前议题（表决中的，否则议程上第一项待表决的）、在讨论还是表决、发言申请、到场人数
create function council_live_state(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; e attend_event; cur motion; q jsonb;
begin
  select * into m from meeting_session where id = p_session;
  select * into e from attend_event where id = m.event_id;
  select x.* into cur from council_agenda(p_session) a join motion x on x.id = a.motion_id where x.status in ('voting','seconded') order by (x.status = 'voting') desc, x.seq limit 1;
  if cur.id is not null then
    select coalesce(jsonb_agg(u.name || case s.side when 'pro' then '（赞成）' when 'con' then '（反对）' else '' end order by s.requested_at), '[]') into q
    from motion_speech s join app_user u on u.id = s.user_id where s.motion_id = cur.id and s.round = cur.round and s.spoke_at is null;
  end if;
  return jsonb_build_object(
    'name', '联席会议', 'theme', m.theme, 'started', bj_at(e.started_at), 'url', '#/live/' || e.id, 'ended', e.ended_at is not null,
    'present', (select count(*) from attend where event_id = e.id and status = 'present'),
    'leave', (select count(*) from attend where event_id = e.id and status = 'leave'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('label', format('第 %s 号「%s」', a.seq, a.title), 'fmt', a.rule, 'done', a.status not in ('seconded','voting'), 'cur', a.motion_id = cur.id) order by a.seq), '[]') from council_agenda(p_session) a),
    'done', (select count(*) from council_agenda(p_session) a where a.status not in ('seconded','voting')),
    'total', (select count(*) from council_agenda(p_session)),
    'cur', case when cur.id is not null then jsonb_build_object('label', format('第 %s 号「%s」', cur.seq, cur.title), 'phase', case when cur.status = 'voting' then '表决中' else '讨论' end,
      'presenter', (select name from app_user where id = cur.proposer_id), 'queries', (select count(*) from motion_vote v where v.motion_id = cur.id and v.round = cur.round)) end,
    'queue', coalesce(q, '[]'), 'kind', 'council');
end $$;

-- 现场卡片入队：已有一条没发出的，换成最新的；卡片发出后记下消息编号，以后原地更新
create function session_live_queue(p_session uuid, p_state jsonb) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; c text; pl jsonb;
begin
  select * into m from meeting_session where id = p_session;
  c := case when m.kind = 'council' then council_chat() else (select chat_id from seminar where code = m.seminar) end;
  if c is null then return; end if;
  pl := jsonb_strip_nulls(jsonb_build_object('live', p_state, 'live_session', m.id, 'live_msg', m.live_msg_id, 'text', p_state->>'name' || ' · 现场'));
  update feishu_outbox set payload = pl where status = 'queued' and payload->>'live_session' = m.id::text;
  if not found then insert into feishu_outbox (target, payload) values (c, pl); end if;
end $$;

create function session_live_saved(p_session uuid, p_msg text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_msg !~ '^[A-Za-z0-9_-]{1,100}$' then return; end if;
  update meeting_session set live_msg_id = p_msg where id = p_session;
  -- 还没发出的那一条改成原地更新
  update feishu_outbox set payload = payload || jsonb_build_object('live_msg', p_msg) where status = 'queued' and payload->>'live_session' = p_session::text;
end $$;

-- 每轮（在读飞书会议、日历之后）：签到通知；现场卡片（有变化、距上次至少一分钟）；散会后卡片收尾、发散会小结
create function meeting_live_tick() returns int language plpgsql security definer set search_path = public as $$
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
      case when u is not null then E'\n会议链接：' || u else '' end,
      case when m.kind = 'lecture' then '' when ag = '' then case when m.kind = 'council' then E'\n议程：没有待表决的议题。' else E'\n今日议程：还没有接收的快照。' end else E'\n今日议程：\n' || ag end), '#/live/' || e.id, '进入会议现场',
      jsonb_strip_nulls(jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 已开会，请签到', 'tone', 'todo', 'tag', '签到',
        'fields', jsonb_build_array(jsonb_build_array('开始（北京时间）', bj_at(e.started_at)), jsonb_build_array('主题', coalesce(m.theme, '')),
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

-- ---------- 定时任务：中心日历 ----------
-- 待写入的日历日程（一次至多 10 条）
create function calendar_push_todo() returns table (job_id bigint, act text, session_id uuid, cal_event_id text, summary text, description text, start_ts bigint, end_ts bigint,
  all_day date, owner_union_id text, calendar_id text, page text, own_event boolean)
language plpgsql security definer set search_path = public as $$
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
        case when m.kind = 'seminar' then '投稿：在正则「快照与质疑」页提交本期快照，再点「提交研讨会」。' end,
        m.note, '由正则排期，改时间请在正则里改或直接改这个日程。'),
      extract(epoch from m.starts_at)::bigint, extract(epoch from session_end(m))::bigint,
      case when m.starts_at is null then m.held_on end,
      (select coalesce(u.feishu_union_id, u.feishu_open_id) from app_user u where u.id = coalesce((select (value #>> '{}')::uuid from path_param where key = 'calendar_vc_owner'), m.scheduled_by) and u.active),
      (select value #>> '{}' from path_param where key = 'calendar_id'),
      case when m.kind = 'seminar' then '#/seminar/' || m.seminar end, m.own_event
    from t join meeting_session m on m.id = t.session_id order by t.id;
end $$;

create function calendar_push_done(p_job bigint, p_ok boolean, p_error text, p_event_id text default null, p_url text default null, p_start bigint default null, p_end bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare j calendar_job;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into j from calendar_job where id = p_job and status = 'queued' for update;
  if not found then return; end if;
  if not p_ok then
    update calendar_job set status = case when attempts >= 5 then 'failed' else 'queued' end, last_error = left(coalesce(p_error, '写入失败'), 300) where id = p_job;
    return;
  end if;
  update calendar_job set status = 'done', done_at = now(), last_error = left(p_error, 300) where id = p_job;
  if j.act = 'delete' then
    update meeting_session set cal_event_id = null, cal_start = null, cal_end = null where id = j.session_id;
  else
    update meeting_session set own_event = own_event or (cal_event_id is null and nullif(p_event_id, '') is not null),
      cal_event_id = coalesce(nullif(left(p_event_id, 200), ''), cal_event_id),
      cal_url = coalesce(case when p_url ~ '^https://\S+$' and length(p_url) <= 500 then p_url end, cal_url),
      cal_start = case when p_start is not null then to_timestamp(p_start) end, cal_end = case when p_end is not null then to_timestamp(p_end) end,
      cal_seen_at = now()
    where id = j.session_id;
  end if;
end $$;

-- 读日历的时段：前一天到往后 60 天
create function calendar_pull_window() returns table (calendar_id text, from_ts bigint, to_ts bigint) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select (select value #>> '{}' from path_param where key = 'calendar_id'), extract(epoch from app_now() - interval '1 day')::bigint, extract(epoch from app_now() + interval '60 days')::bigint
  where (select value #>> '{}' from path_param where key = 'calendar_id') is not null;
end $$;

-- 日程标题对上哪一类会：按对照表，标题里含那一段（不计空格和大小写）；对上几条的取最长的一段
create function calendar_match(p_summary text) returns table (kind text, seminar text) language sql stable security definer set search_path = public as $$
  select t.kind, t.seminar from calendar_title_map t
  where position(lower(regexp_replace(t.pattern, '\s', '', 'g')) in lower(regexp_replace(coalesce(p_summary, ''), '\s', '', 'g'))) > 0
  order by length(t.pattern) desc limit 1
$$;

-- 日历上被删的日程：取消对应的一场（发取消通知）
create function calendar_event_gone(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session for update;
  if not found then return; end if;
  update meeting_session set cal_event_id = null, cal_start = null, cal_end = null where id = p_session;
  if m.status <> 'scheduled' then return; end if;
  update meeting_session set status = 'cancelled', updated_at = now() where id = p_session;
  perform session_notify_cancel(p_session, '中心日历上的日程已删除');
end $$;

-- 存读到的日程：p_items 是 [{id, summary, start, end（秒）, date（全天的日期）, status, url}]，重复日程已按每一次展开（id 是那一次的编号）。
--   已对上的：日历上改了时间（与上次写入、读到的不同，且正则这边没有待写入的改动），以日历为准改正则里的时间，发更改通知；日程取消的，取消这一场。
--   没对上的：标题按对照表对得上的，先找同一类会在同一时段（前后两小时；时间未定的讲座按同一天）还没对上日程、或所对日程这次没读到的一场，
--   对上（日历上改了一次的例会即如此）；都没有的新建一场（研讨会到开会前 7 天征稿）。日历上已有的那一次，正则不另建日程。
-- 返回已对上、却不在这次读到的日程里的场次，由定时任务逐个查日程是否已删
create function calendar_pull_save(p_items jsonb) returns table (session_id uuid, cal_event_id text) language plpgsql security definer set search_path = public as $$
declare it jsonb; m meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; v_id uuid; cfp timestamptz; u text; d date;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(x->>'id'), '{}') into ids from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce(x->>'status', '') <> 'cancelled';
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'id', '') = '' or length(it->>'id') > 200 then continue; end if;
    st := case when jsonb_typeof(it->'start') = 'number' then to_timestamp((it->>'start')::bigint) end;
    en := case when jsonb_typeof(it->'end') = 'number' then to_timestamp((it->>'end')::bigint) end;
    mins := case when st is not null and en is not null then least(480, greatest(15, (extract(epoch from en - st) / 60)::int)) end;
    u := case when it->>'url' ~ '^https://\S+$' and length(it->>'url') <= 500 then it->>'url' end;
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
        cfp := case when mk.kind = 'seminar' then st - interval '24 hours' end;
        if cfp <= app_now() then cfp := app_now() + (st - app_now()) / 2; end if;
        insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, source, cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, cfp_basis)
        values (mk.kind, mk.seminar, d, st, coalesce(mins, 60), cfp, 'calendar', it->>'id', u, st, en, now(), case when mk.kind = 'seminar' then app_now() end);
        continue;
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), cal_url = coalesce(u, cal_url) where id = m.id;
    if it->>'status' = 'cancelled' then perform calendar_event_gone(m.id); continue; end if;
    if m.status = 'scheduled' and st is not null and (st is distinct from m.cal_start or en is distinct from m.cal_end or m.cal_event_id is distinct from it->>'id')
       and not exists (select 1 from calendar_job j where j.session_id = m.id and j.status = 'queued') then
      update meeting_session set cal_start = st, cal_end = en where id = m.id;
      if st > app_now() and (st is distinct from m.starts_at or mins is distinct from m.minutes) then
        cfp := case when m.kind = 'seminar' then case when m.cfp_until < st then m.cfp_until else st - (m.starts_at - m.cfp_until) end end;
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

select expose('set_seminar_chat(text, text)', 'set_council_chat(text)', 'set_calendar_vc_owner(uuid)',
  'schedule_session(text, text, date, text, int, date, text, text, text)', 'edit_session(uuid, date, text, int, date, text, text, text)', 'cancel_session(uuid, text)',
  'save_meeting_series(text, date, text, int, text, boolean)', 'save_calendar_title(text, text, text)', 'remove_calendar_title(text)',
  'feishu_chat_save(jsonb)', 'meeting_schedule_tick()', 'meeting_live_tick()', 'session_live_saved(uuid, text)',
  'calendar_push_todo()', 'calendar_push_done(bigint, boolean, text, text, text, bigint, bigint)', 'calendar_pull_window()', 'calendar_pull_save(jsonb)', 'calendar_event_gone(uuid)');
do $$ declare f text; begin
  -- session_name、session_agenda 在视图里用，不收回（只读，内容本就公开）
  foreach f in array array['session_summary(meeting_session)', 'session_meet_url(uuid)', 'session_targets(uuid)', 'session_post(text[], text, text, text, jsonb)', 'session_buttons(jsonb, uuid)', 'session_short(text, text)', 'session_items(uuid)',
    'session_agenda_text(uuid)', 'calendar_enqueue(uuid, text)', 'session_cfp_text(uuid)', 'session_send_cfp(uuid)', 'session_notify_change(uuid, timestamptz, timestamptz)',
    'session_notify_cancel(uuid, text)', 'session_clash(text, text, timestamptz, date, uuid)', 'series_materialize()', 'meeting_close(uuid)', 'meeting_new_code()',
    'session_link_event(uuid, uuid)', 'session_live_state(uuid)', 'session_live_queue(uuid, jsonb)', 'calendar_match(text)', 'council_live_state(uuid)'] loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;

-- ---------- 视图 ----------
-- 排期：所有人看得到；研讨会附议程
create view api.meeting_session as
  select m.id, m.kind, m.seminar, (select name from seminar where code = m.seminar) as seminar_name, session_name(m.kind, m.seminar) as label,
         m.held_on, m.starts_at, m.minutes, m.cfp_until, m.theme, m.note, m.status, m.event_id, m.series_id, m.source,
         can_run_meeting(m.kind, m.seminar) as can_run, (select name from app_user where id = m.scheduled_by) as scheduled_by_name,
         (m.cal_event_id is not null) as on_calendar, m.cal_url as meet_url, (m.cfp_sent_at is not null) as cfp_sent,
         case when m.kind = 'seminar' then (select coalesce(jsonb_agg(jsonb_build_object('pitch_id', a.pitch_id, 'label', a.label, 'fmt', a.fmt, 'minutes', a.minutes, 'status', a.status) order by a.ord), '[]') from session_agenda(m.id) a)
              when m.kind = 'council' then (select coalesce(jsonb_agg(jsonb_build_object('motion_id', a.motion_id, 'label', format('第 %s 号「%s」', a.seq, a.title), 'fmt', a.rule, 'minutes', null, 'status', a.status) order by a.seq), '[]') from council_agenda(m.id) a) end as agenda,
         case when can_run_meeting(m.kind, m.seminar) then (select j.last_error from calendar_job j where j.session_id = m.id and j.last_error is not null order by j.id desc limit 1) end as calendar_note
  from meeting_session m where app_role() is not null and m.held_on >= app_today() - 30;

create view api.meeting_series as
  select r.id, r.kind, r.anchor, extract(dow from r.anchor)::int as weekday, to_char(r.start_time, 'HH24:MI') as start_time, r.minutes, r.title, r.active,
         can_run_meeting(r.kind, null) as can_run, (select name from app_user where id = r.updated_by) as updated_by_name,
         (select min(held_on) from meeting_session m where m.series_id = r.id and m.status = 'scheduled' and m.held_on >= app_today()) as next_on
  from meeting_series r where app_role() is not null;

-- 正则所在的群：中心负责人和组织者选群用
create view api.feishu_chat as
  select c.id, c.name, c.seen_at from feishu_chat c
  where app_role() = 'director' or exists (select 1 from seminar_organizer o where o.user_id = app_uid());

-- 日历上的标记：本期前后几周排了的会
create view api.calendar_mark as
  select m.held_on, m.kind, m.seminar, case m.kind when 'seminar' then (select name from seminar where code = m.seminar) || '研讨会' when 'lecture' then '讲座' else '联席会议' end as label,
         m.starts_at, m.status
  from meeting_session m where app_role() is not null and m.status <> 'cancelled' and m.held_on between token_period(app_today()) - 14 and token_period(app_today()) + 41;

create or replace view api.seminar as
  select s.code, s.name, s.seq, s.organizer_id, (select string_agg(u.name, '、' order by u.name) from seminar_organizer o join app_user u on u.id = o.user_id where o.seminar = s.code) as organizer_name,
         is_organizer(s.code) as mine, (app_role() = 'director') as can_set,
         (select coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', u.name) order by u.name), '[]') from seminar_organizer o join app_user u on u.id = o.user_id where o.seminar = s.code) as organizers,
         s.oral_minutes, s.poster_minutes, s.oral_target, s.poster_target,
         case when is_organizer(s.code) then s.chat_id end as chat_id, (select name from feishu_chat where id = s.chat_id) as chat_name, (s.chat_id is not null) as has_chat,
         exists (select 1 from calendar_title_map t where t.seminar = s.code) as on_calendar
  from seminar s where app_role() is not null;

create or replace view api.center_calendar as
  select (select value #>> '{}' from path_param where key = 'calendar_id') as calendar_id, (app_role() = 'director') as can_set,
         (select (value #>> '{}')::uuid from path_param where key = 'calendar_vc_owner') as vc_owner_id,
         (select name from app_user where id = (select (value #>> '{}')::uuid from path_param where key = 'calendar_vc_owner')) as vc_owner_name,
         case when app_role() = 'director' then council_chat() end as council_chat_id, (select name from feishu_chat where id = council_chat()) as council_chat_name
  where app_role() is not null;

create view api.calendar_title as
  select t.pattern, t.kind, t.seminar, (select name from seminar where code = t.seminar) as seminar_name, (select name from app_user where id = t.set_by) as set_by_name, t.set_at
  from calendar_title_map t where app_role() is not null;

grant select on api.meeting_session, api.meeting_series, api.feishu_chat, api.calendar_mark, api.calendar_title to app_api;
