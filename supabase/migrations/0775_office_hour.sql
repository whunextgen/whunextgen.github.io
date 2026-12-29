-- 0775 Office Hour：RA、Researcher、Rising Star 在正则预约中心负责人，讨论稿子；接中心负责人的飞书日历（中心负责人 2026-12-29 提）
--   一、沿用面谈（0615）：时段还是 dmeet_slot，一次预约是一条 dmeet（office = true，不挂主线任务），与逾期面谈的总开关 dmeet_on 无关。
--   二、谁能约、约多久：在岗的 RA（assistant）30 分钟，Researcher、Rising Star 60 分钟，按预约时的级别由库里定、记在这一条上，改时间不变。
--       半小时一格开始，整段都要落在连着的空闲里（挨着的时段算一段）。提前 office_lead_hours（24）小时，最远 office_window_days（14）天；一个人同时只有一次还没开始的预约。
--       写明研究单元（本人负责或在名单里的；没有的不填）和要讨论的内容，稿子链接选填。开始之前本人可以改时间、取消。
--   三、和谁约：授权正则用飞书日历的那位中心负责人（feishu_user_grant）。飞书上的忙碌时段只存起止时刻，不取标题；成员只读得到算好的空闲时段。
--       最近一次没读成、或者 15 分钟内没有读成过的，不给时段、不收预约，免得把过时的时间当真。
--   四、写日历：dmeet 上记要写的状态（cal_*），worker 的 officeSync 取走。约了建日程，改了改日程，取消删日程；没写成的隔一会儿再试。
--       在飞书上删掉或改了时间的，每小时对回来一次。
--   五、Office Hour 不算退组前的 1v1（0715）：那一次须专门谈。
-- 指南：已同步（web/src/guide.tsx「Office Hour」；docs/manual 的 member、director 两册）

insert into path_param (key, value) values ('office_lead_hours', '24'), ('office_window_days', '14'), ('office_minutes_ra', '30'), ('office_minutes_senior', '60') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('office_lead_hours', '任务', 'Office Hour 至少提前（小时）', 'number', 0, 168, true, '24', '预约、改时间，至少提前多少小时', 35),
  ('office_window_days', '任务', 'Office Hour 最远预约（天）', 'number', 1, 60, true, '14', '最远能约到多少天以后', 36),
  ('office_minutes_ra', '任务', 'Office Hour 每次多久：RA（分钟）', 'number', 15, 180, true, '30', '改了只影响以后的预约', 37),
  ('office_minutes_senior', '任务', 'Office Hour 每次多久：Researcher、Rising Star（分钟）', 'number', 15, 180, true, '60', '改了只影响以后的预约', 38)
on conflict (key) do nothing;

alter table dmeet
  add column if not exists office boolean not null default false,
  add column if not exists unit_id uuid references project(id),
  add column if not exists topic text check (length(topic) between 2 and 200),
  add column if not exists draft_url text check (draft_url ~ '^https://[^[:space:]]+$' and length(draft_url) <= 500),
  add column if not exists meeting_url text check (length(meeting_url) <= 500),
  add column if not exists cal_state text check (cal_state in ('queued', 'ok')),
  add column if not exists cal_ver int not null default 0,
  add column if not exists cal_tries int not null default 0,
  add column if not exists cal_next_at timestamptz,
  add column if not exists cal_error text check (length(cal_error) <= 300),
  add column if not exists cal_event_id text check (length(cal_event_id) <= 200),
  add column if not exists cal_starts_at timestamptz,
  add column if not exists cal_minutes int;
comment on column dmeet.cal_starts_at is '飞书日历上那条日程现在的开始时间（cal_minutes 为时长）；读忙闲时据此去掉正则自己建的日程';
-- 同一个人同一时刻只排得下一场（先排队拿锁，再有这一道）
create unique index if not exists dmeet_host_start on dmeet (host_id, starts_at) where status = 'booked';
create unique index if not exists dmeet_event_one on dmeet (cal_event_id) where cal_event_id is not null;

