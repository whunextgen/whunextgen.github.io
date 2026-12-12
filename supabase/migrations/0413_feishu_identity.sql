-- 飞书账号、通讯录与登录（联动 x 线）
--   一、登录不再按姓名对原有账号：对不上 union_id、open_id、邮箱的，新建待人事确认的账号（首次登录的人事确认照旧）。
--       新增：人员档案上已有这个 union_id、档案所连账号还没有 union_id 的，直接对到那个账号。
--       「按姓名对没有账号的档案」一段原样保留（另报）。
--   二、只有旧 open_id 的账号：定时按通讯录换出 union_id（feishu_union_found）。
--       同一 union_id 已被重新登录时新建的账号占着、且那个账号未启用、档案仍待确认的，把飞书编号移回原账号，
--       重复账号停用、待确认档案标为忽略；不满足这些条件的只通知人事岗去合并。
--   三、通讯录变化（事件或定时比对）：离职、改名记进 contact_change，通知人事岗并进待办；账号不自动停用，离开照走离开办理。
--   四、租户：Worker 没设 FEISHU_TENANT_KEY 时，用库里记下的本单位 tenant_key（第一次从飞书接口取到后记下，之后不变）。

create or replace function login_feishu_before_onboarding(p_open_id text, p_name text, p_email text default null, p_union_id text default null)
returns app_user language plpgsql security definer set search_path = public as $$
declare u app_user; pr person; e text := nullif(lower(trim(p_email)), ''); n text := nullif(trim(p_union_id), '');
  nm text := coalesce(nullif(btrim(coalesce(p_name, '')), ''), '未填姓名'); byname boolean := false;
begin
  if coalesce(p_open_id, '') = '' then raise exception '缺少 open_id'; end if;
  if n is not null then
    select * into u from app_user where feishu_union_id = n;
  end if;
  if u.id is null then
    select * into u from app_user where feishu_open_id = p_open_id;
    if u.id is not null and n is not null and u.feishu_union_id is null then
      update app_user set feishu_union_id = n, updated_at = now() where id = u.id returning * into u;
    end if;
  end if;
  if u.id is null and e is not null then
    update app_user set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
    where email = e and feishu_open_id is null and feishu_union_id is null returning * into u;
  end if;
  -- 档案上记着这个 union_id、档案所连账号还没有 union_id（只有别的应用的旧 open_id）：就是这个账号
  if u.id is null and n is not null then
    update app_user a set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
      from person pp where pp.feishu_union_id = n and pp.user_id = a.id and a.feishu_union_id is null
    returning a.* into u;
  end if;
  if u.id is null and n is not null then
    select * into pr from person where feishu_union_id = n and user_id is null;
  end if;
  if u.id is null then
    -- 按姓名对没有账号的档案
    if pr.id is null and n is not null and nm <> '未填姓名' and not exists (select 1 from hr_onboarding ho join person hp on hp.id=ho.person_id where hp.name=nm and hp.user_id is null and ho.stage in ('notification','accounts')) and not exists (select 1 from app_user where name = nm)
       and (select count(*) from person where name = nm) = 1 then
      select * into pr from person where name = nm and user_id is null and feishu_union_id is null and status in ('active','offroll');
      byname := pr.id is not null;
    end if;
    insert into app_user (feishu_open_id, feishu_union_id, name, email, active)
    values (p_open_id, n, nm, case when exists (select 1 from app_user where email = e) then null else e end,
            pr.id is not null and pr.status in ('active','offroll'))
    returning * into u;
    if pr.id is not null then
      update person set user_id = u.id, feishu_union_id = coalesce(feishu_union_id, n), updated_at = now() where id = pr.id;
      if byname then
        perform notify_people_admin(format('人员档案自动对应：%s 首次登录中台，已按姓名对应到原有档案，账号已启用。如非同一人，请在「人员档案」中处理', nm));
      end if;
    else
      insert into person (name, user_id, status, feishu_union_id) values (nm, u.id, 'pending', n);
      perform notify_people_admin(format('人员档案待确认：%s 首次登录中台，没有对应的人员档案，账号暂未启用。请在「人员档案」中确认在岗或并入已有档案', nm));
    end if;
    select * into u from app_user where id = u.id;
  end if;
  return u;
