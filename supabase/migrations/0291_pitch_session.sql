-- 报告与场次绑定（0291）：12-03 医疗研讨会现场页列出了 11-26 那场的报告，本场接收的报告被误关闭，本场无法提质疑。
--   原因：现场页、议程按「两周一期」取报告，同一期的两场互相看得见；办结时挂到「这个研讨会正开着的那一场」（当天早上开着没散的一场），
--   所以本场的报告可以在另一场的现场里被办结。
--   一、接收的报告挂到具体的一场：snapshot_pitch.session_id。从「提交报告申请」页对某一场申请的，挂那一场；接收时还没挂、或挂的那一场
--       已取消、未开、已开完的，挂到这个研讨会这一期正开着的那一场，没有就挂最早一场还没开的；这一期没有排期的，挂到正开着的、
--       组织者直接点「开会」开的那一场，也没有的，等这样开的一场开会时列进去。
--       已记在某场会上的（meeting_id，含会后补录的）照旧按那场会。现场页、议程卡片、现场卡片、录音补漏只认挂在本场的。
--       散会时，这场会上的报告记在这场会上，不再流到同一期的下一场。排期取消或未开的，挂在上面的报告申请改挂这一期的下一场。
--   二、办结时记在报告所挂的那一场（开过会的），不再记到「正开着的那一场」：别的场次的现场里不出现、也就办结不了本场的报告。
--       散会不改报告的状态；同一研讨会当天另一场、还没开的那一场的报告不受影响。
--   三、截止时自动取消：只看挂在这一场的报告申请（待决定或已接收）；挂在别的场次的不算，已接收挂在本场的不取消。
--   四、组织者在现场把报告加入本场：本期这个研讨会的报告申请，待决定的接收（口头报告或海报）并挂到本场；已接收挂在别处的改挂本场；
--       被误办结的恢复为已接收挂到本场（办结时已结算上期质疑的不能恢复）。加入后附件、质疑照常。
--   五、同一研讨会（同一类会）已有开着的一场时，再点「开会」进入那一场；到点自动开会时已有开着的一场挂着别的排期的，不另开第二个现场。

alter table snapshot_pitch add column session_id uuid references meeting_session(id) on delete set null;

-- 这个研讨会这一期正开着的那一场；没有就是最早一场还没开的
create function pitch_next_session(p_seminar text, p_period date) returns uuid language sql stable security definer set search_path = public as $$
  select m.id from meeting_session m
  where m.kind = 'seminar' and m.seminar = p_seminar and token_period(m.held_on) = p_period and m.status in ('open','scheduled')
  order by (m.status = 'open') desc, m.starts_at, m.id limit 1
$$;

-- 一份报告申请挂在哪一场：记在某场会上的按那场会；挂了排期的按排期；都没有的（待决定、已接收）按这一期下一场
create function pitch_session(p_pitch uuid) returns uuid language sql stable security definer set search_path = public as $$
  select case when x.meeting_id is not null then (select m.id from meeting_session m where m.event_id = x.meeting_id)
              when x.session_id is not null then x.session_id
              when x.status in ('pending','accepted') then pitch_next_session(x.seminar, coalesce(x.target_period, s.period_start)) end
  from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id = p_pitch
$$;

-- 这一期没有排期时：这个研讨会正开着、没挂排期的那一场（组织者直接点「开会」开的）
create function pitch_open_event(p_seminar text, p_period date) returns uuid language sql stable security definer set search_path = public as $$
  select e.id from attend_event e
  where e.kind = 'seminar' and e.seminar = p_seminar and e.ended_at is null and token_period(e.held_on) = p_period
    and not exists (select 1 from meeting_session m where m.event_id = e.id)
  order by e.started_at desc limit 1
$$;

-- 一场会上的报告申请（不含未接收的）：记在这场会上的，挂在这场会所开排期上的；
-- 没挂排期、正开着的一场，另加这一期哪一场都没挂上的（待决定、已接收）
create function meeting_pitch_ids(p_event uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  select x.id from attend_event e join snapshot_pitch x on x.seminar = e.seminar join snapshot s on s.id = x.snapshot_id
    left join meeting_session m on m.event_id = e.id
  where e.id = p_event and e.kind = 'seminar' and x.status <> 'declined'
    and (x.meeting_id = e.id
      or (x.meeting_id is null and m.id is not null and pitch_session(x.id) = m.id)
      or (x.meeting_id is null and m.id is null and e.ended_at is null and x.status in ('pending','accepted') and pitch_session(x.id) is null
          and coalesce(x.target_period, s.period_start) = token_period(e.held_on)))
$$;

-- ---------- 一、接收时挂到一场；散会时记在这一场；取消、未开的改挂下一场 ----------
create function trg_pitch_bind() returns trigger language plpgsql security definer set search_path = public as $$
declare per date;
begin
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status is distinct from 'accepted') and new.meeting_id is null
     and (new.session_id is null or not exists (select 1 from meeting_session m where m.id = new.session_id and m.status in ('open','scheduled'))) then
    per := coalesce(new.target_period, (select s.period_start from snapshot s where s.id = new.snapshot_id));
    new.session_id := pitch_next_session(new.seminar, per);
    if new.session_id is null then new.meeting_id := pitch_open_event(new.seminar, per); end if;
  end if;
  return new;
