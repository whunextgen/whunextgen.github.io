// 0307：anon / authenticated 进不了 public 模式，所有表都开着行级权限，之后新建的表也不再自动授予
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const db = new PGlite();
let n = 0; const ok = (c, m) => { if (!c) { console.error('失败：' + m); process.exit(1); } n++; };
await db.exec(`create role anon nologin; create role authenticated nologin; create role app_api nologin; create role worker_login login in role app_api;
  create schema api; grant usage on schema api to app_api; grant usage on schema public to app_api;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create table token_param (k text primary key, v numeric);
  create table feedback_route (page text primary key);
  create function f() returns int language sql security definer as 'select 1';
  insert into token_param values ('a', 1);
  create view api.tp as select k, v, public.f() as one from public.token_param; grant select on api.tp to app_api;`);
ok((await db.query(`select has_table_privilege('anon','token_param','SELECT') v`)).rows[0].v === true, '前提：anon 原本能读');
await db.exec(readFileSync(new URL('../supabase/migrations/0307_lock_anon.sql', import.meta.url), 'utf8'));
for (const r of ['anon', 'authenticated']) {
  ok((await db.query(`select has_schema_privilege('${r}','public','USAGE') v`)).rows[0].v === false, `${r} 没有 public 用法`);
  for (const t of ['token_param', 'feedback_route']) for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])
    ok((await db.query(`select has_table_privilege('${r}','${t}','${p}') v`)).rows[0].v === false, `${r} 对 ${t} 没有 ${p}`);
}
for (const r of ['anon', 'authenticated']) ok((await db.query(`select has_function_privilege('${r}','public.f()','EXECUTE') and has_schema_privilege('${r}','public','USAGE') v`)).rows[0].v === false, `${r} 调不到 public 函数`);
await db.exec(`set role worker_login`);
ok((await db.query(`select one from api.tp`)).rows[0].one === 1, 'app_api 成员照常读 api 视图并调 public 函数');
ok((await db.query(`select public.f() v`)).rows[0].v === 1, 'app_api 照常直接调 public 函数');
await db.exec(`reset role`);
ok((await db.query(`select count(*)::int c from pg_tables where schemaname='public' and not rowsecurity`)).rows[0].c === 0, '全部开行级权限');
await db.exec(`create table later (x int)`);
ok((await db.query(`select has_table_privilege('anon','later','SELECT') v`)).rows[0].v === false, '新表不再自动授予 anon');
ok(readdirSync(new URL('../supabase/migrations/', import.meta.url)).includes('0307_lock_anon.sql'), '迁移在');
console.log(`lock-anon：${n} 项断言全部通过`);
