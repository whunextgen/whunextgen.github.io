-- 0308 年度预算八步与中心年度（中心负责人 2026-12-09 定）
--   一、年度预算由六步改成八步：01 方案、02 申档、03 评定、04 核算、05 申请、06 下达、07 执行、08 复盘（页面在 web，数据库流程不动）。
--       按课题「审核下达」改叫「核算完成」、「撤销下达」改叫「撤回核算」；年度「整体下达」改叫「登记学校已下达」。函数照旧是
--       issue_topic / unissue_topic / advance_budget_year('issue')，project_budget.issued_at 不动，这里只改成员、财务岗看得到的话。
--   二、预算年度和预算行的季度跟中心季度走：Y 年度从 (Y-1)-11-01 到 Y-10-31；第1季度 11–1 月、第2季度 2–4 月、第3季度 5–7 月、第4季度 8–10 月
--       （与 0178 center_quarter、0181 coin_fy / coin_fq 一致）。从 2027 年度起按中心年度；2026 年度及以前的年度照原来按自然年，
--       已有的预算行、分配、入账一行不动，也不在年度之间挪。已有 2027 年度预算行的 q1..q4 照原数。
--   各函数都取当前定义（pg_get_functiondef）只换下面列出的几处，没换上即报错。

-- ---------- 预算年度的起止和季度 ----------
create or replace function budget_year_start(p_year int) returns date language sql immutable as $$
  select case when p_year >= 2027 then make_date(p_year - 1, 11, 1) else make_date(p_year, 1, 1) end
$$;
create or replace function budget_year_end(p_year int) returns date language sql immutable as $$
  select case when p_year >= 2027 then make_date(p_year, 10, 31) else make_date(p_year, 12, 31) end
$$;
-- p_year 年度的预算行，d 这天记在第几季度：2027 年度起按中心季度，之前按自然季度
create or replace function budget_q(p_year int, d date) returns int language sql immutable as $$
  select case when p_year >= 2027 then coin_fq(d) else extract(quarter from d)::int end
$$;
grant execute on function budget_year_start(int), budget_year_end(int), budget_q(int, date) to app_api;

-- ---------- 预算行执行：按季度的已入账（a1..a4）按预算行所属年度的季度算 ----------
create or replace view v_line as
  select l.id, b.year, b.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4, l.fixed,
         coalesce((select sum(amount) from budget_allocation a where a.line_id = l.id), 0) as allocated,
         coalesce(u.used, 0) as used, coalesce(u.actual, 0) as actual, coalesce(u.pending, 0) as pending,
         coalesce(u.a1, 0) as a1, coalesce(u.a2, 0) as a2, coalesce(u.a3, 0) as a3, coalesce(u.a4, 0) as a4
  from project_budget_line l join project_budget b on b.id = l.budget_id
  left join (
    select x.line_id, sum(x.amt) as used, sum(x.amt) filter (where x.posted) as actual, sum(x.amt) filter (where x.pending) as pending,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 1) as a1,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 2) as a2,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 3) as a3,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 4) as a4
    from v_line_use x join project_budget_line xl on xl.id = x.line_id join project_budget xb on xb.id = xl.budget_id
    group by 1
  ) u on u.line_id = l.id
  where b.status = 'submitted';

