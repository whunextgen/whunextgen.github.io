-- 0664 停滞起算期（中心负责人 2026-12-22 定：12-07 那期放过，本期重新来过）
--   新增规则参数 stall_from：这一期以前的各期不再计入停滞，只从这一期（含）起看。
--   空值 = 不限制，行为与原来相同。unit_stall、unit_stall_risk 的起算日 from_d 取 daily_from、biweekly_from、stall_from 三者最晚的。
-- 指南：不涉及（起算期是规则参数，在「设置 › 规则参数」里有说明）

insert into path_param (key, value) values ('stall_from', 'null') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('stall_from', '起始日期', '研究单元停滞起算', 'date', null, null, false, 'null',
   '设了日期，停滞只从这一期（含）起判，之前各期不计；空着不限制', 57)
on conflict (key) do nothing;

create or replace function stall_from() returns date language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::date from path_param where key = 'stall_from'), date '-infinity')
$$;

do $$
declare f text; d text; x text;
begin
  foreach f in array array['public.unit_stall(uuid)', 'public.unit_stall_risk(uuid)'] loop
    d := pg_get_functiondef(f::regprocedure);
    x := replace(d, 'biweekly_from(p_project));', 'biweekly_from(p_project), stall_from());');
    if x = d then raise exception '% 没有改上', f; end if;
    execute x;
  end loop;
end $$;
