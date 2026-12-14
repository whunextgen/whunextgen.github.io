-- 研究单元可以标记为「毕业论文」（0613），并加一个毕业论文总览
-- 一、标记只有两种：硕士学位论文（master）、博士学位论文（phd）；不标的是普通研究单元。只有研究单元（layer = 'paper'）能标。
-- 二、只有负责人是学生本人时才能标：负责人在人员档案里的身份是在读硕士或博士研究生（person.kind = 'master' / 'phd'，
--     且 status 为在岗或非编，即仍在读）。
-- 三、每人最多一个标为毕业论文的研究单元（按负责人算，含已结束的；同一个研究单元重复保存不算）。
-- 四、立项申请时可以选（propose_unit 加一个参数）；成立后由负责人、中心负责人、有人事维护权限的人改（set_unit_thesis）。
--     研究单元已结束的，标记不再改（中心负责人除外），与基本项一致。
--     标为毕业论文的，申请人本人是在读硕士、博士研究生的，立项申请不受成长路径身份限制（Intern / RI 也可以提），
--     也不计入负责研究单元的数量上限（RA 已负责两个研究单元，仍可再申请一个毕业论文研究单元）；每人仍只能有一个。
-- 五、毕业论文总览 api.thesis_overview：中心负责人和有人员维护权限（people.manage）的人可见。每人一行：姓名、身份、
--     所在课题（取自成员名单：本人所在课题，以及本人所在研究单元所挂的课题）、毕业论文研究单元、是否已绑定 Aldine 项目、
--     最近一次阶段稿日期。状态按顺序算：未建（没有标记的研究单元）、已交（有阶段稿）、已建未绑（已绑定为空）、已绑未交。
--     模板是否用武大格式不检查。
-- 六、本人待办：在读硕士、博士还没有一个已成立、已标记的研究单元的，首页「我的待办」出现一项「建毕业论文研究单元」，
--     链接到研究目录的研究单元申请；建好并标记后自动消失（申请中、已结束的不算建好）。
-- 指南：已同步（web/src/guide.tsx 增补毕业论文一条；docs/manual/unit-owner.md、docs/manual/director.md 同步）

