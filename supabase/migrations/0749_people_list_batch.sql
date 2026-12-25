-- 0749 人员名单整批查（2026-12-25）：people_list 原来对每个人各调一次 person_units、person_at、has_perm，人越多越慢；改成各查一次再按人对上。
-- 返回的内容、权限和筛选都不变（test/people-list-batch.test.mjs 逐字核对）。
-- 指南：不涉及
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0749：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

select pg_temp.fn_sub('people_list(jsonb)', $x$tot int; cnt jsonb; k text;$x$, $x$tot int; cnt jsonb; k text; mng boolean := has_perm('people.manage'); d0 date := app_today();$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$with base as ($x$, $x$with orgs as materialized (
    select o.org, campus_of(o.org) as campus from (select distinct org from person_school where voided_at is null) o
  ), inunit as (
    select p.id as pid, u.id as uid from project u join person p on p.user_id = u.owner_id
    union select m.person_id, m.project_id from project_member m where m.left_on is null and m.person_id is not null
  ), uns as materialized (
    select i.pid, jsonb_agg(jsonb_build_object('id', u.id, 'code', u.code, 'name', u.name, 'topic', t.name, 'topic_id', u.parent_id, 'owner', coalesce(u.owner_id = p.user_id, false), 'member', m.id is not null, 'joined_on', m.joined_on) order by u.code) as units
    from inunit i join person p on p.id = i.pid join project u on u.id = i.uid left join project t on t.id = u.parent_id left join project_member m on m.project_id = u.id and m.person_id = i.pid and m.left_on is null
    where u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public' group by i.pid
  ), base as ($x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$person_units(p.id, p.user_id) as units, a.now, case when has_perm('people.manage') then person_missing(p, a.now) end as missing from person p left join app_user u on u.id = p.user_id cross join lateral (select to_jsonb(z) as now from person_at(p.id, app_today()) z) a$x$,
  $x$coalesce(un.units, '[]') as units, a.now, case when mng then person_missing(p, a.now) end as missing from person p left join app_user u on u.id = p.user_id left join uns un on un.pid = p.id
      -- 与 person_at(人, 今天) 同一算法。原来的写法留在下一行：0726 重跑时靠它认出已经改过
      /* person_units(p.id, p.user_id) as units, a.now, case when has_perm('people.manage') then person_missing(p, a.now) end as missing from person p left join app_user u on u.id = p.user_id cross join lateral (select to_jsonb(z) as now from person_at(p.id, app_today()) z) a */
      left join person_school s on s.person_id = p.id and s.voided_at is null and coalesce(s.start_on <= d0, true) and coalesce(s.end_on >= d0, true)
      left join orgs og on og.org = s.org
      left join person_mode md on md.person_id = p.id and md.voided_at is null and coalesce(md.start_on <= d0, true) and coalesce(md.end_on >= d0, true)
      left join person_term tm on tm.person_id = p.id and tm.voided_at is null and coalesce(tm.start_on <= d0, true) and coalesce(tm.end_on >= d0, true)
      left join person_rank rk on rk.person_id = p.id and rk.voided_at is null and coalesce(rk.start_on <= d0, true) and coalesce(rk.end_on >= d0, true)
      cross join lateral (select jsonb_build_object('org', s.org, 'dept', s.dept, 'role', s.role, 'mentor', s.mentor, 'campus', og.campus, 'mode', md.mode, 'city', md.city, 'tz', md.tz, 'load', md.load,
        'roster', case when p.status in ('active','offroll') then case p.status when 'offroll' then 'off' else 'on' end else tm.roster end, 'visiting', tm.visiting,
        'rank', coalesce(rk.rank, case when p.status in ('onboarding','active','offroll') then p.rank end)) as now) a$x$);
