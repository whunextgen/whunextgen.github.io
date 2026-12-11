-- 0430 g 线：一个状态变化只经一个函数改（联动第二轮）
--   开卡：open_card、register_school_issue（第 06 步开新卡）、save_card（散卡）都调 card_create 一处建卡；opened 事件仍由 trg_card_opened 写
--   核定数：revise_fixed 只能经 execute_fixed_change（联席会议决议生效）调用，复盘页的直接调整入口拿掉
--   复盘结论：budget_review 上的触发器写 topic.reviewed，g_on_topic_reviewed 通知课题负责人；review_project 和 motion_apply 都走这条
--   年度预算：advance_budget_year 的旧步骤（close/approve/apply/grant/fix）停用；reopen 在评定完成后改调 unsettle_tiers，停在旧步骤的年度只能整体退回申报
--   调剂：跨研究单元调剂 move_budget 删除（研究单元已不设预算行），调剂只走 shift_budget 一条
--   人员类别：set_user_kind 只写人员档案，账号 kind 由 trg_person_sync 跟着改；账号启停与人员档案互校（check_user_change）
--   场次：schedule_session、series_materialize、calendar_pull_save、open_meeting 都调 session_create 一处建场次
--   研究单元 key：set_secret 清空单元 key 改走 request_unit_key_op(delete)
--   从预算行提交支出：submit_project_request 不在函数里发通知，写 line_submitted 事件，由 g_on_line_submitted 通知

-- 开卡的唯一写入处：open_card（经费项目页）、register_school_issue（第 06 步登记学校下达开新卡）、save_card（不挂项目的散卡）都调它。
-- 校验卡号和日期，建卡，按模板铺金额为 0 的科目，带进上一年结清后结转到这张卡的结余；opened 事件由 fund_card 上的 trg_card_opened 写，a_on_fund_card 通知项目负责人
create or replace function card_create(p_project uuid, p_year int, p_card_no text, p_name text, p_template uuid, p_owner uuid,
  p_start date, p_cutoff date, p_settle date, p_end_rule text, p_rule_note text, p_applied numeric)
 returns fund_card
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare p fund_project; no text := btrim(coalesce(p_card_no, '')); nm text := nullif(btrim(coalesce(p_name, '')), ''); c fund_card; prev fund_card; tpl uuid; yr int;
begin
  if p_project is not null then
    select * into p from fund_project where id = p_project;
    if not found then raise exception '项目不存在'; end if;
    if p.status <> 'active' then raise exception '项目已结题，不得再开经费卡'; end if;
  end if;
  tpl := coalesce(p_template, p.template_id);
  if tpl is null or not exists (select 1 from card_template where id = tpl) then raise exception '请选择科目模板'; end if;
  if no = '' then raise exception '请填写经费卡号'; end if;
  if length(no) > 40 then raise exception '经费卡号不得超过 40 个字符'; end if;
  if coalesce(nm, p.name) is null then raise exception '请填写经费卡名称'; end if;
  if length(nm) > 60 then raise exception '经费卡名称不得超过 60 个字'; end if;
  if length(p_rule_note) > 500 then raise exception '备注不得超过 500 个字'; end if;
  if p_start is null or p_cutoff is null then raise exception '请填写下达日和单据截止日'; end if;
  if p_cutoff < p_start then raise exception '单据截止日不得早于下达日'; end if;
  if p_settle is not null and p_settle < p_cutoff then raise exception '结清日不得早于单据截止日'; end if;
  if coalesce(p_end_rule, p.end_rule) is null then raise exception '到期处理仅限到期回收或结转'; end if;
  if p_applied is not null and p_applied < 0 then raise exception '申请数不得为负数'; end if;
  yr := coalesce(p_year, extract(year from p_start)::int);
  if exists (select 1 from fund_card where card_no = no and year = yr) then raise exception '% 年已有卡号为「%」的经费卡', yr, no; end if;
  insert into fund_card (project_id, year, card_no, name, template_id, owner_id, fund_kind, start_date, cutoff_date, settle_date, end_rule, rule_note, applied)
  values (p_project, yr, no, coalesce(nm, p.name), tpl, case when p_project is null then p_owner else coalesce(p_owner, p.owner_id) end, p.fund_kind,
          p_start, p_cutoff, p_settle, coalesce(p_end_rule, p.end_rule), nullif(btrim(coalesce(p_rule_note, '')), ''), p_applied) returning * into c;
  -- 先按模板铺一遍金额为 0 的科目（别的卡自加的科目不铺），卡才会出现在总览里
  insert into budget_line (card_id, subject_id, amount) select c.id, s.id, 0 from template_subject s where s.template_id = tpl and s.card_id is null;
  -- 上一年已结清且有结转的卡，其结余的去处若正是这张新卡，带进来
  if p_project is not null then
    for prev in select * from fund_card where project_id = p_project and year = yr - 1 and status = 'settled' and coalesce(carried_out, 0) > 0 order by card_no loop
      if carry_target(prev) = c.id then perform carry_into(prev.id, c.id); exit; end if;
    end loop;
  end if;
  select * into c from fund_card where id = c.id;
  return c;
