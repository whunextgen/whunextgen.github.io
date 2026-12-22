-- 0676 从 Aldine 交了阶段稿，「本期推进」却显示提交 0 次；成员本来就在项目里，仍通知负责人手动加（反馈 100105）
--   为什么是 0：「Aldine 提交」数的是 aldine_commit_seen，只由每日巡检写入——以负责人的身份读绑定项目的提交记录，同一个项目 20 小时才读一次。
--     一、交稿以后到下一次巡检之前，一直是 0；
--     二、项目是成员建的、负责人在 Aldine 上打不开时，巡检读到 403、404，永远是 0，连续几次还会解除绑定。
--   改后：
--     1. 交阶段稿时正则本来就以交稿人本人的身份读过提交记录（核对版本号）。读到的提交经 aldine_commits_put 当场记下（worker 调）。
--     2. 交了稿而那个版本还没记下的，巡检不等 20 小时，下一轮就读（aldine_watch_list）。
--     3. 负责人没有权限打开（403，项目还在）、但近 28 天有别的成员从这个项目交过稿的，不解除绑定，改为告诉负责人请那位成员把他加进项目。
--   共享：aldine_has_access 按记录判断某人是否已能打开项目（从它交过稿、在它上面有提交、是它在 Aldine 上的所有者）。
--     已能打开的不再排「加进 Aldine 项目」，已排的作废，也不通知负责人、不进待办。之后被移出过名单的不算。
-- 指南：已同步（web/src/guide.tsx「研究单元」、docs/manual/unit-owner.md、member.md）

-- 谁从哪个 Aldine 项目交过稿（能交就是能打开）
create table if not exists aldine_access (
  aldine  text not null,
  user_id uuid not null references app_user(id),
  at      timestamptz not null default now(),
  primary key (aldine, user_id)
);
select seal('aldine_access');
insert into aldine_access (aldine, user_id, at)
select s.aldine_project, s.submitted_by, max(s.submitted_at) from snapshot s where s.aldine_project is not null and s.submitted_by is not null group by 1, 2
on conflict do nothing;

