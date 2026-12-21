-- 正则服务登录用的数据库账号 zhengze_app：只有 app_api 的权限（与线上 Worker 经 Hyperdrive 以 app_api 连接时相同）。
-- 由中心负责人本人在 NAS 上执行一次（见 docs/nas-deploy.md 第四节第 2 步），口令由本人生成，除 secrets.env 外不写进任何文件：
--   PW=$(openssl rand -hex 32)
--   sudo docker exec -i clain-db psql -X -U postgres -d postgres -v app_pw="$PW" < sql/zhengze-app-role.sql
--   echo "$PW"    # 抄进 secrets.env 的 ZHENGZE_DB_URL，然后 unset PW、清屏
-- 可重复执行：已存在则只改口令和设置。
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    raise exception 'clain-db 里没有 app_api 角色，先确认数据已导入';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'zhengze_app') then
    create role zhengze_app login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls connection limit 30;
  end if;
end $$;
alter role zhengze_app password :'app_pw';
-- noinherit + 只给 SET：本身没有任何表权限，连上后切到 app_api 才有；业务代码每个事务开头也会再切一次 app_api，两道都在
grant app_api to zhengze_app with inherit false, set true;
alter role zhengze_app set role = 'app_api';
alter role zhengze_app set statement_timeout = '60s';
alter role zhengze_app set idle_in_transaction_session_timeout = '300s';
-- 核对：应只看到 app_api 一行，inherit 为 f
select r.rolname as granted, m.inherit_option as inherit, m.set_option as can_set
  from pg_auth_members m join pg_roles r on r.oid = m.roleid
 where m.member = 'zhengze_app'::regrole;
