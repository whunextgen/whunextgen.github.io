-- 0314 05 申请、06 下达按项目登记卡号（年度预算推行第 5 步，12-09 定）
--   04 核算把各行放到项目·科目上（不挂卡）。05 财务岗按项目把各科目合计报学校，06 学校下达后按项目登记经费卡和各科目下达数，
--   04 放好的份随即挂到这张卡上。
--   一、budget_apply：报学校的快照（年度、项目、科目、金额、报送日、经办人），一个项目·科目一行。apply_school(年度, 项目)
--       按当前已放（预算行的放法 + API 充值行）重拍整项目的快照，旧的由审计留底。年度上的 applied_on 记最近一次报送日。
--       当前已放与快照不一致的标「有变动」，再报一次即可。
--   二、budget_issue / budget_issue_line：一个项目一年登记一次：经费卡（选该项目已有、有效期与预算年度相交的在用卡，或新开一张），
--       各科目的学校下达数（默认报学校的数，学校少给了照实填）。下达数加到这张卡的科目预算上（budget_line；卡有当年下达数的同加）。
--       卡上有自己任务书科目的用它们，没有的用模板科目。
--   三、挂卡：本年度该项目还没挂卡的放法（budget_allocation、budget_api_place）和没挂卡、还在办的支出申请，科目在这张卡上的都挂上；
--       同一项目·科目上已有挂了这张卡的一份的，并进去。科目对不上的不挂，列为「科目对不上」，财务岗回 04 重放。
--       已放多于学校下达的科目标「超出学校下达」，不挡登记。原来已经挂了卡的份不动。
--       挂上卡后，等着的支出申请照常审批（0310 的拒绝随之消失）；正则私信这些申请的提交人，并通知财务岗。
--   四、年度「登记学校已下达」另要求：本年度有还没挂卡的放法的项目都已登记学校下达（全部已挂卡的项目视同已登记），
--       已登记的项目没有科目对不上、还没挂卡的放法。
--   五、撤销登记（undo_school_issue）：年度还在 fixed、这次挂上的份和申请都没有已承诺的支出时可撤；只摘下这次挂上的，
--       并进去的拆回来，科目预算减回去；卡是这次新开、别处没用过的删掉，否则留着。

-- ---------- 当前已放：预算行的放法 + API 充值行，按年度、项目、科目 ----------
create view v_school_placed as
select year, fund_project_id, subject_id, sum(amount) as amount from (
  select b.year, a.fund_project_id, a.subject_id, a.amount
  from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id where b.status = 'submitted'
  union all
  select year, fund_project_id, subject_id, amount from budget_api_place
) x group by 1, 2, 3;

-- ---------- 一、05 报学校 ----------
create table budget_apply (
  id              uuid primary key default gen_random_uuid(),
  year            int not null references budget_year,
  fund_project_id uuid not null references fund_project,
  subject_id      uuid not null references template_subject,
  amount          numeric(14,2) not null check (amount >= 0),
  applied_on      date not null,
  applied_by      uuid references app_user,
  unique (year, fund_project_id, subject_id)
);
select seal('budget_apply');
create trigger audit after insert or update or delete on budget_apply for each row execute function trg_audit();
comment on table budget_apply is '05 报学校的快照：按项目·科目，再报一次整项目替换，旧的在审计里';

create function apply_school(p_year int, p_project uuid, p_on date default null) returns int
language plpgsql security definer set search_path = public as $$
declare y budget_year; k int;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后方可报学校', p_year; end if;
  if not exists (select 1 from fund_project where id = p_project) then raise exception '项目不存在'; end if;
  if not exists (select 1 from v_school_placed where year = p_year and fund_project_id = p_project and amount > 0) then
    raise exception '这个项目还没有放上预算，先在第 04 步核算';
  end if;
  delete from budget_apply where year = p_year and fund_project_id = p_project;
  insert into budget_apply (year, fund_project_id, subject_id, amount, applied_on, applied_by)
  select p_year, p_project, subject_id, amount, coalesce(p_on, app_today()), app_uid() from v_school_placed
  where year = p_year and fund_project_id = p_project and amount > 0;
  get diagnostics k = row_count;
  update budget_year set applied_on = greatest(coalesce(applied_on, coalesce(p_on, app_today())), coalesce(p_on, app_today())) where year = p_year;
  return k;
