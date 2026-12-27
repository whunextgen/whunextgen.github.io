-- 0758 财务人事会议的议程算得快一些（2026-12-27）：api.finmeet 每场会议都算一遍议程，里面对每条助理事项、每条预算行各调几次函数。
--   一、助理事项的到期时间一条只算一次，参数整批取一次（原来一条要重算五遍）
--   二、年度预算两处按行判断是不是算力、设备，改成先取科目再对
--   三、议程用到的几个函数由 sql 改为 plpgsql，在连接里记住执行计划（同 0750），门槛天数一次查询只取一次
--   四、待办里找办理人：原来对每个账号各判断一次权限，改为用 f_perm_holders 一次取出有这项权限的在用账号
-- 只改算法：内容、次序、权限都不变（test/finance-views-batch.test.mjs 逐字核对）。可重跑
-- 指南：不涉及
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0758：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- 一。到期时间的算法同 assist_due、assist_hours_for（单条的仍用那两个；改规矩时两处一起改）
create or replace function assist_rows() returns table(id uuid, issue integer, title text, url text, login text, user_id uuid, started_at timestamptz, due_at timestamptz, finished_at timestamptz,
  finish_kind text, paused boolean, on_time boolean, overdue_days numeric, hours_left numeric, period_start date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare at_ timestamptz := app_now();
begin
  return query
  select r.id, r.issue, r.title, r.url, r.login, r.user_id, r.started_at, r.due, r.finished_at, r.finish_kind, r.paused_since is not null,
         case when r.finished_at is not null then r.finished_at <= r.due end,
         case when r.finished_at is null and at_ > r.due then round(extract(epoch from at_ - r.due) / 86400, 2) else 0 end,
         case when r.finished_at is null and at_ <= r.due then round(extract(epoch from r.due - at_) / 3600, 2) end,
         token_period((r.due at time zone 'Asia/Shanghai')::date)
  from (
    select i.id, i.issue, g.title, g.url, i.login, a.user_id, i.started_at, i.finished_at, i.finish_kind, i.paused_since,
      i.started_at + make_interval(hours => (case when coalesce(g.created_at, (select min(f.created_at) from feedback f where f.issue_number = i.issue)) < (select assist_backlog_before())
                                                  then (select assist_param('assist_backlog_hours', 168)) else (select assist_param('assist_hours', 48)) end)::int)
        + make_interval(secs => i.paused_sec + coalesce(extract(epoch from (coalesce(i.finished_at, at_) - i.paused_since)), 0)) as due
    from assist_item i join gh_issue g on g.number = i.issue
    join github_account a on lower(a.login) = lower(i.login) and a.confirmed_at is not null and a.active
    where i.ended is null and i.started_at >= (select assist_from())
    offset 0) r;   -- offset 0：到期时间在里层算好，外层用几次都不重算
end $$;

-- 最近结束的一期，一次取出期和两个数
select pg_temp.fn_sub('finmeet_hr(timestamptz,timestamptz)', $x$  select max(period_start) into per from assist_periods() where ended;
  select sum(due_n), sum(ontime_n) into due, ontime from assist_periods() where ended and period_start = per;$x$,
$x$  select z.period_start, sum(z.due_n), sum(z.ontime_n) into per, due, ontime from assist_periods() z where z.ended group by z.period_start order by z.period_start desc limit 1;$x$);

-- 二
select pg_temp.fn_sub('finmeet_budget(date)', $x$napi int; nproj int; nreg int; ncl int; scl numeric; np int; nd int; ln text;$x$,
$x$napi int; nproj int; nreg int; ncl int; scl numeric; np int; nd int; ln text;
  coins uuid[] := array(select id from budget_category where coin); assets uuid[] := array(select id from budget_category where asset);$x$);
select pg_temp.fn_sub('finmeet_budget(date)', $x$not line_is_coin(v.id)$x$, $x$not v.category_id = any(coins)$x$);
select pg_temp.fn_sub('finmeet_budget(date)', $x$and not equipment_plan_ok(v.id)$x$, $x$and v.category_id = any(assets) and not exists (select 1 from budget_line_item bi where bi.line_id = v.id)$x$);
select pg_temp.fn_sub('finmeet_budget(date)', $x$and line_is_coin(l.id)$x$, $x$and l.category_id = any(coins)$x$);

-- 三
do $do$
declare r record; body text;
begin
  for r in
    select p.oid, p.proname, p.prosrc, pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as res, p.proretset
    from pg_proc p join pg_language l on l.oid = p.prolang
    where p.pronamespace = 'public'::regnamespace and l.lanname = 'sql' and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public']
      and p.proname in ('finmeet_param', 'finmeet_auto', 'finmeet_auto_more', 'finmeet_review', 'finmeet_bounds', 'assist_periods')
  loop
    body := rtrim(r.prosrc, E'; \n');
    -- 门槛天数一次查询里只取一次，不再每行取
    if r.proname in ('finmeet_auto', 'finmeet_auto_more') then body := regexp_replace(body, $x$finmeet_param\(('[a-z_]+'), (\d+)\)$x$, '(select finmeet_param(\1, \2))', 'g'); end if;
    execute format(E'create or replace function public.%I(%s) returns %s language plpgsql stable security definer set search_path = public as %L',
      r.proname, r.args, r.res, E'\n#variable_conflict use_column\nbegin\n' || case when r.proretset then 'return query ' || body || ';' else 'return (' || body || E'\n);' end || E'\nend ');
  end loop;
end $do$;

-- 四。f_perm_holders 与逐个 user_perm(人, 权限) 同一算法（在用账号、角色带的或不限课题的授权）
select pg_temp.fn_sub('hr_default_handler(text)', $x$where u.active and user_perm(u.id, p_perm)$x$, $x$where u.id in (select f_perm_holders(p_perm))$x$);
select pg_temp.fn_sub('budget_issue_holders()', $x$select u.id, u.name, user_perm(u.id, 'budget.approve') boss from app_user u where u.active and user_perm(u.id, 'budget.issue')$x$,
  $x$select u.id, u.name, u.id in (select f_perm_holders('budget.approve')) boss from app_user u where u.id in (select f_perm_holders('budget.issue'))$x$);
