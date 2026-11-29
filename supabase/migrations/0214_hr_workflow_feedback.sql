create or replace function hr_sync_task() returns trigger language plpgsql security definer set search_path=public as $$
declare creator uuid; tid uuid; path text; prior_uid text:=current_setting('app.uid',true);
begin
 if tg_op='INSERT' then
  creator:=null;
  begin
   if new.object_kind='application' then select owner_id into creator from hr_application where id=new.object_id;
   elsif new.object_kind='exit' then select owner_id into creator from hr_exit where id=new.object_id;
   end if;
  end;
  creator:=coalesce(creator,app_uid());
  if creator is null then raise exception '缺少业务任务发起人';end if;
  path:=case new.object_kind when 'application' then '/hr/recruit' when 'exit' then '/hr/exit' when 'mail' then '/hr/recruit' else '/hr/people' end;
  insert into task(title,detail,assignee,created_by) values('人事 · '||new.text,'请在业务办理页完成操作，系统将自动办结此任务。'||E'\n'||'#'||path||case when new.object_kind='mail' then '?mail=' else '?case=' end||new.object_id::text,new.assignee_id,creator) returning id into tid;
  new.task_id:=tid;
  if app_uid() is null then perform set_config('app.uid',creator::text,true);end if;
  perform notify_user(new.assignee_id,'待办：人事 · '||new.text||'。请打开任务管理 #/tasks/'||tid::text);
  perform set_config('app.uid',coalesce(prior_uid,''),true);
 elsif new.state is distinct from old.state then
  update task set status=case when new.state='done' then 'done' else 'open' end,closed_at=case when new.state='done' then now() end,closed_by=case when new.state='done' then app_uid() end,close_note=case when new.state='done' then '对应人事业务已处理' end where id=new.task_id;
 end if;
 return new;
end $$;


create function hr_fix_task_owner() returns trigger language plpgsql security definer set search_path=public as $$
begin
 update task t set created_by=a.owner_id from hr_application a where new.object_kind='application' and a.id=new.object_id and t.id=new.task_id and t.created_by<>a.owner_id;
 return new;
end $$;
create trigger hr_fix_owner after update of state on hr_work_item for each row execute function hr_fix_task_owner();
update hr_work_item set state=state where object_kind='application';
update hr_work_item set state='done' where object_kind='application' and state='open' and text in('参加二面','协同二面办理','登记二面结论');
create or replace view api.task as
  select t.id, t.title, t.detail, t.assignee as assignee_id, (select name from app_user where id = t.assignee) as assignee_name,
         t.due_date, case when can_see_card(t.card_id) then t.card_id end as card_id,
         case when can_see_card(t.card_id) then (select name from fund_card where id = t.card_id) end as card_name,
         t.status, t.created_by, (select name from app_user where id = t.created_by) as creator_name, t.created_at,
         (select name from app_user where id = t.closed_by) as closed_by_name, t.closed_at, t.close_note,
         (select count(*) from task_step s where s.task_id = t.id)::int as steps,
         (select count(*) from task_step s where s.task_id = t.id and s.done)::int as steps_done,
         t.assignee = app_uid() as mine, can_manage_task(t) as can_manage
  from task t
  where app_role() is not null and ((t.assignee = app_uid() and (t.status='open' or not exists(select 1 from hr_work_item w where w.task_id=t.id))) or t.created_by = app_uid() or has_perm('task.assign'));

create or replace view api.task_step as
  select s.id, s.task_id, s.sort, s.text, s.done, (select name from app_user where id = s.done_by) as done_by_name, s.done_at, s.note
  from task_step s join task t on t.id = s.task_id
  where app_role() is not null and ((t.assignee = app_uid() and (t.status='open' or not exists(select 1 from hr_work_item w where w.task_id=t.id))) or t.created_by = app_uid() or has_perm('task.assign'));


