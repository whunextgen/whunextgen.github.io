-- Legacy rosters record month/day only. Keep the year unknown.
alter table hr_profile add column birthday_month_day text check(birthday_month_day ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
create or replace view api.hr_profile as select pr.* from hr_profile pr join person p on p.id=pr.person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
alter function hr_save_profile(uuid,jsonb) rename to hr_save_profile_v1;
create function hr_save_profile(p_person uuid,p_data jsonb) returns void language plpgsql security definer set search_path=public as $$
declare md text:=nullif(p_data->>'birthday_month_day','');begin
 if md is not null and (md !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or to_char(('2000-'||md)::date,'MM-DD')<>md) then raise exception '生日月日格式应为MM-DD';end if;
 perform hr_save_profile_v1(p_person,p_data);
 update hr_profile set birthday_month_day=md where person_id=p_person;
end $$;
select expose('hr_save_profile(uuid,jsonb)');
-- Use the event's decision rather than a mutable approval's present state.
create or replace view api.hr_timeline as select e.id,e.object_id application_id,e.action,e.created_at,u.name actor_name from hr_event e join app_user u on u.id=e.actor_id join hr_application a on a.id=e.object_id where e.object_kind='application' and hr_app_visible(a)
 union all select e.id,s.application_id,e.action,e.created_at,u.name from hr_event e join hr_score s on s.id=e.object_id join app_user u on u.id=e.actor_id join hr_application a on a.id=s.application_id where e.object_kind='score' and hr_app_visible(a)
 union all select e.id,ap.object_id,'approval_'||ap.stage||'_'||coalesce(e.note::jsonb->>'decision','pending'),e.created_at,u.name from hr_event e join hr_approval ap on ap.id=e.object_id join app_user u on u.id=e.actor_id join hr_application a on a.id=ap.object_id where e.object_kind='approval' and ap.object_kind='application' and hr_app_visible(a);
