alter table hr_application add column second_finished_at timestamptz, add column second_finished_by uuid references app_user;
create table hr_onboarding(id uuid primary key default gen_random_uuid(),application_id uuid not null unique references hr_application,person_id uuid not null unique references person,owner_id uuid not null references app_user,stage text not null default 'notification' check(stage in('notification','accounts','profile','contract','dual','completed')),revision int not null default 0,created_at timestamptz not null default now(),completed_at timestamptz);
create table hr_personal_private(person_id uuid primary key references person,sealed text not null,submitted_at timestamptz not null default now());
create table hr_personal_link(token_hash text primary key,person_id uuid not null references person,expires_at timestamptz not null default now()+interval '7 days',used_at timestamptz,revoked boolean not null default false);
create table hr_private_settings(id boolean primary key default true check(id),custodian_id uuid not null references app_user);
create table hr_contract_file(id uuid primary key default gen_random_uuid(),person_id uuid not null references person,onboarding_id uuid not null references hr_onboarding,filename text not null,mime text not null,sealed text not null,created_at timestamptz not null default now());
select seal('hr_onboarding','hr_personal_private','hr_personal_link','hr_private_settings','hr_contract_file');
create view api.hr_onboarding as select o.*,p.name,p.kind,p.user_id from hr_onboarding o join person p on p.id=o.person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
create view api.hr_personal_status as select p.id person_id,pp.submitted_at from person p left join hr_personal_private pp on pp.person_id=p.id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
grant select on api.hr_onboarding,api.hr_personal_status to app_api;
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);

-- Notifications are produced only by the actual current business node. Legacy wrappers cannot dispatch premature result requests.
create or replace function hr_task(p_who uuid,p_kind text,p_id uuid,p_text text) returns void language plpgsql as $$
begin
 if p_kind='application' and p_text in('参加二面','协同二面办理','登记二面结论','评价收齐，提交老师审批','安排二面并登记结论','办理入职并核验原档案','宣布二面结果') then return;end if;
 if p_kind='application' and p_text='二面结果' and not exists(select 1 from hr_application where id=p_id and state='second' and second_finished_at is not null) then return;end if;
 if not exists(select 1 from app_user where id=p_who and active) then raise exception '处理人已停用或不存在';end if;
 if exists(select 1 from hr_work_item where object_kind=p_kind and object_id=p_id and assignee_id=p_who and text=p_text and state='open') then return;end if;
 insert into hr_work_item(text,assignee_id,object_kind,object_id) values(p_text,p_who,p_kind,p_id);
end $$;
create function hr_onboarding_task_owner() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.object_kind='onboarding' then
  update task set created_by=(select owner_id from hr_onboarding where id=new.object_id),detail='请在入职办理页完成此步骤，系统会自动办结。'||E'\n'||'#/hr/onboarding?case='||new.object_id where id=new.task_id;
 end if;return new;
end $$;
create trigger hr_onboarding_owner after insert on hr_work_item for each row execute function hr_onboarding_task_owner();
revoke all on function hr_onboarding_task_owner() from public;

alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v8;
revoke all on function hr_action_v8(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare a hr_application;d jsonb:=coalesce(p_payload,'{}');rid uuid;pid uuid;ap hr_approval;b timestamptz;e timestamptz;
begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='application' and p_action in('second_schedule','second_finish','second_conclusion','prepare_second','announce_result','onboard') then
  select * into a from hr_application where id=p_id for update;
  if a.id is null or not hr_app_visible(a) then raise exception '无权处理申请';end if;
  if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
  if p_action='second_schedule' then
   if app_uid()<>a.second_manager_id or a.state<>'second' or a.second_finished_at is not null then raise exception '仅二面负责人可在面试结束前排期';end if;
   b:=(d->>'start')::timestamptz;e:=(d->>'end')::timestamptz;
   if b is null or e is null or b<=now() or e<=b then raise exception '请选择未来的有效二面时间';end if;
   update hr_application set second_start=b,second_end=e,second_on=(b at time zone 'Asia/Shanghai')::date,second_reminded=false,second_meeting_note=left(d->>'note',1000),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.owner_id,'application',p_id,'二面时间已确认，请准备');perform hr_task(a.second_manager_id,'application',p_id,'确认二面结束');
  elsif p_action='prepare_second' then
   if app_uid()<>a.owner_id or a.state<>'second' then raise exception '仅人事经办可确认准备';end if;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and assignee_id=a.owner_id and text in('准备二面','二面时间已确认，请准备') and state='open';
  elsif p_action='second_finish' then
   if app_uid() not in(a.owner_id,a.second_manager_id) or a.state<>'second' or a.second_start is null or a.second_finished_at is not null then raise exception '需先排期，由人事或二面负责人确认结束';end if;
   update hr_application set second_finished_at=now(),second_finished_by=app_uid(),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.approver_id,'application',p_id,'二面结果');perform hr_task(a.second_manager_id,'application',p_id,'二面结果');
  elsif p_action='second_conclusion' then
   if app_uid() not in(a.approver_id,a.second_manager_id) then raise exception '仅老师或二面负责人可决定结果，人事接收结果办理';end if;
   if a.state<>'second' or a.second_finished_at is null or a.second_result is not null then raise exception '请先确认二面结束，当前状态不可提交结果';end if;
   if d->>'result' is null or d->>'result' not in('pass','fail') then raise exception '请选择通过或拒绝';end if;
   update hr_application set second_result=d->>'result',second_decided_by=app_uid(),state=case when d->>'result'='pass' then 'onboarding' else 'result_pending' end,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.owner_id,'application',p_id,case when d->>'result'='pass' then '二面通过，办理入职' else '二面未通过，通知并结束招聘' end);
  elsif p_action='announce_result' then
   if app_uid()<>a.owner_id or a.state<>'result_pending' or a.second_result<>'fail' then raise exception '仅人事可通知未通过结果';end if;
   update hr_application set result_announced_at=now(),state='rejected',revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
  elsif p_action='onboard' then
   perform need_perm('people.manage');
   if app_uid()<>a.owner_id or a.state<>'onboarding' or a.second_result<>'pass' then raise exception '仅人事经办可对通过人员开始入职';end if;
   pid:=save_person_record(null,null,a.candidate_name,case when a.kind='intern' then 'ri' else a.kind end,'active',app_today(),null,null,null,a.direction,null,'入职办理中');
   insert into hr_onboarding(application_id,person_id,owner_id) values(a.id,pid,a.owner_id) returning id into rid;
   update hr_application set state='completed',person_id=pid,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.owner_id,'onboarding',rid,'通知录用结果');
  end if;
  insert into hr_event(object_kind,object_id,actor_id,action) values('application',p_id,app_uid(),p_action);return coalesce(rid,p_id);
 end if;
 rid:=hr_action_v8(p_kind,p_id,p_action,d,p_revision);
 if p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id;
  if ap.object_kind='application' and ap.stage='first' and ap.state='approved' then
   select * into a from hr_application where id=ap.object_id;
   perform hr_task(a.owner_id,'application',a.id,'准备二面');
  end if;
 elsif p_kind='application' and p_action='rollback' then
  update hr_application set second_finished_at=null,second_finished_by=null where id=p_id;
 end if;
 return rid;
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');

