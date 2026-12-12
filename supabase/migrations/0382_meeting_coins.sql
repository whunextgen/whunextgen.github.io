-- 0382 联动修复 · 会议线（d）之三：会议数据与币
--   一、讲座、课程有讲者：排期时或会后由人事岗写讲者（正则里的人，或校外讲者的名字）；训练课程的授课币发给讲者，不再发给登记出勤的人事岗。
--       补登课程出勤、补登讲座出勤也可以写讲者。
--   二、组织研讨会的币按开会那天的组织者发（实开的一场记下当天的组织者名单）；同一个研讨会同一天既有实开又有补登的，组织币、录音整理币只发一次。
--   三、录音整理币等组织者在会议现场页核对完、点「核对完毕」后才发（confirm_transcript）。
--   四、补登出勤发不发名义币待定（计划 4-11），只做成参数 makeup_attend_coins，默认照旧发。
--   五、签到来源每条都记：签到码 code、会议现场页 page、参会名单同步 sync、认领名字 claim、补登 backfill；漏写的记 other。
--   六、飞书参会名单同步只给财务人事会议的参会人签到（与签到码、现场页一致）。
--   七、联席会议（及其他会）有纪要：链接加正文（set_meeting_minutes）；联席会议第一次写入正文时在联席会议群通报。
--   八、研讨会组织者离开或被移出后不足两位的，通知中心负责人和其余组织者补指定。
--   九、联席会议名单加人、移出都通知本人；人员离开（person.left 事件）时自动移出联席会议名单、研讨会组织者名单。

insert into path_param (key, value) values ('makeup_attend_coins', to_jsonb(true)) on conflict (key) do nothing;

