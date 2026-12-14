-- 0617 个人首页改为「待办」「结算」两部分（中心负责人 2026-12-14 定）
--   结算里的本期名义币按研究单元分列：api.coin_task_award 末尾加两列 project_id、project_name——
--   双周表、阶段稿的发放记录按「研究单元:期」记，回应质疑的按 nominal_entry 记，直接读得出研究单元；其他（签到、质疑、点评、主线任务等）为空，页面列为「不归研究单元」。
--   页面只取本人的发放记录（按 user_id 筛），分组、合计都在页面里做；不加新的定时任务。
-- 指南：已同步（web/src/guide.tsx「第一次使用」「签到和课程」入口改为「我的待办」两部分、原个人卡片在「我的 › 卡片」；docs/manual/member.md 第一节）

create or replace view api.coin_task_award as
  select a.id, a.user_id, u.name as user_name, a.code, r.label, a.amount, a.q_start, a.note, a.created_at, a.capped,
         x.pid as project_id, p.name as project_name
  from coin_task_award a
  join coin_task_rule r on r.code = a.code
  join app_user u on u.id = a.user_id
  cross join lateral (select case when a.source_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:' and a.code in ('biweekly', 'snapshot')
                                  then left(a.source_key, 36)::uuid
                                  when a.code = 'respond' then (select e.project_id from nominal_entry e where e.id::text = a.source_key) end as pid) x
  left join project p on p.id = x.pid
  where app_role() is not null and (a.user_id = app_uid() or has_perm('read.finance') or has_perm('budget.approve'));
grant select on api.coin_task_award to app_api;