create table if not exists dmeet_cal_busy (
  host_id uuid not null references app_user(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (ends_at > starts_at)
);
create index if not exists dmeet_cal_busy_host on dmeet_cal_busy (host_id, starts_at);
comment on table dmeet_cal_busy is '飞书日历上的忙碌时段：只有起止时刻，每次读日历整份替换';
create table if not exists dmeet_cal (
  host_id uuid primary key references app_user(id),
  ok_at timestamptz,
  error text check (length(error) <= 300),
  error_at timestamptz
);
select seal('dmeet_cal_busy', 'dmeet_cal');

create or replace function office_lead_hours() returns int language sql stable security definer set search_path = public as
$$ select greatest(0, least(168, d_param_num('office_lead_hours', 24)::int)) $$;
create or replace function office_window_days() returns int language sql stable security definer set search_path = public as
$$ select greatest(1, least(60, d_param_num('office_window_days', 14)::int)) $$;
create or replace function office_from() returns timestamptz language sql stable security definer set search_path = public as
$$ select app_now() + make_interval(hours => office_lead_hours()) $$;
create or replace function office_to() returns timestamptz language sql stable security definer set search_path = public as
$$ select (app_today() + office_window_days() + 1)::timestamp at time zone 'Asia/Shanghai' $$;
-- 和谁约：授权了飞书日历的中心负责人
create or replace function office_host() returns uuid language sql stable security definer set search_path = public as
$$ select g.user_id from feishu_user_grant g join app_user u on u.id = g.user_id and u.active and u.role = 'director' where g.purpose = 'director' $$;
-- 本人一次约多久（分钟），按现在的级别；不能约的为空
create or replace function office_minutes() returns int language sql stable security definer set search_path = public as $$
  select case p.rank when 'assistant' then greatest(15, least(180, d_param_num('office_minutes_ra', 30)::int))
                     when 'researcher' then greatest(15, least(180, d_param_num('office_minutes_senior', 60)::int))
                     when 'rising_star' then greatest(15, least(180, d_param_num('office_minutes_senior', 60)::int)) end
  from person p join app_user u on u.id = p.user_id and u.active where p.user_id = app_uid() and p.status = 'active' $$;
create or replace function office_can_book() returns boolean language sql stable security definer set search_path = public as
$$ select office_minutes() is not null and office_host() is distinct from app_uid() $$;
-- 日历刚读成过（按真实时间），之后也没有读不到的
create or replace function office_fresh() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from dmeet_cal c where c.host_id = office_host() and c.error is null and c.ok_at > now() - interval '15 minutes') $$;
create or replace function office_mine() returns uuid language sql stable security definer set search_path = public as
$$ select id from dmeet where office and guest_id = app_uid() and status = 'booked' and starts_at > app_now() order by starts_at limit 1 $$;
revoke execute on function office_lead_hours(), office_window_days(), office_from(), office_to(), office_host(), office_minutes(), office_can_book(), office_fresh(), office_mine() from public;

-- 空闲时段：再去掉飞书日历上忙的
create or replace function dmeet_free(p_host uuid, p_guest uuid, p_from timestamptz, p_to timestamptz, p_minutes int, p_skip uuid default null)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  select st from (
    select ((d::date)::timestamp + make_interval(mins => m)) at time zone 'Asia/Shanghai' as st
    from generate_series((p_from at time zone 'Asia/Shanghai')::date, (p_to at time zone 'Asia/Shanghai')::date, interval '1 day') d
    join dmeet_slot s on s.host_id = p_host and s.dow = extract(isodow from d)::int
    cross join lateral generate_series(s.start_min, s.end_min - p_minutes, p_minutes) m
  ) x
  where st >= p_from and st + make_interval(mins => p_minutes) <= p_to
    and not exists (select 1 from dmeet b where b.status = 'booked' and b.id is distinct from p_skip
                      and (b.host_id = p_host or b.guest_id = p_guest)
                      and b.starts_at < st + make_interval(mins => p_minutes) and st < b.starts_at + make_interval(mins => b.minutes))
    and not exists (select 1 from dmeet_cal_busy c where c.host_id = p_host and c.starts_at < st + make_interval(mins => p_minutes) and st < c.ends_at)
  group by st order by st
$$;
revoke execute on function dmeet_free(uuid, uuid, timestamptz, timestamptz, int, uuid) from public;

