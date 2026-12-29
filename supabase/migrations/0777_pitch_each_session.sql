-- 0777 报告申请按场次算（中心负责人 2026-12-29）：研讨会大多每周一场，一期里有两场；报告过一次的研究单元，下一场交不了报告申请。
--   原因：snapshot_pitch 唯一约束是（阶段稿、研讨会），一个研究单元一期只有一份阶段稿，所以一期里同一个研讨会只能申请一次；
--         阶段稿页提交遇到这个约束时什么也不说；对话框把交过的阶段稿去掉；本人任何一个研究单元交过，征稿入口就收起。
--   现行规则：
--   一、同一个研究单元，同一场只有一份报告申请（不论用哪一期的阶段稿、待定、已接收、未接收还是已办结）；另一场可以再申请一份，用同一份阶段稿也可以。
--       前一场的报告、提问、附件、发币记录都挂在前一份报告申请上，不动；新的一场是新的一条。
--   二、由唯一索引挡住，不只靠检查：snapshot_pitch.once_key 由触发器算出：
--         s:<场次>:<研究单元>   挂了场次的（记在某场会上的，按那场会所开的场次）
--         e:<会>:<研究单元>     记在一场没有排期的会上的
--         p:<阶段稿>:<研讨会>   还没挂场次的（待定、已接收）
--       以前留下的重复（并入本人稿件时可能有）只给其中一条，其余空着，照常办理，以后也不再占。
--       提交时另按「研究单元 + 研讨会」上锁，还没挂场次、靠推算的也算得准。
--   三、从阶段稿页提交（不指定场次）：挂到下一场还没开、没截止、本单元没申请过的；本期没有了的，挂下一期那一场（提前申请，0276）。
--       已有一份还没开的不再收，写明是哪一场；有排期但都不能申请的写明原因；一场都没有排的照旧先收下，等排期。
--   四、自动改挂（场次取消、未开，接收时原来那一场已过）跳过本单元已有报告申请的场次；几份都没挂场次的，依次各算一场，不会算到同一场。
--   五、没挂场次就决定不接收的，记下是哪一场，下一场可以再申请。
--   六、apply_done：本人能交的研究单元都申请过这一场，才算已提交。
--   没有改的：接收、开会、办结、发币、提问结清、推进统计都按报告（pitch）或按「有没有」计，一份阶段稿有两条报告也各算各的。
--   apply_submit、pitch_snapshot 以 0655 为底，文字按 0762；pitch_session 以 0750 为底；trg_session_pitches、pitch_to_meeting 以 0551 为底；其余见 0291、0276。可以重复执行。
-- 指南：已同步（web/src/guide.tsx、docs/manual）

-- ---------- 一、同一场只有一份 ----------
alter table snapshot_pitch add column if not exists once_key text;
comment on column snapshot_pitch.once_key is '同一个研究单元同一场只有一份报告申请：由触发器 pitch_once 填，见 0777';
-- 只改这一列的不写改动记录（回填时一条旧记录也不记）
create or replace trigger audit after insert or update or delete on snapshot_pitch for each row execute function trg_audit('once_key');

create or replace function pitch_once_key(x snapshot_pitch) returns text language plpgsql stable security definer set search_path = public as $$
declare unit uuid := (select project_id from snapshot where id = x.snapshot_id); sid uuid := x.session_id;
begin
  if x.meeting_id is not null then
    sid := (select m.id from meeting_session m where m.event_id = x.meeting_id);
    if sid is null then return 'e:' || x.meeting_id || ':' || unit; end if;
  end if;
  return case when sid is not null then 's:' || sid || ':' || unit
              when x.status in ('pending', 'accepted') then 'p:' || x.snapshot_id || ':' || x.seminar end;
end $$;

