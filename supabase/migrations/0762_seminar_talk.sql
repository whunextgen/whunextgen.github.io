-- 0762 研讨会改为当场讨论（中心负责人 2026-12-28）：上一场报告人讲完，大家只写了提问，没有人当场回答。
--   一、报告只有 5 分钟、10 分钟两种（原来的海报、口头报告；内部编码 poster、oral 不变，记币不变）。组织者不能再设别的时长。
--       以前的报告按当时记下的时长照样显示，不改。
--   二、点到：主持人把到场的每个人在一场里点到一次。人数分摊到还没讨论完的各份报告（按时长加权，10 分钟约为 5 分钟的两倍），
--       有人晚到、加了报告、办结了一份，随读随算。不算主持人自己（正在翻页的人）；报告人不在自己那份上点，没有别的报告了的视为讲过即可。
--       「我想说」排队的排在最前，请他说了就算点到；点到以后还可以再排。谁还没点到只给能开会的人看，其他人只看到人数和队列。
--       只在会上用：散会即删，不写改动记录，不和签到、代币、任务挂钩。
--       0111 的 speak_turn 不合用：按「报告 + 人」一条、提一条质疑自动记一条、长期保留，还会挡住撤回接收；所以另建一张按「会 + 人」的。
--       点到和队列随会议幻灯的位置一起读（api.meeting_deck 末尾加 hands、calls），不另加请求。
--   三、主持人彩排：api.meeting_rehearsal 只读，按排期取，开会以前就能用；只有能开这场会的人看得到。人数按上一场的签到预计。
-- 指南：已同步（web/src/guide.tsx、docs/manual）

