-- 研究线（c）一：研究单元绑定一个 Aldine 项目；Aldine 作者按单点登录编号认人
-- 1. project.aldine_project_id 是绑定（与原来的 aldine_main 同值，两列互相跟着改，页面和接口照旧读 aldine_main）
-- 2. 绑定只由负责人或中心负责人设、改；交阶段稿（网页、MCP、智能体）只认绑定的项目，没绑定的交稿时写回绑定
-- 3. person.aldine_sub / aldine_names：成员经正则登录 Aldine 时记下单点登录编号和发给 Aldine 的名字，提交作者按它对人

-- ---------- 列 ----------
alter table project add column if not exists aldine_project_id text check (aldine_project_id ~ '^[a-z0-9]{4,20}$');
update project set aldine_project_id = aldine_main where aldine_main is not null and aldine_project_id is null;

alter table person add column if not exists aldine_sub text;
alter table person add column if not exists aldine_names text[] not null default '{}';
alter table person add column if not exists aldine_seen_at timestamptz;

-- 两列跟着改：改了哪一列以哪一列为准；课题（layer=big）不绑。排在 unit_basics 之后（触发器按名字先后）
create or replace function trg_zz_aldine_bind() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.aldine_project_id := coalesce(new.aldine_project_id, new.aldine_main);
  elsif new.aldine_project_id is distinct from old.aldine_project_id then
    null;
  elsif new.aldine_main is distinct from old.aldine_main then
    new.aldine_project_id := new.aldine_main;
  end if;
  if new.layer is distinct from 'paper' then new.aldine_project_id := null; end if;
  new.aldine_main := new.aldine_project_id;
  return new;
end $$;
drop trigger if exists zz_aldine_bind on project;
create trigger zz_aldine_bind before insert or update of layer, aldine_main, aldine_project_id on project
  for each row execute function trg_zz_aldine_bind();

