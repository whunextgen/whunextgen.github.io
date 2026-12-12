-- 联动修补第三轮 u 线（三）：财务人事会议按规则排期
--   财务人事会议原来只按中心日历上的标题读进来，页面上没有排期入口。现在可以设规则：每周一次（与第一次同一个星期几），
--   由中心负责人或秘书岗在「财务人事会议」页设；往后八周自动排出并写到中心日历。
--   改日子：往后没单独改过的各场跟着改，不在新规则上的撤掉并通知（正则建的日程从日历上删掉）；
--   之前从日历读进来、不在规则上的场次也一起撤掉，之后日历上规则以外日子的旧重复日程不再读进来（单独改过时间的那一次照读）。
--   日历上别人建的日程正则不删，只是不再读进来。
--   meeting_series.rule 加 weekly，series_step 给出间隔天数。

alter table meeting_series drop constraint if exists meeting_series_rule_check;
alter table meeting_series add constraint meeting_series_rule_check check (rule in ('biweekly', 'weekly'));

create or replace function series_step(p_rule text) returns int
language sql immutable as $$ select case p_rule when 'weekly' then 7 else 14 end $$;

create or replace function series_materialize() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r meeting_series; d date; k int := 0; v_id uuid; from_d date := token_period(app_today()); ns meeting_session; st int;
begin
  for r in select * from meeting_series where active loop
    st := series_step(r.rule);
    d := r.anchor + (greatest(0, ceil((from_d - r.anchor) / st::numeric))::int * st);
    while d <= app_today() + 56 loop
      ns := null;
      ns.kind := r.kind; ns.series_id := r.id; ns.slot := d; ns.held_on := d; ns.minutes := r.minutes; ns.theme := r.title; ns.source := 'series';
      ns.starts_at := case when r.start_time is not null then (d + r.start_time) at time zone 'Asia/Shanghai' end;
      ns.scheduled_by := case when r.kind = 'finance' then r.updated_by end;
      v_id := session_create(ns, true);
      if v_id is not null then k := k + 1; end if;
      d := d + st;
    end loop;
  end loop;
  return k;
end $$;

create or replace function save_meeting_series(p_kind text, p_anchor date, p_time text, p_minutes integer, p_title text DEFAULT NULL::text, p_active boolean DEFAULT true)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare r meeting_series; tm time; th text := nullif(btrim(coalesce(p_title, '')), ''); m meeting_session; st timestamptz; stp int;
begin
  if not can_run_meeting(p_kind, null) then raise exception '讲座由人事岗、联席会议由中心助理、财务人事会议由秘书岗或中心负责人设规则' using errcode = '42501'; end if;
  if p_kind not in ('lecture', 'council', 'finance') then raise exception '按规则排期的只有周日讲座、联席会议和财务人事会议'; end if;
  if p_anchor is null then raise exception '请填写第一次的日期'; end if;
  if nullif(btrim(coalesce(p_time, '')), '') is not null then
    if btrim(p_time) !~ '^[0-9]{1,2}:[0-9]{2}(:00)?$' then raise exception '时间请写成 时:分，如 14:00'; end if;
    tm := btrim(p_time)::time;
  end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if th is not null and length(th) > 120 then raise exception '题目不得超过 120 个字'; end if;
  insert into meeting_series (kind, rule, anchor, start_time, minutes, title, active, updated_by)
  values (p_kind, case when p_kind = 'finance' then 'weekly' else 'biweekly' end, p_anchor, tm, p_minutes, th, coalesce(p_active, true), app_uid())
  on conflict (kind) do update set rule = excluded.rule, anchor = excluded.anchor, start_time = excluded.start_time, minutes = excluded.minutes, title = excluded.title,
    active = excluded.active, updated_by = excluded.updated_by, updated_at = now()
  returning * into r;
  stp := series_step(r.rule);
  -- 财务人事会议：此前从日历读进来的往后各场，在规则上的归入规则，不在的一并撤掉
  if r.kind = 'finance' then
    update meeting_session x set series_id = r.id, slot = x.held_on, updated_at = now()
    where x.kind = 'finance' and x.series_id is null and x.status = 'scheduled' and x.held_on >= app_today() and r.active and (x.held_on - r.anchor) % stp = 0
      and not exists (select 1 from meeting_session y where y.series_id = r.id and y.slot = x.held_on);
  end if;
  -- 往后没单独改过的各场：不在新规则上的、或规则停用的，撤掉（发过通知的改为取消）；在规则上的跟着改时间
  for m in select * from meeting_session where (series_id = r.id or (r.kind = 'finance' and kind = 'finance' and series_id is null))
             and status = 'scheduled' and not moved and held_on >= app_today() for update loop
    if not r.active and m.series_id is null then continue; end if;
    if not r.active or (coalesce(m.slot, m.held_on) - r.anchor) % stp <> 0 then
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

create or replace view api.meeting_series as
 SELECT id,
    kind,
    anchor,
    (EXTRACT(dow FROM anchor))::integer AS weekday,
    to_char((start_time)::interval, 'HH24:MI'::text) AS start_time,
    minutes,
    title,
    active,
    can_run_meeting(kind, NULL::text) AS can_run,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = r.updated_by)) AS updated_by_name,
    ( SELECT min(m.held_on) AS min
           FROM meeting_session m
          WHERE ((m.series_id = r.id) AND (m.status = 'scheduled'::text) AND (m.held_on >= app_today()))) AS next_on,
    rule
   FROM meeting_series r
  WHERE (app_role() IS NOT NULL);

-- 中心日历读进来：财务人事会议按规则排期时，规则以外日子的旧重复日程不再读进来
create or replace function public.calendar_pull_save(p_items jsonb)
 RETURNS TABLE(session_id uuid, cal_event_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare it jsonb; m meeting_session; ns meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; cfp timestamptz; u text; d date; zid text; zpw text; ti text;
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
        -- 财务人事会议按规则排期时（u 线 0572）：规则以外日子上的日历日程（多是改日子前留下的旧重复日程）不再读进来；单独改过时间的那一次照读
        if mk.kind = 'finance' and not coalesce(case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean end, false)
           and exists (select 1 from meeting_series r where r.kind = 'finance' and r.active and (d - r.anchor) % series_step(r.rule) <> 0) then continue; end if;
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        ns := null;
        ns.kind := mk.kind; ns.seminar := mk.seminar; ns.held_on := d; ns.starts_at := st; ns.minutes := coalesce(mins, 60); ns.cfp_until := cfp; ns.source := 'calendar';
        ns.cal_event_id := it->>'id'; ns.cal_url := u; ns.cal_start := st; ns.cal_end := en; ns.cal_seen_at := now();
        ns.cfp_basis := case when mk.kind = 'seminar' then app_now() end; ns.zoom_id := zid; ns.zoom_pwd := zpw; ns.cal_title := ti;
        ns.cal_exception := case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean end;
        perform session_create(ns, false);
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
end $function$;
