-- 指南：已同步（web/src/guide.tsx 的 coin-api、docs/manual/resource.md 的发放 key 说明）
create or replace view todo_src_r_unit as
-- Only funded units with no pending provisioning need manual attention.
select u.id as user_id, 'unit_key_setup'::text as kind, 'unit'::text as obj_kind, p.id as obj_id,
       format('研究单元「%s」已有 API 额度，尚未发放 key，请核对建 key 结果', p.name) as title,
       '#/resource/api'::text as link, funding.since, null::date as due
from project p
join (select project_id, min(bought_at) as since from api_grant where quota > 0 group by project_id) funding
  on funding.project_id = p.id
join app_user u on u.active and user_perm(u.id, 'secret.manage')
where p.layer = 'paper' and p.active and not p.proposed and p.kind <> 'public' and coalesce(p.unit_status, 'active') = 'active'
  and not exists (select 1 from secret s where s.owner_kind = 'unit' and s.owner_id = p.id)
  and not exists (select 1 from unit_key_off f where f.project_id = p.id)
  and not exists (select 1 from unit_key_op o where o.project_id = p.id and o.status = 'open' and o.op = 'create')
  -- The same recipient already has an actionable failure notice for this creation.
  and not exists (
    select 1 from unit_key_op o
    join todo_src_e_key_failed f on f.obj_id = o.id and f.user_id = u.id
    where o.project_id = p.id and o.op = 'create'
  )
union all
-- 停滞、应予终止：负责人登记双周表，并到联席会议说明
select p.owner_id, 'unit_stalled', 'unit', p.id,
       case unit_stall(p.id) when 'terminate' then format('研究单元「%s」停滞后又满两期，应予终止：本期把三项做齐，或在联席会议说明', p.name)
            else format('研究单元「%s」有一期没有达到「有推进」，已转为停滞：本期把双周表、Aldine 提交、专题会讨论三项做齐即恢复，并到联席会议说明', p.name) end,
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

update todo_kind set daily = '已有 API 额度、待核对建 key 结果的研究单元 {n} 个'
where kind = 'unit_key_setup';
