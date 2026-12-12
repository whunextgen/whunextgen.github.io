-- 0381 联动修复 · 会议线（d）之二：会议场次的状态只经 session_set_status 一个函数转换，每次写 session.* 事件
--   一、原来直接改 meeting_session.status 的七处（日历上删除、日历上恢复、取消、到点没开、改规则撤场、开会、散会）都改为调用它；
--       新建场次（正则排期、按规则生成、中心日历读入、临时开会）由触发器写 session.created。
--   二、到点没开（未开）：通知排期的人和这类会的排期岗位（研讨会组织者、讲座和课程人事岗、联席会议和财务人事会议秘书岗）。
--   三、取消或未开：会前提交的财务人事会议事项转到下一场（没有下一场的，下一场排好时转入），并通知提交人；
--       联席会议已发通知的，私信待表决议题的提案人「转到下次会议」（议程本就按已附议的议题列，不用搬）。
--   四、从中心日历认领的日程（不是正则建的），在正则取消时不删日历上的日程，与改期只改正则这边一致。
--   五、从中心日历读入新建的场次：排期人记为系统（scheduled_by 为空、来源为中心日历），通知这类会的排期岗位。
--   六、课程（训练课程）可以提前排期：排期、上日历、到点开会、现场签到与讲座一样；讲座和课程可以写讲者（0382 发授课币）。
--   七、没对上排期场次就开的会（手动开、前后 2 小时外）补建一场「临时」场次，照样发签到通知、现场卡片。
--   八、联席会议、财务人事会议的会前通知卡片：发出以后议程有变（提案附议、会前提交事项）原地更新，至多每分钟一次。
--   九、日历读入时记下日程标题和是否单独改过（0383 的日程改名按日程编号改）。

alter table meeting_session add column if not exists course text references course(code);
alter table meeting_session add column if not exists speaker_id uuid references app_user(id);
alter table meeting_session add column if not exists speaker_name text check (speaker_name is null or length(speaker_name) <= 60);
alter table meeting_session add column if not exists cal_title text;
alter table meeting_session add column if not exists cal_exception boolean;
alter table attend_event add column if not exists speaker_id uuid references app_user(id);
alter table attend_event add column if not exists organizers uuid[];
alter table meeting_session drop constraint if exists meeting_session_kind_check;
alter table meeting_session add constraint meeting_session_kind_check check (kind in ('lecture','seminar','council','finance','training'));
alter table meeting_session drop constraint if exists meeting_session_course_check;
alter table meeting_session add constraint meeting_session_course_check check ((kind = 'training') = (course is not null));
alter table meeting_session drop constraint if exists meeting_session_source_check;
alter table meeting_session add constraint meeting_session_source_check check (source in ('zhengze','series','calendar','adhoc'));

-- ---------- 名称（课程） ----------
create or replace function session_name(p_kind text, p_seminar text) returns text language sql stable security definer set search_path = public as $$
  select case p_kind when 'seminar' then '「' || (select name from seminar where code = p_seminar) || '」主题研讨会' when 'lecture' then '周日讲座' when 'finance' then '财务人事会议'
                     when 'training' then '训练课程' else '联席会议' end
$$;
create or replace function session_short(p_kind text, p_seminar text) returns text language sql stable security definer set search_path = public as $$
  select case p_kind when 'seminar' then (select name from seminar where code = p_seminar) || '主题研讨会' when 'lecture' then '周日讲座' when 'finance' then '财务人事会议'
                     when 'training' then '训练课程' else '联席会议' end
$$;
create or replace function session_summary(s meeting_session) returns text language sql stable security definer set search_path = public as $$
  select case s.kind when 'seminar' then (select name from seminar where code = s.seminar) || '主题研讨会' when 'lecture' then '周日讲座' when 'finance' then '财务人事会议'
                     when 'training' then '训练课程「' || coalesce((select name from course where code = s.course), s.course) || '」' else '联席会议' end
    || case when s.theme is not null and not (s.kind = 'training' and s.theme = (select name from course where code = s.course)) then '：' || s.theme else '' end
$$;

