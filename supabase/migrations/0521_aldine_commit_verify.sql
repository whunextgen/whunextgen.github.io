-- 0521 Aldine 交稿版本号回核对（#275）
--
-- 版本号回核对本身在 worker 里做：拿到交稿先问 Aldine 这个 commit 在不在，
-- 不在就当场拒收，不落快照。库里只留两样东西：
--   1. 编译失败的痕迹（谁、哪台机器、哪次令牌、什么错），供后续运维复盘；
--   2. 模板（仓库 / NAS 两处）的版本号登记，改版才记一行，同版本不重复记。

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

select seal('aldine_compile_fail', 'arxiv_template_version');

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
set search_path = public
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

-- ---------------------------------------------------- 记模板版本号（改版才记）

create or replace function arxiv_template_note(
  p_where text,
  p_version text,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path = public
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

grant select on api.aldine_compile_fail to app_api;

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
        or is_on_project(f.unit_id))
 group by f.unit_id, u.name, f.aldine, f.kind, (f.at at time zone 'Asia/Shanghai')::date;

grant select on api.aldine_compile_fail_daily to app_api;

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

grant select on api.arxiv_template_version to app_api;

grant execute on function aldine_compile_fail(text, text, text, uuid, jsonb, text) to app_api;
grant execute on function arxiv_template_note(text, text, text) to app_api;

select rebuild_my_todo();
