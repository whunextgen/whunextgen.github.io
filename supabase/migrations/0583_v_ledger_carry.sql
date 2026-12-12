-- 联动修补第三轮 v 线（经费）之四：明细账按学校凭证号配对、结转时 API 充值行改挂新卡。
-- 一、import_ledger：明细账行带学校凭证号、同卡已逐笔入账（post_voucher）且凭证号与金额相同、还没对过明细账的，
--     对上这一笔并补记明细账摘要，不再另建一笔「学校明细账」支出；报销单号配对与不配未送学校的申请见议题 #270，这里不动。
-- 二、trg_card_carry：结转到新卡时，旧卡上年度未决算、季度还没过完的 API 充值行改挂到新卡（科目在新卡上的），
--     settled 事件带 api_moved，a_on_fund_card 通知持 card.manage 的人改挂了几条、合计多少。

CREATE OR REPLACE FUNCTION public.import_ledger(p_card uuid, p_rows jsonb, p_incomes jsonb, p_opening numeric, p_balance numeric, p_pooled boolean DEFAULT NULL::boolean, p_card_no text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c fund_card; e jsonb; k text; sid uuid; tid uuid; rid uuid; added int := 0; skipped int := 0; total numeric := 0; inc int := 0; mid uuid; matched int := 0; lines numeric; isum numeric;
  seen jsonb := '{}'::jsonb; have jsonb; d date; a numeric; ti text; vn text; sc text; sn text; rn text; vid uuid; no text := nullif(btrim(coalesce(p_card_no, '')), ''); has_prev boolean;
begin
  if not (has_perm('ledger.post') or has_perm('card.manage')) then raise exception '当前角色无权导入明细账' using errcode = '42501'; end if;
  c := lock_card(p_card);
  if no is not null and no <> btrim(c.card_no) then
    raise exception '明细账文件里的卡号「%」与所选经费卡 % 不一致，请选对经费卡再导入', no, c.card_no;
  end if;
  if c.status <> 'active' then raise exception '经费卡已结清，不得导入明细账'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception '明细账内容为空'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception '一次最多导入 2000 行，请分段导入'; end if;
  if p_incomes is not null and jsonb_typeof(p_incomes) <> 'array' then raise exception '收入明细格式不对'; end if;
  if jsonb_array_length(p_rows) > 0 then
    select id into tid from expense_type where name = '学校明细账';
    if tid is null then insert into expense_type (name) values ('学校明细账') returning id into tid; end if;
  end if;
  if p_pooled is not null then update fund_card set pooled = p_pooled, updated_at = now() where id = p_card; end if;
  -- 支出：已导入过的行（凭证编号、金额、日期、摘要都相同）跳过
  select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb) into have from (
    select coalesce(v.voucher_no, '') || '|' || v.amount::text || '|' || v.posted_on::text || '|' || coalesce(v.ledger_title, r.title) as k, count(*) as n
    from expense_request r join voucher v on v.request_id = r.id where r.card_id = p_card and r.status = 'posted' group by 1) x;
  for e in select * from jsonb_array_elements(p_rows) loop
    d := (e->>'posted_on')::date; a := round((e->>'amount')::numeric, 2); ti := left(btrim(coalesce(e->>'title', '')), 300);
    vn := nullif(btrim(coalesce(e->>'voucher_no', '')), ''); sc := nullif(btrim(coalesce(e->>'school_code', '')), ''); sn := nullif(btrim(coalesce(e->>'school_name', '')), '');
    rn := nullif(btrim(coalesce(e->>'reimb_no', '')), '');
    if d is null or a is null or a <= 0 or ti = '' then raise exception '明细账第 % 行缺少日期、金额或摘要', added + skipped + 1; end if;
    k := coalesce(vn, '') || '|' || a::text || '|' || d::text || '|' || ti;
    seen := jsonb_set(seen, array[k], to_jsonb(coalesce((seen->>k)::int, 0) + 1));
    if (seen->>k)::int <= coalesce((have->>k)::int, 0) then skipped := skipped + 1; continue; end if;
    -- 科目用学校明细账里的科目：按编号或名称找，没有就按学校的编号和名称新增
    sid := ledger_subject(c.template_id, sc, sn);
    sid := coalesce((select m.subject_id from card_subject_map m where m.card_id = p_card and m.ledger_subject_id = sid), sid);
    insert into budget_line (card_id, subject_id, amount) values (p_card, sid, 0) on conflict (card_id, subject_id) do nothing;
    -- 已逐笔入账、记了学校凭证号的：按凭证号（同金额）对上这一笔，补记明细账摘要，不再新建
    if vn is not null then
      select v.id, v.request_id into vid, mid from voucher v join expense_request r on r.id = v.request_id
       where r.card_id = p_card and r.status = 'posted' and v.voucher_no = vn and v.amount = a and v.ledger_title is null
       order by v.posted_on, v.id limit 1;
      if vid is not null then
        update voucher set ledger_title = ti, posted_on = d where id = vid;
        update expense_request set school_code = coalesce(sc, school_code), school_name = coalesce(sn, school_name, '（未注明学校科目）'),
               school_reimb_no = coalesce(school_reimb_no, rn), updated_at = now() where id = mid;
        perform log_event(mid, 'post', '导入明细账：按学校凭证号 ' || vn || ' 对上已入账的这一笔，明细账摘要「' || ti || '」');
        matched := matched + 1; total := total + a;
        continue;
      end if;
    end if;
    -- 有学校报销单号的先按单号配；否则同一张卡上金额相同的在途申请：先对已提交学校的，再对已批准待提交的，各按提交先后
    mid := null;
    if rn is not null then
      select r.id into mid from expense_request r where r.card_id = p_card and r.status in ('at_school', 'committed') and r.school_reimb_no = rn
      order by r.created_at, r.id limit 1;
    end if;
    if mid is null then
      select r.id into mid from expense_request r
       where r.card_id = p_card and r.status in ('at_school', 'committed') and r.amount = a
       order by (r.status = 'at_school') desc, r.created_at, r.id limit 1;
    end if;
    if mid is not null then
      update expense_request set status = 'posted', subject_id = case when budget_line_id is null then sid else subject_id end,
             school_code = sc, school_name = coalesce(sn, '（未注明学校科目）'), school_reimb_no = coalesce(school_reimb_no, rn), updated_at = now() where id = mid;
      insert into voucher (request_id, voucher_no, posted_on, amount, ledger_title) values (mid, vn, d, a, ti);
      perform log_event(mid, 'post', '导入明细账：学校已入账 ' || a || '，明细账摘要「' || ti || '」');
      matched := matched + 1; total := total + a;
      continue;
    end if;
    insert into expense_request (card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by, approved_by, school_code, school_name, school_reimb_no)
    values (p_card, sid, tid, ti, a, d, 'posted', app_uid(), app_uid(), sc, coalesce(sn, '（未注明学校科目）'), rn) returning id into rid;
    insert into voucher (request_id, voucher_no, posted_on, amount) values (rid, vn, d, a);
    perform log_event(rid, 'post', '导入明细账：学校已入账 ' || a);
    added := added + 1; total := total + a;
  end loop;
  -- 收入：同样按凭证编号、金额、日期、摘要去重，逐笔保存
  if p_incomes is not null then
    seen := '{}'::jsonb;
    select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb) into have from (
      select coalesce(voucher_no, '') || '|' || amount::text || '|' || posted_on::text || '|' || title as k, count(*) as n from card_income where card_id = p_card group by 1) x;
    for e in select * from jsonb_array_elements(p_incomes) loop
      d := (e->>'posted_on')::date; a := round((e->>'amount')::numeric, 2); ti := left(btrim(coalesce(e->>'title', '')), 300); vn := nullif(btrim(coalesce(e->>'voucher_no', '')), '');
      if d is null or a is null or a <= 0 or ti = '' then raise exception '收入明细缺少日期、金额或摘要'; end if;
      k := coalesce(vn, '') || '|' || a::text || '|' || d::text || '|' || ti;
      seen := jsonb_set(seen, array[k], to_jsonb(coalesce((seen->>k)::int, 0) + 1));
      if (seen->>k)::int <= coalesce((have->>k)::int, 0) then continue; end if;
      insert into card_income (card_id, posted_on, voucher_no, title, amount, school_code, school_name, created_by)
      values (p_card, d, vn, ti, a, nullif(btrim(coalesce(e->>'school_code', '')), ''), nullif(btrim(coalesce(e->>'school_name', '')), ''), app_uid());
      inc := inc + 1;
    end loop;
    select coalesce(sum(amount), 0) into isum from card_income where card_id = p_card;
    if p_opening is not null and p_opening >= 0 then
      -- 年初余额不覆盖结转数：结转数只由结清产生。卡上已有结转数或有上一张卡的，只记下来并记差额
      has_prev := c.carry_from is not null or coalesce(c.carried_in, 0) <> 0;
      update fund_card set ledger_opening = p_opening, updated_at = now() where id = p_card;
      if has_prev then
        if p_opening <> coalesce(c.carried_in, 0) then perform card_balance_record(p_card, 'opening', p_opening, coalesce(c.carried_in, 0)); end if;
      else
        update fund_card set carried_in = p_opening, updated_at = now() where id = p_card;
      end if;
    end if;
    select * into c from fund_card where id = p_card;
    select coalesce(sum(amount), 0) into lines from budget_line where card_id = p_card;
    if isum > 0 or c.granted is not null then
      if lines > isum + c.carried_in and not c.pooled then
        raise exception '明细账收入合计 % 连同年初余额 % 小于该经费卡已录入各科目的明细合计 %，请先核对各科目明细', isum, c.carried_in, lines;
      end if;
      update fund_card set granted = isum, received = isum, updated_at = now() where id = p_card;
    end if;
  end if;
  if p_balance is not null and p_balance >= 0 then
    update fund_card set school_balance = p_balance, school_frozen = coalesce(school_frozen, 0),
           school_available = p_balance - coalesce(school_frozen, 0), school_synced_at = now(), updated_at = now() where id = p_card;
    perform card_balance_record(p_card, 'balance', p_balance, card_portal_balance(p_card));
  end if;
  return jsonb_build_object('matched', matched, 'added', added, 'skipped', skipped, 'amount', total, 'incomes', inc);
