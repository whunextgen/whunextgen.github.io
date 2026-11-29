-- First interview approval can be completed by the assigned teacher or HR.
-- Preserve the assigned teacher and record who actually made the decision.
alter table hr_approval add column decided_by uuid references app_user;
create or replace view api.hr_approval as
 select id,object_kind,object_id,stage,approver_id,state,revision,note,created_at,decided_at,snapshot,decided_by
 from hr_approval where app_role() is not null and (has_perm('hr.manage') or approver_id=app_uid());
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_before_hr_initial;
revoke all on function hr_action_before_hr_initial(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare ap hr_approval;a hr_application;rid uuid;begin
 if p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id for update;
  if ap.object_kind='application' and ap.stage='first' and p_payload->>'decision'='approved' and app_uid() is distinct from ap.approver_id and has_perm('hr.manage') then
   if ap.state<>'pending' or ap.revision is distinct from p_revision then raise exception '审批版本已变化或已处理';end if;
   select * into a from hr_application where id=ap.object_id for update;
   if a.state<>'first_approval' or (select count(distinct judge_id) from hr_score where application_id=a.id and judge_id in(a.judge1_id,a.judge2_id))<>2 then raise exception '须收齐两位博士评价后方可通过一面';end if;
   if app_uid() in(a.judge1_id,a.judge2_id) then raise exception '不能审批本人参与评分的面试';end if;
   update hr_approval set state='approved',revision=revision+1,note=p_payload->>'note',decided_at=now(),decided_by=app_uid() where id=p_id;
   update hr_application set state='second',revision=revision+1 where id=a.id;
   update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
   perform hr_task(a.second_manager_id,'application',a.id,'安排二面时间');
   perform hr_task(a.owner_id,'application',a.id,'准备二面');
   insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,app_uid(),'first_approved_by_hr',p_payload->>'note');
   return p_id;
  end if;
 end if;
 if p_kind='application' and p_action='second_finish' then
  select * into a from hr_application where id=p_id for update;
  if a.approver_id=app_uid() and hr_teacher(app_uid()) then
   if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
   if a.state<>'second' or a.second_start is null or a.second_finished_at is not null then raise exception '需先排期，当前不能确认二面结束';end if;
   update hr_application set second_finished_at=now(),second_finished_by=app_uid(),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.approver_id,'application',p_id,'二面结果');perform hr_task(a.second_manager_id,'application',p_id,'二面结果');
   insert into hr_event(object_kind,object_id,actor_id,action) values('application',p_id,app_uid(),'second_finish');return p_id;
  end if;
 end if;
 rid:=hr_action_before_hr_initial(p_kind,p_id,p_action,p_payload,p_revision);
 if p_kind='approval' and p_action='decide' then update hr_approval set decided_by=app_uid() where id=p_id and state<>'pending';end if;
 return rid;end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');

-- HR can urge only the actual assignee of a currently open workflow item.
create table hr_work_urge(work_id uuid primary key references hr_work_item,last_urged_at timestamptz not null,requested_by uuid not null references app_user);
select seal('hr_work_urge');
create view api.hr_pending_work as select w.*,u.name assignee_name,
 (u.active and coalesce(u.feishu_union_id,u.feishu_open_id) is not null) feishu_ready
 from hr_work_item w join app_user u on u.id=w.assignee_id join task t on t.id=w.task_id
 where has_perm('hr.manage') and w.state='open' and t.status='open';
grant select on api.hr_pending_work to app_api;
create function hr_urge_work(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare w hr_work_item;u app_user;name_ text;begin
 perform need_perm('hr.manage');select * into w from hr_work_item where id=p_id for update;
 if w.id is null or w.state<>'open' or not exists(select 1 from task where id=w.task_id and status='open') then raise exception '事项已办结或不存在，请刷新';end if;
 if w.assignee_id=app_uid() then raise exception '这是本人待办，请直接办理';end if;
 if exists(select 1 from hr_work_urge where work_id=w.id and last_urged_at>now()-interval '10 minutes') then raise exception '10分钟内已催办，请稍后再试';end if;
 select * into u from app_user where id=w.assignee_id;
 if not u.active or coalesce(u.feishu_union_id,u.feishu_open_id) is null then raise exception '办理人尚未关联有效飞书身份，未发送提醒';end if;
 if w.object_kind='application' then select candidate_name into name_ from hr_application where id=w.object_id;
 elsif w.object_kind='onboarding' then select p.name into name_ from hr_onboarding o join person p on p.id=o.person_id where o.id=w.object_id;end if;
 perform notify_user(w.assignee_id,'人事催办：'||coalesce(name_||' · ','')||w.text||'。请在任务管理办理 #/tasks/'||w.task_id);
 insert into hr_work_urge values(w.id,now(),app_uid()) on conflict(work_id) do update set last_urged_at=excluded.last_urged_at,requested_by=excluded.requested_by;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values(w.object_kind,w.object_id,app_uid(),'urge_work',w.text||' → '||u.name);
 return jsonb_build_object('queued',true,'assignee',u.name);
end $$;
select expose('hr_urge_work(uuid)');