-- Office Hour 的开始时间：每周时段按日子铺开，挨着的并成一段；从段首起半小时一格，整场都在这一段里，不碰已约的和日历上忙的
create or replace function office_free(p_host uuid, p_guest uuid, p_from timestamptz, p_to timestamptz, p_minutes int, p_skip uuid default null)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  with open as (
    select unnest(range_agg(tstzrange((d::date::timestamp + make_interval(mins => s.start_min)) at time zone 'Asia/Shanghai',
                                      (d::date::timestamp + make_interval(mins => s.end_min)) at time zone 'Asia/Shanghai'))) r
    from generate_series((p_from at time zone 'Asia/Shanghai')::date, (p_to at time zone 'Asia/Shanghai')::date, interval '1 day') d
    join dmeet_slot s on s.host_id = p_host and s.dow = extract(isodow from d)::int)
  select st from open cross join lateral generate_series(lower(r), upper(r) - make_interval(mins => p_minutes), interval '30 minutes') st
  where st >= p_from and st + make_interval(mins => p_minutes) <= p_to
    and not exists (select 1 from dmeet b where b.status = 'booked' and b.id is distinct from p_skip and (b.host_id = p_host or b.guest_id = p_guest)
                      and b.starts_at < st + make_interval(mins => p_minutes) and st < b.starts_at + make_interval(mins => b.minutes))
    and not exists (select 1 from dmeet_cal_busy c where c.host_id = p_host and c.starts_at < st + make_interval(mins => p_minutes) and st < c.ends_at)
  order by st $$;
revoke execute on function office_free(uuid, uuid, timestamptz, timestamptz, int, uuid) from public;

-- 本人能写的研究单元
create or replace function office_units() returns table (id uuid, code text, name text) language sql stable security definer set search_path = public as $$
  select p.id, p.code, p.name from project p
  where p.layer = 'paper' and p.active and not p.proposed
    and (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.left_on is null
      and (m.user_id = app_uid() or m.person_id in (select x.id from person x where x.user_id = app_uid()))))
  order by p.code $$;
revoke execute on function office_units() from public;

-- ---------- 预约、改时间、取消 ----------
-- 打开页面、约之前都先读一次日历：由接口层在调这个之后去读（worker 的 officeRead）
create or replace function office_refresh() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not (office_can_book() or coalesce(app_role() = 'director', false)) then raise exception 'Office Hour 只给在岗的 RA、Researcher 和 Rising Star 预约' using errcode = '42501'; end if;
end $$;
create or replace function office_check_time(p_start text, p_minutes int, p_skip uuid) returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare st timestamptz; h uuid := office_host();
begin
  begin st := p_start::timestamptz; exception when others then st := null; end;
  if st is null then raise exception '请选一个时间'; end if;
  if h is null or not office_fresh() then raise exception '现在读不到中心负责人的飞书日历，暂时不能预约，请过一会儿再试'; end if;
  if st < office_from() then raise exception '至少提前 % 小时预约', office_lead_hours(); end if;
  if not exists (select 1 from office_free(h, app_uid(), office_from(), office_to(), p_minutes, p_skip) x where x = st) then
    raise exception '这个时间已经不空了，请换一个';
  end if;
  return st;
end $$;
revoke execute on function office_check_time(text, int, uuid) from public;

