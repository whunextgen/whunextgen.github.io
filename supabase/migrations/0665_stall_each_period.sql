-- 0665 每一期独立判断停滞（中心负责人 2026-12-22 定）
--   一、一期停没停滞只看这一期：登记日过了没登双周表的，当期即停滞；期末三项（双周表、Aldine 提交、专题会讨论）没做齐的，
--       那一期记为停滞、过问一次。上一期停滞不带进下一期，新一期从正常开始，兑换、GPU 和 API 随之恢复。
--   二、连续停滞的期数照旧累计：满 stall_periods + 2 期（默认 3 期）列终止议题；本期三项做齐即中断。
--   三、过问的是某一期的停滞，下一期登了双周表也不撤（登记日后补登本期的照旧撤）；终止议题照旧在恢复登记时撤下。
--   progress_dual_from 以前的各期照旧口径，不计入连续期数。
-- 指南：已同步（web/src/guide.tsx、docs/manual 的 unit-owner、assistant、member 三册）

-- 期末记过没有（与登记日漏登的那一次分开：一期只会有其中一次）
alter table stall_notice add column if not exists ended_at timestamptz;

create or replace function unit_stall_since(p_project uuid) returns date language sql stable security definer set search_path = public as $$
  select greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project), stall_from())
$$;

-- 到 p_to 一期为止，连续几期没有推进（只数新口径的期）
create or replace function unit_stall_run(p_project uuid, p_to date) returns int
language plpgsql stable security definer set search_path = public as $$
declare k int := 0; d date := p_to; lo date := greatest(unit_stall_since(p_project), progress_dual_from());
begin
  while d >= lo and k < 8 loop
    if unit_period_ok(p_project, d) then exit; end if;
    k := k + 1; d := d - 14;
  end loop;
  return k;
end $$;
revoke execute on function unit_stall_since(uuid), unit_stall_run(uuid, date) from public;

create or replace function unit_stall(p_project uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare cur date := token_period(app_today()); from_d date := unit_stall_since(p_project); k int := 0; d date; missed boolean;
  thr int := greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1));
begin
  if cur < progress_dual_from() then          -- 旧口径：连续 2 期停滞、4 期终止
    d := cur - 14;
    while d >= from_d and k < 8 loop
      if unit_period_ok(p_project, d) then exit; end if;
      k := k + 1; d := d - 14;
    end loop;
    return case when k >= 4 then 'terminate' when k >= 2 then 'stalled' else 'active' end;
  end if;
  if cur < from_d or unit_period_ok(p_project, cur) then return 'active'; end if;
  missed := not register_window(app_today())
    and not exists (select 1 from biweekly_report b where b.project_id = p_project and b.period_start = cur);
  k := unit_stall_run(p_project, cur - 14) + case when missed then 1 else 0 end;
  if k >= thr + 2 then return 'terminate'; end if;
  return case when missed and k >= thr then 'stalled' else 'active' end;
end $$;

-- 登记双周表：终止议题照旧撤下；过问只在旧口径、或登记日后补登本期（漏登的原因没有了）时撤
create or replace function trg_stall_resume() returns trigger language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  for x in select id from motion where ref_id = new.project_id and status in ('proposed','seconded')
             and ((ref_kind = 'unit_stall' and (new.period_start < progress_dual_from()
                    or (new.period_start = token_period(app_today()) and not register_window(app_today())))) or (ref_kind = 'project_end' and ref_code = 'stall')) loop
    perform motion_withdraw(x, '研究单元已恢复登记双周表');
  end loop;
  return new;
end $$;

