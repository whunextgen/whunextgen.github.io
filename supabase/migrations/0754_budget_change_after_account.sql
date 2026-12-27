-- 0754 核算完成以后还能改预算（财务流程表缺口 1，2026-12-27）
--   原来：评定完成（fixed）、课题已核算完成、已有支出，到全部登记学校下达（issued）之间，核定数改不了、加不了行，也撤不回核算。
--   现在：这一段和登记下达以后一样，单个课题可以申请改一行的核定数，或加一行。课题负责人、副手或财务岗提，财务核对经费来源，中心负责人决定。
--   · 只动这一个课题；别的课题和正在进行的支出都不受影响。申请在办理中也不挡别的事。
--   · 财务岗自己提的：中心只有一位财务时，提的时候写明经费来源就算核对过；有另一位财务的，仍由另一位核对。
--   · 调增的、新加的行标为「待补放」，在第 04 步直接放到项目·科目上，不用撤回核算；已经用掉的放法不能减到已用以下。
--   · 算力与模型接口按季度申请：填四个季度各多少，核定数是四季合计；同意后在第 04 步按季度补放 API 充值。
--   · 年度总预算、课题上限、不低于已用三条照旧，提交时先查一遍，决定时再查一遍。
-- 指南：已同步（web/src/guide.tsx「年度预算」、docs/manual/finance.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0754：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、申请里多存几样 ----------
-- 新加的行：line_id 先空着，同意后填上；四个季度的数新加的行和算力行才有
alter table fixed_change alter column line_id drop not null;
alter table fixed_change add column if not exists category_id uuid references budget_category;
alter table fixed_change add column if not exists purpose text check (length(purpose) between 1 and 200);
alter table fixed_change add column if not exists q1 numeric(14,2) check (q1 >= 0);
alter table fixed_change add column if not exists q2 numeric(14,2) check (q2 >= 0);
alter table fixed_change add column if not exists q3 numeric(14,2) check (q3 >= 0);
alter table fixed_change add column if not exists q4 numeric(14,2) check (q4 >= 0);
alter table fixed_change drop constraint if exists fixed_change_line_or_new;
alter table fixed_change add constraint fixed_change_line_or_new check (line_id is not null or (category_id is not null and purpose is not null));

