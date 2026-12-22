-- 0685 Zoom 与飞书的外部格子（议题 #273、#274）
--   一、sync_alert_once：同一类告警同一个收件方一天只发一次（北京时间）。
--   二、Zoom 凭证没配、无效或权限不够：提醒中心负责人和这场的排期人、组织者，每人一天一次；不再只写在同步备注里。
--   三、Zoom 的参会人和逐字稿按会议实例编号（uuid）存（zoom_instance）。同一个会议号反复开会，每次的编号不同；
--       一次实例只归一场会：用同一会议号、开会时刻离它最近的那一场。原来按会议号读，读到的总是最近一次，前后两场会混在一起。
--   四、写中心日历失败满 5 次的场次进排期人（和这类会的排期岗位）的待办，页面上可以「重试写日历」；写成了、改排了、会开过了自动消掉。
--   五、妙记没共享给正则（2091005）：原来只在第一次取逐字稿时提醒一次，第一次报的是别的原因就再也不提醒。改为一直取不到时每天提醒一次（重试只有两天）。
--   六、取不到正则的飞书应用凭证：feishu_cred_report 记下从何时起取不到，4 分钟后仍取不到的写一条给协助群，一天一次。
--       这时飞书消息本身也发不出去：消息留在队列里不耗重试次数，凭证恢复后补发；期间 /health 的 feishu 为 false，由正则之外的探测（worker/src/probe.ts）经群机器人通知。
-- 指南：已同步（使用指南「研讨会排期」与中心负责人手册 6.6）

create table if not exists sync_alert_sent (
  kind text not null,
  who  text not null,          -- 成员编号，或 assist
  day  date not null,
  at   timestamptz not null default now(),
  primary key (kind, who, day)
);
select seal('sync_alert_sent');

create or replace function sync_alert_once(p_kind text, p_who text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from sync_alert_sent where day < app_today() - 60;
  insert into sync_alert_sent (kind, who, day) values (p_kind, p_who, app_today()) on conflict do nothing;
  return found;
end $$;
revoke all on function sync_alert_once(text, text) from public;

-- 这场会由谁负责：排了期的按排期岗位（0381）；没排期直接开的，开会的人和研讨会组织者
create or replace function event_owner_ids(p_event uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with s as (select id from meeting_session where event_id = p_event limit 1)
  select session_owner_ids(s.id) from s
  union
  select u.id from attend_event e join app_user u on u.active
     and (u.id = e.recorded_by or exists (select 1 from seminar_organizer o where o.seminar = e.seminar and o.user_id = u.id))
   where e.id = p_event and not exists (select 1 from s)
$$;
revoke all on function event_owner_ids(uuid) from public;

-- ---------- 二、Zoom 凭证 ----------
create or replace function zoom_credential_alert(p_event uuid, p_kind text, p_detail text default null) returns int
language plpgsql security definer set search_path = public as $$
declare e attend_event; why text; who uuid; k int := 0; tail text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  why := case p_kind when 'missing' then '没有配置 Zoom 的服务端应用凭证' when 'expired' then 'Zoom 的服务端应用凭证无效或已过期'
    when 'forbidden' then 'Zoom 的服务端应用权限不够' end;
  if why is null then return 0; end if;
  select * into e from attend_event where id = p_event;
  if not found then return 0; end if;
  tail := case when nullif(btrim(coalesce(p_detail, '')), '') is not null then format('（%s）', left(btrim(p_detail), 160)) else '' end;
  for who in select id from app_user where active and role = 'director' loop
    if sync_alert_once('zoom_cred', who::text) then
      perform notify_obj(who, format('%s%s：正则读不到 Zoom 的参会人、云录制和逐字稿。请检查部署里的 ZOOM_ACCOUNT_ID、ZOOM_CLIENT_ID、ZOOM_CLIENT_SECRET 和 Zoom 应用的权限', why, tail),
        'attend_event', p_event, '#/live/' || p_event, '看这场会');
      k := k + 1;
    end if;
  end loop;
  for who in select x from event_owner_ids(p_event) x join app_user u on u.id = x and u.role <> 'director' loop
    if sync_alert_once('zoom_cred', who::text) then
      perform notify_obj(who, format('%s，%s的 Zoom 会议「%s」暂时不能自动签到、取逐字稿。已通知中心负责人处理；这期间请让与会者自己签到', why, to_char(e.held_on, 'MM-DD'),
          coalesce(nullif(e.title, ''), (select name from seminar where code = e.seminar), '会议')),
        'attend_event', p_event, '#/live/' || p_event, '看这场会');
      k := k + 1;
    end if;
  end loop;
  return k;
end $$;

-- ---------- 三、按会议实例存 ----------
create table if not exists zoom_instance (
  uuid            text primary key check (length(uuid) between 1 and 200),
  zoom_id         text not null,
  event_id        uuid not null references attend_event(id) on delete cascade,
  started_at      timestamptz not null,
  participants    jsonb not null default '[]'::jsonb,      -- [{"name","email"}]
  participants_at timestamptz,
  transcript      text,
  transcript_at   timestamptz
);
create index if not exists zoom_instance_event on zoom_instance (event_id, started_at);
select seal('zoom_instance');

-- 把 Zoom 列出的几次会议认给这场会：开始时刻在这场开会前 2 小时到散会之间，且同一会议号的几场会里离这一场最近。
-- 已认给别的会的不再动。返回这场会名下的全部实例编号
create or replace function zoom_instance_claim(p_event uuid, p_instances jsonb) returns text[]
language plpgsql security definer set search_path = public as $$
declare e attend_event; x jsonb; st timestamptz;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event;
  if not found or e.zoom_id is null or e.started_at is null then return '{}'; end if;
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p_instances) = 'array' then p_instances else '[]' end) loop
    continue when coalesce(x->>'uuid', '') = '' or length(x->>'uuid') > 200 or coalesce(x->>'start_time', '') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d';
    st := (x->>'start_time')::timestamptz;
    continue when st < e.started_at - interval '2 hours' or st > coalesce(e.ended_at, now());
    continue when exists (select 1 from attend_event o where o.zoom_id = e.zoom_id and o.id <> e.id and o.started_at is not null
      and abs(extract(epoch from o.started_at - st)) < abs(extract(epoch from e.started_at - st)));
    insert into zoom_instance (uuid, zoom_id, event_id, started_at) values (x->>'uuid', e.zoom_id, e.id, st) on conflict (uuid) do nothing;
  end loop;
  return coalesce((select array_agg(z.uuid order by z.started_at) from zoom_instance z where z.event_id = p_event and z.zoom_id = e.zoom_id), '{}');
