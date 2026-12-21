-- 0660 毕业论文总览：只读视图加一个页面，中心负责人和有人员维护权限的人看全体在读硕士、博士的毕业论文进度。
-- 原在 finance-portal 分支编号 0650；并入 nas-rewrite 时改号为 0660，「所在课题」改按 0652 的 topic_member_effective 推导（人只经研究单元进课题，0653）。
-- 一、视图 api.thesis_overview：对象口径与 0614 主线任务一致（app_user.kind 为 phd 或 master、账号在用、人员档案在岗），每人一行：
--      姓名、身份（博士研究生/硕士研究生）、所在课题（topic_member_effective 里有本人的课题：下属有效研究单元的成员和负责人，连同过渡的直属名单，去重）、
--      毕业论文研究单元（project.thesis 为真、负责人是本人的那一个：编号、名称、状态）、是否已绑定 Aldine 项目、
--      最近一次阶段稿日期（snapshot.submitted_at）。
--      状态按顺序算：未建（没有标记为毕业论文的研究单元）、申请中（有，但还在申请）、已建未绑 Aldine、已绑未交阶段稿、已交阶段稿。
-- 二、权限：app_role() = 'director' 或 has_perm('people.manage') 才看得到任何行；其他人看不到行。
-- 三、不改 0614、0656、0657 的任何函数；不加待办（0614 的主线任务已经管提醒）。
-- 指南：已同步（web/src/guide.tsx 新条目「毕业论文总览」；docs/manual/director.md 五之二）

create or replace view api.thesis_overview as
with tm as (   -- 各课题的成员（0652 推导），每个课题算一次
  select distinct t.id, t.name, e.user_id
  from project t cross join lateral topic_member_effective(t.id) e
  where t.layer = 'big' and e.user_id is not null
)
select
  u.id as user_id,
  u.name,
  u.kind,
  coalesce((select array_agg(x.name order by x.name) from (
      select distinct tm.id, tm.name from tm where tm.user_id = u.id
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
