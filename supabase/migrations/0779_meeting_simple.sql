-- 0779 会议简化（中心负责人 2026-12-29）：开会只有签到和发言。到场的人平均分到各份报告去发言；不写质疑卡、不点讨论结束、不点散会，也不自动宣布结束。
--   一、一个「会议」列表 api.meeting_list：研讨会、讲座、财务人事会、面谈、面试，一场一行；api.meeting_page 按 id 取一场的全部内容。
--       只列本人看得到的：研讨会、讲座全员；财务人事会限参会的岗位；面谈、面试只有当事的几个人（中心负责人在这里也只看到自己的）。
--       取消后又重排的、同一天留下的重复场次，只留有效的那一行；从来没有排期的旧现场不列。没开成的列为取消。
--   二、谁讲哪一份记在 meeting_speaker：
--       签到时分到人最少、不是自己报告的那一份（一样少的按议程先后）；只有自己报告的，不分。主持人到场也分。
--       晚到的只分给还没讨论完的：共享翻页正翻到的那一份和它后面的都算没完，前面的算完；停在签到页的，按最近翻过的那一份算。
--       没讨论完的里没有他能讲的，分到最后一份他能讲的，主持人在「报告和发言」里看得到这个人还没发言，点这一份就请他。
--       翻到谁记 spoke_at，只记第一次。往回翻不改分配。
--       已经分好的不因别人签到而变。报告撤下，只重分原来分在那一份的人；报告新加，只从人最多的几份各挪后来的、还没发言的人过去，挪到相差不超过一人。
--       讨论分钟 ＝ 分到的人数 × 每人分钟（path_param seminar_speaker_minutes，默认 2）。一场一把锁，同时签到也分得匀。会过了就不再改分。
--       名单是会场公开的信息，每个看得到这场会的人都看得到。
--   报告的先后记在 meeting_order：主持人（组织者）、中心负责人用 order_session_pitches 调，会前会中都可以，要列全这一场接收的报告；
--       没调过的照旧 10 分钟的在前、按接收先后；开会时先后就定下来，会中新接收的排在最后。改先后不动已经分好的发言；会中不能把还没讨论的移到正在进行的那一份前面，否则翻不到。
--   三、没有报告申请也照常开，不再自动取消（0275 作废）。
--   四、研讨会、讲座不设结束：签到到当天 24 点都可以。次日零点后台把会收口（读录音、参会名单照旧靠这一步），不发散会通知；
--       还记着「已接收」的报告同时记为已讨论，发币、推进照旧，记的时间是开会当天，算在开会那一期。手动散会、逐份办结的旧接口都留着，不会重复发币。
--       同一类会同一天有第二场的：前一场过了原定时长加 60 分钟，后一场到点照常开，前一场随即收口。登录顺带签到（默认关）仍只到原定时长加 60 分钟为止。
--       财务人事会、训练课程照旧。
--   五、2026-12-29 以前开过、一直没点办结的报告，一并补记为已讨论，标 backfilled，不发币，也不动旧质疑。
--   共享翻页 deck_set 只加一句：翻到谁就记谁发言了；质疑卡、点到、举手的旧接口和数据都留着。
--   函数以现行定义为底，只替换写明的几处，找不到原文就报错。可以重复执行。
-- 指南：已同步（web/src/guide.tsx、docs/manual）

