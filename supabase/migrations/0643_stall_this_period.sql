-- 本期登记日没登双周表的，即刻停滞（12-17 济民定「本期漏了也停滞」）
--   0642 要求上一期也没推进才即刻停滞；改为只要本期登记日已过、双周表没登，本期就算一期不满足，
--   按门槛 stall_periods（默认 1）即刻停滞，不等本期结束。本期之后登了也不算（双周表不补登），下一期三项做齐即恢复。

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
  -- 本期（新口径）登记日已过、双周表没登：本期已确定不满足，算一期（0643：不再要求上一期也没推进）
  if cur >= dual and cur >= from_d and not register_window(app_today())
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

-- 缺交通报：下个登记日（新口径的期）仍未登记的，登记日第二天即转为停滞（原写下一期结束）
do $$
declare d text := pg_get_functiondef('public.council_register_miss()'::regprocedure); x text;
begin
  x := replace(d, $q$to_char(u.r + 28, 'MM-DD')$q$,
    $q$to_char(case when u.r + 14 >= progress_dual_from() then u.r + 15 else u.r + 28 end, 'MM-DD')$q$);
  if x = d then raise exception '缺交通报没有改上'; end if;
  execute x;
end $$;
