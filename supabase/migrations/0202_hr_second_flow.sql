alter table hr_application add column second_start timestamptz,add column second_end timestamptz,add column second_note_result text,add column second_decided_by uuid references app_user,add column result_announced_at timestamptz;
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v2;
revoke all on function hr_action_v2(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare a hr_application;rid uuid;d jsonb:=coalesce(p_payload,'{}');who uuid;ap hr_approval;b timestamptz;e timestamptz;
begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='application' and p_action in ('second_schedule','second_conclusion','announce_result','second','submit_acceptance') then
  select * into a from hr_application where id=p_id for update;
  if a.id is null or not hr_app_visible(a) then raise exception '无权处理申请';end if;
  if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
  if p_action='second_schedule' then
   if app_uid()<>a.second_manager_id or a.state<>'second' then raise exception '仅指定二面负责人（二面协调人）可排期';end if;
   b:=(d->>'start')::timestamptz;e:=(d->>'end')::timestamptz;
   if b is null or e is null or b<=now() or e<=b then raise exception '请选择未来的有效二面时间';end if;
   update hr_application set second_start=b,second_end=e,second_on=(b at time zone 'Asia/Shanghai')::date,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and text in ('安排二面并登记结论','参加二面','登记二面结论') and state='open';
   foreach who in array array[a.owner_id,a.second_manager_id,a.approver_id] loop perform hr_task(who,'application',p_id,'参加二面');end loop;
   perform hr_task(a.approver_id,'application',p_id,'登记二面结论');perform hr_task(a.second_manager_id,'application',p_id,'登记二面结论');
  elsif p_action='second_conclusion' then
   if app_uid() not in (a.approver_id,a.second_manager_id) or app_uid()=a.approver_id and not hr_teacher(app_uid()) then raise exception '仅指定老师或二面负责人可登记老师决定';end if;
   if a.state<>'second' or a.second_result is not null then raise exception '当前状态不可重复提交二面结论';end if;
   if a.second_end is null then raise exception '二面协调人需先安排二面时间';end if;
   if a.second_end>now() then raise exception '请在二面结束后登记老师决定';end if;
   if d->>'result' is null or d->>'result' not in ('pass','fail') then raise exception '请选择通过或拒绝';end if;
   update hr_application set second_result=d->>'result',second_note_result=left(d->>'note',1000),second_decided_by=app_uid(),state=case when d->>'result'='pass' then 'onboarding' else 'rejected' end,revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.second_manager_id,'application',p_id,'宣布二面结果');
   if d->>'result'='pass' then perform hr_task(a.owner_id,'application',p_id,'办理入职并核验原档案');end if;
  elsif p_action='announce_result' then
   if app_uid()<>a.second_manager_id or a.second_result is null or a.result_announced_at is not null then raise exception '仅二面负责人可登记未宣布的结果';end if;
   if nullif(btrim(d->>'note'),'') is null then raise exception '请登记通知渠道与说明';end if;
   update hr_application set result_announced_at=now(),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and text='宣布二面结果' and state='open';
  else raise exception '二面已改为二面协调人排期、老师或二面协调人登记结论，不再重复接收审批';end if;
  insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',p_id,app_uid(),p_action,d::text);return p_id;
 end if;
 rid:=hr_action_v2(p_kind,p_id,p_action,d,p_revision);
 if p_kind='score' and p_action='submit' then
  select * into a from hr_application where id=(d->>'application_id')::uuid for update;
  if (select count(*) from hr_score where application_id=a.id)=2 then
   if not hr_teacher(a.approver_id) or a.approver_id in (a.judge1_id,a.judge2_id) then raise exception '审批老师身份无效或不能自批';end if;
   update hr_work_item set state='done' where object_kind='application' and object_id=a.id and text='评价收齐，提交老师审批' and state='open';
   insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('application',a.id,'first',a.approver_id,a.owner_id,jsonb_build_object('application',to_jsonb(a),'scores',(select jsonb_agg(to_jsonb(s)) from hr_score s where application_id=a.id)));
   update hr_application set state='first_approval',revision=revision+1 where id=a.id;
   perform hr_task(a.approver_id,'application',a.id,'老师审批面试材料');
  end if;
 elsif p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id;
  if ap.object_kind='application' and ap.stage='first' and ap.state='approved' then
   select * into a from hr_application where id=ap.object_id;
   perform hr_task(a.approver_id,'application',a.id,'登记二面结论');
  end if;
 end if;
 return rid;
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);
