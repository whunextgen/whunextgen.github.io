-- 学校财务（议题 #270）：明细账按学校报销单号配对，同额行不再配给还没送学校的申请。
-- 指南：已同步（年度预算 05 申请、06 下达两条；项目 › 项目的学校项目号；财务手册「查看项目详情」「06 下达」「明细账校准」三节）
-- 一、import_ledger：明细账行带学校报销单号（reimb_no）的，先按单号对上同一张卡上学校审核中的申请；
--     单号对不上的再按金额对，但只对学校审核中的申请（at_school）。
--     已批准、还没送学校的申请（committed）不再被同额行配走：学校没有收到这笔，明细账上出现的同额支出是另一笔。
--     学校退回、还没再送的（returned）也不配；重导跳过、按学校凭证号对上已入账的一笔（0583）不变。

create or replace function public.import_ledger(p_card uuid, p_rows jsonb, p_incomes jsonb, p_opening numeric, p_balance numeric, p_pooled boolean DEFAULT NULL::boolean, p_card_no text DEFAULT NULL::text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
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
    -- 有学校报销单号的先按单号对；没有的按金额对。都只对学校审核中（已送学校）的申请：
    -- 已批准还没送学校的（committed）、学校退回还没再送的（returned）不配
    mid := null;
    if rn is not null then
      select r.id into mid from expense_request r where r.card_id = p_card and r.status = 'at_school' and r.school_reimb_no = rn
      order by r.created_at, r.id limit 1;
    end if;
    if mid is null then
      select r.id into mid from expense_request r
       where r.card_id = p_card and r.status = 'at_school' and r.amount = a
       order by r.created_at, r.id limit 1;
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
