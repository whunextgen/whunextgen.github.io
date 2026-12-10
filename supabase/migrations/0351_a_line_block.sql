-- 经费主线（联动修改 a）之二：支出被拦时说清原因和该找谁；一行放在几张卡上时自动拆单
-- 1. submit_project_request 被拦时，错误信息写明原因和办理人（持 budget.issue 的人），detail 里带结构化的
--    {"block": 原因代码, "line_id", "amount", "holders": [{id, name}]}。原因代码：
--      topic_not_issued 课题未核算完成；need_split 分放需拆单；topup_pending 调增未补放；card_settled 卡已结清；
--      not_placed 还没放到经费卡；card_rule 卡上的规则或截止日（其余）
-- 2. 一行放在几张卡上、单张卡不够而几张加起来够的，按卡自动拆成几笔（同一 split_group，共用一条采购），不再拦
-- 3. submit_line_request：页面和 MCP 用的提交入口，返回 jsonb。成功 {ok, id, ids}；被拦 {ok:false, code, reason, holders, task_ids}，
--    并给办理人各建一条任务（同一条未办的不重复建）、私信
-- 4. api.line_pick 末尾加：剩余（核定数 − 已用）、核算完成时间、这一行当前的拦截原因、放在几张在用的卡上

create or replace function budget_issue_holders() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  -- 办理的是财务岗：有核算权限、但不是中心负责人（中心负责人也有这项权限，只在没有财务岗时才算办理人）
  with h as (select u.id, u.name, user_perm(u.id, 'budget.approve') boss from app_user u where u.active and user_perm(u.id, 'budget.issue'))
  select id, name from h where not boss or not exists (select 1 from h where not boss) order by name, id
$$;
revoke execute on function budget_issue_holders() from public;

create or replace function line_block_label(p_code text) returns text language sql immutable as $$
  select case p_code when 'topic_not_issued' then '课题未核算完成' when 'need_split' then '分放需拆单' when 'topup_pending' then '调增未补放'
    when 'card_settled' then '卡已结清' when 'not_placed' then '还没放到经费卡' else '经费卡规则' end
$$;

-- 抛出带结构化原因的拦截
create or replace function line_block_raise(p_code text, p_line uuid, p_amount numeric, p_msg text) returns void
language plpgsql security definer set search_path = public as $$
declare hs jsonb; names text;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name)), '[]'::jsonb), string_agg(h.name, '、') into hs, names from budget_issue_holders() h;
  raise exception '%', p_msg || case when names is not null then '。办理人：' || names else '' end
    using detail = jsonb_build_object('block', p_code, 'label', line_block_label(p_code), 'line_id', p_line, 'amount', p_amount, 'holders', hs)::text;
end $$;
revoke execute on function line_block_raise(text, uuid, numeric, text) from public;

-- 一行在几张卡上的剩余（拦截原因用；不看金额是否够）
create or replace function line_card_state(p_line uuid)
returns table (active_rest numeric, settled_rest numeric, cardless_rest numeric, active_cards int)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(a.amount - a.used) filter (where k.status = 'active'), 0),
         coalesce(sum(a.amount - a.used) filter (where k.status <> 'active'), 0),
         coalesce(sum(a.amount - a.used) filter (where a.card_id is null), 0),
         (count(distinct a.card_id) filter (where k.status = 'active' and a.amount - a.used > 0))::int
  from v_alloc a left join fund_card k on k.id = a.card_id where a.line_id = p_line
$$;

create or replace function public.submit_project_request(p_line uuid, p_type uuid, p_title text, p_amount numeric, p_eta date, p_emergency boolean DEFAULT false, p_path text DEFAULT NULL::text, p_unit uuid DEFAULT NULL::uuid, p_item uuid DEFAULT NULL::uuid)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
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
  if pj.kind = 'public' then
    perform notify_role('director', '待审批：' || req_msg(r) || coalesce('。' || ln, ''));
  elsif r.status = 'pending' then
    mine := has_perm('request.confirm', tgt);
    others := exists (select 1 from app_user u where u.active and u.id <> me and user_perm(u.id, 'request.confirm', tgt));
    ln := concat_ws('。', case when ov > 0 then format('超出预算行「%s」%s 元', l.purpose, to_char(ov, 'FM999,999,999,990.00')) end, ln);
    if ln = '' then ln := null; end if;
    if others then st := 'confirm';
    elsif ov > 0 or not mine then st := 'director';
    else st := 'check';
    end if;
    update expense_request set step = st, over_amount = case when id = rid then ov else 0 end,
           self_confirmed = (mine and not others), confirmed_by = case when mine and not others then me end,
           confirmed_at = case when mine and not others then now() end
    where id = any (ids);
    select * into r from expense_request where id = rid;
    if st = 'confirm' then
      perform notify_user(u.id, '待确认：' || req_msg(r) || coalesce('。' || ln, ''))
      from app_user u where u.active and u.id <> me and user_perm(u.id, 'request.confirm', tgt);
    elsif st = 'director' then
      perform notify_role('director', case when ov > 0 then '超出预算，待审批：' else '待审批：' end || req_msg(r) || coalesce('。' || ln, ''));
    else
      perform notify_role('finance', '待核对：' || req_msg(r) || coalesce('。' || ln, ''));
    end if;
  end if;
  return rid;
end $function$;