-- ---------- 一、只有 5 分钟、10 分钟 ----------
update seminar set oral_minutes = 10, poster_minutes = 5 where (oral_minutes, poster_minutes) is distinct from (10, 5);
alter table seminar drop constraint if exists seminar_two_lengths;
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
create or replace function pg_temp.say(p_fn text, variadic p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(('public.' || p_fn)::regprocedure); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 2 loop
    if position(p_pairs[i * 2 - 1] in d) = 0 then
      continue when position(p_pairs[i * 2] in d) > 0;   -- 已经换过
      raise exception '%：没有找到「%」', p_fn, p_pairs[i * 2 - 1];
    end if;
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

-- ---------- 二、点到与「我想说」 ----------
create table if not exists meeting_hand (
  event_id     uuid not null references attend_event(id) on delete cascade,
  user_id      uuid not null references app_user(id),
  raised_at    timestamptz,                    -- 空着即不在队列里
  called_at    timestamptz,                    -- 这一场点到了（一场一次）
  called_pitch uuid references snapshot_pitch(id) on delete set null,
  was_raised   timestamptz,                    -- 点到时原来的排队时间，撤销时放回去
  primary key (event_id, user_id)
);
select seal('meeting_hand');

-- 主持人：正在翻页的人；还没翻过页的取开会的人
create or replace function meeting_host(p_event uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select updated_by from meeting_deck where event_id = p_event), (select recorded_by from attend_event where id = p_event))
$$;
-- 要点到的人数：签到的，不算主持人
create or replace function meeting_callable(p_event uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from attend where event_id = p_event and status = 'present' and user_id is distinct from meeting_host(p_event)
$$;
-- 把 p_pool 个人依次分给各份报告：每份 = 剩下的人 × 这份的时长 / 剩下的总时长，进一。已经多点了的（p_done）从后面的里扣
create or replace function call_split(p_pool int, p_minutes int[], p_done int[] default null) returns int[] language plpgsql immutable set search_path = public as $$
declare pool int := greatest(coalesce(p_pool, 0), 0); w int := (select sum(x) from unnest(p_minutes) x); n int; r int[] := '{}';
begin
  for i in 1 .. coalesce(array_length(p_minutes, 1), 0) loop
    n := case when w > 0 then ceil(pool * p_minutes[i]::numeric / w) else 0 end;
    r := r || n; w := w - p_minutes[i];
    pool := greatest(pool - greatest(n, coalesce(p_done[i], 0)), 0);
  end loop;
  return r;
end $$;

-- 这一场点到的情况。人数所有人看得到；还没点到、已点到的名单只给能开这场会的人
create or replace function meeting_calls(p_event uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e attend_event; host uuid; runs boolean; ids uuid[]; mins int[]; done int[]; need int[]; n_left int; shares jsonb := '[]'; waiting jsonb; called jsonb; elig int;
begin
  if app_role() is null then return null; end if;
  select * into e from attend_event where id = p_event;
  if not found or e.kind <> 'seminar' or e.ended_at is not null then return null; end if;
  host := meeting_host(p_event); runs := can_run_event(e.kind, e.seminar, e.recorded_by) is true;
  select array_agg(x.id order by o), array_agg(x.m order by o), array_agg((select count(*)::int from meeting_hand h where h.event_id = p_event and h.called_pitch = x.id) order by o) into ids, mins, done
  from (select x.id, coalesce(x.minutes, case x.format when 'oral' then 10 else 5 end) as m, row_number() over (order by case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id) as o
        from snapshot_pitch x where x.id in (select meeting_pitch_ids(p_event)) and x.status = 'accepted') x;
  ids := coalesce(ids, '{}');
  -- 还没点到的：签到了、不是主持人；报告人除非还有别人的报告，否则讲过即可。own：这一场里他自己的报告
  with own as (
    select sa.user_id, jsonb_agg(x.id) as pitches, array_agg(x.id) as arr from snapshot_pitch x join snapshot_author sa on sa.snapshot_id = x.snapshot_id
    where x.id in (select meeting_pitch_ids(p_event)) and x.status in ('accepted','closed') group by sa.user_id
  ), w as (
    select a.user_id, u.name, h.raised_at, coalesce(own.pitches, '[]') as own
    from attend a join app_user u on u.id = a.user_id left join own on own.user_id = a.user_id left join meeting_hand h on h.event_id = p_event and h.user_id = a.user_id
    where a.event_id = p_event and a.status = 'present' and a.user_id is distinct from host and h.called_at is null
      and (own.arr is null or exists (select 1 from unnest(ids) i where i <> all (own.arr)))
  )
  select count(*)::int, coalesce(jsonb_agg(jsonb_build_object('id', w.user_id, 'name', w.name, 'own', w.own) order by w.raised_at nulls last, w.name, w.user_id), '[]') into n_left, waiting from w;
  need := call_split(n_left + coalesce((select sum(d) from unnest(done) d), 0)::int, mins, done);
  for i in 1 .. coalesce(array_length(ids, 1), 0) loop
    select count(*) into elig from jsonb_array_elements(waiting) x where not x->'own' ? ids[i]::text;
    shares := shares || jsonb_build_object('pitch', ids[i], 'done', done[i], 'need', least(need[i], done[i] + elig));
  end loop;
  if runs then
    select coalesce(jsonb_agg(jsonb_build_object('id', h.user_id, 'name', u.name, 'pitch', h.called_pitch) order by h.called_at, h.user_id), '[]') into called
    from meeting_hand h join app_user u on u.id = h.user_id where h.event_id = p_event and h.called_at is not null;
  end if;
  return jsonb_build_object('signed', (select count(*) from attend where event_id = p_event and status = 'present'), 'left', n_left, 'shares', shares,
    'waiting', case when runs then waiting end, 'called', called);
end $$;

-- 本人排队、撤回。重复点的保留原来的先后
create or replace function hand_set(p_event uuid, p_up boolean) returns void language plpgsql security definer set search_path = public as $$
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
    update meeting_hand set raised_at = null, was_raised = null where event_id = p_event and user_id = app_uid();
    delete from meeting_hand where event_id = p_event and user_id = app_uid() and called_at is null;
  end if;
end $$;

-- 开会的人：把排队的移出，不算点到
create or replace function hand_drop(p_event uuid, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event for share;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if can_run_event(e.kind, e.seminar, e.recorded_by) is not true then raise exception '由开会的人标记' using errcode = '42501'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  update meeting_hand set raised_at = null where event_id = p_event and user_id = p_user;
  delete from meeting_hand where event_id = p_event and user_id = p_user and called_at is null;
end $$;

-- 开会的人：标已点到、撤销。一场只记一次，记过的只把他从队列里去掉；主持人自己、报告人在自己那份上说的，也只去掉排队
create or replace function call_mark(p_event uuid, p_user uuid, p_pitch uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event for share;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if can_run_event(e.kind, e.seminar, e.recorded_by) is not true then raise exception '由开会的人标记' using errcode = '42501'; end if;
  if e.ended_at is not null then raise exception '已经散会'; end if;
  if not coalesce(p_on, true) then
    update meeting_hand set raised_at = coalesce(raised_at, was_raised), was_raised = null, called_at = null, called_pitch = null where event_id = p_event and user_id = p_user and called_at is not null;
    delete from meeting_hand where event_id = p_event and user_id = p_user and called_at is null and raised_at is null;
    return;
  end if;
  if not exists (select 1 from snapshot_pitch x where x.id = p_pitch and x.status in ('accepted','closed') and x.id in (select meeting_pitch_ids(p_event))) then raise exception '这份报告不在本场议程里'; end if;
  if not exists (select 1 from attend where event_id = p_event and user_id = p_user and status = 'present')
     and not exists (select 1 from meeting_hand where event_id = p_event and user_id = p_user) then raise exception '这位还没有签到'; end if;
  if p_user = meeting_host(p_event) or exists (select 1 from snapshot_pitch x join snapshot_author sa on sa.snapshot_id = x.snapshot_id where x.id = p_pitch and sa.user_id = p_user) then
    if not exists (select 1 from meeting_hand where event_id = p_event and user_id = p_user and raised_at is not null) then raise exception '主持人不用点；报告人不在自己的报告上点'; end if;
    update meeting_hand set raised_at = null where event_id = p_event and user_id = p_user;
    delete from meeting_hand where event_id = p_event and user_id = p_user and called_at is null;
    return;
  end if;
  insert into meeting_hand as h (event_id, user_id, called_at, called_pitch) values (p_event, p_user, clock_timestamp(), p_pitch)
  on conflict (event_id, user_id) do update set raised_at = null,
    was_raised = case when h.called_at is null then h.raised_at else h.was_raised end,
    called_pitch = case when h.called_at is null then excluded.called_pitch else h.called_pitch end,
    called_at = coalesce(h.called_at, excluded.called_at);
end $$;

-- 散会即删
create or replace function trg_meeting_hand_clear() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from meeting_hand where event_id = new.id;
  return null;
end $$;
revoke all on function trg_meeting_hand_clear() from public;
drop trigger if exists meeting_hand_clear on attend_event;
create trigger meeting_hand_clear after update of ended_at on attend_event for each row when (new.ended_at is not null) execute function trg_meeting_hand_clear();

select expose('hand_set(uuid, boolean)', 'hand_drop(uuid, uuid)', 'call_mark(uuid, uuid, uuid, boolean)', 'meeting_calls(uuid)', 'meeting_callable(uuid)', 'call_split(int, int[], int[])');
revoke all on function meeting_host(uuid) from public;

-- 位置、队列、点到一次读回。主持人还没翻过页、已有人排队的也有一行（pos 为空）
create or replace view api.meeting_deck as
  select e.id as event_id, d.pos, coalesce(d.updated_at, e.started_at) as updated_at,
         (select coalesce(jsonb_agg(jsonb_build_object('id', h.user_id, 'name', u.name, 'mine', h.user_id = app_uid(), 'again', h.called_at is not null) order by h.called_at is not null, h.raised_at, h.user_id), '[]')
          from meeting_hand h join app_user u on u.id = h.user_id where h.event_id = e.id and h.raised_at is not null) as hands,
         meeting_calls(e.id) as calls
  from attend_event e left join meeting_deck d on d.event_id = e.id
  where app_role() is not null and (d.event_id is not null or exists (select 1 from meeting_hand h where h.event_id = e.id and h.raised_at is not null));

-- ---------- 三、主持人彩排（只读） ----------
-- expected：同一研讨会上一场要点到的人数（没有上一场的为空）；split：按它分给各份，和 pitch_ids 同序
create or replace view api.meeting_rehearsal as
  select r.*, call_split(r.expected, r.mins) as split from (
    select m.id, m.seminar, (select name from seminar where code = m.seminar) as seminar_name, m.held_on, m.starts_at, m.minutes,
           (select coalesce(jsonb_agg(a.pitch_id order by a.ord), '[]') from session_agenda(m.id) a where a.status = 'accepted') as pitch_ids,
           (select count(*)::int from snapshot_pitch x where x.seminar = m.seminar and x.status = 'pending' and pitch_session(x.id) = m.id) as pending,
           (select meeting_callable(e.id) from attend_event e where e.kind = 'seminar' and e.seminar = m.seminar and e.ended_at is not null and e.held_on <= m.held_on order by e.held_on desc, e.ended_at desc limit 1) as expected,
           (select array_agg(coalesce(a.minutes, 5) order by a.ord) from session_agenda(m.id) a where a.status = 'accepted') as mins
    from meeting_session m
    where app_role() is not null and m.kind = 'seminar' and m.status = 'scheduled' and can_run_meeting(m.kind, m.seminar)) r;
grant select on api.meeting_rehearsal to app_api;
