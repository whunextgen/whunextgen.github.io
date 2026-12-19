-- 指南：不涉及（恢复现有主线任务列表，入口和操作不变）
create or replace function director_task_is_enabled() returns boolean
language sql stable security definer set search_path = public as $$
  select d_param_bool('director_task_on', false)
$$;
revoke execute on function director_task_is_enabled() from public;
grant execute on function director_task_is_enabled() to app_api;

create or replace view api.director_task as
  select t.id, t.code, t.title, t.detail, t.assigner_id, a.name as assigner_name, t.kinds, t.cond, dtask_recur(t.cond) as recur, dtask_cond_label(t.cond) as cond_label,
         t.starts_on, t.due_at, t.coin_code, coin_rule_amt(t.coin_code, 0) as coins, t.overdue, t.active, director_task_is_enabled() as switch_on,
         (select count(*)::int from director_task_item i where i.task_id = t.id) as n_items,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status = 'done') as n_done,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status in ('overdue', 'missed')) as n_late
  from director_task t left join app_user a on a.id = t.assigner_id
  where app_uid() is not null and (t.active or app_role() = 'director');