-- 每天的检查：先补记刚结束的一期（登了双周表、但三项没做齐的），再看本期
do $$
declare d text; x text; v text; r record;
begin
  d := pg_get_functiondef('public.unit_stall_tick()'::regprocedure);
  x := replace(d, E'    st := unit_stall(r.id);\n',
$q$    if per - 14 >= greatest(progress_dual_from(), unit_stall_since(r.id))
       and exists (select 1 from biweekly_report b where b.project_id = r.id and b.period_start = per - 14)
       and unit_stall_run(r.id, per - 14) >= greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1)) then
      insert into stall_notice (project_id, period_start, status, ended_at) values (r.id, per - 14, 'stalled', now())
        on conflict (project_id, period_start) do update set ended_at = now() where stall_notice.ended_at is null;
      if found then
        perform stall_motions(r.id, 'stalled');
        perform notify_sys(r.owner_id, format('研究单元「%s」%s 一期没有达到「有推进」（双周表、Aldine 提交、专题会讨论三项），这一期记为停滞，负责人须到联席会议说明。新一期重新判断，兑换、GPU 和 API 不受影响', r.name, to_char(per - 14, 'MM-DD')));
        n := n + 1;
      end if;
    end if;
    st := unit_stall(r.id);
$q$);
  if x = d then raise exception '停滞检查没有改上'; end if;
  d := x;
  x := replace(replace(d, '停滞后又满两期仍未恢复，按规定', '连续停滞已满规定期数，按规定'), '停滞后又满两期仍未恢复', '连续停滞已满规定期数');
  if x = d then raise exception '终止的说法没有改上'; end if;
  execute x;

  d := pg_get_functiondef('public.stall_motions(uuid, text)'::regprocedure);
  x := replace(replace(replace(d, '过问不表决；恢复前每一场联席会议都列一份过问；停滞后又满两期仍未恢复的，按规定转为终止议题。',
      '过问不表决；每一期单独判断，停滞不带到下一期；连续停滞满规定期数（默认 3 期）的，按规定转为终止议题。'),
    '停滞后又满两期仍未恢复「有推进」', '连续几期没有达到「有推进」，已满规定期数'),
    '已转为停滞。一期须', '这一期停滞。一期须');
  if x = d or x like '%停滞后又满两期%' then raise exception '议题的说法没有改上'; end if;
  execute x;

  d := pg_get_viewdef('todo_src_r_unit'::regclass);
  x := replace(replace(d, '研究单元「%s」停滞后又满两期，应予终止：', '研究单元「%s」连续停滞已满规定期数，应予终止：'),
    '已转为停滞：本期把双周表、Aldine 提交、专题会讨论三项做齐即恢复，并到联席会议说明', '本期停滞：请到联席会议说明，下一期登记日登双周表，重新判断');
  if x = d or x like '%做齐即恢复%' then raise exception '停滞待办的说法没有改上'; end if;
  execute 'create or replace view todo_src_r_unit as ' || x;

  d := pg_get_functiondef('public.unit_pause_sync()'::regprocedure);
  x := replace(replace(d, '本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即自动恢复。', '下一期开始自动恢复；连续停滞已列终止议题的，须本期三项推进（双周表、Aldine 提交、专题会讨论）做齐才恢复。'),
    '已恢复有推进：', '不再停滞：');
  if x = d or x like '%已恢复有推进%' then raise exception '暂停私信的说法没有改上'; end if;
  execute x;

  for r in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('buy_compute', 'buy_compute_real', 'buy_api_quota', 'buy_api_quota_real') loop
    d := pg_get_functiondef(r.oid);
    x := replace(d, '本期三项推进（双周表、Aldine 提交、专题会讨论）做齐即恢复', '下一期开始恢复；连续停滞已列终止议题的，须本期三项推进（双周表、Aldine 提交、专题会讨论）做齐');
    if x = d then raise exception '兑换的说法没有改上'; end if;
    execute x;
  end loop;

  -- 缺交通报：那一期没登双周表、已按停滞过问的，新一期的登记日当天也不再列
  d := pg_get_functiondef('public.council_register_miss()'::regprocedure);
  x := replace(d, $q$unit_stall(w.id) = 'active'$q$, $q$unit_stall(w.id) = 'active'
    and not (w.no_report and w.r >= greatest(progress_dual_from(), unit_stall_since(w.id)) and unit_stall_run(w.id, w.r) >= greatest(1, coalesce((c_param('stall_periods', '1') #>> '{}')::int, 1)))$q$);
  if x = d then raise exception '缺交通报没有改上'; end if;
  execute x;
end $$;
