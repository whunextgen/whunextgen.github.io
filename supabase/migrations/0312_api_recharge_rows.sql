-- 0312 「算力与模型接口」在第 04 步不逐行放，按季度汇成四条 API 充值行放（中心负责人 2026-12-09 定）
--   这一类别（budget_category.coin）的预算由课题兑换成研究单元的代币（budget_coin_exchange，照旧按行），财务岗每季度给 API 服务商充值，
--   所以核算时一年放四条：「API 充值 · 第N季度（月份）」，每条应充值 = 本年度各课题没驳回的算力行这一季度（q1..q4，中心季度）的金额合计。
--   每条照样放到「项目 · 科目 · 金额」上，可拆成几份。季度兑换总数（coin_quarter.total）由财务岗另行公布，不等于行的合计；
--   某季度没驳回的算力行合计超过已公布的兑换总数时，财务岗须驳回部分算力行（驳回 → 负责人调整 → 审核通过，0311）直到不超。
--   一、budget_api_place：(year, q, 项目, 经费卡可空, 科目, 金额)；校验与 budget_allocation 相同（触发器 trg_alloc_project）。
--       api.api_recharge：每年四行，应充值、已放、本季度兑换总数、是否超出、各份。place_api_rows 整季替换，每季合计不超过应充值。
--   二、place_lines、allocate_line、suggest_allocation 拒绝算力行；allocate_topic、auto_allocate 跳过；suggest_placement 改为给四条 API 充值行推荐。
--   三、核算完成：算力行不用逐行放；驳回的算力行照样挡着。api.topic_issue 末尾加 coin_fixed（没驳回的算力行核定数合计）。
--   四、登记学校已下达：四条 API 充值行都放满（已放 = 应充值），且没有哪个季度超过已公布的兑换总数。
--   五、兑换、支出不变：line_live 本来不看放法；算力行的支出申请 submit_project_request 本来就拒绝（走兑换）。
--   六、已有数据：算力行上没有任何使用（没有支出申请、没有兑换）的放法，按这一行各季度金额挪到 API 充值行（同项目、卡、科目），
--       每季不超过应充值，再删掉这一行的放法；有使用的行一概不动，RAISE NOTICE 列出。可重复执行，顺序固定。

-- ---------- 小工具 ----------
create function line_is_coin(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_budget_line l join budget_category c on c.id = l.category_id where l.id = p_line and c.coin)
$$;
create function api_q_label(p_q int) returns text language sql immutable as $$
  select format('API 充值 · 第%s季度（%s）', p_q, case p_q when 1 then '11–1 月' when 2 then '2–4 月' when 3 then '5–7 月' else '8–10 月' end)
$$;
-- 应充值：本年度没驳回的算力行这一季度的金额合计
create function api_due(p_year int, p_q int) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case p_q when 1 then v.q1 when 2 then v.q2 when 3 then v.q3 else v.q4 end), 0)
  from v_line v join budget_category c on c.id = v.category_id where v.year = p_year and c.coin and v.rejected_at is null
$$;
-- 本年度第 q 个中心季度的兑换总数（没公布的为空）
create function api_coin_total(p_year int, p_q int) returns numeric language sql stable security definer set search_path = public as $$
  select total from coin_quarter where q_start = (budget_year_start(p_year) + make_interval(months => 3 * (p_q - 1)))::date
$$;

-- ---------- 一、API 充值行 ----------
create table budget_api_place (
  id              uuid primary key default gen_random_uuid(),
  year            int not null references budget_year,
  q               smallint not null check (q between 1 and 4),
  fund_project_id uuid not null references fund_project,
  card_id         uuid references fund_card,
  subject_id      uuid not null references template_subject,
  amount          numeric(14,2) not null check (amount > 0),
  constraint budget_api_place_key unique nulls not distinct (year, q, fund_project_id, card_id, subject_id)
);
create index on budget_api_place (fund_project_id);
select seal('budget_api_place');
create trigger alloc_project before insert or update of card_id, fund_project_id, subject_id on budget_api_place for each row execute function trg_alloc_project();
create trigger audit after insert or update or delete on budget_api_place for each row execute function trg_audit();

create view api.api_recharge as
  select y.year, g.q::int as q, api_q_label(g.q) as label, api_due(y.year, g.q) as due,
         coalesce((select sum(amount) from budget_api_place a where a.year = y.year and a.q = g.q), 0) as placed,
         api_coin_total(y.year, g.q) as coin_total,
         coalesce(api_due(y.year, g.q) > api_coin_total(y.year, g.q), false) as over,
         coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'fund_project_id', a.fund_project_id, 'fund_project_name', f.name, 'card_id', a.card_id,
                                                       'card_no', k.card_no, 'subject_id', a.subject_id, 'subject_name', s.name, 'amount', a.amount)
                                    order by f.name, s.sort, a.amount desc)
                   from budget_api_place a join fund_project f on f.id = a.fund_project_id join template_subject s on s.id = a.subject_id
                   left join fund_card k on k.id = a.card_id where a.year = y.year and a.q = g.q), '[]'::jsonb) as parts
  from budget_year y cross join generate_series(1, 4) g(q)
  where has_perm('read.finance') or has_perm('budget.issue');
