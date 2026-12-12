-- 经费主线（联动修改 a）之一：写死的数改成规则参数；预算行调整、采购补审计和事件
-- 1. 调剂「全年累计不超过年度预算的 10% 直接生效」的 10% 改为 path_param.shift_free_ratio（默认 0.10，行为不变）
-- 2. 紧急通道额度按预算年度取：按预算行提交的取预算行所在年度，按卡提交的取卡的年度（原来按今天的公历年）
-- 3. budget_line_adjust、procurement、procurement_event 加审计；提交、审核调整，推进采购、废标流标都写事件

insert into path_param (key, value) values ('shift_free_ratio', '0.10') on conflict (key) do nothing;

create or replace function shift_free_ratio() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from path_param where key = 'shift_free_ratio'), 0.10)
$$;
grant execute on function shift_free_ratio() to app_api;

-- 页面和 MCP 读规则参数用：经费相关的几项
create or replace view api.finance_param as
  select shift_free_ratio() as shift_free_ratio
  where app_role() is not null;
grant select on api.finance_param to app_api;

-- 设参数：只有能批调剂的人（budget.approve）能改
create or replace function set_shift_free_ratio(p_ratio numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('budget.approve');
  if p_ratio is null or p_ratio < 0 or p_ratio > 1 then raise exception '比例须在 0 到 1 之间'; end if;
  insert into path_param (key, value) values ('shift_free_ratio', to_jsonb(round(p_ratio, 4)))
  on conflict (key) do update set value = excluded.value;
  perform emit_event('path_param', null, 'changed', null, null, jsonb_build_object('key', 'shift_free_ratio', 'value', round(p_ratio, 4)));
end $$;

-- ---------- 审计 ----------
drop trigger if exists audit on budget_line_adjust;
create trigger audit after insert or update or delete on budget_line_adjust for each row execute function trg_audit();
drop trigger if exists audit on procurement;
create trigger audit after insert or update or delete on procurement for each row execute function trg_audit();
drop trigger if exists audit on procurement_event;
create trigger audit after insert or update or delete on procurement_event for each row execute function trg_audit();

-- ---------- 调剂：比例取参数 ----------
create or replace function public.shift_budget(p_from uuid, p_to uuid, p_amount numeric, p_note text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare f v_line; t v_line; y budget_year; n text := nullif(btrim(coalesce(p_note, '')), ''); tot numeric; done numeric; sid uuid; st text; pn text; ratio numeric := shift_free_ratio();
begin
  select * into f from v_line where id = p_from;
  select * into t from v_line where id = p_to;
  if f.id is null or t.id is null then raise exception '预算行不存在'; end if;
  if p_from = p_to then raise exception '调出与调入不得为同一预算行'; end if;
  if f.project_id <> t.project_id or f.year <> t.year then raise exception '仅可在同一课题、同一年度的预算行之间调剂'; end if;
  if not has_perm('budget.project', f.project_id) then raise exception '仅课题负责人和副手可调剂本课题预算' using errcode = '42501'; end if;
  y := lock_year(f.year);
  if y.stage <> 'issued' then raise exception '预算下达后、年度决算前方可调剂'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '金额须大于 0'; end if;
  if n is null then raise exception '请填写调剂原因'; end if;
  if length(n) > 300 then raise exception '原因不得超过 300 个字'; end if;
  if coalesce(f.fixed, 0) - f.used < p_amount then
    raise exception '调出预算行核定 %，已用 %，剩余 %，不足以调出 %', coalesce(f.fixed, 0), f.used, coalesce(f.fixed, 0) - f.used, p_amount;
  end if;
  if exists (select 1 from budget_shift where project_id = f.project_id and year = f.year and status = 'pending') then
    raise exception '该课题已有一笔调剂待中心负责人审批，审批后再提交';
  end if;
  select coalesce(sum(fixed), 0) into tot from v_line where project_id = f.project_id and year = f.year;
  select coalesce(sum(amount), 0) into done from budget_shift
  where project_id = f.project_id and year = f.year and status = 'applied' and decided_by is null and to_project is null;
  st := case when done + p_amount <= round(tot * ratio, 2) then 'applied' else 'pending' end;
  insert into budget_shift (year, project_id, from_line, to_line, amount, note, status, requested_by)
  values (f.year, f.project_id, p_from, p_to, p_amount, n, st, app_uid()) returning id into sid;
  select name into pn from project where id = f.project_id;
  if st = 'applied' then
    perform apply_shift(sid);
    perform notify_role('finance', format('「%s」在预算行之间调剂 %s 元，调入部分待下达至经费卡', pn, to_char(p_amount, 'FM999,999,999,990.00')));
  else
    perform notify_role('director', format('「%s」申请在预算行之间调剂 %s 元，全年累计超过年度预算的 %s%%，待审批', pn, to_char(p_amount, 'FM999,999,999,990.00'), to_char(ratio * 100, 'FM990.##')));
  end if;
  return sid;
end $function$;

-- ---------- 紧急通道：额度按预算年度 ----------
-- 按预算行提交时 submit_project_request 把预算行所在年度放在 app.budget_year；否则取卡的年度
create or replace function public.submit_request(p_card uuid, p_subject uuid, p_type uuid, p_title text, p_amount numeric, p_eta date, p_emergency boolean DEFAULT false, p_path text DEFAULT NULL::text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare c fund_card; v text; note text; t expense_type; a numeric; lim emergency_limit; used numeric; rid uuid; yr int;
begin
  perform need_role('finance','director','leader','member');
  if coalesce(current_setting('app.via_line', true), '') <> '1' and not can_see_card(p_card) then
    raise exception '拦截：支出须从研究单元预算行提交，不得直接选择经费卡';
  end if;
  c := lock_card(p_card);
  if app_today() < c.start_date then raise exception '拦截：% 尚未下达', c.card_no; end if;
  if p_eta > c.cutoff_date then raise exception '拦截：预计入账 % 晚于该经费卡单据截止 %', p_eta, c.cutoff_date; end if;
  if not exists (select 1 from template_subject where id = p_subject and template_id = c.template_id) then
    raise exception '拦截：该经费卡无此科目';
  end if;
  select * into t from expense_type where id = p_type;
  select r.verdict, r.note into v, note from v_reimb_rule r where r.card_id = p_card and r.expense_type_id = p_type;
  if v = 'no' then raise exception '拦截：% 不能列支「%」。%', c.card_no, t.name, coalesce(note, ''); end if;
  a := avail(p_card, p_subject);
  if p_amount > a then raise exception '拦截：可用 %，不足 %。请先办理预算变更或改用其他经费卡', a, p_amount; end if;
  if t.required_path is not null and p_path is distinct from t.required_path then
    raise exception '拦截：「%」须通过%办理', t.name, t.required_path;
  end if;
  if p_path = '直采' and p_amount > 50000 then raise exception '拦截：直采单件上限 5 万，请改用分散采购'; end if;
  if p_emergency then
    yr := coalesce(nullif(current_setting('app.budget_year', true), '')::int, c.year, extract(year from app_today())::int);
    select * into lim from emergency_limit where year = yr;
    if not found then raise exception '拦截：% 年度未设置紧急通道额度', yr; end if;
    if p_amount > lim.per_request then raise exception '拦截：紧急通道单笔上限 %', lim.per_request; end if;
    select coalesce(sum(r.amount), 0) into used from expense_request r
      left join project_budget_line l on l.id = r.budget_line_id left join project_budget b on b.id = l.budget_id
      left join fund_card k on k.id = r.card_id
      where r.emergency and r.status not in ('rejected','released')
        and coalesce(b.year, k.year, extract(year from r.created_at)::int) = lim.year;
    if used + p_amount > lim.per_year then raise exception '拦截：紧急通道全年额度已用尽'; end if;
  end if;
  insert into expense_request (card_id, subject_id, expense_type_id, title, amount, eta_date, emergency, status, requested_by)
  values (p_card, p_subject, p_type, p_title, p_amount, p_eta, p_emergency,
          case when p_emergency then 'committed' else 'pending' end, app_uid())
  returning id into rid;
  if p_path is not null then
    insert into procurement (request_id, path, stages)
    values (rid, p_path, case p_path when '分散采购' then 6 else 4 end);
  end if;
  perform log_event(rid, 'submit', case when v = 'disputed' then '口径有争议，有退单风险' end);
  return rid;
end $function$;

-- ---------- 驳回行的调整：事件 ----------
create or replace function public.submit_line_adjust(p_line uuid, p_category uuid, p_purpose text, p_q1 numeric, p_q2 numeric, p_q3 numeric, p_q4 numeric, p_note text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare l project_budget_line; b project_budget; y budget_year; p project; rid uuid; amt numeric;
        n text := nullif(btrim(coalesce(p_note, '')), ''); pu text := nullif(btrim(coalesce(p_purpose, '')), '');
begin
  if app_role() is null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into l from project_budget_line where id = p_line for update;
  if not found then raise exception '该预算行不存在'; end if;
  if not line_adjuster(p_line, app_uid()) then raise exception '仅课题负责人可调整驳回的预算行' using errcode = '42501'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可调整驳回的预算行'; end if;
  if l.rejected_at is null then raise exception '该行没有驳回，不用调整'; end if;
  if exists (select 1 from budget_line_adjust where line_id = p_line and status = 'pending') then raise exception '该行已有调整待审'; end if;
  if n is null then raise exception '请填写调整理由'; end if;
  if coalesce(p_q1, 0) < 0 or coalesce(p_q2, 0) < 0 or coalesce(p_q3, 0) < 0 or coalesce(p_q4, 0) < 0 then raise exception '金额不得为负'; end if;
  amt := coalesce(p_q1, 0) + coalesce(p_q2, 0) + coalesce(p_q3, 0) + coalesce(p_q4, 0);
  if p_category is not null and not exists (select 1 from budget_category where id = p_category) then raise exception '类别不存在'; end if;
  perform line_adjust_cap(p_line, amt);
  insert into budget_line_adjust (line_id, category_id, purpose, q1, q2, q3, q4, note, reject_note, old_fixed, submitted_by)
  values (p_line, coalesce(p_category, l.category_id), coalesce(pu, l.purpose), round(coalesce(p_q1, 0), 2), round(coalesce(p_q2, 0), 2),
          round(coalesce(p_q3, 0), 2), round(coalesce(p_q4, 0), 2), n, l.reject_note, l.fixed, app_uid())
  returning id into rid;
  select * into p from project where id = b.project_id;
  perform emit_event('budget_line', p_line, 'adjust_submitted', 'rejected', 'adjust_pending',
    jsonb_build_object('adjust_id', rid, 'old_fixed', l.fixed, 'new_fixed', amt, 'note', n));
  perform notify_perm('budget.issue', format('课题「%s」%s 年度驳回的预算行「%s」已提交调整，核定数 %s → %s，待审核：%s',
    p.name, b.year, l.purpose, to_char(coalesce(l.fixed, 0), 'FM999,999,990.00'), to_char(amt, 'FM999,999,990.00'), n));
  return rid;
end $function$;

-- ---------- 采购：事件和通知 ----------
create or replace function public.procurement_advance(p_req uuid)
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare s int; n int; r expense_request; pa text;
begin
  perform need_role('finance');
  update procurement set stage = stage + 1 where request_id = p_req and stage < stages returning stage, stages, path into s, n, pa;
  if not found then raise exception '采购已验收或不存在'; end if;
  insert into procurement_event (request_id, at, kind) values (p_req, app_today(), 'advance');
  select * into r from expense_request where id = p_req;
  perform emit_event('procurement', p_req, 'advanced', (s - 1)::text, s::text, jsonb_build_object('path', pa, 'stage', s, 'stages', n));
  perform notify_user(r.requested_by, case when s >= n then format('采购已验收贴码，可以提交学校：%s', req_msg(r))
    else format('采购推进到第 %s 阶段（共 %s 阶段，%s）：%s', s, n, pa, req_msg(r)) end);
  return s;
end $function$;

create or replace function public.procurement_fail(p_req uuid, p_kind text, p_reason text, p_delay_days integer DEFAULT 30)
 returns date language plpgsql security definer set search_path to 'public' as $function$
declare d date; g uuid; s0 int; s1 int; r expense_request; who uuid;
begin
  perform need_role('finance');
  if p_kind not in ('废标','流标') then raise exception '类型仅限废标或流标'; end if;
  if p_delay_days is null or p_delay_days < 0 or p_delay_days > 365 then raise exception '顺延天数须在 0 到 365 之间'; end if;
  select stage into s0 from procurement where request_id = p_req;
  update procurement set stage = case when path = '分散采购' then 2 else 0 end where request_id = p_req returning stage into s1;
  if not found then raise exception '采购不存在'; end if;
  update expense_request set eta_date = eta_date + p_delay_days, updated_at = now() where id = p_req returning eta_date, split_group into d, g;
  if g is not null then
    update expense_request set eta_date = eta_date + p_delay_days, updated_at = now()
    where split_group = g and id <> p_req and status in ('pending','committed','returned');
  end if;
  insert into procurement_event (request_id, at, kind, note) values (p_req, app_today(), p_kind, p_reason);
  select * into r from expense_request where id = p_req;
  perform emit_event('procurement', p_req, 'failed', s0::text, s1::text, jsonb_build_object('kind', p_kind, 'reason', p_reason, 'eta_date', d, 'delay_days', p_delay_days));
  for who in select distinct requested_by from expense_request where (id = p_req or (g is not null and split_group = g)) and requested_by is not null loop
    perform notify_user(who, format('采购%s：%s。原因：%s。预计入账日顺延 %s 天，至 %s', p_kind, req_msg(r), coalesce(nullif(btrim(p_reason), ''), '未注明'), p_delay_days, d));
  end loop;
  return d;
end $function$;
