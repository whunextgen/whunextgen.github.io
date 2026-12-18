-- 指南：已同步（系统指南及助理手册的反馈分工说明）
-- 人事导航收拢后，新页面沿用对应旧页面的反馈分工（#306）。
-- 既有人工分工（包括留空）由管理员决定；历史反馈保留提交时的负责人。
insert into feedback_route as current_route (page, label, owner_id, sort)
select mapping.page, mapping.label, owner.id, mapping.sort
from (values
  ('hr', '人事汇总', 'people', 113),
  ('hire', '招录', 'recruit', 114),
  ('onboard', '入职', 'people', 115),
  ('assess', '考核', 'members', 116),
  ('exit', '离职', 'people', 117)
) as mapping(page, label, previous_page, sort)
left join feedback_route as previous_route on previous_route.page = mapping.previous_page
left join app_user as owner on owner.id = previous_route.owner_id and owner.active
on conflict (page) do update
set owner_id = excluded.owner_id, updated_at = now()
where current_route.owner_id is null
  and current_route.updated_by is null
  and excluded.owner_id is not null;