-- ---------- 一、列 ----------
alter table project add column if not exists thesis text check (thesis in ('master', 'phd'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'project_thesis_paper') then
    alter table project add constraint project_thesis_paper check (thesis is null or layer = 'paper');
  end if;
end $$;

-- ---------- 二、负责人是不是在读的硕士、博士研究生 ----------
create or replace function unit_owner_is_student(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null and exists (
    select 1 from person p where p.user_id = p_user and p.kind in ('master', 'phd') and p.status in ('active', 'offroll'))
$$;
grant execute on function unit_owner_is_student(uuid) to app_api;

-- ---------- 三、成立后改标记 ----------
create or replace function set_unit_thesis(p_unit uuid, p_thesis text) returns void
language plpgsql security definer set search_path = public as $$
declare p project; v text := nullif(btrim(coalesce(p_thesis, '')), ''); other text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not (p.owner_id = app_uid() or app_role() = 'director' or has_perm('people.manage')) then
    raise exception '毕业论文的标记由研究单元负责人、中心负责人或人事岗设置' using errcode = '42501';
  end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，标记不再修改'; end if;
  if v is not null and v not in ('master', 'phd') then raise exception '毕业论文只分硕士学位论文（master）和博士学位论文（phd）'; end if;
  if v is not null then
    if not unit_owner_is_student(p.owner_id) then
      raise exception '只有负责人本人是在读硕士或博士研究生时，才能把研究单元标为毕业论文';
    end if;
    select name into other from project where owner_id = p.owner_id and thesis is not null and id <> p_unit limit 1;
    if other is not null then raise exception '这位负责人已有一个标为毕业论文的研究单元「%」，每人只能有一个', other; end if;
  end if;
  if v is not distinct from p.thesis then return; end if;
  update project set thesis = v where id = p_unit;
  perform emit_event('unit', p_unit, case when v is null then 'thesis_cleared' else 'thesis_marked' end, p.thesis, v, jsonb_build_object('by', case when p.owner_id = app_uid() then 'owner' else 'admin' end));
end $$;
grant execute on function set_unit_thesis(uuid, text) to app_api;

-- ---------- 四、立项申请时选：propose_unit 加一个参数 ----------
-- 原函数只有 7 个参数，换签名要先去掉，否则带默认值的 8 参数版本和它同时匹配
drop function if exists public.propose_unit(uuid, uuid, text, date, date, text, text);

create or replace function public.propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text default null, p_thesis text default null)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n text := btrim(coalesce(p_name, '')); r text := nullif(btrim(coalesce(p_note, '')), ''); th text := nullif(btrim(coalesce(p_thesis, '')), '');
  par project; old project; c text; i int; uid uuid; ids uuid[] := '{}'; other text;
begin
  -- 标为毕业论文的研究单元：负责人本人是在读硕士、博士研究生的，立项申请不受成长路径身份限制，
  -- 也不计入负责研究单元的数量上限；每人仍只能有一个（下面的单号检查照旧）。
  if app_role() is distinct from 'director' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then
    if p_id is null and th is null and not user_rank_at_least(app_uid(), coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')) then raise exception '研究单元由 % 及以上身份提出和负责；Intern 先完成本级主线任务并通过 RA 考核', initcap(coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')); end if;
    if p_id is null and th is null and user_rank(app_uid()) = 'assistant' and (select count(*) from project where owner_id = app_uid() and layer = 'paper' and active and thesis is null) >= 2 then raise exception 'Assistant 同时负责的研究单元不超过两个（标为毕业论文的不计入）'; end if;
  end if;
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if n = '' then raise exception '请填写研究单元名称'; end if;
  if length(n) > 60 then raise exception '研究单元名称不得超过 60 个字'; end if;
  if r is null then raise exception '请填写说明：研究内容，以及拟使用的经费和资源'; end if;
  if length(r) > 1000 then raise exception '说明不得超过 1000 个字'; end if;
  if (p_meeting_on is null) <> (p_minutes_on is null) then raise exception '联席会议通过的日期和纪要发出的日期须一起填写；都不填的，提交后由正则列入联席会议议程'; end if;
  if p_minutes_on < p_meeting_on then raise exception '纪要发出日期不得早于会议日期'; end if;
  if th is not null and th not in ('master', 'phd') then raise exception '毕业论文只分硕士学位论文（master）和博士学位论文（phd）'; end if;
  if th is not null then
    if not unit_owner_is_student(app_uid()) then raise exception '只有负责人本人是在读硕士或博士研究生时，才能把研究单元标为毕业论文'; end if;
    select name into other from project where owner_id = app_uid() and thesis is not null and id is distinct from p_id limit 1;
    if other is not null then raise exception '这位负责人已有一个标为毕业论文的研究单元「%」，每人只能有一个', other; end if;
  end if;
  select * into par from project where id = p_parent;
  if not found or par.layer <> 'big' then raise exception '所挂课题不存在'; end if;
  if par.kind = 'public' then raise exception '中心公共开支之下不设研究单元'; end if;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用，研究单元须挂在已立项的课题之下'; end if;
  if nullif(btrim(coalesce(p_members, '')), '') is not null then
    begin
      ids := string_to_array(replace(p_members, ' ', ''), ',')::uuid[];
    exception when others then raise exception '成员名单格式有误';
    end;
  end if;
  if exists (select 1 from unnest(ids) x where not exists (select 1 from app_user u where u.id = x and u.active)) then raise exception '拟加入的成员中有人不存在或已停用'; end if;
  if exists (select 1 from project where parent_id = p_parent and name = n and active and id is distinct from p_id) then raise exception '该课题下已有同名研究单元「%」', n; end if;
  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception '% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程', p_meeting_on;
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('project_code:' || par.code));
    select coalesce(max(substring(code from '-(\d+)$')::int), 0) + 1 into i from project where parent_id = p_parent and code ~ ('^' || regexp_replace(par.code, '([^A-Za-z0-9])', '\\\1', 'g') || '-\d+$');
    loop
      c := par.code || '-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from project where code = c);
      i := i + 1;
    end loop;
    insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, apply_note, meeting_on, minutes_on, applied_at, thesis)
    values (c, n, par.kind, app_uid(), true, 'paper', p_parent, true, r, p_meeting_on, p_minutes_on, now(), th) returning id into uid;
  else
    select * into old from project where id = p_id for update;
    if not found or old.layer <> 'paper' or not old.proposed or old.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
    if old.owner_id is distinct from app_uid() then raise exception '仅申请人可修改申请' using errcode = '42501'; end if;
    if old.parent_id <> p_parent then raise exception '所挂课题不得修改，请撤回后重新申请'; end if;
    if old.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，标记不再修改'; end if;
    update project set name = n, apply_note = r, meeting_on = p_meeting_on, minutes_on = p_minutes_on, applied_at = now(), return_note = null, checked_by = null, checked_at = null, parent_ok_by = null, parent_ok_at = null, thesis = th where id = p_id;
    delete from project_member where project_id = p_id;
    uid := p_id;
  end if;
  insert into project_member (project_id, user_id, joined_on, added_by)
  select uid, s.x, app_today(), app_uid() from (select distinct x from unnest(ids) x) s where s.x <> app_uid();
  if has_perm('budget.project', p_parent) then
    update project set parent_ok_by = app_uid(), parent_ok_at = now() where id = uid;
    perform notify_user(u.id, format('研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，联席会议 %s 通过', (select name from app_user where id = app_uid()), n, par.name, case when p_meeting_on is null then '待联席会议表决' else '联席会议 ' || p_meeting_on || ' 通过' end))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  else
    perform notify_user_act(jsonb_build_object('kind', 'unit_consent', 'unit', uid), par.owner_id, format('研究单元申请待同意：%s 申请在课题「%s」之下成立「%s」，使用该课题的预算。请在研究目录「研究单元申请」一栏同意或退回', (select name from app_user where id = app_uid()), par.name, n));
  end if;
  perform emit_event('unit', uid, case when p_id is null then 'applied' else 'reapplied' end, null, 'applying', jsonb_build_object('topic', p_parent));
  perform unit_motion_sync(uid);
  return uid;
