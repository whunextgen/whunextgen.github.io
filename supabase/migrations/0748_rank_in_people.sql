-- 0748 级别在「人员」里也能认定（2026-12-24）
--   原来只有「成长主线」里有入口，人员页和 people_actions 都没有，在人员里找不到。办理仍是 set_rank，只有中心负责人能办，规矩不变。
-- 指南：不涉及

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0748：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
select pg_temp.fn_sub('people_actions(text,uuid)', $x$      || people_act('move_member', '调到别的研究单元', dr,$x$, $x$      || people_act('set_rank', '认定级别', dr, '级别由中心负责人认定', st in ('onboarding','active','offroll'), lb, jsonb_build_array(idp, people_arg('p_rank', 'text', true, 'intern、assistant、researcher、rising_star、pi、director，不能和现在的相同'), people_arg('p_basis', 'text', true, '认定的依据，不超过 300 字；会记入级别变动并通知本人')))
      || people_act('move_member', '调到别的研究单元', dr,$x$);