-- ---------- 逐个函数换几处 ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    -- 二、日期：年度预算在当年度可用（原来是 b.year = 自然年）
    (1,  'public.line_live(uuid)', $a$b.year = extract(year from app_today())$a$, $a$app_today() between budget_year_start(b.year) and budget_year_end(b.year)$a$),
    -- 分到经费卡：卡的有效期须与预算年度有交集
    (2,  'public.allocate_line(uuid, jsonb)', $a$x.start_date > make_date(l.year, 12, 31) or x.cutoff_date < make_date(l.year, 1, 1)$a$, $a$x.start_date > budget_year_end(l.year) or x.cutoff_date < budget_year_start(l.year)$a$),
    (3,  'public.allocate_line(uuid, jsonb)', $a$'% 的有效期不在 % 年内'$a$, $a$'% 的有效期不在 % 年度内'$a$),
    (4,  'public.allocate_topic(int, uuid)', $a$k.start_date <= make_date(p_year, 12, 31) and k.cutoff_date >= make_date(p_year, 1, 1)$a$, $a$k.start_date <= budget_year_end(p_year) and k.cutoff_date >= budget_year_start(p_year)$a$),
    (5,  'public.auto_allocate(int)', $a$k.start_date <= make_date(p_year, 12, 31) and k.cutoff_date >= make_date(p_year, 1, 1)$a$, $a$k.start_date <= budget_year_end(p_year) and k.cutoff_date >= budget_year_start(p_year)$a$),
    (6,  'public.suggest_allocation(uuid)', $a$k.start_date <= make_date(l.year, 12, 31) and k.cutoff_date >= make_date(l.year, 1, 1)$a$, $a$k.start_date <= budget_year_end(l.year) and k.cutoff_date >= budget_year_start(l.year)$a$),
    -- 年度决算：年度结束（10-31）之后方可办理
    (7,  'public.advance_budget_year(int, text, numeric, date)', $a$app_today() <= make_date(p_year, 12, 31)$a$, $a$app_today() <= budget_year_end(p_year)$a$),
    -- 资源申领的使用月份须在预算行的年度以内
    (8,  'public.save_resource_request(uuid, text, uuid, uuid, numeric, date, text, text, boolean, uuid)', $a$extract(year from p_period) <> l.year$a$, $a$p_period not between budget_year_start(l.year) and budget_year_end(l.year)$a$),
    -- 一、叫法：核算完成、撤回核算、登记学校已下达
    (9,  'public.issue_topic(int, uuid, text)', $a$再审核下达'$a$, $a$再点「核算完成」'$a$),
    (10, 'public.issue_topic(int, uuid, text)', $a$年度预算已由财务岗审核下达，$a$, $a$年度预算已由财务岗核算完成，$a$),
    (11, 'public.unissue_topic(int, uuid)', $a$'该课题尚未按课题下达'$a$, $a$'该课题尚未核算完成'$a$),
    (12, 'public.unissue_topic(int, uuid)', $a$'已有支出或在办的申请，不能撤销下达'$a$, $a$'已有支出或在办的申请，不能撤回核算'$a$),
    (13, 'public.unissue_topic(int, uuid)', $a$'年度预算已整体下达，不能单独撤销'$a$, $a$'已登记学校下达，不能单独撤回核算'$a$),
    (14, 'public.notify_topic_review()', $a$可以审核下达：在各预算行分配好经费卡后点「审核通过并下达」，下达后课题即可支出、兑换名义币$a$, $a$可以核算：在各预算行放好经费卡后点「核算完成」，核算完成后课题即可支出、兑换名义币$a$),
    (15, 'public.notify_topic_review()', $a$'去审核下达'$a$, $a$'去核算'$a$),
    (16, 'public.notify_year_fixed_review()', $a$可以逐个审核下达：%s$a$, $a$可以逐个核算：%s$a$),
    (17, 'public.notify_year_fixed_review()', $a$'去审核下达'$a$, $a$'去核算'$a$),
    (18, 'public.trg_notify_year()', $a$年度评定完成，转入下达$a$, $a$年度评定完成，转入核算$a$),
    (19, 'public.open_line(uuid)', $a$财务岗审核下达后方可申请$a$, $a$财务岗核算完成后方可申请$a$),
    (20, 'public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)', $a$财务岗审核下达后方可支出$a$, $a$财务岗核算完成后方可支出$a$),
    (21, 'public.adjust_fixed(uuid, numeric, text)', $a$'年度预算已整体下达，核定数的调整由中心负责人在年度决算页办理'$a$, $a$'已登记学校下达，核定数的调整由中心负责人在年度预算第 08 步复盘办理'$a$),
    (22, 'public.adjust_fixed(uuid, numeric, text)', $a$'年度预算核定之后、整体下达之前方可调整核定数'$a$, $a$'年度评定完成之后、登记学校下达之前方可调整核定数'$a$),
    (23, 'public.adjust_fixed(uuid, numeric, text)', $a$'该课题已下达。请先在「按课题审核下达」中撤销下达，调整后再审核下达'$a$, $a$'该课题已核算完成。请先在「按课题核算」中撤回核算，调整后再点「核算完成」'$a$),
    (24, 'public.advance_budget_year(int, text, numeric, date)', $a$'已有预算行下达至经费卡，请先撤销下达再退回'$a$, $a$'已有预算行放到经费卡，请先撤回核算、清空分配再退回'$a$),
    (25, 'public.advance_budget_year(int, text, numeric, date)', $a$'年度总预算确定后方可下达'$a$, $a$'评定完成后方可登记学校下达'$a$),
    (26, 'public.unsettle_tiers(int)', $a$'已有预算行下达至经费卡，请先撤销下达再撤回'$a$, $a$'已有预算行放到经费卡，请先撤回核算、清空分配再撤回'$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0308：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $mig$;
