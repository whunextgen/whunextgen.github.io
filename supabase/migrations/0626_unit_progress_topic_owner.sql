-- 研究单元的本期推进（api.unit_progress）：所属课题的负责人也能读（12-16 改版审阅）。
-- 原来只有单元负责人、名单里的人和中心负责人；课题负责人在课题页看不到各单元的小环，进单元页也看不到「本期推进」。
-- 视图其余部分与 0621 相同，只在可见范围里加上「所属课题的负责人」。
-- 指南：已同步（web/src/guide.tsx 课题页与研究单元主页、docs/manual/member.md、docs/manual/topic-owner.md里「本期推进」的可见范围加上所属课题的负责人）
create or replace view api.unit_progress as
  with u as (
    select p.id, p.aldine_project_id, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or app_role() = 'director'
           or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null)
           or exists (select 1 from project t where t.id = p.parent_id and t.owner_id = app_uid()))
  )
  select u.id as project_id, u.per as period_start, progress_dual_from() as dual_from, c.dual, u.aldine_project_id is not null as bound,
         c.biweekly, c.commits, c.authors, c.seminars, c.discussed, c.ok,
         unit_period_ok(u.id, u.per - 14) as prev_ok, unit_stall(u.id) as stall, unit_stall_risk(u.id) as at_risk,
         (select coalesce(array_agg(distinct btrim(s.author)), '{}') from aldine_commit_seen s
           where s.unit_id = u.id and s.user_id is null and s.committed_at >= now() - interval '28 days'
             and nullif(btrim(s.author), '') is not null and btrim(s.author) not in ('Assistant', 'Claude')) as unclaimed
  from u cross join lateral unit_period_parts(u.id, u.per) c;
grant select on api.unit_progress to app_api;
