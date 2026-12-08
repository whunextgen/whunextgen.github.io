-- 研究目录（0301）：「研究 › 课题与研究单元」一页和 MCP 的 research_units 共用的一张视图。只建视图，不改数据。
--   一行一个研究单元：编号、名称、所挂课题、负责人、状态（申请中 / 进行中 / 已结束）、在招募、主 Aldine 项目，
--   本期阶段稿交了没有、本期双周表登了没有（连续未登记期数）、最近里程碑（目前取最近一轮投稿：会议、轮次所在年月、状态）。
--   不带任何预算数字：研究单元管迭代，钱在课题页。
--   可见性与 api.project 一致（0300）：已成立、申请中的全中心可见（阶段稿、质疑、投稿本来公开）；
--   已结束的只有财务岗（budget.setup）、负责人、名单里的人和中心负责人看得到。
--   本期阶段稿：研究单元的（person_id 为空）、本期（token_period）交的那一份；双周表、连续未登记取 api.biweekly_status，与双周表页同一口径
--   （它只算进行中的研究单元，申请中、已结束的为空）。
--   mine：本人是负责人或在名单上（「我参与的」）。
create view api.research_unit as
select p.id, p.code, p.name,
       p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
       p.owner_id, u.name as owner_name,
       p.unit_status, p.recruiting, p.aldine_main,
       token_period(app_today()) as period_start,
       s.id as snapshot_id, (s.id is not null) as snapshot_in,
       coalesce(b.filled, false) as biweekly_in, b.missed as biweekly_missed,
       m.venue as milestone_venue, m.cycle as milestone_cycle, m.status as milestone_status, m.relation as milestone_relation,
       (p.owner_id = app_uid() or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null)) as mine
  from project p
  left join project t on t.id = p.parent_id
  left join app_user u on u.id = p.owner_id
  left join lateral (select x.id from snapshot x where x.project_id = p.id and x.person_id is null and x.period_start = token_period(app_today())
                     order by x.seq desc limit 1) s on true
  left join api.biweekly_status b on b.project_id = p.id
  left join lateral (select x.venue, x.cycle, x.status, x.relation from submission x where x.project_id = p.id and x.relation = 'self'
                     order by x.cycle desc, x.submitted_on desc nulls last, x.id limit 1) m on true
 where p.layer = 'paper' and app_role() is not null
   and (p.active or has_perm('budget.setup') or p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null));
grant select on api.research_unit to app_api;
