-- 0762 研讨会改为当场讨论（中心负责人 2026-12-28）：上一场报告人讲完，大家只写了提问，没有人当场回答。
--   一、报告只有 5 分钟、10 分钟两种（原来的海报、口头报告；内部编码 poster、oral 不变，记币不变）。组织者不能再设别的时长。
--       以前的报告按当时记下的时长照样显示，不改。
--   二、「我想说」：正在开的研讨会，看得到这场会的人都可以自己排队、自己撤；这一场还没说过的在前，再按先后。
--       只有开会的人能标「说过了」或移出。队列只在会上用：散会即删，不写改动记录，不和签到、代币挂钩；不列谁没说。
--       队列随会议幻灯的位置一起读（api.meeting_deck 末尾加 hands），不另加轮询。
--   三、主持人彩排：api.meeting_rehearsal 只读，按排期取，开会以前就能用；只有能开这场会的人看得到。
-- 指南：已同步（web/src/guide.tsx、docs/manual）

-- ---------- 一、只有 5 分钟、10 分钟 ----------
update seminar set oral_minutes = 10, poster_minutes = 5 where (oral_minutes, poster_minutes) is distinct from (10, 5);
alter table seminar add constraint seminar_two_lengths check (oral_minutes = 10 and poster_minutes = 5);
create or replace function set_seminar_minutes(p_seminar text, p_oral int, p_poster int) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_organizer(p_seminar) then raise exception '由该研讨会的组织者设置' using errcode = '42501'; end if;
  if not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if (p_oral, p_poster) is distinct from (10, 5) then raise exception '报告时长只有 5 分钟和 10 分钟两种，不能另设'; end if;
end $$;

-- 议程里的形式写成时长
create or replace function session_agenda(p_session uuid) returns table (pitch_id uuid, ord integer, label text, fmt text, status text, minutes integer)
language sql stable security definer set search_path = public as $$
  select x.id, (row_number() over (order by case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id))::int,
         coalesce(case when s.person_id is not null then (select name from app_user where id = s.person_id) || ' · ' || coalesce(s.title, '稿件') end, p.name),
         case when x.format is null then '' else coalesce(x.minutes, case x.format when 'oral' then 10 else 5 end) || ' 分钟' end, x.status, x.minutes
  from meeting_session m
  join snapshot_pitch x on x.seminar = m.seminar and x.status in ('accepted','closed')
  join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
  where m.id = p_session and m.kind = 'seminar' and pitch_session(x.id) = m.id
$$;