create or replace function d_param_bool(p_key text, p_default boolean) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(value) = 'boolean' then (value #>> '{}')::boolean end from path_param where key = p_key), p_default)
$$;
revoke execute on function d_param_bool(text, boolean) from public;

-- ---------- 签到来源 ----------
alter table attend drop constraint if exists attend_source_check;
alter table attend add constraint attend_source_check check (source is null or source in ('code','page','meeting','manual','sync','claim','backfill','other'));
create or replace function trg_attend_source() returns trigger language plpgsql as $$
begin
  if new.source is null then new.source := 'other'; end if;
  return new;
end $$;
drop trigger if exists attend_source on attend;
create trigger attend_source before insert on attend for each row execute function trg_attend_source();

-- ---------- 开会那天的组织者 ----------
create or replace function trg_event_organizers() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'seminar' and new.organizers is null then
    new.organizers := (select coalesce(array_agg(o.user_id order by o.set_at, o.user_id), '{}') from seminar_organizer o where o.seminar = new.seminar and o.user_id is not null);
  end if;
  return new;
end $$;
drop trigger if exists event_organizers on attend_event;
create trigger event_organizers before insert on attend_event for each row execute function trg_event_organizers();

create or replace function event_organizers(e attend_event) returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(e.organizers, (select coalesce(array_agg(o.user_id order by o.set_at, o.user_id), '{}') from seminar_organizer o where o.seminar = e.seminar and o.user_id is not null))
$$;
revoke execute on function event_organizers(attend_event) from public;

-- ---------- 讲者 ----------
create or replace function set_session_speaker(p_session uuid, p_user uuid, p_name text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m meeting_session; nm text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session for update;
  if not found or m.kind not in ('lecture','training') then raise exception '讲者写在讲座或课程上'; end if;
  if not can_run_meeting(m.kind, m.course) then raise exception '讲者由人事岗填写' using errcode = '42501'; end if;
  if m.status in ('cancelled','missed') then raise exception '这一场没有开'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '请选在用的账号'; end if;
  if nm is not null and length(nm) > 60 then raise exception '讲者姓名不超过 60 字'; end if;
  update meeting_session set speaker_id = p_user, speaker_name = case when p_user is null then nm end, updated_at = now() where id = p_session;
  if m.event_id is not null then update attend_event set speaker_id = p_user where id = m.event_id; end if;
  perform emit_event('session', p_session, 'speaker_set', null, null, jsonb_strip_nulls(jsonb_build_object('speaker', p_user, 'name', nm)));
  if p_user is not null and p_user is distinct from m.speaker_id then
    perform d_notify(p_user, format('%s讲者：%s（北京时间）的%s「%s」由你主讲%s', case m.kind when 'training' then '课程' else '讲座' end,
      coalesce(bj_at(m.starts_at), bj_day(m.held_on)), case m.kind when 'training' then '训练课程' else '周日讲座' end, coalesce(m.theme, '—'),
      case m.kind when 'training' then '，开完课授课币记给你' else '' end), session_page(m.id), '查看排期');
  end if;
end $$;
select expose('set_session_speaker(uuid, uuid, text)');

-- 已开过的讲座、课程补写讲者
create or replace function set_meeting_speaker(p_event uuid, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event for update;
  if not found or e.kind not in ('lecture','training') then raise exception '讲者写在讲座或课程上'; end if;
  if not can_run_meeting(e.kind, e.course) then raise exception '讲者由人事岗填写' using errcode = '42501'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '请选在用的账号'; end if;
  update attend_event set speaker_id = p_user where id = p_event;
  update meeting_session set speaker_id = p_user, speaker_name = null where event_id = p_event;
end $$;
select expose('set_meeting_speaker(uuid, uuid)');

-- 补登出勤：记补登来源；讲座可写讲者
drop function if exists record_attendance(text, text, date, text, uuid[], uuid[], uuid[]);
create function record_attendance(p_kind text, p_seminar text, p_on date, p_title text, p_present uuid[], p_leave uuid[] default null, p_absent uuid[] default null, p_speaker uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_kind = 'lecture' and not (has_perm('people.manage') or app_role() = 'director') then raise exception '周日讲座的出勤由人事岗登记' using errcode = '42501'; end if;
  if p_kind = 'seminar' and not is_organizer(p_seminar) then raise exception '研讨会的出勤由组织者登记' using errcode = '42501'; end if;
  if p_kind = 'council' and not (has_perm('budget.evaluate') or app_role() = 'director') then raise exception '联席会议的出勤由中心助理登记' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council') then raise exception '会议类别不对'; end if;
  if coalesce(array_length(p_leave, 1), 0) > 0 then raise exception '中心不设请假，出勤以签到为准'; end if;
  if coalesce(array_length(p_absent, 1), 0) > 0 then raise exception '出勤只记签到，不记未到'; end if;
  if p_on is null or p_on > app_today() then raise exception '日期不能晚于今天'; end if;
  if p_title is not null and length(p_title) > 120 then raise exception '题目不得超过 120 个字'; end if;
  if p_speaker is not null and (p_kind <> 'lecture' or not exists (select 1 from app_user where id = p_speaker and active)) then raise exception '讲者只写在讲座上，且须是在用的账号'; end if;
  insert into attend_event (kind, seminar, held_on, title, recorded_by, speaker_id) values (p_kind, case when p_kind = 'seminar' then p_seminar end, p_on, nullif(btrim(coalesce(p_title, '')), ''), app_uid(), p_speaker) returning attend_event.id into v_id;
  insert into attend (event_id, user_id, status, source) select v_id, x, 'present', 'backfill' from unnest(coalesce(p_present, '{}')) x on conflict do nothing;
  return v_id;
end $$;
select expose('record_attendance(text, text, date, text, uuid[], uuid[], uuid[], uuid)');

drop function if exists record_training(text, date, uuid[], uuid[]);
create function record_training(p_course text, p_on date, p_present uuid[], p_leave uuid[] default null, p_speaker uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not (has_perm('people.manage') or app_role() = 'director') then raise exception '课程出勤由人事岗登记' using errcode = '42501'; end if;
  if not exists (select 1 from course where code = p_course) then raise exception '课程不存在'; end if;
  if coalesce(array_length(p_leave, 1), 0) > 0 then raise exception '中心不设请假，出勤以签到为准'; end if;
  if p_on is null or p_on > app_today() then raise exception '日期不能晚于今天'; end if;
  if p_speaker is not null and not exists (select 1 from app_user where id = p_speaker and active) then raise exception '讲者须是在用的账号'; end if;
  insert into attend_event (kind, course, held_on, title, recorded_by, speaker_id) values ('training', p_course, p_on, (select name from course where code = p_course), app_uid(), p_speaker) returning attend_event.id into v_id;
  insert into attend (event_id, user_id, status, source) select v_id, x, 'present', 'backfill' from unnest(coalesce(p_present, '{}')) x on conflict do nothing;
  return v_id;
end $$;
select expose('record_training(text, date, uuid[], uuid[], uuid)');

create or replace function claim_name(p_event uuid, p_name text, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event; n text := btrim(coalesce(p_name, ''));
begin
  select * into e from attend_event where id = p_event for update;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人认领' using errcode = '42501'; end if;
  if n = '' or not exists (select 1 from app_user where id = p_user and active) then raise exception '请选择对应的成员'; end if;
  if e.kind = 'finance' and not finmeet_member(p_user) then raise exception '财务人事会议由中心负责人、财务岗和秘书岗参加'; end if;
  insert into name_alias (name, user_id, set_by) values (n, p_user, app_uid()) on conflict (name) do update set user_id = excluded.user_id, set_by = excluded.set_by, set_at = now();
  insert into attend (event_id, user_id, status, source) values (p_event, p_user, 'present', 'claim') on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'claim');
  update attend_event set sync_unmatched = array_remove(sync_unmatched, n) where id = p_event;
end $$;

-- 参会名单同步：财务人事会议只记参会人；来源记 sync
create or replace function meeting_sync_save(p_event uuid, p_union_ids text[], p_minutes text, p_note text, p_emails text[] default null, p_names text[] default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; e attend_event; nm text; u uuid; miss text[] := '{}';
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event;
  if not found then return 0; end if;
  if coalesce(array_length(p_union_ids, 1), 0) > 0 then
    insert into attend (event_id, user_id, status, source)
    select p_event, x.id, 'present', 'sync' from app_user x where x.active and (x.feishu_union_id = any(p_union_ids) or x.feishu_open_id = any(p_union_ids))
      and (e.kind <> 'finance' or finmeet_member(x.id))
    on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'sync') where attend.status <> 'present';
    get diagnostics k = row_count; n := n + k;
  end if;
  for i in 1 .. coalesce(array_length(p_names, 1), 0) loop
    nm := btrim(p_names[i]);
    u := (select id from app_user where active and p_emails is not null and p_emails[i] <> '' and lower(email) = lower(p_emails[i]) limit 1);
    if u is null then u := (select user_id from name_alias where name = nm); end if;
    if u is null then u := (select id from app_user where active and name = nm and (select count(*) from app_user where active and name = nm) = 1); end if;
    if u is null then
      if nm <> '' and not (nm = any(miss)) then miss := miss || nm; end if;
      continue;
    end if;
    if e.kind = 'finance' and not finmeet_member(u) then continue; end if;
    insert into attend (event_id, user_id, status, source) values (p_event, u, 'present', 'sync')
    on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'sync') where attend.status <> 'present';
    get diagnostics k = row_count; n := n + k;
  end loop;
  update attend_event set synced_at = now(), sync_note = left(p_note, 300),
    minutes_link = coalesce(minutes_link, case when p_minutes ~ '^https?://' then p_minutes end),
    sync_unmatched = case when p_names is null then sync_unmatched else
      (select array_agg(x) from unnest(miss) x where not exists (select 1 from name_alias a where a.name = x)) end
  where id = p_event;
  return n;
end $$;

-- ---------- 录音整理：组织者核对完才记币 ----------
alter table meeting_transcript add column if not exists confirmed_at timestamptz;
alter table meeting_transcript add column if not exists confirmed_by uuid references app_user(id);

create or replace function confirm_transcript(p_event uuid) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event; t meeting_transcript;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由组织者核对' using errcode = '42501'; end if;
  select * into t from meeting_transcript where event_id = p_event for update;
  if not found or t.extracted_at is null then raise exception '逐字稿还没整理出质疑，不用核对'; end if;
  if t.confirmed_at is not null then raise exception '已核对过'; end if;
  update meeting_transcript set confirmed_at = app_now(), confirmed_by = app_uid() where event_id = p_event;
  perform emit_event('session', (select id from meeting_session where event_id = p_event), 'transcript_confirmed', null, null, jsonb_build_object('event', p_event));
end $$;
select expose('confirm_transcript(uuid)');

create or replace view api.meeting_transcript as
 SELECT t.event_id AS id,
    t.source,
    t.fetched_at,
    t.tries,
    t.note,
    t.extracted_at,
    t.extract_note,
    t.drafts,
    length(t.body) AS chars,
    t.body,
    t.confirmed_at,
    ( SELECT app_user.name FROM app_user WHERE (app_user.id = t.confirmed_by)) AS confirmed_by_name
   FROM (meeting_transcript t
     JOIN attend_event e ON ((e.id = t.event_id)))
  WHERE ((app_role() IS NOT NULL) AND can_run_event(e.kind, e.seminar, e.recorded_by));

-- 待核对录音整理：本场的组织者
create or replace view todo_src_d_transcript_confirm as
  select o.u as user_id, 'transcript_confirm'::text as kind, 'session'::text as obj_kind, coalesce(s.id, e.id) as obj_id,
         format('核对录音整理：%s %s 的逐字稿已找出 %s 条质疑，核对后点「核对完毕」', session_short(e.kind, e.seminar), to_char(e.held_on, 'MM-DD'), coalesce(t.drafts, 0)) as title,
         '#/live/' || e.id as link, t.extracted_at as since, null::date as due
  from meeting_transcript t join attend_event e on e.id = t.event_id
  left join meeting_session s on s.event_id = e.id
  cross join lateral unnest(event_organizers(e)) o(u)
  join app_user u on u.id = o.u and u.active
  where e.kind = 'seminar' and t.extracted_at is not null and t.confirmed_at is null and t.extracted_at > now() - interval '30 days';

-- ---------- 纪要：链接加正文 ----------
create table if not exists meeting_minutes (
  event_id   uuid primary key references attend_event(id) on delete cascade,
  link       text check (link is null or (link ~ '^https?://' and length(link) <= 500)),
  body       text check (body is null or length(body) <= 20000),
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);
select seal('meeting_minutes');
drop trigger if exists audit on meeting_minutes;
create trigger audit after insert or update or delete on meeting_minutes for each row execute function trg_audit();

create or replace function set_meeting_minutes(p_event uuid, p_link text, p_body text) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event; lk text := nullif(btrim(coalesce(p_link, '')), ''); bd text := nullif(btrim(coalesce(p_body, '')), ''); had boolean; sid uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人写纪要' using errcode = '42501'; end if;
  if lk is not null and (lk !~ '^https?://' or length(lk) > 500) then raise exception '链接须以 http 开头'; end if;
  if bd is not null and length(bd) > 20000 then raise exception '纪要正文不超过 20000 字'; end if;
  select body is not null into had from meeting_minutes where event_id = p_event;
  insert into meeting_minutes (event_id, link, body, updated_by, updated_at) values (p_event, lk, bd, app_uid(), now())
  on conflict (event_id) do update set link = excluded.link, body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  update attend_event set minutes_link = lk where id = p_event;
  select id into sid from meeting_session where event_id = p_event;
  if sid is not null then perform emit_event('session', sid, 'minutes_recorded', null, null, jsonb_build_object('event', p_event, 'has_body', bd is not null)); end if;
  if e.kind = 'council' and bd is not null and not coalesce(had, false) then
    perform session_post(array['council'], format('联席会议纪要：%s 的联席会议纪要已写好，可在会议现场页查看。', to_char(e.held_on, 'MM-DD')), '#/live/' || p_event, '查看纪要');
  end if;
end $$;
select expose('set_meeting_minutes(uuid, text, text)');

-- 挂纪要链接（旧入口）也写进纪要
create or replace function set_minutes(p_event uuid, p_link text) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event; lk text := nullif(btrim(coalesce(p_link, '')), '');
begin
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人挂纪要' using errcode = '42501'; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  update attend_event set minutes_link = lk where id = p_event;
  insert into meeting_minutes (event_id, link, updated_by) values (p_event, lk, app_uid())
  on conflict (event_id) do update set link = excluded.link, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- 纪要：看得到这场会的人都看得到（联席会议给有表决权成员、秘书岗、中心负责人、学期代表）
create or replace view api.meeting_minutes as
  select m.event_id as id, e.kind, e.held_on, m.link, m.body, u.name as updated_by_name, m.updated_at, can_run_event(e.kind, e.seminar, e.recorded_by) as can_edit
  from meeting_minutes m join attend_event e on e.id = m.event_id left join app_user u on u.id = m.updated_by
  where app_role() is not null and (e.kind <> 'finance' or finmeet_member(app_uid()))
    and (e.kind <> 'council' or council_voter(app_uid()) or council_chair() or council_rep() = app_uid() or app_role() = 'director');
grant select on api.meeting_minutes to app_api;

-- ---------- 币：组织者按当天、补登不重复、录音整理等核对、授课给讲者、补登出勤参数 ----------
create or replace function coin_task_tick() returns integer language plpgsql security definer set search_path = public as $$
declare since timestamptz; x record; n int := 0; k int; v numeric; ou uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select s.since into since from coin_task_setting s;
  -- 组织研讨会、录音整理：开完会的研讨会，按开会那天的组织者平分（0382）；同一研讨会同一天补登的另一场不再发；录音整理等组织者核对完
  for x in select e.id, e.seminar, e.held_on, event_organizers(e) as orgs,
                  exists (select 1 from meeting_transcript t where t.event_id = e.id and t.extracted_at is not null and t.confirmed_at is not null) as tr
           from attend_event e where e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since
             and not (e.started_at is null and exists (select 1 from attend_event y where y.kind = 'seminar' and y.seminar = e.seminar and y.held_on = e.held_on and y.id <> e.id
                                                       and (y.started_at is not null or (y.recorded_at, y.id) < (e.recorded_at, e.id)))) loop
    k := coalesce(array_length(x.orgs, 1), 0);
    if k > 0 then
      foreach ou in array x.orgs loop
        perform coin_task_give(ou, 'organize', x.id::text, 60.0 / k, format('组织研讨会 %s', to_char(x.held_on, 'MM-DD')));
        if x.tr then perform coin_task_give(ou, 'transcript', x.id::text, 20.0 / k, format('研讨会录音整理 %s', to_char(x.held_on, 'MM-DD'))); end if;
      end loop;
    end if;
  end loop;
  -- 记入质疑：每人每份提交最多 20 条
  perform coin_task_give(z.recorded_by, 'record_query', z.id::text, 2) from (
    select q.id, q.recorded_by, row_number() over (partition by q.recorded_by, q.pitch_id order by q.recorded_at) rn
    from query q where q.recorded_by is not null and q.recorded_at >= since) z where z.rn <= 20;
  -- 提质疑被记入
  perform coin_task_give(q.raised_by, 'raise_query', q.id::text, 8) from query q where q.raised_by is not null and q.recorded_at >= since;
  -- 汇报：讨论结束的口头报告、海报，发给提交阶段稿的人
  perform coin_task_give(s.submitted_by, p.format, p.id::text, case p.format when 'oral' then 40 else 20 end, case p.format when 'oral' then '口头报告' else '海报' end)
  from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = 'closed' and p.format is not null and p.closed_at >= since;
  -- 阶段稿：每个研究单元每期一次
  perform coin_task_give(s.submitted_by, 'snapshot', s.project_id || ':' || s.period_start, 10) from snapshot s where s.submitted_at >= since;
  -- 到场签到：研讨会、讲座、联席会议计 attend，训练课程计 course_attend；补签不算；补登的发不发看 makeup_attend_coins（计划 4-11 待定，默认照旧发）
  perform coin_task_give(a.user_id, case when e.kind = 'training' then 'course_attend' else 'attend' end, e.id::text, case when e.kind = 'training' then 6 else 4 end,
                         format('%s %s', case e.kind when 'training' then '训练课程出勤' else '到场签到' end, to_char(e.held_on, 'MM-DD')))
  from attend a join attend_event e on e.id = a.event_id
  where a.status = 'present' and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','training','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
    and (e.started_at is not null or d_param_bool('makeup_attend_coins', true));
  -- 训练课程授课：开完课，发给讲者（0382；没写讲者的等写了再发）
  perform coin_task_give(e.speaker_id, 'course_teach', e.id::text, 60, format('训练课程授课 %s', to_char(e.held_on, 'MM-DD')))
  from attend_event e where e.kind = 'training' and e.ended_at is not null and e.ended_at >= since and e.speaker_id is not null;
  -- 双周表
  perform coin_task_give(b.submitted_by, 'biweekly', b.project_id || ':' || b.period_start, 10) from biweekly_report b where b.submitted_at >= since;
  -- 日常：每期最多 10 天
  perform coin_task_give(z.user_id, 'daily', z.day::text, 2) from (
    select d.user_id, d.day, row_number() over (partition by d.user_id, token_period(d.day) order by d.day) rn
    from (select distinct user_id, day from daily_rev where created_at >= since) d) z where z.rn <= 10;
  -- 阶段稿点评、点评被采纳
  perform coin_task_give(r.author_id, 'review_note', r.id::text, 20) from review_note r where r.created_at >= since;
  perform coin_task_give(r.author_id, 'review_adopted', r.id::text, 10) from review_note r where r.adopted_at is not null and r.adopted_at >= since;
  -- 投稿登记、ARR 担保
  perform coin_task_give(s.created_by, 'submission', s.id::text, 6) from submission s where s.created_by is not null and s.imported_at >= since;
  perform coin_task_give(c.sponsor_id, 'arr', c.id::text, 20) from arr_claim c where c.status = 'agreed' and c.decided_at >= since;
  -- 联席会议
  perform coin_task_give(m.proposer_id, 'motion', m.id::text, 20) from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and m.ref_kind is distinct from 'assist_removal' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(m.seconder_id, 'second', m.id::text, 4) from motion m where m.seconder_id is not null and m.status <> 'withdrawn' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(v.user_id, 'vote', v.motion_id || ':' || v.round, 4) from motion_vote v where v.at >= since;
  perform coin_task_give(s.user_id, 'speech', s.id::text, 4) from motion_speech s where s.spoke_at is not null and s.spoke_at >= since;
  -- 双选与试做期
  perform coin_task_give(i.user_id, 'interest', i.id::text, 2) from recruit_interest i where i.created_at >= since;
  perform coin_task_give(t.started_by, 'trial_start', t.id::text, 20) from trial t where t.created_at >= since and t.started_by is not null;
  perform coin_task_give(t.mentor_id, 'trial_file', t.id::text, 20) from trial t where t.concluded_at is not null and t.concluded_at >= since;
  -- 学期考核
  perform coin_task_give(c.author_id, 'term_comment', c.review_id || ':' || c.author_id, 10) from term_comment c where c.created_at >= since;
  perform coin_task_give(r.user_id, 'term_sign', r.review_id::text, 10) from term_reviewer r where r.signed_at is not null and r.signed_at >= since;
  -- 反馈转成议题

  -- 回应质疑：结清时记入池子份额（nominal_entry）的同时，按同样的数发可花的名义币
  perform coin_task_give(e.user_id, 'respond', e.id::text, e.coins, '回应质疑') from nominal_entry e where e.created_at >= since and e.coins > 0;
  -- 连续奖励
  for x in select user_id, array_agg(distinct coin_workday_idx(day)) idx from daily_rev where created_at >= since and extract(isodow from day) < 6 group by 1 loop
    n := n + coin_streak_give(x.user_id, 's_daily', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from biweekly_report where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_biweekly', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from snapshot where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_snapshot', x.idx); end loop;
  -- 到场：本期有签到（0253 起只看签到；此前各期记为 leave 的照旧不算断）
  for x in select u, array_agg(distinct i) idx from (
             select a.user_id u, coin_period_idx(token_period(e.held_on)) i from attend a join attend_event e on e.id = a.event_id
             where (a.status = 'present' or (a.status = 'leave' and old_attend_rules(e.held_on))) and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
             union select l.user_id, coin_period_idx(token_period(l.held_on)) from leave_request l where l.created_at >= since and old_attend_rules(l.held_on)) z group by u loop
    n := n + coin_streak_give(x.u, 's_attend', x.idx); end loop;
  -- 连续组织：按开会那天的组织者（0382）
  for x in select o.u, array_agg(distinct coin_period_idx(token_period(e.held_on))) idx from attend_event e cross join lateral unnest(event_organizers(e)) o(u)
           where o.u is not null and e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_organize', x.idx); end loop;
  for x in select user_id u, array_agg(distinct coin_period_idx(period_start)) idx from nominal_entry where created_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_respond', x.idx); end loop;
  return n;
end $$;

-- ---------- 研讨会组织者不足两位：提醒补指定 ----------
create or replace function trg_organizer_min() returns trigger language plpgsql security definer set search_path = public as $$
declare k int; s seminar; u uuid; txt text;
begin
  select * into s from seminar where code = old.seminar;
  if not found then return null; end if;
  select count(*) into k from seminar_organizer where seminar = old.seminar;
  if k >= 2 then return null; end if;
  txt := format('研讨会组织者待补：「%s」主题研讨会现在只有 %s 位组织者（%s 已不再担任），每个研讨会至少两位，请中心负责人补指定。',
    s.name, k, coalesce((select name from person where id = old.person_id), (select name from app_user where id = old.user_id), '—'));
  for u in select id from app_user where active and role = 'director' loop perform d_notify(u, txt, '#/seminar/' || s.code, '指定组织者'); end loop;
  for u in select user_id from seminar_organizer where seminar = old.seminar and user_id is not null loop perform d_notify(u, txt, '#/seminar/' || s.code, '查看研讨会'); end loop;
  perform emit_event('seminar_organizer', old.person_id, 'removed', null, null, jsonb_build_object('seminar', old.seminar, 'left', k));
  return null;
end $$;
-- 提交时再查：中心负责人换组织者时先删后加，不算不足
drop trigger if exists organizer_min on seminar_organizer;
create constraint trigger organizer_min after delete on seminar_organizer deferrable initially deferred for each row execute function trg_organizer_min();

-- ---------- 联席会议名单：加人、移出通知本人；离开中心的自动移出 ----------
create or replace function council_member_add(p_user uuid, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare r text := btrim(coalesce(p_reason, '')); v_id uuid;
begin
  if not council_chair() then raise exception '由中心助理或中心负责人调整联席会议名单' using errcode = '42501'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '请选择在用的中台账号'; end if;
  if r = '' or length(r) > 200 then raise exception '请写明加入的原因，不超过 200 字'; end if;
  if exists (select 1 from council_member where user_id = p_user and removed_at is null) then raise exception '已在联席会议名单里'; end if;
  insert into council_member (user_id, added_by, add_reason) values (p_user, app_uid(), r) returning id into v_id;
  perform emit_event('council_member', v_id, 'added', null, 'in', jsonb_build_object('user', p_user));
  perform d_notify(p_user, format('联席会议名单：你已加入联席会议名单，有表决权（原因：%s）。提案、附议、表决在「联席会议」页办理。', r), '#/council', '查看联席会议');
  return v_id;
end $$;

create or replace function council_member_drop(p_user uuid, p_reason text) returns boolean language plpgsql security definer set search_path = public as $$
declare c council_member;
begin
  update council_member set removed_at = now(), removed_by = app_uid(), remove_reason = p_reason where user_id = p_user and removed_at is null returning * into c;
  if not found then return false; end if;
  perform emit_event('council_member', c.id, 'removed', 'in', 'out', jsonb_build_object('user', p_user, 'reason', p_reason));
  perform d_notify(p_user, format('联席会议名单：你已移出联席会议名单（原因：%s），不再有表决权。', p_reason), '#/council', '查看联席会议');
  return true;
end $$;
revoke execute on function council_member_drop(uuid, text) from public;

create or replace function council_member_remove(p_user uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r text := btrim(coalesce(p_reason, ''));
begin
  if not council_chair() then raise exception '由中心助理或中心负责人调整联席会议名单' using errcode = '42501'; end if;
  if r = '' or length(r) > 200 then raise exception '请写明移出的原因，不超过 200 字'; end if;
  if not council_member_drop(p_user, r) then raise exception '不在联席会议名单里'; end if;
end $$;

-- person.left（第 0 阶段统一的离开办理发出）：移出联席会议名单、研讨会组织者名单
create or replace function d_person_left(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare uid uuid; nm text; u uuid;
begin
  select user_id, name into uid, nm from person where id = e.obj_id;
  delete from seminar_organizer where person_id = e.obj_id;
  if uid is null then return; end if;
  delete from seminar_organizer where user_id = uid;
  if council_member_drop(uid, '已离开中心') then
    for u in select id from app_user where active and (user_perm(id, 'budget.evaluate') or role = 'director') loop
      perform d_notify(u, format('联席会议名单：%s 已离开中心，已移出联席会议名单', coalesce(nm, '—')), '#/council', '查看联席会议');
    end loop;
  end if;
end $$;
revoke execute on function d_person_left(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values ('person', 'left', 'd_person_left', '人员离开：移出联席会议名单、研讨会组织者') on conflict do nothing;

select rebuild_my_todo();