create or replace function unit_aldine(p_unit uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select aldine_project_id from project where id = p_unit and layer = 'paper'
$$;

-- 同一个 Aldine 项目只绑一个没结束的研究单元
create or replace function aldine_bound_elsewhere(p_unit uuid, p_aldine text) returns text
language sql stable security definer set search_path to 'public' as $$
  select name from project where aldine_project_id = p_aldine and id <> p_unit and layer = 'paper' and active limit 1
$$;

-- 设、改、清绑定：负责人或中心负责人
create or replace function set_unit_aldine(p_unit uuid, p_aldine text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; v text := lower(nullif(btrim(coalesce(p_aldine, '')), '')); other text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '研究单元绑定的 Aldine 项目由负责人或中心负责人设定' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，绑定不再修改'; end if;
  if v is not null and v !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号是 4 到 20 位小写字母或数字，在 Aldine 项目地址 /p/ 后面'; end if;
  if v is not distinct from p.aldine_project_id then return; end if;
  other := aldine_bound_elsewhere(p_unit, v);
  if other is not null then raise exception '这个 Aldine 项目已绑定研究单元「%」，一个项目只绑一个研究单元', other; end if;
  update project set aldine_project_id = v where id = p_unit;
  perform emit_event('unit', p_unit, case when v is null then 'aldine_unbound' else 'aldine_bound' end, p.aldine_project_id, v, jsonb_build_object('by', 'owner'));
end $$;

-- 基本项：aldine_main 改为经绑定的入口（只有负责人、中心负责人能改）；其余两项照旧
create or replace function public.set_unit_basic(p_unit uuid, p_field text, p_value text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p project; v text := nullif(btrim(coalesce(p_value, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_field in ('aldine_main', 'aldine_project_id') then perform set_unit_aldine(p_unit, v); return; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_edit_unit_basics(p_unit) then raise exception '研究单元的基本项由负责人、名单里的人和中心负责人修改' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，基本项不再修改'; end if;
  if p_field = 'repo_url' then
    if v is not null and (v !~ '^https://[^[:space:]]+$' or length(v) > 500) then raise exception '代码仓库链接须以 https:// 开头，不含空格，不超过 500 个字符'; end if;
    update project set repo_url = v where id = p_unit;
  elsif p_field = 'target_venue' then
    if v is not null and length(v) > 100 then raise exception '目标会议不超过 100 个字'; end if;
    update project set target_venue = v where id = p_unit;
  else
    raise exception '只能改绑定的 Aldine 项目（aldine_main）、代码仓库（repo_url）、目标会议（target_venue）';
  end if;
end $function$;

-- 交稿用的项目：已绑定的只认绑定；没绑定的，交稿时写回绑定（该项目没被别的研究单元绑着）
create or replace function aldine_bind_for_submit(p_unit uuid, p_aldine text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b text; other text;
begin
  select aldine_project_id into b from project where id = p_unit and layer = 'paper' for update;
  if b is not null then
    if b <> p_aldine then raise exception '本研究单元绑定的 Aldine 项目是 %，只能从这个项目交；要换项目，请负责人先在研究单元主页改绑定', b; end if;
    return;
  end if;
  other := aldine_bound_elsewhere(p_unit, p_aldine);
  if other is not null then raise exception '这个 Aldine 项目已绑定研究单元「%」，不能交到这里', other; end if;
  update project set aldine_project_id = p_aldine where id = p_unit;
  perform emit_event('unit', p_unit, 'aldine_bound', null, p_aldine, jsonb_build_object('by', 'snapshot'));
end $$;

create or replace function public.save_aldine_snapshot(p_project uuid, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text, p_authors uuid[])
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare sid uuid; o text; lk text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_aldine is null or p_aldine !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号不对'; end if;
  if p_commit is null or p_commit !~ '^[0-9a-f]{40}$' then raise exception 'Aldine 版本号不对'; end if;
  if p_file is null or p_file !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  if p_size is null or p_size <= 0 or p_size > 50 * 1024 * 1024 then raise exception '阶段稿的 PDF 不超过 50MB'; end if;
  lk := aldine_project_link(p_aldine);
  sid := save_snapshot(p_project, lk, p_note, p_authors);
  perform aldine_bind_for_submit(p_project, p_aldine);
  update snapshot set aldine_project = p_aldine, aldine_commit = p_commit where snapshot.id = sid;
  select j.file_token into o from snapshot_pdf j where j.snapshot_id = sid;
  insert into snapshot_pdf (snapshot_id, link, status, file_token) values (sid, lk, 'done', p_file)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'done', file_token = excluded.file_token, ticket = null, doc_token = null, doc_type = null,
    tries = 0, error = null, perm_denied = false, updated_at = now();
  perform emit_event('snapshot', sid, 'submitted', null, 'aldine', jsonb_build_object('unit', p_project, 'aldine', p_aldine, 'commit', p_commit));
  return jsonb_build_object('id', sid, 'old', case when o is distinct from p_file then o end);
end $function$;

create or replace function public.aldine_snapshot_pdf(p_sid uuid, p_aldine text, p_commit text, p_file text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare o text; lk text := aldine_project_link(p_aldine); pid uuid;
begin
  select project_id into pid from snapshot where id = p_sid;
  if pid is not null then perform aldine_bind_for_submit(pid, p_aldine); end if;
  update snapshot set aldine_project = p_aldine, aldine_commit = p_commit where snapshot.id = p_sid;
  select j.file_token into o from snapshot_pdf j where j.snapshot_id = p_sid;
  insert into snapshot_pdf (snapshot_id, link, status, file_token) values (p_sid, lk, 'done', p_file)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'done', file_token = excluded.file_token, ticket = null, doc_token = null, doc_type = null,
    tries = 0, error = null, perm_denied = false, updated_at = now();
  return case when o is distinct from p_file then o end;
end $function$;

-- ---------- 单点登录记人 ----------
-- 正则签发 Aldine 的身份令牌时调用（本人身份）：记下 sub 和这次发给 Aldine 的名字。Aldine 建账号时按这个名字显示，改名后旧名字仍认得出是谁
create or replace function aldine_seen(p_name text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n text := nullif(btrim(coalesce(p_name, '')), ''); pr person;
begin
  if app_uid() is null then return; end if;
  select * into pr from person where user_id = app_uid() for update;
  if not found then return; end if;
  update person set aldine_sub = app_uid()::text,
    aldine_names = case when n is null or n = any(aldine_names) then aldine_names else aldine_names || n end,
    aldine_seen_at = now()
  where id = pr.id;
  if pr.aldine_sub is null then perform emit_event('person', pr.id, 'aldine_linked', null, app_uid()::text, '{}'::jsonb); end if;
end $$;

-- 对提交作者用的名册：账号、sub、登录 Aldine 时用过的名字（研究单元名单页、双周表、交稿时对人）
create or replace view api.aldine_people as
  select pr.user_id, pr.name, pr.aldine_sub, pr.aldine_names
  from person pr where pr.user_id is not null and app_role() is not null;
grant select on api.aldine_people to app_api;