end $$;
create trigger pitch_bind before insert or update of status on snapshot_pitch for each row execute function trg_pitch_bind();

-- 散会：这场会上还没记下的报告（已接收、已办结）记在这场会上，不再流到同一期的下一场（这一行还没改，仍算开着）
create function trg_event_pitches() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.kind = 'seminar' and old.ended_at is null and new.ended_at is not null then
    update snapshot_pitch set meeting_id = old.id
    where meeting_id is null and status in ('accepted','closed') and id in (select meeting_pitch_ids(old.id));
  end if;
  return new;
end $$;
create trigger event_pitches before update of ended_at on attend_event for each row execute function trg_event_pitches();

-- 排期取消、未开：挂在上面的报告申请改挂这一期的下一场
create function trg_session_pitches() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.kind = 'seminar' and old.status = 'scheduled' and new.status in ('cancelled','missed') then
    update snapshot_pitch set session_id = null where session_id = old.id and meeting_id is null and status in ('pending','accepted');
  end if;
  return new;
end $$;
create trigger session_pitches before update of status on meeting_session for each row execute function trg_session_pitches();

-- ---------- 二、办结时记在所挂的那一场 ----------
create or replace function trg_pitch_meeting() returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid; per date;
begin
  if new.status = 'closed' and old.status is distinct from 'closed' and new.meeting_id is null then
    per := coalesce(new.target_period, (select s.period_start from snapshot s where s.id = new.snapshot_id));
    sid := coalesce(new.session_id, pitch_next_session(new.seminar, per));
    new.session_id := sid;
    new.meeting_id := case when sid is not null then (select m.event_id from meeting_session m where m.id = sid) else pitch_open_event(new.seminar, per) end;
  end if;
  return new;
end $$;

-- 已有的：接收、办结了还没记在哪场会上的，挂到接收以后的第一场（会后补录、已记在某场会上的不动）
update snapshot_pitch x set session_id = (
  select m.id from meeting_session m join snapshot s on s.id = x.snapshot_id
  where m.kind = 'seminar' and m.seminar = x.seminar and token_period(m.held_on) = coalesce(x.target_period, s.period_start)
    and m.status in ('scheduled','open','done') and (x.decided_at is null or session_end(m) > x.decided_at)
  order by m.starts_at, m.id limit 1)
where x.meeting_id is null and x.session_id is null and x.status in ('accepted','closed');

-- 对某一场提交的报告申请挂那一场（其余同 0276）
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
  if exists (select 1 from snapshot_pitch where snapshot_id = p_snapshot and seminar = m.seminar) then raise exception '这份阶段稿已经提交过这个研讨会的报告申请'; end if;
  select * into s from snapshot where id = p_snapshot;
  select * into p from project where id = s.project_id;
  select * into sm from seminar where code = m.seminar;
  sp := token_period(m.held_on);
  -- 本场那一期的阶段稿，或上一期的（提前申请，0276）
  if s.period_start not in (sp, sp - 14) then raise exception '只能用本场那一期或上一期的阶段稿'; end if;
  -- 同一份稿件（研究单元的，或本人的同一个课题之下的）这一场只申请一次：提前申请过的，新一期的阶段稿不再重复申请
  if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = m.seminar and s2.project_id = s.project_id
             and s2.person_id is not distinct from s.person_id and coalesce(x.target_period, s2.period_start) = sp) then
    raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id) values (s.id, m.seminar, case when s.period_start <> sp then sp end, m.id) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：%s的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为口头报告、海报',
    case when s.person_id is null then '研究单元「' || p.name || '」' else (select name from app_user where id = s.person_id) || ' 的稿件「' || coalesce(s.title, '稿件') || '」' end, s.seq, sm.name,
    case when s.period_start <> sp then format('（%s 那一场，用上一期的阶段稿提前申请）', bj_at(m.starts_at)) else '' end));
  return v;
end $function$;