end $$;

-- 存这一次的参会人、逐字稿；传空的不动
create or replace function zoom_instance_save(p_event uuid, p_uuid text, p_participants jsonb default null, p_transcript text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update zoom_instance set
    participants = case when jsonb_typeof(p_participants) = 'array' then p_participants else participants end,
    participants_at = case when jsonb_typeof(p_participants) = 'array' then now() else participants_at end,
    transcript = coalesce(nullif(btrim(coalesce(p_transcript, '')), ''), transcript),
    transcript_at = case when nullif(btrim(coalesce(p_transcript, '')), '') is not null then now() else transcript_at end
  where uuid = p_uuid and event_id = p_event;
end $$;

-- 这场会的时段：开会前 2 小时到散会后 2 小时（和 meeting_sync_todo 一致）
create or replace function zoom_event_window(p_event uuid) returns table (from_ts bigint, to_ts bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select extract(epoch from coalesce(e.started_at, e.held_on::timestamptz) - interval '2 hours')::bigint,
    extract(epoch from coalesce(e.ended_at + interval '2 hours', now()))::bigint from attend_event e where e.id = p_event;
end $$;
select expose('zoom_event_window(uuid)', 'zoom_credential_alert(uuid, text, text)', 'zoom_instance_claim(uuid, jsonb)', 'zoom_instance_save(uuid, text, jsonb, text)');

-- ---------- 四、日历写入失败进待办 ----------
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('calendar_failed', '日历没写上', 'warn', '核对', 46, '没写进中心日历的会 {n} 场')
on conflict (kind) do nothing;

create or replace view todo_src_x_calendar_failed as
  select o.u as user_id, 'calendar_failed'::text as kind, 'session'::text as obj_kind, m.id as obj_id,
         format('%s（%s）%s，已试 %s 次：%s', session_summary(m), bj_at(m.starts_at), case j.act when 'delete' then '没能从中心日历删掉' else '没能写进中心日历' end,
           j.attempts, left(coalesce(j.last_error, '原因不明'), 80)) as title,
         session_page(m.id) as link, j.created_at as since, (m.starts_at at time zone 'Asia/Shanghai')::date as due
    from (select distinct on (session_id) * from calendar_job order by session_id, id desc) j
    join meeting_session m on m.id = j.session_id
    cross join lateral session_owner_ids(m.id) o(u)
   where j.status = 'failed' and j.attempts >= 5 and m.starts_at > app_now();

-- 这一场的日历谁能重试：能开这类会的，和排期人
create or replace function can_fix_calendar(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from meeting_session m where m.id = p_session
    and (can_run_meeting(m.kind, coalesce(m.seminar, m.course)) or exists (select 1 from session_owner_ids(m.id) x where x = app_uid())))
$$;
select expose('can_fix_calendar(uuid)');

-- 哪几场最近一次写日历是失败的（calendar_note 里也有写成时的说明，页面上不能拿它判断）
create or replace view api.calendar_failed as
  select m.id as session_id, j.attempts, j.last_error, j.created_at
    from (select distinct on (session_id) * from calendar_job order by session_id, id desc) j
    join meeting_session m on m.id = j.session_id
   where j.status = 'failed' and app_uid() is not null
     and can_fix_calendar(m.id);
grant select on api.calendar_failed to app_api;

create or replace function retry_calendar(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meeting_session; j calendar_job;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session;
  if not found then raise exception '这一场不存在'; end if;
  if not can_fix_calendar(m.id) then
    raise exception '由排期的人或这类会的组织者重试' using errcode = '42501';
  end if;
  select * into j from calendar_job where session_id = p_session order by id desc limit 1 for update;
  if j.id is null or j.status <> 'failed' then raise exception '这一场没有写入失败的日历，或已在重试'; end if;
  update calendar_job set status = 'queued', attempts = 0, last_error = null where id = j.id;
end $$;
select expose('retry_calendar(uuid)');

-- ---------- 五、妙记没共享 ----------
create or replace function transcript_save(p_event uuid, p_source text, p_body text, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare b text := nullif(btrim(coalesce(p_body, '')), ''); e attend_event; who uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into meeting_transcript (event_id, source, body, fetched_at, tries, tried_at, note)
  values (p_event, p_source, b, case when b is not null then now() end, 1, now(), left(p_note, 300))
  on conflict (event_id) do update set source = coalesce(excluded.source, meeting_transcript.source), body = coalesce(excluded.body, meeting_transcript.body),
    fetched_at = coalesce(excluded.fetched_at, meeting_transcript.fetched_at), tries = meeting_transcript.tries + 1, tried_at = now(), note = excluded.note;
  if b is null and p_source = 'feishu' and coalesce(p_note, '') like '%2091005%' then
    select * into e from attend_event where id = p_event;
    for who in select distinct x from (select e.recorded_by x union select o.user_id from seminar_organizer o where o.seminar = e.seminar) z where x is not null loop
      if sync_alert_once('minutes_share:' || p_event, who::text) then
        perform notify_sys(who, format('妙记取不到：%s %s研讨会的飞书妙记 %s 正则没有读取权限，逐字稿取不到，没法整理会上提的质疑。请录制人（妙记的所有者）打开妙记点右上角「分享」，添加「clain协助管理群」（正则在群里）为可阅读并允许导出；共享后一小时内正则会自动取到并整理。',
          to_char(e.held_on, 'MM-DD'), coalesce((select name from seminar where code = e.seminar), ''), e.minutes_link));
      end if;
    end loop;
  end if;
end $$;

-- ---------- 六、飞书应用凭证 ----------
create table if not exists feishu_cred_state (
  id         int primary key default 1 check (id = 1),
  down_since timestamptz,
  last_error text,
  last_at    timestamptz not null default now()
);
select seal('feishu_cred_state');

create or replace function feishu_cred_report(p_ok boolean, p_error text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s feishu_cred_state;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_ok then
    update feishu_cred_state set down_since = null, last_error = null, last_at = now() where id = 1 and down_since is not null;
    return false;
  end if;
  insert into feishu_cred_state (id, down_since, last_error) values (1, now(), left(p_error, 300))
  on conflict (id) do update set down_since = coalesce(feishu_cred_state.down_since, now()), last_error = excluded.last_error, last_at = now()
  returning * into s;
  -- 一次网络抖动不算；隔了一轮还取不到才告警
  if s.down_since > now() - interval '4 minutes' or not sync_alert_once('feishu_cred', 'assist') then return false; end if;
  insert into feishu_outbox (target, payload) values ('assist', jsonb_build_object(
    'text', format('取不到正则的飞书应用凭证：从 %s 起（%s）。期间飞书通知、日历、签到和妙记都停着，排队的通知在凭证恢复后补发。请中心负责人核对部署里的应用编号和密钥，以及开放平台上应用是否停用',
      bj_at(s.down_since), coalesce(nullif(s.last_error, ''), '原因不明')), 'kind', 'remind', 'by', '正则'));
  return true;
end $$;
select expose('feishu_cred_report(boolean, text)');

create or replace function health_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cron_last_at', (select last_at from cron_tick where id = 1),
    'cron_fresh', coalesce((select last_at > now() - interval '15 minutes' from cron_tick where id = 1), false),
    'cron_failed', coalesce((select failed from cron_tick where id = 1), 0),
    'cron_failing', coalesce((select jsonb_agg(step order by step) from cron_step where fails > 0), '[]'::jsonb),
    'nas_down', coalesce((select jsonb_agg(jsonb_build_object('svc', svc, 'since', started_at)) from nas_outage where ended_at is null), '[]'::jsonb),
    'feishu_down', (select down_since from feishu_cred_state where id = 1 and last_at >= down_since + interval '4 minutes'))
$$;

select rebuild_my_todo();
