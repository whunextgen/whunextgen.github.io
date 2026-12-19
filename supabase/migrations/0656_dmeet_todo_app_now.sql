-- 0656 面谈待办时间口径回归业务时钟：0645 重定义 todo_src_w_dmeet 后把 app_now() 漏回了 now()
-- 指南：不涉及（仅修正待办视图时间口径，不改变成员可见流程）
-- 保留 0645 的 away/dtask_late 排除逻辑，只把双方面谈待办和待排窗口恢复为 app_now()，
-- 避免时间旅行/业务时钟下已排在未来（按真实 now 看已过期）的面谈被误过滤。
create or replace view todo_src_w_dmeet as
  select u.uid as user_id, 'w_dmeet'::text as kind, 'dmeet'::text as obj_kind, m.id as obj_id,
         format('面谈：%s（北京时间）%s，主线任务「%s」逾期跟进', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
                case when u.uid = m.host_id then '与' || g.name else '与' || h.name end, coalesce(t.title, '—')) as title,
         '#/tasks/meet'::text as link, m.created_at as since, (m.starts_at at time zone 'Asia/Shanghai')::date as due
  from dmeet m join app_user h on h.id = m.host_id join app_user g on g.id = m.guest_id
  left join director_task_item i on i.id = m.item_id left join director_task t on t.id = i.task_id
  cross join lateral (values (m.host_id), (m.guest_id)) u(uid)
  where m.status = 'booked' and m.starts_at + make_interval(mins => m.minutes) > app_now()
  union all
  select t.assigner_id, 'w_dmeet_slot', 'director_task', t.id,
         format('主线任务「%s」有 %s 人逾期待安排面谈，没有空闲的可预约时段：请添加时段', t.title, count(*)), '#/tasks/meet', min(i.overdue_at), null::date
  from director_task_item i join director_task t on t.id = i.task_id
  where d_param_bool('dmeet_on', false) and i.status in ('overdue', 'missed') and t.overdue = 'meet' and t.assigner_id is not null
    and i.overdue_at >= app_now() - make_interval(days => dmeet_window_days())
    and not dtask_away(i.user_id) and not exists (select 1 from dtask_late l where l.item_id = i.id)
    and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled')
  group by t.assigner_id, t.id, t.title;
select rebuild_my_todo();