end $$;

-- ---------- 旧 open_id 换出 union_id 后对回原账号 ----------
-- 返回 none / same / bound / merged / conflict
create or replace function feishu_union_found(p_open_id text, p_union_id text) returns text
language plpgsql security definer set search_path = public as $$
declare old app_user; dup app_user; n text := nullif(btrim(coalesce(p_union_id, '')), '');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if n is null or coalesce(p_open_id, '') = '' then return 'none'; end if;
  select * into old from app_user where feishu_open_id = p_open_id for update;
  if not found then return 'none'; end if;
  if old.feishu_union_id = n then return 'same'; end if;
  if old.feishu_union_id is not null then return 'conflict'; end if;
  select * into dup from app_user where feishu_union_id = n and id <> old.id for update;
  if dup.id is null then
    update app_user set feishu_union_id = n, updated_at = now() where id = old.id;
    update person set feishu_union_id = n, updated_at = now() where user_id = old.id and feishu_union_id is null
      and not exists (select 1 from person x where x.feishu_union_id = n);
    return 'bound';
  end if;
  -- 重新登录时新建的重复账号：未启用、只连着待确认的档案，才自动把飞书编号移回原账号
  if not dup.active and old.active
     and exists (select 1 from person where user_id = dup.id and status = 'pending')
     and not exists (select 1 from person where user_id = dup.id and status <> 'pending') then
    update person set status = 'ignored', ignore_note = '重复账号：飞书编号已并回原账号', ignored_at = now(),
                      feishu_union_id = null, user_id = null, updated_at = now()
     where user_id = dup.id and status = 'pending';
    update app_user set feishu_union_id = null, feishu_open_id = null, email = null, active = false, updated_at = now() where id = dup.id;
    update app_user set feishu_union_id = n, feishu_open_id = coalesce(dup.feishu_open_id, old.feishu_open_id), email = coalesce(old.email, dup.email), updated_at = now()
     where id = old.id;
    update person set feishu_union_id = n, updated_at = now() where user_id = old.id and feishu_union_id is null
      and not exists (select 1 from person x where x.feishu_union_id = n);
    perform notify_people_admin(format('飞书账号已并回：%s 换了登录应用后重新登录时多出一个待确认账号，已按飞书 union_id 对回原账号，待确认的那条档案已忽略。', old.name));
    return 'merged';
  end if;
  perform notify_people_admin(format('飞书账号重复：%s 的原账号和「%s」是同一个飞书身份（union_id 相同），后者已在使用，请在「用户」里合并账号。', old.name, dup.name));
  return 'conflict';
end $$;

-- ---------- 通讯录比对 ----------
create table if not exists feishu_contact_state (
  user_id    uuid primary key references app_user(id),
  checked_at timestamptz not null default now()
);
create table if not exists contact_change (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  source     text not null check (source in ('event', 'sync')),
  kind       text not null check (kind in ('left', 'renamed')),
  user_id    uuid not null references app_user(id),
  union_id   text,
  old_name   text,
  new_name   text,
  done_at    timestamptz,
  done_by    uuid references app_user(id)
);
create unique index if not exists contact_change_open on contact_change (user_id, kind) where done_at is null;
select seal('feishu_contact_state', 'contact_change');