create or replace function office_book(p_start text, p_unit uuid, p_topic text, p_draft text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare st timestamptz; h uuid := office_host(); tp text := nullif(btrim(coalesce(p_topic, '')), ''); dr text := nullif(btrim(coalesce(p_draft, '')), ''); mi int := office_minutes(); v_id uuid;
begin
  if not office_can_book() then raise exception 'Office Hour 只给在岗的 RA、Researcher 和 Rising Star 预约' using errcode = '42501'; end if;
  if length(coalesce(tp, '')) not between 2 and 200 then raise exception '请写明要讨论什么，2 到 200 个字'; end if;
  if dr is not null and (dr !~ '^https://[^[:space:]]+$' or length(dr) > 500) then raise exception '稿子链接须以 https:// 开头'; end if;
  if p_unit is null and exists (select 1 from office_units()) then raise exception '请选研究单元'; end if;
  if p_unit is not null and not exists (select 1 from office_units() u where u.id = p_unit) then raise exception '只能选本人负责或参与的研究单元'; end if;
  -- 同一位中心负责人的预约一个一个办
  perform pg_advisory_xact_lock(hashtextextended('dmeet:' || coalesce(h::text, ''), 0));
  if office_mine() is not null then raise exception '你已经约了一次，谈完再约下一次；要换时间的点「改时间」'; end if;
  st := office_check_time(p_start, mi, null);
  insert into dmeet (office, host_id, guest_id, starts_at, minutes, unit_id, topic, draft_url) values (true, h, app_uid(), st, mi, p_unit, tp, dr) returning id into v_id;
  return v_id;
end $$;

create or replace function office_move(p_meet uuid, p_start text) returns void language plpgsql security definer set search_path = public as $$
declare m dmeet; st timestamptz;
begin
  select * into m from dmeet where id = p_meet and office;
  if not found or m.guest_id is distinct from app_uid() then raise exception '只能改本人的预约' using errcode = '42501'; end if;
  if not office_can_book() then raise exception 'Office Hour 只给在岗的 RA、Researcher 和 Rising Star 预约' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dmeet:' || m.host_id::text, 0));
  select * into m from dmeet where id = p_meet for update;
  if m.status <> 'booked' then raise exception '这次预约已经办结或取消'; end if;
  if app_now() >= m.starts_at then raise exception '已经开始，不能改时间'; end if;
  if m.host_id is distinct from office_host() then raise exception '请取消后重新预约'; end if;
  st := office_check_time(p_start, m.minutes, p_meet);
  update dmeet set starts_at = st, rebooked_at = now() where id = p_meet;
end $$;

create or replace function office_cancel(p_meet uuid) returns void language plpgsql security definer set search_path = public as $$
declare m dmeet;
begin
  select * into m from dmeet where id = p_meet and office for update;
  if not found or m.guest_id is distinct from app_uid() then raise exception '只能取消本人的预约' using errcode = '42501'; end if;
  if m.status <> 'booked' then raise exception '这次预约已经办结或取消'; end if;
  if app_now() >= m.starts_at then raise exception '已经开始，不能取消'; end if;
  update dmeet set status = 'cancelled', closed_by = app_uid(), closed_at = now(), close_note = '本人取消' where id = p_meet;
end $$;
select expose('office_refresh()', 'office_book(text, uuid, text, text)', 'office_move(uuid, text)', 'office_cancel(uuid)');

create or replace function pg_temp.fn_sub(p_fn text, p_done text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_done in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0775：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
-- 视图里的几处一起换，换好了再建
create or replace function pg_temp.view_sub(p_view text, p_done text, p_subs text[]) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  if position(p_done in d) > 0 then return; end if;
  for i in 1..array_length(p_subs, 1) loop
    x := replace(d, p_subs[i][1], p_subs[i][2]);
    if x = d then raise exception '0775：% 找不到要改的地方：%', p_view, left(p_subs[i][1], 60); end if;
    d := x;
  end loop;
  execute format('create or replace view %s as %s', p_view, d);
end $$;
-- 逾期面谈的「改约一次」不管 Office Hour；取消时说清是哪一种；退组前的 1v1 不拿 Office Hour 顶
select pg_temp.fn_sub('dmeet_rebook(uuid,text)', 'm.office', 'if m.rebooked_at is not null', 'if m.office then raise exception ''Office Hour 请点「改时间」''; end if;
  if m.rebooked_at is not null');
select pg_temp.fn_sub('dmeet_close(uuid,text,text)', 'm.office', '''%s（北京时间）的面谈已取消：%s'', to_char(m.starts_at at time zone ''Asia/Shanghai'', ''MM-DD HH24:MI''), nt)',
  '''%s（北京时间）的%s已取消：%s'', to_char(m.starts_at at time zone ''Asia/Shanghai'', ''MM-DD HH24:MI''), case when m.office then '' Office Hour '' else ''面谈'' end, nt)');
select pg_temp.fn_sub('center_talk_on(center_decision)', 'm.office', 'where m.status = ''done''', 'where m.status = ''done'' and not m.office');
-- 排逾期面谈和 Office Hour 用同一把锁
select pg_temp.fn_sub('dmeet_book(uuid)', 'pg_advisory_xact_lock', 'select x into st from dmeet_free(', 'perform pg_advisory_xact_lock(hashtextextended(''dmeet:'' || tk.assigner_id::text, 0));
  select x into st from dmeet_free(');
select pg_temp.fn_sub('cron_hourly_worker()', 'officeSync', '''chatSync''', '''chatSync'', ''officeSync''');

-- ---------- 写飞书日历 ----------
create or replace function trg_dmeet_cal() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.office then return new; end if;
  if tg_op = 'INSERT' then
    new.cal_state := 'queued'; new.cal_ver := 1; new.cal_next_at := now(); return new;
  end if;
  -- 还没开始写就取消了：不用写
  if new.status = 'cancelled' and old.status = 'booked' and new.cal_event_id is null and new.cal_tries = 0 and new.cal_ver = 1 then new.cal_state := null; return new; end if;
  -- 时间改了（在飞书上改的，cal_starts_at 一起改过，不用再写）；取消了、日历上还有或正在写的
  if (new.status = 'booked' and (new.starts_at, new.minutes) is distinct from (old.starts_at, old.minutes) 
      and not ((new.starts_at, new.minutes) is not distinct from (new.cal_starts_at, new.cal_minutes) and (new.cal_starts_at, new.cal_minutes) is distinct from (old.cal_starts_at, old.cal_minutes)))
     or (new.status = 'cancelled' and old.status = 'booked' and (new.cal_event_id is not null or new.cal_state = 'queued')) then
    -- 正在写的那一次还没回来：等它（cal_next_at 是它的租期），回来时版本对不上会再写
    new.cal_ver := old.cal_ver + 1; new.cal_tries := 0; new.cal_error := null;
    new.cal_next_at := case when old.cal_state = 'queued' and old.cal_tries > 0 and old.cal_error is null then greatest(coalesce(old.cal_next_at, now()), now()) else now() end;
    new.cal_state := 'queued';
  end if;
  return new;
end $$;
drop trigger if exists dmeet_cal_queue on dmeet;
create trigger dmeet_cal_queue before insert or update of status, starts_at, minutes on dmeet for each row execute function trg_dmeet_cal();
create or replace function trg_due_dmeet_cal() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform due_wake('officeSync', new.cal_next_at);
  return null;
end $$;
drop trigger if exists due_dmeet_cal on dmeet;
create trigger due_dmeet_cal after insert or update of cal_state, cal_ver, cal_next_at, status, starts_at on dmeet for each row
  when (new.office and new.cal_state = 'queued') execute function trg_due_dmeet_cal();

-- 取要写的：拿走的两分钟内别的一轮不再拿。已经过去的预约不再建日程
create or replace function office_cal_todo() returns table (meet_id uuid, ver int, act text, event_id text, guest_name text, guest_open_id text, unit text, topic text, draft_url text, start_ts bigint, end_ts bigint)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update dmeet set cal_state = null, cal_next_at = null where office and cal_state = 'queued' and status <> 'cancelled' and starts_at + make_interval(mins => minutes) <= app_now();
  -- 取消了、又一直没有日程编号的，试三次就算
  update dmeet set cal_state = null, cal_next_at = null where office and cal_state = 'queued' and status = 'cancelled' and cal_event_id is null and cal_tries >= 3 and cal_next_at <= now();
  return query
    with t as (
      update dmeet m set cal_tries = m.cal_tries + 1, cal_error = null, cal_next_at = now() + interval '2 minutes'
      where m.id in (select x.id from dmeet x where x.office and x.cal_state = 'queued' and x.cal_next_at <= now() and x.host_id = office_host() order by x.cal_next_at limit 10 for update skip locked)
      returning m.*)
    select t.id, t.cal_ver, case when t.status = 'cancelled' then 'delete' else 'upsert' end, t.cal_event_id, g.name, g.feishu_open_id, p.code || ' ' || p.name, t.topic, t.draft_url,
      extract(epoch from t.starts_at)::bigint, extract(epoch from t.starts_at + make_interval(mins => t.minutes))::bigint
    from t join app_user g on g.id = t.guest_id left join project p on p.id = t.unit_id;
end $$;
-- p_start、p_end 是这一次写进日历的时间
create or replace function office_cal_done(p_meet uuid, p_ver int, p_act text, p_ok boolean, p_error text, p_event text, p_url text, p_start bigint, p_end bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m dmeet; same boolean; ev text := nullif(p_event, '');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from dmeet where id = p_meet and office for update;
  if not found then return; end if;
  same := m.cal_ver = p_ver;
  update dmeet set
    cal_event_id = case when p_ok and p_act = 'delete' then null else coalesce(ev, m.cal_event_id) end,
    cal_starts_at = case when p_ok and p_act = 'delete' then null when p_ok then to_timestamp(p_start) else m.cal_starts_at end,
    cal_minutes = case when p_ok and p_act = 'delete' then null when p_ok then ((p_end - p_start) / 60)::int else m.cal_minutes end,
    meeting_url = case when p_ok and p_act = 'delete' then null when p_url ~ '^https://[^[:space:]]+$' and length(p_url) <= 500 then p_url else m.meeting_url end,
    cal_state = case when same and p_ok then 'ok' else 'queued' end,
    cal_error = case when same and not p_ok then left(coalesce(p_error, '写入失败'), 300) end,
    cal_next_at = case when same and p_ok then null when same then now() + least(interval '60 minutes', interval '5 minutes' * power(2, greatest(m.cal_tries - 1, 0))) else now() end
  where id = p_meet;
end $$;

-- 飞书日历的忙碌时段：整份替换；读不到的只记原因，下次读成之前不再给时段
create or replace function office_cal_target() returns table (host_id uuid, age_s int, from_at timestamptz, to_at timestamptz) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select h, coalesce(extract(epoch from now() - c.ok_at), 1e9)::int, now(), greatest(office_to(), now() + interval '1 day') from office_host() h left join dmeet_cal c on c.host_id = h
    where h is not null and exists (select 1 from dmeet_slot s where s.host_id = h);
end $$;
create or replace function office_cal_save(p_host uuid, p_busy jsonb, p_error text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dmeet:' || p_host::text, 0));
  if p_error is not null or jsonb_typeof(p_busy) is distinct from 'array' then
    insert into dmeet_cal (host_id, error, error_at) values (p_host, left(coalesce(p_error, '读到的格式不对'), 300), now())
      on conflict (host_id) do update set error = excluded.error, error_at = excluded.error_at;
    return;
  end if;
  delete from dmeet_cal_busy where host_id = p_host;
  -- 正则自己建的日程不算忙：起止时刻一样的，有几条自己的就去掉几条
  insert into dmeet_cal_busy (host_id, starts_at, ends_at)
  select p_host, x.s, x.e from (select (b->>'s')::timestamptz s, (b->>'e')::timestamptz e, row_number() over (partition by (b->>'s')::timestamptz, (b->>'e')::timestamptz) rn from jsonb_array_elements(p_busy) b) x
  where x.e > x.s and x.rn > (select count(*) from dmeet m where m.host_id = p_host and m.cal_event_id is not null and m.cal_starts_at = x.s and m.cal_starts_at + make_interval(mins => m.cal_minutes) = x.e);
  insert into dmeet_cal (host_id, ok_at) values (p_host, now()) on conflict (host_id) do update set ok_at = now(), error = null, error_at = null;
end $$;
-- 对回来：还没开始、日历上有日程的
create or replace function office_cal_watch() returns table (meet_id uuid, event_id text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select m.id, m.cal_event_id from dmeet m where m.office and m.status = 'booked' and m.cal_state = 'ok' and m.cal_event_id is not null and m.starts_at > app_now() and m.host_id = office_host() order by m.starts_at limit 50;
end $$;
create or replace function office_cal_seen(p_meet uuid, p_event text, p_gone boolean, p_start bigint, p_end bigint) returns void language plpgsql security definer set search_path = public as $$
declare m dmeet; st timestamptz := to_timestamp(p_start); mi int := ((p_end - p_start) / 60)::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from dmeet where id = p_meet and office for update;
  if not found or m.status <> 'booked' or m.cal_state is distinct from 'ok' or m.cal_event_id is distinct from p_event then return; end if;
  if p_gone then
    update dmeet set status = 'cancelled', closed_at = now(), close_note = '在飞书日历上取消', cal_event_id = null, cal_starts_at = null, cal_minutes = null, meeting_url = null where id = p_meet;
    perform notify_user_link(m.guest_id, format('%s（北京时间）的 Office Hour 已取消', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/meet', null);
  elsif st is not null and mi > 0 and (st, mi) is distinct from (m.cal_starts_at, m.cal_minutes) then
    begin
      update dmeet set starts_at = st, minutes = mi, cal_starts_at = st, cal_minutes = mi, cal_error = null where id = p_meet;
    exception when unique_violation then
      update dmeet set cal_error = '飞书日历上改到了另一次预约的时间，没有跟着改' where id = p_meet;
      return;
    end;
    perform notify_user_link(m.guest_id, format('Office Hour 改到 %s（北京时间）', to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/meet', null);
  end if;
end $$;
revoke execute on function trg_dmeet_cal(), trg_due_dmeet_cal(), office_cal_todo(), office_cal_done(uuid, int, text, boolean, text, text, text, bigint, bigint), office_cal_target(), office_cal_save(uuid, jsonb, text), office_cal_watch(), office_cal_seen(uuid, text, boolean, bigint, bigint) from public;

-- ---------- 页面 ----------
create or replace function office_state_row() returns table (can_book boolean, is_host boolean, host_name text, host_place jsonb, my_place jsonb, ready boolean, minutes int, lead_hours int, window_days int, minutes_ra int, minutes_senior int, mine uuid, cal_ok_at timestamptz, cal_error text)
language sql stable security definer set search_path = public as $$
  select office_can_book(), coalesce(h = app_uid(), false), (select name from app_user where id = h), user_place(h, app_today()), user_place(app_uid(), app_today()), office_fresh() and exists (select 1 from dmeet_slot s where s.host_id = h),
    office_minutes(), office_lead_hours(), office_window_days(), d_param_num('office_minutes_ra', 30)::int, d_param_num('office_minutes_senior', 60)::int, office_mine(),
    case when app_role() = 'director' then c.ok_at end, case when app_role() = 'director' then case when h is null then '还没有授权飞书日历' else c.error end end
  from (select office_host() h) x left join dmeet_cal c on c.host_id = x.h where app_uid() is not null $$;
create or replace function office_free_rows() returns table (starts_at timestamptz) language sql stable security definer set search_path = public as $$
  select x from office_free(office_host(), app_uid(), office_from(), office_to(), coalesce((select minutes from dmeet where id = office_mine()), office_minutes()), office_mine()) x where office_can_book() and office_fresh() $$;
grant execute on function office_state_row(), office_free_rows(), office_units() to app_api;
revoke execute on function office_state_row(), office_free_rows() from public;
create or replace view api.office_state as select * from office_state_row();
create or replace view api.office_free as select * from office_free_rows();
create or replace view api.office_unit as select * from office_units();
grant select on api.office_state, api.office_free, api.office_unit to app_api;

select pg_temp.view_sub('api.dmeet', 'm.office', array[
  ['m.guest_id = app_uid() AND m.status = ''booked''::text AND m.rebooked_at IS NULL', 'NOT m.office AND m.guest_id = app_uid() AND m.status = ''booked''::text AND m.rebooked_at IS NULL'],
  [E'AS guest_place\n', E'AS guest_place,\n m.office, m.unit_id, un.code as unit_code, un.name as unit_name, m.topic, m.draft_url, m.meeting_url,\n m.office and m.guest_id = app_uid() and m.status = ''booked'' and app_now() < m.starts_at as can_move,\n m.cal_state, case when app_role() = ''director'' then m.cal_error end as cal_error\n'],
  ['LEFT JOIN director_task_item i ON', E'LEFT JOIN project un ON un.id = m.unit_id\n LEFT JOIN director_task_item i ON']]);
select pg_temp.view_sub('todo_src_w_dmeet', 'm.office', array[
  ['format(''面谈：', 'case when m.office then format(''Office Hour：%s（北京时间%s）%s，%s'', to_char(m.starts_at at time zone ''Asia/Shanghai'', ''MM-DD HH24:MI''), local_times(m.starts_at, array[m.host_id, m.guest_id]), case when u.uid = m.host_id then ''与'' || g.name else ''与'' || h.name end, m.topic) else format(''面谈：'],
  ['COALESCE(t.title, ''—''::text)) AS title', 'COALESCE(t.title, ''—''::text)) end AS title']]);