end $function$;

-- ---------- 五、研究单元的视图带出标记（末尾加列） ----------
create or replace view api.project as
select p.id, p.code, p.name, p.kind, p.owner_id, u.name as owner_name, p.active,
         can_edit_project(p.id) as mine, p.labor_cap_ratio,
         p.layer, p.parent_id, pp.code as parent_code, pp.name as parent_name, pp.owner_id as parent_owner_id,
         can_see_project(p.id) as seen,
         is_on_project(p.id) as member,
         (p.kind <> 'public' and p.active and (has_perm('budget.project', p.id) or has_perm('budget.setup'))) as can_roster,
         project_member_count(p.id) as members,
         u.scholar_url as owner_scholar_url, project_member_count(p.id, false) as direct_members,
         p.unit_status, p.recruiting, p.aldine_main, p.repo_url, p.target_venue,
         (p.layer = 'paper' and can_edit_unit_basics(p.id)) as can_edit_basics,
         (p.layer = 'paper' and can_manage_unit(p.id)) as can_manage_unit,
         p.thesis,
         (p.layer = 'paper' and (p.owner_id = app_uid() or app_role() = 'director' or has_perm('people.manage'))) as can_set_thesis
  from project p left join app_user u on u.id = p.owner_id left join project pp on pp.id = p.parent_id
  where app_role() is not null and (p.active or has_perm('budget.setup')
    or (p.layer = 'paper' and (p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))));

