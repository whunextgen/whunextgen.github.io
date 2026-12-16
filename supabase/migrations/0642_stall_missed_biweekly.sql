-- 研究单元停滞：本期双周表漏登的，不等本期结束（12-17 定）
--   一、三项推进的起算期由规则参数 progress_dual_from 决定（线上改为 2026-12-07 一期，按数据改，不在本迁移里）。
--   二、本期登记日已过、双周表没登的，本期已确定不满足（双周表不补登）。上一期也没推进的，即刻停滞，
--       不等本期结束；只漏了本期的，照旧到本期结束才算停滞。
--   三、研究目录 api.research_unit 末尾加 stall（与兑换拦截、unit_pause_sync 同一个 unit_stall），
--       研究页、研究汇总、课题页的「停滞」标签改看它，不再看连续两期没登双周表。

create or replace function unit_stall(p_project uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare cur date := token_period(app_today()); dual date := progress_dual_from();
  from_d date := greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project));
  thr int := greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1)); d date; run date[] := '{}'; i int; s int; need int;
begin
  if cur >= dual and cur >= from_d and unit_period_ok(p_project, cur) then return 'active'; end if;
  d := cur - 14;
  while d >= from_d and coalesce(array_length(run, 1), 0) < 8 loop
    if unit_period_ok(p_project, d) then exit; end if;
    run := d || run;          -- 最早的在前
    d := d - 14;
  end loop;
  -- 本期（新口径）登记日已过、双周表没登：本期已确定不满足；接在上一期的不满足后面一起数
  if coalesce(array_length(run, 1), 0) > 0 and cur >= dual and cur >= from_d and not register_window(app_today())
     and not exists (select 1 from biweekly_report b where b.project_id = p_project and b.period_start = cur) then
    run := run || cur;
  end if;
  for i in 1 .. coalesce(array_length(run, 1), 0) loop
    need := case when run[i] >= dual then thr else 2 end;
    if i >= need then s := i; exit; end if;
  end loop;
  if s is null then return 'active'; end if;
  return case when array_length(run, 1) - s >= 2 then 'terminate' else 'stalled' end;
end $$;

create or replace view api.research_unit as
select p.id, p.code, p.name,
       p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
       p.owner_id, u.name as owner_name,
       p.unit_status, p.recruiting, p.aldine_main,
       token_period(app_today()) as period_start,
       s.id as snapshot_id, (s.id is not null) as snapshot_in,
       coalesce(b.filled, false) as biweekly_in, b.missed as biweekly_missed,
       m.venue as milestone_venue, m.cycle as milestone_cycle, m.status as milestone_status, m.relation as milestone_relation,
       (p.owner_id = app_uid() or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null)) as mine,
       m.kind as milestone_kind, m.on_date as milestone_on,
       case when p.active and not p.proposed and p.unit_status = 'active' then unit_stall(p.id) else 'active' end as stall
  from project p
  left join project t on t.id = p.parent_id
  left join app_user u on u.id = p.owner_id
  left join lateral (select x.id from snapshot x where x.project_id = p.id and x.person_id is null and x.period_start = token_period(app_today())
                     order by x.seq desc limit 1) s on true
  left join api.biweekly_status b on b.project_id = p.id
  left join lateral (select x.venue, x.cycle, x.relation, x.kind, x.on_date,
                            case when x.kind in ('submit', 'review') then y.status
                                 when x.kind = 'reject' then case when x.desk then 'desk_reject' else 'rejected' end
                                 else case x.kind when 'accept' then 'accepted' when 'publish' then 'published' when 'withdraw' then 'withdrawn' else x.kind end end as status
                       from milestone x left join submission y on y.id = x.submission_id
                      where x.project_id = p.id and x.relation = 'self'
                      order by coalesce(x.on_date, y.submitted_on, x.cycle, (x.created_at at time zone 'Asia/Shanghai')::date) desc, milestone_kind_ord(x.kind) desc, x.created_at desc limit 1) m on true
 where p.layer = 'paper' and app_role() is not null
   and (p.active or has_perm('budget.setup') or p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null));

grant select on api.research_unit to app_api;