end $$;
select expose('apply_school(integer, uuid, date)');
insert into rbac_fn (fn, sig, perm) values ('apply_school', '*', 'budget.issue') on conflict do nothing;

-- ---------- 二、06 学校下达 ----------
create table budget_issue (
  id              uuid primary key default gen_random_uuid(),
  year            int not null references budget_year,
  fund_project_id uuid not null references fund_project,
  card_id         uuid not null references fund_card,
  card_created    boolean not null default false,     -- 这次登记新开的卡
  granted_added   boolean not null default false,     -- 下达数同时加到了卡的当年下达数上
  issued_on       date not null,
  issued_by       uuid references app_user,
  created_at      timestamptz not null default now(),
  unique (year, fund_project_id)
);
create table budget_issue_line (
  issue_id   uuid not null references budget_issue on delete cascade,
  subject_id uuid not null references template_subject,
  amount     numeric(14,2) not null check (amount >= 0),
  primary key (issue_id, subject_id)
);
-- 这次登记挂上的放法：row_id 是挂了卡的那一份；并进已有一份的，merged 记并进去的金额（撤销时拆回来）
create table budget_issue_move (
  issue_id uuid not null references budget_issue on delete cascade,
  kind     text not null check (kind in ('line','api')),
  row_id   uuid not null,
  merged   numeric(14,2),
  line_id  uuid, q smallint, subject_id uuid not null
);
alter table expense_request add column issue_id uuid references budget_issue;
select seal('budget_issue', 'budget_issue_line', 'budget_issue_move');
create trigger audit after insert or update or delete on budget_issue for each row execute function trg_audit();
create trigger audit after insert or update or delete on budget_issue_line for each row execute function trg_audit();
comment on table budget_issue is '06 学校下达：一个项目一年一次，登记经费卡和各科目下达数；本年度该项目还没挂卡的放法和支出申请随之挂上';