-- 名字排在 pitch_bind、pitch_meeting 之后：等它们定下场次再算
create or replace function trg_pitch_once() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := pitch_once_key(new);
begin
  if tg_op = 'UPDATE' then
    -- 本来就空着的（以前的重复），场次没变就还空着
    if old.once_key is null and k is not distinct from pitch_once_key(old) then new.once_key := null; return new; end if;
    -- 场次取消后几份都没有场次可挂、散会时都记在一场没有排期的会上：不能因此办不成，只给一份
    if k not like 's:%' and exists (select 1 from snapshot_pitch y where y.once_key = k and y.id <> new.id) then k := null; end if;
  end if;
  new.once_key := k;
  return new;
end $$;

update snapshot_pitch x set once_key = z.k
from (select id, k, row_number() over (partition by k order by array_position(array['closed', 'accepted', 'pending', 'declined'], status), id) as rn
      from (select y.id, y.status, pitch_once_key(y) as k from snapshot_pitch y) v where k is not null) z
where z.id = x.id and z.rn = 1 and x.once_key is null and not exists (select 1 from snapshot_pitch o where o.once_key = z.k);

create unique index if not exists snapshot_pitch_once on snapshot_pitch (once_key);
create index if not exists snapshot_pitch_snapshot on snapshot_pitch (snapshot_id, seminar);
alter table snapshot_pitch drop constraint if exists snapshot_pitch_snapshot_id_seminar_key;
create or replace trigger pitch_once before insert or update of status, session_id, meeting_id, snapshot_id, seminar on snapshot_pitch
  for each row execute function trg_pitch_once();

-- 先开了会、后来才挂上排期的：记在这场会上的报告跟着改按场次算
create or replace function trg_session_once() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update snapshot_pitch x set meeting_id = x.meeting_id
  where x.meeting_id = new.event_id and x.once_key like 'e:%' and not exists (select 1 from snapshot_pitch y where y.once_key = pitch_once_key(x));
  return null;
end $$;
create or replace trigger session_once after update of event_id on meeting_session for each row
  when (new.kind = 'seminar' and new.event_id is not null and new.event_id is distinct from old.event_id) execute function trg_session_once();

-- 提交时排队：同一个研究单元、同一个研讨会一次办一份
create or replace function pitch_lock(p_unit uuid, p_seminar text) returns void language sql volatile security definer set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('pitch:' || p_unit || ':' || p_seminar, 0))
$$;

-- ---------- 二、没挂场次的算哪一场 ----------
-- 这个研讨会这一期正开着的、没有就最早还没开的，跳过这个研究单元已有报告申请的；p_skip：再往后数几场
create or replace function pitch_free_session(p_seminar text, p_period date, p_unit uuid, p_skip int default 0) returns uuid
language sql stable security definer set search_path = public as $$
  select m.id from meeting_session m
  where m.kind = 'seminar' and m.seminar = p_seminar and token_period(m.held_on) = p_period and m.status in ('open', 'scheduled')
    and not exists (select 1 from snapshot_pitch y where y.once_key = 's:' || m.id || ':' || p_unit)
  order by (m.status = 'open') desc, m.starts_at, m.id offset p_skip limit 1
$$;

create or replace function pitch_session(p_pitch uuid) returns uuid language plpgsql stable security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; per date;
begin
  select * into x from snapshot_pitch where id = p_pitch;
  if x.meeting_id is not null then return (select m.id from meeting_session m where m.event_id = x.meeting_id); end if;
  if x.session_id is not null then return x.session_id; end if;
  if x.id is null or x.status not in ('pending', 'accepted') then return null; end if;
  select * into s from snapshot where id = x.snapshot_id;
  per := coalesce(x.target_period, s.period_start);
  -- 同一个研究单元有几份都没挂的，按阶段稿的先后各算一场
  return pitch_free_session(x.seminar, per, s.project_id, (select count(*)::int from snapshot_pitch y join snapshot t on t.id = y.snapshot_id
    where t.project_id = s.project_id and y.seminar = x.seminar and y.session_id is null and y.meeting_id is null and y.status in ('pending', 'accepted')
      and coalesce(y.target_period, t.period_start) = per and (t.seq, y.id) < (s.seq, x.id)));
end $$;

