-- 0280 人事汇总：负责的课题和研究单元也算从属（黄济民 2026-12-02「算进去」）
--   0279 只看 project_member，课题和研究单元的负责人显示为「未加入」。现在负责的那些也列入 units（role = 'owner'），
--   名称后标「（负责）」；带教 PI 只取作为成员所在单元的负责人，不把本人算成自己的带教人。其余与 0279 相同。

create or replace view api.hr_summary as
select
  p.id as person_id,
  p.user_id,
  p.name,
  p.no,
  p.kind,
  p.status,
  p.rank,
  rank_label(p.rank) as rank_label,
  p.joined_on,
  p.left_on,
  coalesce(u.active, false) as account_active,
  aff.units,
  coalesce(
    nullif((select string_agg(distinct (item->>'name') || case when item->>'role' = 'owner' then '（负责）' else '' end, '、' order by (item->>'name') || case when item->>'role' = 'owner' then '（负责）' else '' end) from jsonb_array_elements(aff.units) item), ''),
    '未加入'
  ) as unit_names,
  coalesce(
    nullif((select u_m.name from trial t join app_user u_m on u_m.id = t.mentor_id where t.user_id = p.user_id and t.status = 'running' order by t.created_at desc limit 1), ''),
    nullif((select string_agg(distinct item->>'owner_name', '、' order by item->>'owner_name') from jsonb_array_elements(aff.units) item where item->>'role' = 'member' and nullif(item->>'owner_name', '') is not null), ''),
    nullif(p.mentor, ''),
    '—'
  ) as mentor_name,
  pend.items as pending_items,
  jsonb_array_length(pend.items) as pending_count,
  pend.items->0->>'label' as current_item,
  pend.items->0->>'assignee_name' as current_assignee,
  coalesce((pend.items->0->>'stalled_days')::int, 0) as stalled_days,
  pend.items->0->>'route' as current_route,
  tl.events as timeline
