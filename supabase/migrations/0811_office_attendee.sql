-- 0811 Office Hour 写日历时加参会人：改给跨应用通用的 union_id，没有的才给 open_id。
-- 档案里的 open_id 是登录用的那个飞书应用的，日历用的是另一个应用，飞书不认（99992361 open_id cross app）。
-- 指南：不涉及（修复，用法不变）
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
    select t.id, t.cal_ver, case when t.status = 'cancelled' then 'delete' else 'upsert' end, t.cal_event_id, g.name, coalesce(g.feishu_union_id, g.feishu_open_id), p.code || ' ' || p.name, t.topic, t.draft_url,
      extract(epoch from t.starts_at)::bigint, extract(epoch from t.starts_at + make_interval(mins => t.minutes))::bigint
    from t join app_user g on g.id = t.guest_id left join project p on p.id = t.unit_id;
end $$;
