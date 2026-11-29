-- 会议的主持人与参会人（中心负责人 2026-11-30）：正则以中心负责人的身份建的会，他本人不去；
-- 为了别人不必「等组织者开会」，把办会的人加为参会人并尽量设为指定主持人：研讨会是该研讨会的组织者，联席会议是中心助理（能主持联席会议的），
-- 周日讲座是人事岗；研讨会选了飞书群的、联席会议选了群的，把群也加为参会人。用的是各人在正则这个应用下的飞书 open_id，没有的跳过。
-- 组织者或研讨会的群变了，往后在日历上的、正则建的那几场重新写一遍（加上新的人；已经不是组织者的不从日历上移除）。

create function session_attendees(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; users text[];
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session;
  if not found then return null; end if;
  select coalesce(array_agg(distinct u.feishu_open_id), '{}') into users
  from app_user u
  where u.active and u.feishu_open_id like 'ou\_%' and u.role <> 'director'
    and case m.kind
      when 'seminar' then exists (select 1 from seminar_organizer o where o.seminar = m.seminar and o.user_id = u.id)
      when 'council' then user_perm(u.id, 'budget.evaluate')
      else user_perm(u.id, 'people.manage') end;
  return jsonb_build_object('users', to_jsonb(users),
    'chat', case m.kind when 'seminar' then (select chat_id from seminar where code = m.seminar) when 'council' then council_chat() end);
end $$;
select expose('session_attendees(uuid)');

-- 组织者、研讨会的群变了：往后、正则建的那几场重新写到日历上
create function session_hosts_changed(p_kind text, p_seminar text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  for m in select * from meeting_session where kind = p_kind and seminar is not distinct from p_seminar and status = 'scheduled' and own_event and cal_event_id is not null and held_on >= app_today() loop
    perform calendar_enqueue(m.id, 'upsert');
  end loop;
end $$;
revoke all on function session_hosts_changed(text, text) from public;
create function trg_organizer_hosts() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform session_hosts_changed('seminar', coalesce(new.seminar, old.seminar));
  return null;
end $$;
create trigger organizer_hosts after insert or delete on seminar_organizer for each row execute function trg_organizer_hosts();
create function trg_seminar_chat_hosts() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.chat_id is distinct from old.chat_id then perform session_hosts_changed('seminar', new.code); end if;
  return null;
end $$;
create trigger seminar_chat_hosts after update of chat_id on seminar for each row execute function trg_seminar_chat_hosts();
revoke all on function trg_organizer_hosts() from public;
revoke all on function trg_seminar_chat_hosts() from public;
