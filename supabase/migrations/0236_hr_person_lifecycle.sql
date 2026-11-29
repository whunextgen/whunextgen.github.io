-- Reuse the canonical personnel row; no second employee table.
alter table hr_onboarding alter column application_id drop not null;
create function hr_start_person_onboarding(p_person uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare p person;rid uuid;begin perform need_perm('hr.manage');perform need_perm('people.manage');
 select * into p from person where id=p_person for update;if p.id is null or p.status not in('active','offroll') then raise exception '请选择已确认的在岗档案；待确认或离开人员须先在人员档案核实';end if;
 select id into rid from hr_onboarding where person_id=p.id;if rid is not null then return rid;end if;
 insert into hr_onboarding(person_id,owner_id) values(p.id,app_uid()) returning id into rid;
 perform hr_task(app_uid(),'onboarding',rid,'通知录用结果');return rid;
end $$;
select expose('hr_start_person_onboarding(uuid)');
-- Only nonsensitive fields enter person. Existing names, ranks, account and employment status are not self-editable.
create function hr_sync_collected_person(p_person uuid,p_profile jsonb) returns void language plpgsql security definer set search_path=public as $$
begin
 update person set school=left(coalesce(nullif(p_profile->>'school',''),school),300),direction=left(coalesce(nullif(p_profile->>'research_interests',''),direction),300),updated_at=now() where id=p_person;
end $$;
revoke all on function hr_sync_collected_person(uuid,jsonb) from public,app_api;
alter function hr_private_submit(uuid,text,text,text,text,jsonb) rename to hr_private_submit_before_person_sync;
revoke all on function hr_private_submit_before_person_sync(uuid,text,text,text,text,jsonb) from public,app_api;
create function hr_private_submit(p_person uuid,p_token text,p_sealed text,p_identity text,p_bank text,p_profile jsonb) returns void language plpgsql security definer set search_path=public as $$
declare pid uuid;begin
 pid:=(hr_private_context(p_person,p_token)->>'person')::uuid;
 perform hr_private_submit_before_person_sync(p_person,p_token,p_sealed,p_identity,p_bank,p_profile);
 perform hr_sync_collected_person(pid,p_profile);
end $$;
select expose('hr_private_submit(uuid,text,text,text,text,jsonb)');
-- Apply the existing employee update, preserving its validation, numbering and account triggers.
create function hr_execute_person_exit(p_id uuid,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare x hr_exit;p person;begin perform need_perm('hr.manage');perform need_perm('people.manage');
 select * into x from hr_exit where id=p_id for update;
 if x.id is null or x.revision is distinct from p_revision or x.state<>'approved' or x.effective_on>app_today() then raise exception '须经批准、到生效日且版本一致';end if;
 if not exists(select 1 from hr_handover where exit_id=x.id) or exists(select 1 from hr_handover where exit_id=x.id and not done) then raise exception '请先完成全部交接事项';end if;
 select * into p from person where id=x.person_id for update;
 if exists(select 1 from project_member m where m.user_id=p.user_id and m.left_on is null and member_holding(m.project_id,p.user_id)>0) then raise exception '项目接口额度尚未收回，请负责人先办理回收';end if;
 update project_member set left_on=x.effective_on,removed_by=app_uid() where user_id=p.user_id and left_on is null;
 perform save_person_record(p.id,p.no,p.name,p.kind,'left',p.joined_on,x.effective_on,p.edu,p.school,p.direction,p.mentor,p.note);
 perform hr_action('exit',x.id,'verify','{}',x.revision);
 update hr_work_item set state='done' where object_kind='exit' and object_id=x.id and state='open';
 insert into hr_event(object_kind,object_id,actor_id,action) values('exit',x.id,app_uid(),'person_exit_applied');return x.id;
end $$;
select expose('hr_execute_person_exit(uuid,integer)');
-- An existing verified account need not log in again just to fire a linking trigger.
alter function hr_onboarding_action(uuid,text,jsonb,integer) rename to hr_onboarding_action_before_reuse;
revoke all on function hr_onboarding_action_before_reuse(uuid,text,jsonb,integer) from public,app_api;
create function hr_onboarding_action(p_id uuid,p_action text,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;pid uuid;begin
 rid:=hr_onboarding_action_before_reuse(p_id,p_action,p_data,p_revision);
 if p_action='notified' then select person_id into pid from hr_onboarding where id=p_id;update person set user_id=user_id where id=pid;end if;
 return rid;
end $$;
select expose('hr_onboarding_action(uuid,text,jsonb,integer)');
