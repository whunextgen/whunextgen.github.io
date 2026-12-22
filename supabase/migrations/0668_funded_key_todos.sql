-- 指南：已同步（web/src/guide.tsx 的 coin-api、docs/manual/resource.md 的发放 key 说明）
-- Preserve the live stalled-unit and biweekly branches, including newer policy wording.
do $migration$
declare
  original text := pg_get_viewdef('todo_src_r_unit'::regclass, true);
  boundary integer := strpos(original, 'UNION ALL');
begin
  if boundary = 0 or strpos(left(original, boundary), '''unit_key_setup''') = 0
     or strpos(substr(original, boundary), '''unit_stalled''') = 0
     or strpos(substr(original, boundary), '''biweekly_task_failed''') = 0
     or strpos(substr(original, boundary), '''unit_key_setup''') <> 0 then
    raise exception 'Unexpected todo_src_r_unit layout';
  end if;
  execute $view$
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
$view$ || substr(original, boundary);
end
$migration$;

update todo_kind set daily = '已有 API 额度、待核对建 key 结果的研究单元 {n} 个'
where kind = 'unit_key_setup';
