-- 签到码找不到（#203）；快照可以撤回（#204）（0271）。叫法的统一等术语表定了，由 scripts/terms-sql.mjs 按 web/src/terms.json 另出一个迁移
--   一、开会（手动或到点自动）时私信开会的人和该研讨会的组织者：先在飞书会议里共享正则的会议现场页，第一页就是签到码。每场一次；通知里一律不放签到码。
--   二、群里的签到通知写明签到码在哪：会上共享屏幕的第一页。
--   四、在会场自动签到：开着会议现场页（页面可见）累计满 10 分钟（live_signin_minutes，中心负责人可改），自动签到，与输入签到码一样记出勤、计名义币，来源记为 page。
--       计时在服务端：页面每 30 秒报一次「看着」，两次之间的间隔计入、每段至多 60 秒；页面隐藏或关掉即暂停；只在会开着时计。签到码和飞书会议自动签到照旧。
--   三、撤回快照：本期的、还没被研讨会接收、也没人审阅过的，可以撤回；待定和未接收的投稿一并撤回，告诉该研讨会的组织者。

-- ---------- 四（先建，下面的文字要用）、在会场自动签到 ----------
insert into path_param (key, value) values ('live_signin_minutes', '10') on conflict (key) do nothing;
create function live_signin_minutes() returns int language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from path_param where key = 'live_signin_minutes'), 10)
$$;
create function set_live_signin_minutes(p_minutes int) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  if p_minutes is null or p_minutes not between 1 and 120 then raise exception '须为 1 到 120 分钟'; end if;
  update path_param set value = to_jsonb(p_minutes) where key = 'live_signin_minutes';
