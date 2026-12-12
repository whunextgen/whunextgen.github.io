-- f 线的待办来源（列固定：user_id, kind, obj_kind, obj_id, title, link, since, due）。kind 一律以 f_ 开头，和别的线不重名。

-- 任务：办理人的（办理中、退回、指定本人领取的），指派人的（待验收）
create or replace view todo_src_f_task as
  select t.assignee as user_id,
         case t.status when 'returned' then 'f_task_returned' when 'unclaimed' then 'f_task_claim' else 'f_task' end as kind,
         'task'::text as obj_kind, t.id as obj_id,
         case t.status when 'returned' then '退回重办：' when 'unclaimed' then '待领取：' else '任务：' end || t.title as title,
         '#/tasks/' || t.id as link, coalesce(t.claimed_at, t.created_at) as since, t.due_date as due
  from task t
  where t.assignee is not null and t.status in ('open', 'returned', 'unclaimed')
    and not exists (select 1 from hr_work_item w where w.task_id = t.id)
  union all
  select t.created_by, 'f_task_review', 'task', t.id, '待验收：' || t.title, '#/tasks/' || t.id, t.submitted_at, t.due_date
  from task t where t.status = 'review';

-- GitHub 议题：指派给本人（按已确认、在用的账号）且开着的；逾期的轮转议题另列，中心负责人也看到
create or replace view todo_src_f_github as
  select a.user_id, 'f_gh_issue'::text as kind, 'gh_issue'::text as obj_kind, g.id as obj_id,
         format('GitHub 议题 #%s %s', g.number, left(g.title, 60)) as title, coalesce(g.url, '#/tasks/rotation') as link,
         coalesce(g.created_at, g.updated_at) as since, null::date as due
  from gh_issue g join github_account a on lower(a.login) = g.assignee and a.confirmed_at is not null and a.active
  join app_user u on u.id = a.user_id and u.active
  where g.state = 'open'
    and not exists (select 1 from assist_rows() r where r.issue = g.number and r.user_id = a.user_id and r.finished_at is null and r.overdue_days > 0)
  union all
  select r.user_id, 'f_assist_overdue', 'gh_issue', g.id,
         format('轮转议题已逾期 %s 天：#%s %s', ceil(r.overdue_days)::int, r.issue, left(r.title, 60)), '#/tasks/rotation', r.due_at, (r.due_at at time zone 'Asia/Shanghai')::date
  from assist_rows() r join gh_issue g on g.number = r.issue
  where r.finished_at is null and r.overdue_days > 0
  union all
  select d.id, 'f_assist_overdue_all', 'gh_issue', g.id,
         format('助理议题逾期：%s #%s（%s 天）', u.name, r.issue, ceil(r.overdue_days)::int), '#/tasks/rotation', r.due_at, (r.due_at at time zone 'Asia/Shanghai')::date
  from assist_rows() r join gh_issue g on g.number = r.issue join app_user u on u.id = r.user_id
  cross join lateral (select x.id from app_user x where x.active and x.role = 'director' and x.id <> r.user_id) d
  where r.finished_at is null and r.overdue_days > 0
  union all
  select h.uid, 'f_gh_confirm', 'github_account', null::uuid, format('确认 GitHub 账号：%s（%s）', u.name, a.login), '#/tasks/rotation', a.updated_at, null::date
  from github_account a join app_user u on u.id = a.user_id and u.active
  cross join lateral (select x.id as uid from app_user x where x.active and (x.role = 'director' or x.id in (select * from f_perm_holders('people.manage'))) and x.id <> a.user_id) h
  where a.confirmed_at is null and a.active;

-- 反馈：转议题失败，等分工负责人或有 feedback.route 的人重提
create or replace view todo_src_f_feedback as
  select x.uid as user_id, 'f_feedback_issue_failed'::text as kind, 'feedback'::text as obj_kind, f.id as obj_id,
         format('反馈第 %s 号没能转成议题，待重新提交', f.seq) as title, '#/feedback/routes' as link, f.issue_gave_up_at as since, null::date as due
  from feedback f
  cross join lateral (select feedback_owner_id(f.page) as uid union select * from f_perm_holders('feedback.route')) x
  where f.issue_number is null and f.issue_gave_up_at is not null and x.uid is not null;

-- 上线后的更新说明：待发的进有 release.manage 的人的待办
create or replace view todo_src_f_release as
  select h as user_id, 'f_release_note'::text as kind, 'release_note'::text as obj_kind, n.id as obj_id,
         format('v%s 的更新说明待发', r.version) as title, '#/feedback/releases' as link, r.deployed_at as since, null::date as due
  from release_note n join release r on r.id = n.release_id cross join lateral f_perm_holders('release.manage') h
  where n.status = 'pending';

select rebuild_my_todo();
