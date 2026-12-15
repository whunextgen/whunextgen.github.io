-- issue #274：日历写入失败满 5 次进排期人待办；妙记没共享给正则时提醒组织者；取不到正则凭证时协助群告警
-- 指南：不涉及（同步告警与待办接入不改变指南操作入口或参数）
-- 新增待办来源按 todo_src_* + rebuild_my_todo() 既有做法接入

create or replace view todo_src_z_calendar_failed as
select distinct on (u.id, m.id)
       u.id as user_id,
       'calendar_push_failed'::text as kind,
       'meeting_session'::text as obj_kind,
       m.id as obj_id,
       case when m.kind = 'council' then format('中心日历写入失败满 5 次：联席会议「%s」，请检查日历权限或到会议排期页核对', session_summary(m))
            else format('中心日历写入失败满 5 次：研讨会「%s」，请检查日历权限或到会议排期页核对', session_summary(m)) end as title,
       case when m.kind = 'council' then '#/council' when m.seminar is not null then '#/seminar/' || m.seminar else '#/' end as link,
       j.created_at as since,
       m.held_on as due
from calendar_job j
join meeting_session m on m.id = j.session_id
join app_user u on u.active and u.id = m.scheduled_by
where j.status = 'failed' and j.attempts >= 5
order by u.id, m.id, j.created_at desc;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('calendar_push_failed', '日历失败', 'warn', '核对', 46, '中心日历写入失败，待排期人核对 {n} 场')
on conflict (kind) do nothing;

-- 一天一次：取不到正则应用凭证时在协助群告警，不只记日志
create or replace function regular_credential_alert(p_key text, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_key text := format('regular_cred_alert_%s_%s', left(coalesce(p_key, ''), 80), coalesce(p_kind, 'tenant'));
  v_text text;
begin
  if exists (select 1 from path_param where key = v_key and (value #>> '{}')::timestamptz > now() - interval '1 day') then return; end if;
  insert into path_param(key, value) values (v_key, to_jsonb(now()::text))
    on conflict (key) do update set value = excluded.value;
  v_text := format('取不到正则的应用凭证（%s）：请在正则飞书设置中检查应用编号和密钥，检查后再重试同步', coalesce(p_kind, 'tenant'));
  insert into feishu_outbox(target, payload) values ('assist', jsonb_build_object('text', v_text, 'kind', 'alert'));
end $$;

-- 一天一次：妙记没共享给正则时提醒本场组织者共享
create or replace function minutes_share_alert(p_event uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_key text := format('minutes_share_alert_%s', p_event);
  v_text text := '妙记没有共享给正则（2091005）：请把妙记共享给正则后重试取逐字稿';
  v_user uuid;
begin
  if exists (select 1 from path_param where key = v_key and (value #>> '{}')::timestamptz > now() - interval '1 day') then return; end if;
  insert into path_param(key, value) values (v_key, to_jsonb(now()::text))
    on conflict (key) do update set value = excluded.value;
  for v_user in
    select distinct u.id from app_user u
    where u.active and (
      u.id in (select m.scheduled_by from meeting_session m where m.event_id = p_event and m.scheduled_by is not null)
      or exists (select 1 from meeting_session m join seminar_organizer o on o.seminar = m.seminar where m.event_id = p_event and o.user_id = u.id)
    )
  loop
    perform notify_obj(v_user, v_text, 'attend_event', p_event, '#/');
  end loop;
end $$;

revoke all on function regular_credential_alert(text, text), minutes_share_alert(uuid) from public;

select rebuild_my_todo();