alter table hr_application add column replacement_stage text,add column replacement_note text,add column start_reminded boolean not null default false,add column second_reminded boolean not null default false;
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v5;
revoke all on function hr_action_v5(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare a hr_application; d jsonb:=coalesce(p_payload,'{}'); b timestamptz;e timestamptz;who uuid;rid uuid;ap hr_approval;target text;begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='application' and p_action in('request_replacement','replace_interviewer','rollback','second_schedule','second_conclusion','confirm','ack_reminder') then
  select * into a from hr_application where id=p_id for update;
  if a.id is null or not hr_app_visible(a) then raise exception '无权处理申请';end if;
  if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
  if p_action='request_replacement' then
   if not ((a.state='judge1' and a.judge1_id=app_uid()) or (a.state='judge2' and a.judge2_id=app_uid())) then raise exception '仅当前选时博士可申请更换';end if;
   update hr_application set replacement_stage=a.state,replacement_note=left(d->>'note',1000),state='replacement_pending',revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.owner_id,'application',p_id,'处理更换面试官申请');
  elsif p_action='replace_interviewer' then
   perform need_perm('people.manage');
   if a.state<>'replacement_pending' then raise exception '没有待处理的更换申请';end if;
   who:=(d->>'judge_id')::uuid;
   if not exists(select 1 from person p join app_user u on u.id=p.user_id where u.id=who and u.active and p.kind='phd' and p.status in('active','offroll')) or who in(a.judge1_id,a.judge2_id) then raise exception '请选择另一位有效在岗博士';end if;
   if a.direction_code is not null and not exists(select 1 from hr_interviewer_direction where user_id=who and direction_code=a.direction_code) and not exists(select 1 from hr_direction where code=a.direction_code and who in(judge1_id,judge2_id)) then raise exception '该博士尚未配置此方向的面试资格';end if;
   update hr_application set judge1_id=case when a.replacement_stage='judge1' then who else judge1_id end,judge2_id=case when a.replacement_stage='judge2' then who else judge2_id end,first_slots=case when a.replacement_stage='judge1' then '[]'::jsonb else first_slots end,second_slots='[]',state=a.replacement_stage,replacement_stage=null,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(who,'application',p_id,case when a.replacement_stage='judge1' then '博士一选择可用时段' else '博士二选择交集时段' end);
  elsif p_action='rollback' then
   perform need_perm('people.manage');target:=d->>'target';
   if a.state='completed' then raise exception '已核验入职须通过原档案更正，不能回退招聘';end if;
   if target is null or target not in('collecting','judge1','judge2','hr_confirm','scoring','second') then raise exception '请选择有效回退节点';end if;
   if array_position(array['new','collecting','direction_pending','judge1','judge2','hr_confirm','scheduled','scoring','first_approval','second','onboarding','rejected'],target)>=array_position(array['new','collecting','direction_pending','judge1','judge2','hr_confirm','scheduled','scoring','first_approval','second','onboarding','rejected'],a.state) then raise exception '只能回退到之前的节点';end if;
   if target in('judge1','judge2','hr_confirm','scoring') and (a.judge1_id is null or a.judge2_id is null) then raise exception '请先配置面试博士';end if;
   if target='second' and not exists(select 1 from hr_approval where object_id=p_id and object_kind='application' and stage='first' and state='approved') then raise exception '尚未获老师批准进入二面，不可回退至二面';end if;
   if target='judge2' and jsonb_array_length(a.first_slots)=0 or target='hr_confirm' and jsonb_array_length(a.second_slots)=0 or target='scoring' and a.confirmed_start is null then raise exception '该节点缺少上游数据';end if;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   update hr_collection set revoked=true where application_id=p_id;
   update hr_approval set state='returned',note='流程回退，审批材料失效',revision=revision+1 where object_kind='application' and object_id=p_id and state='pending';
   if target<>'second' then delete from hr_score where application_id=p_id;end if;
   update hr_application set state=target,revision=revision+1,replacement_stage=null,second_result=null,second_note_result=null,second_decided_by=null,result_announced_at=null,second_start=null,second_end=null,second_on=null,second_reminded=false,score_reminded=false,start_reminded=false,
    confirmed_start=case when target in('scoring','second') then confirmed_start end,confirmed_end=case when target in('scoring','second') then confirmed_end end,
    first_slots=case when target in('collecting','judge1') then '[]'::jsonb else first_slots end,second_slots=case when target in('collecting','judge1','judge2') then '[]'::jsonb else second_slots end where id=p_id;
   if target='scoring' then perform hr_task(a.judge1_id,'application',p_id,'提交初面评价');perform hr_task(a.judge2_id,'application',p_id,'提交初面评价');
   else perform hr_task(case target when 'judge1' then a.judge1_id when 'judge2' then a.judge2_id when 'second' then a.second_manager_id else a.owner_id end,'application',p_id,case target when 'judge1' then '博士一选择可用时段' when 'judge2' then '博士二选择交集时段' when 'second' then '安排二面时间' when 'hr_confirm' then '人事确认最终面试时间' else '重新收集候选人时间' end);end if;
  elsif p_action='second_schedule' then
   if app_uid()<>a.second_manager_id or a.state<>'second' then raise exception '仅指定二面负责人可排期';end if;
   b:=(d->>'start')::timestamptz;e:=(d->>'end')::timestamptz;
   if b is null or e is null or b<=now() or e<=b then raise exception '请选择未来的有效二面时间';end if;
   update hr_application set second_start=b,second_end=e,second_on=(b at time zone 'Asia/Shanghai')::date,second_reminded=false,second_note_result=left(d->>'note',1000),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   foreach who in array array[a.approver_id,a.second_manager_id,a.owner_id] loop perform hr_task(who,'application',p_id,'二面结果');end loop;
  elsif p_action='second_conclusion' then
   if app_uid() not in(a.approver_id,a.second_manager_id,a.owner_id) and not has_perm('people.manage') then raise exception '仅老师、二面负责人或人事可办理二面结果';end if;
   if a.state<>'second' or a.second_result is not null then raise exception '当前状态不可重复提交二面结果';end if;
   if d->>'result' is null or d->>'result' not in('pass','fail') then raise exception '请选择通过或拒绝';end if;
   update hr_application set second_result=d->>'result',second_note_result=null,second_decided_by=app_uid(),state=case when d->>'result'='pass' then 'onboarding' else 'rejected' end,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.second_manager_id,'application',p_id,'宣布二面结果');
   if d->>'result'='pass' then perform hr_task(a.owner_id,'application',p_id,'办理入职并核验原档案');end if;
  elsif p_action='ack_reminder' then
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and assignee_id=app_uid() and text='初面开始提醒' and state='open';
  elsif p_action='confirm' then
   if (d->>'end')::timestamptz-(d->>'start')::timestamptz is distinct from make_interval(mins=>a.duration) then raise exception '请确认实际面试时长，不能将整段空闲时间作为面试';end if;
   rid:=hr_action_v5(p_kind,p_id,p_action,d,p_revision);
   update hr_application set start_reminded=false where id=p_id;return rid;
  end if;
  insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',p_id,app_uid(),p_action,d::text);return p_id;
 end if;
 if p_kind='approval' and p_action='decide' and nullif(btrim(d->>'note'),'') is null then
  -- Original function requires a nonempty reason on reject/return. Store a factual action label instead.
  d:=d||jsonb_build_object('note',case d->>'decision' when 'rejected' then '拒绝' when 'returned' then '退回补充' else '' end);
 end if;
 if p_kind='application' and p_action='announce_result' and nullif(btrim(d->>'note'),'') is null then d:=d||jsonb_build_object('note','已通知候选人');end if;
 rid:=hr_action_v5(p_kind,p_id,p_action,d,p_revision);
 if p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id;
  if ap.object_kind='application' and ap.stage='first' and ap.state='approved' then
   select * into a from hr_application where id=ap.object_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
   perform hr_task(a.second_manager_id,'application',a.id,'安排二面时间');
   perform hr_task(a.approver_id,'application',a.id,'二面结果');
   perform hr_task(a.owner_id,'application',a.id,'二面结果');
  end if;
 elsif p_kind='score' then
  update hr_work_item set state='done' where object_kind='application' and object_id=(d->>'application_id')::uuid and assignee_id=app_uid() and text='初面开始提醒' and state='open';
 end if;
 return rid;
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
create table hr_interviewer_direction(user_id uuid references app_user,direction_code text references hr_direction,primary key(user_id,direction_code));
select seal('hr_interviewer_direction');
create view api.hr_interviewer_direction as select * from hr_interviewer_direction where has_perm('people.manage');
grant select on api.hr_interviewer_direction to app_api;
create function hr_set_interviewer(p_user uuid,p_direction text,p_enabled boolean) returns void language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('people.manage');
 if not exists(select 1 from person p join app_user u on p.user_id=u.id where u.id=p_user and u.active and p.kind='phd' and p.status in('active','offroll')) then raise exception '请选择有效在岗博士';end if;
 if p_enabled then insert into hr_interviewer_direction values(p_user,p_direction) on conflict do nothing;else delete from hr_interviewer_direction where user_id=p_user and direction_code=p_direction;end if;