create or replace function trg_pitch_bind() returns trigger language plpgsql security definer set search_path = public as $$
declare s snapshot; per date;
begin
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status is distinct from 'accepted') and new.meeting_id is null
     and (new.session_id is null or not exists (select 1 from meeting_session m where m.id = new.session_id and m.status in ('open','scheduled'))) then
    select * into s from snapshot where id = new.snapshot_id;
    per := coalesce(new.target_period, s.period_start);
    new.session_id := coalesce(case when tg_op = 'UPDATE' and new.session_id is null then pitch_session(new.id) end, pitch_free_session(new.seminar, per, s.project_id));
    if new.session_id is null then new.meeting_id := pitch_open_event(new.seminar, per); end if;
  -- 没挂场次就决定不接收的，记下是哪一场
  elsif tg_op = 'UPDATE' and new.status = 'declined' and old.status is distinct from 'declined' and new.meeting_id is null and new.session_id is null then
    new.session_id := pitch_session(new.id);
  end if;
  return new;
end $$;

create or replace function trg_pitch_meeting() returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid; s snapshot; per date;
begin
  if new.status = 'closed' and old.status is distinct from 'closed' and new.meeting_id is null then
    select * into s from snapshot where id = new.snapshot_id;
    per := coalesce(new.target_period, s.period_start);
    sid := coalesce(new.session_id, pitch_session(new.id), pitch_free_session(new.seminar, per, s.project_id));
    new.session_id := sid;
    new.meeting_id := case when sid is not null then (select m.event_id from meeting_session m where m.id = sid) else pitch_open_event(new.seminar, per) end;
  end if;
  return new;
end $$;

