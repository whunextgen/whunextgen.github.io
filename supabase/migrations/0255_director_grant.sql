-- 正则以中心负责人的身份办事（中心负责人 2026-11-30）：中心日历「CLAIN日历」归中心负责人所有，正则的应用身份只能读、写不进去
-- （飞书 191002 no calendar access_role，日历也不能把机器人加为共享成员）。改为中心负责人在正则上授权一次（飞书用户授权），
-- 此后正则以他的身份：一、写中心日历（新建、改、删日程，含重复日程的某一次）；二、建会时由他做视频会议的主持人并开自动录制；
-- 三、读他名下的妙记逐字稿。没有授权或授权失效时，照旧用应用身份。
--   令牌：飞书给的刷新令牌每用一次就换新的。定时任务在访问令牌到期前换新，新的刷新令牌和访问令牌一起存（加密后存，明文不进数据库），
--   按版本号原子更新，同时跑的两轮不会互相覆盖。换不了（授权被撤销、过期）的，标为失效，并通知中心负责人一次重新授权。
--   授权和撤销只由中心负责人本人办理，授权的飞书账号须是本人。

create table feishu_user_grant (
  purpose         text primary key check (purpose = 'director'),
  user_id         uuid not null references app_user(id),
  feishu_name     text check (feishu_name is null or length(feishu_name) <= 80),
  scopes          text check (scopes is null or length(scopes) <= 2000),
  refresh_cipher  text check (refresh_cipher is null or length(refresh_cipher) <= 4000),
  access_cipher   text check (access_cipher is null or length(access_cipher) <= 4000),
  access_expires_at  timestamptz,
  refresh_expires_at timestamptz,
  status          text not null default 'active' check (status in ('active','error','revoked')),
  version         int not null default 1,
  granted_at      timestamptz not null default now(),
  refreshed_at    timestamptz,
  last_error      text check (last_error is null or length(last_error) <= 300),
  error_notified_at timestamptz
);
select seal('feishu_user_grant');
-- 审计只记谁在什么时候授权、撤销，不记密文
create function trg_grant_audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status or old.granted_at is distinct from new.granted_at then
    insert into audit_log (actor, action, entity, entity_id, detail)
    values (app_uid(), lower(tg_op), 'feishu_user_grant', new.user_id, jsonb_build_object('status', new.status, 'scopes', new.scopes, 'granted_at', new.granted_at));
  end if;
  return null;
end $$;
create trigger grant_audit after insert or update on feishu_user_grant for each row execute function trg_grant_audit();
revoke all on function trg_grant_audit() from public;

-- 授权：中心负责人本人，用本人的飞书账号；令牌由接口层加密后传进来。授权后，之前写不进中心日历的待办重新排队
create function director_grant_set(p_union_id text, p_open_id text, p_name text, p_scopes text, p_refresh_cipher text, p_access_cipher text,
  p_access_expires timestamptz, p_refresh_expires timestamptz) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人本人授权' using errcode = '42501'; end if;
  if not exists (select 1 from app_user where id = app_uid() and ((p_union_id is not null and feishu_union_id = p_union_id) or (p_open_id is not null and feishu_open_id = p_open_id))) then
    raise exception '请用本人的飞书账号授权'; end if;
  if coalesce(p_refresh_cipher, '') !~ '^v1\.' or coalesce(p_access_cipher, '') !~ '^v1\.' then raise exception '授权没有拿到可以续期的令牌，请重新授权（须勾选「保持授权」）'; end if;
  insert into feishu_user_grant (purpose, user_id, feishu_name, scopes, refresh_cipher, access_cipher, access_expires_at, refresh_expires_at, status, version, granted_at, refreshed_at, last_error, error_notified_at)
  values ('director', app_uid(), left(p_name, 80), left(p_scopes, 2000), p_refresh_cipher, p_access_cipher, p_access_expires, p_refresh_expires, 'active', 1, now(), now(), null, null)
  on conflict (purpose) do update set user_id = excluded.user_id, feishu_name = excluded.feishu_name, scopes = excluded.scopes, refresh_cipher = excluded.refresh_cipher,
    access_cipher = excluded.access_cipher, access_expires_at = excluded.access_expires_at, refresh_expires_at = excluded.refresh_expires_at, status = 'active',
    version = feishu_user_grant.version + 1, granted_at = now(), refreshed_at = now(), last_error = null, error_notified_at = null;
  update calendar_job set status = 'queued', attempts = 0, last_error = null where status = 'failed';