create or replace function aldine_has_access(p_unit uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  with p as (select id, owner_id, aldine_project_id as a from project where id = p_unit and aldine_project_id is not null),
  ev as (
    select max(x.at) as at from (
      select c.at from aldine_access c, p where c.aldine = p.a and c.user_id = p_user
      union all select c.committed_at from aldine_commit_seen c, p where c.unit_id = p.id and c.aldine = p.a and c.user_id = p_user
      union all select w.ok_at from aldine_watch w, p where w.unit_id = p.id and w.aldine = p.a and w.owner_name is not null and aldine_match_user(p.id, w.owner_name) = p_user) x)
  select coalesce((select ev.at is not null and not exists (
    -- 之后排过「移出 Aldine 项目」的，说不准还在不在，不算
    select 1 from aldine_op o where o.unit_id = p_unit and o.user_id = p_user and o.kind = 'share_remove' and o.status in ('done', 'failed') and o.updated_at >= ev.at) from ev), false)
$$;
revoke all on function aldine_has_access(uuid, uuid) from public;

-- ---------- 交稿：记下交稿人能打开这个项目（先于绑定事件） ----------
do $d$
declare f text := pg_get_functiondef('public.aldine_bind_for_submit(uuid, text)'::regprocedure); g text;
begin
  g := replace(f, E'    return;\n  end if;\n  other :=', E'    perform aldine_access_put(p_aldine);\n    return;\n  end if;\n  other :=');
  if g = f then raise exception '交稿绑定（已绑定）没有改上'; end if; f := g;
  g := replace(f, '  update project set aldine_project_id = p_aldine where id = p_unit;', E'  perform aldine_access_put(p_aldine);\n  update project set aldine_project_id = p_aldine where id = p_unit;');
  if g = f then raise exception '交稿绑定（新绑定）没有改上'; end if;
  execute $x$create or replace function aldine_access_put(p_aldine text) returns void
language sql security definer set search_path = public as $b$
  insert into aldine_access (aldine, user_id, at) select p_aldine, app_uid(), now() where app_uid() is not null
  on conflict (aldine, user_id) do update set at = excluded.at
$b$$x$;
  execute g;
end $d$;
revoke all on function aldine_access_put(text) from public;

-- ---------- 交稿时读到的提交当场记下 ----------
-- p_commits：[{hash, date, author, message}]，main 的提交记录；只记上一期起始日以来的。返回新记的条数
create or replace function aldine_commits_put(p_unit uuid, p_aldine text, p_commits jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare p project; c jsonb; at timestamptz; n int := 0; ins int; newest timestamptz;
  since timestamptz := ((token_period(app_today()) - 14)::timestamp at time zone 'Asia/Shanghai');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from project where id = p_unit;
  if not found or p.aldine_project_id is distinct from p_aldine then return 0; end if;
  for c in select * from jsonb_array_elements(case when jsonb_typeof(p_commits) = 'array' then p_commits else '[]'::jsonb end) loop
    if coalesce(c ->> 'hash', '') !~ '^[0-9a-f]{7,64}$' then continue; end if;
    begin at := (c ->> 'date')::timestamptz; exception when others then continue; end;
    if at is null or at < since or at > greatest(now(), app_today()::timestamptz) + interval '1 day' then continue; end if;
    insert into aldine_commit_seen (unit_id, hash, aldine, committed_at, author, user_id, message)
    values (p_unit, c ->> 'hash', p_aldine, at, left(c ->> 'author', 100), aldine_match_user(p_unit, c ->> 'author'), left(nullif(btrim(c ->> 'message'), ''), 300))
    on conflict do nothing;
    get diagnostics ins = row_count;
    n := n + ins;
    newest := greatest(newest, at);
  end loop;
  if n > 0 then perform emit_event('unit', p_unit, 'aldine_commits', null, null, jsonb_build_object('aldine', p_aldine, 'count', n, 'last', newest, 'by', 'snapshot')); end if;
  return n;
end $$;
select expose('aldine_commits_put(uuid, text, jsonb)');   -- 与 aldine_watch_save 同：worker 以系统身份调，登录的人调即拒

-- ---------- 巡检：交了稿、那个版本还没记下的，不等 20 小时 ----------
do $d$
declare f text := pg_get_functiondef('public.aldine_watch_list()'::regprocedure); g text;
begin
  g := replace(f, 'or w.checked_at < now() - make_interval(hours => hrs))', E'or w.checked_at < now() - make_interval(hours => hrs)\n'
    || E'        or exists (select 1 from snapshot s where s.project_id = p.id and s.period_start = token_period(app_today()) and s.aldine_project = p.aldine_project_id\n'
    || E'                     and s.aldine_commit is not null and s.submitted_at > w.checked_at\n'
    || E'                     and not exists (select 1 from aldine_commit_seen c where c.unit_id = p.id and c.hash = s.aldine_commit)))');
  if g = f then raise exception '巡检名单没有改上'; end if;
  execute g;
  -- 负责人没有权限（403）、别的成员近 28 天从这个项目交过稿的：项目还在（404 是项目没了，照旧解除），不解除绑定，告诉负责人一次
  f := pg_get_functiondef('public.aldine_watch_miss(uuid, text, integer, text)'::regprocedure);
  g := replace(f, '  update project set aldine_project_id = null where id = p_unit;', $x$  if p_status = 403 and exists (select 1 from aldine_access a where a.aldine = p_aldine and a.user_id is distinct from p.owner_id and a.at > now() - interval '28 days') then
    if w.misses = greatest(lim, 1) then
      perform e_tell(p.owner_id, format('你在 Aldine 上打不开研究单元「%s」绑定的项目 %s，但 %s 最近从它交过阶段稿。请让他在 Aldine 的分享设置里把你加进去；加之前，正则每天读不到这个项目的提交，只在交阶段稿时记。',
        p.name, p_aldine, (select u.name from aldine_access a join app_user u on u.id = a.user_id where a.aldine = p_aldine and a.user_id is distinct from p.owner_id order by a.at desc limit 1)), '#/unit/' || p.id);
    end if;
    return false;
  end if;
  update project set aldine_project_id = null where id = p_unit;$x$);
  if g = f then raise exception '读不到项目的处理没有改上'; end if;
  execute g;
end $d$;

-- ---------- 共享：已能打开的不排、不通知 ----------
do $d$
declare f text := pg_get_functiondef('public.aldine_queue(text, uuid, uuid, uuid, jsonb)'::regprocedure); g text;
begin
  g := replace(f, E'begin\n  insert into aldine_op', E'begin\n  if p_kind = ''share_add'' and aldine_has_access(p_unit, p_user) then return null; end if;\n  insert into aldine_op');
  if g = f then raise exception '排队没有改上'; end if;
  execute g;
  -- 办完一轮没成的：这时已看得出本人能打开的，作废，不通知
  f := pg_get_functiondef('public.aldine_op_done(bigint, boolean, jsonb, text, boolean)'::regprocedure);
  g := replace(f, '  update aldine_op set tries = tries + 1, last_error', $x$  if o.kind = 'share_add' and aldine_has_access(o.unit_id, o.user_id) then
    update aldine_op set status = 'skipped', last_error = '本人已能打开这个 Aldine 项目', updated_at = now() where id = p_id;
    return;
  end if;
  update aldine_op set tries = tries + 1, last_error$x$);
  if g = f then raise exception '同步办结没有改上'; end if;
  execute g;
end $d$;
do $d$
declare f text := pg_get_viewdef('public.todo_src_c_aldine_share'::regclass); g text;
begin
  g := replace(f, '((o.status = ''failed''::text) AND', '((o.status = ''failed''::text) AND (NOT ((o.kind = ''share_add''::text) AND aldine_has_access(o.unit_id, o.user_id))) AND');
  if g = f then raise exception '共享待办没有改上'; end if;
  execute 'create or replace view public.todo_src_c_aldine_share as ' || g;
end $d$;