-- 页面和 MCP 的提交入口：成功返回编号，被拦返回原因、办理人，并给办理人建任务
create or replace function submit_line_request(p_line uuid, p_type uuid, p_title text, p_amount numeric, p_eta date, p_emergency boolean default false,
  p_path text default null, p_unit uuid default null, p_item uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rid uuid; msg text; det text; st text; j jsonb; g uuid; ids uuid[]; h record; tid uuid; tids uuid[] := '{}'; ttl text; lp text; pn text; me uuid := app_uid();
begin
  begin
    rid := submit_project_request(p_line, p_type, p_title, p_amount, p_eta, p_emergency, p_path, p_unit, p_item);
  exception when others then
    get stacked diagnostics msg = message_text, det = pg_exception_detail, st = returned_sqlstate;
    j := null;
    if det like '{%' then j := det::jsonb; end if;
    if j is null or j->>'block' is null then raise exception using message = msg, detail = coalesce(det, ''), errcode = st; end if;
  end;
  if rid is not null then
    select split_group into g from expense_request where id = rid;
    ids := case when g is null then array[rid] else array(select id from expense_request where split_group = g order by created_at, title) end;
    return jsonb_build_object('ok', true, 'id', rid, 'ids', to_jsonb(ids), 'split', cardinality(ids) > 1);
  end if;
  -- 被拦：记事件，给办理人建任务（同一行、同一原因未办的不重复建）、私信
  select pl.purpose, p.name into lp, pn from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = p_line;
  perform emit_event('budget_line', p_line, 'request_blocked', null, null,
    jsonb_build_object('code', j->>'block', 'amount', p_amount, 'title', p_title, 'by', me));
  ttl := left(format('支出被拦（%s）：%s · %s', j->>'label', coalesce(pn, ''), coalesce(lp, '')), 80);
  if j->>'block' <> 'card_rule' then
    for h in select x.id, x.name from budget_issue_holders() x loop
      select id into tid from task where assignee = h.id and status = 'open' and title = ttl limit 1;
      if tid is null then
        insert into task (title, detail, assignee, due_date, created_by)
        values (ttl, left(format(E'%s\n\n提交人：%s；事项：%s；金额 %s 元；预计入账 %s。', msg, (select name from app_user where id = me), coalesce(p_title, ''),
                  to_char(p_amount, 'FM999,999,999,990.00'), p_eta), 2000), h.id, app_today() + 3, coalesce(me, h.id))
        returning id into tid;
        perform notify_user(h.id, format('支出被拦，转你办理（%s）：课题「%s」预算行「%s」，%s 元。已建任务', j->>'label', coalesce(pn, ''), coalesce(lp, ''), to_char(p_amount, 'FM999,999,999,990.00')));
      end if;
      tids := tids || tid;
    end loop;
  end if;
  return jsonb_build_object('ok', false, 'code', j->>'block', 'label', j->>'label', 'reason', msg,
    'holders', coalesce(j->'holders', '[]'::jsonb), 'task_ids', to_jsonb(tids));
end $$;
grant execute on function submit_line_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid) to app_api;
insert into rbac_fn (fn, sig, perm) values ('submit_line_request', '*', 'request.submit') on conflict do nothing;

-- 一行当前的拦截原因（不看金额）
create or replace function line_block_now(p_line uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare l v_line; cs record;
begin
  select * into l from v_line where id = p_line;
  if not found then return null; end if;
  select * into cs from line_card_state(p_line);
  if cs.settled_rest > 0 and cs.active_rest + cs.cardless_rest <= 0 then return '卡已结清：这一行的预算还挂在已结清的经费卡上，等财务岗改挂'; end if;
  if coalesce(l.fixed, 0) > l.allocated and not line_is_coin(p_line) then
    return format('调增未补放：核定数比已放的多 %s 元，补放前只能用已放的部分', to_char(coalesce(l.fixed, 0) - l.allocated, 'FM999,999,990.00'));
  end if;
  if l.allocated <= 0 then return '还没放到经费卡'; end if;
  if cs.active_cards > 1 then return format('分放在 %s 张经费卡上，超出单张卡剩余的自动拆单', cs.active_cards); end if;
  return null;
end $$;
grant execute on function line_block_now(uuid) to app_api;

create or replace view api.line_pick as
 SELECT l.id, l.project_id, p.code AS project_code, p.name AS project_name, l.category_id, c.name AS category_name, l.purpose,
    c.asset,
    (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'spec', i.spec, 'qty', i.qty, 'received', i.received_at is not null) order by i.sort, i.created_at), '[]')
       from budget_line_item i where i.line_id = l.id) as items,
    greatest(coalesce(l.fixed, 0) - l.used, 0) as remaining,
    b.issued_at,
    line_block_now(l.id) as block,
    (select (count(distinct a.card_id) filter (where k.status = 'active'))::int from budget_allocation a join fund_card k on k.id = a.card_id where a.line_id = l.id) as cards
   FROM v_line l
     JOIN project p ON p.id = l.project_id
     JOIN budget_category c ON c.id = l.category_id
     JOIN budget_year y ON y.year = l.year
     JOIN project_budget b ON b.year = l.year AND b.project_id = l.project_id
  WHERE app_role() IS NOT NULL AND p.active AND line_live(l.id) AND COALESCE(l.fixed, 0::numeric) > 0::numeric AND can_use_project(p.id);
