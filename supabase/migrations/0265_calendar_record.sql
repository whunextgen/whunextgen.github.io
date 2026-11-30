-- 中心日历上原有的会也自动录制（中心负责人 2026-11-30：「全部都改成自动录制」）：正则只给自己建的日程开自动录制；
-- 认知基础、医疗、金融研讨会和联席会议的例会是日历上原有的（正则读进来对上的），没开录制，会后找不到录制（飞书 121004）。
--   一、正则对上日历上原有的日程时（不是正则建的），按日程本身（编号「…_0」，各次都随它）排一条「开自动录制」的待办，每个日程一条。
--   二、定时任务以中心负责人的身份：先读日程，只有附的是飞书视频会议的才改（Zoom 等第三方会议、没有会议的记下原因跳过；
--       记为 Zoom 会的场次也跳过）；已是自动录制的不改；改时只在原有的会议设置上加自动录制，不动会议本身，不发飞书通知；
--       改完再读一次，会议链接变了的记为失败、写明，不再重试。已经排出来的某一次没随日程本身改过来的，逐个补改。
--   三、上线时，给现有排期里对上日历原有日程的各场排上。

create table calendar_record (
  root_event_id text primary key check (length(root_event_id) between 3 and 200),
  status     text not null default 'queued' check (status in ('queued','done','skipped','failed')),
  tries      int not null default 0,
  note       text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
select seal('calendar_record');
create trigger audit after insert or update or delete on calendar_record for each row execute function trg_audit();

-- 日程本身的编号：某一次「…_时间」换成「…_0」
create function calendar_root_id(p_event_id text) returns text language sql immutable as $$
  select regexp_replace(p_event_id, '_[0-9]{9,13}$', '_0')
$$;

-- 对上日历原有的日程时排一条（每个日程本身一条，已有的不重排）
create function calendar_record_enqueue(p_event_id text) returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_event_id, '') = '' then return; end if;
  insert into calendar_record (root_event_id) values (calendar_root_id(p_event_id)) on conflict do nothing;
end $$;
create function trg_session_adopted() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.cal_event_id is not null and not new.own_event and (tg_op = 'INSERT' or old.cal_event_id is distinct from new.cal_event_id) then
    perform calendar_record_enqueue(new.cal_event_id);
  end if;
  return null;
end $$;
create trigger session_adopted after insert or update of cal_event_id on meeting_session for each row execute function trg_session_adopted();
revoke all on function calendar_record_enqueue(text) from public;
revoke all on function trg_session_adopted() from public;

-- 定时任务：待改的日程本身，记为 Zoom 会的、往后已排出的某几次的编号（逐个核对用）
create function calendar_record_todo() returns table (root_event_id text, zoom boolean, instances text[]) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    with t as (update calendar_record r set tries = r.tries + 1 where r.status = 'queued' returning r.root_event_id, r.created_at)
    select t.root_event_id,
           exists (select 1 from meeting_session m where calendar_root_id(m.cal_event_id) = t.root_event_id and m.zoom_id is not null),
           array(select m.cal_event_id from meeting_session m where calendar_root_id(m.cal_event_id) = t.root_event_id and m.cal_event_id <> t.root_event_id
                   and m.status = 'scheduled' and m.starts_at > app_now() order by m.starts_at limit 20)
    from t order by t.created_at;
end $$;

-- 定时任务：存结果。retry 的五次以内下一轮再试，之后记为失败
create function calendar_record_done(p_root text, p_status text, p_note text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_status not in ('done','skipped','failed','retry') then raise exception '结果不对'; end if;
  update calendar_record set note = left(p_note, 500),
    status = case when p_status <> 'retry' then p_status when tries >= 5 then 'failed' else 'queued' end,
    done_at = case when p_status <> 'retry' or tries >= 5 then now() end
  where root_event_id = p_root and status = 'queued';
end $$;

create view api.calendar_record as
  select r.root_event_id, r.status, r.tries, r.note, r.created_at, r.done_at,
         (select string_agg(distinct session_name(m.kind, m.seminar), '、') from meeting_session m where calendar_root_id(m.cal_event_id) = r.root_event_id) as meetings
  from calendar_record r where app_role() = 'director';
grant select on api.calendar_record to app_api;
select expose('calendar_record_todo()', 'calendar_record_done(text, text, text)');

-- 上线时：现有排期里对上日历原有日程的各场（还没开或正在开的）
insert into calendar_record (root_event_id)
select distinct calendar_root_id(m.cal_event_id) from meeting_session m
where m.cal_event_id is not null and not m.own_event and m.status in ('scheduled','open')
on conflict do nothing;
