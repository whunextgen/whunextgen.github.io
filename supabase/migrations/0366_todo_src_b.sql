-- 0366 人这条线（b）之七：待办来源（等某人处理的状态）
--   新面孔待确认、加入申请待确认 / 待中心负责人决定、身份变动待核对工资职级、劳务待确认、退回的劳务待重交、
--   新人满期未进研究单元、面试日程写日历失败、招聘邮箱收信失败。

-- 新面孔首次登录，档案待人事确认
create or replace view todo_src_b_person_pending as
select u.id as user_id, 'person_pending'::text as kind, 'person'::text as obj_kind, p.id as obj_id,
       format('新面孔待确认：%s', p.name) as title, '#/members'::text as link, p.created_at as since, null::date as due
from person p cross join app_user u
where p.status = 'pending' and u.active and user_perm(u.id, 'people.manage');

-- 加入申请待人事确认建档
create or replace view todo_src_b_admission_confirm as
select u.id as user_id, 'admission_confirm'::text as kind, 'admission'::text as obj_kind, a.id as obj_id,
       format('加入待确认：%s（%s）', a.name, admission_kind_label(a.kind)) as title, '#/members'::text as link, a.created_at as since, null::date as due
from admission a cross join app_user u
where a.status = 'pending' and u.active and user_perm(u.id, 'people.manage');

-- 联席会议已推荐，待中心负责人决定
create or replace view todo_src_b_admission_decide as
select u.id as user_id, 'admission_decide'::text as kind, 'admission'::text as obj_kind, a.id as obj_id,
       format('加入待决定：%s（%s）', a.name, admission_kind_label(a.kind)) as title, '#/members'::text as link, coalesce(a.decided_at, a.created_at) as since, null::date as due
from admission a join app_user u on u.role = 'director' and u.active
where a.status = 'recommended';

-- 身份变动后待核对工资职级
create or replace view todo_src_b_rank_pay as
select u.id as user_id, 'rank_pay'::text as kind, 'person'::text as obj_kind, p.id as obj_id,
       format('核对工资职级：%s 身份变为 %s', p.name, coalesce(rank_label(r.to_rank), r.to_rank)) as title, '#/staff/salary'::text as link, r.decided_at as since, null::date as due
from rank_change r join person p on p.id = r.person_id cross join app_user u
where r.pay_checked_at is null and p.status in ('active','offroll') and u.active and user_perm(u.id, 'salary.manage');

-- 课题提报的劳务待确认
create or replace view todo_src_b_labor_confirm as
select u.id as user_id, 'labor_confirm'::text as kind, 'labor_entry'::text as obj_kind, e.id as obj_id,
       format('劳务待确认：%s %s %s 元', to_char(e.month, 'YYYY-MM'), p.name, to_char(e.amount, 'FM999,999,990.00')) as title,
       '#/staff/salary'::text as link, e.proposed_at as since, null::date as due
from labor_entry e join person p on p.id = e.person_id cross join app_user u
where e.status = 'pending' and u.active and user_perm(u.id, 'salary.manage');

-- 退回的劳务待提报人改后重交（所在月份工资表还没确认的）
create or replace view todo_src_b_labor_returned as
select e.proposed_by as user_id, 'labor_returned'::text as kind, 'labor_entry'::text as obj_kind, e.id as obj_id,
       format('劳务已退回：%s %s，可改后重交', to_char(e.month, 'YYYY-MM'), p.name) as title,
       '#/topic/' || b.project_id as link, e.decided_at as since, null::date as due
from labor_entry e join person p on p.id = e.person_id join project_budget_line l on l.id = e.line_id join project_budget b on b.id = l.budget_id
where e.status = 'returned' and e.proposed_by is not null
  and not exists (select 1 from salary_month m where m.month = e.month and m.status = 'confirmed');

-- 新人满期未进研究单元：人事岗和本人（join_tick 私信一次；待办一直列着直到进入或办理离开）
create or replace view todo_src_b_join_no_unit as
with x as (
  select p.* from person p join app_user pu on pu.id = p.user_id and pu.active
  where p.status in ('active','offroll') and p.rank = 'intern' and p.joined_on is not null
    and p.joined_on <= app_today() - coalesce((hr_param('hr_join_no_unit_days', '28'::jsonb) #>> '{}')::int, 28)
    and not exists (select 1 from project q where q.layer = 'paper' and q.active and q.owner_id = p.user_id)
    and not exists (select 1 from project_member m join project q on q.id = m.project_id where m.user_id = p.user_id and m.left_on is null and q.layer = 'paper' and q.active))
select u.id as user_id, 'join_no_unit'::text as kind, 'person'::text as obj_kind, x.id as obj_id,
       format('%s 加入已满%s，仍未进入研究单元', x.name, hr_days_label(coalesce((hr_param('hr_join_no_unit_days', '28'::jsonb) #>> '{}')::int, 28))) as title,
       '#/members'::text as link, x.joined_on::timestamptz as since, null::date as due
from x cross join app_user u where u.active and user_perm(u.id, 'people.manage')
union all
select x.user_id, 'join_no_unit_self', 'person', x.id, '加入已满期，尚未进入研究单元：去回应一个研究单元的质疑，经负责人同意即可进入',
       '#/research'::text, x.joined_on::timestamptz, null::date
from x;

-- 面试日程写飞书日历失败（重试 5 次后）：经办人
create or replace view todo_src_b_interview_calendar as
select a.owner_id as user_id, 'interview_calendar_failed'::text as kind, 'hr_application'::text as obj_kind, a.id as obj_id,
       format('面试日程没写进飞书日历：%s（%s）', a.candidate_name, case when j.round = 'first' then '初面' else '二面' end) as title,
       '#/hr/recruit?case=' || a.id as link, j.created_at as since, null::date as due
from hr_calendar_job j join hr_application a on a.id = j.application_id
where j.status = 'failed' and a.closed_at is null
  and not exists (select 1 from hr_calendar_job k where k.application_id = j.application_id and k.round = j.round and k.id > j.id);

-- 招聘邮箱收信或抽取失败：招聘邮箱的归属人
create or replace view todo_src_b_mail_job as
select hr_mail_owner() as user_id, 'mail_job_failed'::text as kind, 'hr_mail_job'::text as obj_kind, null::uuid as obj_id,
       case j.id when 'sync' then '招聘邮箱收信失败，请核对收信进程' else '招聘邮件抽取失败，请核对' end as title,
       '#/hr/talent'::text as link, coalesce(j.last_finished_at, j.last_started_at) as since, null::date as due
from hr_mail_job j where j.state = 'failed';

select rebuild_my_todo();