create function hr_onboarding_action(p_id uuid,p_action text,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;p person;uid uuid;rid uuid;dest text;begin
 perform need_perm('people.manage');
 select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or o.owner_id<>app_uid() then raise exception '仅入职人事经办可办理';end if;
 if o.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
 select * into p from person where id=o.person_id;
 if p_action='notified' and o.stage='notification' then
  update hr_application set result_announced_at=now() where id=o.application_id;dest:='accounts';
 elsif p_action='accounts' and o.stage='accounts' then
  if nullif(btrim(p_data->>'feishu_union_id'),'') is null or coalesce(p_data->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception '请填写已实际创建的飞书union_id和新人邮箱';end if;
  if exists(select 1 from app_user where email=lower(btrim(p_data->>'email')) or feishu_union_id=btrim(p_data->>'feishu_union_id')) or exists(select 1 from person where feishu_union_id=btrim(p_data->>'feishu_union_id')) then raise exception '邮箱或飞书身份已存在，请人事先核对原档案，不能自动合并';end if;
  insert into app_user(name,email,feishu_union_id,role) values(p.name,lower(btrim(p_data->>'email')),btrim(p_data->>'feishu_union_id'),'member') returning id into uid;
  update person set user_id=uid,feishu_union_id=btrim(p_data->>'feishu_union_id') where id=p.id;dest:='profile';
 elsif p_action='start_dual' and o.stage='dual' then
  if p.kind not in('ra','ri','master') then dest:='completed';
  elsif exists(select 1 from hr_group_choice where person_id=p.id and state='accepted') then dest:='completed';
  else rid:=hr_choose_group(p.id,(p_data->>'group')::uuid,p_data->>'note');return rid;end if;
 else raise exception '请按当前入职节点办理；资料提交和合同上传须使用专门入口';end if;
 update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
 update hr_onboarding set stage=dest,revision=revision+1,completed_at=case when dest='completed' then now() end where id=o.id;
 if dest<>'completed' then perform hr_task(case when dest='profile' then uid else o.owner_id end,'onboarding',o.id,case dest when 'accounts' then '创建飞书账号并注册中台新人账号' when 'profile' then '完善入职个人资料' else '提交博士课题组双选' end);end if;
 insert into hr_event(object_kind,object_id,actor_id,action) values('onboarding',o.id,app_uid(),p_action);return o.id;
end $$;
select expose('hr_onboarding_action(uuid,text,jsonb,integer)');
-- Real doctor decisions advance onboarding. Rejection produces a new choice task.
alter function hr_decide_group(uuid,text,text) rename to hr_decide_group_v1;
revoke all on function hr_decide_group_v1(uuid,text,text) from public,app_api;
create function hr_decide_group(p_id uuid,p_decision text,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare o hr_onboarding;begin
 perform hr_decide_group_v1(p_id,p_decision,p_note);
 select z.* into o from hr_onboarding z join hr_group_choice c on c.person_id=z.person_id where c.id=p_id and z.stage='dual' for update of z;
 if o.id is not null then
  update hr_work_item set state='done' where object_kind='onboarding' and object_id=o.id and state='open';
  if p_decision='accepted' then update hr_onboarding set stage='completed',completed_at=now(),revision=revision+1 where id=o.id;
  else perform hr_task(o.owner_id,'onboarding',o.id,'双选未通过，请重新选择课题组');end if;
  insert into hr_event(object_kind,object_id,actor_id,action) values('onboarding',o.id,app_uid(),'dual_'||p_decision);
 end if;
end $$;
select expose('hr_decide_group(uuid,text,text)');
-- Repair premature open tasks in existing cases without deleting user progress or result records.
update hr_work_item w set state='done' from hr_application a where w.object_kind='application' and w.object_id=a.id and w.state='open' and w.text='二面结果' and a.second_finished_at is null;
do $$ declare a hr_application;begin for a in select * from hr_application where state='second' loop
 if a.second_start is null then perform hr_task(a.second_manager_id,'application',a.id,'安排二面时间');perform hr_task(a.owner_id,'application',a.id,'准备二面');
 else perform hr_task(a.second_manager_id,'application',a.id,'确认二面结束');perform hr_task(a.owner_id,'application',a.id,'二面时间已确认，请准备');end if;
end loop;end $$;