end $$;

create function director_grant_revoke() returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人本人撤销' using errcode = '42501'; end if;
  update feishu_user_grant set status = 'revoked', refresh_cipher = null, access_cipher = null, access_expires_at = null, refresh_expires_at = null,
    version = version + 1, last_error = null where purpose = 'director';
  if not found then raise exception '还没有授权'; end if;
end $$;

-- 定时任务：取授权（密文），版本号用于原子更新
create function director_grant_get() returns table (user_id uuid, status text, version int, refresh_cipher text, access_cipher text, access_expires_at timestamptz, refresh_expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select g.user_id, g.status, g.version, g.refresh_cipher, g.access_cipher, g.access_expires_at, g.refresh_expires_at from feishu_user_grant g where g.purpose = 'director';
end $$;

-- 换新成功：只有版本号对得上才写（同时跑的另一轮已经换过的，这一轮作废），新令牌和到期时间一起写
create function director_grant_refreshed(p_version int, p_refresh_cipher text, p_access_cipher text, p_access_expires timestamptz, p_refresh_expires timestamptz, p_scopes text default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_refresh_cipher, '') !~ '^v1\.' or coalesce(p_access_cipher, '') !~ '^v1\.' then return false; end if;
  update feishu_user_grant set refresh_cipher = p_refresh_cipher, access_cipher = p_access_cipher, access_expires_at = p_access_expires, refresh_expires_at = p_refresh_expires,
    scopes = coalesce(left(p_scopes, 2000), scopes), version = version + 1, refreshed_at = now(), last_error = null, error_notified_at = null
  where purpose = 'director' and version = p_version and status = 'active';
  return found;
end $$;

-- 换新失败：记下原因；授权已失效的（被撤销、过期）标为失效，并通知中心负责人一次去重新授权
create function director_grant_failed(p_version int, p_error text, p_dead boolean) returns void language plpgsql security definer set search_path = public as $$
declare g feishu_user_grant; oid text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_user_grant set last_error = left(coalesce(p_error, '换新令牌失败'), 300), status = case when p_dead then 'error' else status end
  where purpose = 'director' and version = p_version returning * into g;
  if not found or not p_dead or g.error_notified_at is not null then return; end if;
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = g.user_id and active;
  if oid is not null then
    insert into feishu_outbox (target, payload, user_id) values (oid, jsonb_build_object('text',
      format('授权待重新办理：正则以你的身份管理中心日历和会议妙记的授权已失效（%s）。在此之前，中心日历写不进去、会议妙记读不到。请在「快照与质疑」页点「授权正则」重新授权', left(coalesce(p_error, ''), 80)),
      'url', '#/iterate', 'btn', '重新授权', 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), g.user_id);
  end if;
  update feishu_user_grant set error_notified_at = now() where purpose = 'director';
end $$;

-- 中心负责人看授权情况（不含令牌）
create view api.director_grant as
  select g.feishu_name, (select name from app_user where id = g.user_id) as user_name, g.scopes, g.status, g.granted_at, g.refreshed_at,
         g.access_expires_at, g.refresh_expires_at, g.last_error
  from feishu_user_grant g where app_role() = 'director';
grant select on api.director_grant to app_api;

select expose('director_grant_set(text, text, text, text, text, text, timestamptz, timestamptz)', 'director_grant_revoke()',
  'director_grant_get()', 'director_grant_refreshed(int, text, text, timestamptz, timestamptz, text)', 'director_grant_failed(int, text, boolean)');

-- 授权前写不进中心日历而失败的待办（联席会议 12-31、医疗 12-31、金融 01-01 的删除）重新排队；授权后还会再排一次
update calendar_job set status = 'queued', attempts = 0, last_error = null where status = 'failed';
