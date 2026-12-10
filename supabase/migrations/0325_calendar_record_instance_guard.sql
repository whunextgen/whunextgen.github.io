-- 开自动录制时只改「编号里的时间就是这一次实际开始时间」的那几次（2026-12-10）。
-- 飞书重复日程某一次的编号是「日程编号_原定开始时间」。日程整体改过时间后，读日历拿到的编号仍是旧时间（实测：
-- 财务人事会议实际 18:00，编号是 17:00）。按这种编号去改，飞书会在旧时间另造一场例外，日历上一周出现两场。
-- 改法：编号里的时间与读到的开始时间对不上的，不逐个改（随日程本身生效）。
create or replace function calendar_record_todo() returns table (root_event_id text, zoom boolean, instances text[]) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    with t as (update calendar_record r set tries = r.tries + 1 where r.status = 'queued' returning r.root_event_id, r.created_at)
    select t.root_event_id,
           exists (select 1 from meeting_session m where calendar_root_id(m.cal_event_id) = t.root_event_id and m.zoom_id is not null),
           array(select m.cal_event_id from meeting_session m where calendar_root_id(m.cal_event_id) = t.root_event_id and m.cal_event_id <> t.root_event_id
                   and m.status = 'scheduled' and m.starts_at > app_now()
                   and substring(m.cal_event_id from '_([0-9]+)$') = extract(epoch from coalesce(m.cal_start, m.starts_at))::bigint::text
                 order by m.starts_at limit 20)
    from t order by t.created_at;
end $$;
