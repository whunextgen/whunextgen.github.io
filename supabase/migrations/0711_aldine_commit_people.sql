-- 0711 Aldine 提交对到每个写的人，提交记录翻页读全，系统署名不能认领
-- 一、一次提交可以有几个人（网页自动保存里一起写的人，记在 Co-authored-by）。以前每天读 Aldine 只记第一个人，合写的漏掉。
--     新表 aldine_commit_person 每人一行；写稿奖励、研究单元推进奖励平分、日常自动登记、认领署名、
--     培养路径「累计六期」、「本期推进」显示的提交人都改读它。
--     aldine_commit_seen 仍是每次提交一行：推进与停滞数的提交次数不变，user_id 仍是第一作者。去重不变：写稿每人每期一次，推进每单元每期一次，日常每人每天一次。
-- 二、提交记录一页 250 条，翻页读；一轮读不完的把位置记在 aldine_watch.scan，下一轮（不等满一天）接着读，读完才清。
--     每次从上次读到的那天再往回多看 14 天：合并进 main 的分支带来的旧日期提交、以前漏记的合写人都补上；不早于开始记这个项目的时候（scan_from）。
-- 三、「Aldine」是系统自己提交用的署名，与 Assistant、Claude 一样不对人、不能认领、不进认领待办。
-- 历史：已有提交按 aldine_commit_seen 原样搬进新表，不触发日常登记；合写人等 worker 下一次读时补最近两周的。已结算的推进奖励不重分。
-- 指南：已同步（unit-progress）
-- 上线：先迁移，再部署 worker；中间旧 worker 照常能记（只记第一作者）。

-- ---------- 一、每人一行 ----------
create table if not exists aldine_commit_person (
  unit_id      uuid not null,
  hash         text not null,
  name         text not null,
  user_id      uuid references app_user(id),
  committed_at timestamptz not null,
  foreign key (unit_id, hash) references aldine_commit_seen(unit_id, hash) on delete cascade
);
create unique index if not exists aldine_commit_person_key on aldine_commit_person (unit_id, hash, lower(name));
create index if not exists aldine_commit_person_user on aldine_commit_person (user_id, committed_at) where user_id is not null;
create index if not exists aldine_commit_person_nouser on aldine_commit_person (unit_id, committed_at) where user_id is null;
select seal('aldine_commit_person');
comment on table aldine_commit_person is '一次 Aldine 提交里写的每个人（作者或请求人、一起写的人）；user_id 为空的是对不上人的署名';

-- 不是人的署名：Aldine 自己的系统提交、智能体
create or replace function aldine_system_name(p_name text) returns boolean language sql immutable set search_path = public as $$
  select lower(btrim(coalesce(p_name, ''))) in ('aldine', 'assistant', 'claude')
$$;
revoke execute on function aldine_system_name(text) from public;
grant execute on function aldine_system_name(text) to app_api;

insert into aldine_commit_person (unit_id, hash, name, user_id, committed_at)
  select unit_id, hash, btrim(coalesce(author, '')), case when not aldine_system_name(author) then user_id end, committed_at from aldine_commit_seen
on conflict do nothing;

-- 第一作者随 aldine_commit_seen 记进来、改了对到的人也跟着改
create or replace function trg_commit_person() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into aldine_commit_person (unit_id, hash, name, user_id, committed_at)
  values (new.unit_id, new.hash, btrim(coalesce(new.author, '')), case when not aldine_system_name(new.author) then new.user_id end, new.committed_at)
  on conflict (unit_id, hash, lower(name)) do update set user_id = excluded.user_id;
  return null;
end $$;
drop trigger if exists commit_person on aldine_commit_seen;
create trigger commit_person after insert or update of user_id on aldine_commit_seen for each row execute function trg_commit_person();

-- 日常自动登记改挂在每人一行上（函数不变：0621 trg_commit_daily）
drop trigger if exists commit_daily on aldine_commit_seen;
drop trigger if exists commit_daily on aldine_commit_person;
create trigger commit_daily after insert or update of user_id on aldine_commit_person for each row execute function trg_commit_daily();