end $$;
select expose('hr_set_interviewer(uuid,text,boolean)');
alter function hr_process_due() rename to hr_process_due_v3;
revoke all on function hr_process_due_v3() from public,app_api;
create function hr_process_due() returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;who uuid;begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒';end if;
 perform hr_process_due_v3();
 update hr_work_item w set state='done' from hr_application z where w.object_kind='application' and w.object_id=z.id and w.text='初面开始提醒' and w.state='open' and (z.confirmed_end<=now() or z.state not in('scheduled','scoring','first_approval'));
 for a in select * from hr_application where state in('scheduled','scoring','first_approval') and confirmed_start<=now() and confirmed_end>now() and not start_reminded for update skip locked loop
  perform set_config('app.uid',a.owner_id::text,true);
  foreach who in array array[a.judge1_id,a.judge2_id,a.owner_id] loop perform hr_task(who,'application',a.id,'初面开始提醒');end loop;
  update hr_application set start_reminded=true where id=a.id;
 end loop;
 perform set_config('app.uid','',true);
 for a in select * from hr_application where state='second' and second_start<=now() and not second_reminded for update skip locked loop
  perform set_config('app.uid',a.owner_id::text,true);
  foreach who in array array[a.approver_id,a.second_manager_id,a.owner_id] loop perform notify_user(who,'二面时间已到，请在线参加面试。任务管理中的二面结果可直接办理。');end loop;
  update hr_application set second_reminded=true where id=a.id;
 end loop;
 perform set_config('app.uid','',true);
