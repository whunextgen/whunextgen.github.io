-- 经费主线（联动修改 a）之五：学校财务
-- 1. 支出记学校报销单号：send_to_school 多一个选填的报销单号；set_school_reimb_no 事后补记。导入明细账时有报销单号的先按单号配
-- 2. 学校退单（school_return）不再写一条「不能列支」的报销答复：退单原因记在这笔申请上，是否记为不可报由财务岗在报销要求里另行答复
-- 3. 学校驳回或少给（05 报学校之后）：登记成 school_apply_reject 的一条记录（待处理），通知课题负责人和财务岗；再报学校或登记下达时了结
-- 4. 导入明细账核对文件里的卡号：import_ledger 多一个选填的卡号，和所选的卡不一致就拦
-- 5. 导入明细账带年初余额：不覆盖结转数。卡上已有结转数、或有上一张卡结转过来的，年初余额只记在 ledger_opening，和结转数的差额记一条核对记录；
--    没有上一张卡、结转数还是 0 的（正则之前就有的卡），照旧记为年初结转
-- 6. 录学校余额（set_school_balance、导入明细账带余额）记下和正则算出的余额的差额：card_balance_check
-- 7. 经费项目记学校项目编号：fund_project.school_no，set_fund_project_school_no 登记

alter table expense_request add column if not exists school_reimb_no text;
alter table fund_card add column if not exists ledger_opening numeric(14,2);
alter table fund_project add column if not exists school_no text;

create table if not exists card_balance_check (
  id           uuid primary key default gen_random_uuid(),
  card_id      uuid not null references fund_card(id) on delete cascade,
  kind         text not null check (kind in ('balance','opening')),
  school_value numeric(14,2) not null,
  portal_value numeric(14,2) not null,
  diff         numeric(14,2) not null,
  checked_by   uuid references app_user(id),
  checked_at   timestamptz not null default now()
);
create index if not exists card_balance_check_card on card_balance_check (card_id, checked_at);
select seal('card_balance_check');

create table if not exists school_apply_reject (
  id              uuid primary key default gen_random_uuid(),
  year            int not null references budget_year(year),
  fund_project_id uuid not null references fund_project(id),
  kind            text not null check (kind in ('rejected','reduced')),
  note            text not null check (length(btrim(note)) between 1 and 500),
  amount          numeric(14,2) check (amount is null or amount >= 0),
  registered_by   uuid references app_user(id),
  registered_at   timestamptz not null default now(),
  resolved_at     timestamptz,
  resolved_by     uuid references app_user(id),
  resolve_note    text
);
create unique index if not exists school_apply_reject_open on school_apply_reject (year, fund_project_id) where resolved_at is null;
select seal('school_apply_reject');
drop trigger if exists audit on school_apply_reject;
create trigger audit after insert or update or delete on school_apply_reject for each row execute function trg_audit();
drop trigger if exists audit on card_balance_check;
create trigger audit after insert or update or delete on card_balance_check for each row execute function trg_audit();