grant select on api.api_recharge to app_api;

-- p_parts：[{q, fund_project_id, subject_id, amount}, ...]。出现的每个季度，原有的各份整季换成给的几份（金额为 0 或空的只表示这一季要清空）；
-- 原来同一项目·科目上挂了卡的，卡留着。每季合计不超过应充值。
create function place_api_rows(p_year int, p_parts jsonb) returns int language plpgsql security definer set search_path = public as $$
declare y budget_year; x record; s numeric; d numeric; qq int; n int := 0; keep jsonb;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '年度评定完成后方可核算'; end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then raise exception '请填写各季度放到的项目、科目和金额'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where coalesce(e->>'q', '') !~ '^[1-4]$') then raise exception '季度须为 1 到 4'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where (e->>'amount') is not null and (e->>'amount')::numeric < 0) then raise exception '金额不得为负'; end if;
  for x in select (e->>'q')::int as q, (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub
           from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0 loop
    if x.fp is null or x.sub is null then raise exception '请选择项目和科目'; end if;
    if not exists (select 1 from fund_project where id = x.fp and status = 'active') then raise exception '项目不存在或已结束'; end if;
    if not exists (select 1 from fund_project_subjects(x.fp) t where t.id = x.sub) then
      raise exception '「%」没有科目「%」', (select name from fund_project where id = x.fp), coalesce((select name from template_subject where id = x.sub), '?');
    end if;
  end loop;
  if (select count(*) <> count(distinct (e->>'q') || (e->>'fund_project_id') || (e->>'subject_id')) from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0) then
    raise exception '同一季度在同一项目·科目上重复列出';
  end if;
  for qq in select distinct (e->>'q')::int from jsonb_array_elements(p_parts) e order by 1 loop
    select coalesce(sum((e->>'amount')::numeric), 0) into s from jsonb_array_elements(p_parts) e where (e->>'q')::int = qq and (e->>'amount') is not null;
    d := api_due(p_year, qq);
    if s > d then raise exception '%放的合计 % 超过应充值 %', api_q_label(qq), s, d; end if;
    select coalesce(jsonb_object_agg(k.fp::text || '|' || k.sub::text, k.card), '{}'::jsonb) into keep
    from (select distinct on (a.fund_project_id, a.subject_id) a.fund_project_id as fp, a.subject_id as sub, a.card_id as card
          from budget_api_place a where a.year = p_year and a.q = qq and a.card_id is not null order by a.fund_project_id, a.subject_id, a.amount desc) k;
    delete from budget_api_place where year = p_year and q = qq;
    insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount)
    select p_year, qq, w.fp, case when t.card_id is null or t.card_id = w.card then w.card end, w.sub, w.amount
    from (select (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub, round((e->>'amount')::numeric, 2) as amount,
                 (keep->>(((e->>'fund_project_id')::uuid)::text || '|' || ((e->>'subject_id')::uuid)::text))::uuid as card
          from jsonb_array_elements(p_parts) e where (e->>'q')::int = qq and coalesce((e->>'amount')::numeric, 0) > 0) w
    join template_subject t on t.id = w.sub;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 二、推荐：一般的行逐行推荐，算力行汇成四条 API 充值行推荐 ----------
-- 各项目本年度可用（budget_source）减去已放（逐行的和 API 充值行的）、减去前面推荐的，剩得多的先放；
-- 一般的行取这一行预算科目对应的学校科目里这个项目有的；API 充值行取算力类别对应的学校科目里这个项目有的。只算不写。
-- 返回 [{line_id, fund_project_id, subject_id, amount}] 和 [{q, fund_project_id, subject_id, amount}]。
create or replace function suggest_placement(p_year int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record; p record; need numeric; take numeric; sub uuid; rem jsonb; out jsonb := '[]'::jsonb;
begin
  perform need_role('finance','director');
  select coalesce(jsonb_object_agg(s.fund_project_id::text, s.amount - coalesce(pl.placed, 0) - coalesce(ap.placed, 0)), '{}'::jsonb) into rem
  from budget_source s join fund_project f on f.id = s.fund_project_id
  left join (select a.fund_project_id, sum(a.amount) as placed from budget_allocation a join project_budget_line bl on bl.id = a.line_id
             join project_budget b on b.id = bl.budget_id where b.year = p_year group by 1) pl on pl.fund_project_id = s.fund_project_id
  left join (select a.fund_project_id, sum(a.amount) as placed from budget_api_place a where a.year = p_year group by 1) ap on ap.fund_project_id = s.fund_project_id
  where s.year = p_year and f.status = 'active';
  for l in select * from (
             select v.id, null::int as q, v.category_id, coalesce(v.fixed, 0) - v.allocated as need, coalesce(v.fixed, 0) as size from v_line v
             where v.year = p_year and v.rejected_at is null and coalesce(v.fixed, 0) > v.allocated and not line_is_coin(v.id)
             union all
             select null::uuid, g.q, null::uuid, api_due(p_year, g.q) - coalesce((select sum(amount) from budget_api_place a where a.year = p_year and a.q = g.q), 0), api_due(p_year, g.q)
             from generate_series(1, 4) g(q)) w
           where w.need > 0 order by w.size desc, w.q nulls first, w.id loop
    need := l.need;
    for p in select key::uuid as fp, value::numeric as left_amt from jsonb_each_text(rem) where value::numeric > 0 order by value::numeric desc, key loop
      exit when need <= 0;
      if l.q is null then
        select t.id into sub from fund_project_subjects(p.fp) t join category_subject m on m.subject_id = t.id and m.category_id = l.category_id
        order by t.sort, t.code limit 1;
      else
        select t.id into sub from fund_project_subjects(p.fp) t
        where exists (select 1 from category_subject m join budget_category c on c.id = m.category_id where m.subject_id = t.id and c.coin)
        order by t.sort, t.code limit 1;
      end if;
      continue when sub is null;
      take := least(need, p.left_amt);
      out := out || case when l.q is null then jsonb_build_object('line_id', l.id, 'fund_project_id', p.fp, 'subject_id', sub, 'amount', take)
                         else jsonb_build_object('q', l.q, 'fund_project_id', p.fp, 'subject_id', sub, 'amount', take) end;
      rem := jsonb_set(rem, array[p.fp::text], to_jsonb(p.left_amt - take));
      need := need - take;
    end loop;
  end loop;
  return out;
end $$;

-- ---------- 三、核算完成：算力行不用逐行放，驳回的照样挡 ----------
create or replace view api.topic_issue as
  select b.year, b.project_id, p.code, p.name, b.status, b.issued_at,
         (select name from app_user where id = b.issued_by) as issued_by_name, b.issue_note,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as fixed,
         (select coalesce(sum(v.allocated), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as allocated,
         (b.issued_at is null and b.status = 'submitted' and y.stage = 'fixed' and (has_perm('read.finance') or app_role() in ('finance','director'))
          and exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0)
          and not exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > v.allocated
                          and (v.rejected_at is not null or not line_is_coin(v.id)))) as can_issue,
         (b.issued_at is not null and y.stage = 'fixed' and app_role() in ('finance','director')) as can_unissue,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is not null) as rejected,
         (select count(*) from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > v.allocated
                 and (v.rejected_at is not null or not line_is_coin(v.id)))::int as open_n,
         (select count(*) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is not null and coalesce(v.fixed, 0) > v.allocated)::int as rejected_n,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is null and line_is_coin(v.id)) as coin_fixed
  from project_budget b join project p on p.id = b.project_id join budget_year y on y.year = b.year
  where app_role() is not null and p.layer = 'big';