-- 研究单元申请一栏带出标记，修改申请时能带出原来的选择
create or replace view api.unit_apply as
  select p.id, p.code, p.name, p.parent_id, pp.code as parent_code, pp.name as parent_name, p.owner_id, (select name from app_user where id = p.owner_id) as owner_name,
         p.apply_note, p.meeting_on, p.minutes_on, p.applied_at, p.return_note, (select name from app_user where id = p.checked_by) as checked_by_name, p.checked_at,
         p.proposed, add_workdays(p.minutes_on, 3) as veto_until,
         (select string_agg(u.name, '、' order by u.name) from project_member m join app_user u on u.id = m.user_id where m.project_id = p.id and m.left_on is null) as member_names,
         (select string_agg(m.user_id::text, ',') from project_member m where m.project_id = p.id and m.left_on is null) as member_ids,
         (p.owner_id is not distinct from app_uid()) as mine,
         p.parent_ok_at, (select name from app_user where id = p.parent_ok_by) as parent_ok_by_name, (select name from app_user where id = pp.owner_id) as parent_owner_name,
         (p.proposed and has_perm('budget.project', pp.id)) as can_ok,
         p.thesis
  from project p join project pp on pp.id = p.parent_id
  where p.applied_at is not null and p.layer = 'paper' and p.active and app_role() is not null
    and (not p.proposed or p.owner_id = app_uid() or has_perm('budget.evaluate') or has_perm('budget.setup') or can_manage_project(pp.id) or has_perm('budget.project', pp.id));
grant select on api.unit_apply to app_api;

-- ---------- 六、毕业论文总览 ----------
-- 每人一行：姓名、身份、所在课题、毕业论文研究单元、是否已绑定 Aldine、最近一次阶段稿日期、状态
create or replace view api.thesis_overview as
select p.id as person_id, p.name, p.kind, p.user_id,
       case p.kind when 'phd' then '博士' else '硕士' end as kind_label,
       (select string_agg(x.label, '、' order by x.code) from (
          select distinct tp.code, tp.code || ' ' || tp.name as label
          from project pr
          join project tp on tp.id = case when pr.layer = 'paper' then pr.parent_id else pr.id end
          where pr.active and not pr.proposed and tp.active and tp.kind <> 'public'
            and (pr.owner_id = p.user_id
                 or exists (select 1 from project_member m where m.project_id = pr.id and m.user_id = p.user_id and m.left_on is null))) x) as topics,
       u.id as unit_id, u.code as unit_code, u.name as unit_name, u.unit_status,
       coalesce(u.aldine_project_id, u.aldine_main) as aldine_project,
       s.last_on as last_snapshot_on,
       case when u.id is null then 'none'
            when s.last_on is not null then 'draft'
            when coalesce(u.aldine_project_id, u.aldine_main) is null then 'unbound'
            else 'bound' end as state
  from person p
  left join lateral (
    select x.id, x.code, x.name, x.unit_status, x.aldine_project_id, x.aldine_main
    from project x
    where x.owner_id = p.user_id and x.layer = 'paper' and x.thesis is not null and x.active and not x.proposed
    order by x.created_at limit 1) u on true
  left join lateral (
    select (max(sn.submitted_at) at time zone 'Asia/Shanghai')::date as last_on
    from snapshot sn where sn.project_id = u.id and sn.person_id is null) s on true
 where app_role() is not null and (app_role() = 'director' or has_perm('people.manage'))
   and p.kind in ('master', 'phd') and p.status in ('active', 'offroll');
grant select on api.thesis_overview to app_api;

-- ---------- 七、本人待办 ----------
-- 在读硕士、博士还没有一个已成立、已标记的研究单元的，出现一项；建好并标记后自动消失
create or replace view todo_src_s_thesis as
select p.user_id, 'thesis_unit'::text as kind, 'person'::text as obj_kind, p.id as obj_id,
       format('建毕业论文研究单元：在读%s研究生的学位论文在 Aldine 撰写，并以本人学位论文成立一个研究单元，标为毕业论文',
         case p.kind when 'phd' then '博士' else '硕士' end) as title,
       '#/research/apply'::text as link, p.joined_on::timestamptz as since, null::date as due
from person p
where p.user_id is not null and p.kind in ('master', 'phd') and p.status in ('active', 'offroll')
  and not exists (select 1 from project u where u.owner_id = p.user_id and u.layer = 'paper'
                    and u.active and not u.proposed and u.thesis is not null);

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('thesis_unit', '毕业论文', 'warn', '去建', 56, '待建毕业论文研究单元 {n} 个')
on conflict (kind) do nothing;

select rebuild_my_todo();
