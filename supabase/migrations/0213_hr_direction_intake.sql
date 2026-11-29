-- New intake does not require staff to guess interviewers before the candidate chooses.
alter table hr_application alter column judge1_id drop not null,alter column judge2_id drop not null;
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v4;
revoke all on function hr_action_v4(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare d jsonb:=coalesce(p_payload,'{}');a hr_application;rid uuid;link jsonb;begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='application' and p_action='create' and nullif(d->>'judge1_id','') is null and nullif(d->>'judge2_id','') is null then
  perform need_perm('people.manage');
  if not hr_teacher((d->>'approver_id')::uuid) or (d->>'approver_id')::uuid=app_uid() then raise exception '请选择有效老师，且不能自批';end if;
  if not exists(select 1 from app_user where id=(d->>'second_manager_id')::uuid and active) then raise exception '请选择有效二面负责人';end if;
  insert into hr_application(candidate_name,email,kind,direction,material_ref,owner_id,second_manager_id,approver_id,duration,pause_invite) values(d->>'candidate_name',d->>'email',d->>'kind',null,d->>'material_ref',app_uid(),(d->>'second_manager_id')::uuid,(d->>'approver_id')::uuid,coalesce((d->>'duration')::int,30),d->>'kind'='phd') returning id into rid;
  insert into hr_event(object_kind,object_id,actor_id,action,note)values('application',rid,app_uid(),'create','待候选人选择研究方向，系统按配置指派博士');return rid;
 elsif p_kind='application' and p_action='collect' and (d ? 'direction') then
  perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
  if a.id is null or a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
  if not exists(select 1 from hr_direction where code=d->>'direction') then raise exception '请补录候选人选择的方向';end if;
  link:=hr_create_collection(p_id);
  perform hr_public_submit(link->>'token',d->'slots',d->>'note',d->>'direction');
  update hr_event set action='collect',actor_id=app_uid(),note='人事补录候选人方向与时间' where object_kind='application' and object_id=p_id and action='candidate_form' and created_at=now();return p_id;
 end if;
 return hr_action_v4(p_kind,p_id,p_action,d,p_revision);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
