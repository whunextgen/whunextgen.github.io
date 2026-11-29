-- 测试会（中心负责人 2026-11-30）：中心负责人授权后，不建研讨会、讲座、联席会议（那些会发征稿、通知到大群），
-- 而是建一场「正则测试会（可忽略）」，端到端试一遍：以中心负责人的身份在中心日历上建日程、附飞书视频会议并开自动录制；
-- 会后定时任务找录制、妙记，以他的身份读妙记的信息和逐字稿，把每一步的结果记下来给中心负责人看。
--   测试会不进排期（meeting_session）、不发任何通知；标题不在日历标题对照表里，读日历时不会被当成会议读进来。
--   会后每 5 分钟查一次，开始后 3 小时还没查到的不再查。用完可以删掉日历上的日程。

create table grant_test_meeting (
  id           uuid primary key default gen_random_uuid(),
  created_by   uuid not null references app_user(id),
  created_at   timestamptz not null default now(),
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  cal_event_id text check (cal_event_id is null or length(cal_event_id) <= 200),
  meeting_url  text check (meeting_url is null or (meeting_url ~ '^https://' and length(meeting_url) <= 500)),
  status       text not null default 'created' check (status in ('failed','created','done','gave_up','deleted')),
  vc_meeting_id text check (vc_meeting_id is null or length(vc_meeting_id) <= 100),
  minute_token text check (minute_token is null or length(minute_token) <= 100),
  minutes_owner text check (minutes_owner is null or length(minutes_owner) <= 200),
  transcript_ok boolean,
  transcript_len int,
  transcript_head text check (transcript_head is null or length(transcript_head) <= 200),
  steps        jsonb not null default '{}',             -- 每一步的结果或飞书的错误码：create、list、recording、meta、transcript、delete
  tries        int not null default 0,
  checked_at   timestamptz,
  deleted_at   timestamptz
);
select seal('grant_test_meeting');
create trigger audit after insert or update or delete on grant_test_meeting for each row execute function trg_audit();

-- 建好（或没建成）后记下：只由中心负责人
create function grant_test_create(p_event_id text, p_url text, p_starts timestamptz, p_ends timestamptz, p_error text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人建测试会' using errcode = '42501'; end if;
  if p_starts is null or p_ends is null or p_ends <= p_starts then raise exception '时间不对'; end if;
  insert into grant_test_meeting (created_by, starts_at, ends_at, cal_event_id, meeting_url, status, steps)
  values (app_uid(), p_starts, p_ends, nullif(left(p_event_id, 200), ''), case when p_url ~ '^https://\S+$' and length(p_url) <= 500 then p_url end,
    case when p_error is null and nullif(p_event_id, '') is not null then 'created' else 'failed' end,
    jsonb_build_object('create', coalesce(left(p_error, 300), case when p_url ~ '^https://' then '已建，附飞书视频会议' else '已建，但没有拿到视频会议链接' end)))
  returning id into v_id;
  return v_id;
end $$;

-- 删掉日历上的日程后记下：只由中心负责人
create function grant_test_deleted(p_id uuid, p_error text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人删除' using errcode = '42501'; end if;
  update grant_test_meeting set status = case when p_error is null then 'deleted' else status end, deleted_at = case when p_error is null then now() else deleted_at end,
    steps = steps || jsonb_build_object('delete', coalesce(left(p_error, 300), '日程已删除'))
  where id = p_id;
  if not found then raise exception '测试会不存在'; end if;
end $$;

-- 删日程用：日历上的日程编号，只给中心负责人
create function grant_test_event(p_id uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare e text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人删除' using errcode = '42501'; end if;
  select cal_event_id into e from grant_test_meeting where id = p_id;
  if not found then raise exception '测试会不存在'; end if;
  return e;
end $$;

-- 定时任务：开会以后、开始后 3 小时以内、还没查到逐字稿的；过了 3 小时的记为不再查
create function grant_test_todo() returns table (id uuid, cal_event_id text, meeting_url text, starts_at timestamptz, ends_at timestamptz, vc_meeting_id text, minute_token text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update grant_test_meeting g set status = 'gave_up', steps = g.steps || jsonb_build_object('end', '开始后 3 小时还没有取到逐字稿，不再查')
  where g.status = 'created' and app_now() > g.starts_at + interval '3 hours';
  return query select g.id, g.cal_event_id, g.meeting_url, g.starts_at, g.ends_at, g.vc_meeting_id, g.minute_token from grant_test_meeting g
  where g.status = 'created' and app_now() >= g.starts_at + interval '5 minutes' and (g.checked_at is null or g.checked_at < app_now() - interval '4 minutes')
  order by g.created_at desc limit 3;
end $$;

-- 定时任务：存这一轮查到的；取到逐字稿即完成
create function grant_test_progress(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update grant_test_meeting set
    vc_meeting_id = coalesce(left(p->>'vc_meeting_id', 100), vc_meeting_id),
    minute_token = coalesce(left(p->>'minute_token', 100), minute_token),
    minutes_owner = coalesce(left(p->>'minutes_owner', 200), minutes_owner),
    transcript_ok = coalesce((p->>'transcript_ok')::boolean, transcript_ok),
    transcript_len = coalesce((p->>'transcript_len')::int, transcript_len),
    transcript_head = coalesce(left(p->>'transcript_head', 200), transcript_head),
    steps = steps || coalesce(case when jsonb_typeof(p->'steps') = 'object' then p->'steps' end, '{}'),
    tries = tries + 1, checked_at = app_now(),
    status = case when (p->>'transcript_ok')::boolean then 'done' else status end
  where id = p_id and status = 'created';
end $$;

-- 中心负责人看测试会（含逐字稿开头的 200 字）
create view api.grant_test_meeting as
  select g.id, g.created_at, g.starts_at, g.ends_at, g.meeting_url, g.status, g.cal_event_id is not null as on_calendar, g.vc_meeting_id, g.minute_token, g.minutes_owner,
         g.transcript_ok, g.transcript_len, g.transcript_head, g.steps, g.tries, g.checked_at, g.deleted_at
  from grant_test_meeting g where app_role() = 'director';
grant select on api.grant_test_meeting to app_api;

select expose('grant_test_create(text, text, timestamptz, timestamptz, text)', 'grant_test_deleted(uuid, text)', 'grant_test_event(uuid)', 'grant_test_todo()', 'grant_test_progress(uuid, jsonb)');
