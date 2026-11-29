-- 报告截止默认改为开会前 2 小时（中心负责人 2026-11-30）：原来默认开会前 24 小时；征稿卡片仍在开会前 72 小时发。
--   一、排期、改期时报告截止空着的，默认开会前 2 小时（原来必填）；从中心日历读进来的研讨会，报告截止默认开会前 2 小时；
--       日历上改了时间的，截止原是默认（开会前 2 小时）的跟着挪，组织者自己定的截止照旧处理。
--   二、截止前提醒的规则不变，仍随截止走：截止前约 24 小时提醒一次，征稿到截止不足 24 小时的不提醒。
--       截止改为开会前 2 小时后，开会前 72 小时征稿、开会前约 26 小时提醒。
--   三、往后的研讨会里，报告截止还是原来默认值（开会前 24 小时）的，改为开会前 2 小时；组织者自己定的不动。
--       已经提醒过的不会再提醒（提醒记录不清）。改动不发更改通知：征稿上原写的截止更早，延后对投稿的人只有好处。
--   以下三个函数照最新定义（0252）全文重写，只改报告截止的默认值。

create or replace function public.schedule_session(p_kind text, p_seminar text, p_on date, p_time text, p_minutes integer, p_cfp_on date DEFAULT NULL::date, p_cfp_time text DEFAULT NULL::text, p_theme text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; sem text := case when p_kind = 'seminar' then p_seminar end;
begin
  if not can_run_meeting(p_kind, p_seminar) then raise exception '研讨会由该研讨会的组织者、讲座由人事岗、联席会议由中心助理排期' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council') then raise exception '会议类别不对'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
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
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if session_clash(p_kind, sem, st, p_on, null) then raise exception '前后两小时内已排了一场，请改那一场'; end if;
  insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, theme, note, scheduled_by, cfp_basis)
  values (p_kind, sem, p_on, st, p_minutes, cfp, th, nt, app_uid(), null) returning id into v_id;
  perform calendar_enqueue(v_id, 'upsert');
  -- 征稿（联席会议通知）在开会前 72 小时由定时任务发，日历上的视频会议建好后连同会议链接一起发；已不足 72 小时、又没设中心日历的当即发
  if session_soon(st) and (select value #>> '{}' from path_param where key = 'calendar_id') is null then perform session_send_cfp(v_id); end if;
  return v_id;
end $$;

create or replace function public.edit_session(p_id uuid, p_on date, p_time text, p_minutes integer, p_cfp_on date DEFAULT NULL::date, p_cfp_time text DEFAULT NULL::text, p_theme text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare m meeting_session; st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from meeting_session where id = p_id for update;
  if not found or not can_run_meeting(m.kind, m.seminar) then raise exception '由排期的岗位修改' using errcode = '42501'; end if;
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
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if session_clash(m.kind, m.seminar, st, p_on, m.id) then raise exception '前后两小时内已排了一场'; end if;
  update meeting_session set held_on = p_on, starts_at = st, minutes = p_minutes, cfp_until = cfp, theme = th, note = nt, moved = true, updated_at = now() where id = p_id;
  perform session_notify_change(p_id, m.starts_at, m.cfp_until);
  perform calendar_enqueue(p_id, 'upsert');
end $$;

create or replace function public.calendar_pull_save(p_items jsonb)
 RETURNS TABLE(session_id uuid, cal_event_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare it jsonb; m meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; v_id uuid; cfp timestamptz; u text; d date;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(x->>'id'), '{}') into ids from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce(x->>'status', '') <> 'cancelled';
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'id', '') = '' or length(it->>'id') > 200 then continue; end if;
    st := case when jsonb_typeof(it->'start') = 'number' then to_timestamp((it->>'start')::bigint) end;
    en := case when jsonb_typeof(it->'end') = 'number' then to_timestamp((it->>'end')::bigint) end;
    mins := case when st is not null and en is not null then least(480, greatest(15, (extract(epoch from en - st) / 60)::int)) end;
    u := case when it->>'url' ~ '^https://\S+$' and length(it->>'url') <= 500 then it->>'url' end;
    select * into m from meeting_session where meeting_session.cal_event_id = it->>'id' for update;
    if not found then
      if it->>'status' = 'cancelled' or st is null or st <= app_now() then continue; end if;
      select * into mk from calendar_match(it->>'summary');
      if mk.kind is null then continue; end if;
      d := (st at time zone 'Asia/Shanghai')::date;
      select * into m from meeting_session x where x.kind = mk.kind and x.seminar is not distinct from mk.seminar and x.status = 'scheduled'
        and (x.cal_event_id is null or not (x.cal_event_id = any(ids)))
        and ((x.starts_at is not null and abs(extract(epoch from x.starts_at - st)) < 7200) or (x.held_on = d and (x.starts_at is null or x.cal_event_id is not null)))
        order by (x.cal_event_id is null), abs(extract(epoch from coalesce(x.starts_at, st) - st)) limit 1 for update;
      if not found then
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        if cfp <= app_now() then cfp := app_now() + (st - app_now()) / 2; end if;
        insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, source, cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, cfp_basis)
        values (mk.kind, mk.seminar, d, st, coalesce(mins, 60), cfp, 'calendar', it->>'id', u, st, en, now(), case when mk.kind = 'seminar' then app_now() end);
        continue;
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), cal_url = coalesce(u, cal_url) where id = m.id;
    if it->>'status' = 'cancelled' then perform calendar_event_gone(m.id); continue; end if;
    if m.status = 'scheduled' and st is not null and (st is distinct from m.cal_start or en is distinct from m.cal_end or m.cal_event_id is distinct from it->>'id')
       and not exists (select 1 from calendar_job j where j.session_id = m.id and j.status = 'queued') then
      update meeting_session set cal_start = st, cal_end = en where id = m.id;
      if st > app_now() and (st is distinct from m.starts_at or mins is distinct from m.minutes) then
        cfp := case when m.kind = 'seminar' then case when m.cfp_until = m.starts_at - interval '2 hours' then st - interval '2 hours' when m.cfp_until < st then m.cfp_until else st - (m.starts_at - m.cfp_until) end end;
        if m.kind = 'seminar' and (cfp >= st or cfp is null) then cfp := st - interval '1 hour'; end if;
        update meeting_session set held_on = (st at time zone 'Asia/Shanghai')::date, starts_at = st, minutes = coalesce(mins, minutes), cfp_until = cfp, moved = true, updated_at = now() where id = m.id;
        perform session_notify_change(m.id, m.starts_at, m.cfp_until);
      end if;
    end if;
  end loop;
  return query select x.id, x.cal_event_id from meeting_session x
    where x.cal_event_id is not null and x.status = 'scheduled' and not (x.cal_event_id = any(ids)) and x.held_on between app_today() and app_today() + 59
      and not exists (select 1 from calendar_job j where j.session_id = x.id and j.status = 'queued');
end $$;

-- 三、往后、还没开的研讨会：报告截止仍是原来默认值（开会前 24 小时）的，改为开会前 2 小时
update meeting_session set cfp_until = starts_at - interval '2 hours', updated_at = now()
where kind = 'seminar' and status = 'scheduled' and starts_at > now() and cfp_until = starts_at - interval '24 hours';
