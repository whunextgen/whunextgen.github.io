-- Assigned participants need the names of their HR owner and coordinator, without exposing unrelated accounts.
create or replace view api.hr_option as
select u.id,u.name,p.kind,p.kind='teacher' teacher,u.active from app_user u join person p on p.user_id=u.id
where app_role() is not null and u.active and
(has_perm('people.manage') or p.kind in('phd','teacher') or u.id=app_uid() or exists(
 select 1 from hr_application a where hr_app_visible(a) and u.id in(a.owner_id,a.second_manager_id,a.approver_id,a.judge1_id,a.judge2_id)
));
