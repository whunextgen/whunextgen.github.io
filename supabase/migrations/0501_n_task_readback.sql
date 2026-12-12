-- n 线：双周表飞书任务回读。成员在飞书里把任务勾了完成、正则里却没登记本期双周表的，提示他去正则登记
-- 登记日当天每隔 biweekly_task_check_min 分钟查一轮还开着的任务；查到已完成且没登记的，记 fs_done_at、发事件 unit.biweekly_task_ticked，
-- 由事件规则私信研究单元负责人（每期一次）。只读任务状态，不改飞书任务

alter table biweekly_task add column if not exists checked_at timestamptz;
alter table biweekly_task add column if not exists fs_done_at timestamptz;
alter table biweekly_task add column if not exists prompted_at timestamptz;

insert into path_param (key, value) values ('biweekly_task_check_min', '30'), ('biweekly_task_check_batch', '30')
on conflict (key) do nothing;

-- 这一轮要回读的任务：登记日当天、任务已建、还没登记、还没提示过、隔够了时间
create or replace function biweekly_task_check_list() returns table (project_id uuid, period_start date, task_guid text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    select t.project_id, t.period_start, t.task_guid from biweekly_task t join project p on p.id = t.project_id
    where t.state = 'open' and t.task_guid is not null and t.prompted_at is null and p.active and biweekly_open(t.period_start)
      and not exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start)
      and (t.checked_at is null or t.checked_at < now() - make_interval(mins => pp_int('biweekly_task_check_min', 30)))
    order by t.checked_at nulls first, t.period_start limit pp_int('biweekly_task_check_batch', 30);
end $$;

-- worker 回报：p_done 为飞书里已完成
create or replace function biweekly_task_checked(p_project uuid, p_period date, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t biweekly_task;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update biweekly_task set checked_at = now(),
    fs_done_at = case when coalesce(p_done, false) then coalesce(fs_done_at, now()) end
  where project_id = p_project and period_start = p_period returning * into t;
  if not found or not coalesce(p_done, false) or t.prompted_at is not null then return; end if;
  if exists (select 1 from biweekly_report r where r.project_id = p_project and r.period_start = p_period) then return; end if;
  update biweekly_task set prompted_at = now() where project_id = p_project and period_start = p_period;
  perform emit_event('unit', p_project, 'biweekly_task_ticked', null, null, jsonb_build_object('period', p_period));
end $$;
select expose('biweekly_task_check_list()', 'biweekly_task_checked(uuid, date, boolean)');

-- 事件处理：私信研究单元负责人（负责人换了的发给现在的负责人）
create or replace function h_n_biweekly_task_ticked(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare p project; d date := (e.data->>'period')::date;
begin
  select * into p from project where id = e.obj_id;
  if p.id is null or p.owner_id is null then return; end if;
  perform notify_obj(p.owner_id,
    format('双周表还没登记：研究单元「%s」%s 这一期的飞书任务已在飞书里勾了完成，但正则里还没有这一期的双周表。飞书任务只是提醒，请到正则登记，当天 24:00 截止。',
      p.name, to_char(d, 'MM-DD')),
    'unit', p.id, '#/unit/' || p.id || '/biweekly', '去登记双周表');
end $$;
revoke all on function h_n_biweekly_task_ticked(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('unit', 'biweekly_task_ticked', 'h_n_biweekly_task_ticked', '飞书任务勾了完成、正则没登记：私信研究单元负责人去登记')
on conflict (obj_kind, event, handler) do nothing;
