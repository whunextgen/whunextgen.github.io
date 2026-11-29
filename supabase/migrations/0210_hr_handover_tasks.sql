create or replace function hr_process_due() returns void language plpgsql security definer set search_path=public as $$
declare r hr_reminder;who uuid;tid uuid;prior text:=current_setting('app.uid',true);a hr_application;
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒';end if;
 perform hr_process_interview_due();
 for r in select * from hr_reminder where due_on<=app_today() and state='pending' and task_id is null for update skip locked loop
  select user_id into who from person where id=r.person_id;
  select owner_id into who from hr_application where person_id=r.person_id order by created_at desc limit 1;
  if who is null then select u.id into who from app_user u where u.active and user_perm(u.id,'people.manage') order by u.created_at limit 1;end if;
  if who is not null then
   perform set_config('app.uid',who::text,true);
   insert into hr_work_item(text,assignee_id,object_kind,object_id) values(case r.kind when 'join_month' then '核对入职满月合同办理' else '核对到期前一月合同安排' end,who,'record',r.record_id) returning task_id into tid;
   update hr_reminder set task_id=tid where id=r.id;
   perform set_config('app.uid','',true);
  end if;
 end loop;
 perform set_config('app.uid',coalesce(prior,''),true);
end $$;

-- One task per handover item, even when several share the same assignee.
alter table hr_work_item add column handover_id uuid unique references hr_handover;
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v3;
revoke all on function hr_action_v3(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare h hr_handover;x hr_exit;rid uuid;d jsonb:=coalesce(p_payload,'{}');begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='handover' then
  if p_action='create' then
   perform need_perm('people.manage');select * into x from hr_exit where id=(d->>'exit_id')::uuid for update;
   if x.id is null or x.state<>'approved' then raise exception '老师批准后才能登记交接';end if;
   if not exists(select 1 from app_user where id=(d->>'assignee_id')::uuid and active) then raise exception '请选择有效交接人';end if;
   insert into hr_handover(exit_id,title,assignee_id) values(x.id,d->>'title',(d->>'assignee_id')::uuid) returning * into h;
   insert into hr_work_item(text,assignee_id,object_kind,object_id,handover_id) values('完成离职交接',h.assignee_id,'exit',h.exit_id,h.id);rid:=h.id;
  elsif p_action='complete' then
   select * into h from hr_handover where id=p_id for update;
   if h.id is null or h.assignee_id<>app_uid() or h.done or nullif(btrim(d->>'note'),'') is null then raise exception '仅指定交接人可完成未办事项，且须填写证据';end if;
   update hr_handover set done=true,note=left(d->>'note',3000) where id=p_id;
   update hr_work_item set state='done' where handover_id=p_id and state='open';rid:=p_id;
  else raise exception '不支持的交接操作';end if;
  insert into hr_event(object_kind,object_id,actor_id,action,note) values('handover',rid,app_uid(),p_action,d::text);return rid;
 end if;
 return hr_action_v3(p_kind,p_id,p_action,d,p_revision);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
-- Existing ambiguous shared tasks are replaced with explicit pending item tasks.
do $$ declare h hr_handover;begin
 update hr_work_item set state='done' where object_kind='exit' and text='完成离职交接' and handover_id is null and state='open';
 for h in select * from hr_handover where not done loop
  insert into hr_work_item(text,assignee_id,object_kind,object_id,handover_id) values('完成离职交接',h.assignee_id,'exit',h.exit_id,h.id);
 end loop;
end $$;
