create or replace function hr_sync_task() returns trigger language plpgsql security definer set search_path=public as $$
declare creator uuid; tid uuid; path text; prior_uid text:=current_setting('app.uid',true);
begin
 if tg_op='INSERT' then
  creator:=app_uid();
  if creator is null then
   if new.object_kind='application' then select owner_id into creator from hr_application where id=new.object_id;
   elsif new.object_kind='exit' then select owner_id into creator from hr_exit where id=new.object_id;
   end if;
  end if;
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

-- Preserve authorization while ensuring unlinked doctoral approvals remain explicit tasks.
alter function hr_choose_group(uuid,uuid,text) rename to hr_choose_group_v1;
revoke all on function hr_choose_group_v1(uuid,uuid,text),hr_save_profile_v1(uuid,jsonb) from public,app_api;
create function hr_choose_group(p_person uuid,p_group uuid,p_note text) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin
 rid:=hr_choose_group_v1(p_person,p_group,p_note);
 if not exists(select 1 from hr_group g join person p on p.id=g.leader_person_id where g.id=p_group and p.user_id is not null) then
 perform hr_task(app_uid(),'record',rid,'双选待关联博士账号并派发确认');end if;return rid;
end $$;
create function hr_route_group(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare who uuid;begin
 perform need_perm('people.manage');
 select p.user_id into who from hr_group_choice c join hr_group g on g.id=c.group_id join person p on p.id=g.leader_person_id join app_user u on u.id=p.user_id and u.active where c.id=p_id and c.state='pending' for update of c;
 if who is null then raise exception '请先在原人员档案关联有效博士账号';end if;
 update hr_work_item set state='done' where object_kind='record' and object_id=p_id and state='open';
 perform hr_task(who,'record',p_id,'确认博士课题组双选');
end $$;
select expose('hr_choose_group(uuid,uuid,text)','hr_route_group(uuid)');
