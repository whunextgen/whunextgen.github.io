-- 0650 毕业论文总览：只读视图加一个页面，中心负责人和有人员维护权限的人看全体在读硕士、博士的毕业论文进度。
-- 一、视图 api.thesis_overview：对象口径与 0614 主线任务一致（app_user.kind 为 phd 或 master、账号在用、人员档案在岗），每人一行：
--      姓名、身份（博士研究生/硕士研究生）、所在课题（成员名单里本人所在的课题，加上本人所在研究单元挂的课题，去重）、
--      毕业论文研究单元（project.thesis 为真、负责人是本人的那一个：编号、名称、状态）、是否已绑定 Aldine 项目、
--      最近一次阶段稿日期（snapshot.submitted_at）。
--      状态按顺序算：未建（没有标记为毕业论文的研究单元）、申请中（有，但还在申请）、已建未绑 Aldine、已绑未交阶段稿、已交阶段稿。
-- 二、权限：app_role() = 'director' 或 has_perm('people.manage') 才看得到任何行；其他人看不到行。
-- 三、不改 0614、0635、0636 的任何函数；不加待办（0614 的主线任务已经管提醒）。
-- 指南：已同步（web/src/guide.tsx 新条目「毕业论文总览」；docs/manual/director.md 五之一）

create or replace view api.thesis_overview as
select
  u.id as user_id,
  u.name,
  u.kind,
  coalesce((select array_agg(x.name order by x.name) from (
      select distinct t.id, t.name
      from project t
      where t.layer = 'big' and t.active and t.kind <> 'public'
        and (
          exists (select 1 from project_member m where m.project_id = t.id and m.user_id = u.id and m.left_on is null)
          or exists (select 1 from project p
                     where p.layer = 'paper' and p.active and p.parent_id = t.id
                       and (p.owner_id = u.id
                            or exists (select 1 from project_member m2 where m2.project_id = p.id and m2.user_id = u.id and m2.left_on is null)))
        )
  ) x), '{}') as topics,
  th.id as unit_id,
  th.code as unit_code,
  th.name as unit_name,
  th.unit_status,
  (th.aldine_project_id is not null) as aldine_bound,
  (select max(s.submitted_at) from snapshot s where s.project_id = th.id and s.person_id is null) as last_snapshot_at,
  case
    when th.id is null then 'none'
    when th.unit_status = 'applying' then 'applying'
    when th.aldine_project_id is null then 'built'
    when not exists (select 1 from snapshot s where s.project_id = th.id and s.person_id is null) then 'bound'
    else 'draft'
  end as status
from app_user u
left join lateral (
  select p.id, p.code, p.name, p.unit_status, p.aldine_project_id
  from project p
  where p.owner_id = u.id and p.layer = 'paper' and p.thesis and p.active
  order by p.created_at
  limit 1
) th on true
where u.active and u.kind in ('phd', 'master')
  and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active')
  and (app_role() = 'director' or has_perm('people.manage'));
grant select on api.thesis_overview to app_api;