-- 议程、待决定的条数、录音补漏：只认挂在这一场的
CREATE OR REPLACE FUNCTION public.session_agenda(p_session uuid)
 RETURNS TABLE(pitch_id uuid, ord integer, label text, fmt text, status text, minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select x.id, (row_number() over (order by case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id))::int,
         coalesce(case when s.person_id is not null then (select name from app_user where id = s.person_id) || ' · ' || coalesce(s.title, '稿件') end, p.name),
         case x.format when 'oral' then '口头报告' when 'poster' then '海报' else '' end, x.status, x.minutes
  from meeting_session m
  join snapshot_pitch x on x.seminar = m.seminar and x.status in ('accepted','closed')
  join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
  where m.id = p_session and m.kind = 'seminar' and pitch_session(x.id) = m.id
$function$;

CREATE OR REPLACE FUNCTION public.session_pending_pitches(p_session uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*)::int from meeting_session m join snapshot_pitch x on x.seminar = m.seminar and x.status = 'pending'
  where m.id = p_session and m.kind = 'seminar' and pitch_session(x.id) = m.id
$function$;

CREATE OR REPLACE FUNCTION public.meeting_pitches(p_event uuid)
 RETURNS SETOF snapshot_pitch
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select x.* from snapshot_pitch x where x.id in (select meeting_pitch_ids(p_event)) and x.status in ('accepted','closed')
$function$;

-- ---------- 三、截止时自动取消：只看挂在这一场的报告申请 ----------
CREATE OR REPLACE FUNCTION public.session_auto_cancel_empty()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m meeting_session; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce((select (value #>> '{}')::boolean from path_param where key = 'auto_cancel_empty_seminar'), true) is not true then return 0; end if;
  for m in select s.* from meeting_session s where s.kind = 'seminar' and s.status = 'scheduled' and s.auto_cancel and s.cfp_until is not null
             and s.cfp_until <= app_now() and app_now() < s.starts_at
             and not exists (select 1 from snapshot_pitch x where x.seminar = s.seminar and x.status in ('pending','accepted') and pitch_session(x.id) = s.id) loop
    perform cancel_session(m.id, '本场截止时没有报告申请');
    n := n + 1;
  end loop;
  return n;
end $function$;

-- ---------- 四、组织者把报告加入本场 ----------
create function pitch_to_meeting(p_pitch uuid, p_event uuid, p_format text default 'oral') returns void language plpgsql security definer set search_path = public as $$
declare e attend_event; x snapshot_pitch; s snapshot; sid uuid;
begin
  select * into e from attend_event where id = p_event;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if not is_organizer(e.seminar) then raise exception '由该研讨会的组织者加入' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found or x.seminar <> e.seminar then raise exception '这份报告申请不是这个研讨会的'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if coalesce(x.target_period, s.period_start) <> token_period(e.held_on) then raise exception '只能加入本场那一期的报告申请'; end if;
  if x.status = 'declined' then raise exception '未接收的报告申请不能加入，请先到「阶段稿与质疑」页撤回不接收'; end if;
  if x.status = 'accepted' and x.id in (select meeting_pitch_ids(p_event)) then raise exception '这份已在本场'; end if;
  if x.status = 'closed' and exists (select 1 from query where resolved_pitch = x.id) then
    raise exception '这份办结时已结算了上期的质疑，不能恢复'; end if;
  sid := (select m.id from meeting_session m where m.event_id = e.id);
  if x.status = 'pending' then perform decide_pitch(x.id, true, null, coalesce(p_format, 'oral')); end if;
  update snapshot_pitch set status = 'accepted', closed_by = null, closed_at = null, meeting_id = e.id, session_id = coalesce(sid, session_id) where id = x.id;
end $$;

-- 一场会上的报告申请：现场页按这个取，不再按两周一期
create view api.meeting_pitch as
  select e.id as event_id, p.id as pitch_id
  from attend_event e cross join lateral meeting_pitch_ids(e.id) p(id)
  where app_role() is not null and e.kind = 'seminar';
grant select on api.meeting_pitch to app_api;

-- ---------- 五、同一类会只有一个开着的现场 ----------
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
  -- 这一类会（这个研讨会）已有开着的一场：进那一场，不另开（0289）
  if p_kind <> 'other' then
    select e.id into v_id from attend_event e where e.kind = p_kind and e.seminar is not distinct from sem and e.ended_at is null
    order by exists (select 1 from meeting_session m where m.event_id = e.id) desc, e.started_at desc limit 1;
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

-- 定时任务（只改了到点自动开会：已有开着的一场挂着别的排期的，不另开第二个现场；其余同 0275）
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
  -- 到点自动开会：同一类会已经有人手动开着的，挂上那一场；开着的那一场挂着别的排期的，不另开（0289）。上线保护时段里开始的不自动开
  for m in select * from meeting_session where status = 'scheduled' and starts_at is not null and starts_at <= app_now() and app_now() < session_end(meeting_session)
            and starts_at >= coalesce(guard, '-infinity') for update loop
    select * into e from attend_event where kind = m.kind and seminar is not distinct from m.seminar and ended_at is null
      order by exists (select 1 from meeting_session x where x.event_id = attend_event.id), started_at desc limit 1;
    if found then
      if not exists (select 1 from meeting_session x where x.event_id = e.id) then perform session_link_event(m.id, e.id); k := k + 1; end if;
      continue;
    end if;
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

select expose('pitch_to_meeting(uuid, uuid, text)');