-- 场次取消、未开：改挂同一研讨会本期起的下一场，跳过本单元已有报告申请的
create or replace function trg_session_pitches() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; nx meeting_session;
begin
  if old.kind = 'seminar' and old.status = 'scheduled' and new.status in ('cancelled','missed') and new.cal_gone_at is null then
    for r in select x.id, x.status, x.seminar, s.project_id, coalesce(x.target_period, s.period_start) as per, s.submitted_by,
                    (select name from project where id = s.project_id) as pname
             from snapshot_pitch x join snapshot s on s.id = x.snapshot_id
             where x.session_id = old.id and x.meeting_id is null and x.status in ('pending','accepted') for update of x loop
      -- 同一研讨会、本期起的下一场（不含正在取消的这一场）
      select m.* into nx from meeting_session m
      where m.kind = 'seminar' and m.seminar = r.seminar and m.id <> old.id and m.status in ('open','scheduled')
        and token_period(m.held_on) >= r.per
        and not exists (select 1 from snapshot_pitch y where y.once_key = 's:' || m.id || ':' || r.project_id)
      order by m.held_on, m.starts_at nulls last, m.id limit 1;
      if nx.id is not null then
        update snapshot_pitch set session_id = nx.id, target_period = token_period(nx.held_on) where id = r.id;
        perform emit_event('pitch', r.id, 'rescheduled', r.status, r.status, jsonb_build_object('session', old.id, 'to_session', nx.id, 'held_on', nx.held_on));
        perform notify_sys(r.submitted_by, format('研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s，已改挂到 %s 那一场；不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end, to_char(nx.held_on, 'MM-DD')));
      else
        update snapshot_pitch set session_id = null where id = r.id;
        perform emit_event('pitch', r.id, 'unscheduled', r.status, r.status, jsonb_build_object('session', old.id));
        perform notify_sys(r.submitted_by, format('研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s；%s，排出后自动挂上，不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end,
          case when exists (select 1 from meeting_session m where m.kind = 'seminar' and m.seminar = r.seminar and m.id <> old.id and m.status in ('open','scheduled') and token_period(m.held_on) >= r.per)
               then '已排的场次这个研究单元都申请过，还没有排出新的一场' else '还没有排出下一场' end));
      end if;
    end loop;
  end if;
  return new;
end $$;

-- 组织者把报告加入本场：本场已有这个研究单元的一份时不再加
create or replace function pitch_to_meeting(p_pitch uuid, p_event uuid, p_format text default 'oral') returns void
language plpgsql security definer set search_path = public as $$
declare e attend_event; x snapshot_pitch; s snapshot; sid uuid;
begin
  select * into e from attend_event where id = p_event;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if not is_organizer(e.seminar) then raise exception '由该研讨会的组织者加入' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found or x.seminar <> e.seminar then raise exception '这份报告申请不是这个研讨会的'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if coalesce(x.target_period, s.period_start) <> token_period(e.held_on) then raise exception '只能加入本场那一期的报告申请'; end if;
  if x.status = 'declined' then raise exception '未接收的报告申请不能加入，请先到「迭代」页撤回不接收'; end if;
  if x.status = 'accepted' and x.id in (select meeting_pitch_ids(p_event)) then raise exception '这份已在本场'; end if;
  if x.status = 'closed' and exists (select 1 from query where resolved_pitch = x.id) then
    raise exception '这份办结时已结算了上期的质疑，不能恢复'; end if;
  sid := (select m.id from meeting_session m where m.event_id = e.id);
  if exists (select 1 from snapshot_pitch y where y.id <> x.id and y.once_key = coalesce('s:' || sid, 'e:' || e.id) || ':' || s.project_id) then
    raise exception '这个研究单元在本场已有一份报告申请，请直接处理那一份'; end if;
  if x.status = 'pending' then perform decide_pitch(x.id, true, null, coalesce(p_format, 'oral')); end if;
  update snapshot_pitch set status = 'accepted', closed_by = null, closed_at = null, meeting_id = e.id, session_id = coalesce(sid, session_id) where id = x.id;
  -- 办结后又挂回、或挂到别的场次，都只经这里：记事件，由 r_on_pitch_reopened 告诉提交人
  perform emit_event('pitch', x.id, case when x.status = 'closed' then 'reopened' else 'attached' end, x.status, 'accepted',
    jsonb_build_object('meeting', e.id, 'held_on', e.held_on, 'unit', s.project_id));
end $$;

-- ---------- 三、提交 ----------
create or replace function apply_submit(p_session uuid, p_snapshot uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare m meeting_session; why text; v uuid; s snapshot; p project; sp date; sm seminar; dup uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session and kind = 'seminar';
  if not found then raise exception '这一场不存在'; end if;
  why := apply_closed(m.id);
  if why is not null then raise exception '%', why; end if;
  if not apply_mine(app_uid(), p_snapshot) then raise exception '只有研究单元的负责人和名单里的人、或本人稿件的本人可以提交' using errcode = '42501'; end if;
  select * into s from snapshot where id = p_snapshot;
  select * into p from project where id = s.project_id;
  select * into sm from seminar where code = m.seminar;
  sp := token_period(m.held_on);
  -- 同一个研究单元这一场只申请一次，不论用哪一期的阶段稿；另一场另算
  perform pitch_lock(p.id, m.seminar);
  select x.snapshot_id into dup from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id
    where x.seminar = m.seminar and s2.project_id = s.project_id and pitch_session(x.id) = m.id order by (x.snapshot_id = s.id) desc limit 1;
  if dup = s.id then raise exception '这份阶段稿已经提交过这一场的报告申请，同一场只能提交一次'; end if;
  if dup is not null then raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  -- 本场那一期的阶段稿，或上一期的（提前申请，0276）
  if s.period_start not in (sp, sp - 14) then raise exception '只能用本场那一期或上一期的阶段稿'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id) values (s.id, m.seminar, case when s.period_start <> sp then sp end, m.id) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请（%s 那一场%s），请决定不接收，或接收为 5 分钟或 10 分钟的报告',
    p.name, s.seq, sm.name, bj_at(m.starts_at), case when s.period_start <> sp then '，用上一期的阶段稿提前申请' else '' end));
  return v;
end $$;