end $$;
-- 签到从哪来：code 签到码（含原来的），page 开着会议现场页，meeting 飞书或 Zoom 会议名单，manual 补登
alter table attend add column source text check (source is null or source in ('code','page','meeting','manual'));
create table live_presence (
  event_id   uuid not null references attend_event(id) on delete cascade,
  user_id    uuid not null references app_user(id),
  seconds    numeric not null default 0,
  last_at    timestamptz,                      -- 上一次「看着」的时间；隐藏、关掉后为空，回来时重新起算
  signed_at  timestamptz,
  primary key (event_id, user_id)
);
select seal('live_presence');
-- 心跳：页面可见时每 30 秒一次，隐藏时报一次 p_visible = false。时长只按服务端时间算，每段至多 60 秒
create function live_heartbeat(p_event uuid, p_visible boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare e attend_event; r live_presence; need int := live_signin_minutes() * 60; t timestamptz := app_now(); add numeric := 0; present boolean;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  present := exists (select 1 from attend where event_id = e.id and user_id = app_uid() and status = 'present');
  insert into live_presence (event_id, user_id) values (e.id, app_uid()) on conflict do nothing;
  select * into r from live_presence where event_id = e.id and user_id = app_uid() for update;
  if e.ended_at is not null or e.started_at is null then          -- 会没开或已散会：不计
    update live_presence set last_at = null where event_id = e.id and user_id = app_uid();
    return jsonb_build_object('open', false, 'seconds', r.seconds, 'need', need, 'signed', present);
  end if;
  if coalesce(p_visible, false) then
    if r.last_at is not null and t > r.last_at then add := least(extract(epoch from t - r.last_at), 60); end if;
    update live_presence set seconds = seconds + add, last_at = t where event_id = e.id and user_id = app_uid() returning * into r;
  else
    update live_presence set last_at = null where event_id = e.id and user_id = app_uid() returning * into r;
  end if;
  if not present and r.seconds >= need then
    insert into attend (event_id, user_id, status, source) values (e.id, app_uid(), 'present', 'page')
    on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = 'page';
    update live_presence set signed_at = t where event_id = e.id and user_id = app_uid();
    return jsonb_build_object('open', true, 'seconds', r.seconds, 'need', need, 'signed', true, 'just', true);
  end if;
  return jsonb_build_object('open', true, 'seconds', r.seconds, 'need', need, 'signed', present);
end $$;
select expose('live_heartbeat(uuid, boolean)', 'set_live_signin_minutes(int)');

-- 签到码签到记来源 code（逻辑不变）
CREATE OR REPLACE FUNCTION public.check_in(p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e attend_event;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where code = btrim(coalesce(p_code, '')) and ended_at is null and code_until > now() order by started_at desc limit 1;
  if not found then raise exception '签到码不对，或这场会已经散会'; end if;
  insert into attend (event_id, user_id, status, source) values (e.id, app_uid(), 'present', 'code')
  on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'code');
  return coalesce(e.title, case e.kind when 'lecture' then '周日讲座' when 'seminar' then (select name from seminar where code = e.seminar) || '主题研讨会' else '联席会议' end);
end $function$;

-- ---------- 一、开会私信 ----------
create function trg_meeting_open_dm() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid; oid text;
begin
  if new.code is null or new.started_at is null or new.kind not in ('seminar','council','lecture') then return null; end if;   -- 补登出勤不是开会
  for u in select distinct z.x from (select new.recorded_by as x union select o.user_id from seminar_organizer o where new.kind = 'seminar' and o.seminar = new.seminar) z where z.x is not null loop
    select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = u and active;
    continue when oid is null;
    insert into feishu_outbox (target, payload, user_id) values (oid, jsonb_build_object(
      'text', format('开会提醒：%s已开会。开会请先在飞书会议里共享正则的会议现场页，第一页就是签到码；打开正则的会议现场页满 %s 分钟的自动签到。', coalesce(case when new.kind <> 'seminar' then new.title end, session_name(new.kind, new.seminar)), live_signin_minutes()),
      'url', '#/live/' || new.id, 'btn', '打开会议现场', 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), u);
  end loop;
  return null;
end $$;
revoke all on function trg_meeting_open_dm() from public;
create trigger meeting_open_dm after insert on attend_event for each row execute function trg_meeting_open_dm();

-- ---------- 二、群里的签到通知：写明签到码在会上共享屏幕的第一页（只改了文字） ----------
-- meeting_live_tick
CREATE OR REPLACE FUNCTION public.meeting_live_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    perform session_post(session_targets(m.id), format('签到通知：%s已开始（%s 北京时间）%s。签到：打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的事项」点「签到」输入。线上参会、挂了飞书会议的自动签到。%s%s',
      session_name(m.kind, m.seminar), bj_at(e.started_at), case when m.theme is not null then '，主题：' || m.theme else '' end,
      case when u is not null then E'\n' || coalesce(session_meet_line(m.id), '') else '' end,
      case when m.kind = 'lecture' then '' when ag = '' then case when m.kind = 'council' then E'\n议程：没有待表决的议题。' else E'\n今日议程：还没有接收的快照。' end else E'\n今日议程：\n' || ag end), '#/live/' || e.id, '进入会议现场',
      jsonb_strip_nulls(jsonb_build_object('title', session_short(m.kind, m.seminar) || ' · 已开会，请签到', 'tone', 'todo', 'tag', '签到',
        'fields', jsonb_build_array(jsonb_build_array('开始（北京时间）', bj_at(e.started_at)), jsonb_build_array('主题', coalesce(m.theme, '')), jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')),
          jsonb_build_array('签到', '打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的事项」点「签到」输入。线上参会、挂了飞书会议的自动签到')),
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
end $function$;

-- ---------- 三、撤回快照 ----------
create function withdraw_snapshot(p_snapshot uuid) returns void language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; x record; lbl text;
begin
  select * into s from snapshot where id = p_snapshot for update;
  if not found then raise exception '快照不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (case when s.person_id is not null then s.person_id = app_uid() else p.owner_id = app_uid() or is_on_project(p.id) end) then
    raise exception '只有研究单元的负责人和名单里的人、或本人主线草稿的本人可以撤回快照' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能撤回本期的快照'; end if;
  if exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status in ('accepted','closed')) then raise exception '已被研讨会接收的快照不能撤回；可以修改快照'; end if;
  if exists (select 1 from review_note r where r.snapshot_id = s.id) then raise exception '已有人审阅这份快照，不能撤回；可以修改快照'; end if;
  lbl := case when s.person_id is not null then format('%s 的主线草稿「%s」', (select name from app_user where id = s.person_id), coalesce(s.title, '主线草稿')) else format('研究单元「%s」', p.name) end;
  for x in select k.id, k.seminar, (select name from seminar where code = k.seminar) as sname from snapshot_pitch k where k.snapshot_id = s.id and k.status = 'pending' loop
    perform notify_user(o.user_id, format('投稿已撤回：%s撤回了第 %s 次快照，投到「%s」主题研讨会的投稿一并撤回，不必再决定', lbl, s.seq, x.sname)) from seminar_organizer o where o.seminar = x.seminar;
  end loop;
  delete from pitch_material where pitch_id in (select k.id from snapshot_pitch k where k.snapshot_id = s.id);
  delete from snapshot_pitch where snapshot_id = s.id;
  delete from snapshot where id = s.id;
end $$;
select expose('withdraw_snapshot(uuid)');
