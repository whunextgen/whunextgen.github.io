#!/bin/bash
# 只在数据目录第一次初始化时执行（postgres 镜像的 /docker-entrypoint-initdb.d 规矩）。
# 一、Supabase 自带的几个角色：迁移里按「有就收回权限」写的（0004、0307、0623），这里建成无登录的空角色，迁移在这里的效果与 Supabase 上一致；
#     导入 Supabase 的数据时，转储里偶尔出现的 OWNER / GRANT 也不会因为角色不存在而报错。
# 二、app_api：接口层角色（0004 也会建，这里先建好，便于下一步授予）；
# 三、zhengze_app：正则服务登录用的账号，本身没有任何表权限，连上后切到 app_api（与 Cloudflare 上经 Hyperdrive 以 app_api 连接的权限相同）。
set -euo pipefail
: "${ZHENGZE_APP_PASSWORD:?请在 db.env 里设置 ZHENGZE_APP_PASSWORD}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v app_pw="$ZHENGZE_APP_PASSWORD" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'app_api') then create role app_api nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'zhengze_app') then create role zhengze_app login noinherit; end if;
end $$;
alter role zhengze_app password :'app_pw';
grant app_api to zhengze_app;
-- 连上就是 app_api 的权限（noinherit + 业务代码在每个事务开头 set role app_api，两道都在）
alter role zhengze_app set role = 'app_api';
alter role zhengze_app set statement_timeout = '60s';
SQL
