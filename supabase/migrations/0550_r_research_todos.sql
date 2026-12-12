-- 联动修补 r 线第三轮（0550）：研究一侧该进待办而没进的，各补一个 todo_src_r_* 视图（首页、每日卡片、MCP 同一来源）
-- 一、课题申档：评定人（budget.evaluate）待评定；评定完成后课题负责人待填预算明细
-- 二、研究单元：成立后资源岗待建单元 API key；停滞、应予终止的负责人待办；双周表飞书任务连续没建成的负责人待办
-- 三、试做：本人按阶段的待办（首个小任务、阶段进展、期满交付）；指导人跟进、待反馈、待给结论
-- 四、阶段稿报告：散会后还没结束讨论的，组织者待办
-- 五、录用：负责人待交录用稿

-- 一、课题申档
create or replace view todo_src_r_tier as
select u.id as user_id, 'tier_decide'::text as kind, 'topic'::text as obj_kind, k.project_id as obj_id,
       format('%s 年度%s申请待评定：课题「%s」申请「%s」', k.year, case k.kind when 'new' then '立项' else '延续' end, p.name, t.name) as title,
       format('#/budget-year/%s/03', k.year) as link, k.picked_at as since, y.due_date as due
from tier_pick k
join budget_year y on y.year = k.year and y.stage = 'declare'
join project p on p.id = k.project_id
join budget_tier t on t.id = k.tier_id
join app_user u on u.active and user_perm(u.id, 'budget.evaluate')
where k.decided_tier_id is null and not coalesce(k.rejected, false)
union all
select p.owner_id, 'tier_detail', 'topic', p.id,
       format('%s 年度课题「%s」评为「%s」，上限 %s 元：请按评定结果填写并提交预算明细', k.year, p.name, t.name, todo_money(t.amount)),
       format('#/topic/%s/budget/%s', p.id, k.year), coalesce(y.fixed_at, k.decided_at), null::date
from tier_pick k
join budget_year y on y.year = k.year and y.stage = 'fixed'
join budget_tier t on t.id = k.decided_tier_id
join project p on p.id = k.project_id and p.active and p.owner_id is not null
left join project_budget b on b.year = k.year and b.project_id = p.id
where not coalesce(k.rejected, false) and b.status is distinct from 'submitted';

-- 二、研究单元
create or replace view todo_src_r_unit as
-- 成立后还没有 API key 的：资源岗建 key（没有额度的先加额度）
select u.id as user_id, 'unit_key_setup'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
       format('研究单元「%s」已成立，还没有 API key：%s', p.name,
         case when exists (select 1 from api_grant g where g.project_id = p.id) then '请新建 key' else '先加 API 额度，再新建 key' end) as title,
       '#/resource/api'::text as link, coalesce(p.checked_at, p.created_at) as since, null::date as due
from project p
join app_user u on u.active and user_perm(u.id, 'secret.manage')
where p.layer = 'paper' and p.active and not p.proposed and p.kind <> 'public' and coalesce(p.unit_status, 'active') = 'active'
  and not exists (select 1 from secret s where s.owner_kind = 'unit' and s.owner_id = p.id)
  and not exists (select 1 from unit_key_off f where f.project_id = p.id)
  and not exists (select 1 from unit_key_op o where o.project_id = p.id and o.status = 'open' and o.op = 'create')
union all
-- 停滞、应予终止：负责人登记双周表，并到联席会议说明
select p.owner_id, 'unit_stalled', 'unit', p.id,
       case unit_stall(p.id) when 'terminate' then format('研究单元「%s」停滞满两期，应予终止：恢复登记双周表，或在联席会议说明', p.name)
            else format('研究单元「%s」连续两期未登记双周表，已转为停滞：请登记双周表，并到联席会议说明', p.name) end,
       '#/unit/' || p.id || '/biweekly',
       (select max(n.period_start)::timestamp at time zone 'Asia/Shanghai' from stall_notice n where n.project_id = p.id), null::date
from project p
where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null and coalesce(p.unit_status, 'active') = 'active'
  and unit_stall(p.id) <> 'active'
union all
-- 本期双周表的飞书任务建了 5 次没成（或改派没成）：负责人直接在正则登记
select p.owner_id, 'biweekly_task_failed', 'unit', p.id,
       format('双周表的飞书任务没建成：研究单元「%s」%s 这一期，请直接在正则登记，当天 24:00 截止', p.name, to_char(t.period_start, 'MM-DD')),
       '#/unit/' || p.id || '/biweekly', t.updated_at, t.period_start
from biweekly_task t
join project p on p.id = t.project_id and p.active and p.owner_id is not null
where biweekly_open(t.period_start)
  and (t.state = 'failed'
       or exists (select 1 from object_event e where e.obj_kind = 'unit' and e.obj_id = t.project_id and e.event = 'biweekly_task_failed'
                    and e.data->>'act' in ('create', 'reassign') and (e.data->>'period')::date = t.period_start))
  and not exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start);

-- 三、试做
create or replace view todo_src_r_trial as
-- 本人：首个小任务 → 阶段进展（满两周）→ 期满交付（满三周或到期）
select pr.user_id, 'trial_member'::text as kind, 'trial'::text as obj_kind, t.id as obj_id,
       case when t.final_at is null and (app_today() - t.start_on >= 21 or app_today() >= t.end_on)
              then format('试做期满交付：「%s」的试做期 %s 到期，请在「双选」提交交付物和简短自述', p.name, t.end_on)
            when t.mid_at is null and app_today() - t.start_on >= 14
              then format('试做阶段进展：「%s」已满两周，请在「双选」提交简短进展并附上链接', p.name)
            else format('试做首个小任务：「%s」的「%s」，%s 前提交', p.name, t.task_title, t.task_due) end as title,
       '#/research/select'::text as link, t.created_at as since,
       case when t.final_at is null and (app_today() - t.start_on >= 21 or app_today() >= t.end_on) then t.end_on
            when t.mid_at is null and app_today() - t.start_on >= 14 then t.start_on + 21
            else t.task_due end as due