-- ---------- 二至四：改原有函数（按原文替换，改不上就报错） ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    (1, 'public.place_lines(int, jsonb)', $a$    if x.rejected_at is not null then raise exception '「%」已驳回，先撤销驳回再放', x.purpose; end if;$a$,
        $a$    if x.rejected_at is not null then raise exception '「%」已驳回，先撤销驳回再放', x.purpose; end if;
    if line_is_coin(x.id) then raise exception '「%」：算力与模型接口按季度汇成 API 充值行放，不逐行放', x.purpose; end if;$a$),
    (2, 'public.allocate_line(uuid, jsonb)', $a$  if l.rejected_at is not null then raise exception '该行已驳回，先撤销驳回再放'; end if;$a$,
        $a$  if l.rejected_at is not null then raise exception '该行已驳回，先撤销驳回再放'; end if;
  if line_is_coin(p_line) then raise exception '算力与模型接口按季度汇成 API 充值行放，不逐行放'; end if;$a$),
    (3, 'public.allocate_topic(int, uuid)', $a$v.rejected_at is null order by v.fixed desc, v.id loop$a$, $a$v.rejected_at is null and not line_is_coin(v.id) order by v.fixed desc, v.id loop$a$),
    (4, 'public.auto_allocate(int)', $a$v.rejected_at is null order by v.fixed desc, v.id loop$a$, $a$v.rejected_at is null and not line_is_coin(v.id) order by v.fixed desc, v.id loop$a$),
    (5, 'public.suggest_allocation(uuid)', $a$  if not found then raise exception '该预算行不存在'; end if;
  need := l.fixed;$a$,
        $a$  if not found then raise exception '该预算行不存在'; end if;
  if line_is_coin(p_line) then raise exception '算力与模型接口按季度汇成 API 充值行放，不逐行放'; end if;
  need := l.fixed;$a$),
    (6, 'public.issue_topic(int, uuid, text)', $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated;$a$,
        $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated and (v.rejected_at is not null or not line_is_coin(v.id));$a$),
    (7, 'public.advance_budget_year(int, text, numeric, date)', $a$into n, nr, s from v_line where year = p_year and coalesce(fixed, 0) > allocated;$a$,
        $a$into n, nr, s from v_line where year = p_year and coalesce(fixed, 0) > allocated and (rejected_at is not null or not line_is_coin(id));$a$),
    (8, 'public.advance_budget_year(int, text, numeric, date)', $a$    if n > 0 then raise exception '尚有 % 行核定数未放到项目·科目上，合计 %', n, s; end if;$a$,
        $a$    if n > 0 then raise exception '尚有 % 行核定数未放到项目·科目上，合计 %', n, s; end if;
    -- 算力与模型接口：四条 API 充值行都放满，且没有哪个季度超过已公布的兑换总数
    for n in 1..4 loop
      if api_due(p_year, n) > api_coin_total(p_year, n) then
        raise exception '第%季度算力预算 % 超过本季度兑换总数 %，请驳回部分算力行', n, api_due(p_year, n), api_coin_total(p_year, n);
      end if;
    end loop;
    for n in 1..4 loop
      select coalesce(sum(amount), 0) into s from budget_api_place where year = p_year and q = n;
      if s < api_due(p_year, n) then raise exception '第%季度 API 充值还差 % 没放', n, api_due(p_year, n) - s; end if;
      if s > api_due(p_year, n) then raise exception '第%季度 API 充值放了 %，超过应充值 %，请减少', n, s, api_due(p_year, n); end if;
    end loop;$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0312：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $mig$;

select expose('place_api_rows(int, jsonb)');
insert into rbac_fn (fn, sig, perm) values ('place_api_rows', '*', 'budget.issue') on conflict do nothing;

-- ---------- 六、已有数据：没有使用的算力行放法挪到 API 充值行 ----------
do $mig$
declare l record; a record; qn int; need numeric; step numeric; take numeric; room numeric; rest numeric; skipped text;
begin
  select string_agg(format('%s「%s」', p.code, pl.purpose), '、' order by p.code, pl.purpose) into skipped
  from project_budget_line pl join budget_category c on c.id = pl.category_id and c.coin
  join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id
  where exists (select 1 from budget_allocation x where x.line_id = pl.id)
    and (exists (select 1 from expense_request r where r.budget_line_id = pl.id) or exists (select 1 from budget_coin_exchange e where e.line_id = pl.id));
  if skipped is not null then raise notice '0312：以下算力行已有支出或兑换，放法不动：%', skipped; end if;

  for l in select pl.id, b.year, pl.q1, pl.q2, pl.q3, pl.q4, pl.rejected_at
           from project_budget_line pl join budget_category c on c.id = pl.category_id and c.coin
           join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id
           where exists (select 1 from budget_allocation x where x.line_id = pl.id)
             and not exists (select 1 from expense_request r where r.budget_line_id = pl.id)
             and not exists (select 1 from budget_coin_exchange e where e.line_id = pl.id)
           order by b.year, p.code, pl.id loop
    -- 这一行各份按固定顺序依次填各季度（驳回的行不计入应充值，只删放法）
    if l.rejected_at is null then
      qn := 1; need := l.q1;
      for a in select x.fund_project_id, x.card_id, x.subject_id, x.amount from budget_allocation x where x.line_id = l.id
               order by x.fund_project_id, x.card_id nulls first, x.subject_id loop
        rest := a.amount;
        while rest > 0 and qn <= 4 loop
          if need <= 0 then
            qn := qn + 1;
            need := case qn when 2 then l.q2 when 3 then l.q3 when 4 then l.q4 else 0 end;
            continue;
          end if;
          step := least(rest, need);
          select api_due(l.year, qn) - coalesce(sum(amount), 0) into room from budget_api_place where year = l.year and q = qn;
          take := least(step, greatest(room, 0));
          if take > 0 then
            insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount) values (l.year, qn, a.fund_project_id, a.card_id, a.subject_id, take)
            on conflict (year, q, fund_project_id, card_id, subject_id) do update set amount = budget_api_place.amount + excluded.amount;
          end if;
          rest := rest - step;
          need := need - step;
        end loop;
      end loop;
    end if;
    delete from budget_allocation where line_id = l.id;
  end loop;
end $mig$;
