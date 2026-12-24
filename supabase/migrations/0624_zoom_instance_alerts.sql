-- issue #273：Zoom 凭证失败要提醒，参会人和逐字稿按会议实例编号存
-- 指南：不涉及（凭证告警与会议实例存储不改变指南操作入口或参数）
-- 新增实例级表：同一个 Zoom 会议号反复使用时不再混在一起

create table if not exists zoom_instance_attend (
  event_id      uuid not null references attend_event(id) on delete cascade,
  instance_uuid text not null,
  emails        text[] not null default '{}',
  names         text[] not null default '{}',
  saved_at      timestamptz not null default now(),
  primary key (event_id, instance_uuid)
);
select seal('zoom_instance_attend');

create table if not exists zoom_instance_transcript (
  event_id      uuid not null references attend_event(id) on delete cascade,
  instance_uuid text not null,
  source        text not null default 'zoom',
  body          text,
  note          text,
  fetched_at    timestamptz not null default now(),
  primary key (event_id, instance_uuid, source)
);
select seal('zoom_instance_transcript');

-- 一天一次：Zoom 凭证缺失、过期或权限不足时提醒中心负责人和本场组织者
create or replace function zoom_credential_alert(p_event uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_key text := format('zoom_cred_alert_%s_%s', p_event, p_kind);
  v_text text;
  v_user uuid;
  v_org uuid;
begin
  if p_kind is null then return; end if;
  if exists (select 1 from path_param where key = v_key and (value #>> '{}')::timestamptz > now() - interval '1 day') then return; end if;
  insert into path_param(key, value) values (v_key, to_jsonb(now()::text))
    on conflict (key) do update set value = excluded.value;
  v_text := format('Zoom 凭证需要尽快处理（%s）：请检查 Zoom 服务端应用的账号编号、客户端编号和密钥，或确认已授予读取参会报告和会议录制的权限。',
    case p_kind when 'missing' then '未配置' when 'expired' then '过期或无效' when 'forbidden' then '权限不足' else '校验失败' end);
  for v_user in select u.id from app_user u where u.active and user_perm(u.id, 'director') loop
    perform notify_obj(v_user, v_text, 'attend_event', p_event, '#/');
  end loop;
  select m.scheduled_by into v_org from meeting_session m where m.event_id = p_event;
  if v_org is not null and not exists (select 1 from app_user u where u.id = v_org and not u.active) then
    perform notify_obj(v_org, v_text, 'attend_event', p_event, '#/');
  end if;
end $$;

drop function if exists zoom_instance_attend_save(uuid, uuid, text[], text[]);
drop function if exists zoom_instance_attend_save(uuid, text, text[], text[]);
create or replace function zoom_instance_attend_save(p_event uuid, p_instance text, p_emails text[], p_names text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_instance is null or btrim(p_instance::text) = '' then return; end if;
  insert into zoom_instance_attend (event_id, instance_uuid, emails, names)
  values (p_event, left(p_instance::text, 200), coalesce(p_emails, '{}'::text[]), coalesce(p_names, '{}'::text[]))
  on conflict (event_id, instance_uuid) do update set emails = excluded.emails, names = excluded.names, saved_at = now();
end $$;

drop function if exists zoom_instance_transcript_save(uuid, uuid, text, text, text);
drop function if exists zoom_instance_transcript_save(uuid, text, text, text, text);
create or replace function zoom_instance_transcript_save(p_event uuid, p_instance text, p_source text, p_body text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_instance is null or btrim(p_instance::text) = '' then return; end if;
  insert into zoom_instance_transcript (event_id, instance_uuid, source, body, note, fetched_at)
  values (p_event, left(p_instance::text, 200), coalesce(nullif(btrim(p_source), ''), 'zoom'), nullif(btrim(coalesce(p_body, '')), ''), left(p_note, 300), now())
  on conflict (event_id, instance_uuid, source) do update set body = excluded.body, note = excluded.note, fetched_at = now();
end $$;

revoke all on function zoom_credential_alert(uuid, text), zoom_instance_attend_save(uuid, text, text[], text[]), zoom_instance_transcript_save(uuid, text, text, text, text) from public;