end $$;
select expose('hr_process_due()');
revoke all on function hr_fix_task_owner() from public;
-- Migrate active second interviews to actionable result tasks without resetting cases.
do $$ declare a hr_application;who uuid;begin
 for a in select * from hr_application where state='second' loop
  foreach who in array array[a.approver_id,a.second_manager_id,a.owner_id] loop
   if not exists(select 1 from hr_work_item where object_kind='application' and object_id=a.id and assignee_id=who and state='open' and text='二面结果') then perform hr_task(who,'application',a.id,'二面结果');end if;
  end loop;
 end loop;
end $$;
-- Legacy wrappers may request superseded intermediate tasks. Suppress these before notification dispatch.
create or replace function hr_task(p_who uuid,p_kind text,p_id uuid,p_text text) returns void language plpgsql as $$
begin
 if p_kind='application' and p_text in('参加二面','协同二面办理','登记二面结论','评价收齐，提交老师审批','安排二面并登记结论') then return;end if;
 if not exists(select 1 from app_user where id=p_who and active) then raise exception '处理人已停用或不存在';end if;
 if exists(select 1 from hr_work_item where object_kind=p_kind and object_id=p_id and assignee_id=p_who and text=p_text and state='open') then return;end if;
 insert into hr_work_item(text,assignee_id,object_kind,object_id) values(p_text,p_who,p_kind,p_id);
end $$;