create or replace function pitch_snapshot(p_snapshot uuid, p_seminars text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; c text; n int := 0; sm seminar; m meeting_session; x record; why text;
begin
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (p.owner_id = app_uid() or is_on_project(p.id)) then raise exception '只有研究单元的负责人和名单里的人可以提交' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能提交本期的阶段稿'; end if;
  if coalesce(array_length(p_seminars, 1), 0) = 0 then raise exception '请选择研讨会'; end if;
  foreach c in array array(select distinct z from unnest(p_seminars) z order by z) loop
    select * into sm from seminar where code = c;
    if not found then raise exception '研讨会不存在'; end if;
    perform pitch_lock(p.id, c);
    -- 下一场能申请的：还没开、没截止、本单元没申请过；先本期，再下一期（提前申请）
    select k.* into m from meeting_session k
    where k.kind = 'seminar' and k.seminar = c and k.status = 'scheduled' and token_period(k.held_on) in (s.period_start, s.period_start + 14) and apply_closed(k.id) is null
      and not exists (select 1 from snapshot_pitch y join snapshot t on t.id = y.snapshot_id where y.seminar = c and t.project_id = p.id and pitch_session(y.id) = k.id)
    order by k.starts_at, k.id limit 1;
    -- 本单元已有一份、那一场还没开完的（待定或已接收）：不重复。那一场在能申请的这一场之后一期的，不算
    -- 场次状态按「还没开完」判断：将来加了新的中间状态也算还没开完，不会静默放行（0655）
    select y.status, y.snapshot_id, k.starts_at, k.id as sid into x
    from snapshot_pitch y join snapshot t on t.id = y.snapshot_id left join meeting_session k on k.id = pitch_session(y.id)
    where y.seminar = c and t.project_id = p.id and y.status in ('pending', 'accepted')
      and case when k.id is not null then k.status not in ('done', 'missed', 'cancelled') and token_period(k.held_on) >= s.period_start and (m.id is null or token_period(k.held_on) <= token_period(m.held_on))
               else m.id is null and y.meeting_id is null and y.snapshot_id = s.id end
    order by k.starts_at nulls last limit 1;
    if found then
      if x.sid is null then raise exception '「%」主题研讨会已有这份阶段稿的报告申请，等排出场次自动挂上，不用重复提交', sm.name; end if;
      if x.snapshot_id <> s.id then
        raise exception '「%」主题研讨会已经用这份稿件另一期的阶段稿提前申请过（% 那一场），不用重复提交；要申请别的场次，在那一场的征稿里提交', sm.name, bj_at(x.starts_at); end if;
      raise exception '「%」主题研讨会已有一份还没开的报告申请（% 那一场，%），不用重复提交；要申请别的场次，在那一场的征稿里提交', sm.name, bj_at(x.starts_at),
        case x.status when 'accepted' then '已接收' else '待组织者决定' end;
    end if;
    -- 排了场次、但一场都不能申请的：写明原因
    if m.id is null then
      select string_agg(format('%s 那一场%s', bj_at(k.starts_at), coalesce(replace(apply_closed(k.id), '本场', ''), '已经申请过')), '；' order by k.starts_at) into why
      from meeting_session k where k.kind = 'seminar' and k.seminar = c and k.status = 'scheduled' and token_period(k.held_on) in (s.period_start, s.period_start + 14);
      if why is not null then raise exception '「%」主题研讨会现在没有可以申请的场次：%', sm.name, why; end if;
    end if;
    insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id)
    values (s.id, c, case when token_period(m.held_on) <> s.period_start then token_period(m.held_on) end, m.id);
    n := n + 1;
    perform notify_seminar(c, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为 5 分钟或 10 分钟的报告',
      p.name, s.seq, sm.name, case when m.id is not null then format('（%s 那一场）', bj_at(m.starts_at)) else '' end));
  end loop;
  return n;
end $$;