-- 卡上用的科目：卡有自己任务书科目的用它们，没有的用模板科目
create function card_subject_ids(p_card uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  select s.id from template_subject s where s.card_id = p_card
  union all
  select s.id from template_subject s join fund_card c on c.id = p_card
  where s.template_id = c.template_id and s.card_id is null and not exists (select 1 from template_subject o where o.card_id = p_card)
$$;

-- 这次登记挂上的份或申请上有没有已承诺（含学校审核中、已入账）的支出
create function school_issue_used(p_issue uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from expense_request r join budget_issue i on i.id = p_issue
    where r.card_id = i.card_id and r.status in ('committed','at_school','posted')
      and (r.issue_id = p_issue or exists (select 1 from budget_issue_move m join budget_allocation a on a.id = m.row_id
                                           where m.issue_id = p_issue and m.kind = 'line' and a.line_id = r.budget_line_id and a.subject_id = r.subject_id)))
$$;

-- 登记学校下达。p_card：选已有的卡；为空则按 p_card_no 等新开一张。p_amounts：[{subject_id, amount}]，为空取报学校的数
create function register_school_issue(p_year int, p_project uuid, p_card uuid, p_amounts jsonb default null, p_on date default null,
                                      p_card_no text default null, p_name text default null, p_start date default null, p_cutoff date default null) returns uuid
language plpgsql security definer set search_path = public as $$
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
    if length(no) > 40 then raise exception '经费卡号不得超过 40 个字符'; end if;
    if length(nm) > 60 then raise exception '经费卡名称不得超过 60 个字'; end if;
    if exists (select 1 from fund_card where card_no = no and year = p_year) then raise exception '% 年已有卡号为「%」的经费卡', p_year, no; end if;
    if coalesce(p_cutoff, budget_year_end(p_year)) < coalesce(p_start, budget_year_start(p_year)) then raise exception '单据截止日不得早于下达日'; end if;
    insert into fund_card (project_id, year, card_no, name, template_id, owner_id, fund_kind, start_date, cutoff_date, end_rule)
    values (p_project, p_year, no, coalesce(nm, p.name), p.template_id, p.owner_id, p.fund_kind,
            coalesce(p_start, budget_year_start(p_year)), coalesce(p_cutoff, budget_year_end(p_year)), p.end_rule) returning * into c;
    insert into budget_line (card_id, subject_id, amount) select c.id, s.id, 0 from template_subject s where s.template_id = p.template_id and s.card_id is null;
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
  for who in select distinct requested_by from expense_request where issue_id = iid and requested_by is not null loop
    select string_agg('「' || title || '」', '、' order by created_at) into titles from expense_request where issue_id = iid and requested_by = who;
    perform notify_user(who, format('项目「%s」%s 年度的经费卡已由学校下达并登记（卡号 %s），支出申请%s可以继续审批', p.name, p_year, c.card_no, titles));
  end loop;
  if nreq > 0 then
    perform notify_perm('request.process', format('项目「%s」%s 年度已登记学校下达（卡号 %s），%s 笔等着经费卡的支出申请已挂上卡，可以继续审批', p.name, p_year, c.card_no, nreq));
  end if;
  return iid;
end $$;
select expose('register_school_issue(integer, uuid, uuid, jsonb, date, text, text, date, date)');
insert into rbac_fn (fn, sig, perm) values ('register_school_issue', '*', 'budget.issue') on conflict do nothing;

create function undo_school_issue(p_year int, p_project uuid) returns void
language plpgsql security definer set search_path = public as $$
declare y budget_year; i budget_issue; c fund_card; m record; total numeric;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  select * into i from budget_issue where year = p_year and fund_project_id = p_project for update;
  if not found then raise exception '这个项目 % 年度还没有登记学校下达', p_year; end if;
  if y.stage <> 'fixed' then raise exception '% 年度已登记学校已下达，不能再撤销项目的登记', p_year; end if;
  if school_issue_used(i.id) then raise exception '这次挂上卡的预算上已有承诺的支出，不能撤销登记'; end if;
  select * into c from fund_card where id = i.card_id for update;
  -- 摘下这次挂上的放法；并进去的拆回来
  for m in select * from budget_issue_move where issue_id = i.id loop
    if m.kind = 'line' then
      if m.merged is null then update budget_allocation set card_id = null where id = m.row_id;
      else
        update budget_allocation set amount = amount - m.merged where id = m.row_id;
        delete from budget_allocation where id = m.row_id and amount <= 0;
        insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values (m.line_id, p_project, null, m.subject_id, m.merged)
        on conflict on constraint budget_allocation_place_key do update set amount = budget_allocation.amount + excluded.amount;
      end if;
    else
      if m.merged is null then update budget_api_place set card_id = null where id = m.row_id;
      else
        update budget_api_place set amount = amount - m.merged where id = m.row_id;
        delete from budget_api_place where id = m.row_id and amount <= 0;
        insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount) values (p_year, m.q, p_project, null, m.subject_id, m.merged)
        on conflict on constraint budget_api_place_key do update set amount = budget_api_place.amount + excluded.amount;
      end if;
    end if;
  end loop;
  update expense_request set card_id = null, issue_id = null, updated_at = now() where issue_id = i.id;
  -- 科目预算减回去
  for m in select subject_id, amount from budget_issue_line where issue_id = i.id loop
    update budget_line set amount = greatest(amount - m.amount, 0) where card_id = c.id and subject_id = m.subject_id;
  end loop;
  select coalesce(sum(amount), 0) into total from budget_issue_line where issue_id = i.id;
  if i.granted_added then update fund_card set granted = granted - total, updated_at = now() where id = c.id; end if;
  delete from budget_issue where id = i.id;
  -- 这次新开、别处没用过的卡删掉
  if i.card_created and not exists (select 1 from budget_allocation where card_id = c.id) and not exists (select 1 from budget_api_place where card_id = c.id)
     and not exists (select 1 from expense_request where card_id = c.id) and not exists (select 1 from budget_issue where card_id = c.id)
     and not exists (select 1 from budget_line where card_id = c.id and amount <> 0) and not exists (select 1 from budget_change where card_id = c.id) then
    begin
      delete from budget_line where card_id = c.id;
      delete from fund_card where id = c.id;
    exception when foreign_key_violation then null;   -- 别处还引用着：留着
    end;
  end if;
end $$;
select expose('undo_school_issue(integer, uuid)');
insert into rbac_fn (fn, sig, perm) values ('undo_school_issue', '*', 'budget.issue') on conflict do nothing;

