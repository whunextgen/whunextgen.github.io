-- 负责人索引与外部编号绑定（计划 1-4、1-5）
-- 一、v_object_owner(obj_kind, obj_id, owner_person, owner_user, role)：每个对象现在由谁负责（离开交接、换负责人、过问都读它）
--     一个对象可有多行（负责人、副手、指导人、审批人……按 role 分）；人员离开的统一办理读它列交接单
-- 二、外部编号：先把列加上（if not exists），由各条线、各同步程序去填；外部的东西靠编号绑定，不靠名字去对

-- ---------- 二、外部编号 ----------
-- 人员档案：飞书 union_id 已有（person.feishu_union_id；账号上有 open_id / union_id）
alter table person add column if not exists aldine_sub text;            -- Aldine 登录编号（正则 OIDC 发给 Aldine 的 sub）
alter table person add column if not exists github_login text;          -- GitHub 账号；确认记录在 github_account（按 user_id 对应）
alter table person add column if not exists cluster_account text;       -- 集群账号用户名（cluster_account.username）
alter table person add column if not exists site_person_slug text;      -- 中心网站人员条目
create unique index if not exists person_aldine_sub_key on person (aldine_sub) where aldine_sub is not null;
create unique index if not exists person_github_login_key on person (lower(github_login)) where github_login is not null;
create unique index if not exists person_site_slug_key on person (site_person_slug) where site_person_slug is not null;

-- 课题、研究单元：Aldine 项目、NAS 目录（project.aldine_main 是主稿的地址，另记项目编号）
alter table project add column if not exists aldine_project_id text;
alter table project add column if not exists nas_path text;
create unique index if not exists project_aldine_project_key on project (aldine_project_id) where aldine_project_id is not null;

-- 经费卡：学校卡号就是 fund_card.card_no；另记学校项目号
alter table fund_card add column if not exists school_project_no text;

-- 成果：arXiv 编号、网站论文条目
alter table outcome add column if not exists arxiv_id text;
alter table outcome add column if not exists site_paper_slug text;

-- 会议：飞书日程编号已有（meeting_session.cal_event_id）；补录制和妙记的编号
alter table meeting_session add column if not exists recording_id text;
alter table meeting_session add column if not exists minutes_token text;

-- GitHub 账号已确认的，回填到人员档案上（以后由 set_github_login 一侧维护）
update person p set github_login = g.login
from github_account g where g.user_id = p.user_id and g.confirmed_at is not null and p.github_login is null
  and not exists (select 1 from person x where lower(x.github_login) = lower(g.login));

-- ---------- 一、负责人索引 ----------
create or replace view v_object_owner as
  -- 课题、研究单元：负责人
  select case when p.layer = 'paper' then 'unit' else 'topic' end::text as obj_kind, p.id as obj_id,
         (select x.id from person x where x.user_id = p.owner_id order by x.created_at limit 1) as owner_person, p.owner_id as owner_user, 'owner'::text as role
  from project p where p.active and p.owner_id is not null
  union all
  -- 研究单元的指导人等：试做期的指导人
  select 'trial', t.id, t.person_id, t.mentor_id, 'mentor' from trial t where t.status <> 'done' and t.mentor_id is not null
  union all
  -- 任务：被指派的人；派任务的人
  select 'task', t.id, (select x.id from person x where x.user_id = t.assignee limit 1), t.assignee, 'assignee' from task t where t.status = 'open'
  union all
  select 'task', t.id, (select x.id from person x where x.user_id = t.created_by limit 1), t.created_by, 'creator' from task t where t.status = 'open' and t.created_by is not null
  union all
  -- 支出申请、备用金、资源申领：提交人（在办的）
  select 'expense', r.id, (select x.id from person x where x.user_id = r.requested_by limit 1), r.requested_by, 'requester'
  from expense_request r where r.status in ('pending', 'committed', 'at_school', 'returned')
  union all
  select 'petty_cash', c.id, (select x.id from person x where x.user_id = c.requested_by limit 1), c.requested_by, 'requester'
  from petty_cash c where c.status in ('pending', 'approved')
  union all
  select 'resource_request', q.id, (select x.id from person x where x.user_id = q.requested_by limit 1), q.requested_by, 'requester'
  from resource_request q where q.status in ('pending', 'reviewed', 'approved')
  union all
  -- 经费卡：负责人
  select 'fund_card', c.id, (select x.id from person x where x.user_id = c.owner_id limit 1), c.owner_id, 'owner' from fund_card c where c.status = 'active' and c.owner_id is not null
  union all
  -- 反馈分工：按页面负责
  select 'feedback_route', null::uuid, (select x.id from person x where x.user_id = r.owner_id limit 1), r.owner_id, 'feedback:' || r.page from feedback_route r where r.owner_id is not null
  union all
  -- 学期考核：考核人（未签的）；被考核人
  select 'term_review', t.review_id, (select x.id from person x where x.user_id = t.user_id limit 1), t.user_id, 'reviewer'
  from term_reviewer t join term_review r on r.id = t.review_id where r.status = 'open' and t.signed_at is null
  union all
  -- 主题研讨会组织者
  select 'seminar', null::uuid, o.person_id, o.user_id, 'organizer:' || o.seminar from seminar_organizer o
  union all
  -- 组内宣传审批人
  select 'promotion_setting', null::uuid, (select x.id from person x where x.user_id = s.approver_id limit 1), s.approver_id, 'approver' from promotion_setting s where s.approver_id is not null
  union all
  -- 成果：提交人（待核对的）
  select 'outcome', o.id, (select x.id from person x where x.user_id = o.submitted_by limit 1), o.submitted_by, 'submitter' from outcome o where o.checked_at is null;

-- 中心负责人、有人员档案权限的人查某人名下的全部对象（MCP、交接单）
create or replace view api.object_owner as
  select o.obj_kind, o.obj_id, o.owner_person, o.owner_user, (select name from app_user where id = o.owner_user) as owner_name, o.role
  from v_object_owner o
  where app_role() is not null and (app_role() = 'director' or has_perm('read.people') or o.owner_user = app_uid());
grant select on api.object_owner to app_api;
