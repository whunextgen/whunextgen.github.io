-- 0681 毕业论文落在研究目录和人员档案上（#397）：撤掉「毕业论文总览」一页。
--   一、研究目录的「毕业论文」筛选取 api.thesis_unit（0614，登录的成员都看得到毕业论文研究单元），末尾加两列：
--       是否已绑 Aldine 项目、最近一次阶段稿日期。口径与 api.thesis_overview（0660）相同。
--   二、人员档案的「毕业论文」一列照旧取 api.thesis_overview，视图和可见范围（中心负责人、people.manage）不变。
-- 指南：已同步（web/src/guide.tsx「毕业论文」；docs/manual/director.md 五之二、docs/manual/hr.md）

create or replace view api.thesis_unit as
  select p.id, p.code, p.name, p.owner_id, o.name as owner_name, o.kind as owner_kind, p.parent_id, par.owner_id as topic_owner_id,
         p.unit_status, p.thesis_at, thesis_need_senior(p.id) as need_senior,
         (p.aldine_project_id is not null) as aldine_bound,
         (select max(s.submitted_at) from snapshot s where s.project_id = p.id and s.person_id is null) as last_snapshot_at
  from project p join app_user o on o.id = p.owner_id left join project par on par.id = p.parent_id
  where p.layer = 'paper' and p.thesis and p.active and app_uid() is not null;
grant select on api.thesis_unit to app_api;
