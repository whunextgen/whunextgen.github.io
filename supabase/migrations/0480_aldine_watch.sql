-- 联动修补第二轮 l 线：Aldine 只用它已有的接口（Aldine 一侧不改）
-- 一、每天读一次各研究单元绑定的 Aldine 项目（以负责人身份登录，读项目清单、main 的提交记录、批注）：
--     日常提交记进 aldine_commit_seen，停滞判断把有提交的一期算作有动静（参数 stall_counts_aldine）；
--     批注指派给名单里的人、或在批注里 @ 到名单里的人 → 那人的待办（带批注编号），批注解决或不再指派 → 待办关掉；
--     项目连续几天读不到（删除、移走、负责人已不能打开）→ 解除绑定并告诉负责人（订阅 unit.aldine_unbound）
-- 二、编译额度用完：网页和智能体交稿遇到时报上来，告诉资源岗（没有资源岗的告诉中心负责人），一天一次
-- 三、Aldine 没有接口的几件事（单元结束时归档、换负责人时转项目所有者、成员离开时作废他发给智能体的 MCP 令牌）
--     进办理人的待办，办完在正则点「已办」；转所有者的，负责人登录读到项目已归自己时自动关掉
-- 正则不替任何人取、存 Aldine 令牌；只用登录会话

insert into path_param (key, value) values
  ('aldine_watch_on', 'false'),         -- 每天读一次绑定的 Aldine 项目（以负责人身份登录 Aldine，中心负责人同意后再开）
  ('aldine_watch_hours', '20'),         -- 同一个项目隔多少小时读一次
  ('aldine_watch_batch', '10'),         -- 每轮（5 分钟）最多读几个项目
  ('aldine_missing_days', '2'),         -- 连续几次读不到（404、403）才算项目已删除或移走
  ('stall_counts_aldine', 'true')       -- 一期里绑定的 Aldine 项目有提交，停滞判断算这一期有动静
on conflict (key) do nothing;