create or replace function pg_temp.fn_sub(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    if position(p_pairs[i][2] in d) > 0 then continue; end if;
    if position(p_pairs[i][1] in d) = 0 then raise exception '% 里找不到原文：%', p_fn, p_pairs[i][1]; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

insert into path_param (key, value) values ('seminar_speaker_minutes', '2'), ('meeting_settle_from', '"2026-12-29"') on conflict (key) do nothing;

-- ---------- 一、谁讲哪一份 ----------
create table if not exists meeting_speaker (
  session_id uuid not null references meeting_session(id) on delete cascade,
  user_id uuid not null references app_user(id) on delete cascade,
  pitch_id uuid not null,          -- 不设外键：外键要锁报告那一行，会和「先改报告、再等分配锁」的事务互相等住；报告删掉由触发器清
  assigned_at timestamptz not null default clock_timestamp(),
  spoke_at timestamptz,            -- 主持人第一次翻到这个人
  primary key (session_id, user_id)
);
create index if not exists meeting_speaker_pitch on meeting_speaker (pitch_id);
alter table meeting_speaker enable row level security;
comment on table meeting_speaker is '研讨会上谁对哪一份报告发言，签到时由后台平均分（0779）';

create or replace function pitch_is_mine(p_pitch uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snapshot_pitch x join snapshot s on s.id = x.snapshot_id
    where x.id = p_pitch and (s.person_id = p_user or s.submitted_by = p_user or exists (select 1 from snapshot_author a where a.snapshot_id = s.id and a.user_id = p_user))) $$;

-- 报告的先后：主持人调过、或者已经开会的才有。没有行的排在有行的后面。pitch_id 不设外键，理由同上
create table if not exists meeting_order (
  session_id uuid not null references meeting_session(id) on delete cascade,
  pitch_id uuid not null,
  ord int not null,
  primary key (session_id, pitch_id)
);
create index if not exists meeting_order_pitch on meeting_order (pitch_id);
alter table meeting_order enable row level security;
comment on table meeting_order is '研讨会一场里报告的先后，主持人调过或已经开会才有（0779）';
create or replace function pitch_order(p_session uuid, p_pitch uuid) returns int language sql stable security definer set search_path = public as $$
  select coalesce((select ord from meeting_order where session_id = p_session and pitch_id = p_pitch), 1000000) $$;

-- 一场的报告，和 session_agenda 同一个口径，只对没挂场次的才去推算
create or replace function session_pitch_rows(p_session uuid) returns table (pitch_id uuid, ord int, status text) language sql stable security definer set search_path = public as $$
  select x.id, (row_number() over (order by pitch_order(m.id, x.id), case x.format when 'oral' then 0 else 1 end, x.decided_at, x.id))::int, x.status
  from meeting_session m join snapshot_pitch x on x.seminar = m.seminar and x.status in ('accepted', 'closed')
  where m.id = p_session and m.kind = 'seminar'
    and case when x.meeting_id is not null then x.meeting_id = m.event_id when x.session_id is not null then x.session_id = m.id
             else x.status = 'accepted' and pitch_session(x.id) = m.id end $$;

-- 共享翻页翻到哪一份；停在签到页的，按最近翻过的那一份；还没翻过的为空
create or replace function session_pitch_now(p_session uuid) returns uuid language sql stable security definer set search_path = public as $$
  select x.pitch_id from meeting_session m join meeting_deck k on k.event_id = m.event_id
  join session_pitch_rows(m.id) x on x.pitch_id::text = coalesce(nullif(split_part(k.pos->>'key', ':', 2), ''), k.pos->'timer'->>'pitch') where m.id = p_session $$;

create or replace function meeting_assign(p_session uuid, p_new uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare ev uuid; ids uuid[]; keep uuid[]; todo uuid[]; r record; p uuid; mine int; cur int;
begin
  perform pg_advisory_xact_lock(hashtext('meeting_speaker'), hashtext(p_session::text));
  select e.id into ev from meeting_session m join attend_event e on e.id = m.event_id where m.id = p_session and m.kind = 'seminar' and e.ended_at is null;
  if ev is null then return; end if;
  -- 开会以后先后固定下来，新加的排在最后，不会插到已经讨论过的中间
  delete from meeting_order o where o.session_id = p_session and not exists (select 1 from session_pitch_rows(p_session) x where x.pitch_id = o.pitch_id);
  insert into meeting_order (session_id, pitch_id, ord)
    select p_session, x.pitch_id, (select coalesce(max(ord), 0) from meeting_order where session_id = p_session) + row_number() over (order by x.pitch_id is not distinct from p_new, x.ord)
    from session_pitch_rows(p_session) x where not exists (select 1 from meeting_order o where o.session_id = p_session and o.pitch_id = x.pitch_id);
  select x.ord into cur from session_pitch_rows(p_session) x where x.pitch_id = session_pitch_now(p_session);
  select coalesce(array_agg(x.pitch_id order by x.ord) filter (where x.status = 'accepted'), '{}'), coalesce(array_agg(x.pitch_id order by x.ord), '{}'),
         coalesce(array_agg(x.pitch_id order by x.ord) filter (where x.status = 'accepted' and x.ord >= coalesce(cur, 0)), '{}') into ids, keep, todo from session_pitch_rows(p_session) x;
  delete from meeting_speaker s where s.session_id = p_session and (s.pitch_id <> all (keep) or pitch_is_mine(s.pitch_id, s.user_id)
    or not exists (select 1 from attend a where a.event_id = ev and a.user_id = s.user_id and a.status = 'present'));
  -- 还没分的：能去的份数少的先分
  for r in select a.user_id from attend a where a.event_id = ev and a.status = 'present' and not exists (select 1 from meeting_speaker s where s.session_id = p_session and s.user_id = a.user_id)
           order by (select count(*) from unnest(todo) i where not pitch_is_mine(i, a.user_id)), a.user_id loop
    p := null;
    select i.id into p from unnest(todo) with ordinality i(id, o) where not pitch_is_mine(i.id, r.user_id)
    order by (select count(*) from meeting_speaker s where s.session_id = p_session and s.pitch_id = i.id), i.o limit 1;
    -- 没讨论完的里没有他能讲的：分到最后一份他能讲的
    if p is null then select i.id into p from unnest(keep) with ordinality i(id, o) where not pitch_is_mine(i.id, r.user_id) order by i.o desc limit 1; end if;
    if p is not null then insert into meeting_speaker (session_id, user_id, pitch_id) values (p_session, r.user_id, p); end if;
  end loop;
  -- 新加的一份：从人最多的挪还没发言的过来，相差不超过一人为止
  if p_new = any (ids) then
    loop
      select count(*) into mine from meeting_speaker where session_id = p_session and pitch_id = p_new;
      select s.user_id into r from meeting_speaker s join (select pitch_id, count(*) as n from meeting_speaker where session_id = p_session group by 1) c on c.pitch_id = s.pitch_id
      where s.session_id = p_session and s.pitch_id <> p_new and s.pitch_id = any (ids) and c.n - mine > 1 and s.spoke_at is null and not pitch_is_mine(p_new, s.user_id)
      order by c.n desc, s.assigned_at desc, s.user_id limit 1;
      exit when not found;
      update meeting_speaker set pitch_id = p_new, assigned_at = clock_timestamp() where session_id = p_session and user_id = r.user_id;
    end loop;
  end if;
end $$;

create or replace function trg_speaker_attend() returns trigger language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  for s in select id from meeting_session where event_id = case when tg_op = 'DELETE' then old.event_id else new.event_id end and kind = 'seminar' loop perform meeting_assign(s); end loop;
  return null;
end $$;
create or replace trigger speaker_attend after insert or delete or update of status on attend for each row execute function trg_speaker_attend();

create or replace function trg_speaker_pitch() returns trigger language plpgsql security definer set search_path = public as $$
declare s uuid; x snapshot_pitch; fresh uuid;
begin
  if tg_op = 'DELETE' then x := old; else x := new; end if;
  if tg_op = 'UPDATE' and (new.status, new.session_id, new.meeting_id) is not distinct from (old.status, old.session_id, old.meeting_id) then return null; end if;
  if x.status not in ('accepted', 'closed') and (tg_op = 'INSERT' or old.status not in ('accepted', 'closed')) then return null; end if;
  -- 只有这时才进到议程里的算新加；散会、挂会议编号不算
  if tg_op <> 'DELETE' and new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted' or new.session_id is distinct from old.session_id or new.meeting_id is distinct from old.meeting_id) then fresh := new.id; end if;
  for s in select id from meeting_session where kind = 'seminar' and seminar = x.seminar and status = 'open' and event_id is not null order by id loop perform meeting_assign(s, fresh); end loop;
  return null;
end $$;
create or replace trigger speaker_pitch after insert or delete or update of status, session_id, meeting_id on snapshot_pitch for each row execute function trg_speaker_pitch();

create or replace function trg_speaker_session() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform meeting_assign(new.id);
  return null;
end $$;
create or replace trigger speaker_session after update of event_id on meeting_session for each row
  when (new.kind = 'seminar' and new.event_id is not null and new.event_id is distinct from old.event_id) execute function trg_speaker_session();

-- 翻到谁，记谁发言了
create or replace function speaker_called(p_event uuid, p_pos jsonb) returns void language sql security definer set search_path = public as $$
  update meeting_speaker k set spoke_at = clock_timestamp() from meeting_session m
  where m.event_id = p_event and k.session_id = m.id and k.spoke_at is null and p_pos->>'key' = 'queries:' || k.pitch_id and p_pos->'speaker'->>'id' = k.user_id::text $$;
select pg_temp.fn_sub('deck_set(uuid, jsonb)', array[['updated_by = excluded.updated_by, updated_at = now();', E'updated_by = excluded.updated_by, updated_at = now();\n  perform speaker_called(p_event, p_pos);']]);

-- 调先后：p_pitches 要正好是这一场已接收（含已讨论）的全部报告
create or replace function order_session_pitches(p_session uuid, p_pitches uuid[]) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; now_ids uuid[]; cur uuid;
begin
  select * into m from meeting_session where id = p_session for no key update;   -- 不用 for update：分配时写外键要共享锁，会互相等住
  if not found or m.kind <> 'seminar' then raise exception '没有这场研讨会'; end if;
  if can_run_meeting(m.kind, m.seminar) is not true then raise exception '由主持人或中心负责人调整顺序' using errcode = '42501'; end if;
  if m.status not in ('scheduled', 'open') or exists (select 1 from attend_event where id = m.event_id and ended_at is not null) then raise exception '这一场已经开完或取消，不能再调整顺序'; end if;
  perform pg_advisory_xact_lock(hashtext('meeting_speaker'), hashtext(p_session::text));
  select coalesce(array_agg(x.pitch_id order by x.pitch_id), '{}') into now_ids from session_pitch_rows(p_session) x;
  if now_ids is distinct from (select coalesce(array_agg(i order by i), '{}') from unnest(p_pitches) i) then raise exception '这一场的报告有变动，请刷新后再调整'; end if;
  -- 还没讨论的移到正在进行的前面，后面就翻不到，分在那一份的人会漏掉
  cur := session_pitch_now(p_session);
  if exists (select 1 from session_pitch_rows(p_session) x join session_pitch_rows(p_session) c on c.pitch_id = cur
             where x.ord > c.ord and array_position(p_pitches, x.pitch_id) < array_position(p_pitches, cur)) then raise exception '还没讨论的报告不能移到正在进行的这一份前面'; end if;
  delete from meeting_order where session_id = p_session;
  insert into meeting_order (session_id, pitch_id, ord) select p_session, i, o from unnest(p_pitches) with ordinality u(i, o);
end $$;
-- 群里的议程卡片、研讨会页也按这个先后
select pg_temp.fn_sub('session_agenda(uuid)', array[['(order by case x.format', '(order by pitch_order(m.id, x.id), case x.format']]);

-- ---------- 二、没有报告申请也照常开 ----------
create or replace function session_auto_cancel_empty() returns integer language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return 0;   -- 0779 起不再自动取消；函数留着，旧的调用不出错
end $$;
create or replace function set_auto_cancel_empty_seminar(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  if coalesce(p_on, true) then raise exception '研讨会没有报告申请也照常开，不再自动取消'; end if;
end $$;
update path_param set value = 'false' where key = 'auto_cancel_empty_seminar' and value <> 'false';

-- ---------- 三、不设结束，次日收口 ----------
create or replace function day_end(p_day date) returns timestamptz language sql immutable as $$ select (p_day + 1)::timestamp at time zone 'Asia/Shanghai' $$;

-- 签到码到当天 24 点都有效
create or replace function trg_event_code_day() returns trigger language plpgsql as $$
begin
  if new.kind in ('seminar', 'lecture') and new.started_at is not null and new.code is not null and new.ended_at is null then new.code_until := greatest(new.code_until, day_end(new.held_on)); end if;
  return new;
end $$;
create or replace trigger event_code_day before insert on attend_event for each row execute function trg_event_code_day();
update attend_event set code_until = day_end(held_on) where kind in ('seminar', 'lecture') and started_at is not null and ended_at is null and code is not null and code_until < day_end(held_on);

-- 过了原定时长加 60 分钟
create or replace function meeting_overrun(p_event uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_now() >= coalesce(m.starts_at, e.started_at) + make_interval(mins => coalesce(m.minutes, 120) + 60)
  from attend_event e left join meeting_session m on m.event_id = e.id where e.id = p_event $$;

create or replace function meeting_quiet_close(p_event uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform meeting_close(p_event);
  update meeting_session set auto_ended = true where event_id = p_event;
end $$;

-- 同一类会后一场要开了，前一场已经过了时长：收口，给后一场让位
create or replace function meeting_make_room(p_ahead interval) returns int language plpgsql security definer set search_path = public as $$
declare v uuid; n int := 0;
begin
  for v in select e.id from attend_event e where e.kind in ('seminar', 'lecture') and e.started_at is not null and e.ended_at is null and meeting_overrun(e.id)
             and exists (select 1 from meeting_session m where m.kind = e.kind and m.seminar is not distinct from e.seminar and m.status = 'scheduled'
                           and m.starts_at > e.started_at and m.starts_at <= app_now() + p_ahead and app_now() < session_end(m)) loop
    perform meeting_quiet_close(v); n := n + 1;
  end loop;
  return n;
end $$;

alter table snapshot_pitch add column if not exists backfilled boolean not null default false;
comment on column snapshot_pitch.backfilled is '0779 补记为已讨论的旧报告：不发币';

-- 把一份报告记为已讨论。手动办结（close_pitch）和次日收口都走这里；p_back：补记旧的，不记质疑、不结清、不发币
create or replace function pitch_finish(p_pitch uuid, p_by uuid, p_at timestamptz, p_back boolean) returns int language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; q record; m record; d query_draft; old query; n int := 0; k int; share numeric; qid uuid; ax text; rec uuid;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found or x.status <> 'accepted' then return 0; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  if not p_back then
    rec := coalesce(p_by, (select recorded_by from attend_event where id = x.meeting_id), (select user_id from seminar_organizer where seminar = x.seminar and user_id is not null order by set_at, user_id limit 1));
    -- 默认记入：剩下的质疑（没删、没被合并的）
    for d in select * from query_draft where pitch_id = p_pitch and status = 'pending' and source = 'card' order by created_at for update loop
      ax := coalesce(d.axis, d.suggested_axis); old := null;
      if d.parent_id is not null then
        select * into old from query where id = d.parent_id and project_id = s.project_id and person_id is not distinct from s.person_id and parent_id is null and status = 'open' and period_start < s.period_start;
        ax := coalesce(old.axis, ax);
      end if;
      if ax is null or rec is null then continue; end if;
      insert into query (project_id, person_id, pitch_id, period_start, axis, body, raised_by, parent_id, status, recorded_by, answered_on_site)
      values (s.project_id, s.person_id, p_pitch, s.period_start, ax, btrim(d.body), d.author_id, old.id, case when old.id is null then 'open' else 'again' end, rec, coalesce(d.responded = 'live', false)) returning query.id into qid;
      update query_draft set status = 'accepted', query_id = qid where id = d.id;
    end loop;
  end if;
  update snapshot_pitch set status = 'closed', closed_by = p_by, closed_at = p_at, backfilled = p_back where id = p_pitch;
  if not p_back then
    for q in select * from query where project_id = s.project_id and status = 'open' and parent_id is null and period_start < s.period_start order by recorded_at loop
      if exists (select 1 from query a where a.parent_id = q.id and a.period_start = s.period_start) then continue; end if;   -- 本期有人再次提出
      select count(*) into k from query_member where query_id = q.id and from_period <= s.period_start;
      if k = 0 then continue; end if;                                                                                         -- 还没有可参与分配的队员
      share := round(16.0 / k, 2);
      update query set status = 'resolved', resolved_period = s.period_start, resolved_pitch = p_pitch where id = q.id;
      for m in select user_id from query_member where query_id = q.id and from_period <= s.period_start loop
        insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) values (s.project_id, m.user_id, q.id, s.period_start, q.axis, share);
        perform notify_user(m.user_id, format('质疑已回应：研究单元「%s」的质疑（%s：%s）本期无人再提，记 %s 名义币，进入研究单元的池子', p.name, axis_label(q.axis), left(q.body, 60), share));
      end loop;
      n := n + 1;
    end loop;
  end if;
  perform emit_event('pitch', p_pitch, 'closed', 'accepted', 'closed', jsonb_strip_nulls(jsonb_build_object('unit', s.project_id, 'resolved', n, 'auto', case when p_by is null then true end, 'backfill', case when p_back then true end)));
  return n;
end $$;

create or replace function close_pitch(p_pitch uuid) returns integer language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; n int;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者结束讨论' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论的阶段稿可以结束讨论'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  n := pitch_finish(p_pitch, app_uid(), now(), false);
  perform notify_user(p.owner_id, format('研讨会讨论结束：研究单元「%s」第 %s 次阶段稿的讨论已结束，本期新记质疑 %s 条、再次提出 %s 条，已回应 %s 条', p.name, s.seq,
    (select count(*) from query where pitch_id = p_pitch and status <> 'again'), (select count(*) from query where pitch_id = p_pitch and status = 'again'), n));
  return n;
end $$;

-- 次日收口。一份报告出错只跳过那一份，不耽误别的会到点开始
create or replace function meeting_day_settle() returns int language plpgsql security definer set search_path = public as $$
declare v uuid; r record; n int := 0; since date := coalesce((select (value #>> '{}')::date from path_param where key = 'meeting_settle_from'), '2026-12-29');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for v in select id from attend_event where kind in ('seminar', 'lecture') and started_at is not null and ended_at is null and app_now() >= greatest(day_end(held_on), started_at + interval '4 hours') loop
    perform meeting_quiet_close(v); n := n + 1;
  end loop;
  for r in select x.id, e.held_on from snapshot_pitch x join attend_event e on e.id = coalesce(x.meeting_id, (select m.event_id from meeting_session m where m.id = coalesce(x.session_id, pitch_session(x.id))))
           where x.status = 'accepted' and e.kind = 'seminar' and e.ended_at is not null and app_now() >= day_end(e.held_on) order by e.held_on, x.id loop
    begin
      perform pitch_finish(r.id, null, day_end(r.held_on) - interval '1 second', r.held_on < since); n := n + 1;
    exception when others then raise warning '报告 % 没有记成已讨论：%', r.id, sqlerrm; end;
  end loop;
  return n;
end $$;

-- 改回待定、已接收的，补记的标记随之去掉
create or replace function trg_pitch_card_round() returns trigger language plpgsql as $$
begin
  if new.status <> 'accepted' then new.card_round := false; end if;
  if new.status <> 'closed' then new.backfilled := false; end if;
  return new;
end $$;

select pg_temp.fn_sub('coin_task_tick()', array[['where p.status = ''closed'' and p.format is not null and p.closed_at >= since;', 'where p.status = ''closed'' and not p.backfilled and p.format is not null and p.closed_at >= since;']]);
select pg_temp.fn_sub(p.oid::regprocedure, array[['where x.status = ''closed'' and p.owner_id = p_user', 'where x.status = ''closed'' and not x.backfilled and p.owner_id = p_user']]) from pg_proc p where p.proname = 'challenge_progress' and p.pronamespace = 'public'::regnamespace;

select pg_temp.fn_sub('meeting_schedule_tick()', array[
  ['  -- 截止时一份报告申请都没有的研讨会，自动取消（0275）
', '  -- 没有报告申请的研讨会照常开（0779）
'],
  ['  k := k + session_auto_cancel_empty();
', '  k := k + meeting_day_settle() + meeting_make_room(interval ''0'');   -- 研讨会、讲座次日收口（0779）
'],
  ['  -- 超时自动散会：开始后时长加 60 分钟（时间未定的讲座按开会时刻算）', '  -- 财务人事会、训练课程超时自动散会：开始后时长加 60 分钟；研讨会、讲座不设结束（0779）'],
  ['where s.status = ''open'' and x.ended_at is null and app_now() >= coalesce(s.starts_at, x.started_at)', 'where s.status = ''open'' and s.kind not in (''seminar'', ''lecture'') and x.ended_at is null and app_now() >= coalesce(s.starts_at, x.started_at)']]);

select pg_temp.fn_sub('open_meeting(text,text,text)', array[['  if p_kind <> ''other'' then
    select e.id into v_id from attend_event e', '  if p_kind <> ''other'' then
    perform meeting_make_room(interval ''2 hours'');
    select e.id into v_id from attend_event e']]);

-- 群里不发散会小结
select pg_temp.fn_sub('meeting_live_tick()', array[['if c is not null and m.live_hash is not null then', 'if m.kind = ''council'' and c is not null and m.live_hash is not null then']]);

-- 登录顺带签到（默认关）：会开着到 24 点，仍只到原定时长加 60 分钟为止
select pg_temp.fn_sub('mark_presence()', array[['where x.started_at is not null and x.ended_at is null and x.held_on = d', 'where x.started_at is not null and x.ended_at is null and x.held_on = d and meeting_overrun(x.id) is not true']]);

-- 次日零点一定跑一次收口（当天提前散会的也算）
select pg_temp.fn_sub('trg_due_session()', array[['  return null;', '  perform due_set(''meeting_schedule_tick'', new.id || '':settle'', case when new.kind in (''seminar'', ''lecture'') and new.status in (''open'', ''done'') and day_end(new.held_on) > now() then day_end(new.held_on) + interval ''1 minute'' end);
  return null;']]);
select due_set('meeting_schedule_tick', id || ':settle', day_end(held_on) + interval '1 minute') from meeting_session where kind in ('seminar', 'lecture') and status in ('open', 'done') and day_end(held_on) > now();

-- 不再有「散会后待结束讨论」的待办
create or replace view todo_src_r_pitch as
  select null::uuid as user_id, 'pitch_close'::text as kind, 'snapshot_pitch'::text as obj_kind, null::uuid as obj_id, null::text as title, '#/iterate'::text as link, null::timestamptz as since, null::date as due where false;

-- ---------- 四、旧报告补记（不发币） ----------
do $$
declare r record; since date := (select (value #>> '{}')::date from path_param where key = 'meeting_settle_from');
begin
  for r in select x.id, e.held_on from snapshot_pitch x join attend_event e on e.id = coalesce(x.meeting_id, (select m.event_id from meeting_session m where m.id = coalesce(x.session_id, pitch_session(x.id))))
           where x.status = 'accepted' and e.kind = 'seminar' and e.ended_at is not null and e.held_on < since order by e.held_on, x.id loop
    perform pitch_finish(r.id, null, day_end(r.held_on) - interval '1 second', true);
  end loop;
end $$;

-- ---------- 五、列表和一场的页面 ----------
-- 待定的报告申请列在最后（status 为 pending），给主持人决定；份数 reports 只算接收了的
create or replace function meeting_agenda(p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case when app_role() is not null then coalesce((
    select jsonb_agg(jsonb_build_object('pitch_id', x.id, 'snapshot_id', s.id, 'unit_code', p.code,
      'title', coalesce(case when s.person_id is not null then coalesce(s.title, '稿件') end, p.name),
      'reporter', coalesce((select name from app_user where id = s.person_id), (select string_agg(u.name, '、' order by u.name) from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id), (select name from app_user where id = s.submitted_by)),
      'talk', coalesce(x.minutes, case x.format when 'oral' then 10 else 5 end), 'status', x.status,
      'speakers', coalesce(z.who, '[]'), 'discuss', coalesce(z.n, 0) * pp_int('seminar_speaker_minutes', 2)) order by r.ord)
    from (select pitch_id, ord from session_pitch_rows(p_session)
          union all select y.id, 1000 + (row_number() over (order by y.id))::int from meeting_session m join snapshot_pitch y on y.seminar = m.seminar and y.status = 'pending' where m.id = p_session and m.kind = 'seminar' and pitch_session(y.id) = m.id) r
    join snapshot_pitch x on x.id = r.pitch_id join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
    left join lateral (select count(*)::int as n, jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'spoke', k.spoke_at is not null,
                         -- 头像和本人右上角的同一个来源（api.me）
                         'avatar', coalesce((select pr.avatar_url from person pr where pr.user_id = u.id and pr.avatar_url is not null order by pr.updated_at desc limit 1), u.feishu_avatar_url)) order by k.assigned_at, u.id) as who
                       from meeting_speaker k join app_user u on u.id = k.user_id where k.session_id = p_session and k.pitch_id = x.id) z on true), '[]') end $$;

-- 录音整理出的意见：按报告归类，删掉、并掉的不列
create or replace function meeting_notes(p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case when app_role() is not null then coalesce((
    select jsonb_agg(jsonb_build_object('pitch_id', d.pitch_id, 'body', d.body, 'speaker', coalesce((select name from app_user where id = d.author_id), d.speaker)) order by r.ord, d.created_at, d.id)
    from session_pitch_rows(p_session) r join query_draft d on d.pitch_id = r.pitch_id and d.source = 'transcript' and d.status in ('pending', 'accepted')), '[]') end $$;

create or replace view meeting_row as
with px as materialized (
  select x.meeting_id as ev, case when x.meeting_id is null then coalesce(x.session_id, case when x.status = 'accepted' then pitch_session(x.id) end) end as sid
  from snapshot_pitch x where x.status in ('accepted', 'closed') and app_role() is not null
), ss as (
  select m.*, e.id as ev, e.started_at, e.ended_at, e.code, e.minutes_link, m.status in ('cancelled', 'missed') and e.id is null as dead
  from meeting_session m left join attend_event e on e.id = coalesce(m.event_id,
    -- 记着没开、其实那天另开了一场没挂上的：算开过
    case when m.status = 'missed' then (select y.id from attend_event y where y.kind = m.kind and y.seminar is not distinct from m.seminar and y.held_on = m.held_on
      and not exists (select 1 from meeting_session z where z.event_id = y.id) order by y.started_at nulls last, y.id limit 1) end)
  where m.kind in ('seminar', 'lecture', 'finance') and app_role() is not null and (m.kind <> 'finance' or finmeet_member(app_uid()))
)
select s.id, s.kind, case s.kind when 'lecture' then coalesce(s.theme, '周日讲座') else session_name(s.kind, s.seminar) end as title,
  coalesce(s.starts_at, s.started_at, s.held_on::timestamp at time zone 'Asia/Shanghai') as starts_at, case when s.kind <> 'seminar' then s.minutes end as minutes,
  case when s.dead then 'cancelled' when s.ev is null then 'next' when s.ended_at is null then 'live' else 'past' end as state,
  case s.kind when 'seminar' then (select string_agg(pr.name, '、' order by pr.name) from seminar_organizer o join person pr on pr.id = o.person_id where o.seminar = s.seminar)
              when 'lecture' then coalesce((select name from app_user where id = s.speaker_id), s.speaker_name)
              else (select name from app_user where id = s.scheduled_by) end as host,
  case when s.kind = 'seminar' then (select count(*)::int from px where px.ev = s.ev or px.sid = s.id) end as reports,
  (select count(*)::int from attend a where a.event_id = s.ev and a.status = 'present') as signed,
  (exists (select 1 from meeting_transcript t where t.event_id = s.ev and t.extracted_at is not null) or exists (select 1 from meeting_minutes n where n.event_id = s.ev and n.body is not null)) as minutes_ready,
  coalesce((select n.link from meeting_minutes n where n.event_id = s.ev), s.minutes_link) as recording,
  '#/meeting/' || s.id as href,
  can_run_meeting(s.kind, s.seminar) as can_run,
  s.held_on, s.ev as event_id, s.cal_url as meet_url, case when s.ended_at is null and can_run_meeting(s.kind, s.seminar) then s.code end as code
from ss s
-- 同一天留下的没开成的重复场次：有别的一场的，不列
where not s.dead or not exists (select 1 from ss o where o.id <> s.id and o.kind = s.kind and o.seminar is not distinct from s.seminar and o.held_on = s.held_on and (not o.dead or (o.created_at, o.id) > (s.created_at, s.id)))
union all
select d.id, 'dmeet', case when d.office then 'Office Hour' else '面谈' end || '：' || case when d.host_id = app_uid() then g.name else h.name end || coalesce(' · ' || d.topic, ''),
  d.starts_at, d.minutes, case when d.status = 'cancelled' then 'cancelled' when app_now() < d.starts_at then 'next' when app_now() < d.starts_at + make_interval(mins => d.minutes) then 'live' else 'past' end,
  h.name, null, null, false, null, '#/tasks/meet', d.host_id = app_uid(), (d.starts_at at time zone 'Asia/Shanghai')::date, null, d.meeting_url, null
from dmeet d join app_user h on h.id = d.host_id join app_user g on g.id = d.guest_id
where app_role() is not null and app_uid() in (d.host_id, d.guest_id)
union all
-- 一份申请有两轮面试：第一轮用申请的编号，第二轮由申请编号算出另一个
select case v.round when 'first' then a.id else md5(a.id || ':second')::uuid end, 'interview', '面试：' || a.candidate_name || case v.round when 'first' then ' · 第一轮' else ' · 第二轮' end,
  v.starts_at, (extract(epoch from v.ends_at - v.starts_at) / 60)::int, case when app_now() < v.starts_at then 'next' when app_now() < v.ends_at then 'live' else 'past' end,
  (select name from app_user where id = v.interviewer_id), null, null, false, null, '#/recruit/mine', false, (v.starts_at at time zone 'Asia/Shanghai')::date, null, null, null
from hr_application a cross join lateral (values ('first', a.confirmed_start, a.confirmed_end, a.judge1_id, a.judge2_id), ('second', a.second_start, a.second_end, a.approver_id, a.second_manager_id)) v(round, starts_at, ends_at, interviewer_id, coordinator_id)
where app_role() is not null and v.ends_at > v.starts_at and (a.state <> 'rejected' or v.ends_at <= app_now()) and app_uid() in (v.interviewer_id, v.coordinator_id);

create or replace view api.meeting_list as
  select id, kind, title, starts_at, minutes, state, host, reports, signed, minutes_ready, recording, href, can_run, held_on from meeting_row;

create or replace view api.meeting_page as
  select r.id, r.kind, r.title, r.starts_at, r.minutes, r.state, r.host, r.reports, r.signed, r.minutes_ready, r.recording, r.href, r.can_run, r.event_id, r.meet_url, r.code,
    exists (select 1 from attend a where a.event_id = r.event_id and a.user_id = app_uid() and a.status = 'present') as my_signed,
    case when r.kind = 'seminar' then meeting_agenda(r.id) else '[]'::jsonb end as agenda,
    (select k.pitch_id from meeting_speaker k where k.session_id = r.id and k.user_id = app_uid()) as my_speak,
    case when r.kind = 'seminar' then meeting_notes(r.id) else '[]'::jsonb end as notes,
    (select coalesce(jsonb_agg(u.name order by u.name), '[]'::jsonb) from attend a join app_user u on u.id = a.user_id where a.event_id = r.event_id and a.status = 'present') as roll,
    r.held_on
  from meeting_row r;

grant select on api.meeting_list, api.meeting_page to app_api;
revoke execute on function pitch_is_mine(uuid, uuid), session_pitch_rows(uuid), meeting_assign(uuid, uuid), trg_speaker_attend(), trg_speaker_pitch(), trg_speaker_session(), trg_event_code_day(), meeting_quiet_close(uuid), meeting_make_room(interval),
  pitch_finish(uuid, uuid, timestamptz, boolean), meeting_day_settle(), meeting_overrun(uuid), meeting_agenda(uuid), meeting_notes(uuid) from public;
revoke execute on function pitch_order(uuid, uuid), session_pitch_now(uuid), speaker_called(uuid, jsonb), order_session_pitches(uuid, uuid[]) from public;
grant execute on function meeting_agenda(uuid), meeting_notes(uuid), order_session_pitches(uuid, uuid[]) to app_api;