from person p
left join app_user u on u.id = p.user_id
cross join lateral (
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'code', x.code,
        'name', x.name,
        'layer', x.layer,
        'parent_name', x.parent_name,
        'owner_name', x.owner_name,
        'role', x.role,
        'joined_on', x.joined_on
      ) order by x.role desc, x.code
    ),
    '[]'::jsonb
  ) as units
  from (
    select pr.id, pr.code, pr.name, pr.layer, parent.name as parent_name, owner.name as owner_name, 'member'::text as role, m.joined_on
    from project_member m
    join project pr on pr.id = m.project_id
    left join project parent on parent.id = pr.parent_id
    left join app_user owner on owner.id = pr.owner_id
    where p.user_id is not null
      and m.user_id = p.user_id
      and m.left_on is null
      and m.joined_on <= app_today()
      and pr.active
      and not pr.proposed
      and pr.kind <> 'public'
      and pr.layer in ('big', 'paper')
      and pr.owner_id is distinct from p.user_id
    union all
    -- 负责的课题和研究单元也算从属（0280）
    select pr.id, pr.code, pr.name, pr.layer, parent.name, owner.name, 'owner'::text, null::date
    from project pr
    left join project parent on parent.id = pr.parent_id
    join app_user owner on owner.id = pr.owner_id
    where p.user_id is not null
      and pr.owner_id = p.user_id
      and pr.active
      and not pr.proposed
      and pr.kind <> 'public'
      and pr.layer in ('big', 'paper')
  ) x
) aff
cross join lateral (
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'kind', q.kind,
        'label', q.label,
        'assignee_name', q.assignee_name,
        'created_at', q.created_at,
        'stalled_days', greatest(0, (app_today() - (q.created_at at time zone 'Asia/Shanghai')::date))::int,
        'route', q.route
      ) order by q.created_at asc
    ),
    '[]'::jsonb
  ) as items
  from (
    -- 1. 招录与人选待办（通过 person_id 或正在进行的关联流程）
    select
      'recruit'::text as kind,
      '招录(' || a.state || ')：' || coalesce(w.text, a.candidate_name) as label,
      coalesce(wu.name, ou.name, '人事') as assignee_name,
      coalesce(w.created_at, a.created_at) as created_at,
      '/hr/recruit' as route
    from hr_application a
    left join hr_work_item w on w.object_kind = 'application' and w.object_id = a.id and w.state = 'open'
    left join app_user wu on wu.id = w.assignee_id
    left join app_user ou on ou.id = a.owner_id
    where a.person_id = p.id and a.state not in ('completed', 'rejected')

    union all

    -- 2. 入职流程
    select
      'onboarding'::text as kind,
      '入职办理(' || o.stage || ')' || coalesce('：' || w.text, '') as label,
      coalesce(wu.name, ou.name, '人事') as assignee_name,
      coalesce(w.created_at, o.created_at) as created_at,
      '/hr/onboarding' as route
    from hr_onboarding o
    left join hr_work_item w on w.object_kind = 'onboarding' and w.object_id = o.id and w.state = 'open'
    left join app_user wu on wu.id = w.assignee_id
    left join app_user ou on ou.id = o.owner_id
    where o.person_id = p.id and o.stage <> 'completed'

    union all

    -- 3. 加入申请表决/建档
    select
      'admission'::text as kind,
      '加入申请(' || adm.status || ')：' || admission_kind_label(adm.kind) as label,
      coalesce(ru.name, '联席会议/人事') as assignee_name,
      adm.created_at,
      '/members' as route
    from admission adm
    left join app_user ru on ru.id = adm.recommender
    where adm.person_id = p.id and adm.status in ('pending', 'voting', 'recommended')

    union all

    -- 4. 双选试做期
    select
      'trial'::text as kind,
      '双选试做：' || t.task_title as label,
      coalesce(mu.name, '指导人') as assignee_name,
      t.created_at,
      '/select' as route
    from trial t
    left join app_user mu on mu.id = t.mentor_id
    where p.user_id is not null and t.user_id = p.user_id and t.status = 'running'

    union all

    -- 5. 学期考核
    select
      'assessment'::text as kind,
      '学期考核(' || tr.term || ' · ' || tr.status || ')' as label,
      coalesce(du.name, '考核小组') as assignee_name,
      tr.created_at,
      '/members' as route
    from term_review tr
    left join app_user du on du.id = tr.drafted_by
    where tr.person_id = p.id and tr.status in ('open', 'voting', 'leave_pending')

    union all

    -- 6. 离职流程
    select
      'exit'::text as kind,
      '离职办理(' || x.state || ')' || coalesce('：' || w.text, '') as label,
      coalesce(wu.name, ou.name, '人事') as assignee_name,
      coalesce(w.created_at, x.created_at) as created_at,
      '/hr/exit' as route
    from hr_exit x
    left join hr_work_item w on w.object_kind = 'exit' and w.object_id = x.id and w.state = 'open'
    left join app_user wu on wu.id = w.assignee_id
    left join app_user ou on ou.id = x.owner_id
    where x.person_id = p.id and x.state not in ('completed', 'rejected', 'cancelled')

    union all

    -- 7. 其他人员记录或提醒待办
    select
      'record'::text as kind,
      '人事待办：' || w.text as label,
      coalesce(wu.name, '人事') as assignee_name,
      w.created_at,
      '/hr/people' as route
    from hr_work_item w
    join hr_record r on r.id = w.object_id
    left join app_user wu on wu.id = w.assignee_id
    where w.state = 'open' and w.object_kind in ('record', 'reminder') and r.person_id = p.id
  ) q
) pend
cross join lateral (
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'category', ev.category,
        'title', ev.title,
        'detail', ev.detail,
        'actor', ev.actor,
        'at', ev.at
      ) order by ev.at asc
    ),
    '[]'::jsonb
  ) as events
  from (
    -- 招录面试事件
    select
      'recruit'::text as category,
      '招录 · ' || e.action as title,
      case when has_perm('people.manage') then coalesce(e.note, a.direction, '') else coalesce(a.direction, '') end as detail,  -- 招录事件原始记录只给人事看，与 api.hr_event 一致
      coalesce(au.name, '系统') as actor,
      e.created_at as at
    from hr_application a
    join hr_event e on e.object_kind = 'application' and e.object_id = a.id
    left join app_user au on au.id = e.actor_id
    where a.person_id = p.id

    union all

    -- 加入推荐与建档
    select
      'admission'::text as category,
      '加入申请 · ' || admission_kind_label(adm.kind) || '（' || adm.status || '）' as title,
      coalesce(adm.decision_note, adm.direction, '') as detail,
      coalesce(du.name, ru.name, '系统') as actor,
      coalesce(adm.decided_at, adm.created_at) as at
    from admission adm
    left join app_user ru on ru.id = adm.recommender
    left join app_user du on du.id = adm.decided_by
    where adm.person_id = p.id

    union all

    -- 入职
    select
      'onboarding'::text as category,
      '入职办理 · ' || o.stage as title,
      '' as detail,
      coalesce(ou.name, '人事') as actor,
      coalesce(o.completed_at, o.created_at) as at
    from hr_onboarding o
    left join app_user ou on ou.id = o.owner_id
    where o.person_id = p.id

    union all

    -- 双选试做（仅作为统一时间线的一类记录）
    select
      'dual'::text as category,
      '双选试做 · ' || pr.name || coalesce('（' || trial_label(t.conclusion) || '）', '（进行中）') as title,
      t.task_title || coalesce('；结论说明：' || t.conclusion_note, '') as detail,
      coalesce(mu.name, '指导人') as actor,
      coalesce(t.concluded_at, t.created_at) as at
    from trial t
    join project pr on pr.id = t.project_id
    left join app_user mu on mu.id = t.mentor_id
    where p.user_id is not null and t.user_id = p.user_id

    union all

    -- 学期考核与改进目标
    select
      'assessment'::text as category,
      '学期考核 · ' || tr.term || coalesce('（' || tr.conclusion || '）', '（' || tr.status || '）') as title,
      concat_ws('；',
        nullif('改进目标：' || tr.goals, '改进目标：'),
        case when tr.goals_met is not null then '目标达成：' || case when tr.goals_met then '是' else '否' end end,
        nullif(tr.goals_note, '')
      ) as detail,
      coalesce(du.name, '考核小组') as actor,
      coalesce(tr.decided_at, tr.goals_at, tr.drafted_at, tr.created_at) as at
    from term_review tr
    left join app_user du on du.id = tr.drafted_by
    where tr.person_id = p.id

    union all

    -- 合同/双选/考核等登记记录
    select
      case r.kind when 'dual' then 'dual' when 'assessment' then 'assessment' else 'record' end as category,
      '人事记录 · ' || r.kind || '（' || r.state || '）' as title,
      coalesce(r.data->>'period', r.data->>'type', case when has_perm('people.manage') or r.kind <> 'assessment' or r.state = 'approved' then r.data->>'conclusion' end, '') as detail,  -- 未批准的评价意见不给本人看，与 api.hr_record 一致
      '人事'::text as actor,
      r.created_at as at
    from hr_record r
    where r.person_id = p.id

    union all

    -- 身份变化
    select
      'rank_change'::text as category,
      '身份变化 · ' || rank_label(rc.from_rank) || ' → ' || rank_label(rc.to_rank) as title,
      rc.basis as detail,
      coalesce(du.name, '中心负责人') as actor,
      rc.decided_at as at
    from rank_change rc
    left join app_user du on du.id = rc.decided_by
    where rc.person_id = p.id

    union all

    -- 离职
    select
      'exit'::text as category,
      '离职流程 · ' || x.kind || '（' || x.state || '）' as title,
      x.public_note as detail,
      coalesce(au.name, ou.name, '人事') as actor,
      x.created_at as at
    from hr_exit x
    left join app_user ou on ou.id = x.owner_id
    left join app_user au on au.id = x.approver_id
    where x.person_id = p.id
  ) ev
) tl
where app_role() is not null
  and p.status <> 'ignored'
  and (has_perm('hr.manage') or app_role() = 'director' or p.user_id = app_uid());

grant select on api.hr_summary to app_api;