-- ---------- 二、什么时候能提 ----------
-- 说得出为什么不能、该走哪里；能提的返回空
create or replace function fixed_change_block(p_year int, p_project uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare st text; b project_budget;
begin
  select stage into st from budget_year where year = p_year;
  select * into b from project_budget where year = p_year and project_id = p_project;
  if st = 'closed' then return format('%s 年度已决算，预算不能再改', p_year); end if;
  if b.id is null or b.status <> 'submitted' then return '这个课题的预算还没有提交，请直接改明细'; end if;
  if st = 'issued' or (st = 'fixed' and b.issued_at is not null) then return null; end if;
  if st = 'fixed' then return '这个课题还没有核算完成，由财务岗在年度预算第 04 步直接改核定数或驳回这一行'; end if;
  return '预算还在申报和评定，核算完成之后才能申请调整；现在请直接改明细';
end $$;
select expose('fixed_change_block(int, uuid)');

-- 四个季度的算力：已经过去的季度不能再加；不超过已公布的兑换总数。p_was 是这一行原来的四季数（新加的行全 0）
create or replace function fixed_change_coin_check(p_year int, p_was numeric[], p_new numeric[]) returns void language plpgsql stable security definer set search_path = public as $$
declare k int; d numeric; c numeric;
begin
  for k in 1..4 loop
    if p_new[k] <= p_was[k] then continue; end if;
    if (budget_year_start(p_year) + make_interval(months => 3 * k))::date <= app_today() then
      raise exception '第 % 季度已经过去，不能再加，请填到以后的季度', k;
    end if;
    d := api_due(p_year, k) - p_was[k] + p_new[k]; c := api_coin_total(p_year, k);
    if c is not null and d > c then
      raise exception '第 % 季度算力预算合计将到 %，超过已公布的兑换总数 %。请填到别的季度，或由财务岗先提高这个季度的兑换总数', k, d, c;
    end if;
  end loop;
end $$;
revoke execute on function fixed_change_coin_check(int, numeric[], numeric[]) from public;

-- 加完以后总数超不超：年度总预算、课题上限
create or replace function fixed_change_room(p_year int, p_project uuid, p_more numeric) returns void language plpgsql stable security definer set search_path = public as $$
declare s numeric; t numeric;
begin
  if p_more <= 0 then return; end if;
  select coalesce(sum(fixed), 0) + p_more into s from v_line where year = p_year;
  select fixed_total into t from budget_year where year = p_year;
  if s > t then raise exception '加上这一笔，全中心核定数合计 % 超过年度总预算 %，还多 %。请先调减别的预算行再加', s, t, s - t; end if;
  perform check_cap(p_year, p_project, p_more);
end $$;
revoke execute on function fixed_change_room(int, uuid, numeric) from public;

-- 财务岗自己提、又没有另一位财务能核对的，写明来源就算核对过
create or replace function fixed_change_selfcheck(p_source text) returns boolean language sql stable security definer set search_path = public as $$
  select p_source is not null and app_uid() in (select fixed_checkers(app_uid())) $$;
revoke execute on function fixed_change_selfcheck(text) from public;

-- ---------- 三、提交 ----------
drop function if exists submit_fixed_change(uuid, numeric, text);
create or replace function submit_fixed_change(p_line uuid, p_amount numeric, p_reason text, p_source text default null,
  p_q1 numeric default null, p_q2 numeric default null, p_q3 numeric default null, p_q4 numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare l v_line; p project; r text := btrim(coalesce(p_reason, '')); src text := nullif(btrim(coalesce(p_source, '')), ''); v_id uuid; why text; coin boolean; qs numeric[]; slf boolean; amt numeric := p_amount;
begin
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  select * into p from project where id = l.project_id;
  if not (has_perm('budget.project', l.project_id) or has_perm('budget.compile')) then raise exception '由课题负责人、副手或财务岗提出' using errcode = '42501'; end if;
  why := fixed_change_block(l.year, l.project_id);
  if why is not null then raise exception '%', why; end if;
  if l.rejected_at is not null then raise exception '这一行已驳回，请在课题页「预算」里提交调整'; end if;
  coin := line_is_coin(p_line);
  if coin then
    if p_q1 is null and p_q2 is null and p_q3 is null and p_q4 is null then raise exception '算力与模型接口按季度兑币，请填四个季度各多少'; end if;
    qs := array[coalesce(p_q1, 0), coalesce(p_q2, 0), coalesce(p_q3, 0), coalesce(p_q4, 0)];
    if exists (select 1 from unnest(qs) v where v < 0) then raise exception '金额不能是负数'; end if;
    amt := qs[1] + qs[2] + qs[3] + qs[4];
    if qs = array[l.q1, l.q2, l.q3, l.q4] and amt = l.fixed then raise exception '金额没有变'; end if;
  else
    if amt is null or amt < 0 then raise exception '金额不能为空，也不能是负数'; end if;
    if amt = l.fixed then raise exception '金额没有变'; end if;
  end if;
  if amt < l.used then raise exception '这一行已经用了 %，核定数不能低于它', l.used; end if;
  if r = '' then raise exception '请写明调整原因'; end if;
  if length(src) > 200 then raise exception '经费来源不超过 200 字'; end if;
  if exists (select 1 from fixed_change where line_id = p_line and status in ('pending','approved')) then raise exception '这一行已有一份调整申请在办理中'; end if;
  if coin then perform fixed_change_coin_check(l.year, array[l.q1, l.q2, l.q3, l.q4], qs); end if;
  perform fixed_change_room(l.year, l.project_id, amt - l.fixed);
  slf := fixed_change_selfcheck(src);
  insert into fixed_change (line_id, year, project_id, amount_from, amount_to, reason, requested_by, q1, q2, q3, q4, source, checked_by, checked_at)
  values (p_line, l.year, l.project_id, l.fixed, amt, r, app_uid(), qs[1], qs[2], qs[3], qs[4], src, case when slf then app_uid() end, case when slf then now() end)
  returning fixed_change.id into v_id;
  perform center_submit('fixed_change', v_id, l.year, format('%s %s：%s', p.name, case when amt > l.fixed then '追加预算' when amt < l.fixed then '调减预算' else '调整季度' end, left(l.purpose, 30)),
    format(E'%s 年度预算调整申请\n课题：%s（%s）\n预算行：%s\n核定数：%s 元 → %s 元（%s）\n%s已用（含在途）：%s 元\n%s\n原因：\n%s\n\n同意即调整核定数；调增部分另行下达，调减部分超额下达的自动收回。',
      l.year, p.name, p.code, l.purpose, to_char(l.fixed, 'FM999,999,990.00'), to_char(amt, 'FM999,999,990.00'),
      case when amt = l.fixed then '合计不变' else format('%s %s 元', case when amt > l.fixed then '增加' else '减少' end, to_char(abs(amt - l.fixed), 'FM999,999,990.00')) end,
      case when coin then format(E'各季度：%s → %s\n', fixed_change_qs(array[l.q1, l.q2, l.q3, l.q4]), fixed_change_qs(qs)) else '' end,
      to_char(l.used, 'FM999,999,990.00'), case when src is not null then format(E'提交人写的经费来源：%s\n', src) else '' end, r),
    app_uid());
  perform fixed_change_ask(v_id);
  return v_id;
end $$;
create or replace function fixed_change_qs(p_q numeric[]) returns text language sql immutable as $$
  select string_agg(to_char(x, 'FM999,999,990.00'), ' / ' order by i) from unnest(p_q) with ordinality t(x, i) $$;

-- 等财务核对的，告诉能核对的人（自己提、已写明来源的不用再核对）
create or replace function fixed_change_ask(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare d center_decision;
begin
  if exists (select 1 from fixed_change where id = p_id and checked_at is not null) then return; end if;
  select * into d from center_decision where kind = 'fixed_change' and ref_id = p_id and status = 'open';
  perform notify_user_link(x, format('预算调整待核对经费来源：%s', d.title), '#/decide/' || d.id, '去核对') from fixed_checkers(app_uid()) x where x is distinct from app_uid();
end $$;
revoke execute on function fixed_change_ask(uuid) from public;

-- 加一行：填类别、用途、四个季度
create or replace function submit_line_add(p_year int, p_project uuid, p_category uuid, p_purpose text, p_q1 numeric, p_q2 numeric, p_q3 numeric, p_q4 numeric, p_reason text, p_source text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; c budget_category; u text := btrim(coalesce(p_purpose, '')); r text := btrim(coalesce(p_reason, '')); src text := nullif(btrim(coalesce(p_source, '')), '');
  qs numeric[] := array[coalesce(p_q1, 0), coalesce(p_q2, 0), coalesce(p_q3, 0), coalesce(p_q4, 0)]; amt numeric; why text; v_id uuid; slf boolean;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题不存在'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.compile')) then raise exception '由课题负责人、副手或财务岗提出' using errcode = '42501'; end if;
  why := fixed_change_block(p_year, p_project);
  if why is not null then raise exception '%', why; end if;
  select * into c from budget_category where id = p_category;
  if not found or not c.active then raise exception '科目不存在或已停用'; end if;
  if u = '' then raise exception '请填写经费用途'; end if;
  if length(u) > 200 then raise exception '用途不得超过 200 个字'; end if;
  if exists (select 1 from unnest(qs) v where v < 0) then raise exception '金额不得为负'; end if;
  amt := qs[1] + qs[2] + qs[3] + qs[4];
  if amt <= 0 then raise exception '四个季度至少填写一期金额'; end if;
  if r = '' then raise exception '请写明为什么要加这一行'; end if;
  if length(src) > 200 then raise exception '经费来源不超过 200 字'; end if;
  if exists (select 1 from fixed_change where line_id is null and year = p_year and project_id = p_project and category_id = p_category and purpose = u and status in ('pending','approved')) then
    raise exception '同样的一行已有一份申请在办理中';
  end if;
  if c.coin then perform fixed_change_coin_check(p_year, array[0, 0, 0, 0]::numeric[], qs); end if;
  perform fixed_change_room(p_year, p_project, amt);
  slf := fixed_change_selfcheck(src);
  insert into fixed_change (year, project_id, category_id, purpose, amount_from, amount_to, reason, requested_by, q1, q2, q3, q4, source, checked_by, checked_at)
  values (p_year, p_project, p_category, u, 0, amt, r, app_uid(), qs[1], qs[2], qs[3], qs[4], src, case when slf then app_uid() end, case when slf then now() end)
  returning fixed_change.id into v_id;
  perform center_submit('fixed_change', v_id, p_year, format('%s 新增预算行：%s', p.name, left(u, 30)),
    format(E'%s 年度新增预算行申请\n课题：%s（%s）\n预算行：%s（%s）\n核定数：0.00 元 → %s 元（新增）\n各季度：%s\n%s\n原因：\n%s\n\n同意即新增这一行，由财务岗放到项目·科目上以后可以支出。',
      p_year, p.name, p.code, u, c.name, to_char(amt, 'FM999,999,990.00'), fixed_change_qs(qs), case when src is not null then format(E'提交人写的经费来源：%s\n', src) else '' end, r),
    app_uid());
  perform fixed_change_ask(v_id);
  return v_id;
end $$;
select expose('submit_fixed_change(uuid, numeric, text, text, numeric, numeric, numeric, numeric)', 'submit_line_add(int, uuid, uuid, text, numeric, numeric, numeric, numeric, text, text)');

-- ---------- 四、同意 ----------
-- 改核定数：核算完成以后、登记下达以前也能改；四季有变、合计不变的算力行，只换季度
select pg_temp.fn_sub('revise_fixed(uuid,numeric,text)', $x$  if y.stage <> 'issued' then raise exception '预算下达后、年度决算前方可调整核定数'; end if;$x$,
  $x$  if fixed_change_block(l.year, l.project_id) is not null then raise exception '%', fixed_change_block(l.year, l.project_id); end if;$x$);
select pg_temp.fn_sub('execute_fixed_change(uuid)', $x$declare c fixed_change;$x$, $x$declare c fixed_change; l project_budget_line; bid uuid; why text; coin boolean;$x$);
select pg_temp.fn_sub('execute_fixed_change(uuid)', $x$  perform set_config('app.fixed_path', 'fixed_change', true);
  perform revise_fixed(c.line_id, c.amount_to, format('中心负责人同意调整：%s', left(c.reason, 200)));
  perform set_config('app.fixed_path', '', true);$x$, $x$  perform lock_year(c.year);
  why := fixed_change_block(c.year, c.project_id);
  if why is not null then raise exception '%。请退回这份申请', why; end if;
  if c.line_id is null then
    select id into bid from project_budget where year = c.year and project_id = c.project_id;
    insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values (bid, c.category_id, c.purpose, 0, 0, 0, 0, 0) returning id into c.line_id;
    update fixed_change set line_id = c.line_id where id = p_id;
    perform emit_event('budget_line', c.line_id, 'added', null, 'open', jsonb_build_object('year', c.year, 'project_id', c.project_id, 'purpose', c.purpose, 'fixed', c.amount_to, 'by', c.requested_by));
  end if;
  select * into l from project_budget_line where id = c.line_id for update;
  if l.rejected_at is not null then raise exception '这一行已驳回，要先由课题负责人调整。请退回这份申请'; end if;
  coin := line_is_coin(c.line_id);
  if c.q1 is not null then
    if coin then perform fixed_change_coin_check(c.year, array[l.q1, l.q2, l.q3, l.q4], array[c.q1, c.q2, c.q3, c.q4]); end if;
    update project_budget_line set q1 = c.q1, q2 = c.q2, q3 = c.q3, q4 = c.q4 where id = c.line_id;
  end if;
  if coalesce(l.fixed, 0) <> c.amount_to then
    perform set_config('app.fixed_path', 'fixed_change', true);
    perform revise_fixed(c.line_id, c.amount_to, format('中心负责人同意调整：%s', left(c.reason, 200)));
    perform set_config('app.fixed_path', '', true);
  end if;
  if coin then
    perform notify_user_link(x, format('算力预算已调整，请在第 04 步按季度重放 API 充值：%s', l.purpose), '#/budget-year/' || c.year || '/04', '去核算') from f_perm_holders('budget.issue') x where x is distinct from app_uid();
  end if;$x$);
-- 年度总预算那句话说清楚怎么办
select pg_temp.fn_sub('revise_fixed(uuid,numeric,text)', '调整后各研究单元核定数合计 % 超过年度总预算 %''', '调整后各课题核定数合计 % 超过年度总预算 %，请先调减别的预算行''');

-- ---------- 五、补放 ----------
-- 核算完成以后，待补放的行（调增、新加，或经费卡结清后要补的）可以直接放，不用撤回整年的核算；别的行仍然锁着
select pg_temp.fn_sub('place_lines(int,jsonb)', 'b.issued_at, p.name as topic, pl.school_hold', 'b.issued_at, p.name as topic, pl.school_hold, pl.topup_since');
select pg_temp.fn_sub('place_lines(int,jsonb)', $x$x.school_hold is null then raise exception '「%」已核算完成，请先撤回核算再改', x.topic; end if;$x$,
  $x$x.school_hold is null and x.topup_since is null then raise exception '「%」已核算完成，请先撤回核算再改；只改金额或加一行的，提交调整申请', x.topic; end if;$x$);
-- 直接改核定数被拦时，说清楚走申请
select pg_temp.fn_sub('adjust_fixed(uuid,numeric,text)', '该课题已核算完成。请先在第 04 步工具栏「…」里撤回核算（整年撤回），调整后再点「核算完成」', '该课题已核算完成，请在这一行点「申请调整」；还没有支出的，也可以在第 04 步工具栏「…」里撤回核算（整年撤回）再改');

-- ---------- 六、页面读的 ----------
create or replace view api.fixed_change as
 select c.id, c.line_id, c.year, c.project_id, p.name as project_name, c.amount_from, c.amount_to, c.reason,
    (select name from app_user where id = c.requested_by) as requested_by_name, c.requested_at, c.status, c.done_at, c.note,
    (select m.id from motion m where m.ref_kind = 'fixed_change' and m.ref_id = c.id order by m.created_at desc limit 1) as motion_id,
    app_role() = 'director' and c.status = 'approved' as can_execute,
    c.status = 'pending' and (c.requested_by = app_uid() or has_perm('budget.project', c.project_id)) as can_withdraw,
    case when can_see_project(c.project_id) then coalesce(c.purpose, l.purpose) end as purpose, bc.name as category_name, c.purpose is not null as is_new,
    case when c.q1 is not null then array[c.q1, c.q2, c.q3, c.q4] end as quarters, c.checked_at is not null as checked,
    (select d.id from center_decision d where d.kind = 'fixed_change' and d.ref_id = c.id order by d.seq desc limit 1) as decision_id
  from fixed_change c join project p on p.id = c.project_id left join project_budget_line l on l.id = c.line_id left join budget_category bc on bc.id = coalesce(c.category_id, l.category_id)
  where app_role() is not null;
grant select on api.fixed_change to app_api;
-- 哪些课题现在能提调整（一个课题一年一行）：课题负责人看自己的，财务岗、中心负责人看全部
create or replace view api.budget_change_open as
 select b.year, b.project_id from project_budget b
  where app_role() is not null and (has_perm('budget.project', b.project_id) or has_perm('budget.compile')) and fixed_change_block(b.year, b.project_id) is null;
grant select on api.budget_change_open to app_api;