-- 通知、报错里的叫法：只换文字，其余照现行定义
create function pg_temp.say(p_fn text, variadic p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(('public.' || p_fn)::regprocedure); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 2 loop
    if position(p_pairs[i * 2 - 1] in d) = 0 then raise exception '%：没有找到「%」', p_fn, p_pairs[i * 2 - 1]; end if;
    d := replace(d, p_pairs[i * 2 - 1], p_pairs[i * 2]);
  end loop;
  execute d;
end $$;
select pg_temp.say('session_agenda_text(uuid)', $q$format('（%s %s 分钟）', a.fmt, a.minutes)$q$, $q$format('（%s）', a.fmt)$q$);
select pg_temp.say('decide_pitch(uuid, boolean, text, text)',
  '接收的形式只有口头报告和海报两种', '报告时长只有 5 分钟和 10 分钟两种', '（口头报告，%s 分钟）', '（%s 分钟）', '（海报，%s 分钟）', '（%s 分钟）');
select pg_temp.say('apply_submit(uuid, uuid)', '接收为口头报告、海报', '接收为 5 分钟或 10 分钟的报告');
select pg_temp.say('pitch_snapshot(uuid, text[])', '接收为口头报告、海报', '接收为 5 分钟或 10 分钟的报告');
select pg_temp.say('meeting_schedule_tick()', '（口头报告或海报）', '（5 分钟或 10 分钟）');
select pg_temp.say('session_cfp_text(uuid)', '接收为口头报告或海报', '接收为 5 分钟或 10 分钟的报告');
select pg_temp.say('set_seminar_organizers(text, uuid[])', '决定口头报告或海报', '决定报告 5 分钟还是 10 分钟');
select pg_temp.say('trg_person_roster()', '决定口头报告或海报', '决定报告 5 分钟还是 10 分钟');

-- ---------- 二、我想说 ----------
create table meeting_hand (
  event_id  uuid not null references attend_event(id) on delete cascade,
  user_id   uuid not null references app_user(id),
  raised_at timestamptz,                    -- 空着即不在队列里
  spoke     int not null default 0,         -- 这一场说过几次，只用来排先后
  primary key (event_id, user_id)
);
select seal('meeting_hand');

-- 本人排队、撤回。重复点的保留原来的先后；没说过就撤的不留记录
create function hand_set(p_event uuid, p_up boolean) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event for share;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  if coalesce(p_up, true) then
    insert into meeting_hand (event_id, user_id, raised_at) values (p_event, app_uid(), clock_timestamp())
    on conflict (event_id, user_id) do update set raised_at = coalesce(meeting_hand.raised_at, excluded.raised_at);
  else
    update meeting_hand set raised_at = null where event_id = p_event and user_id = app_uid();
    delete from meeting_hand where event_id = p_event and user_id = app_uid() and spoke = 0;
  end if;
end $$;

-- 开会的人：标说过了，或移出。已经不在队列里的（本人刚撤、别的组织者刚标过）不重复记
create function hand_mark(p_event uuid, p_user uuid, p_spoke boolean) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event for share;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if can_run_event(e.kind, e.seminar, e.recorded_by) is not true then raise exception '由开会的人标记' using errcode = '42501'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  update meeting_hand set raised_at = null, spoke = spoke + case when p_spoke then 1 else 0 end
  where event_id = p_event and user_id = p_user and raised_at is not null;
  delete from meeting_hand where event_id = p_event and user_id = p_user and raised_at is null and spoke = 0;
end $$;

-- 散会即删
create function trg_meeting_hand_clear() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from meeting_hand where event_id = new.id;
  return null;
end $$;
revoke all on function trg_meeting_hand_clear() from public;
create trigger meeting_hand_clear after update of ended_at on attend_event for each row when (new.ended_at is not null) execute function trg_meeting_hand_clear();

-- 位置和队列一次读回。主持人还没翻过页、已有人排队的也有一行（pos 为空）
create or replace view api.meeting_deck as
  select e.id as event_id, d.pos, coalesce(d.updated_at, e.started_at) as updated_at,
         (select coalesce(jsonb_agg(jsonb_build_object('id', h.user_id, 'name', u.name, 'mine', h.user_id = app_uid()) order by h.spoke > 0, h.raised_at, h.user_id), '[]')
          from meeting_hand h join app_user u on u.id = h.user_id where h.event_id = e.id and h.raised_at is not null) as hands
  from attend_event e left join meeting_deck d on d.event_id = e.id
  where app_role() is not null and (d.event_id is not null or exists (select 1 from meeting_hand h where h.event_id = e.id and h.raised_at is not null));

-- ---------- 三、主持人彩排（只读） ----------
create view api.meeting_rehearsal as
  select m.id, m.seminar, (select name from seminar where code = m.seminar) as seminar_name, m.held_on, m.starts_at, m.minutes,
         (select coalesce(jsonb_agg(a.pitch_id order by a.ord), '[]') from session_agenda(m.id) a where a.status = 'accepted') as pitch_ids,
         (select count(*)::int from snapshot_pitch x where x.seminar = m.seminar and x.status = 'pending' and pitch_session(x.id) = m.id) as pending
  from meeting_session m
  where app_role() is not null and m.kind = 'seminar' and m.status = 'scheduled' and can_run_meeting(m.kind, m.seminar);
grant select on api.meeting_rehearsal to app_api;

select expose('hand_set(uuid, boolean)', 'hand_mark(uuid, uuid, boolean)');