end $function$;
revoke execute on function card_create(uuid, int, text, text, uuid, uuid, date, date, date, text, text, numeric) from public;
CREATE OR REPLACE FUNCTION public.open_card(p_project uuid, p_year integer, p_card_no text, p_applied numeric, p_start date, p_cutoff date, p_settle date DEFAULT NULL::date, p_name text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p fund_project; cid uuid; c fund_card;
begin
  perform need_perm('card.manage');
  select * into p from fund_project where id = p_project for update;
  if not found then raise exception '项目不存在'; end if;
  if p.status <> 'active' then raise exception '项目已结题，不得再开经费卡'; end if;
  if p_year is null or p_year not between 2000 and 2100 then raise exception '请填写年度'; end if;
  if p_applied is not null and p_applied < 0 then raise exception '申请数不得为负数'; end if;
  if p_start is null or p_cutoff is null then raise exception '请填写下达日和单据截止日'; end if;
  if extract(year from p_start) <> p_year then raise exception '下达日须在 % 年内', p_year; end if;
  -- 开卡只有一条路（0430）：card_create 校验卡号、日期，建卡、铺科目、带进上一年的结转；opened 事件由 fund_card 上的触发器写
  c := card_create(p_project, p_year, p_card_no, p_name, null, null, p_start, p_cutoff, p_settle, null, null, p_applied);
  cid := c.id;
  return cid;
end $function$
;
CREATE OR REPLACE FUNCTION public.save_card(p_id uuid, p_card_no text, p_name text, p_template uuid, p_owner uuid, p_start date, p_cutoff date, p_settle date, p_end_rule text, p_rule_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare no text := btrim(coalesce(p_card_no, '')); n text := btrim(coalesce(p_name, ''));
  note text := nullif(btrim(coalesce(p_rule_note, '')), ''); c fund_card; cid uuid; k int;
begin
  perform need_role('finance','director');
  if no = '' then raise exception '请填写经费卡号'; end if;
  if length(no) > 40 then raise exception '经费卡号不得超过 40 个字符'; end if;
  if n = '' then raise exception '请填写经费卡名称'; end if;
  if length(n) > 60 then raise exception '经费卡名称不得超过 60 个字'; end if;
  if length(note) > 500 then raise exception '备注不得超过 500 个字'; end if;
  if not exists (select 1 from card_template where id = p_template) then raise exception '请选择科目模板'; end if;
  if p_owner is not null and not exists (select 1 from app_user where id = p_owner and active) then raise exception '负责人不存在或已停用'; end if;
  if p_start is null or p_cutoff is null then raise exception '请填写下达日和单据截止日'; end if;
  if p_cutoff < p_start then raise exception '单据截止日不得早于下达日'; end if;
  if p_settle is not null and p_settle < p_cutoff then raise exception '结清日不得早于单据截止日'; end if;
  if p_end_rule is null or p_end_rule not in ('recall','carry') then raise exception '到期处理仅限到期回收或结转'; end if;
  if exists (select 1 from fund_card where card_no = no and id is distinct from p_id and year = coalesce((select k.year from fund_card k where k.id = p_id), extract(year from p_start)::int)) then raise exception '已存在卡号为「%」的经费卡', no; end if;
  if p_id is null then
    -- 没有项目的散卡：同一个建卡函数（0430），触发器按卡建一个自动项目
    return (card_create(null, extract(year from p_start)::int, no, n, p_template, p_owner, p_start, p_cutoff, p_settle, p_end_rule, note, null)).id;
  end if;
  c := lock_card(p_id);
  if c.template_id <> p_template and (
       exists (select 1 from budget_line where card_id = p_id and amount > 0) or exists (select 1 from budget_change where card_id = p_id)
    or exists (select 1 from expense_request where card_id = p_id) or exists (select 1 from staff_assignment where card_id = p_id)) then
    raise exception '该经费卡已有预算、支出或人员经费，不得更换科目模板';
  end if;
  select count(*) into k from expense_request
    where card_id = p_id and status in ('pending','committed','at_school','returned') and eta_date > p_cutoff;
  if k > 0 then raise exception '有 % 笔在途支出的预计入账晚于新的单据截止日，请先处理相关支出', k; end if;
  if c.template_id <> p_template then
    delete from budget_line where card_id = p_id;
    insert into budget_line (card_id, subject_id, amount) select p_id, s.id, 0 from template_subject s where s.template_id = p_template;
  end if;
  update fund_card set card_no = no, name = n, template_id = p_template, owner_id = p_owner, start_date = p_start, cutoff_date = p_cutoff,
         settle_date = p_settle, end_rule = p_end_rule, rule_note = note, updated_at = now() where id = p_id;
  return p_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.register_school_issue(p_year integer, p_project uuid, p_card uuid, p_amounts jsonb DEFAULT NULL::jsonb, p_on date DEFAULT NULL::date, p_card_no text DEFAULT NULL::text, p_name text DEFAULT NULL::text, p_start date DEFAULT NULL::date, p_cutoff date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare y budget_year; p fund_project; c fund_card; iid uuid; created boolean := false; no text := btrim(coalesce(p_card_no, '')); nm text := nullif(btrim(coalesce(p_name, '')), '');
  subs uuid[]; it jsonb; sid uuid; amt numeric; total numeric := 0; a record; tgt uuid; nreq int := 0; who uuid; titles text;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后方可登记学校下达', p_year; end if;
  select * into p from fund_project where id = p_project for update;
  if not found then raise exception '项目不存在'; end if;
  if exists (select 1 from budget_issue where year = p_year and fund_project_id = p_project) then
    raise exception '「%」% 年度已登记学校下达，要改先撤销登记', p.name, p_year;
  end if;
  if p_card is not null then
    select * into c from fund_card where id = p_card for update;
    if not found or c.project_id <> p_project then raise exception '所选经费卡不属于这个项目'; end if;
    if c.status <> 'active' then raise exception '经费卡 % 已结清', c.card_no; end if;
    if c.start_date > budget_year_end(p_year) or c.cutoff_date < budget_year_start(p_year) then
      raise exception '经费卡 % 的有效期（% 至 %）与 % 年度不相交', c.card_no, c.start_date, c.cutoff_date, p_year;
    end if;
  else
    if p.status <> 'active' then raise exception '项目已结题，不得再开经费卡'; end if;
    if no = '' then raise exception '请选一张已有的经费卡，或填写新卡的卡号'; end if;
    -- 新卡走同一个建卡函数（0430）
    c := card_create(p_project, p_year, no, nm, null, null, coalesce(p_start, budget_year_start(p_year)), coalesce(p_cutoff, budget_year_end(p_year)), null, null, null, null);
    created := true;
  end if;
  subs := array(select card_subject_ids(c.id));
  insert into budget_issue (year, fund_project_id, card_id, card_created, granted_added, issued_on, issued_by)
  values (p_year, p_project, c.id, created, c.granted is not null, coalesce(p_on, app_today()), app_uid()) returning id into iid;
  -- 各科目下达数
  if p_amounts is null then
    insert into budget_issue_line (issue_id, subject_id, amount)
    select iid, x.subject_id, x.amount from budget_apply x where x.year = p_year and x.fund_project_id = p_project and x.subject_id = any (subs) and x.amount > 0;
  else
    if jsonb_typeof(p_amounts) <> 'array' then raise exception '各科目下达数要是一个列表'; end if;
    for it in select value from jsonb_array_elements(p_amounts) loop
      sid := nullif(it->>'subject_id', '')::uuid;
      begin amt := coalesce(nullif(it->>'amount', '')::numeric, 0); exception when others then raise exception '下达数要填数字'; end;
      if amt < 0 then raise exception '下达数不能为负数'; end if;
      if sid is null or not (sid = any (subs)) then raise exception '科目「%」不在经费卡 % 上', coalesce((select name from template_subject where id = sid), '?'), c.card_no; end if;
      if amt > 0 then
        insert into budget_issue_line (issue_id, subject_id, amount) values (iid, sid, amt)
        on conflict (issue_id, subject_id) do update set amount = budget_issue_line.amount + excluded.amount;
      end if;
    end loop;
  end if;
  select coalesce(sum(amount), 0) into total from budget_issue_line where issue_id = iid;
  -- 下达数加到卡的科目预算上（卡有当年下达数的先加下达数，科目明细合计不超过它）
  if c.granted is not null then update fund_card set granted = granted + total, updated_at = now() where id = c.id; end if;
  for a in select subject_id, amount from budget_issue_line where issue_id = iid loop
    insert into budget_line (card_id, subject_id, amount) values (c.id, a.subject_id, a.amount)
    on conflict (card_id, subject_id) do update set amount = budget_line.amount + excluded.amount;
  end loop;
  -- 挂卡：预算行的放法
  for a in select x.* from budget_allocation x join project_budget_line l on l.id = x.line_id join project_budget b on b.id = l.budget_id
           where b.year = p_year and x.fund_project_id = p_project and x.card_id is null and x.subject_id = any (subs) order by x.id loop
    select id into tgt from budget_allocation where line_id = a.line_id and fund_project_id = p_project and card_id = c.id and subject_id = a.subject_id;
    if tgt is null then
      update budget_allocation set card_id = c.id where id = a.id;
      insert into budget_issue_move (issue_id, kind, row_id, line_id, subject_id) values (iid, 'line', a.id, a.line_id, a.subject_id);
    else
      update budget_allocation set amount = amount + a.amount where id = tgt;
      delete from budget_allocation where id = a.id;
      insert into budget_issue_move (issue_id, kind, row_id, merged, line_id, subject_id) values (iid, 'line', tgt, a.amount, a.line_id, a.subject_id);
    end if;
  end loop;
  -- 挂卡：API 充值行
  for a in select * from budget_api_place where year = p_year and fund_project_id = p_project and card_id is null and subject_id = any (subs) order by q, id loop
    select id into tgt from budget_api_place where year = p_year and q = a.q and fund_project_id = p_project and card_id = c.id and subject_id = a.subject_id;
    if tgt is null then
      update budget_api_place set card_id = c.id where id = a.id;
      insert into budget_issue_move (issue_id, kind, row_id, q, subject_id) values (iid, 'api', a.id, a.q, a.subject_id);
    else
      update budget_api_place set amount = amount + a.amount where id = tgt;
      delete from budget_api_place where id = a.id;
      insert into budget_issue_move (issue_id, kind, row_id, merged, q, subject_id) values (iid, 'api', tgt, a.amount, a.q, a.subject_id);
    end if;
  end loop;
  -- 挂卡：等着的支出申请
  update expense_request r set card_id = c.id, issue_id = iid, updated_at = now()
  from project_budget_line l join project_budget b on b.id = l.budget_id
  where l.id = r.budget_line_id and b.year = p_year and r.fund_project_id = p_project and r.card_id is null
    and r.status not in ('rejected','released') and r.subject_id = any (subs);
  get diagnostics nreq = row_count;
  update labor_entry e set card_id = c.id, issue_id = iid
  from project_budget_line l join project_budget b on b.id = l.budget_id
  where l.id = e.line_id and b.year = p_year and e.fund_project_id = p_project and e.card_id is null and e.subject_id = any (subs);
  for who in select distinct requested_by from expense_request where issue_id = iid and requested_by is not null loop
    select string_agg('「' || title || '」', '、' order by created_at) into titles from expense_request where issue_id = iid and requested_by = who;
    perform notify_user(who, format('项目「%s」%s 年度的经费卡已由学校下达并登记（卡号 %s），支出申请%s可以继续审批', p.name, p_year, c.card_no, titles));
  end loop;
  if nreq > 0 then
    perform notify_perm('request.process', format('项目「%s」%s 年度已登记学校下达（卡号 %s），%s 笔等着经费卡的支出申请已挂上卡，可以继续审批', p.name, p_year, c.card_no, nreq));
  end if;
  return iid;
end $function$
;
CREATE OR REPLACE FUNCTION public.revise_fixed(p_line uuid, p_amount numeric, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l v_line; y budget_year; s numeric; over numeric; a record; cut numeric; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('director');
  -- 执行期改核定数只经调整申请一条路（0430）：联席会议决议生效后由 execute_fixed_change 调这里
  if coalesce(current_setting('app.fixed_path', true), '') <> 'fixed_change' then
    raise exception '执行期调整核定数须经联席会议表决：请在预算行上提交调整申请，决议生效后在议题页按决议调整';
  end if;
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  y := lock_year(l.year);
  if y.stage <> 'issued' then raise exception '预算下达后、年度决算前方可调整核定数'; end if;
  if p_amount is null or p_amount < 0 then raise exception '金额不得为空，且不得为负'; end if;
  if n is null then raise exception '请填写调整原因'; end if;
  if p_amount = l.fixed then raise exception '金额未变化'; end if;
  if p_amount < l.used then raise exception '该预算行已使用 %，核定数不得低于该数', l.used; end if;
  select coalesce(sum(fixed), 0) - l.fixed + p_amount into s from v_line where year = l.year;
  if s > y.fixed_total then raise exception '调整后各研究单元核定数合计 % 超过年度总预算 %', s, y.fixed_total; end if;
  over := l.allocated - p_amount;
  if over > 0 then
    for a in select x.id, x.amount, x.used from v_alloc x left join fund_card k on k.id = x.card_id where x.line_id = p_line
             order by (k.id is not null), case k.end_rule when 'carry' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date) desc loop
      exit when over <= 0;
      cut := least(over, a.amount - a.used);
      if cut >= a.amount then delete from budget_allocation where id = a.id;
      elsif cut > 0 then update budget_allocation set amount = amount - cut where id = a.id;
      end if;
      over := over - greatest(cut, 0);
    end loop;
  end if;
  update project_budget_line set fixed = p_amount where id = p_line;
  insert into budget_revision (line_id, old_amount, new_amount, note, revised_by) values (p_line, l.fixed, p_amount, n, app_uid());
  perform line_fixed_changed(p_line, l.fixed, p_amount, 'revise', n);
end $function$
;
CREATE OR REPLACE FUNCTION public.review_project(p_year integer, p_quarter integer, p_project uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare y budget_year; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('issued','closed') then raise exception '预算下达后方可复盘'; end if;
  if p_quarter is null or p_quarter not between 1 and 4 then raise exception '请选择预算期'; end if;
  if n is null then raise exception '请填写复盘结论'; end if;
  if not exists (select 1 from project_budget where year = p_year and project_id = p_project and status = 'submitted') then
    raise exception '该研究单元该年度无预算';
  end if;
  insert into budget_review (year, quarter, project_id, note, reviewed_by) values (p_year, p_quarter, p_project, n, app_uid())
  on conflict (year, quarter, project_id) do update set note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  -- 复盘结论只写 budget_review 一处（0430）：表上触发器写 topic.reviewed 事件，g_on_topic_reviewed 通知课题负责人；联席决议（motion_apply）写的同样走这条
end $function$
;
CREATE OR REPLACE FUNCTION public.advance_budget_year(p_year integer, p_action text, p_amount numeric DEFAULT NULL::numeric, p_on date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare y budget_year; s numeric; n int; nr int;
begin
  y := lock_year(p_year);
  -- 年度预算只走五步（0430）：方案与档次 → settle_tiers 评定完成 → 核算 → 'issue' 登记学校已下达 → 'final' 年度决算。
  -- 旧的截止申报、批准、报学校、录批复、核定（close/approve/apply/grant/fix）停用；退回评定统一走 unsettle_tiers
  if p_action in ('close','approve','apply','grant','fix') then
    raise exception '旧的报批步骤已停用：年度预算按方案、档次和评定办理（评定完成在「总预算与档次」）';
  elsif p_action = 'reopen' then
    if y.stage in ('summary','approved','applied','granted') then
      -- 停在旧步骤上的年度只能整体退回申报，改按档次评定
      perform need_role('director');
      update project_budget_line l set applied = null, fixed = null, adjust_note = null from project_budget b where b.id = l.budget_id and b.year = p_year;
      update budget_year set stage = 'declare', approved_by = null, approved_at = null, applied_on = null, granted_amount = null, granted_on = null where year = p_year;
      perform emit_event('budget_year', null, 'legacy_reopened', y.stage, 'declare', jsonb_build_object('year', p_year));
    elsif y.stage = 'fixed' then
      perform unsettle_tiers(p_year);
    else
      raise exception '当前阶段不可退回';
    end if;
  elsif p_action = 'issue' then
    perform need_role('finance','director');
    if y.stage <> 'fixed' then raise exception '评定完成后方可登记学校下达'; end if;
    select count(*), count(*) filter (where rejected_at is not null), coalesce(sum(fixed - allocated), 0) into n, nr, s from v_line where year = p_year and coalesce(fixed, 0) > allocated and (rejected_at is not null or not line_is_coin(id));
    if nr > 0 then raise exception '尚有 % 行核定数未放到项目·科目上（其中驳回 % 行），合计 %。驳回的行要等课题负责人调整、审核通过后再放', n, nr, s; end if;
    if n > 0 then raise exception '尚有 % 行核定数未放到项目·科目上，合计 %', n, s; end if;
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
    end loop;
    if school_issue_missing(p_year) is not null then
      raise exception '以下项目还没有登记学校下达：%。请在第 06 步逐个项目登记经费卡和下达数', school_issue_missing(p_year);
    end if;
    if school_issue_unattached(p_year) is not null then
      raise exception '以下项目还有放法科目对不上、没挂上卡：%。请回第 04 步改放到卡上有的科目，再撤销登记、重新登记', school_issue_unattached(p_year);
    end if;
    update budget_year set stage = 'issued', issued_by = app_uid(), issued_at = now() where year = p_year;
  elsif p_action = 'final' then
    perform need_role('director');
    if y.stage <> 'issued' then raise exception '预算下达并执行后方可办理年度决算'; end if;
    if app_today() <= budget_year_end(p_year) then raise exception '% 年度尚未结束，结束后方可办理年度决算', p_year; end if;
    select count(*) into n from v_line_use u join v_line l on l.id = u.line_id where l.year = p_year and u.pending;
    if n > 0 then raise exception '尚有 % 笔支出申请未审批，请先批准或驳回', n; end if;
    update budget_year set stage = 'closed', closed_by = app_uid(), closed_at = now() where year = p_year;
  else
    raise exception '无效操作';
  end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.unsettle_tiers(p_year integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare y budget_year;
begin
  perform need_perm('budget.approve');
  y := lock_year(p_year);
  if y.stage <> 'fixed' then raise exception '当前阶段不可撤回'; end if;
  if exists (select 1 from v_line where year = p_year and allocated > 0) then raise exception '已有预算行放到项目·科目上，请先撤回核算、清空再撤回'; end if;
  if not exists (select 1 from budget_tier where year = p_year) then raise exception '当前阶段不可撤回'; end if;
  update project_budget_line l set applied = null, fixed = null from project_budget b where b.id = l.budget_id and b.year = p_year;
  delete from project_cap where year = p_year;
  update project p set proposed = true, active = true from tier_pick k where k.year = p_year and k.kind = 'new' and p.id = k.project_id;
  update project p set proposed = true from tier_pick k where k.year = p_year and k.kind = 'new' and p.parent_id = k.project_id and p.active;
  update budget_year set stage = 'declare', fixed_total = null, fixed_by = null, fixed_at = null where year = p_year;
  perform emit_event('budget_year', null, 'tiers_unsettled', 'fixed', 'declare', jsonb_build_object('year', p_year));
end $function$
;
CREATE OR REPLACE FUNCTION public.set_user_kind(p_user uuid, p_kind text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform need_role('finance','director');
  if p_kind is not null and p_kind not in ('teacher','postdoc','phd','master','ra','ri','visitor') then raise exception '身份仅限教师、博士后、博士、硕士、研究助理、研究实习生或访问学生'; end if;
  if not exists (select 1 from app_user where id = p_user) then raise exception '用户不存在'; end if;
  -- 人员类别只写人员档案一处（0430），账号上的 kind 由 trg_person_sync 跟着改；没有档案的账号先建档案
  update person set kind = p_kind, updated_at = now() where user_id = p_user;
  if not found then raise exception '这个账号还没有人员档案，请先在「人员」里登记档案并关联账号，再改类别'; end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.check_user_change(p_user uuid, p_role text, p_active boolean)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare ps person; a boolean; was boolean;
begin
  if p_role is null or p_role not in ('finance','director','leader','member') then
    raise exception '角色仅限财务岗、中心负责人、课题/研究单元负责人或成员';
  end if;
  if p_user = app_uid() and (p_role <> 'director' or not coalesce(p_active, true)) then
    raise exception '不得停用本人账号或变更本人角色，请由另一位中心负责人操作';
  end if;
  -- 账号启停与人员档案互校（0430）：档案已离开的不能直接启用，档案在岗的不能直接停用；离开和回来都在人员档案办
  select * into ps from person where user_id = p_user;
  if found and p_user is not null then
    a := coalesce(p_active, true);
    was := coalesce((select active from app_user where id = p_user), a);
    if a and not was and ps.status not in ('active','offroll') then
      raise exception '「%」的人员档案是%，不能直接启用账号：请在人员档案改回在岗', ps.name, case ps.status when 'left' then '已离开' when 'pending' then '待确认' else '已忽略' end;
    end if;
    if not a and was and ps.status in ('active','offroll') then
      raise exception '「%」的人员档案在岗，不能直接停用账号：离开请在人员档案办理离开', ps.name;
    end if;
  end if;
end $function$
;
-- 建场次的唯一写入处（0430）：schedule_session（排期）、series_materialize（按规则生成）、calendar_pull_save（中心日历上读到的）、open_meeting（临时开会补建）都调它。
-- 同一规则同一天已有的不重建（返回空）；p_enqueue 为真时排进写日历的队列。session.created 事件由 meeting_session 上的 trg_session_created 写
create or replace function session_create(r meeting_session, p_enqueue boolean default false)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_id uuid;
begin
  if r.kind is null or r.held_on is null then raise exception '场次要有会议类别和日期'; end if;
  insert into meeting_session (kind, seminar, course, series_id, slot, held_on, starts_at, minutes, cfp_until, theme, note, source, scheduled_by, cfp_basis,
                               cal_event_id, cal_url, cal_start, cal_end, cal_seen_at, zoom_id, zoom_pwd, cal_title, cal_exception)
  values (r.kind, r.seminar, r.course, r.series_id, r.slot, r.held_on, r.starts_at, coalesce(r.minutes, 120), r.cfp_until, r.theme, r.note, coalesce(r.source, 'zhengze'), r.scheduled_by, r.cfp_basis,
          r.cal_event_id, r.cal_url, r.cal_start, r.cal_end, r.cal_seen_at, r.zoom_id, r.zoom_pwd, r.cal_title, r.cal_exception)
  on conflict (series_id, slot) do nothing
  returning id into v_id;
  if v_id is not null and p_enqueue then perform calendar_enqueue(v_id, 'upsert'); end if;
  return v_id;
end $function$;
revoke execute on function session_create(meeting_session, boolean) from public;
CREATE OR REPLACE FUNCTION public.schedule_session(p_kind text, p_seminar text, p_on date, p_time text, p_minutes integer, p_cfp_on date DEFAULT NULL::date, p_cfp_time text DEFAULT NULL::text, p_theme text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st timestamptz; cfp timestamptz; th text := nullif(btrim(coalesce(p_theme, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; ns meeting_session;
  sem text := case when p_kind = 'seminar' then p_seminar end; crs text := case when p_kind = 'training' then p_seminar end;
begin
  if not can_run_meeting(p_kind, p_seminar) then raise exception '研讨会由该研讨会的组织者、讲座和课程由人事岗、联席会议由中心助理排期' using errcode = '42501'; end if;
  if p_kind not in ('lecture','seminar','council','finance','training') then raise exception '会议类别不对'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if p_kind = 'training' and not exists (select 1 from course where code = crs) then raise exception '课程不存在'; end if;
  st := session_ts(p_on, p_time);
  if st is null then raise exception '请填写开始时间（北京时间）'; end if;
  if st <= app_now() then raise exception '开始时间须晚于现在'; end if;
  if coalesce(p_minutes, 0) not between 15 and 480 then raise exception '时长在 15 到 480 分钟之间'; end if;
  if p_kind = 'seminar' then
    -- 报告截止空着的，默认开会前 2 小时（0258）
    cfp := case when p_cfp_on is null then st - interval '2 hours' else session_ts(p_cfp_on, coalesce(nullif(btrim(coalesce(p_cfp_time, '')), ''), '23:59')) end;
    if cfp >= st then raise exception '报告截止须早于开会时间'; end if;
    if cfp <= app_now() then raise exception '报告截止须晚于现在'; end if;
  end if;
  if p_kind = 'training' and th is null then th := (select name from course where code = crs); end if;
  if th is not null and length(th) > 120 then raise exception '主题不得超过 120 个字'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if (p_kind <> 'training' and session_clash(p_kind, sem, st, p_on, null))
     or (p_kind = 'training' and exists (select 1 from meeting_session m where m.kind = 'training' and m.course = crs and m.status in ('scheduled','open')
             and m.starts_at is not null and abs(extract(epoch from m.starts_at - st)) < 7200)) then raise exception '前后两小时内已排了一场，请改那一场'; end if;
  ns.kind := p_kind; ns.seminar := sem; ns.course := crs; ns.held_on := p_on; ns.starts_at := st; ns.minutes := p_minutes; ns.cfp_until := cfp;
  ns.theme := th; ns.note := nt; ns.scheduled_by := app_uid(); ns.source := 'zhengze';
  v_id := session_create(ns, true);
  -- 征稿（联席会议通知）在开会前 72 小时由定时任务发，日历上的视频会议建好后连同会议链接一起发；已不足 72 小时、又没设中心日历的当即发
  if session_soon(st) and (select value #>> '{}' from path_param where key = 'calendar_id') is null then perform session_send_cfp(v_id); end if;
  return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.series_materialize()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r meeting_series; d date; k int := 0; v_id uuid; from_d date := token_period(app_today()); ns meeting_session;
begin
  for r in select * from meeting_series where active loop
    d := r.anchor + (greatest(0, ceil((from_d - r.anchor) / 14.0))::int * 14);
    while d <= app_today() + 56 loop
      ns := null;
      ns.kind := r.kind; ns.series_id := r.id; ns.slot := d; ns.held_on := d; ns.minutes := r.minutes; ns.theme := r.title; ns.source := 'series';
      ns.starts_at := case when r.start_time is not null then (d + r.start_time) at time zone 'Asia/Shanghai' end;
      v_id := session_create(ns, true);
      if v_id is not null then k := k + 1; end if;
      d := d + 14;
    end loop;
  end loop;
  return k;
end $function$
;
CREATE OR REPLACE FUNCTION public.calendar_pull_save(p_items jsonb)
 RETURNS TABLE(session_id uuid, cal_event_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare it jsonb; m meeting_session; ns meeting_session; ids text[]; st timestamptz; en timestamptz; mins int; mk record; cfp timestamptz; u text; d date; zid text; zpw text; ti text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select coalesce(array_agg(x->>'id'), '{}') into ids from jsonb_array_elements(coalesce(p_items, '[]')) x where coalesce(x->>'status', '') <> 'cancelled';
  -- 先办没取消的、再办取消的：删了重建的新日程先对上原排期（0295）
  for it in select x from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality t(x, i) order by coalesce(x->>'status', '') = 'cancelled', i loop
    if coalesce(it->>'id', '') = '' or length(it->>'id') > 200 then continue; end if;
    st := case when jsonb_typeof(it->'start') = 'number' then to_timestamp((it->>'start')::bigint) end;
    en := case when jsonb_typeof(it->'end') = 'number' then to_timestamp((it->>'end')::bigint) end;
    mins := case when st is not null and en is not null then least(480, greatest(15, (extract(epoch from en - st) / 60)::int)) end;
    u := case when it->>'url' ~ '^https://\S+$' and length(it->>'url') <= 500 then it->>'url' end;
    ti := nullif(left(btrim(coalesce(it->>'summary', '')), 200), '');
    -- 日程里写着 Zoom 的：以 Zoom 为准，链接用写着的 Zoom 链接，没有就用会议号拼；密码另存，不进链接
    zid := case when regexp_replace(coalesce(it->>'zoom_id', ''), '[ -]', '', 'g') ~ '^[0-9]{9,12}$' then regexp_replace(it->>'zoom_id', '[ -]', '', 'g') end;
    zpw := case when zid is not null and it->>'zoom_pwd' ~ '^[A-Za-z0-9]{1,20}$' then it->>'zoom_pwd' end;
    if zid is not null then
      u := case when it->>'zoom_url' ~* '^https://([a-z0-9-]+\.)*zoom\.(us|com\.cn)/j/[0-9]{9,12}$' then it->>'zoom_url' else 'https://zoom.us/j/' || zid end;
    end if;
    select * into m from meeting_session where meeting_session.cal_event_id = it->>'id' for update;
    if not found then
      if it->>'status' = 'cancelled' or st is null or st <= app_now() then continue; end if;
      select * into mk from calendar_match(it->>'summary');
      if mk.kind is null then continue; end if;
      d := (st at time zone 'Asia/Shanghai')::date;
      -- 同一类会：还在排着的（前后两小时，或同一天）；同步时取消、取消通知还没发的同一天那一场（0295）
      select * into m from meeting_session x where x.kind = mk.kind and x.seminar is not distinct from mk.seminar
        and (x.status = 'scheduled' or (x.status = 'cancelled' and x.cal_gone_at is not null and x.held_on = d))
        and (x.cal_event_id is null or not (x.cal_event_id = any(ids)))
        and ((x.starts_at is not null and abs(extract(epoch from x.starts_at - st)) < 7200) or (x.held_on = d and (x.starts_at is null or x.cal_event_id is not null or x.cal_gone_at is not null)))
        order by (x.status <> 'scheduled'), (x.cal_event_id is null and x.cal_gone_at is null), abs(extract(epoch from coalesce(x.starts_at, st) - st)) limit 1 for update;
      if not found then
        -- 报告截止开会前 2 小时；已过的就是已截止（0295）。排期人为系统（scheduled_by 空、来源中心日历），由 session.created 通知排期岗位
        cfp := case when mk.kind = 'seminar' then st - interval '2 hours' end;
        ns := null;
        ns.kind := mk.kind; ns.seminar := mk.seminar; ns.held_on := d; ns.starts_at := st; ns.minutes := coalesce(mins, 60); ns.cfp_until := cfp; ns.source := 'calendar';
        ns.cal_event_id := it->>'id'; ns.cal_url := u; ns.cal_start := st; ns.cal_end := en; ns.cal_seen_at := now();
        ns.cfp_basis := case when mk.kind = 'seminar' then app_now() end; ns.zoom_id := zid; ns.zoom_pwd := zpw; ns.cal_title := ti;
        ns.cal_exception := case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean end;
        perform session_create(ns, false);
        continue;
      end if;
      -- 同步时取消的：恢复原排期，当作改期（报告、议程、征稿状态都在，不发取消通知）
      if m.status = 'cancelled' then
        update meeting_session set cal_gone_at = null where id = m.id;
        perform session_set_status(m.id, 'scheduled', '中心日历上的日程已恢复');
        update calendar_job set last_error = null where calendar_job.session_id = m.id and last_error = '日历上的日程已删除';
        m.status := 'scheduled';
      end if;
      -- 对上了：日历上已有，正则这边待写入的新建作废（不另建日程）；时间、会议链接以日历为准
      delete from calendar_job where calendar_job.session_id = m.id and status = 'queued' and m.cal_event_id is null;
      update meeting_session set cal_event_id = it->>'id', own_event = false, cal_start = null, cal_end = null, cal_url = u where id = m.id;
    end if;
    update meeting_session set cal_seen_at = now(), zoom_id = zid, zoom_pwd = zpw,
      cal_url = case when zid is null and m.zoom_id is not null then u else coalesce(u, cal_url) end,
      cal_title = coalesce(ti, cal_title),
      cal_exception = case when jsonb_typeof(it->'is_exception') = 'boolean' then (it->>'is_exception')::boolean else cal_exception end
    where id = m.id;
    if it->>'status' = 'cancelled' then perform calendar_event_gone(m.id); continue; end if;
    if m.status = 'scheduled' and st is not null and (st is distinct from m.cal_start or en is distinct from m.cal_end or m.cal_event_id is distinct from it->>'id')
       and not exists (select 1 from calendar_job j where j.session_id = m.id and j.status = 'queued') then
      update meeting_session set cal_start = st, cal_end = en where id = m.id;
      if st > app_now() and (st is distinct from m.starts_at or mins is distinct from m.minutes) then
        -- 报告截止：原是默认的按新时间开会前 2 小时，组织者自己定的按原来的提前量挪（0295）
        cfp := case when m.kind = 'seminar' then case when m.cfp_until = m.starts_at - interval '2 hours' then st - interval '2 hours' else st - (m.starts_at - m.cfp_until) end end;
        if m.kind = 'seminar' and cfp is null then cfp := st - interval '2 hours'; end if;   -- 原来没有开会时间或截止的，按开会前 2 小时
        update meeting_session set held_on = (st at time zone 'Asia/Shanghai')::date, starts_at = st, minutes = coalesce(mins, minutes), cfp_until = cfp, moved = true, updated_at = now() where id = m.id;
        perform session_notify_change(m.id, m.starts_at, m.cfp_until);
      end if;
    end if;
  end loop;
  return query select x.id, x.cal_event_id from meeting_session x
    where x.cal_event_id is not null and x.status = 'scheduled' and not (x.cal_event_id = any(ids)) and x.held_on between app_today() and app_today() + 59
      and not exists (select 1 from calendar_job j where j.session_id = x.id and j.status = 'queued');
end $function$
;
CREATE OR REPLACE FUNCTION public.open_meeting(p_kind text, p_seminar text DEFAULT NULL::text, p_title text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; c text; t text := nullif(btrim(coalesce(p_title, '')), ''); ss meeting_session; ns meeting_session;
  sem text := case when p_kind = 'seminar' then p_seminar end; crs text := case when p_kind = 'training' then p_seminar end; sid uuid;
begin
  if p_kind not in ('lecture','seminar','council','finance','training','other') then raise exception '会议类别不对'; end if;
  if p_kind = 'other' and t is null then raise exception '自建会议请写明题目'; end if;
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_kind = 'seminar' and not exists (select 1 from seminar where code = p_seminar) then raise exception '研讨会不存在'; end if;
  if p_kind = 'training' and not exists (select 1 from course where code = crs) then raise exception '课程不存在'; end if;
  if p_kind <> 'other' and not can_run_meeting(p_kind, p_seminar) then raise exception '讲座和课程由人事岗、研讨会由组织者、联席会议由中心助理、财务人事会议由秘书岗或中心负责人开会' using errcode = '42501'; end if;
  if t is not null and length(t) > 120 then raise exception '题目不得超过 120 个字'; end if;
  -- 这一类会（这个研讨会、这门课）已有开着的一场：进那一场，不另开（0289）
  if p_kind <> 'other' then
    select e.id into v_id from attend_event e where e.kind = p_kind and e.seminar is not distinct from sem and e.course is not distinct from crs and e.ended_at is null
    order by exists (select 1 from meeting_session m where m.event_id = e.id) desc, e.started_at desc limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  if exists (select 1 from attend_event where kind = p_kind and seminar is not distinct from sem and course is not distinct from crs and ended_at is null
             and (p_kind <> 'other' or recorded_by = app_uid())) then
    raise exception '这一类会还有一场没有散会，请先散会'; end if;
  if p_kind <> 'other' then
    select * into ss from meeting_session m where m.kind = p_kind and m.seminar is not distinct from sem and m.course is not distinct from crs and m.status = 'scheduled'
      and ((m.starts_at is not null and m.starts_at between app_now() - interval '2 hours' and app_now() + interval '2 hours') or (m.starts_at is null and m.held_on = app_today()))
      order by abs(extract(epoch from coalesce(m.starts_at, app_now()) - app_now())) limit 1 for update;
  end if;
  c := meeting_new_code();
  insert into attend_event (kind, seminar, course, held_on, title, recorded_by, started_at, code, code_until)
  values (p_kind, sem, crs, app_today(), coalesce(t, case when p_kind <> 'seminar' then ss.theme end, case when p_kind = 'training' then (select name from course where code = crs) end),
          app_uid(), now(), c, now() + interval '3 hours') returning attend_event.id into v_id;
  if ss.id is not null then perform session_link_event(ss.id, v_id);
  elsif p_kind <> 'other' then
    -- 临时开的：补建一场，签到通知和现场卡片照常
    ns.kind := p_kind; ns.seminar := sem; ns.course := crs; ns.held_on := app_today(); ns.starts_at := app_now();
    ns.minutes := case p_kind when 'seminar' then 90 when 'council' then 60 when 'finance' then 60 else 120 end;
    ns.cfp_until := case when p_kind = 'seminar' then app_now() - interval '1 minute' end;
    ns.theme := case when p_kind <> 'seminar' then coalesce(t, case when p_kind = 'training' then (select name from course where code = crs) end) end;
    ns.source := 'adhoc'; ns.scheduled_by := app_uid();
    sid := session_create(ns, false);
    perform session_link_event(sid, v_id);
  end if;
  return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.set_secret(p_kind text, p_id uuid, p_cipher text, p_hint text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare un project; fresh boolean;
begin
  perform need_perm('secret.manage');
  if p_kind = 'resource' then
    if not exists (select 1 from resource where id = p_id) then raise exception '资源不存在'; end if;
  elsif p_kind = 'allocation' then
    if not exists (select 1 from resource_allocation where id = p_id and returned_on is null) then raise exception '分配记录不存在或已经收回'; end if;
  elsif p_kind = 'unit' then
    select * into un from project where id = p_id;
    if not found or un.layer <> 'paper' or not un.active or un.proposed then raise exception '研究单元不存在或未成立'; end if;
    if p_cipher is not null and p_cipher <> '' and exists (select 1 from unit_key_off where project_id = p_id) then
      raise exception '这个研究单元的对账已暂停（key 已删除），先点「恢复对账」再保存 key';
    end if;
  else raise exception '无效对象';
  end if;
  if p_cipher is null or p_cipher = '' then
    -- 研究单元的 key 清空与「删除 key」同一条路（0430）：写 unit_key_off、建操作单交对账机器人作废、通知负责人
    if p_kind = 'unit' then
      if exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_id) then perform request_unit_key_op(p_id, 'delete', '资源岗清空 key'); end if;
      return;
    end if;
    delete from secret where owner_kind = p_kind and owner_id = p_id;
    return;
  end if;
  if p_cipher !~ '^v1\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$' then raise exception '密钥未经加密，拒绝保存'; end if;
  if length(p_hint) > 40 then raise exception '掩码过长'; end if;
  fresh := not exists (select 1 from secret where owner_kind = p_kind and owner_id = p_id);
  insert into secret (owner_kind, owner_id, cipher, hint, set_by) values (p_kind, p_id, p_cipher, p_hint, app_uid())
  on conflict (owner_kind, owner_id) do update set cipher = excluded.cipher, hint = excluded.hint, set_by = excluded.set_by, set_at = now();
  if p_kind = 'unit' then
    delete from unit_key_due where project_id = p_id;
    perform notify_user(x.u, format('研究单元「%s」的 API key %s，名单内成员在研究单元页「池子与成果 › 名义币」取用，每次取用均有记录', un.name, case when fresh then '已发放' else '已更换，旧 key 作废' end))
    from (select un.owner_id as u where un.owner_id is not null
          union select m.user_id from project_member m where m.project_id = p_id and m.left_on is null) x;
  end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.submit_project_request(p_line uuid, p_type uuid, p_title text, p_amount numeric, p_eta date, p_emergency boolean DEFAULT false, p_path text DEFAULT NULL::text, p_unit uuid DEFAULT NULL::uuid, p_item uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare nfp uuid; nsub uuid; et expense_type; wm text := ''; tgt uuid; l v_line; y budget_year; c record; v text; why text := ''; rid uuid; pick record; qid uuid; tn text;
  pj project; ov numeric := 0; st text; me uuid := app_uid(); mine boolean; others boolean; r expense_request; ln text;
  ids uuid[] := '{}'; parts jsonb := '[]'; e jsonb; left_amt numeric; x numeric; g uuid; i int := 0; n int; cs record; tot_ok numeric := 0;
  total numeric;
begin
  perform need_role('finance','director','leader','member');
  if exists (select 1 from project_budget_line bpl join budget_category bc on bc.id = bpl.category_id where bpl.id = p_line and bc.coin) then
    raise exception '拦截：「算力与模型接口」科目用于兑换名义币，不走支出申请。请由课题负责人在课题页把这一科目的预算兑换成名义币，记入研究单元的账上，再换 API 额度或 GPU 卡时';
  end if;
  if line_is_labor(p_line) then
    raise exception '拦截：劳务费通过工资表发放，请在课题页提报劳务';
  end if;
  if coalesce((select finance_only from expense_type where id = p_type), false) and not (has_perm('ledger.post') or has_perm('card.manage')) then
    raise exception '拦截：「%」由财务岗统一办理，课题不提交这类支出。使用接口额度请到「资源申领」申请，计入课题预算、不动经费卡', (select name from expense_type where id = p_type);
  end if;
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  select * into y from budget_year where year = l.year;
  if y.stage = 'closed' then raise exception '拦截：% 年度已决算，不得再支出', l.year; end if;
  if not line_live(l.id) then
    if y.stage <> 'issued' then
      perform line_block_raise('topic_not_issued', p_line, p_amount,
        format('拦截：%s 年度预算尚未下达到这个课题（课题未核算完成），财务岗核算完成后方可支出', l.year));
    end if;
    raise exception '拦截：该预算属 % 年度，仅可在当年支出', l.year;
  end if;
  perform set_config('app.budget_year', l.year::text, true);
  select * into pj from project where id = l.project_id;
  if not pj.active then raise exception '拦截：研究单元已停用'; end if;
  tgt := expense_owner(pj.id, p_unit);
  if line_is_asset(p_line) then
    if p_item is null then raise exception '拦截：设备行的支出申请要选资源计划里的一项（买的是哪一项）。资源计划还没有的，请课题负责人先在课题页填上'; end if;
    if not exists (select 1 from budget_line_item where id = p_item and line_id = p_line) then raise exception '拦截：所选资源计划不属于这一预算行'; end if;
  elsif p_item is not null then
    raise exception '只有设备行的支出申请要选资源计划';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception '金额须大于 0'; end if;
  if l.used + p_amount > coalesce(l.fixed, 0) then
    if pj.kind = 'public' then
      raise exception '拦截：该预算行核定 %，已用 %，剩余 %，不足 %。如需追加请在季度复盘时提出', l.fixed, l.used, l.fixed - l.used, p_amount;
    end if;
    if p_emergency then raise exception '拦截：超出预算的支出不得使用紧急通道'; end if;
    ov := l.used + p_amount - coalesce(l.fixed, 0);
  end if;
  select name into tn from expense_type where id = p_type;
  for c in select a.card_id, a.subject_id, a.amount - a.used as rest, k.card_no, k.start_date, k.cutoff_date, k.status
           from v_alloc a join fund_card k on k.id = a.card_id
           where a.line_id = p_line
           order by case k.end_rule when 'recall' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date), k.card_no loop
    select x.verdict into v from v_reimb_rule x where x.card_id = c.card_id and x.expense_type_id = p_type;
    if c.status <> 'active' then why := why || c.card_no || ' 已结清；'; wm := wm || '经费卡已结清；';
    elsif ov = 0 and c.rest < p_amount then
      why := why || c.card_no || ' 下达的预算仅剩 ' || c.rest || '；'; wm := wm || '下达到经费卡的预算仅剩 ' || c.rest || ' 元；';
      -- 可以拆单的份：卡在用、已生效、截止日来得及、能列支，取剩余和可用额度的小者
      if c.rest > 0 and app_today() >= c.start_date and p_eta <= c.cutoff_date and v is distinct from 'no' then
        x := least(c.rest, coalesce(avail(c.card_id, c.subject_id), 0));
        if x > 0 then parts := parts || jsonb_build_object('card_id', c.card_id, 'subject_id', c.subject_id, 'amount', x); tot_ok := tot_ok + x; end if;
      end if;
    elsif app_today() < c.start_date then why := why || c.card_no || ' ' || c.start_date || ' 方下达；'; wm := wm || '经费卡 ' || c.start_date || ' 才生效；';
    elsif p_eta > c.cutoff_date then why := why || c.card_no || ' 单据 ' || c.cutoff_date || ' 截止；'; wm := wm || '预计入账日晚于经费卡的单据截止日 ' || c.cutoff_date || '；';
    elsif v = 'no' then why := why || c.card_no || ' 不能列支「' || coalesce(tn, '') || '」；'; wm := wm || '下达的经费卡不能列支「' || coalesce(tn, '') || '」；';
    elsif coalesce(avail(c.card_id, c.subject_id), 0) < p_amount then
      why := why || c.card_no || ' 该科目可用额度不足；'; wm := wm || '经费卡该科目可用额度不足；';
      x := least(c.rest, coalesce(avail(c.card_id, c.subject_id), 0));
      if x > 0 then parts := parts || jsonb_build_object('card_id', c.card_id, 'subject_id', c.subject_id, 'amount', x); tot_ok := tot_ok + x; end if;
    else pick := c; exit;
    end if;
  end loop;
  if pick is null then
    -- 还没挂卡的份（核算放在项目 · 科目上，学校还没下达卡号）：剩余够的照样提交，批准时须有卡
    select a.fund_project_id, a.subject_id into nfp, nsub from v_alloc a
    where a.line_id = p_line and a.card_id is null and ov = 0 and a.amount - a.used >= p_amount
    order by a.amount - a.used desc, a.fund_project_id, a.subject_id limit 1;
  end if;
  -- 单张卡不够、几张卡加起来够：按卡拆单（紧急通道不拆）
  if pick is null and nfp is null and ov = 0 and jsonb_array_length(parts) >= 2 and tot_ok >= p_amount then
    if p_emergency then
      perform line_block_raise('need_split', p_line, p_amount, '拦截：这一行的预算分放在几张经费卡上，单张卡都不够，要拆成几笔；紧急通道不拆单，请不用紧急通道提交');
    end if;
  elsif pick is null and nfp is null then
    -- 说明原因
    select * into cs from line_card_state(p_line);
    if cs.settled_rest > 0 and cs.active_rest + cs.cardless_rest < p_amount then
      perform line_block_raise('card_settled', p_line, p_amount,
        case when has_perm('read.finance') then '拦截：这一行的预算还挂在已结清的经费卡上。' || why else '拦截：这一行的预算还挂在已结清的经费卡上，要改挂到在用的卡' end);
    end if;
    if coalesce(l.fixed, 0) > l.allocated and coalesce(l.fixed, 0) - l.used >= p_amount then
      perform line_block_raise('topup_pending', p_line, p_amount,
        format('拦截：这一行的核定数调高了 %s 元，还没补放到经费卡，补放前只能用已放的部分（剩余 %s 元）',
          to_char(coalesce(l.fixed, 0) - l.allocated, 'FM999,999,990.00'), to_char(greatest(cs.active_rest + cs.cardless_rest, 0), 'FM999,999,990.00')));
    end if;
    if why = '' and exists (select 1 from budget_allocation where line_id = p_line and card_id is null) then
      perform line_block_raise('not_placed', p_line, p_amount, format('拦截：该预算行放到项目·科目上的数剩余不足 %s，请联系财务岗', p_amount));
    end if;
    if why = '' then perform line_block_raise('not_placed', p_line, p_amount, '拦截：该预算行尚未下达至经费卡，请联系财务岗'); end if;
    -- 经费卡的细节只说给看得到卡的人
    if not has_perm('read.finance') then perform line_block_raise('card_rule', p_line, p_amount, '拦截：这笔支出暂时不能列支。' || wm || '请联系财务岗'); end if;
    perform line_block_raise('card_rule', p_line, p_amount, '拦截：该预算行下达的经费卡均无法列支该笔支出。' || why);
  end if;
  perform set_config('app.via_line', '1', true);
  if pick is null and nfp is null then
    -- 拆单：按卡的顺序取，直到够数
    if p_path = '直采' and p_amount > 50000 then raise exception '拦截：直采单件上限 5 万（拆单按合计计算），请改用分散采购'; end if;
    g := gen_random_uuid(); left_amt := p_amount;
    n := 0;
    for e in select * from jsonb_array_elements(parts) loop
      exit when left_amt <= 0; n := n + 1; left_amt := left_amt - (e->>'amount')::numeric;
    end loop;
    left_amt := p_amount;
    for e in select * from jsonb_array_elements(parts) loop
      exit when left_amt <= 0;
      i := i + 1;
      x := least((e->>'amount')::numeric, left_amt);
      rid := submit_request((e->>'card_id')::uuid, (e->>'subject_id')::uuid, p_type, btrim(coalesce(p_title, '')) || format('（拆单 %s/%s）', i, n), x, p_eta, false, p_path);
      if i > 1 then delete from procurement where request_id = rid; end if;
      update expense_request set split_group = g where id = rid;
      ids := ids || rid; left_amt := left_amt - x;
    end loop;
  elsif pick is null then
    if p_emergency then raise exception '拦截：该预算行还没有经费卡，不能走紧急通道'; end if;
    select * into et from expense_type where id = p_type;
    if et.required_path is not null and p_path is distinct from et.required_path then
      raise exception '拦截：「%」须通过%办理', et.name, et.required_path;
    end if;
    if p_path = '直采' and p_amount > 50000 then raise exception '拦截：直采单件上限 5 万，请改用分散采购'; end if;
    insert into expense_request (card_id, fund_project_id, subject_id, expense_type_id, title, amount, eta_date, emergency, status, requested_by)
    values (null, nfp, nsub, p_type, p_title, p_amount, p_eta, false, 'pending', me)
    returning id into rid;
    if p_path is not null then
      insert into procurement (request_id, path, stages) values (rid, p_path, case p_path when '分散采购' then 6 else 4 end);
    end if;
    perform log_event(rid, 'submit', '该预算行还没有经费卡，学校下达登记卡号后再批');
    ids := array[rid];
  else
    rid := submit_request(pick.card_id, pick.subject_id, p_type, p_title, p_amount, p_eta, p_emergency, p_path);
    ids := array[rid];
  end if;
  perform set_config('app.via_line', '', true);
  rid := ids[1];
  update expense_request set project_id = tgt, budget_line_id = p_line, line_item_id = p_item where id = any (ids);
  select id into qid from morningstar_quota where project_id = l.project_id and year = l.year;
  if qid is not null then
    for i in 1 .. cardinality(ids) loop perform attach_quota(ids[i], qid); end loop;
  end if;
  select * into r from expense_request where id = rid;
  total := (select sum(amount) from expense_request where id = any (ids));
  ln := case when cardinality(ids) > 1 then format('按经费卡拆成 %s 笔，合计 %s 元', cardinality(ids), to_char(total, 'FM999,999,999,990.00')) end;
  if pj.kind <> 'public' and r.status = 'pending' then
    mine := has_perm('request.confirm', tgt);
    others := exists (select 1 from app_user u where u.active and u.id <> me and user_perm(u.id, 'request.confirm', tgt));
    if others then st := 'confirm';
    elsif ov > 0 or not mine then st := 'director';
    else st := 'check';
    end if;
    update expense_request set step = st, over_amount = case when id = rid then ov else 0 end,
           self_confirmed = (mine and not others), confirmed_by = case when mine and not others then me end,
           confirmed_at = case when mine and not others then now() end
    where id = any (ids);
    select * into r from expense_request where id = rid;
  end if;
  -- 通知不在这里发（0430）：写 line_submitted 事件，g_on_line_submitted 按下一步通知确认人、中心负责人或财务岗
  perform emit_event('expense_request', rid, 'line_submitted', null, r.status, jsonb_build_object(
    'ids', to_jsonb(ids), 'step', st, 'over', ov, 'public', pj.kind = 'public', 'unit', tgt, 'purpose', l.purpose,
    'split', case when cardinality(ids) > 1 then format('按经费卡拆成 %s 笔，合计 %s 元', cardinality(ids), to_char(total, 'FM999,999,999,990.00')) end));
  return rid;
end $function$
;

-- 复盘结论写入即发事件（review_project 和联席决议两处写 budget_review）
create or replace function trg_budget_review_event()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform emit_event('topic', new.project_id, 'reviewed', null, null, jsonb_build_object('year', new.year, 'quarter', new.quarter, 'note', new.note,
    'source', case when new.reviewed_by is null then 'council' else 'direct' end));
  return null;
end $function$;
drop trigger if exists review_event on budget_review;
create trigger review_event after insert or update on budget_review for each row execute function trg_budget_review_event();

create or replace function g_on_topic_reviewed(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare p project; yr int := (e.data->>'year')::int; qt int := (e.data->>'quarter')::int;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.owner_id is null then return; end if;
  -- 联席决议写的：提交人就是课题负责人时，motion_apply 已告诉过他
  if e.data->>'source' = 'council' and exists (select 1 from period_report r where r.project_id = p.id and r.year = yr and r.quarter = qt and r.submitted_by = p.owner_id) then return; end if;
  perform notify_user_link(p.owner_id, format('课题「%s」%s 年第 %s 预算期的复盘结论：%s', p.name, yr, qt, e.data->>'note'), '#/project/' || p.id, null);
end $function$;
revoke execute on function g_on_topic_reviewed(object_event) from public;

create or replace function g_on_line_submitted(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare r expense_request; ln text := e.data->>'split'; me uuid := e.actor; tgt uuid := nullif(e.data->>'unit', '')::uuid;
  ov numeric := coalesce(nullif(e.data->>'over', '')::numeric, 0); st text := e.data->>'step';
begin
  select * into r from expense_request where id = e.obj_id;
  if not found then return; end if;
  if coalesce((e.data->>'public')::boolean, false) then
    perform notify_role('director', '待审批：' || req_msg(r) || coalesce('。' || ln, ''));
    return;
  end if;
  -- 紧急通道直接承诺的，由 trg_notify_request 通知
  if r.status <> 'pending' then return; end if;
  ln := nullif(concat_ws('。', case when ov > 0 then format('超出预算行「%s」%s 元', e.data->>'purpose', to_char(ov, 'FM999,999,999,990.00')) end, ln), '');
  if st = 'confirm' then
    perform notify_user(u.id, '待确认：' || req_msg(r) || coalesce('。' || ln, ''))
    from app_user u where u.active and u.id is distinct from me and user_perm(u.id, 'request.confirm', tgt);
  elsif st = 'director' then
    perform notify_role('director', case when ov > 0 then '超出预算，待审批：' else '待审批：' end || req_msg(r) || coalesce('。' || ln, ''));
  else
    perform notify_role('finance', '待核对：' || req_msg(r) || coalesce('。' || ln, ''));
  end if;
end $function$;
revoke execute on function g_on_line_submitted(object_event) from public;

-- 退回申报（评定完成后撤回，或停在旧步骤的年度整体退回）：同一个通知
create or replace function g_on_year_reopened(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare yr int := (e.data->>'year')::int; who uuid; m text;
begin
  m := format('%s 年度预算退回申报阶段：%s，各课题的上限和核定数已撤销，按方案重新选档次、提交明细', yr,
    case when e.event = 'tiers_unsettled' then '评定完成已撤回' else '旧的报批步骤已停用' end);
  perform notify_role('finance', m);
  perform notify_role('director', m);
  for who in select * from year_topic_owners(yr) loop perform notify_user(who, m); end loop;
end $function$;
revoke execute on function g_on_year_reopened(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('budget_year', 'tiers_unsettled', 'g_on_year_reopened', '撤回评定、退回申报：通知财务岗、中心负责人和各课题负责人'),
  ('budget_year', 'legacy_reopened', 'g_on_year_reopened', '停在旧报批步骤的年度退回申报：同上'),
  ('topic', 'reviewed', 'g_on_topic_reviewed', '复盘结论（直接写或联席决议）：通知课题负责人'),
  ('expense_request', 'line_submitted', 'g_on_line_submitted', '从预算行提交支出：按下一步通知确认人、中心负责人或财务岗')
on conflict do nothing;

-- 跨研究单元调剂停用：研究单元已不设预算行，调剂只走 shift_budget
drop function if exists move_budget(uuid, uuid, numeric, text);
