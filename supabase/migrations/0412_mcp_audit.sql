-- 正则 MCP 的留痕（联动 x 线）
--   一、读取也记：log_api_read 按令牌、操作、日累计到 api_read_day；同一令牌同一操作 10 分钟内只在 api_call 记一条（抽样），
--       读得再多 api_call 也不会被刷满。
--   二、经令牌做的事带来源：Worker 在令牌请求的事务里设 app.via = 'token:<令牌编号>'，
--       audit_log.via 随之记下，api_call.via 记 mcp / rest / aldine_agent。
--   三、正则签给 Aldine 等应用的登录记进 oidc_login：origin = browser（本人浏览器）或 agent（正则替令牌持有人代登录，带令牌编号）。

alter table audit_log add column if not exists via text;
alter table api_call add column if not exists via text;

create or replace function trg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(coalesce(new, old));
begin
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), tg_op, tg_table_name, nullif(j->>'id', '')::uuid,
          case tg_op when 'UPDATE' then jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)) else j end,
          nullif(current_setting('app.via', true), ''));
  return coalesce(new, old);
end $$;

create or replace function app_via() returns text language sql stable as $$ select nullif(current_setting('app.via', true), '') $$;

-- 写操作照旧经 log_api_call；来源从 app.via 推出（mcp 为默认）
create or replace function log_api_call(p_token uuid, p_action text, p_ok boolean, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from api_token where id = p_token and user_id = app_uid()) then raise exception '令牌与身份不符' using errcode = '42501'; end if;
  insert into api_call (token_id, user_id, action, ok, error, via)
  values (p_token, app_uid(), left(p_action, 80), p_ok, left(p_error, 300), coalesce(nullif(current_setting('app.channel', true), ''), 'mcp'));
end $$;

create table if not exists api_read_day (
  token_id uuid not null references api_token(id),
  user_id  uuid not null references app_user(id),
  day      date not null,
  action   text not null,
  calls    int not null default 0,
  rows     bigint not null default 0,
  last_at  timestamptz not null default now(),
  primary key (token_id, day, action)
);
select seal('api_read_day');

create or replace function log_api_read(p_token uuid, p_action text, p_rows int default null) returns void
language plpgsql security definer set search_path = public as $$
declare a text := left(coalesce(p_action, '?'), 80);
begin
  if not exists (select 1 from api_token where id = p_token and user_id = app_uid()) then raise exception '令牌与身份不符' using errcode = '42501'; end if;
  insert into api_read_day (token_id, user_id, day, action, calls, rows) values (p_token, app_uid(), app_today(), a, 1, coalesce(p_rows, 0))
  on conflict (token_id, day, action) do update set calls = api_read_day.calls + 1, rows = api_read_day.rows + coalesce(p_rows, 0), last_at = now();
  if not exists (select 1 from api_call where token_id = p_token and action = a and at > now() - interval '10 minutes') then
    insert into api_call (token_id, user_id, action, ok, error, via)
    values (p_token, app_uid(), a, true, null, coalesce(nullif(current_setting('app.channel', true), ''), 'mcp'));
  end if;
end $$;

create or replace view api.api_read_day as
  select r.token_id, t.name as token_name, r.user_id, u.name as user_name, r.day, r.action, r.calls, r.rows, r.last_at, (r.user_id = app_uid()) as mine
    from api_read_day r join api_token t on t.id = r.token_id join app_user u on u.id = r.user_id
   where app_role() is not null and (r.user_id = app_uid() or has_perm('user.manage'))
   order by r.day desc, r.calls desc limit 1000;
grant select on api.api_read_day to app_api;

-- ---------- 正则签发的登录 ----------
create table if not exists oidc_login (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  user_id   uuid not null references app_user(id),
  client    text not null,
  origin    text not null check (origin in ('browser', 'agent')),
  token_id  uuid references api_token(id)
);
create index if not exists oidc_login_user on oidc_login (user_id, at desc);
select seal('oidc_login');

-- 换令牌时由 Worker 调：本人浏览器登录不带令牌；代登录带令牌，令牌须是本人的
create or replace function oidc_login_log(p_client text, p_token uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_token is not null and not exists (select 1 from api_token where id = p_token and user_id = app_uid()) then raise exception '令牌与身份不符' using errcode = '42501'; end if;
  insert into oidc_login (user_id, client, origin, token_id) values (app_uid(), left(coalesce(p_client, '?'), 40), case when p_token is null then 'browser' else 'agent' end, p_token);
  delete from oidc_login where at < now() - interval '180 days';
end $$;

create or replace view api.oidc_login as
  select l.id, l.at, l.user_id, u.name as user_name, l.client, l.origin, l.token_id, t.name as token_name, (l.user_id = app_uid()) as mine
    from oidc_login l join app_user u on u.id = l.user_id left join api_token t on t.id = l.token_id
   where app_role() is not null and (l.user_id = app_uid() or has_perm('user.manage'))
   order by l.at desc limit 500;
grant select on api.oidc_login to app_api;

-- api_call 视图末尾加来源
create or replace view api.api_call as
  select c.id, c.token_id, t.name as token_name, c.user_id, u.name as user_name, c.action, c.ok, c.error, c.at, (c.user_id = app_uid()) as mine, c.via
    from api_call c join api_token t on t.id = c.token_id join app_user u on u.id = c.user_id
   where app_role() is not null and (c.user_id = app_uid() or has_perm('user.manage'))
   order by c.at desc limit 500;
