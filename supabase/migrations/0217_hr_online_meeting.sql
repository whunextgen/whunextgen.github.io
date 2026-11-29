alter table hr_application add column second_meeting_note text;
update hr_application set second_meeting_note=second_note_result,second_note_result=null where state='second' and second_result is null;
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v7;
revoke all on function hr_action_v7(text,uuid,text,jsonb,integer) from public,app_api;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin
 rid:=hr_action_v7(p_kind,p_id,p_action,p_payload,p_revision);
 if p_kind='application' and p_action='second_schedule' then update hr_application set second_meeting_note=left(p_payload->>'note',1000),second_note_result=null where id=p_id;
 elsif p_kind='application' and p_action='rollback' then update hr_application set second_meeting_note=null where id=p_id;end if;
 return rid;
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)');
