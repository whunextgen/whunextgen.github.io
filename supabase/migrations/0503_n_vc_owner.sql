-- n 线：设置里指定的视频会议主持人停用（或没有飞书编号）后，日程改由排期的人建会，并告知排期的人和中心负责人去重新指定
-- 原来 calendar_push_todo 取指定的人，停用后取不到编号就为空，日程不带会议主持人，也没人知道

-- 每个场次发一次事件 session.vc_owner_fallback（data：指定的人、改用的人）；由事件规则私信
create or replace function public.calendar_push_todo()
 returns table(job_id bigint, act text, session_id uuid, cal_event_id text, summary text, description text, start_ts bigint, end_ts bigint, all_day date, owner_union_id text, calendar_id text, page text, own_event boolean)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare vc uuid := (select (value #>> '{}')::uuid from path_param where key = 'calendar_vc_owner');
        vc_ok boolean; ids bigint[]; s record;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  vc_ok := vc is not null and exists (select 1 from app_user u where u.id = vc and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null);
  with t as (
    update calendar_job j set attempts = j.attempts + 1
    where j.id in (select q.id from calendar_job q where q.status = 'queued' order by q.id limit 10 for update skip locked)
    returning j.id)
  select array_agg(t.id) into ids from t;
  -- 指定了主持人却用不了：改用排期的人，每个场次记一次事件
  if vc is not null and not vc_ok then
    for s in select distinct m.id, m.scheduled_by from calendar_job j join meeting_session m on m.id = j.session_id where j.id = any (ids) loop
      if not exists (select 1 from object_event e where e.obj_kind = 'session' and e.obj_id = s.id and e.event = 'vc_owner_fallback'
                       and e.data->>'configured' = vc::text) then
        perform emit_event('session', s.id, 'vc_owner_fallback', null, null, jsonb_build_object('configured', vc, 'used', s.scheduled_by));
      end if;
    end loop;
  end if;
  return query
    select j.id, j.act, m.id, m.cal_event_id, session_summary(m),
      concat_ws(E'\n',
        case when m.kind = 'seminar' then format('报告截止：%s（北京时间）', bj_at(m.cfp_until)) end,
        case when m.kind = 'seminar' then '报告申请：在正则「阶段稿与质疑」页提交本期阶段稿，再点「提交报告申请」。' end,
        m.note, '由正则排期，改时间请在正则里改或直接改这个日程。'),
      extract(epoch from m.starts_at)::bigint, extract(epoch from session_end(m))::bigint,
      case when m.starts_at is null then m.held_on end,
      (select coalesce(u.feishu_union_id, u.feishu_open_id) from app_user u where u.id = case when vc_ok then vc else m.scheduled_by end and u.active),
      (select value #>> '{}' from path_param where key = 'calendar_id'),
      case when m.kind = 'seminar' then '#/seminar/' || m.seminar end, m.own_event
    from calendar_job j join meeting_session m on m.id = j.session_id where j.id = any (ids) order by j.id;
end $function$;

-- 事件处理：私信排期的人（这一场由你主持建会）；中心负责人同一位指定的人一天只提醒一次
create or replace function h_n_vc_owner_fallback(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; who text := (select name from app_user where id = (e.data->>'configured')::uuid);
        d uuid;
begin
  select * into m from meeting_session where id = e.obj_id;
  if m.id is null then return; end if;
  perform notify_obj(m.scheduled_by,
    format('视频会议主持人改由你担任：「%s」的日程原定由%s建会，%s的账号已停用或没有飞书编号，这一场改由排期的你建会、主持。', session_summary(m), coalesce(who, '指定的主持人'), coalesce(who, '对方')),
    'session', m.id, null, null);
  if exists (select 1 from object_event x where x.event = 'vc_owner_fallback' and x.obj_kind = 'session' and x.id < e.id
               and x.data->>'configured' = e.data->>'configured' and x.at > now() - interval '1 day') then return; end if;
  for d in select id from app_user where active and role = 'director' loop
    perform notify_obj(d,
      format('待重新指定视频会议主持人：设置里指定的主持人%s账号已停用或没有飞书编号，正则排的会暂由各场排期的人建会。请在「迭代」页周日讲座排期下的「视频会议主持人」重新指定，或改为不指定。', coalesce('「' || who || '」', '')),
      'session', m.id, '#/iterate', '去重新指定');
  end loop;
end $$;
revoke all on function h_n_vc_owner_fallback(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('session', 'vc_owner_fallback', 'h_n_vc_owner_fallback', '指定的视频会议主持人停用：私信排期的人和中心负责人')
on conflict (obj_kind, event, handler) do nothing;

-- 改为「不指定」时原来写进空值、违反非空约束报错；改写 json 的 null。指定的人须有飞书编号，否则建不了会
create or replace function public.set_calendar_vc_owner(p_user uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人指定' using errcode = '42501'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '人员不存在'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and coalesce(feishu_union_id, feishu_open_id) is not null) then
    raise exception '这位成员还没有用飞书登录过正则，不能担任视频会议主持人'; end if;
  update path_param set value = coalesce(to_jsonb(p_user), 'null'::jsonb) where key = 'calendar_vc_owner';
end $function$;