-- 正则算出的卡余额（下达 + 结转 + 调整 − 已入账），与学校余额对比用
create or replace function card_portal_balance(p_card uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when c.granted is not null then c.granted + c.carried_in + v.adj else v.cur end - v.actual
  from v_card v join fund_card c on c.id = v.card_id where v.card_id = p_card
$$;

create or replace function card_balance_record(p_card uuid, p_kind text, p_school numeric, p_portal numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into card_balance_check (card_id, kind, school_value, portal_value, diff, checked_by)
  values (p_card, p_kind, p_school, coalesce(p_portal, 0), p_school - coalesce(p_portal, 0), app_uid());
  perform emit_event('fund_card', p_card, case p_kind when 'opening' then 'ledger_opening' else 'school_balance' end, null, null,
    jsonb_build_object('school', p_school, 'portal', coalesce(p_portal, 0), 'diff', p_school - coalesce(p_portal, 0)));
end $$;
revoke execute on function card_balance_record(uuid, text, numeric, numeric) from public;

create or replace view api.card_balance_check as
  select x.id, x.card_id, c.card_no, c.name as card_name, x.kind, x.school_value, x.portal_value, x.diff, u.name as checked_by_name, x.checked_at
  from card_balance_check x join fund_card c on c.id = x.card_id left join app_user u on u.id = x.checked_by
  where has_perm('read.finance') or has_perm('card.manage');
grant select on api.card_balance_check to app_api;

-- ---------- 1. 报销单号 ----------
drop function if exists public.send_to_school(uuid);
create or replace function public.send_to_school(p_req uuid, p_reimb_no text default null)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare g uuid; no text := nullif(btrim(coalesce(p_reimb_no, '')), '');
begin
  perform need_role('finance');
  if length(no) > 60 then raise exception '报销单号不超过 60 个字符'; end if;
  select split_group into g from expense_request where id = p_req;
  if exists (select 1 from procurement p join expense_request r on r.id = p.request_id
             where (r.id = p_req or r.split_group = g) and p.stage < p.stages) then
    raise exception '采购未验收贴码，不得提交学校';
  end if;
  update expense_request set status = 'at_school', school_reimb_no = coalesce(no, school_reimb_no), updated_at = now()
  where id = p_req and status in ('committed','returned');
  if not found then raise exception '该申请不可提交学校'; end if;
  perform log_event(p_req, 'to_school', case when no is not null then '学校报销单号 ' || no end);
end $function$;
insert into rbac_fn (fn, sig, perm) values ('send_to_school', '*', 'request.process') on conflict do nothing;

create or replace function set_school_reimb_no(p_req uuid, p_reimb_no text) returns void
language plpgsql security definer set search_path = public as $$
declare no text := nullif(btrim(coalesce(p_reimb_no, '')), ''); r expense_request;
begin
  if not (has_perm('request.process') or has_perm('ledger.post')) then raise exception '当前角色无权登记报销单号' using errcode = '42501'; end if;
  if length(no) > 60 then raise exception '报销单号不超过 60 个字符'; end if;
  select * into r from expense_request where id = p_req for update;
  if not found then raise exception '申请不存在'; end if;
  if r.status not in ('at_school','returned','posted') then raise exception '提交学校之后才有报销单号'; end if;
  if no is not distinct from r.school_reimb_no then return; end if;
  update expense_request set school_reimb_no = no, updated_at = now() where id = p_req;
  perform log_event(p_req, 'reimb_no', coalesce('学校报销单号 ' || no, '清除学校报销单号'));
end $$;
grant execute on function set_school_reimb_no(uuid, text) to app_api;

-- ---------- 2. 学校退单 ----------
create or replace function public.school_return(p_req uuid, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare r expense_request;
begin
  perform need_role('finance');
  update expense_request set status = 'returned', updated_at = now() where id = p_req and status = 'at_school' returning * into r;
  if not found then raise exception '该申请不在学校审核中'; end if;
  -- 退单原因只记在这笔申请上；要不要记为「不能列支」由财务岗归类后在报销要求里答复（add_ruling），不在这里一律记不可报
  perform log_event(p_req, 'return', p_reason);
end $function$;

-- ---------- 3. 学校驳回或少给 ----------
create or replace function register_school_reject(p_year int, p_project uuid, p_kind text, p_note text, p_amount numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare y budget_year; p fund_project; n text := nullif(btrim(coalesce(p_note, '')), ''); rid uuid;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  select * into p from fund_project where id = p_project;
  if not found then raise exception '项目不存在'; end if;
  if p_kind is null or p_kind not in ('rejected','reduced') then raise exception '类型只能是驳回或少给'; end if;
  if n is null then raise exception '请写明学校驳回或少给的原因'; end if;
  if length(n) > 500 then raise exception '原因不超过 500 个字'; end if;
  if p_kind = 'reduced' and (p_amount is null or p_amount < 0) then raise exception '少给的请填写学校同意的数'; end if;
  if not exists (select 1 from budget_apply where year = p_year and fund_project_id = p_project) then raise exception '这个项目 % 年度还没有报学校', p_year; end if;
  if exists (select 1 from budget_issue where year = p_year and fund_project_id = p_project) then raise exception '已登记学校下达，要改先撤销登记'; end if;
  if exists (select 1 from school_apply_reject where year = p_year and fund_project_id = p_project and resolved_at is null) then raise exception '已登记过一次，还没处理完'; end if;
  insert into school_apply_reject (year, fund_project_id, kind, note, amount, registered_by)
  values (p_year, p_project, p_kind, n, case when p_kind = 'reduced' then round(p_amount, 2) end, app_uid()) returning id into rid;
  perform emit_event('fund_project', p_project, 'school_rejected', 'applied', p_kind,
    jsonb_build_object('year', p_year, 'reject_id', rid, 'kind', p_kind, 'note', n, 'amount', p_amount));
  return rid;
end $$;
grant execute on function register_school_reject(int, uuid, text, text, numeric) to app_api;

create or replace function resolve_school_reject(p_year int, p_project uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update school_apply_reject set resolved_at = now(), resolved_by = app_uid(), resolve_note = p_note
  where year = p_year and fund_project_id = p_project and resolved_at is null;
  if found then perform emit_event('fund_project', p_project, 'school_reject_resolved', null, null, jsonb_build_object('year', p_year, 'note', p_note)); end if;
end $$;
revoke execute on function resolve_school_reject(int, uuid, text) from public;

create or replace view api.school_apply_reject as
  select x.id, x.year, x.fund_project_id, p.name as project_name, x.kind, x.note, x.amount, u.name as registered_by_name, x.registered_at,
         x.resolved_at, x.resolve_note, x.resolved_at is null as open
  from school_apply_reject x join fund_project p on p.id = x.fund_project_id left join app_user u on u.id = x.registered_by
  where has_perm('read.finance') or has_perm('card.manage');
grant select on api.school_apply_reject to app_api;

-- 05 报学校：写事件；再报一次了结学校驳回
create or replace function public.apply_school(p_year integer, p_project uuid, p_on date DEFAULT NULL::date)
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare y budget_year; k int; again boolean;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后方可报学校', p_year; end if;
  if not exists (select 1 from fund_project where id = p_project) then raise exception '项目不存在'; end if;
  if not exists (select 1 from v_school_placed where year = p_year and fund_project_id = p_project and amount > 0) then
    raise exception '这个项目还没有放上预算，先在第 04 步核算';
  end if;
  again := exists (select 1 from budget_apply where year = p_year and fund_project_id = p_project);
  delete from budget_apply where year = p_year and fund_project_id = p_project;
  insert into budget_apply (year, fund_project_id, subject_id, amount, applied_on, applied_by)
  select p_year, p_project, subject_id, amount, coalesce(p_on, app_today()), app_uid() from v_school_placed
  where year = p_year and fund_project_id = p_project and amount > 0;
  get diagnostics k = row_count;
  update budget_year set applied_on = greatest(coalesce(applied_on, coalesce(p_on, app_today())), coalesce(p_on, app_today())) where year = p_year;
  perform resolve_school_reject(p_year, p_project, '已重新报学校');
  perform emit_event('fund_project', p_project, 'school_applied', null, 'applied',
    jsonb_build_object('year', p_year, 'subjects', k, 'again', again, 'on', coalesce(p_on, app_today()),
      'amount', (select sum(amount) from budget_apply where year = p_year and fund_project_id = p_project)));
  return k;
end $function$;

-- ---------- 4、5、6. 明细账 ----------
drop function if exists public.import_ledger(uuid, jsonb, jsonb, numeric, numeric, boolean);
create or replace function public.import_ledger(p_card uuid, p_rows jsonb, p_incomes jsonb, p_opening numeric, p_balance numeric, p_pooled boolean DEFAULT NULL::boolean, p_card_no text DEFAULT NULL::text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare c fund_card; e jsonb; k text; sid uuid; tid uuid; rid uuid; added int := 0; skipped int := 0; total numeric := 0; inc int := 0; mid uuid; matched int := 0; lines numeric; isum numeric;
  seen jsonb := '{}'::jsonb; have jsonb; d date; a numeric; ti text; vn text; sc text; sn text; rn text; no text := nullif(btrim(coalesce(p_card_no, '')), ''); has_prev boolean;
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

create or replace function public.set_school_balance(p_card uuid, p_balance numeric, p_frozen numeric, p_available numeric DEFAULT NULL::numeric)
 returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  perform need_role('finance');
  if p_balance is null or p_balance < 0 then raise exception '请填写学校系统余额'; end if;
  if coalesce(p_frozen, 0) < 0 then raise exception '冻结金额不得为负'; end if;
  if p_available is not null and p_available < 0 then raise exception '可用金额不得为负'; end if;
  update fund_card set school_balance = p_balance, school_frozen = coalesce(p_frozen, 0),
         school_available = coalesce(p_available, p_balance - coalesce(p_frozen, 0)), school_synced_at = now(), updated_at = now()
  where id = p_card;
  if not found then raise exception '经费卡不存在'; end if;
  perform card_balance_record(p_card, 'balance', p_balance, card_portal_balance(p_card));
end $function$;

-- ---------- 7. 学校项目编号 ----------
create or replace function set_fund_project_school_no(p_id uuid, p_no text) returns void
language plpgsql security definer set search_path = public as $$
declare no text := nullif(btrim(coalesce(p_no, '')), ''); p fund_project;
begin
  perform need_perm('card.manage');
  if length(no) > 60 then raise exception '学校项目编号不超过 60 个字符'; end if;
  select * into p from fund_project where id = p_id for update;
  if not found then raise exception '项目不存在'; end if;
  if no is not null and exists (select 1 from fund_project where school_no = no and id <> p_id) then raise exception '学校项目编号「%」已用在别的项目上', no; end if;
  update fund_project set school_no = no, updated_at = now() where id = p_id;
  perform emit_event('fund_project', p_id, 'school_no_set', p.school_no, no, '{}'::jsonb);
end $$;
grant execute on function set_fund_project_school_no(uuid, text) to app_api;

create or replace view api.fund_project as
 SELECT p.id, p.name, p.source, p.fund_kind, p.owner_id, u.name AS owner_name, p.quota, p.period_start, p.period_end, p.template_id, t.name AS template_name,
    p.end_rule, p.note, p.status, fund_granted(p.id) AS granted,
    ( SELECT COALESCE(sum(c.recalled), (0)::numeric) FROM fund_card c WHERE c.project_id = p.id) AS recalled,
    (( SELECT count(*) FROM fund_card c WHERE c.project_id = p.id))::integer AS cards,
    p.auto, p.close_rule, p.returned,
    p.school_no, p.returned_on
   FROM fund_project p
     JOIN card_template t ON t.id = p.template_id
     LEFT JOIN app_user u ON u.id = p.owner_id
  WHERE has_perm('read.finance') OR has_perm('card.manage') OR EXISTS (SELECT 1 FROM fund_card c WHERE c.project_id = p.id AND can_see_card(c.id));