-- 决定的通知写明是哪一场；未接收的可以申请下一场
create or replace function decide_pitch(p_pitch uuid, p_accept boolean, p_note text default null, p_format text default 'oral') returns void
language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; sm seminar; nt text := nullif(btrim(coalesce(p_note, '')), ''); fm text := coalesce(p_format, 'oral'); fl text; wh text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者决定' using errcode = '42501'; end if;
  if x.status <> 'pending' then raise exception '这份提交已处理'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if coalesce(x.target_period, s.period_start) < token_period(app_today()) then raise exception '往期的提交不再处理'; end if;   -- 提前申请的按本场那一期（0276）
  if p_accept and fm not in ('oral','poster') then raise exception '报告时长只有 5 分钟和 10 分钟两种'; end if;
  select * into p from project where id = s.project_id; select * into sm from seminar where code = x.seminar;
  update snapshot_pitch set status = case when p_accept then 'accepted' else 'declined' end, note = nt, decided_by = app_uid(), decided_at = now(),
    format = case when p_accept then fm end, minutes = case when p_accept then case fm when 'oral' then sm.oral_minutes else sm.poster_minutes end end where id = p_pitch
    returning * into x;
  wh := coalesce((select '，' || to_char(m.held_on, 'MM-DD') || ' 那一场' from meeting_session m where m.id = x.session_id), '');
  fl := case when p_accept then case fm when 'oral' then format('（%s 分钟）', sm.oral_minutes) else format('（%s 分钟）', sm.poster_minutes) end else '' end;
  perform notify_user(s.submitted_by, format('阶段稿%s：研究单元「%s」的第 %s 次阶段稿%s「%s」主题研讨会讨论%s', case when p_accept then '已接收' else '未接收' end,
    p.name, s.seq, case when p_accept then '已由' else '未被' end, sm.name, fl || wh || case when nt is null then '' else '。说明：' || nt end));
  if p.owner_id is distinct from s.submitted_by then
    perform notify_user(p.owner_id, format('阶段稿%s：研究单元「%s」的第 %s 次阶段稿，「%s」主题研讨会%s%s', case when p_accept then '已接收' else '未接收' end, p.name, s.seq, sm.name,
      case when p_accept then '接收讨论' else '未接收，可以申请下一场' end, wh));
  end if;
end $$;

-- ---------- 四、入口和对话框 ----------
-- 这一场本人不用再交了：交过，而且本人能交的研究单元都交了
create or replace function apply_done(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  with had as (select s.project_id from meeting_session m join snapshot_pitch x on x.seminar = m.seminar join snapshot s on s.id = x.snapshot_id
               where m.id = p_session and apply_mine(p_user, s.id) and pitch_session(x.id) = m.id)
  select exists (select 1 from had) and not exists (
    select 1 from project p where p.layer = 'paper' and p.active and not p.proposed
      and (p.owner_id = p_user or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = p_user and pm.left_on is null))
      and p.id not in (select project_id from had))
$$;

