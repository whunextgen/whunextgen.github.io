-- 0652 课题成员连同下属研究单元（中心负责人 2026-12-17 定：研究单元的成员和负责人自动算作所在课题的成员）
--   一、推导，不复制：topic_member_effective(课题) = 课题直属名单 ∪ 下属有效研究单元的名单 ∪ 下属有效研究单元的负责人。
--       每人每个来源一行，source 为 'topic'（直属）或研究单元编号，role 为 member / owner。不往 project_member 写任何行，
--       研究单元的人进出名单、换负责人、研究单元结束（active = false），课题成员随之变化，不另发通知、不记事件。
--       有效研究单元：active、不是申请中（proposed）、不是公共开支；名单行按 project_member_count 原来的口径
--       （joined_on 已到、left_on 未到；档案在岗或非编；对应了账号的账号须启用）；负责人有档案的按档案口径，没档案的按账号在用。
--   二、展示：新视图 api.topic_member_effective，每个课题每人一行，direct 标直属，units 列出来自哪些研究单元（编号、名称、是否负责人）；
--       课题页「成员」一节在直属名单下另列「经研究单元」。可见范围同 api.project_member（can_see_project）。
--       project_member_count(课题) 的总人数改按同一推导计（多算了研究单元负责人），课题列表、双选页的「连同单元 N 人」与名单一致；
--       直属人数（p_include_units = false）和研究单元的人数不变。
--   三、不变（照原样，只读直属名单或原来已经连同研究单元）：
--       权限：is_on_project、can_use_project、request_owner、api.project.member、has_perm('budget.project')、
--         双选的 am_member / express_interest / start_trial、collaborates / user_projects。
--         研究单元的人从课题预算行申请支出，原来已由 can_use_project 放行、由 request_owner 记在研究单元名下，这里不放宽。
--       钱和币：接口额度（member_holding）、研究单元池子份额（unit_share）、兑币、劳务提报与工资表，都不读课题成员，不动。
--       通知和待办：issue_topic / unissue_topic / register_school_reject 原来已发给课题和下属研究单元的负责人与成员；
--         council_subjects_for / tier_motion_sync 原来已连同研究单元；roster_add 的「已加入名单」只在真正加入直属名单时发。
--       人员一侧（api.person.units、hr_summary、selection_roster、selection_reminder_targets）照旧列本人所在的名单。
-- 指南：已同步（web/src/guide.tsx 课题页「成员」一条）

create or replace function topic_member_effective(p_topic uuid)
returns table (topic_id uuid, person_id uuid, user_id uuid, name text, source text, unit_id uuid, role text, joined_on date)
language sql stable security definer set search_path = public as $$
  with root as (
    select t.id from project t
    where t.id = p_topic and t.layer = 'big' and t.active and not t.proposed and t.kind <> 'public'
      and app_role() is not null and can_see_project(t.id)
  ), units as (
    select c.id, c.code, c.owner_id from project c join root on c.parent_id = root.id
    where c.layer = 'paper' and c.active and not c.proposed and c.kind <> 'public'
  ), roster as (
    select m.project_id, m.person_id, pr.user_id, pr.name, m.joined_on
    from project_member m join person pr on pr.id = m.person_id left join app_user u on u.id = pr.user_id
    where pr.status in ('active', 'offroll') and (pr.user_id is null or u.active)
      and m.joined_on <= app_today() and (m.left_on is null or m.left_on > app_today())
  )
  select root.id, r.person_id, r.user_id, r.name, 'topic'::text, null::uuid, 'member'::text, r.joined_on
    from root join roster r on r.project_id = root.id
  union all
  select root.id, r.person_id, r.user_id, r.name, un.code, un.id, 'member', r.joined_on
    from root cross join units un join roster r on r.project_id = un.id
  union all
  select root.id, pr.id, u.id, coalesce(pr.name, u.name), un.code, un.id, 'owner', null::date
    from root cross join units un join app_user u on u.id = un.owner_id left join person pr on pr.user_id = u.id
   where u.active and (pr.id is null or pr.status in ('active', 'offroll'))
$$;
revoke all on function topic_member_effective(uuid) from public;
grant execute on function topic_member_effective(uuid) to app_api;

-- 课题的总人数按同一推导计（按档案去重，没档案的研究单元负责人按账号）；直属人数和研究单元的人数照原来的算法
create or replace function project_member_count(p_project uuid, p_include_units boolean default true) returns integer
language sql stable security definer set search_path = public as $$
  select case when p_include_units and exists (select 1 from project where id = p_project and layer = 'big')
    then (select count(distinct coalesce(e.person_id::text, 'u:' || e.user_id::text))::integer from topic_member_effective(p_project) e)
    else (
      select count(distinct m.person_id)::integer
      from project root
      join project_member m on m.project_id = root.id
      join person pr on pr.id = m.person_id
      left join app_user u on u.id = pr.user_id
      where root.id = p_project and app_role() is not null and root.active and not root.proposed and root.kind <> 'public'
        and pr.status in ('active','offroll') and (pr.user_id is null or u.active)
        and m.joined_on <= app_today() and (m.left_on is null or m.left_on > app_today()))
  end
$$;

-- 课题页的成员：每人一行；direct 为在直属名单里，units 为来自哪些研究单元（按编号排）
create or replace view api.topic_member_effective as
  select e.topic_id, coalesce(e.person_id::text, 'u:' || e.user_id::text) as key,
         e.person_id, e.user_id, min(e.name) as person_name,
         case when pr.status in ('active','offroll') then rank_label(pr.rank) end as rank_label,
         (e.user_id is not null) as linked,
         bool_or(e.source = 'topic') as direct,
         min(e.joined_on) filter (where e.source = 'topic') as joined_on,
         coalesce(jsonb_agg(jsonb_build_object('id', e.unit_id, 'code', e.source, 'name', un.name, 'owner', e.role = 'owner')
                            order by e.source, e.role desc) filter (where e.unit_id is not null), '[]'::jsonb) as units
  from project t
  cross join lateral topic_member_effective(t.id) e
  left join person pr on pr.id = e.person_id
  left join project un on un.id = e.unit_id
  where t.layer = 'big' and app_role() is not null
  group by e.topic_id, e.person_id, e.user_id, pr.status, pr.rank;
grant select on api.topic_member_effective to app_api;
