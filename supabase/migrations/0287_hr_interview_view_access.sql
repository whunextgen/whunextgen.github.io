-- API views require EXECUTE on referenced functions. Keep the raw pool private.
create function hr_visible_interviewer_rank(p_code text, p_intent text)
returns table(user_id uuid, priority integer)
language sql stable security definer set search_path=public as $$
  select ranked.user_id, ranked.priority
  from hr_interviewer_rank(p_code, p_intent) ranked
  where app_uid() is not null
    and (ranked.user_id = app_uid() or has_perm('people.manage'));
$$;
select expose('hr_visible_interviewer_rank(text,text)');

create or replace view api.hr_replacement_option as
select a.id application_id,u.id,u.name,p.kind,r.priority,exists(select 1 from hr_interview_volunteer v where v.application_id=a.id and v.user_id=u.id) volunteered
from hr_application a
cross join lateral hr_visible_interviewer_rank(a.direction_code,a.interview_intent) r
join app_user u on u.id=r.user_id join person p on p.user_id=u.id
where has_perm('people.manage') and a.state='replacement_pending'
and u.id is distinct from a.judge1_id and u.id is distinct from a.judge2_id
and not exists(select 1 from hr_interview_refusal x where x.application_id=a.id and x.user_id=u.id);

create or replace view api.hr_interview_opportunity as
select a.id application_id,a.direction,a.interview_intent,a.state,
 exists(select 1 from hr_interview_volunteer v where v.application_id=a.id and v.user_id=app_uid()) volunteered
from hr_application a
where a.interview_intent is not null and a.state in ('direction_pending','replacement_pending')
and exists(select 1 from hr_visible_interviewer_rank(a.direction_code,a.interview_intent) r where r.user_id=app_uid())
and app_uid() is distinct from a.judge1_id and app_uid() is distinct from a.judge2_id
and not exists(select 1 from hr_interview_refusal x where x.application_id=a.id and x.user_id=app_uid());
