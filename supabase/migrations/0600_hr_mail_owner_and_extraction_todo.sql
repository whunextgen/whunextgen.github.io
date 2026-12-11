-- 指南：不涉及（仅后台收信与待办来源，不改变前端入口和手工流程）
-- #271: surface per-mail extraction errors as HR todos for hr_mail_owner().
create or replace view todo_src_b_mail_extraction_error as
select o.uid as user_id,
       'mail_extraction_error'::text as kind,
       'hr_mail'::text as obj_kind,
       m.id as obj_id,
       '招聘邮件抽取出错，请核对：' || coalesce(nullif(btrim(m.subject), ''), '(无主题)') || '（' || left(m.extraction_error, 80) || '）' as title,
       '#/hr/talent'::text as link,
       m.received_at as since,
       null::date as due
from hr_mail m
cross join lateral (select hr_mail_owner() as uid) o
where m.analysis_state = 'pending'
  and m.extraction_error is not null
  and o.uid is not null
  and user_perm(o.uid, 'recruit.manage');

select rebuild_my_todo();
