-- 0592 Aldine 交稿版本号回核对（#275）
-- 指南：已同步（交稿、编译失败留痕、模板版本登记都在后台做，成员可见流程不变）
--
-- 版本号回核对本身在 worker 里做：拿到交稿先问 Aldine 这个 commit 在不在，
-- 不在就当场拒收，不落快照；Aldine 读不到时照常收下并记一条「未核对」。
-- 库里留三样东西：
--   1. 编译失败的痕迹（谁、哪台机器、哪次令牌、什么错），供后续运维复盘；
--   2. 版本号没核上的交稿（Aldine 连不上时），等负责人补核；
--   3. 模板（仓库 / NAS 两处）的版本号登记，改版才记一行，同版本不重复记。

-- ---------------------------------------------------------------- 编译失败

create table if not exists aldine_compile_fail (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  aldine text not null check (aldine ~ '^[a-z0-9]{4,20}$'),
  unit_id uuid references project(id) on delete set null,
  user_id uuid references app_user(id),
  token_id text,
  kind text not null check (kind in ('failed', 'quota', 'stale')),
  error text check (error is null or length(error) <= 300),
  errors jsonb not null default '[]'::jsonb,
  commit text
);

create index if not exists aldine_compile_fail_unit_at
  on aldine_compile_fail (unit_id, at desc);

create index if not exists aldine_compile_fail_aldine_at
  on aldine_compile_fail (aldine, at desc);

-- ------------------------------------------------------------ 模板版本号

create table if not exists arxiv_template_version (
  id bigint generated always as identity primary key,
  where_at text not null check (where_at in ('repo', 'nas')),
  version text not null check (length(version) between 1 and 40),
  at timestamptz not null default now(),
  by_user uuid references app_user(id),
  note text check (note is null or length(note) <= 300)
);

create index if not exists arxiv_template_version_where_at
  on arxiv_template_version (where_at, at desc);

-- ------------------------------------------------------- 版本号没核上的交稿
-- Aldine 读不到时不再拒收阶段稿（这条待中心负责人定），先收下、记一条，负责人可查可补核。
-- 有这一天这一条，就说明当天有交稿是没核过版本号进来的
create table if not exists aldine_commit_unverified (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  aldine text not null check (aldine ~ '^[a-z0-9]{4,20}$'),
  unit_id uuid references project(id) on delete set null,
  user_id uuid references app_user(id),
  commit text not null,
  reason text check (reason is null or length(reason) <= 300),
  checked boolean not null default false,
  checked_at timestamptz,
  checked_by uuid references app_user(id)
);

create index if not exists aldine_commit_unverified_unit_at
  on aldine_commit_unverified (unit_id, at desc);

create index if not exists aldine_commit_unverified_waiting
  on aldine_commit_unverified (checked, at desc);

-- ------------------------------------------------------------ 记编译失败

create or replace function aldine_compile_fail(
  p_aldine text,
  p_token text default null,
  p_kind text default 'failed',
  p_unit uuid default null,
  p_errors jsonb default '[]'::jsonb,
  p_error text default null
) returns void
language plpgsql
security definer
set search_path to public
as $$
declare
  v_kind text;
  v_unit uuid;
begin
  if p_aldine is null or p_aldine !~ '^[a-z0-9]{4,20}$' then
    return;
  end if;

  v_kind := coalesce(nullif(btrim(p_kind), ''), 'failed');
  if v_kind not in ('failed', 'quota', 'stale') then
    v_kind := 'failed';
  end if;

  v_unit := p_unit;
  if v_unit is not null and not exists (select 1 from project where id = v_unit) then
    v_unit := null;
  end if;

  insert into aldine_compile_fail
    (aldine, unit_id, user_id, token_id, kind, error, errors)
  values
    (p_aldine,
     v_unit,
     app_uid(),
     p_token,
     v_kind,
     left(p_error, 300),
     coalesce(p_errors, '[]'::jsonb));
end;
$$;

-- -------------------------------------------------- 记一条「版本号没核上」