-- ---------- 表 ----------
create table if not exists aldine_watch (
  unit_id     uuid primary key references project(id) on delete cascade,
  aldine      text not null,
  checked_at  timestamptz,
  ok_at       timestamptz,
  misses      int not null default 0,
  last_error  text,
  last_hash   text,
  last_commit_at timestamptz,
  access      text,
  owner_name  text
);
create table if not exists aldine_commit_seen (
  unit_id      uuid not null references project(id) on delete cascade,
  hash         text not null,
  aldine       text not null,
  committed_at timestamptz not null,
  author       text,
  user_id      uuid references app_user(id),
  seen_at      timestamptz not null default now(),
  primary key (unit_id, hash)
);
create index if not exists aldine_commit_seen_at on aldine_commit_seen (unit_id, committed_at);
create table if not exists aldine_comment_task (
  id           uuid primary key default gen_random_uuid(),
  unit_id      uuid not null references project(id) on delete cascade,
  aldine       text not null,
  comment_id   text not null,
  user_id      uuid not null references app_user(id),
  why          text not null check (why in ('assigned', 'mentioned')),
  excerpt      text,
  path         text,
  line         int,
  opened_at    timestamptz not null default now(),
  closed_at    timestamptz,
  close_reason text check (close_reason in ('resolved', 'unassigned', 'unbound', 'left'))
);
create unique index if not exists aldine_comment_task_open on aldine_comment_task (unit_id, aldine, comment_id, user_id) where closed_at is null;
create table if not exists aldine_quota_hit (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  aldine    text,
  unit_id   uuid references project(id) on delete set null,
  user_id   uuid references app_user(id),
  notified  boolean not null default false
);
create table if not exists aldine_manual (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('archive', 'owner', 'token')),
  unit_id    uuid references project(id) on delete cascade,
  aldine     text,
  person_id  uuid references person(id),
  assignee   uuid references app_user(id),
  perm       text,
  title      text not null check (length(title) between 1 and 300),
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid references app_user(id),
  status     text not null default 'pending' check (status in ('pending', 'done', 'skipped', 'auto')),
  note       text check (note is null or length(note) <= 300)
);
create unique index if not exists aldine_manual_once on aldine_manual (kind, coalesce(unit_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(person_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'pending';
select seal('aldine_watch', 'aldine_commit_seen', 'aldine_comment_task', 'aldine_quota_hit', 'aldine_manual');

-- ---------- 名字对人：研究单元负责人和名单里的人，按账号姓名、档案姓名、登录 Aldine 用过的名字；对上恰好一人才算 ----------
create or replace function aldine_match_user(p_unit uuid, p_name text) returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare n text := lower(btrim(coalesce(p_name, ''))); r uuid[];
begin
  if n = '' then return null; end if;
  select array_agg(distinct x.uid) into r from (
    select p.owner_id as uid from project p where p.id = p_unit and p.owner_id is not null
    union select m.user_id from project_member m where m.project_id = p_unit and m.left_on is null and m.user_id is not null
  ) x join app_user u on u.id = x.uid left join person pe on pe.user_id = u.id
  where lower(u.name) = n or lower(pe.name) = n or n = any(select lower(a) from unnest(coalesce(pe.aldine_names, '{}')) a);
  if coalesce(array_length(r, 1), 0) = 1 then return r[1]; end if;
  return null;
end $$;

-- 文中 @ 到的人（名单里的人，按姓名和用过的名字）
create or replace function aldine_mentioned(p_unit uuid, p_text text) returns uuid[]
language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct x.uid), '{}') from (
    select p.owner_id as uid from project p where p.id = p_unit and p.owner_id is not null
    union select m.user_id from project_member m where m.project_id = p_unit and m.left_on is null and m.user_id is not null
  ) x join app_user u on u.id = x.uid left join person pe on pe.user_id = u.id
  where coalesce(p_text, '') <> '' and u.active and (
    position('@' || u.name in p_text) > 0 or position('@' || pe.name in p_text) > 0
    or exists (select 1 from unnest(coalesce(pe.aldine_names, '{}')) a where length(a) > 0 and position('@' || a in p_text) > 0))
$$;

-- ---------- 定时读：哪些项目该读了 ----------
create or replace function aldine_watch_list() returns table(unit_id uuid, aldine text, act_as uuid, last_hash text, since timestamptz)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
declare hrs int := coalesce((c_param('aldine_watch_hours', '20') #>> '{}')::int, 20);
  lim int := coalesce((c_param('aldine_watch_batch', '10') #>> '{}')::int, 10);
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not coalesce((c_param('aldine_watch_on', 'false') #>> '{}')::boolean, false) then return; end if;
  return query
    select p.id, p.aldine_project_id, p.owner_id,
           case when w.aldine = p.aldine_project_id then w.last_hash end,
           coalesce(case when w.aldine = p.aldine_project_id then w.last_commit_at end, now() - interval '14 days')
    from project p join app_user u on u.id = p.owner_id and u.active
      left join aldine_watch w on w.unit_id = p.id
    where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is not null
      and (w.checked_at is null or w.aldine is distinct from p.aldine_project_id or w.checked_at < now() - make_interval(hours => hrs))
    order by w.checked_at nulls first, p.id
    limit greatest(lim, 1);
end $$;

-- ---------- 读到了：记提交、批注待办、所有者 ----------
-- p_commits：[{hash, date, author}]，只给上次以来新的；p_comments：开着的批注 [{id, assignee, text, path, line}]，读不到时传 null（不动待办）
create or replace function aldine_watch_save(p_unit uuid, p_aldine text, p_commits jsonb, p_comments jsonb,
  p_access text default null, p_owner_name text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare p project; c jsonb; n int := 0; ins int; opened int := 0; closed int := 0; at timestamptz; who uuid; keep text[] := '{}';
  qids text[]; cid text; txt text; m uuid; t aldine_comment_task; newest timestamptz; newest_hash text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from project where id = p_unit;
  if not found or p.aldine_project_id is distinct from p_aldine then return jsonb_build_object('skipped', true); end if;
  insert into aldine_watch (unit_id, aldine) values (p_unit, p_aldine)
  on conflict (unit_id) do update set aldine = excluded.aldine,
    last_hash = case when aldine_watch.aldine = excluded.aldine then aldine_watch.last_hash end,
    last_commit_at = case when aldine_watch.aldine = excluded.aldine then aldine_watch.last_commit_at end;
  update aldine_watch set checked_at = now(), ok_at = now(), misses = 0, last_error = null,
    access = coalesce(left(p_access, 20), access), owner_name = coalesce(left(p_owner_name, 100), owner_name) where unit_id = p_unit;

  -- 提交
  for c in select * from jsonb_array_elements(case when jsonb_typeof(p_commits) = 'array' then p_commits else '[]'::jsonb end) loop
    if coalesce(c ->> 'hash', '') !~ '^[0-9a-f]{7,64}$' then continue; end if;
    begin at := (c ->> 'date')::timestamptz; exception when others then continue; end;
    if at is null or at > greatest(now(), app_today()::timestamptz) + interval '1 day' then continue; end if;
    insert into aldine_commit_seen (unit_id, hash, aldine, committed_at, author, user_id)
    values (p_unit, c ->> 'hash', p_aldine, at, left(c ->> 'author', 100), aldine_match_user(p_unit, c ->> 'author'))
    on conflict do nothing;
    get diagnostics ins = row_count;
    n := n + ins;
    if newest is null or at > newest then newest := at; newest_hash := c ->> 'hash'; end if;
  end loop;
  if newest is not null then
    update aldine_watch set last_hash = case when last_commit_at is null or newest >= last_commit_at then newest_hash else last_hash end,
      last_commit_at = greatest(coalesce(last_commit_at, newest), newest) where unit_id = p_unit;
  end if;
  if n > 0 then
    perform emit_event('unit', p_unit, 'aldine_commits', null, null, jsonb_build_object('aldine', p_aldine, 'count', n, 'last', newest));
  end if;

  -- 项目已归负责人：转所有者的待办自动关掉
  if p_access = 'owner' then
    update aldine_manual set status = 'auto', done_at = now(), note = 'Aldine 上项目已归现任负责人'
    where kind = 'owner' and unit_id = p_unit and status = 'pending';
  end if;

  -- 批注（正则替研讨会质疑写的不算，它们走质疑）
  if jsonb_typeof(p_comments) = 'array' then
    select coalesce(array_agg(q.aldine_comment_id), '{}') into qids from query q where q.project_id = p_unit and q.aldine_comment_id is not null;
    for c in select * from jsonb_array_elements(p_comments) loop
      cid := left(nullif(btrim(coalesce(c ->> 'id', '')), ''), 100);
      if cid is null or cid = any(qids) then continue; end if;
      txt := coalesce(c ->> 'text', '');
      who := aldine_match_user(p_unit, c ->> 'assignee');
      if who is not null then
        keep := keep || (cid || '|' || who::text);
        insert into aldine_comment_task (unit_id, aldine, comment_id, user_id, why, excerpt, path, line)
        values (p_unit, p_aldine, cid, who, 'assigned', left(txt, 200), left(c ->> 'path', 200), case when (c ->> 'line') ~ '^\d{1,7}$' then (c ->> 'line')::int end)
        on conflict do nothing;
        get diagnostics ins = row_count;
        if ins > 0 then opened := opened + 1;
          perform emit_event('unit', p_unit, 'aldine_comment_assigned', null, who::text, jsonb_build_object('comment', cid, 'user', who, 'why', 'assigned'));
        end if;
      end if;
      foreach m in array aldine_mentioned(p_unit, txt) loop
        if m = who or (cid || '|' || m::text) = any(keep) then continue; end if;
        keep := keep || (cid || '|' || m::text);
        insert into aldine_comment_task (unit_id, aldine, comment_id, user_id, why, excerpt, path, line)
        values (p_unit, p_aldine, cid, m, 'mentioned', left(txt, 200), left(c ->> 'path', 200), case when (c ->> 'line') ~ '^\d{1,7}$' then (c ->> 'line')::int end)
        on conflict do nothing;
        get diagnostics ins = row_count;
        if ins > 0 then opened := opened + 1;
          perform emit_event('unit', p_unit, 'aldine_comment_assigned', null, m::text, jsonb_build_object('comment', cid, 'user', m, 'why', 'mentioned'));
        end if;
      end loop;
    end loop;
    -- 不在开着的批注里了（解决、删掉）或不再指派给这人的：关掉
    for t in select * from aldine_comment_task x where x.unit_id = p_unit and x.closed_at is null
             and not ((x.comment_id || '|' || x.user_id::text) = any(keep)) loop
      update aldine_comment_task set closed_at = now(),
        close_reason = case when exists (select 1 from jsonb_array_elements(p_comments) y where y ->> 'id' = t.comment_id) then 'unassigned' else 'resolved' end
      where id = t.id;
      closed := closed + 1;
      perform emit_event('unit', p_unit, 'aldine_comment_closed', null, t.user_id::text, jsonb_build_object('comment', t.comment_id, 'user', t.user_id));
    end loop;
  end if;
  return jsonb_build_object('commits', n, 'opened', opened, 'closed', closed);
end $$;

-- ---------- 读不到：404、403、410 计一次；连续到 aldine_missing_days 次，解除绑定（订阅里告诉负责人） ----------
create or replace function aldine_watch_miss(p_unit uuid, p_aldine text, p_status int, p_error text default null) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare p project; w aldine_watch; lim int := coalesce((c_param('aldine_missing_days', '2') #>> '{}')::int, 2);
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.aldine_project_id is distinct from p_aldine then return false; end if;
  insert into aldine_watch (unit_id, aldine) values (p_unit, p_aldine)
  on conflict (unit_id) do update set aldine = excluded.aldine, misses = case when aldine_watch.aldine = excluded.aldine then aldine_watch.misses else 0 end;
  update aldine_watch set checked_at = now(), last_error = left(coalesce(p_error, format('Aldine 返回 %s', p_status)), 500),
    misses = misses + case when p_status in (403, 404, 410) then 1 else 0 end
  where unit_id = p_unit returning * into w;
  if p_status not in (403, 404, 410) or w.misses < greatest(lim, 1) then return false; end if;
  update project set aldine_project_id = null where id = p_unit;
  update aldine_watch set misses = 0 where unit_id = p_unit;
  update aldine_comment_task set closed_at = now(), close_reason = 'unbound' where unit_id = p_unit and closed_at is null;
  perform emit_event('unit', p_unit, 'aldine_unbound', p_aldine, null, jsonb_build_object('by', 'aldine_missing', 'status', p_status, 'error', w.last_error));
  return true;
end $$;

create or replace function l_aldine_on_unbound(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  if coalesce(e.data ->> 'by', '') <> 'aldine_missing' then return; end if;
  select * into p from project where id = e.obj_id;
  if not found then return; end if;
  perform e_tell(p.owner_id, format('研究单元「%s」绑定的 Aldine 项目 %s 连续几天都打不开（%s），可能已在 Aldine 上删除、移走，或你已不在项目里，正则已解除绑定。请在 Aldine 上确认，再到研究单元主页重新绑定',
    p.name, e.from_state, coalesce(e.data ->> 'error', '读不到')), '#/unit/' || p.id);
end $$;

-- ---------- 停滞：一期里有 Aldine 提交的算有动静（参数 stall_counts_aldine） ----------
create or replace function unit_stall(p_project uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare cur date := token_period(app_today());
  from_d date := greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project));
  k int := 0; d date; ald boolean := coalesce((c_param('stall_counts_aldine', 'true') #>> '{}')::boolean, true);
begin
  d := cur - 14;
  while d >= from_d and k < 4 loop
    if exists (select 1 from biweekly_report where project_id = p_project and period_start = d) then exit; end if;
    if ald and exists (select 1 from aldine_commit_seen s where s.unit_id = p_project
                         and (s.committed_at at time zone 'Asia/Shanghai')::date >= d and (s.committed_at at time zone 'Asia/Shanghai')::date < d + 14) then exit; end if;
    k := k + 1; d := d - 14;
  end loop;
  return case when k >= 4 then 'terminate' when k >= 2 then 'stalled' else 'active' end;
end $$;

-- ---------- 编译额度用完：报上来，一天告诉资源岗一次 ----------
create or replace function aldine_quota_report(p_aldine text, p_unit uuid default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a text := lower(nullif(btrim(coalesce(p_aldine, '')), '')); u uuid := p_unit; hid bigint;
begin
  if a is not null and a !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号不对'; end if;
  if u is null and a is not null then select p.id into u from project p where p.aldine_project_id = a and p.layer = 'paper' limit 1; end if;
  if u is not null and not exists (select 1 from project where id = u) then u := null; end if;
  -- 同一人同一项目十分钟内只记一次
  if exists (select 1 from aldine_quota_hit h where h.user_id is not distinct from app_uid() and h.aldine is not distinct from a and h.at > now() - interval '10 minutes') then return; end if;
  insert into aldine_quota_hit (aldine, unit_id, user_id) values (a, u, app_uid()) returning aldine_quota_hit.id into hid;
  perform emit_event('aldine_quota', null, 'exhausted', null, null, jsonb_build_object('hit', hid, 'aldine', a, 'unit', u, 'user', app_uid()));
end $$;

create or replace function l_aldine_on_quota(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare h aldine_quota_hit; nm text; un text; txt text; n int;
begin
  select * into h from aldine_quota_hit where id = (e.data ->> 'hit')::bigint for update;
  if not found or h.notified then return; end if;
  -- 今天已经告诉过的不再发
  if exists (select 1 from aldine_quota_hit x where x.notified and (x.at at time zone 'Asia/Shanghai')::date = (h.at at time zone 'Asia/Shanghai')::date) then return; end if;
  update aldine_quota_hit set notified = true where id = h.id;
  select name into nm from app_user where id = h.user_id;
  select name into un from project where id = h.unit_id;
  txt := format('Aldine 的编译额度用完了：%s%s编译时被拒。请在 Aldine 上查看本月的编译额度，需要时调高', coalesce(nm || ' ', ''), coalesce('在研究单元「' || un || '」', coalesce('在项目 ' || h.aldine, '')));
  select count(*) into n from app_user where active and user_perm(id, 'resource.grant') and role <> 'director';
  if n > 0 then perform e_tell_perm('resource.grant', txt, '#/resource');
  else perform notify_role('director', txt); end if;
end $$;

-- ---------- Aldine 没有接口的：进待办，办完点已办 ----------
create or replace function l_aldine_on_ended(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.aldine_project_id is null or p.owner_id is null then return; end if;
  insert into aldine_manual (kind, unit_id, aldine, assignee, title)
  values ('archive', p.id, p.aldine_project_id, p.owner_id, left(format('研究单元「%s」已结束：在 Aldine 上把项目 %s 归档（Aldine 没有接口，正则办不了）', p.name, p.aldine_project_id), 300))
  on conflict do nothing;
  update aldine_comment_task set closed_at = now(), close_reason = 'unbound' where unit_id = p.id and closed_at is null;
end $$;

create or replace function l_aldine_on_reopened(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update aldine_manual set status = 'skipped', done_at = now(), note = '研究单元已重新开始' where kind = 'archive' and unit_id = e.obj_id and status = 'pending';
end $$;

-- 换负责人：项目在 Aldine 上归建它的人，转给新负责人由原负责人在 Aldine 上办；原负责人已停用的交新负责人找中心负责人
create or replace function l_aldine_on_owner(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; o uuid := (e.data ->> 'old')::uuid; n uuid := (e.data ->> 'new')::uuid; nn text; on_ text; act boolean;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.layer <> 'paper' or p.aldine_project_id is null or n is null then return; end if;
  update aldine_manual set status = 'skipped', done_at = now(), note = '负责人又换了' where kind = 'owner' and unit_id = p.id and status = 'pending';
  if n = o then return; end if;
  select name into nn from app_user where id = n;
  select name, active into on_, act from app_user where id = o;
  insert into aldine_manual (kind, unit_id, aldine, assignee, title)
  values ('owner', p.id, p.aldine_project_id, case when coalesce(act, false) then o else n end,
    left(case when coalesce(act, false)
      then format('研究单元「%s」的负责人已改为 %s：在 Aldine 上把项目 %s 的所有者转给 %s（Aldine 没有接口，正则办不了）', p.name, coalesce(nn, '—'), p.aldine_project_id, coalesce(nn, '—'))
      else format('你已接任研究单元「%s」的负责人，原负责人 %s 的账号已停用：请中心负责人在 Aldine 上把项目 %s 转到你名下', p.name, coalesce(on_, '—'), p.aldine_project_id) end, 300))
  on conflict do nothing;
end $$;

-- 成员离开：他在 Aldine 上发给智能体的 MCP 令牌，由管账号的人在 Aldine 上作废（正则不经手令牌）
create or replace function l_aldine_on_person_left(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare nm text := coalesce(e.data ->> 'name', (select name from person where id = e.obj_id)); u uuid := (select user_id from person where id = e.obj_id);
begin
  if u is null then return; end if;
  insert into aldine_manual (kind, person_id, perm, title)
  values ('token', e.obj_id, 'user.manage', left(format('%s 已离开中心：在 Aldine 上作废他发给智能体的 MCP 令牌（Aldine 没有接口，正则不经手令牌）', coalesce(nm, '—')), 300))
  on conflict do nothing;
  update aldine_comment_task set closed_at = now(), close_reason = 'left' where user_id = u and closed_at is null;
end $$;

create or replace function l_aldine_on_person_back(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update aldine_manual set status = 'skipped', done_at = now(), note = '人员已恢复在岗' where kind = 'token' and person_id = e.obj_id and status = 'pending';
end $$;

create or replace function aldine_manual_can(m aldine_manual) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select app_uid() is not null and (m.assignee = app_uid() or app_role() = 'director'
    or (m.perm is not null and has_perm(m.perm)) or (m.unit_id is not null and can_manage_unit(m.unit_id)))
$$;

create or replace function aldine_manual_done(p_id uuid, p_done boolean default true, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m aldine_manual; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from aldine_manual where id = p_id for update;
  if not found then raise exception '这件事不存在'; end if;
  if not aldine_manual_can(m) then raise exception '这件事由待办里的办理人或中心负责人确认' using errcode = '42501'; end if;
  if m.status <> 'pending' then raise exception '这件事已经办结'; end if;
  if nt is not null and length(nt) > 300 then raise exception '说明不得超过 300 个字'; end if;
  if not coalesce(p_done, true) and nt is null then raise exception '不必办的请写明原因'; end if;
  update aldine_manual set status = case when coalesce(p_done, true) then 'done' else 'skipped' end, done_at = now(), done_by = app_uid(), note = nt where id = p_id;
  perform emit_event('aldine_manual', p_id, case when coalesce(p_done, true) then 'done' else 'skipped' end, 'pending',
    case when coalesce(p_done, true) then 'done' else 'skipped' end, jsonb_build_object('kind', m.kind, 'unit', m.unit_id, 'person', m.person_id));
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('unit', 'aldine_unbound', 'l_aldine_on_unbound', 'Aldine 项目读不到、自动解除绑定时告诉负责人'),
  ('aldine_quota', 'exhausted', 'l_aldine_on_quota', 'Aldine 编译额度用完，告诉资源岗（一天一次）'),
  ('unit', 'ended', 'l_aldine_on_ended', '研究单元结束：在 Aldine 上归档的待办'),
  ('unit', 'reopened', 'l_aldine_on_reopened', '研究单元重新开始：撤掉归档待办'),
  ('unit', 'owner_changed', 'l_aldine_on_owner', '换负责人：在 Aldine 上转项目所有者的待办'),
  ('person', 'left', 'l_aldine_on_person_left', '成员离开：在 Aldine 上作废其 MCP 令牌的待办'),
  ('person', 'returned', 'l_aldine_on_person_back', '恢复在岗：撤掉作废令牌的待办')
on conflict do nothing;

-- ---------- 待办 ----------
create or replace view todo_src_l_aldine_comment as
  select t.user_id, 'aldine_comment'::text as kind, 'aldine_comment'::text as obj_kind, t.id as obj_id,
         left(format('Aldine 批注%s（研究单元「%s」，批注 %s%s）：%s', case when t.why = 'assigned' then '指派给你' else '提到了你' end, p.name, t.comment_id,
           coalesce('，' || t.path || coalesce(':' || t.line, ''), ''), coalesce(nullif(t.excerpt, ''), '—')), 300) as title,
         aldine_project_link(t.aldine) as link, t.opened_at as since, null::date as due
  from aldine_comment_task t join project p on p.id = t.unit_id join app_user u on u.id = t.user_id and u.active
  where t.closed_at is null and p.active and p.aldine_project_id = t.aldine;

create or replace view todo_src_l_aldine_manual as
  select coalesce(m.assignee, u.id) as user_id, ('aldine_' || m.kind)::text as kind, 'aldine_manual'::text as obj_kind, m.id as obj_id, m.title,
         case when m.unit_id is not null then '#/unit/' || m.unit_id else '#/people' end as link, m.created_at as since, null::date as due
  from aldine_manual m left join app_user u on m.assignee is null and u.active and m.perm is not null and user_perm(u.id, m.perm)
  where m.status = 'pending' and (m.assignee is not null or u.id is not null);

-- ---------- 页面和 MCP 看 ----------
create or replace view api.aldine_manual as
  select m.id, m.kind, m.unit_id, (select name from project where id = m.unit_id) as unit_name, m.aldine, m.person_id,
         (select name from person where id = m.person_id) as person_name, m.assignee, (select name from app_user where id = m.assignee) as assignee_name,
         m.title, m.status, m.created_at, m.done_at, m.note, aldine_manual_can(m) as can_do
  from aldine_manual m
  where app_role() is not null and (aldine_manual_can(m) or (m.unit_id is not null and is_on_project(m.unit_id)));
grant select on api.aldine_manual to app_api;

-- 研究单元的 Aldine 读取情况：最近一次读到、本期提交数、最近提交、开着的批注待办、本月编译额度用完的次数
create or replace view api.aldine_watch as
  select p.id as unit_id, p.name as unit_name, p.aldine_project_id as aldine, w.checked_at, w.ok_at, w.misses, w.last_error, w.last_commit_at, w.access, w.owner_name,
         (select count(*) from aldine_commit_seen s where s.unit_id = p.id and (s.committed_at at time zone 'Asia/Shanghai')::date >= token_period(app_today()))::int as commits_this_period,
         (select count(*) from aldine_comment_task t where t.unit_id = p.id and t.closed_at is null)::int as open_comment_todos,
         (select count(*) from aldine_quota_hit h where h.unit_id = p.id and h.at >= date_trunc('month', now()))::int as quota_hits_this_month
  from project p left join aldine_watch w on w.unit_id = p.id and w.aldine = p.aldine_project_id
  where app_role() is not null and p.layer = 'paper' and (p.aldine_project_id is not null or exists (select 1 from aldine_quota_hit h where h.unit_id = p.id))
    and (can_manage_unit(p.id) or is_on_project(p.id) or has_perm('resource.grant'));
grant select on api.aldine_watch to app_api;

grant execute on function aldine_watch_list() to app_api;
grant execute on function aldine_watch_save(uuid, text, jsonb, jsonb, text, text) to app_api;
grant execute on function aldine_watch_miss(uuid, text, int, text) to app_api;
grant execute on function aldine_quota_report(text, uuid) to app_api;
grant execute on function aldine_manual_done(uuid, boolean, text) to app_api;

select rebuild_my_todo();
