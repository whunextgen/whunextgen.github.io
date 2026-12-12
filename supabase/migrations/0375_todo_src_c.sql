-- 研究线（c）六：待办来源（列固定：user_id, kind, obj_kind, obj_id, title, link, since, due）

-- 研究单元负责人：还没绑定 Aldine 项目（自动建项目没成、或没开自动建的）
create or replace view todo_src_c_aldine_bind as
  select p.owner_id as user_id, 'unit_aldine_bind'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('研究单元「%s」还没有绑定 Aldine 项目：按中心模板「CLAIN arXiv preprint」建项目后在研究单元主页绑定', p.name) as title,
         '#/unit/' || p.id as link, coalesce(p.checked_at, p.created_at) as since, null::date as due
  from project p
  where p.layer = 'paper' and p.active and not p.proposed and p.aldine_project_id is null and p.owner_id is not null
    and not exists (select 1 from aldine_op o where o.unit_id = p.id and o.kind = 'create_project' and o.status = 'pending');

-- 研究单元负责人：Aldine 共享、移出没办成的，手动办
create or replace view todo_src_c_aldine_share as
  select p.owner_id as user_id, ('aldine_' || o.kind)::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
         format('在 Aldine 的分享设置里手动把 %s %s研究单元「%s」的项目（自动办理没成：%s）', coalesce(u.name, '—'),
           case when o.kind = 'share_add' then '加进' else '移出' end, p.name, coalesce(o.last_error, '原因不明')) as title,
         '#/unit/' || p.id || '/roster' as link, o.updated_at as since, null::date as due
  from aldine_op o join project p on p.id = o.unit_id left join app_user u on u.id = o.user_id
  where o.status = 'failed' and o.kind in ('share_add', 'share_remove') and p.active and o.updated_at > now() - interval '30 days'
    and not exists (select 1 from aldine_op x where x.kind = o.kind and x.unit_id = o.unit_id and x.user_id = o.user_id and x.id > o.id and x.status in ('done', 'pending'));

-- 秘书岗（budget.evaluate）：待核对的成果等级（含录用自动生成的）
create or replace view todo_src_c_outcome_check as
  select u.id as user_id, 'outcome_check'::text as kind, 'outcome'::text as obj_kind, o.id as obj_id,
         format('核对成果：研究单元「%s」的%s成果%s', p.name, (array['一级', '二级', '三级', '四级'])[o.level], coalesce('「' || left(a.title, 40) || '」', '')) as title,
         '#/unit/' || p.id || '/outcome' as link, o.submitted_at as since, null::date as due
  from outcome o join project p on p.id = o.project_id left join achievement a on a.id = o.achievement_id
  cross join app_user u
  where o.checked_at is null and o.withdrawn_at is null and u.active and user_perm(u.id, 'budget.evaluate');

-- 研究单元负责人：试做的指导人不在岗，另指定
create or replace view todo_src_c_trial_mentor as
  select p.owner_id as user_id, 'trial_mentor'::text as kind, 'trial'::text as obj_kind, t.id as obj_id,
         format('另指定试做指导人：%s 在「%s」的指导人已不在岗', pr.name, p.name) as title,
         '#/unit/' || p.id || '/roster' as link, t.created_at as since, t.end_on as due
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id left join person mp on mp.user_id = t.mentor_id
  where t.status = 'running' and p.active and (mp.id is null or not person_on_duty(mp.id));

-- 指导人：试做期满待给结论
create or replace view todo_src_c_trial_conclude as
  select t.mentor_id as user_id, 'trial_conclude'::text as kind, 'trial'::text as obj_kind, t.id as obj_id,
         format('试做期满待结论：%s 在「%s」', pr.name, p.name) as title,
         '#/research/select' as link, (t.end_on::timestamp at time zone 'Asia/Shanghai') as since, t.end_on as due
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id
  where t.status = 'running' and p.active and t.end_on <= app_today() and t.mentor_id is not null;

-- 研究单元负责人：开着的双选意向，接收或不接收
create or replace view todo_src_c_interest as
  select p.owner_id as user_id, 'interest_open'::text as kind, 'interest'::text as obj_kind, i.id as obj_id,
         format('双选意向：%s 想参与「%s」', pr.name, p.name) as title,
         '#/unit/' || p.id || '/roster' as link, i.created_at as since, null::date as due
  from recruit_interest i join project p on p.id = i.project_id join person pr on pr.id = i.person_id
  where i.status = 'open' and p.active and p.owner_id is not null;

select rebuild_my_todo();
