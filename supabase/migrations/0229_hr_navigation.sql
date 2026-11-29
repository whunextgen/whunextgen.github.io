-- Navigation follows existing people permissions and the current assigned task.
-- This view does not grant access to any business records or actions.
create view api.hr_navigation as
select has_perm('people.manage') manage,
 has_perm('people.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='application') recruit,
 has_perm('people.manage') or exists(select 1 from hr_onboarding o join person p on p.id=o.person_id where p.user_id=app_uid() and o.stage<>'completed') onboarding,
 has_perm('people.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind in('record','reminder')) personnel,
 has_perm('people.manage') or exists(select 1 from hr_work_item where assignee_id=app_uid() and state='open' and object_kind='exit') or exists(select 1 from hr_exit x join person p on p.id=x.person_id where p.user_id=app_uid() and x.state<>'completed') exits
where app_role() is not null;
grant select on api.hr_navigation to app_api;