-- 本年度还没登记学校下达、又有还没挂卡的放法的项目（全部已挂卡的项目视同已登记）
create function school_issue_missing(p_year int) returns text language sql stable security definer set search_path = public as $$
  select string_agg(f.name, '、' order by f.name) from fund_project f
  where not exists (select 1 from budget_issue i where i.year = p_year and i.fund_project_id = f.id)
    and (exists (select 1 from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
                 where b.year = p_year and b.status = 'submitted' and a.fund_project_id = f.id and a.card_id is null and a.amount > 0)
      or exists (select 1 from budget_api_place x where x.year = p_year and x.fund_project_id = f.id and x.card_id is null and x.amount > 0))
$$;

-- 已登记、但还有放法科目对不上没挂上卡的项目
create function school_issue_unattached(p_year int) returns text language sql stable security definer set search_path = public as $$
  select string_agg(f.name, '、' order by f.name) from fund_project f
  where exists (select 1 from budget_issue i where i.year = p_year and i.fund_project_id = f.id)
    and (exists (select 1 from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
                 where b.year = p_year and b.status = 'submitted' and a.fund_project_id = f.id and a.card_id is null and a.amount > 0)
      or exists (select 1 from budget_api_place x where x.year = p_year and x.fund_project_id = f.id and x.card_id is null and x.amount > 0))
$$;

do $mig$
declare d text := pg_get_functiondef('public.advance_budget_year(integer, text, numeric, date)'::regprocedure); o text;
begin
  o := d;
  d := replace(d, $a$    update budget_year set stage = 'issued', issued_by = app_uid(), issued_at = now() where year = p_year;$a$,
    $a$    if school_issue_missing(p_year) is not null then
      raise exception '以下项目还没有登记学校下达：%。请在第 06 步逐个项目登记经费卡和下达数', school_issue_missing(p_year);
    end if;
    if school_issue_unattached(p_year) is not null then
      raise exception '以下项目还有放法科目对不上、没挂上卡：%。请回第 04 步改放到卡上有的科目，再撤销登记、重新登记', school_issue_unattached(p_year);
    end if;
    update budget_year set stage = 'issued', issued_by = app_uid(), issued_at = now() where year = p_year;$a$);
  if d = o then raise exception '0314: advance_budget_year 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 视图 ----------
-- 05：按项目·科目：当前已放、报学校的数、学校下达数
create view api.school_apply as
with k as (
  select year, fund_project_id, subject_id from v_school_placed where amount <> 0
  union select year, fund_project_id, subject_id from budget_apply
  union select i.year, i.fund_project_id, l.subject_id from budget_issue i join budget_issue_line l on l.issue_id = i.id
)
select k.year, k.fund_project_id, f.name as fund_project_name, k.subject_id, s.name as subject_name, s.sort,
       coalesce((select amount from v_school_placed v where v.year = k.year and v.fund_project_id = k.fund_project_id and v.subject_id = k.subject_id), 0) as placed,
       (select amount from budget_apply x where x.year = k.year and x.fund_project_id = k.fund_project_id and x.subject_id = k.subject_id) as applied,
       (select l.amount from budget_issue i join budget_issue_line l on l.issue_id = i.id where i.year = k.year and i.fund_project_id = k.fund_project_id and l.subject_id = k.subject_id) as issued
from k join fund_project f on f.id = k.fund_project_id join template_subject s on s.id = k.subject_id
where has_perm('read.finance') or has_perm('budget.issue');
grant select on api.school_apply to app_api;