create or replace function apply_info(p_seminar text, p_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sm seminar; m meeting_session; nx meeting_session; why text; per date := token_period(app_today()); u uuid := app_uid(); sp date;
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into sm from seminar where code = p_seminar;
  if not found then raise exception '研讨会不存在'; end if;
  if p_session is not null then
    select * into m from meeting_session where id = p_session and kind = 'seminar' and seminar = p_seminar;
    if not found then raise exception '这一场不是这个研讨会的'; end if;
  else
    select * into m from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and starts_at > app_now() order by (cfp_until > app_now()) desc, starts_at limit 1;
  end if;
  why := apply_closed(m.id);
  sp := coalesce(token_period(m.held_on), per);   -- 本场那一期；可以用这一期或上一期的阶段稿（0276：提前申请）
  if why is not null then
    select * into nx from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and cfp_until > app_now()
      and (m.id is null or (starts_at > m.starts_at and id <> m.id)) order by starts_at limit 1;
  end if;
  return jsonb_build_object(
    'seminar', jsonb_build_object('code', sm.code, 'name', sm.name),
    'session', case when m.id is not null then jsonb_build_object('id', m.id, 'starts_at', bj_at(m.starts_at), 'cfp_until', bj_at(m.cfp_until), 'period', to_char(sp, 'MM-DD')) end,
    'closed', why,
    'next', case when nx.id is not null then jsonb_build_object('id', nx.id, 'starts_at', bj_at(nx.starts_at), 'cfp_until', bj_at(nx.cfp_until), 'url', apply_url(nx.id)) end,
    -- 能拿来申请的阶段稿：本场那一期的，或上一期的（提前申请）。都按这一场判断：
    -- applied：这份阶段稿已申请这一场（状态）；early：同一研究单元的另一期阶段稿已申请这一场。两样都没有的可以选
    -- others：这份阶段稿申请过这个研讨会的别的场次（哪一场、状态），只作说明，不影响选
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'unit',
        'period', case when s.period_start = per then '本期阶段稿' else '上一期阶段稿' end || '（' || to_char(s.period_start, 'MM-DD') || ' 起一期）',
        'early', exists (select 1 from snapshot_pitch x2 join snapshot s2 on s2.id = x2.snapshot_id where x2.seminar = p_seminar and s2.id <> s.id and s2.project_id = s.project_id
                          and m.id is not null and pitch_session(x2.id) = m.id),
        'label', p.name, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar and pitch_session(x.id) = m.id limit 1),
        'others', coalesce((select jsonb_agg(jsonb_build_object('at', coalesce(bj_at(k.starts_at), to_char(e.held_on, 'MM-DD')), 'status', x.status) order by coalesce(k.held_on, e.held_on))
                   from snapshot_pitch x left join meeting_session k on k.id = pitch_session(x.id) left join attend_event e on e.id = x.meeting_id
                   where x.snapshot_id = s.id and x.seminar = p_seminar and k.id is distinct from m.id), '[]')) order by s.period_start desc, p.code)
      from snapshot s join project p on p.id = s.project_id where s.period_start in (sp, sp - 14) and s.period_start <= per and apply_mine(u, s.id)), '[]'),
    -- 本期还没交阶段稿、本人可以替它交的研究单元（当场提交用），附名单
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'roster', (select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name) from app_user a
                   where a.id = p.owner_id or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = a.id and pm.left_on is null))) order by p.code)
      from project p where p.layer = 'paper' and p.active and not p.proposed
        and (p.owner_id = u or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = u and pm.left_on is null))
        and not exists (select 1 from snapshot s where s.project_id = p.id and s.period_start = per)), '[]'),
    -- 本人稿件已并入研究单元（0304）：不再列可挂的课题，键留给旧页面
    'topics', '[]'::jsonb);
end $$;

-- 一份阶段稿可以有几条报告申请：末尾加开会那天（还没挂场次的为空），页面用来区分
create or replace view api.snapshot_pitch as
  SELECT x.id,
    x.snapshot_id,
    s.project_id,
    p.code AS project_code,
    p.name AS project_name,
    s.seq,
    s.period_start,
    s.link,
    x.seminar,
    sm.name AS seminar_name,
    x.status,
    x.note,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = x.decided_by) AS decided_by_name,
    x.decided_at,
    x.closed_at,
    is_organizer(x.seminar) AS can_run,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.pitch_id = x.id AND q.status <> 'again'::text) AS new_queries,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.pitch_id = x.id AND q.status = 'again'::text) AS again_queries,
    ( SELECT count(*)::integer AS count
           FROM query q
          WHERE q.resolved_pitch = x.id) AS resolved,
    s.person_id,
    ( SELECT app_user.name
           FROM app_user
          WHERE app_user.id = s.person_id) AS person_name,
    s.title,
    x.format,
    x.minutes,
    x.card_round,
    ( SELECT count(*)::integer AS count
           FROM query_draft d
          WHERE d.pitch_id = x.id AND d.status = 'pending'::text AND is_organizer(x.seminar)) AS pending_drafts,
    ( SELECT count(DISTINCT d.author_id)::integer AS count
           FROM query_draft d
          WHERE d.pitch_id = x.id AND d.source = 'card'::text) AS card_authors,
    x.target_period,
    COALESCE(x.target_period, s.period_start) AS meet_period,
    COALESCE(( SELECT e.held_on FROM attend_event e WHERE e.id = x.meeting_id), ( SELECT m.held_on FROM meeting_session m WHERE m.id = x.session_id)) AS session_on
   FROM snapshot_pitch x
     JOIN snapshot s ON s.id = x.snapshot_id
     JOIN project p ON p.id = s.project_id
     JOIN seminar sm ON sm.code = x.seminar
  WHERE app_role() IS NOT NULL;

