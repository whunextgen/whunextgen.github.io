-- 0806 核算时只能放到已列入年度总预算的项目，且不超过本年度可用（2026-12-31）
--   此前只在页面上提示「本年度没有列入」「超出」，照样能存。现在保存时拦：
--   一、保存后哪个项目的已放合计比保存前多了，就不能超过它在 01 方案里的数；没列入的按 0 算。
--   二、已经超出的，减少或不变照常能存，可以分几次挪走。
--   三、预算行和 API 充值行一起存的（place_edit），两样都放好再查一遍，中途不查。
--   四、这一年度 01 方案一个项目都没列的，没有可比的数，不查。
--   中心负责人批准的超预算支出、卡结转、学校下达挂卡不是核算时放预算，不在此列。
-- 指南：已同步（docs/manual/finance.md）
create or replace function fund_placed(p_year int) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(fp, amt), '{}'::jsonb) from (
    select fp, sum(amount) as amt from (
      select a.fund_project_id as fp, a.amount from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id where b.year = p_year
      union all select fund_project_id, amount from budget_api_place where year = p_year) u
    where fp is not null group by fp) s
$$;
create or replace function place_fits(p_year int, p_was jsonb) returns void language plpgsql stable security definer set search_path = public as $$
declare x record;
begin
  if coalesce(current_setting('clain.place_batch', true), '') = '1' then return; end if;
  if not exists (select 1 from budget_source where year = p_year) then return; end if;
  for x in select f.name, s.amount as src, n.value::numeric as now
           from jsonb_each_text(fund_placed(p_year)) n join fund_project f on f.id = n.key::uuid
           left join budget_source s on s.year = p_year and s.fund_project_id = f.id
           where n.value::numeric > coalesce((p_was ->> n.key)::numeric, 0) + 0.005 and n.value::numeric > coalesce(s.amount, 0) + 0.005
           order by f.name loop
    if x.src is null then raise exception '「%」没有列入 % 年度总预算，不能往上放。请改放到已列入的项目', x.name, p_year; end if;
    raise exception '「%」本年度可用 %，这样放合计 %，超出 %。请改放到还有余额的项目', x.name, x.src, x.now, x.now - x.src;
  end loop;
end $$;
revoke all on function fund_placed(int), place_fits(int, jsonb) from public;

do $do$
declare f text; d text; x text; y text;
begin
  foreach f in array array['place_lines(integer,jsonb)', 'place_api_rows(integer,jsonb)', 'auto_allocate(integer)', 'allocate_line(uuid,jsonb)', 'place_edit(integer,jsonb,jsonb,jsonb,jsonb)'] loop
    d := pg_get_functiondef(f::regprocedure);
    continue when position('place_fits' in d) > 0;
    y := case when f like 'allocate_line%' then 'l.year' else 'p_year' end;
    x := regexp_replace(d, E'\ndeclare ', E'\ndeclare place_was jsonb; ');
    if f like 'place_edit%' then
      x := replace(x, E'  perform lock_year(p_year);\n', E'  perform lock_year(p_year);\n  place_was := fund_placed(p_year);\n  perform set_config(''clain.place_batch'', ''1'', true);\n');
      x := replace(x, E'  return n;\nend', E'  perform set_config(''clain.place_batch'', '''', true);\n  perform place_fits(p_year, place_was);\n  return n;\nend');
    else
      x := replace(x, format(E'  y := lock_year(%s);\n', y), format(E'  y := lock_year(%s);\n  place_was := fund_placed(%s);\n', y, y));
      x := regexp_replace(x, E'\n(  return (n|done);\n)?end \\$function\\$', format(E'\n  perform place_fits(%s, place_was);\n\\1end $function$', y));
    end if;
    if position('place_was := fund_placed' in x) = 0 or position('perform place_fits' in x) = 0 or position('declare place_was' in x) = 0 then raise exception '0806：% 找不到要改的地方', f; end if;
    execute x;
  end loop;
end $do$;