-- 这一场在正则里的页面
create or replace function session_page(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case m.kind when 'seminar' then '#/seminar/' || m.seminar when 'council' then '#/council' when 'finance' then '#/finmeet' when 'training' then '#/courses' else '#/iterate' end
  from meeting_session m where m.id = p_session
$$;
revoke execute on function session_page(uuid) from public;

-- 这一场的排期岗位：排期的人；研讨会组织者；讲座、课程人事岗；联席会议、财务人事会议秘书岗。都没有的交中心负责人
create or replace function session_owner_ids(p_session uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  with m as (select * from meeting_session where id = p_session),
  o as (select m.scheduled_by as u from m
        union select so.user_id from m join seminar_organizer so on so.seminar = m.seminar where m.kind = 'seminar'
        union select u.id from m, app_user u where m.kind in ('lecture','training') and u.active and user_perm(u.id, 'people.manage')
        union select u.id from m, app_user u where m.kind in ('council','finance') and u.active and user_perm(u.id, 'budget.evaluate')),
  a as (select distinct o.u from o join app_user x on x.id = o.u and x.active where o.u is not null)
  select u from a
  union all
  select x.id from app_user x where x.active and x.role = 'director' and not exists (select 1 from a)
$$;
revoke execute on function session_owner_ids(uuid) from public;

-- ---------- 状态只经这一个函数 ----------
create or replace function session_set_status(p_id uuid, p_to text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or m.status = p_to then return false; end if;
  update meeting_session set status = p_to, updated_at = now() where id = p_id;
  perform emit_event('session', p_id,
    case p_to when 'open' then 'opened' when 'done' then 'held' when 'cancelled' then 'cancelled' when 'missed' then 'missed' when 'scheduled' then 'restored' else p_to end,
    m.status, p_to, jsonb_strip_nulls(jsonb_build_object('kind', m.kind, 'seminar', m.seminar, 'course', m.course, 'note', nullif(btrim(coalesce(p_note, '')), ''))));
  return true;
end $$;
revoke execute on function session_set_status(uuid, text, text) from public;

create or replace function trg_session_created() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('session', new.id, 'created', null, new.status, jsonb_strip_nulls(jsonb_build_object('kind', new.kind, 'seminar', new.seminar, 'course', new.course, 'source', new.source)));
  return null;
end $$;
drop trigger if exists session_created on meeting_session;
create trigger session_created after insert on meeting_session for each row execute function trg_session_created();

-- ---------- 会前事项转下一场 ----------
create or replace function finmeet_carry_topics(p_from uuid) returns integer language plpgsql security definer set search_path = public as $$
declare f meeting_session; nx meeting_session; t record; k int := 0;
begin
  select * into f from meeting_session where id = p_from;
  if not found or f.kind <> 'finance' or f.status not in ('cancelled','missed') then return 0; end if;
  select * into nx from meeting_session where kind = 'finance' and status = 'scheduled' and id <> p_from
    and coalesce(starts_at, held_on::timestamp at time zone 'Asia/Shanghai') > greatest(app_now(), coalesce(f.starts_at, f.held_on::timestamp at time zone 'Asia/Shanghai'))
    order by coalesce(starts_at, held_on::timestamp at time zone 'Asia/Shanghai') limit 1;
  for t in select * from finmeet_topic where session_id = p_from and withdrawn_at is null order by at loop
    if nx.id is not null then
      update finmeet_topic set session_id = nx.id where id = t.id;
      perform d_notify(t.by_id, format('财务人事会议会前事项转下一场：原定 %s（北京时间）的财务人事会议%s，你提交的「%s」转到 %s（北京时间）的财务人事会议',
        bj_at(f.starts_at), case f.status when 'missed' then '没有开' else '取消' end, t.title, bj_at(nx.starts_at)), '#/finmeet', '查看财务人事会议');
    else
      perform d_notify(t.by_id, format('财务人事会议会前事项转下一场：原定 %s（北京时间）的财务人事会议%s，你提交的「%s」在下一场排好后转入',
        bj_at(f.starts_at), case f.status when 'missed' then '没有开' else '取消' end, t.title), '#/finmeet', '查看财务人事会议');
    end if;
    k := k + 1;
  end loop;
  return k;
end $$;
revoke execute on function finmeet_carry_topics(uuid) from public;

-- 取消、未开的这一场：会前事项转下一场
create or replace function session_carry(p_session uuid) returns integer language plpgsql security definer set search_path = public as $$
declare m meeting_session; x motion; k int := 0;
begin
  select * into m from meeting_session where id = p_session;
  if not found then return 0; end if;
  if m.kind = 'finance' then return finmeet_carry_topics(p_session); end if;
  if m.kind = 'council' and m.cfp_sent_at is not null then
    for x in select * from motion where status = 'seconded' and not online and mtype <> 'inquiry' order by seq loop
      perform d_notify(x.proposer_id, format('联席会议%s：原定 %s（北京时间）的联席会议%s，%s 转到下次会议表决', case m.status when 'missed' then '未开' else '取消' end,
        bj_at(m.starts_at), case m.status when 'missed' then '没有开' else '取消' end, motion_label(x)), '#/motion/' || x.id, '查看议题');
      k := k + 1;
    end loop;
  end if;
  return k;
end $$;
revoke execute on function session_carry(uuid) from public;

-- 取消（日历上删除的等 30 分钟后由 calendar_gone_settle 办）、未开：转会前事项
create or replace function d_session_closed_carry(e object_event) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from meeting_session where id = e.obj_id and cal_gone_at is null) then perform session_carry(e.obj_id); end if;
end $$;
revoke execute on function d_session_closed_carry(object_event) from public;

-- 未开：通知排期的人和排期岗位
create or replace function d_session_missed_notify(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; u uuid; txt text;
begin
  select * into m from meeting_session where id = e.obj_id;
  if not found then return; end if;
  txt := format('会议未开：原定 %s的%s%s到点没有在正则开会，已记为未开。会实际开了的，请补登出勤%s。',
    case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, session_name(m.kind, m.seminar),
    coalesce('「' || m.theme || '」', ''), case when m.kind = 'finance' then '；会前提交的事项转到下一场' else '' end);
  for u in select * from session_owner_ids(m.id) loop
    perform d_notify(u, txt, session_page(m.id), '查看排期');
  end loop;
end $$;
revoke execute on function d_session_missed_notify(object_event) from public;

-- 新建：中心日历读入的，通知排期岗位；财务人事会议把前面取消、未开留下的会前事项转进来
create or replace function d_session_created(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; u uuid; f uuid;
begin
  select * into m from meeting_session where id = e.obj_id;
  if not found then return; end if;
  if m.source = 'calendar' then
    for u in select * from session_owner_ids(m.id) loop
      perform d_notify(u, format('中心日历上的日程排进正则：%s（北京时间）的%s来自中心日历「%s」，由系统排期。到点正则自动开会、发签到通知；不是这类会的，请在正则取消这一场或改日历标题对照。',
        bj_at(m.starts_at), session_name(m.kind, m.seminar), coalesce(m.cal_title, '—')), session_page(m.id), '查看排期');
    end loop;
  end if;
  if m.kind = 'finance' and m.status = 'scheduled' then
    for f in select s.id from meeting_session s where s.kind = 'finance' and s.status in ('cancelled','missed') and s.cal_gone_at is null and s.id <> m.id
               and coalesce(s.starts_at, s.held_on::timestamp at time zone 'Asia/Shanghai') < coalesce(m.starts_at, m.held_on::timestamp at time zone 'Asia/Shanghai')
               and exists (select 1 from finmeet_topic t where t.session_id = s.id and t.withdrawn_at is null) loop
      perform finmeet_carry_topics(f);
    end loop;
  end if;
end $$;
revoke execute on function d_session_created(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('session', 'cancelled', 'd_session_closed_carry', '场次取消：会前事项转下一场'),
  ('session', 'missed', 'd_session_closed_carry', '场次未开：会前事项转下一场'),
  ('session', 'missed', 'd_session_missed_notify', '场次未开：通知排期岗位'),
  ('session', 'created', 'd_session_created', '新建场次：日历读入的通知排期岗位；财务人事会议接收转来的会前事项')
on conflict do nothing;

-- ---------- 日历：认领来的日程在正则取消时不删 ----------
create or replace function calendar_enqueue(p_session uuid, p_act text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  if (select value #>> '{}' from path_param where key = 'calendar_id') is null then return; end if;
  select * into m from meeting_session where id = p_session;
  if not found then return; end if;
  -- 没上日历的，或是日历上原有、正则认领来的（别人建的）：不删日历上的日程，只撤掉待写入的
  if p_act = 'delete' and (m.cal_event_id is null or not m.own_event) then
    delete from calendar_job where session_id = p_session and status = 'queued';
    return;
  end if;
  update calendar_job set act = p_act, attempts = 0, last_error = null where session_id = p_session and status = 'queued';
  if not found then insert into calendar_job (session_id, act) values (p_session, p_act); end if;
end $$;

create or replace function cancel_session(p_id uuid, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not (app_uid() is null or can_run_meeting(m.kind, coalesce(m.seminar, m.course))) then raise exception '由排期的岗位取消' using errcode = '42501'; end if;
  if m.status <> 'scheduled' then raise exception '已经开会、散会或取消的不能再取消'; end if;
  if p_reason is not null and length(p_reason) > 200 then raise exception '原因不得超过 200 个字'; end if;
  perform session_set_status(p_id, 'cancelled', p_reason);
  perform session_notify_cancel(p_id, p_reason);
  perform calendar_enqueue(p_id, 'delete');
end $$;

create or replace function calendar_event_gone(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session for update;
  if not found then return; end if;
  update meeting_session set cal_event_id = null, cal_start = null, cal_end = null where id = p_session;
  if m.status <> 'scheduled' then return; end if;
  update meeting_session set cal_gone_at = app_now() where id = p_session;
  perform session_set_status(p_session, 'cancelled', '中心日历上的日程已删除');
end $$;

create or replace function calendar_gone_settle() returns integer language plpgsql security definer set search_path = public as $$
declare m meeting_session; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for m in select * from meeting_session s where s.status = 'cancelled' and s.cal_gone_at is not null
             and (app_now() >= s.cal_gone_at + interval '30 minutes' or app_now() >= coalesce(s.starts_at, s.held_on::timestamp at time zone 'Asia/Shanghai')) for update loop
    update meeting_session set cal_gone_at = null where id = m.id;
    if m.kind = 'seminar' then
      update snapshot_pitch set session_id = null where session_id = m.id and meeting_id is null and status in ('pending','accepted');
    end if;
    perform session_notify_cancel(m.id, '中心日历上的日程已删除');
    perform session_carry(m.id);
    k := k + 1;
  end loop;
  return k;
end $$;

create or replace function save_meeting_series(p_kind text, p_anchor date, p_time text, p_minutes integer, p_title text default null, p_active boolean default true) returns uuid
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
      else perform session_set_status(m.id, 'cancelled', '排期规则改了'); perform session_notify_cancel(m.id, '排期规则改了'); perform calendar_enqueue(m.id, 'delete'); end if;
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

create or replace function session_link_event(p_session uuid, p_event uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  update meeting_session set event_id = p_event, updated_at = now() where id = p_session;
  perform session_set_status(p_session, 'open');
  -- 讲者、课程挂到实开的一场（0382 授课币发给讲者）
  update attend_event set course = coalesce(course, m.course), speaker_id = coalesce(speaker_id, m.speaker_id) where id = p_event and (m.course is not null or m.speaker_id is not null);
  -- 联席会议：已附议、待会上表决的议题挂到这场会上
  if m.kind = 'council' then
    perform council_attach(p_event);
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

create or replace function trg_session_ended() returns trigger language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if old.ended_at is null and new.ended_at is not null then
    for s in select id from meeting_session where event_id = new.id and status = 'open' loop
      perform session_set_status(s, 'done');
    end loop;
  end if;
  return null;
end $$;

-- ---------- 中心日历读入：恢复走 session_set_status；新建的排期人为系统；记下日程标题 ----------
create or replace function calendar_pull_save(p_items jsonb) returns table(session_id uuid, cal_event_id text)
language plpgsql security definer set search_path = public as $$
declare it jsonb; m meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; cfp timestamptz; u text; d date; zid text; zpw text; ti text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(x->>'id'), '{}') into ids from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce(x->>'status', '') <> 'cancelled';
  -- 先办没取消的、再办取消的：删了重建的新日程先对上原排期（0295）
  for it in select x from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality t(x, i) order by coalesce(x->>'status', '') = 'cancelled', i loop
    if coalesce(it->>'id', '') = '' or length(it->>'id') > 200 then continue; end if;
    st := case when jsonb_typeof(it->'start') = 'number' then to_timestamp((it->>'start')::bigint) end;
    en := case when jsonb_typeof(it->'end') = 'number' then to_timestamp((it->>'end')::bigint) end;
    mins := case when st is not null and en is not null then least(480, greatest(15, (extract(epoch from en - st) / 60)::int)) end;
    u := case when it->>'url' ~ '^https://\S+$' and length(it->>'url') <= 500 then it->>'url' end;
    ti := nullif(left(btrim(coalesce(it->>'summary', '')), 200), '');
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
      -- 同一类会：还在排着的（前后两小时，或同一天）；同步时取消、取消通知还没发的同一天那一场（0295）
      select * into m from meeting_session x where x.kind = mk.kind and x.seminar is not distinct from mk.seminar
        and (x.status = 'scheduled' or (x.status = 'cancelled' and x.cal_gone_at is not null and x.held_on = d))
        and (x.cal_event_id is null or not (x.cal_event_id = any(ids)))
        and ((x.starts_at is not null and abs(extract(epoch from x.starts_at - st)) < 7200) or (x.held_on = d and (x.starts_at is null or x.cal_event_id is not null or x.cal_gone_at is not null)))
        order by (x.status <> 'scheduled'), (x.cal_event_id is null and x.cal_gone_at is null), abs(extract(epoch from coalesce(x.starts_at, st) - st)) limit 1 for update;
      if not found then
        -- 报告截止开会前 2 小时；已过的就是已截止（0295）。排期人为系统（scheduled_by 空、来源中心日历），由 session.created 通知排期岗位
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, source, cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, cfp_basis, zoom_id, zoom_pwd, cal_title, cal_exception, scheduled_by)
        values (mk.kind, mk.seminar, d, st, coalesce(mins, 60), cfp, 'calendar', it->>'id', u, st, en, now(), case when mk.kind = 'seminar' then app_now() end, zid, zpw, ti,
                case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean end, null);
        continue;
      end if;
      -- 同步时取消的：恢复原排期，当作改期（报告、议程、征稿状态都在，不发取消通知）
      if m.status = 'cancelled' then
        update meeting_session set cal_gone_at = null where id = m.id;
        perform session_set_status(m.id, 'scheduled', '中心日历上的日程已恢复');
        update calendar_job set last_error = null where calendar_job.session_id = m.id and last_error = '日历上的日程已删除';
        m.status := 'scheduled';
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间、会议链接以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null, cal_url = u where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), zoom_id = zid, zoom_pwd = zpw,
      cal_url = case when zid is null and m.zoom_id is not null then u else coalesce(u, cal_url) end,
      cal_title = coalesce(ti, cal_title),
      cal_exception = case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean else cal_exception end
    where id = m.id;
    if it->>'status' = 'cancelled' then perform calendar_event_gone(m.id); continue; end if;
    if m.status = 'scheduled' and st is not null and (st is distinct from m.cal_start or en is distinct from m.cal_end or m.cal_event_id is distinct from it->>'id')
       and not exists (select 1 from calendar_job j where j.session_id = m.id and j.status = 'queued') then
      update meeting_session set cal_start = st, cal_end = en where id = m.id;
      if st > app_now() and (st is distinct from m.starts_at or mins is distinct from m.minutes) then
        -- 报告截止：原是默认的按新时间开会前 2 小时，组织者自己定的按原来的提前量挪（0295）
        cfp := case when m.kind = 'seminar' then case when m.cfp_until = m.starts_at - interval '2 hours' then st - interval '2 hours' else st - (m.starts_at - m.cfp_until) end end;
        if m.kind = 'seminar' and cfp is null then cfp := st - interval '2 hours'; end if;   -- 原来没有开会时间或截止的，按开会前 2 小时
        update meeting_session set held_on = (st at time zone 'Asia/Shanghai')::date, starts_at = st, minutes = coalesce(mins, minutes), cfp_until = cfp, moved = true, updated_at = now() where id = m.id;
        perform session_notify_change(m.id, m.starts_at, m.cfp_until);
      end if;
    end if;
  end loop;
  return query select x.id, x.cal_event_id from meeting_session x
    where x.cal_event_id is not null and x.status = 'scheduled' and not (x.cal_event_id = any(ids)) and x.held_on between app_today() and app_today() + 59
      and not exists (select 1 from calendar_job j where j.session_id = x.id and j.status = 'queued');
end $$;

-- ---------- 课程排期 ----------
create or replace function schedule_session(p_kind text, p_seminar text, p_on date, p_time text, p_minutes integer, p_cfp_on date default null, p_cfp_time text default null, p_theme text default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
  sem text := case when p_kind = 'seminar' then p_seminar end; crs text := case when p_kind = 'training' then p_seminar end;
begin
  if not can_run_meeting(p_kind, p_seminar) then raise exception '研讨会由该研讨会的组织者、讲座和课程由人事岗、联席会议由中心助理排期' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council','finance','training') then raise exception '会议类别不对'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if p_kind = 'training' and not exists (select 1 from course where code = crs) then raise exception '课程不存在'; end if;
  st := session_ts(p_on, p_time);
  if st is null then raise exception '请填写开始时间（北京时间）'; end if;
  if st <= app_now() then raise exception '开始时间须晚于现在'; end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if p_kind = 'seminar' then
    -- 报告截止空着的，默认开会前 2 小时（0258）
    cfp := case when p_cfp_on is null then st - interval '2 hours' else session_ts(p_cfp_on, coalesce(nullif(btrim(coalesce(p_cfp_time, '')), ''), '23:59')) end;
    if cfp >= st then raise exception '报告截止须早于开会时间'; end if;
    if cfp <= app_now() then raise exception '报告截止须晚于现在'; end if;
  end if;
  if p_kind = 'training' and th is null then th := (select name from course where code = crs); end if;
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if (p_kind <> 'training' and session_clash(p_kind, sem, st, p_on, null))
     or (p_kind = 'training' and exists (select 1 from meeting_session m where m.kind = 'training' and m.course = crs and m.status in ('scheduled','open')
             and m.starts_at is not null and abs(extract(epoch from m.starts_at - st)) < 7200)) then raise exception '前后两小时内已排了一场，请改那一场'; end if;
  insert into meeting_session (kind, seminar, course, held_on, starts_at, minutes, cfp_until, theme, note, scheduled_by, cfp_basis)
  values (p_kind, sem, crs, p_on, st, p_minutes, cfp, th, nt, app_uid(), null) returning id into v_id;
  perform calendar_enqueue(v_id, 'upsert');
  -- 征稿（联席会议通知）在开会前 72 小时由定时任务发，日历上的视频会议建好后连同会议链接一起发；已不足 72 小时、又没设中心日历的当即发
  if session_soon(st) and (select value #>> '{}' from path_param where key = 'calendar_id') is null then perform session_send_cfp(v_id); end if;
  return v_id;
end $$;

-- 改期、取消课程：权限按课程（can_run_meeting 只看类别）
create or replace function edit_session(p_id uuid, p_on date, p_time text, p_minutes integer, p_cfp_on date default null, p_cfp_time text default null, p_theme text default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m meeting_session; st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not can_run_meeting(m.kind, coalesce(m.seminar, m.course)) then raise exception '由排期的岗位修改' using errcode = '42501'; end if;
  if m.status <> 'scheduled' then raise exception '已经开会、散会或取消的不能再改'; end if;
  st := session_ts(p_on, p_time);
  if st is null and m.kind <> 'lecture' then raise exception '请填写开始时间（北京时间）'; end if;
  if st is not null and st <= app_now() then raise exception '开始时间须晚于现在'; end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if m.kind = 'seminar' then
    -- 报告截止空着的，默认开会前 2 小时（0258）
    cfp := case when p_cfp_on is null then st - interval '2 hours' else session_ts(p_cfp_on, coalesce(nullif(btrim(coalesce(p_cfp_time, '')), ''), '23:59')) end;
    if cfp >= st then raise exception '报告截止须早于开会时间'; end if;
    if cfp is distinct from m.cfp_until and cfp <= app_now() then raise exception '报告截止须晚于现在'; end if;
  end if;
  if m.kind = 'training' and th is null then th := (select name from course where code = m.course); end if;
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if m.kind <> 'training' and session_clash(m.kind, m.seminar, st, p_on, m.id) then raise exception '前后两小时内已排了一场'; end if;
  update meeting_session set held_on = p_on, starts_at = st, minutes = p_minutes, cfp_until = cfp, theme = th, note = nt, moved = true, updated_at = now() where id = p_id;
  perform session_notify_change(p_id, m.starts_at, m.cfp_until);
  perform calendar_enqueue(p_id, 'upsert');
end $$;

-- ---------- 开会：课程可开；没对上排期场次的补建一场临时场次（照样发签到通知、现场卡片） ----------
create or replace function open_meeting(p_kind text, p_seminar text default null, p_title text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; c text; t text := nullif(btrim(coalesce(p_title, '')), ''); ss meeting_session;
  sem text := case when p_kind = 'seminar' then p_seminar end; crs text := case when p_kind = 'training' then p_seminar end; sid uuid;
begin
  if p_kind not in ('lecture','seminar','council','finance','training','other') then raise exception '会议类别不对'; end if;
  if p_kind = 'other' and t is null then raise exception '自建会议请写明题目'; end if;
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if p_kind = 'training' and not exists (select 1 from course where code = crs) then raise exception '课程不存在'; end if;
  if p_kind <> 'other' and not can_run_meeting(p_kind, p_seminar) then raise exception '讲座和课程由人事岗、研讨会由组织者、联席会议由中心助理、财务人事会议由秘书岗或中心负责人开会' using errcode = '42501'; end if;
  if t is not null and length(t) > 120 then raise exception '题目不得超过 120 个字'; end if;
  -- 这一类会（这个研讨会、这门课）已有开着的一场：进那一场，不另开（0289）
  if p_kind <> 'other' then
    select e.id into v_id from attend_event e where e.kind = p_kind and e.seminar is not distinct from sem and e.course is not distinct from crs and e.ended_at is null
    order by exists (select 1 from meeting_session m where m.event_id = e.id) desc, e.started_at desc limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  if exists (select 1 from attend_event where kind = p_kind and seminar is not distinct from sem and course is not distinct from crs and ended_at is null
             and (p_kind <> 'other' or recorded_by = app_uid())) then
    raise exception '这一类会还有一场没有散会，请先散会'; end if;
  if p_kind <> 'other' then
    select * into ss from meeting_session m where m.kind = p_kind and m.seminar is not distinct from sem and m.course is not distinct from crs and m.status = 'scheduled'
      and ((m.starts_at is not null and m.starts_at between app_now() - interval '2 hours' and app_now() + interval '2 hours') or (m.starts_at is null and m.held_on = app_today()))
      order by abs(extract(epoch from coalesce(m.starts_at, app_now()) - app_now())) limit 1 for update;
  end if;
  c := meeting_new_code();
  insert into attend_event (kind, seminar, course, held_on, title, recorded_by, started_at, code, code_until)
  values (p_kind, sem, crs, app_today(), coalesce(t, case when p_kind <> 'seminar' then ss.theme end, case when p_kind = 'training' then (select name from course where code = crs) end),
          app_uid(), now(), c, now() + interval '3 hours') returning attend_event.id into v_id;
  if ss.id is not null then perform session_link_event(ss.id, v_id);
  elsif p_kind <> 'other' then
    -- 临时开的：补建一场，签到通知和现场卡片照常
    insert into meeting_session (kind, seminar, course, held_on, starts_at, minutes, cfp_until, theme, source, scheduled_by)
    values (p_kind, sem, crs, app_today(), app_now(), case p_kind when 'seminar' then 90 when 'council' then 60 when 'finance' then 60 else 120 end,
            case when p_kind = 'seminar' then app_now() - interval '1 minute' end, case when p_kind <> 'seminar' then coalesce(t, case when p_kind = 'training' then (select name from course where code = crs) end) end,
            'adhoc', app_uid()) returning id into sid;
    perform session_link_event(sid, v_id);
  end if;
  return v_id;
end $$;

-- ---------- 定时：到点开会（课程带上课程）、未开走 session_set_status、会前卡片原地更新 ----------
create or replace function session_send_cfp(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session for update;
  if m.kind not in ('seminar','council','finance') or m.cfp_sent_at is not null or m.status <> 'scheduled' then return; end if;
  perform session_card_send(m.id, 'cfp');
  -- 联席会议：同时提醒秘书岗填写决议执行进度（0317）
  if m.kind = 'council' then perform council_progress_remind(m.id); end if;
  -- 财务人事会议：同时提醒交办事项的负责人更新进度（0324）
  if m.kind = 'finance' then perform finmeet_owner_remind(m.id); end if;
  -- 征稿到截止的间隔从发出征稿算；联席会议、财务人事会议记下卡片内容，之后有变原地更新（0381）
  update meeting_session set cfp_sent_at = app_now(), cfp_basis = app_now(),
    agenda_hash = case when m.kind in ('council','finance') then md5(coalesce(session_card_json(m.id, 'cfp')::text, '')) else agenda_hash end,
    agenda_edit_at = case when m.kind in ('council','finance') then app_now() else agenda_edit_at end
  where id = m.id;
end $$;

create or replace function meeting_schedule_tick() returns integer language plpgsql security definer set search_path = public as $$
declare m meeting_session; e attend_event; k int := 0; v_id uuid; who uuid; cal boolean := (select value #>> '{}' from path_param where key = 'calendar_id') is not null;
  guard timestamptz := (select (value #>> '{}')::timestamptz from path_param where key = 'schedule_live_from');
  aguard timestamptz := coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'agenda_from'), '-infinity');
  h text; pend int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  k := k + series_materialize();
  -- 截止时一份报告申请都没有的研讨会，自动取消（0275）
  k := k + calendar_gone_settle();
  k := k + session_auto_cancel_empty();
  -- 设了中心日历以后，还没上日历的往后各场补写
  if cal then
    for m in select * from meeting_session s where s.status = 'scheduled' and s.held_on >= app_today() and s.cal_event_id is null
              and not exists (select 1 from calendar_job j where j.session_id = s.id) loop
      perform calendar_enqueue(m.id, 'upsert');
    end loop;
  end if;
  -- 到点自动开会：同一类会已经有人手动开着的，挂上那一场；开着的那一场挂着别的排期的，不另开（0289）。上线保护时段里开始的不自动开
  for m in select * from meeting_session where status = 'scheduled' and starts_at is not null and starts_at <= app_now() and app_now() < session_end(meeting_session)
            and starts_at >= coalesce(guard, '-infinity') for update loop
    select * into e from attend_event where kind = m.kind and seminar is not distinct from m.seminar and course is not distinct from m.course and ended_at is null
      order by exists (select 1 from meeting_session x where x.event_id = attend_event.id), started_at desc limit 1;
    if found then
      if not exists (select 1 from meeting_session x where x.event_id = e.id) then perform session_link_event(m.id, e.id); k := k + 1; end if;
      continue;
    end if;
    who := case when m.kind = 'finance' then m.scheduled_by else coalesce(m.scheduled_by, (select updated_by from meeting_series where id = m.series_id),
      (select user_id from seminar_organizer where seminar = m.seminar and user_id is not null order by set_at, user_id limit 1),
      (select id from app_user where role = 'director' and active order by id limit 1)) end;
    if who is null and m.kind <> 'finance' then continue; end if;
    insert into attend_event (kind, seminar, course, held_on, title, recorded_by, started_at, code, code_until)
    values (m.kind, m.seminar, m.course, (m.starts_at at time zone 'Asia/Shanghai')::date, case when m.kind <> 'seminar' then m.theme end, who, app_now(), meeting_new_code(),
      greatest(app_now() + interval '3 hours', session_end(m) + interval '1 hour')) returning id into v_id;
    perform session_link_event(m.id, v_id);
    update meeting_session set auto_opened = true where id = m.id;
    k := k + 1;
  end loop;
  -- 开会时间已过、没有开的：记为未开（session.missed 通知排期岗位、转会前事项）
  for m in select * from meeting_session
           where status = 'scheduled' and ((starts_at is not null and app_now() >= session_end(meeting_session)) or (starts_at is null and held_on < app_today())) loop
    perform session_set_status(m.id, 'missed');
  end loop;
  -- 超时自动散会：开始后时长加 60 分钟（时间未定的讲座按开会时刻算）
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id
            where s.status = 'open' and x.ended_at is null and app_now() >= coalesce(s.starts_at, x.started_at) + make_interval(mins => s.minutes + 60) loop
    perform meeting_close(m.event_id);
    update meeting_session set auto_ended = true where id = m.id;
    k := k + 1;
  end loop;
  -- 征稿（联席会议通知）：开会前 72 小时；日历上的视频会议建好了、或没设日历、或写日历出了问题、或已等了 10 分钟
  for m in select * from meeting_session s where s.kind in ('seminar','council','finance') and s.status = 'scheduled' and s.cfp_sent_at is null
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
  -- 联席会议、财务人事会议：会前通知发出以后、开会以前，议程有变的（附议、会前提交、撤回）原地改通知卡片，至多每分钟一次（0381）
  for m in select * from meeting_session where kind in ('council','finance') and status = 'scheduled' and cfp_sent_at is not null and starts_at is not null and app_now() < starts_at
            and (agenda_edit_at is null or app_now() - agenda_edit_at >= interval '1 minute') for update loop
    h := md5(coalesce(session_card_json(m.id, 'cfp')::text, ''));
    if m.agenda_hash is null then update meeting_session set agenda_hash = h, agenda_edit_at = app_now() where id = m.id; continue; end if;
    if h is not distinct from m.agenda_hash then continue; end if;
    perform session_refresh_cards(m.id, m.starts_at);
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

-- ---------- 排期视图：课程、讲者、排期人为系统的写明 ----------
create or replace view api.meeting_session as
 SELECT id,
    kind,
    seminar,
    ( SELECT seminar.name FROM seminar WHERE (seminar.code = m.seminar)) AS seminar_name,
    case when kind = 'training' then '训练课程「' || coalesce((select name from course where code = m.course), m.course) || '」' else session_name(kind, seminar) end AS label,
    held_on,
    starts_at,
    minutes,
    cfp_until,
    theme,
    note,
    status,
    event_id,
    series_id,
    source,
    can_run_meeting(kind, coalesce(seminar, course)) AS can_run,
    coalesce(( SELECT app_user.name FROM app_user WHERE (app_user.id = m.scheduled_by)),
      case source when 'calendar' then '系统（中心日历）' when 'series' then '系统（按规则）' end) AS scheduled_by_name,
    (cal_event_id IS NOT NULL) AS on_calendar,
    cal_url AS meet_url,
    (cfp_sent_at IS NOT NULL) AS cfp_sent,
        CASE
            WHEN (kind = 'seminar'::text) THEN ( SELECT COALESCE(jsonb_agg(jsonb_build_object('pitch_id', a.pitch_id, 'label', a.label, 'fmt', a.fmt, 'minutes', a.minutes, 'status', a.status) ORDER BY a.ord), '[]'::jsonb) AS "coalesce"
               FROM session_agenda(m.id) a(pitch_id, ord, label, fmt, status, minutes))
            WHEN (kind = 'council'::text) THEN ( SELECT COALESCE(jsonb_agg(jsonb_build_object('motion_id', a.motion_id, 'label', format('第 %s 号「%s」'::text, a.seq, a.title), 'fmt', a.rule, 'minutes', NULL::unknown, 'status', a.status) ORDER BY a.seq), '[]'::jsonb) AS "coalesce"
               FROM council_agenda(m.id) a(motion_id, seq, title, rule, status))
            ELSE NULL::jsonb
        END AS agenda,
        CASE
            WHEN can_run_meeting(kind, coalesce(seminar, course)) THEN ( SELECT j.last_error
               FROM calendar_job j
              WHERE ((j.session_id = m.id) AND (j.last_error IS NOT NULL))
              ORDER BY j.id DESC
             LIMIT 1)
            ELSE NULL::text
        END AS calendar_note,
        CASE
            WHEN (kind = 'council'::text) THEN council_agenda_parts(id)
            ELSE NULL::jsonb
        END AS agenda_parts,
    course,
    ( SELECT course.name FROM course WHERE (course.code = m.course)) AS course_name,
    speaker_id,
    coalesce(( SELECT app_user.name FROM app_user WHERE (app_user.id = m.speaker_id)), speaker_name) AS speaker,
    own_event
   FROM meeting_session m
  WHERE ((app_role() IS NOT NULL) AND ((kind <> 'finance'::text) OR finmeet_member(app_uid())) AND (held_on >= (app_today() - 30)));