end $function$;

CREATE OR REPLACE FUNCTION public.trg_card_carry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare nx uuid; a record; rest numeric; moved jsonb := '[]'; topup jsonb := '[]'; subs uuid[]; api jsonb := '[]'; tgt uuid; nfp uuid;
begin
  nx := case when new.end_rule = 'carry' then carry_target(new) end;
  if nx is not null then subs := array(select card_subject_ids(nx)); end if;
  if coalesce(new.carried_out, 0) > 0 and nx is not null then perform carry_into(new.id, nx); end if;
  for a in select x.id, x.line_id, x.subject_id, x.amount, x.used from v_alloc x where x.card_id = new.id and x.amount - x.used > 0.005 loop
    rest := a.amount - a.used;
    if a.used <= 0 then delete from budget_allocation where id = a.id; else update budget_allocation set amount = a.used where id = a.id; end if;
    if nx is not null and a.subject_id = any (subs) then
      update budget_allocation set amount = amount + rest where line_id = a.line_id and card_id = nx and subject_id = a.subject_id;
      if not found then
        insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount)
        values (a.line_id, (select project_id from fund_card where id = nx), nx, a.subject_id, rest);
      end if;
      moved := moved || jsonb_build_object('line_id', a.line_id, 'amount', rest);
    else
      topup := topup || jsonb_build_object('line_id', a.line_id, 'amount', rest);
    end if;
    perform line_topup_check(a.line_id, 'settle');
  end loop;
  -- API 充值行：还没过完的季度随结余改挂到新卡（同一季度同一项目·科目上已有的并进去）
  if nx is not null then
    select project_id into nfp from fund_card where id = nx;
    for a in select x.* from budget_api_place x join budget_year y on y.year = x.year
             where x.card_id = new.id and y.stage <> 'closed' and (budget_year_start(x.year) + make_interval(months => 3 * x.q))::date > app_today() loop
      continue when not (a.subject_id = any (subs));
      select id into tgt from budget_api_place where year = a.year and q = a.q and fund_project_id = nfp and card_id = nx and subject_id = a.subject_id;
      if tgt is null then
        update budget_api_place set card_id = nx, fund_project_id = nfp where id = a.id;
      else
        update budget_api_place set amount = amount + a.amount where id = tgt;
        delete from budget_api_place where id = a.id;
      end if;
      api := api || jsonb_build_object('year', a.year, 'q', a.q, 'amount', a.amount);
    end loop;
  end if;
  perform emit_event('fund_card', new.id, 'settled', old.status, new.status,
    jsonb_build_object('carried_out', new.carried_out, 'recalled', new.recalled, 'target', nx, 'moved', moved, 'topup', topup, 'api_moved', api));
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.a_on_fund_card(e object_event)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c fund_card; fp fund_project; nx fund_card; x jsonb; l record; who uuid; m text;
begin
  select * into c from fund_card where id = e.obj_id;
  if not found then return; end if;
  select * into fp from fund_project where id = c.project_id;
  if e.event = 'opened' then
    if fp.owner_id is not null then
      perform notify_user(fp.owner_id, format('项目「%s」开出 %s 年度经费卡 %s（%s 至 %s）', fp.name, c.year, c.card_no, c.start_date, c.cutoff_date));
    end if;
  elsif e.event = 'settled' then
    select * into nx from fund_card where id = (e.data->>'target')::uuid;
    m := format('经费卡 %s 已结清：%s', c.card_no, case when coalesce(c.carried_out, 0) > 0 then format('结余 %s 元%s', to_char(c.carried_out, 'FM999,999,990.00'),
           case when nx.id is not null then '结转到 ' || nx.card_no else '待结转（还没有下一张卡）' end)
         else format('回收 %s 元', to_char(coalesce(c.recalled, 0), 'FM999,999,990.00')) end);
    perform notify_perm('card.manage', m);
    if fp.owner_id is not null then perform notify_user(fp.owner_id, '项目「' || fp.name || '」' || m); end if;
    if jsonb_array_length(coalesce(e.data->'api_moved', '[]')) > 0 and nx.id is not null then
      perform notify_perm('card.manage', format('经费卡 %s 结清：API 充值行 %s 条（合计 %s 元）随结余改挂到经费卡 %s', c.card_no,
        jsonb_array_length(e.data->'api_moved'), to_char((select sum((y->>'amount')::numeric) from jsonb_array_elements(e.data->'api_moved') y), 'FM999,999,990.00'), nx.card_no));
    end if;
    for x in select * from jsonb_array_elements(coalesce(e.data->'moved', '[]') || coalesce(e.data->'topup', '[]')) loop
      select b.year, p.name as pname, pl.purpose into l from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = (x->>'line_id')::uuid;
      for who in select line_owners((x->>'line_id')::uuid) loop
        perform notify_user(who, format('课题「%s」%s 年度预算行「%s」在经费卡 %s 上没用完的 %s 元，%s', l.pname, l.year, l.purpose, c.card_no,
          to_char((x->>'amount')::numeric, 'FM999,999,990.00'),
          case when nx.id is not null and (e.data->'moved') @> jsonb_build_array(x) then '已随结清改挂到经费卡 ' || nx.card_no else '随结清收回，等财务岗补放后再用' end));
      end loop;
    end loop;
  elsif e.event = 'reopened' then
    perform notify_perm('card.manage', format('经费卡 %s 已改回未结清：%s', c.card_no, coalesce(e.data->>'note', '')));
  end if;
end $function$;
