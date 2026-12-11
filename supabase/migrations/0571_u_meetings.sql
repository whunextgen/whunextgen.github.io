-- 联动修补第三轮 u 线（二）：会议
--   1. 财务人事会议的数据区间从上一次实开的会算起：到点没开（missed）的场次不再算作上一次。
--      参数 finmeet_prev_missed（缺省 false）；要照旧把未开的也算上，改成 true。
--   2. 人事岗按人按期看出勤：api.attend_summary，近 6 期每人每期各类会签到几次、其中补登几次；
--      中心负责人和有人员维护权限（people.manage）的人可看。

insert into path_param (key, value) values ('finmeet_prev_missed', 'false'::jsonb) on conflict (key) do nothing;

create or replace function finmeet_bounds(p_session uuid)
 RETURNS TABLE(from_at timestamp with time zone, to_at timestamp with time zone, starts timestamp with time zone, prev_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with m as (select m.id, m.event_id, e.ended_at,
                    coalesce(e.started_at, m.starts_at, (m.held_on::timestamp at time zone 'Asia/Shanghai')) as at
             from meeting_session m left join attend_event e on e.id = m.event_id where m.id = p_session),
  -- 上一次：正则里实开过的（含临时开的）。到点没开的场次只在参数 finmeet_prev_missed 打开时才算
  p as (select max(x.at) as prev from m, lateral (
          select e.started_at as at from attend_event e where e.kind = 'finance' and e.started_at is not null and e.id is distinct from m.event_id
          union all
          select s.starts_at from meeting_session s where s.kind = 'finance' and s.status = 'missed' and s.id <> p_session and s.starts_at is not null
            and coalesce((select (value #>> '{}')::boolean from path_param where key = 'finmeet_prev_missed'), false)) x
        where x.at < m.at),
  t as (select least(app_now(), coalesce(m.ended_at, 'infinity')) as to_at from m)
  select coalesce(p.prev, t.to_at - make_interval(days => finmeet_param('finmeet_window_days', 7)::int)), t.to_at, m.at, p.prev from m, p, t
$function$;

-- ---------- 按人按期的出勤 ----------
create or replace view api.attend_summary as
  select u.id as user_id, u.name, d.period_start, (d.period_start + 13) as period_end,
         c.lecture, h.lecture_held, c.seminar, c.council, c.training, c.finance, c.total, c.backfilled
  from app_user u
  join lateral (select 1 from person p where p.user_id = u.id and p.status in ('active', 'offroll') limit 1) pp on true
  cross join lateral (select token_period(app_today()) - 14 * k as period_start from generate_series(0, 5) k) d
  cross join lateral (
    select count(*) filter (where e.kind = 'lecture')::int as lecture,
           count(*) filter (where e.kind = 'seminar')::int as seminar,
           count(*) filter (where e.kind = 'council')::int as council,
           count(*) filter (where e.kind = 'training')::int as training,
           count(*) filter (where e.kind = 'finance')::int as finance,
           count(*)::int as total,
           count(*) filter (where a.source = 'backfill')::int as backfilled
    from attend a join attend_event e on e.id = a.event_id
    where a.user_id = u.id and a.status = 'present' and e.held_on between d.period_start and d.period_start + 13) c
  cross join lateral (select count(*)::int as lecture_held from attend_event e where e.kind = 'lecture' and e.held_on between d.period_start and d.period_start + 13) h
  where u.active and (app_role() = 'director' or has_perm('people.manage'));
grant select on api.attend_summary to app_api;
