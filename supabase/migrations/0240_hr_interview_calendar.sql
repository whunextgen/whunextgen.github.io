create view api.hr_interview_calendar as
select a.id application_id, a.candidate_name, a.direction, slot.round,
 slot.starts_at, slot.ends_at, u.name interviewer, v.name coordinator
from hr_application a
cross join lateral (values
 ('first',a.confirmed_start,a.confirmed_end,a.judge1_id,a.judge2_id),
 ('second',a.second_start,a.second_end,a.approver_id,a.second_manager_id)
) slot(round,starts_at,ends_at,interviewer_id,coordinator_id)
left join app_user u on u.id=slot.interviewer_id
left join app_user v on v.id=slot.coordinator_id
where app_role() is not null and slot.ends_at>slot.starts_at
 and (a.state<>'rejected' or slot.ends_at<=now())
 and (has_perm('hr.manage') or has_perm('hr.manage') or
      app_uid() in (slot.interviewer_id,slot.coordinator_id));
grant select on api.hr_interview_calendar to app_api;

create or replace view api.hr_navigation as
select n.manage,n.recruit,n.onboarding,n.personnel,n.exits,
 n.manage or has_perm('hr.manage') or exists(
   select 1 from hr_recruit_settings where app_uid() in(teacher_id,coordinator_id)
 ) or exists(
   select 1 from hr_application where app_uid() in(judge1_id,judge2_id,approver_id,second_manager_id)
 ) or exists(
   select 1 from person where user_id=app_uid() and kind='phd'
 ) as calendar
from (
 select has_perm('hr.manage') manage,
 has_perm('hr.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='application') recruit,
 has_perm('hr.manage') or exists(select 1 from hr_onboarding o join person p on p.id=o.person_id where p.user_id=app_uid() and o.stage<>'completed') onboarding,
 has_perm('hr.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind in('record','reminder')) personnel,
 has_perm('hr.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='exit') or exists(select 1 from hr_exit x join person p on p.id=x.person_id where p.user_id=app_uid() and x.state<>'completed') exits
 where app_role() is not null
) n;