create function pg_temp.fn_sub(p_fn text, variadic p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text; i int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 2 loop
    x := replace(d, p_pairs[i * 2 - 1], p_pairs[i * 2]);
    if x = d then raise exception '0711：% 找不到要改的地方：%', p_fn, left(p_pairs[i * 2 - 1], 60); end if;
    d := x;
  end loop;
  execute d;
end $$;

-- 奖励：推进平分、写稿都按每人一行算（两处同一张表名）
select pg_temp.fn_sub('iter_coin_tick()', 'from aldine_commit_seen s', 'from aldine_commit_person s');
do $$ begin
  if pg_get_functiondef('public.iter_coin_tick()'::regprocedure) like '%aldine_commit_seen%' then raise exception '0711：iter_coin_tick 还有没改到的地方'; end if;
end $$;

-- 培养路径「累计六期」：本人在该单元有提交的期，合写的也算
select pg_temp.fn_sub('path_auto(uuid,text)', 'from aldine_commit_seen c where c.user_id = u', 'from aldine_commit_person c where c.user_id = u');
-- 「本期推进」的提交人列出每个写的人；提交次数仍数 aldine_commit_seen
select pg_temp.fn_sub('unit_period_parts(uuid,date)', 'coalesce(u.name, nullif(btrim(s.author), ''''), ''—'')), ''{}'') from aldine_commit_seen s',
  'coalesce(u.name, nullif(s.name, ''''), ''—'')), ''{}'') from aldine_commit_person s');

-- 系统署名不对人
select pg_temp.fn_sub('aldine_match_user(uuid,text)', 'if n = '''' then return null; end if;', 'if n = '''' or aldine_system_name(n) then return null; end if;');

-- ---------- 二、翻页读 ----------
alter table aldine_watch add column if not exists scan jsonb;
alter table aldine_watch add column if not exists scan_from timestamptz;
comment on column aldine_watch.scan is '上一轮没读完时的位置（worker aldine-watch.ts 的 ScanState）；空的是已读完';
comment on column aldine_watch.scan_from is '从什么时候的提交开始记，往回多看时不早于它';
update aldine_watch w set scan_from = least(now() - interval '14 days',
  (select min(s.committed_at) from aldine_commit_seen s where s.unit_id = w.unit_id and s.aldine = w.aldine)) where scan_from is null;

drop function aldine_watch_list();
create function aldine_watch_list() returns table(unit_id uuid, aldine text, act_as uuid, last_hash text, since timestamptz, scan jsonb)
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
           coalesce(case when w.aldine = p.aldine_project_id then greatest(w.last_commit_at - interval '14 days', w.scan_from) end, now() - interval '14 days'),
           case when w.aldine = p.aldine_project_id then w.scan end
    from project p join app_user u on u.id = p.owner_id and u.active
      left join aldine_watch w on w.unit_id = p.id
    where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is not null
      and (w.checked_at is null or w.aldine is distinct from p.aldine_project_id or w.scan is not null or w.checked_at < now() - make_interval(hours => hrs))
    order by w.checked_at nulls first, p.id
    limit greatest(lim, 1);
end $$;
revoke execute on function aldine_watch_list() from public;
grant execute on function aldine_watch_list() to app_api;

-- p_commits 每条多一个 people（这次提交里写的每个人）；p_scan：没读完的位置，'{}' 是读完了，null 是这一轮没读到提交记录（位置不动）。
-- 提交和位置在同一个事务里记，不会记了位置却丢了提交
do $$
declare d text := pg_get_functiondef('public.aldine_watch_save(uuid,text,jsonb,jsonb,text,text)'::regprocedure); x text; pr text[]; i int;
begin
  pr := array[
    'p_owner_name text DEFAULT NULL::text)', 'p_owner_name text DEFAULT NULL::text, p_scan jsonb DEFAULT NULL::jsonb)',
    'insert into aldine_watch (unit_id, aldine) values (p_unit, p_aldine)', 'insert into aldine_watch (unit_id, aldine, scan_from) values (p_unit, p_aldine, now() - interval ''14 days'')',
    'on conflict (unit_id) do update set aldine = excluded.aldine,
    last_hash =', 'on conflict (unit_id) do update set aldine = excluded.aldine,
    scan = case when aldine_watch.aldine = excluded.aldine then aldine_watch.scan end,
    scan_from = case when aldine_watch.aldine = excluded.aldine then coalesce(aldine_watch.scan_from, excluded.scan_from) else excluded.scan_from end,
    last_hash =',
    '    n := n + ins;
', '    n := n + ins;
    -- 一起写的人（第一作者由 commit_person 触发器记）
    insert into aldine_commit_person (unit_id, hash, name, user_id, committed_at)
      select p_unit, c ->> ''hash'', x.name, aldine_match_user(p_unit, x.name), at
      from (select distinct on (lower(btrim(v))) left(btrim(v), 100) as name
            from jsonb_array_elements_text(case when jsonb_typeof(c -> ''people'') = ''array'' then c -> ''people'' else ''[]''::jsonb end) v
            where btrim(v) <> '''' and not aldine_system_name(v) order by lower(btrim(v)), v) x
    on conflict do nothing;
',
    '  if n > 0 then
', '  if p_scan is not null then
    update aldine_watch set scan = case when p_scan ? ''skip'' then p_scan end where unit_id = p_unit;
  end if;
  if n > 0 then
'];
  for i in 1 .. array_length(pr, 1) / 2 loop
    x := replace(d, pr[i * 2 - 1], pr[i * 2]);
    if x = d then raise exception '0711：aldine_watch_save 找不到要改的地方：%', left(pr[i * 2 - 1], 60); end if;
    d := x;
  end loop;
  drop function aldine_watch_save(uuid, text, jsonb, jsonb, text, text);
  execute d;
end $$;
revoke execute on function aldine_watch_save(uuid, text, jsonb, jsonb, text, text, jsonb) from public;
grant execute on function aldine_watch_save(uuid, text, jsonb, jsonb, text, text, jsonb) to app_api;

-- ---------- 三、认领署名 ----------
select pg_temp.fn_sub('claim_aldine_name(uuid,text)',
  'if a in (''Assistant'', ''Claude'') then raise exception ''智能体的署名不能认领''; end if;',
  'if lower(a) = ''aldine'' then raise exception ''「Aldine」是系统自己提交用的署名，不能认领''; end if;
  if aldine_system_name(a) then raise exception ''智能体的署名不能认领''; end if;',
  'from aldine_commit_seen s where s.unit_id = p_unit and s.user_id is null and lower(btrim(s.author)) = lower(a)',
  'from aldine_commit_person s where s.unit_id = p_unit and s.user_id is null and lower(s.name) = lower(a)',
  '  update aldine_commit_seen set user_id = me where unit_id = p_unit and user_id is null and lower(btrim(author)) = lower(a);
  get diagnostics n = row_count;',
  '  select count(*)::int into n from aldine_commit_person s where s.unit_id = p_unit and s.user_id is null and lower(s.name) = lower(a);
  update aldine_commit_seen set user_id = me where unit_id = p_unit and user_id is null and lower(btrim(author)) = lower(a);
  update aldine_commit_person set user_id = me where unit_id = p_unit and user_id is null and lower(name) = lower(a);');

create or replace view todo_src_u_aldine_claim as
  select x.user_id, 'aldine_claim'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         left(format('把你的 Aldine 署名对到正则：研究单元「%s」有提交对不上人（署名 %s）', p.name, array_to_string(n.names, '、')), 300) as title,
         '#/unit/' || p.id as link, n.since, null::date as due
  from project p
  join lateral (select array_agg(distinct s.name) as names, min(s.committed_at) as since from aldine_commit_person s
                where s.unit_id = p.id and s.user_id is null and s.committed_at >= now() - interval '28 days'
                  and s.name <> '' and not aldine_system_name(s.name)) n on n.names is not null
  join lateral (select p.owner_id as user_id union select m.user_id from project_member m where m.project_id = p.id and m.left_on is null and m.user_id is not null) x on x.user_id is not null
  join app_user au on au.id = x.user_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is not null;

-- 研究单元主页列出的待认领署名：只换这一列，视图其余部分取现在的定义
do $$
declare d text := rtrim(pg_get_viewdef('api.unit_progress'::regclass, true), E'; \n'); x text;
begin
  x := regexp_replace(d, '\(\s*SELECT COALESCE\(array_agg\(DISTINCT btrim\(s\.author\)\).*?\) AS unclaimed', '(select coalesce(array_agg(distinct s.name), ''{}'') from aldine_commit_person s
      where s.unit_id = u.id and s.user_id is null and s.committed_at >= now() - interval ''28 days'' and s.name <> '''' and not aldine_system_name(s.name)) as unclaimed');
  if x = d then raise exception '0711：api.unit_progress 找不到要改的地方'; end if;
  execute 'create or replace view api.unit_progress as ' || x;
end $$;