-- 每轮要查的在用账号：先查没有 union_id 的，其余按上次查的时间轮流
create or replace function feishu_contact_todo(p_limit int default 100)
returns table (user_id uuid, open_id text, union_id text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    select a.id, a.feishu_open_id, a.feishu_union_id from app_user a left join feishu_contact_state s on s.user_id = a.id
     where a.active and (a.feishu_union_id is not null or a.feishu_open_id is not null)
       and (s.checked_at is null or s.checked_at < now() - interval '20 hours')
     order by (a.feishu_union_id is null) desc, s.checked_at nulls first
     limit greatest(1, least(coalesce(p_limit, 100), 500));
end $$;

create or replace function feishu_contact_checked(p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into feishu_contact_state (user_id, checked_at) select x, now() from unnest(coalesce(p_users, '{}')) x
  where exists (select 1 from app_user where id = x)
  on conflict (user_id) do update set checked_at = now();
end $$;

-- 通讯录里看到的一个人：p_gone = 离职或已从组织删除；p_name 为通讯录里的姓名
create or replace function feishu_contact_note(p_source text, p_union_id text, p_open_id text, p_name text, p_gone boolean) returns text
language plpgsql security definer set search_path = public as $$
declare u app_user; nm text := nullif(btrim(coalesce(p_name, '')), ''); r text := 'none';
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if nullif(p_union_id, '') is not null then select * into u from app_user where feishu_union_id = p_union_id; end if;
  if u.id is null and nullif(p_open_id, '') is not null then select * into u from app_user where feishu_open_id = p_open_id; end if;
  if u.id is null or not u.active then return 'none'; end if;
  if coalesce(p_gone, false) then
    insert into contact_change (source, kind, user_id, union_id, old_name)
    values (case when p_source = 'event' then 'event' else 'sync' end, 'left', u.id, u.feishu_union_id, u.name)
    on conflict (user_id, kind) where done_at is null do nothing;
    if found then
      perform notify_people_admin(format('飞书通讯录：%s 已从中心的飞书组织离职或移除，正则账号仍在用。请在「人员档案」里办理离开，或核对后标为已处理。', u.name));
      perform emit_event('person', (select id from person where user_id = u.id order by updated_at desc limit 1), 'feishu_left', null, null, jsonb_build_object('user_id', u.id))
        where exists (select 1 from person where user_id = u.id);
    end if;
    r := 'left';
  end if;
  if nm is not null and nm <> u.name then
    insert into contact_change (source, kind, user_id, union_id, old_name, new_name)
    values (case when p_source = 'event' then 'event' else 'sync' end, 'renamed', u.id, u.feishu_union_id, u.name, left(nm, 80))
    on conflict (user_id, kind) where done_at is null do update set new_name = excluded.new_name, at = now();
    if r = 'none' then r := 'renamed'; end if;
  end if;
  return r;
end $$;

create or replace function contact_change_done(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('people.manage');
  update contact_change set done_at = now(), done_by = app_uid() where id = p_id and done_at is null;
  if not found then raise exception '没有这条待处理的通讯录变化'; end if;
end $$;

create or replace view api.contact_change as
  select c.id, c.at, c.source, c.kind, c.user_id, u.name as user_name, c.old_name, c.new_name, c.done_at,
         (select p.id from person p where p.user_id = c.user_id order by p.updated_at desc limit 1) as person_id
    from contact_change c join app_user u on u.id = c.user_id
   where app_role() is not null and has_perm('people.manage')
   order by c.done_at nulls first, c.at desc limit 500;
grant select on api.contact_change to app_api;

create or replace view todo_src_x_contact as
  select a.id as user_id, 'contact_change'::text as kind, 'person'::text as obj_kind,
         (select p.id from person p where p.user_id = c.user_id order by p.updated_at desc limit 1) as obj_id,
         case c.kind when 'left' then format('飞书通讯录：%s 已离职，办理离开或标为已处理', u.name)
              else format('飞书通讯录：%s 改名为 %s，核对人员档案', u.name, c.new_name) end as title,
         '#/hr/people'::text as link, c.at as since, null::date as due
    from contact_change c join app_user u on u.id = c.user_id
    join app_user a on a.active and user_perm(a.id, 'people.manage')
   where c.done_at is null;

-- ---------- 本单位租户 ----------
create or replace function feishu_tenant_key() returns text language sql stable security definer set search_path = public as $$
  select value #>> '{}' from path_param where key = 'feishu_tenant_key'
$$;
-- 只在还没记下时记一次；之后改须由中心负责人在库里处理
create or replace function feishu_tenant_save(p_key text) returns text
language plpgsql security definer set search_path = public as $$
declare k text := nullif(btrim(coalesce(p_key, '')), '');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if k is null or k !~ '^[A-Za-z0-9_-]{4,80}$' then return feishu_tenant_key(); end if;
  insert into path_param (key, value) values ('feishu_tenant_key', to_jsonb(k)) on conflict (key) do nothing;
  return feishu_tenant_key();
end $$;

select rebuild_my_todo();
