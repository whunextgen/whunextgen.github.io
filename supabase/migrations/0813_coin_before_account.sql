-- 算力预算提交即可兑换名义币，不等核算完成
--   算力行不逐行放到项目·科目，API 由财务岗按季度统一充值，所以能不能兑只看全中心本季度的总额（池子）。
--   预算照旧可以打回：驳回、撤回以后这一行不能再兑，已经兑走的照常有效，仍记在这一行上；
--   因此兑过的行不能删、不能换成别的科目，也不能减到已兑换的数以下。
--   别的科目不变：核算完成以后才能支出（line_live 不动）。
-- 指南：已同步（课题的钱、代币两处，财务手册第 04 步）

-- 这一行现在为什么不能兑；能兑返回空
create or replace function coin_line_block(p_line uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when y.stage = 'closed' then format('%s 年度已决算，不能再兑换', b.year)
    when y.stage not in ('fixed', 'issued') then format('%s 年度预算还在申报和评定，评定完成后才能兑换', b.year)
    when b.status <> 'submitted' then '这个课题的预算还没有提交，提交后就能兑换'
    when l.rejected_at is not null then '这一行已被财务岗驳回，调整并审核通过后才能再兑；已经兑换的照常可用'
    when l.school_hold is not null then '这一行已暂停提新支出，重新放好以后才能再兑；已经兑换的照常可用'
    when coalesce(l.fixed, 0) <= 0 then '这一行没有核定数，不能兑换' end
  from project_budget_line l join project_budget b on b.id = l.budget_id join budget_year y on y.year = b.year where l.id = p_line
$$;
revoke all on function coin_line_block(uuid) from public;

do $$
declare d text; o text := $a$  if not line_live(p_line) or coalesce(pl.fixed, 0) <= 0 then raise exception '这一行预算尚未下达，不能兑换'; end if;$a$;
  n text := $a$  if coin_line_block(p_line) is not null then raise exception '%', coin_line_block(p_line); end if;$a$;
begin
  d := pg_get_functiondef('public.exchange_budget(uuid, uuid, numeric)'::regprocedure);
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception '0813：exchange_budget 里没有要换的那一句'; end if;
  execute replace(d, o, n);
end $$;

-- 兑过的行：不能删、不能换成不能兑的科目、不能减到已兑换的数以下。各条改预算的路都经这张表，守在这里
create or replace function trg_coin_line_keep() returns trigger language plpgsql security definer set search_path = public as $$
declare x numeric;
begin
  select coalesce(sum(amount), 0) into x from budget_coin_exchange where line_id = old.id;
  if x <= 0 then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then raise exception '「%」已兑换 % 元名义币，不能删掉；可以减到 % 元', old.purpose, x, x; end if;
  if new.category_id is distinct from old.category_id and not exists (select 1 from budget_category where id = new.category_id and coin) then
    raise exception '「%」已兑换 % 元名义币，不能换成别的科目', old.purpose, x;
  end if;
  if (new.fixed is distinct from old.fixed and new.fixed < x)
     or ((new.q1, new.q2, new.q3, new.q4) is distinct from (old.q1, old.q2, old.q3, old.q4) and new.q1 + new.q2 + new.q3 + new.q4 < x) then
    raise exception '「%」已兑换 % 元名义币，不能减到这个数以下', old.purpose, x;
  end if;
  return new;
end $$;
revoke all on function trg_coin_line_keep() from public;
drop trigger if exists coin_line_keep on project_budget_line;
create trigger coin_line_keep before update or delete on project_budget_line for each row execute function trg_coin_line_keep();
