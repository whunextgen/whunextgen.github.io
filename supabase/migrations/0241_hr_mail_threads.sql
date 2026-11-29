alter table hr_mail add column thread_key text, add column in_reply_to text, add column references_header text;
create index hr_mail_thread_key on hr_mail(thread_key);
create view api.hr_mail_threads as
select coalesce(thread_key,message_key) thread_key,
       min(received_at) first_received_at, max(received_at) last_received_at,
       count(*)::int message_count,
       (array_agg(id order by received_at desc))[1] latest_mail_id
from hr_mail where has_perm('hr.manage')
group by coalesce(thread_key,message_key);
create or replace view api.hr_mail as
select m.*,coalesce(m.thread_key,m.message_key) conversation_key,
       exists(select 1 from hr_talent t where t.mail_id=m.id) has_talent
from hr_mail m where has_perm('hr.manage');
grant select on api.hr_mail_threads to app_api;
drop view api.hr_mail_pending;
create view api.hr_mail_pending as select m.* from hr_mail m where has_perm('hr.manage') and m.analysis_state='pending';
grant select on api.hr_mail_pending to app_api;