-- 05、06：每个项目一行
create view api.school_project as
with p as (
  select year, fund_project_id from v_school_placed where amount <> 0
  union select year, fund_project_id from budget_apply
  union select year, fund_project_id from budget_issue
)
select p.year, p.fund_project_id, f.name as fund_project_name,
       coalesce((select sum(amount) from v_school_placed v where v.year = p.year and v.fund_project_id = p.fund_project_id), 0) as placed,
       coalesce((select sum(a.amount) from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
                 where b.year = p.year and b.status = 'submitted' and a.fund_project_id = p.fund_project_id and a.card_id is null), 0)
       + coalesce((select sum(x.amount) from budget_api_place x where x.year = p.year and x.fund_project_id = p.fund_project_id and x.card_id is null), 0) as cardless,
       (select sum(amount) from budget_apply x where x.year = p.year and x.fund_project_id = p.fund_project_id) as applied,
       (select max(applied_on) from budget_apply x where x.year = p.year and x.fund_project_id = p.fund_project_id) as applied_on,
       (select u.name from budget_apply x join app_user u on u.id = x.applied_by where x.year = p.year and x.fund_project_id = p.fund_project_id order by x.applied_on desc limit 1) as applied_by_name,
       (exists (select 1 from budget_apply x where x.year = p.year and x.fund_project_id = p.fund_project_id) and exists (
          select 1 from (select subject_id, amount from v_school_placed v where v.year = p.year and v.fund_project_id = p.fund_project_id and v.amount <> 0) a
          full join (select subject_id, amount from budget_apply x where x.year = p.year and x.fund_project_id = p.fund_project_id) b on b.subject_id = a.subject_id
          where coalesce(a.amount, 0) <> coalesce(b.amount, 0))) as changed,
       i.id as issue_id, i.card_id, c.card_no, c.name as card_name, i.card_created, i.issued_on,
       (select name from app_user where id = i.issued_by) as issued_by_name,
       (select sum(amount) from budget_issue_line where issue_id = i.id) as issued,
       -- 已放多于学校下达的科目
       case when i.id is not null then (select coalesce(jsonb_agg(jsonb_build_object('subject_id', v.subject_id, 'subject_name', s.name, 'placed', v.amount, 'issued', coalesce(l.amount, 0)) order by s.sort, s.name), '[]')
          from v_school_placed v join template_subject s on s.id = v.subject_id left join budget_issue_line l on l.issue_id = i.id and l.subject_id = v.subject_id
          where v.year = p.year and v.fund_project_id = p.fund_project_id and v.amount > coalesce(l.amount, 0) + 0.005) end as over,
       -- 登记后还没挂卡的（科目对不上）
       case when i.id is not null then (select coalesce(jsonb_agg(u order by u->>'kind', u->>'label'), '[]') from (
          select jsonb_build_object('kind', 'line', 'id', a.id, 'label', coalesce(t.code || ' ', '') || l.purpose, 'subject_name', s.name, 'amount', a.amount) u
          from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id left join project t on t.id = b.project_id join template_subject s on s.id = a.subject_id
          where b.year = p.year and a.fund_project_id = p.fund_project_id and a.card_id is null
          union all
          select jsonb_build_object('kind', 'api', 'id', x.id, 'label', api_q_label(x.q), 'subject_name', s.name, 'amount', x.amount)
          from budget_api_place x join template_subject s on s.id = x.subject_id where x.year = p.year and x.fund_project_id = p.fund_project_id and x.card_id is null
          union all
          select jsonb_build_object('kind', 'request', 'id', r.id, 'label', r.title, 'subject_name', s.name, 'amount', r.amount)
          from expense_request r join project_budget_line l on l.id = r.budget_line_id join project_budget b on b.id = l.budget_id join template_subject s on s.id = r.subject_id
          where b.year = p.year and r.fund_project_id = p.fund_project_id and r.card_id is null and r.status not in ('rejected','released')) z) end as unattached,
       -- 登记时可选的卡：该项目在用、有效期与预算年度相交的卡，各带卡上的科目
       (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'card_no', k.card_no, 'name', k.name, 'start_date', k.start_date, 'cutoff_date', k.cutoff_date,
                 'subjects', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.sort, s.name), '[]') from template_subject s where s.id in (select card_subject_ids(k.id))))
                 order by k.year desc, k.card_no), '[]')
          from fund_card k where k.project_id = p.fund_project_id and k.status = 'active'
            and k.start_date <= budget_year_end(p.year) and k.cutoff_date >= budget_year_start(p.year)) as cards,
       -- 新开卡用的模板科目
       (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.sort, s.name), '[]') from template_subject s where s.template_id = f.template_id and s.card_id is null) as new_subjects,
       budget_year_start(p.year) as year_start, budget_year_end(p.year) as year_end,
       (i.id is not null and (select stage from budget_year where year = p.year) = 'fixed' and not school_issue_used(i.id)) as can_undo
from p join fund_project f on f.id = p.fund_project_id
left join budget_issue i on i.year = p.year and i.fund_project_id = p.fund_project_id
left join fund_card c on c.id = i.card_id
where has_perm('read.finance') or has_perm('budget.issue');
grant select on api.school_project to app_api;
comment on view api.school_project is '05 报学校、06 学校下达：每个项目一行。placed 当前已放，applied 报学校的数（applied_on 报送日，changed 已放与报的不一致），issued 学校下达数和卡号，over 已放多于下达的科目，unattached 登记后科目对不上、还没挂卡的放法和申请，cards 可选的已有经费卡，new_subjects 新开卡的科目';
