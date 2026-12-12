-- 0333 Aldine 授权码只能用一次、email_verified 按实际填（联动计划第 0 阶段 0-4），登录版本号带进 OIDC（0-3）
--   一、换令牌时记下用过的授权码（只存摘要），到期前同一个码第二次来一律拒绝。
--   二、邮箱是否已验证：只有飞书登录时带来的企业邮箱与账号邮箱一致才算已验证（app_user.verified_email 记最近一次登录的企业邮箱）。
--       中心负责人预先登记、或之后改过的邮箱，在下次飞书登录对上之前不算已验证。
--   三、oidc_profile 多给两列：email_verified、session_version（授权码和访问令牌里带着版本号，停用、离开、改角色后作废）。

alter table app_user add column if not exists verified_email text;

create table if not exists oidc_code_used (
  hash       text primary key check (hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
select seal('oidc_code_used');

-- 系统身份调用：第一次用返回 true，用过的返回 false；顺带清掉过期的
create or replace function oidc_code_use(p_hash text, p_expires timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from oidc_code_used where expires_at < now() - interval '5 minutes';
  insert into oidc_code_used (hash, expires_at) values (lower(p_hash), coalesce(p_expires, now() + interval '5 minutes')) on conflict do nothing;
  return found;
end $$;

-- 飞书登录后记下这次带来的企业邮箱（没有企业邮箱的记空）
create or replace function email_verified_save(p_user uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update app_user set verified_email = nullif(lower(btrim(coalesce(p_email, ''))), '') where id = p_user and verified_email is distinct from nullif(lower(btrim(coalesce(p_email, ''))), '');
end $$;

drop function if exists oidc_profile();
create function oidc_profile() returns table (id uuid, name text, email text, active boolean, email_verified boolean, session_version int)
language sql stable security definer set search_path = public as $$
  select u.id, u.name, u.email, u.active,
         u.email is not null and u.verified_email is not null and lower(btrim(u.email)) = u.verified_email,
         u.session_version
  from app_user u where u.id = app_uid()
$$;
