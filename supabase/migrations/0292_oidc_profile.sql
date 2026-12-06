-- 正则作为 OIDC 身份提供方（0292）：NAS 上的 Aldine 等服务凭正则登录，每位成员一个自己的账号。
--   签发身份令牌时要本人的编号、姓名、邮箱（飞书登录时记下的）和是否启用。api.me 不带邮箱、也不返回已停用的账号，这里单开一个只读函数，
--   只返回当前身份（app.uid）本人这一行。
create function oidc_profile() returns table (id uuid, name text, email text, active boolean) language sql stable security definer set search_path = public as $$
  select u.id, u.name, u.email, u.active from app_user u where u.id = app_uid()
$$;
select expose('oidc_profile()');