create or replace function aldine_commit_unverified_note(
  p_aldine text,
  p_commit text,
  p_unit uuid default null,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path to public
as $$
declare
  v_unit uuid;
begin
  if p_aldine is null or p_aldine !~ '^[a-z0-9]{4,20}$' then
    return;
  end if;
  if p_commit is null or btrim(p_commit) = '' or length(p_commit) > 100 then
    return;
  end if;

  v_unit := p_unit;
  if v_unit is not null and not exists (select 1 from project where id = v_unit) then
    v_unit := null;
  end if;

  insert into aldine_commit_unverified (aldine, unit_id, user_id, commit, reason)
  values (p_aldine, v_unit, app_uid(), btrim(p_commit), left(p_reason, 300));
end;
$$;

-- ----------------------------------------------- 补核通过（负责人手动标一条）

create or replace function aldine_commit_unverified_pass(p_id bigint) returns boolean
language plpgsql
security definer
set search_path to public
as $$
declare n int;
begin
  if app_uid() is null then
    raise exception '需要登录' using errcode = '42501';
  end if;
  if not (app_role() = 'director' or has_perm('resource.grant')) then
    raise exception '没有补核版本号的权限' using errcode = '42501';
  end if;
  update aldine_commit_unverified
     set checked = true, checked_at = now(), checked_by = app_uid()
   where id = p_id and not checked;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- ---------------------------------------------------- 记模板版本号（改版才记）

create or replace function arxiv_template_note(
  p_where text,
  p_version text,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path to public
as $$
declare
  v_where text;
  v_version text;
  v_last text;
begin
  if app_uid() is null then
    raise exception '需要登录' using errcode = '42501';
  end if;

  v_where := btrim(coalesce(p_where, ''));
  if v_where not in ('repo', 'nas') then
    raise exception '位置只能是 repo 或 nas' using errcode = '22023';
  end if;

  v_version := btrim(coalesce(p_version, ''));
  if length(v_version) = 0 or length(v_version) > 40 then
    raise exception '版本号长度应为 1 到 40' using errcode = '22023';
  end if;

  if length(coalesce(p_note, '')) > 300 then
    raise exception '备注不超过 300 字' using errcode = '22023';
  end if;

  if not (app_role() = 'director' or has_perm('resource.grant')) then
    raise exception '没有登记模板版本的权限' using errcode = '42501';
  end if;

  select version into v_last
    from arxiv_template_version
   where where_at = v_where
   order by at desc, id desc
   limit 1;

  if v_last is not distinct from v_version then
    return false;
  end if;

  insert into arxiv_template_version (where_at, version, by_user, note)
  values (v_where, v_version, app_uid(), nullif(btrim(coalesce(p_note, '')), ''));

  return true;
end;
$$;

-- ------------------------------------------------------------ 视图与授权

create or replace view api.aldine_compile_fail as
select f.id,
       f.at,
       f.aldine,
       f.unit_id,
       u.name as unit_name,
       f.user_id,
       p.name as user_name,
       f.token_id,
       f.kind,
       f.error,
       f.errors,
       f.commit
  from aldine_compile_fail f
  left join project u on u.id = f.unit_id
  left join person p on p.user_id = f.user_id
 where app_role() is not null
   and (app_role() = 'director'
        or has_perm('resource.grant')
        or can_manage_unit(f.unit_id)
        or is_on_project(f.unit_id)
        or f.user_id = app_uid());

create or replace view api.aldine_compile_fail_daily as
select f.unit_id,
       u.name as unit_name,
       f.aldine,
       f.kind,
       (f.at at time zone 'Asia/Shanghai')::date as day,
       count(*) as hits,
       max(f.at) as last_at,
       (array_agg(f.error order by f.at desc) filter (where f.error is not null))[1] as last_error
  from aldine_compile_fail f
  left join project u on u.id = f.unit_id
 where app_role() is not null
   and (app_role() = 'director'
        or has_perm('resource.grant')
        or can_manage_unit(f.unit_id)
        or is_on_project(f.unit_id)
        or f.user_id = app_uid())
 group by f.unit_id, u.name, f.aldine, f.kind, (f.at at time zone 'Asia/Shanghai')::date;

create or replace view api.aldine_commit_unverified as
select v.id,
       v.at,
       v.aldine,
       v.unit_id,
       u.name as unit_name,
       v.user_id,
       p.name as user_name,
       v.commit,
       v.reason,
       v.checked,
       v.checked_at,
       c.name as checked_name
  from aldine_commit_unverified v
  left join project u on u.id = v.unit_id
  left join person p on p.user_id = v.user_id
  left join person c on c.user_id = v.checked_by
 where app_role() is not null
   and (app_role() = 'director'
        or has_perm('resource.grant')
        or can_manage_unit(v.unit_id)
        or is_on_project(v.unit_id));

create or replace view api.arxiv_template_version as
select t.id,
       row_number() over (partition by t.where_at order by t.at desc, t.id desc) as seq,
       t.where_at,
       t.version,
       t.at,
       t.by_user,
       p.name as by_name,
       t.note,
       (row_number() over (partition by t.where_at order by t.at desc, t.id desc) = 1) as latest
  from arxiv_template_version t
  left join person p on p.user_id = t.by_user
 where app_role() is not null;

select seal('aldine_compile_fail', 'arxiv_template_version', 'aldine_commit_unverified');
grant select on api.aldine_compile_fail, api.aldine_compile_fail_daily, api.aldine_commit_unverified, api.arxiv_template_version to app_api;

select expose('aldine_compile_fail(text, text, text, uuid, jsonb, text)');
select expose('aldine_commit_unverified_note(text, text, uuid, text)');
select expose('aldine_commit_unverified_pass(bigint)');
select expose('arxiv_template_note(text, text, text)');

select rebuild_my_todo();
