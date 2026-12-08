-- 安全加固（12-08，Supabase 安全提醒 rls_disabled_in_public）。
-- 0004 的本意：Supabase 自带的 anon / authenticated 角色没有任何权限，正则只经 app_api 连接。
-- 但 public 模式的默认权限会给之后新建的表、函数、序列自动授予 anon / authenticated，
-- 累计 175 张表、300 多个函数对它们开着；其中 feedback_route、selection_reminder_log、token_param 三张表还没开行级权限。
-- 这里一次收干净，并改掉默认权限，以后新建的对象不再自动授予。函数默认对 PUBLIC 可执行、public 模式默认对 PUBLIC 开放用法，
-- anon 经 PUBLIC 仍能调函数，所以把 public 模式的用法只留给 app_api（已有明确授权）和 service_role。正则本身不用 anon / authenticated，行为不变。

do $$ declare t record; begin
  for t in select schemaname, tablename from pg_tables where schemaname = 'public' and not rowsecurity loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
  end loop;
end $$;

grant usage on schema public to app_api;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant usage on schema public to service_role; end if; end $$;
revoke usage on schema public from public;

do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('revoke all on all functions in schema public from %I', r);
      execute format('revoke usage on schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
      execute format('alter default privileges in schema public revoke all on functions from %I', r);
    end if;
  end loop;
end $$;
