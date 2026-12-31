-- 0805 核算完成后可以单行换经费来源；两类提醒只在真能办、真没办成时才列（2026-12-31）
--   一、核算完成后，财务岗可以直接把一行改放到别的项目·科目，或拆到几处，合计须仍是核定数；不用撤回整年核算。
--       已用的那一份不能减到已用以下，照旧。改金额、加一行仍走调整申请。
--   二、「可结清」只列现在就能结清的卡；还有支出没办完、结余没有去处的不列。条件齐了，正则照旧自动提交。
--   三、「新建 key 没有办成」：这个研究单元后来已经有 key 的，不再列。
-- 指南：已同步（docs/manual/finance.md）
do $do$
declare d text := pg_get_functiondef('place_lines(integer,jsonb)'::regprocedure); x text;
  a text := $x$and x.topup_since is null then raise exception '「%」已核算完成，请先撤回核算再改；只改金额或加一行的，提交调整申请', x.topic; end if;$x$;
begin
  if position('合计须仍是核定数' in d) > 0 then return; end if;
  x := replace(d, a, $x$and x.topup_since is null
       and (select coalesce(sum(round((e->>'amount')::numeric, 2)), 0) from jsonb_array_elements(p_parts) e where (e->>'line_id')::uuid = x.id and (e->>'amount') is not null) <> round(x.fixed, 2) then
      raise exception '「%」已核算完成：可以换项目·科目或拆开放，合计须仍是核定数 %；改金额或加一行的，提交调整申请', x.purpose, x.fixed; end if;$x$);
  if x = d then raise exception '0805：place_lines 找不到要改的地方'; end if;
  execute x;
end $do$;

do $do$
declare v text := rtrim(rtrim(pg_get_viewdef('public.todo_src_a_settle'::regclass)), ';');
begin
  if position('card_settle_missing' in v) > 0 then return; end if;
  execute 'create or replace view public.todo_src_a_settle as ' || v || ' and cardinality(public.card_settle_missing(c.id)) = 0 and public.card_settle_nowhere(c.id) is null';
end $do$;

do $do$
declare v text := rtrim(rtrim(pg_get_viewdef('public.todo_src_e_key_failed'::regclass)), ';');
begin
  if position('secret s' in v) > 0 then return; end if;
  execute 'create or replace view public.todo_src_e_key_failed as ' || v || $x$ and not (o.op = 'create' and exists (select 1 from public.secret s where s.owner_kind = 'unit' and s.owner_id = o.project_id))$x$;
end $do$;