from trial t
join project p on p.id = t.project_id and p.active
join person pr on pr.id = t.person_id and pr.user_id is not null
where t.status = 'running'
  and not (t.final_at is not null)
  and not (t.mid_at is not null and app_today() - t.start_on < 21 and app_today() < t.end_on)
union all
-- 指导人：阶段进展待反馈
select t.mentor_id, 'trial_feedback', 'trial', t.id,
       format('试做阶段进展待反馈：%s 在「%s」', pr.name, p.name), '#/research/select', t.mid_at, null::date
from trial t join project p on p.id = t.project_id and p.active join person pr on pr.id = t.person_id
where t.status = 'running' and t.mid_at is not null and t.mid_feedback_at is null and t.mentor_id is not null
union all
-- 指导人：已交期满交付的，不等到期就待给结论（到期的由 todo_src_c_trial_conclude 列，同类同对象只列一条）
select t.mentor_id, 'trial_conclude', 'trial', t.id,
       format('试做期满待结论：%s 在「%s」已提交交付物', pr.name, p.name), '#/research/select', t.final_at, t.end_on
from trial t join project p on p.id = t.project_id and p.active join person pr on pr.id = t.person_id
where t.status = 'running' and t.final_at is not null and t.mentor_id is not null
union all
-- 指导人：试做进行中、暂时没有要办的，留一条跟进
select t.mentor_id, 'trial_guide', 'trial', t.id,
       format('试做指导：%s 在「%s」，首个小任务「%s」%s 截止，试做期至 %s', pr.name, p.name, t.task_title, t.task_due, t.end_on),
       '#/research/select', t.created_at, t.end_on
from trial t join project p on p.id = t.project_id and p.active join person pr on pr.id = t.person_id
where t.status = 'running' and t.mentor_id is not null and t.final_at is null and app_today() < t.end_on
  and not (t.mid_at is not null and t.mid_feedback_at is null);

-- 四、散会后还没结束讨论的报告：组织者结束讨论（记入剩下的质疑、结算上期质疑）
create or replace view todo_src_r_pitch as
select o.user_id, 'pitch_close'::text as kind, 'snapshot_pitch'::text as obj_kind, x.id as obj_id,
       format('散会后待结束讨论：研究单元「%s」第 %s 次阶段稿（%s 研讨会）', p.name, sn.seq, to_char(e.held_on, 'MM-DD')) as title,
       '#/iterate'::text as link, e.ended_at as since, null::date as due
from snapshot_pitch x
join attend_event e on e.id = x.meeting_id and e.ended_at is not null
join snapshot sn on sn.id = x.snapshot_id
join project p on p.id = sn.project_id
join seminar_organizer o on o.seminar = x.seminar
join app_user u on u.id = o.user_id and u.active
where x.status = 'accepted';

-- 五、录用后：负责人交录用稿（存 Aldine 终稿版本、进云空间）；组内宣传和论文支持同一页办
create or replace view todo_src_r_accept as
select p.owner_id as user_id, 'accept_final'::text as kind, 'achievement'::text as obj_kind, a.id as obj_id,
       format('论文已录用，待交录用稿：「%s」（研究单元「%s」）；组内宣传、论文支持也在成果页登记', left(a.title, 60), p.name) as title,
       '#/unit/' || p.id || '/outcome' as link, a.created_at as since, null::date as due
from achievement a
join milestone m on m.id = a.accept_id and m.submission_id is not null
join project p on p.id = a.project_id and p.active and p.layer = 'paper' and p.owner_id is not null
where a.withdrawn_at is null and a.final_at is null and m.relation = 'self';

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('tier_decide',          '待评定',     'warn', '评定', 23, '课题档次待评定 {n} 个'),
  ('tier_detail',          '填明细',     'warn', '填写', 23, '评定后待填预算明细 {n} 个课题'),
  ('unit_key_setup',       '待建 key',   'warn', '办理', 60, '新成立的研究单元待建 API key {n} 个'),
  ('unit_stalled',         '停滞',       'bad',  '登记', 41, '研究单元停滞待恢复 {n} 个'),
  ('biweekly_task_failed', '任务没建成', 'warn', '登记', 41, '双周表飞书任务没建成，请直接登记 {n} 个'),
  ('trial_member',         '试做',       'pri',  '提交', 45, '试做待提交 {n} 项'),
  ('trial_feedback',       '待反馈',     'warn', '反馈', 45, '试做阶段进展待反馈 {n} 条'),
  ('trial_conclude',       '待结论',     'warn', '给结论', 45, '试做期满待结论 {n} 人'),
  ('trial_mentor',         '指导人',     'warn', '指定', 45, '试做待另指定指导人 {n} 人'),
  ('trial_guide',          '试做指导',   'pri',  '查看', 46, null),
  ('pitch_close',          '待结束讨论', 'warn', '结束讨论', 47, '散会后待结束讨论的报告 {n} 份'),
  ('accept_final',         '交录用稿',   'warn', '去交', 48, '录用论文待交录用稿 {n} 篇')
on conflict (kind) do nothing;

select rebuild_my_todo();
