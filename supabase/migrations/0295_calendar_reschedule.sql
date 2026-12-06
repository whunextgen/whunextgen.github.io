-- 日历上重复日程删了重建、改了时间的，当作改期（2026-12-04 金融研讨会）：组织者在中心日历上把每周五 20:00 的例会改为从 12-11 起每周五 17:00，
-- 正则同步后把原有排期全部取消、再按新日程新建，挂在原排期上的报告丢失；新建的 12-04 那场报告截止被设在同步时刻附近（19:20 左右），
-- 中间一段时间页面上一场排期都没有，取消通知也照发。
--   原因：一、同一轮里读到的旧日程（已取消）排在新日程前面时，先把原排期取消了，新日程对不上、只好新建；
--         二、旧日程删了、新日程下一轮才读到的，旧日程这一轮已被当作删除取消（发取消通知、报告改挂），下一轮新日程只能新建；
--         三、新建时报告截止已过的，截止被挪到「现在」与开会之间。
--   一、同一轮读到的日程，先办没取消的、再办取消的：删了重建的新日程先对上同一研讨会（同一类会）同一天的原排期，改原排期的时间和会议链接。
--   二、日历上的日程删了（读到已取消、逐个查已删，或写日历时日程已不在）：原排期先取消，取消通知和报告改挂暂缓 30 分钟（开会时间先到的，到开会时间）。
--       这期间日历上同一研讨会（同一类会）同一天出现新日程的，恢复原排期、当作改期：时间、会议链接按新日程，原排期上的报告、议程、征稿状态都在，
--       不发取消通知（72 小时内改了时间的照旧发更改通知）。到时仍没有对上的，才算确实取消：发取消通知，挂在上面的报告申请改挂这一期的下一场。
--   三、改期、新建时的报告截止：原是默认（开会前 2 小时）的按新时间开会前 2 小时；组织者自己定的按原来的提前量（原截止距开会多久）挪；
--       新建的一律开会前 2 小时，已过的就是已截止，不再挪到同步时刻之后。
--   以下 calendar_pull_save、calendar_event_gone、trg_session_pitches 照最新定义（0259、0252、0291）全文重写；meeting_schedule_tick 加一行。

alter table meeting_session add column cal_gone_at timestamptz;   -- 日历上的日程删了、同步时取消的时刻；取消通知发出前不为空

-- 日历上被删的日程：取消对应的一场，取消通知和报告改挂暂缓（见 calendar_gone_settle）
create or replace function public.calendar_event_gone(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session for update;
  if not found then return; end if;
  update meeting_session set cal_event_id = null, cal_start = null, cal_end = null where id = p_session;
  if m.status <> 'scheduled' then return; end if;
  update meeting_session set status = 'cancelled', cal_gone_at = app_now(), updated_at = now() where id = p_session;
end $$;

-- 定时任务：同步时取消的，30 分钟（开会时间先到的，到开会时间）内日历上没有同一天的新日程对上，才算确实取消：发取消通知，报告申请改挂下一场
create function calendar_gone_settle() returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for m in select * from meeting_session s where s.status = 'cancelled' and s.cal_gone_at is not null
             and (app_now() >= s.cal_gone_at + interval '30 minutes' or app_now() >= coalesce(s.starts_at, s.held_on::timestamp at time zone 'Asia/Shanghai')) for update loop
    update meeting_session set cal_gone_at = null where id = m.id;
    if m.kind = 'seminar' then
      update snapshot_pitch set session_id = null where session_id = m.id and meeting_id is null and status in ('pending','accepted');
    end if;
    perform session_notify_cancel(m.id, '中心日历上的日程已删除');
    k := k + 1;
  end loop;
  return k;
end $$;
revoke all on function calendar_gone_settle() from public;

-- 排期取消、未开：挂在上面的报告申请改挂这一期的下一场；同步时取消、还在暂缓的不改挂（恢复原排期时报告仍在）
create or replace function trg_session_pitches() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.kind = 'seminar' and old.status = 'scheduled' and new.status in ('cancelled','missed') and new.cal_gone_at is null then
    update snapshot_pitch set session_id = null where session_id = old.id and meeting_id is null and status in ('pending','accepted');
  end if;
  return new;
end $$;

create or replace function public.calendar_pull_save(p_items jsonb)
 RETURNS TABLE(session_id uuid, cal_event_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare it jsonb; m meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; cfp timestamptz; u text; d date; zid text; zpw text;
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
        -- 报告截止开会前 2 小时；已过的就是已截止（0295）
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        insert into meeting_session (kind, seminar, held_on, starts_at, minutes, cfp_until, source, cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, cfp_basis, zoom_id, zoom_pwd)
        values (mk.kind, mk.seminar, d, st, coalesce(mins, 60), cfp, 'calendar', it->>'id', u, st, en, now(), case when mk.kind = 'seminar' then app_now() end, zid, zpw);
        continue;
      end if;
      -- 同步时取消的：恢复原排期，当作改期（报告、议程、征稿状态都在，不发取消通知）
      if m.status = 'cancelled' then
        update meeting_session set status = 'scheduled', cal_gone_at = null, updated_at = now() where id = m.id;
        update calendar_job set last_error = null where calendar_job.session_id = m.id and last_error = '日历上的日程已删除';
        m.status := 'scheduled';
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间、会议链接以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null, cal_url = u where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), zoom_id = zid, zoom_pwd = zpw,
      cal_url = case when zid is null and m.zoom_id is not null then u else coalesce(u, cal_url) end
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
end $$;

-- 定时任务：自动取消没有报告申请的研讨会之前，先办暂缓到时的日历取消
do $$
declare d text := pg_get_functiondef('public.meeting_schedule_tick()'::regprocedure); n text;
begin
  n := replace(d, 'k := k + session_auto_cancel_empty();', 'k := k + calendar_gone_settle();' || E'\n  ' || 'k := k + session_auto_cancel_empty();');
  if n = d then raise exception 'meeting_schedule_tick 没有改上'; end if;
  execute n;
end $$;
