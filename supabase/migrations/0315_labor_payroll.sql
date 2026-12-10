-- 0315 劳务行进工资表（年度预算推行第 6 步，12-09 定）
--   劳务类（budget_category.labor，种子里的 LABOR「劳务费」）的预算行不走支出申请，按行经工资表发放。
--   用的是每月工资表（salary_month / salary_line，0187，财务岗 salary.manage 编制）。「人员经费」（staff_assignment / payroll_sheet，
--   按月把人挂到经费卡上）没有数据、也不是每月实际编的那张表，本迁移不动它。
--   一、labor_entry：一笔劳务记在哪条劳务行上：月份、人员档案、金额、说明、来源（topic 课题提报 / salary 工资条计入）、状态
--       （pending 待确认 / confirmed 已确认 / returned 已退回）。项目·科目（及经费卡）取这一行的放法：挂了卡的份优先，
--       没挂卡的记项目·科目（同没挂卡的支出申请）；第 06 步登记学校下达时随支出申请一起挂上卡，撤销登记时摘下。
--       待确认、已确认的计入这一行的已用（v_line_use → v_line / v_alloc / topic_unit_exec），所以课题执行和剩余含工资表发的劳务；
--       所在月份的工资表已确认的算已入账。超出这一行剩余（或放法剩余）的拒绝；课题没核算完成、行被驳回的（line_live）拒绝。
--   二、课题负责人（与 submit_line_adjust 同一批人）对本课题的劳务行「提报劳务」：人员、月份、金额、说明 → 进那个月工资表的
--       「课题提报」，待确认；编工资表的人（salary.manage：财务岗、中心负责人）确认或退回（退回写原因），工资表确认后不能再动。
--       提报时正则通知编工资表的人，确认、退回时私信提报人。
--   三、中心固定工资（如中心公共开支的「中心博士、硕士、助理、财务固定工资」）：编工资表时把工资条计入一条劳务行
--       （charge_salary_line 逐条，charge_salary_month「全部计入」把本月还没计入的都计入）。没有现成的规则判断谁该计入哪一行，
--       所以不自动计入。工资条改金额时，计入的金额跟着改，超出剩余的拒绝；移出工资条，计入随之删掉。
--   四、支出申请不能用劳务行：「劳务费通过工资表发放，请在课题页提报劳务」。只拦新提交的，已有的申请不动。
--   五、谁能看：labor_entry 有金额，只给看全部工资的人（salary.read）和这一行的课题负责人看；课题的普通成员看不到。

-- ---------- 一、劳务记录 ----------
create table labor_entry (
  id              uuid primary key default gen_random_uuid(),
  month           date not null check (extract(day from month) = 1),
  person_id       uuid not null references person,
  line_id         uuid not null references project_budget_line,
  amount          numeric(12,2) not null check (amount > 0),
  note            text check (note is null or length(note) <= 200),
  source          text not null check (source in ('topic','salary')),
  salary_line_id  uuid unique references salary_line on delete cascade,
  status          text not null default 'pending' check (status in ('pending','confirmed','returned')),
  fund_project_id uuid not null references fund_project,
  subject_id      uuid not null references template_subject,
  card_id         uuid references fund_card,
  issue_id        uuid references budget_issue on delete set null,
  proposed_by     uuid references app_user,
  proposed_at     timestamptz not null default now(),
  decided_by      uuid references app_user,
  decided_at      timestamptz,
  decide_note     text,
  check (source = 'topic' or salary_line_id is not null)
);
create index on labor_entry (line_id);
create index on labor_entry (month);
select seal('labor_entry');
create trigger audit after insert or update or delete on labor_entry for each row execute function trg_audit();
comment on table labor_entry is '劳务行经工资表发放：每笔记在哪条劳务行、哪个月、给谁、多少；课题提报的待编工资表的人确认，工资条计入的直接确认';

create function line_is_labor(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_budget_line l join budget_category c on c.id = l.category_id where l.id = p_line and c.labor)
$$;

-- 已用里算上劳务：待确认、已确认的；所在月份工资表已确认的算已入账
create or replace view v_line_use as
 SELECT r.budget_line_id AS line_id, r.card_id, r.subject_id,
        CASE WHEN r.status = 'posted'::text THEN COALESCE(v.amount, r.amount) ELSE r.amount END AS amt,
        r.status = 'posted'::text AS posted, r.status = 'pending'::text AS pending, v.posted_on, r.fund_project_id
   FROM expense_request r LEFT JOIN voucher v ON v.request_id = r.id
  WHERE r.budget_line_id IS NOT NULL AND (r.status = ANY (ARRAY['pending'::text, 'committed'::text, 'at_school'::text, 'returned'::text, 'posted'::text]))
UNION ALL
 SELECT x.line_id, NULL::uuid AS card_id, NULL::uuid AS subject_id, x.amount AS amt, true AS posted, false AS pending,
        (x.at AT TIME ZONE 'Asia/Shanghai'::text)::date AS posted_on, NULL::uuid AS fund_project_id
   FROM budget_coin_exchange x
UNION ALL
 SELECT e.line_id, e.card_id, e.subject_id, e.amount::numeric(14,2) AS amt,
        e.status = 'confirmed' and exists (select 1 from salary_month m where m.month = e.month and m.status = 'confirmed') AS posted,
        e.status = 'pending' AS pending, e.month AS posted_on, e.fund_project_id
   FROM labor_entry e WHERE e.status in ('pending','confirmed');

-- 课题执行按研究单元分列：劳务记在课题自身（不算支出申请笔数）
create or replace view api.topic_unit_exec as
 WITH x AS (
   SELECT l.year, COALESCE(CASE WHEN lp.layer = 'paper'::text THEN lp.parent_id ELSE NULL::uuid END, l.project_id) AS topic_id,
          COALESCE(r.project_id, l.project_id) AS owner_id,
          CASE WHEN r.status = 'posted'::text THEN COALESCE(v.amount, r.amount) ELSE r.amount END AS amt,
          r.status = 'posted'::text AS posted, r.status = 'pending'::text AS pending, false AS coin, false AS labor
     FROM expense_request r JOIN v_line l ON l.id = r.budget_line_id JOIN project lp ON lp.id = l.project_id LEFT JOIN voucher v ON v.request_id = r.id
    WHERE r.status = ANY (ARRAY['pending'::text, 'committed'::text, 'at_school'::text, 'returned'::text, 'posted'::text])
   UNION ALL
   SELECT l.year, COALESCE(CASE WHEN lp.layer = 'paper'::text THEN lp.parent_id ELSE NULL::uuid END, l.project_id),
          x_1.unit_id, x_1.amount, true, false, true, false
     FROM budget_coin_exchange x_1 JOIN v_line l ON l.id = x_1.line_id JOIN project lp ON lp.id = l.project_id
   UNION ALL
   SELECT l.year, COALESCE(CASE WHEN lp.layer = 'paper'::text THEN lp.parent_id ELSE NULL::uuid END, l.project_id),
          l.project_id, e.amount,
          e.status = 'confirmed' and exists (select 1 from salary_month m where m.month = e.month and m.status = 'confirmed'),
          e.status = 'pending', false, true
     FROM labor_entry e JOIN v_line l ON l.id = e.line_id JOIN project lp ON lp.id = l.project_id
    WHERE e.status in ('pending','confirmed')
 ), g AS (
   SELECT x.year, x.topic_id, NULLIF(x.owner_id, x.topic_id) AS unit_id,
          count(*) FILTER (WHERE NOT x.coin AND NOT x.labor)::integer AS n,
          COALESCE(sum(x.amt), 0::numeric) AS used,
          COALESCE(sum(x.amt) FILTER (WHERE x.posted), 0::numeric) AS actual,
          COALESCE(sum(x.amt) FILTER (WHERE NOT x.posted), 0::numeric) AS committed,
          COALESCE(sum(x.amt) FILTER (WHERE x.pending), 0::numeric) AS pending,
          COALESCE(sum(x.amt) FILTER (WHERE x.coin), 0::numeric) AS coin
     FROM x WHERE app_role() IS NOT NULL AND can_see_project(x.topic_id)
    GROUP BY x.year, x.topic_id, (NULLIF(x.owner_id, x.topic_id))
 )
 SELECT g.year, g.topic_id, g.unit_id, u.code AS unit_code, u.name AS unit_name, g.n, g.used, g.actual, g.committed, g.pending, g.coin
   FROM g LEFT JOIN project u ON u.id = g.unit_id;

-- ---------- 放法与校验 ----------
-- 记到这一行的哪一份放法上：挂了卡的份优先，再按剩余多的；剩余不够的拒绝
create function labor_pick(p_line uuid, p_amount numeric, out fund_project_id uuid, out subject_id uuid, out card_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare l v_line;
begin
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  if not line_is_labor(p_line) then raise exception '只有劳务行经工资表发放'; end if;
  if not line_live(p_line) then raise exception '劳务行「%」还不能发放：课题还没有核算完成，或这一行已驳回', l.purpose; end if;
  if p_amount is null or p_amount <= 0 then raise exception '金额须大于 0'; end if;
  if l.used + p_amount > coalesce(l.fixed, 0) then
    raise exception '超出劳务行「%」的剩余：核定 %，已用 %，剩余 %，不足 %', l.purpose, coalesce(l.fixed, 0), l.used, coalesce(l.fixed, 0) - l.used, p_amount;
  end if;
  select a.fund_project_id, a.subject_id, a.card_id into fund_project_id, subject_id, card_id from v_alloc a
  where a.line_id = p_line and a.amount - a.used >= p_amount order by (a.card_id is null), a.amount - a.used desc, a.id limit 1;
  if fund_project_id is null then raise exception '劳务行「%」放到项目·科目上的数剩余不足 %，请联系财务岗', l.purpose, p_amount; end if;
end $$;

-- 插入、改金额后：这一行和所在那份放法都不能超
create function trg_labor_check() returns trigger language plpgsql security definer set search_path = public as $$
declare l v_line;
begin
  if new.status not in ('pending','confirmed') then return null; end if;
  select * into l from v_line where id = new.line_id;
  if l.used > coalesce(l.fixed, 0) then
    raise exception '超出劳务行「%」的剩余：核定 %，含这一笔已用 %，超出 %', l.purpose, coalesce(l.fixed, 0), l.used, l.used - coalesce(l.fixed, 0);
  end if;
  if exists (select 1 from v_alloc a where a.line_id = new.line_id and a.subject_id = new.subject_id
             and (a.card_id = new.card_id or (a.card_id is null and new.card_id is null and a.fund_project_id = new.fund_project_id)) and a.used > a.amount) then
    raise exception '劳务行「%」放到项目·科目上的数剩余不足', l.purpose;
  end if;
  return null;
end $$;
create constraint trigger labor_check after insert or update of amount, status, line_id on labor_entry deferrable initially immediate for each row execute function trg_labor_check();

-- 工资条改金额：计入的跟着改；改成 0 的不再计入
create function trg_salary_line_labor() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.amount = old.amount then return null; end if;
  if new.amount <= 0 then delete from labor_entry where salary_line_id = new.id;
  else update labor_entry set amount = new.amount where salary_line_id = new.id;
  end if;
  return null;
end $$;
create trigger salary_line_labor after update of amount on salary_line for each row execute function trg_salary_line_labor();

-- ---------- 二、课题提报 ----------
create function propose_labor(p_line uuid, p_person uuid, p_month date, p_amount numeric, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; yr int; pr person; pk record; nt text := nullif(btrim(coalesce(p_note, '')), ''); id_ uuid; tp project; pl text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select b.year, l.purpose into yr, pl from project_budget_line l join project_budget b on b.id = l.budget_id where l.id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  if not (line_adjuster(p_line, app_uid()) or has_perm('salary.manage')) then raise exception '劳务由这一行的课题负责人提报' using errcode = '42501'; end if;
  if p_month is null then raise exception '请选月份'; end if;
  if m < date_trunc('month', budget_year_start(yr)) or m > budget_year_end(yr) then raise exception '月份须在 % 年度内（% 至 %）', yr, budget_year_start(yr), budget_year_end(yr); end if;
  select * into pr from person where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  if pr.status not in ('active','offroll') then raise exception '%不在岗，不能发放劳务', pr.name; end if;
  if exists (select 1 from salary_month where month = m and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(m, 'YYYY-MM'); end if;
  if length(nt) > 200 then raise exception '说明不超过 200 个字'; end if;
  select * into pk from labor_pick(p_line, p_amount);
  insert into labor_entry (month, person_id, line_id, amount, note, source, status, fund_project_id, subject_id, card_id, proposed_by)
  values (m, p_person, p_line, round(p_amount, 2), nt, 'topic', 'pending', pk.fund_project_id, pk.subject_id, pk.card_id, app_uid()) returning id into id_;
  select p.* into tp from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id where l.id = p_line;
  perform notify_perm('salary.manage', format('待确认：%s「%s」提报 %s 劳务，%s %s 元。请在工资页的 %s 工资表里确认或退回',
    tp.code, pl, to_char(m, 'YYYY-MM'), pr.name, to_char(p_amount, 'FM999,999,990.00'), to_char(m, 'YYYY-MM')));
  return id_;
end $$;

create function decide_labor(p_id uuid, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e labor_entry; n text := nullif(btrim(coalesce(p_note, '')), ''); pl text; pn text;
begin
  perform need_perm('salary.manage');
  select * into e from labor_entry where id = p_id for update;
  if not found then raise exception '没有这笔劳务'; end if;
  if e.status <> 'pending' then raise exception '这笔劳务不在待确认状态'; end if;
  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '工资表已确认，要改请先撤回确认'; end if;
  if not p_ok and n is null then raise exception '退回须写明原因'; end if;
  select purpose into pl from project_budget_line where id = e.line_id;
  select name into pn from person where id = e.person_id;
  update labor_entry set status = case when p_ok then 'confirmed' else 'returned' end, decided_by = app_uid(), decided_at = now(), decide_note = n where id = p_id;
  perform notify_user(e.proposed_by, case when p_ok
    then format('你提报的 %s 劳务（「%s」，%s %s 元）已确认，列入当月工资表', to_char(e.month, 'YYYY-MM'), pl, pn, to_char(e.amount, 'FM999,999,990.00'))
    else format('你提报的 %s 劳务（「%s」，%s %s 元）已退回：%s', to_char(e.month, 'YYYY-MM'), pl, pn, to_char(e.amount, 'FM999,999,990.00'), n) end);
end $$;

-- 提报人撤回待确认或已退回的提报
create function withdraw_labor(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare e labor_entry;
begin
  select * into e from labor_entry where id = p_id for update;
  if not found then raise exception '没有这笔劳务'; end if;
  if e.source <> 'topic' or e.status = 'confirmed' then raise exception '已确认的劳务不能撤回'; end if;
  if not (e.proposed_by = app_uid() or line_adjuster(e.line_id, app_uid()) or has_perm('salary.manage')) then raise exception '只有提报人能撤回' using errcode = '42501'; end if;
  delete from labor_entry where id = p_id;
end $$;

-- ---------- 三、工资条计入劳务行 ----------
create function charge_salary_line(p_salary_line uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s salary_line; pk record;
begin
  perform need_perm('salary.manage');
  select * into s from salary_line where id = p_salary_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(s.month);
  delete from labor_entry where salary_line_id = p_salary_line;
  if p_line is null then return; end if;
  if s.amount <= 0 then raise exception '实发为 0，不用计入'; end if;
  select * into pk from labor_pick(p_line, s.amount);
  insert into labor_entry (month, person_id, line_id, amount, source, salary_line_id, status, fund_project_id, subject_id, card_id, proposed_by, decided_by, decided_at)
  values (s.month, s.person_id, p_line, s.amount, 'salary', s.id, 'confirmed', pk.fund_project_id, pk.subject_id, pk.card_id, app_uid(), app_uid(), now());
end $$;

-- 全部计入：本月还没计入的工资条都计入这一行
create function charge_salary_month(p_month date, p_line uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s salary_line; n int := 0;
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  if p_line is null then raise exception '请选劳务行'; end if;
  for s in select l.* from salary_line l join person p on p.id = l.person_id
           where l.month = p_month and l.amount > 0 and not exists (select 1 from labor_entry e where e.salary_line_id = l.id) order by p.name loop
    perform charge_salary_line(s.id, p_line); n := n + 1;
  end loop;
  return n;
end $$;

select expose('propose_labor(uuid, uuid, date, numeric, text)', 'decide_labor(uuid, boolean, text)', 'withdraw_labor(uuid)',
              'charge_salary_line(uuid, uuid)', 'charge_salary_month(date, uuid)');
insert into rbac_fn (fn, sig, perm) values ('decide_labor', '*', 'salary.manage'), ('charge_salary_line', '*', 'salary.manage'), ('charge_salary_month', '*', 'salary.manage')
on conflict do nothing;

-- 确认工资表：课题提报的还有待确认的先处理
do $mig$
declare d text := pg_get_functiondef('public.confirm_salary_month(date)'::regprocedure); o text;
begin
  o := d;
  d := replace(d, $a$  perform salary_draft(p_month);
  update salary_month set status = 'confirmed'$a$, $a$  perform salary_draft(p_month);
  if exists (select 1 from labor_entry where month = p_month and status = 'pending') then
    raise exception '本月还有 % 笔课题提报的劳务待确认，先确认或退回', (select count(*) from labor_entry where month = p_month and status = 'pending');
  end if;
  update salary_month set status = 'confirmed'$a$);
  if d = o then raise exception '0315: confirm_salary_month 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 四、支出申请不能用劳务行 ----------
do $mig$
declare d text := pg_get_functiondef('public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid)'::regprocedure); o text;
begin
  o := d;
  d := replace(d, $a$  if coalesce((select finance_only from expense_type where id = p_type), false)$a$, $a$  if line_is_labor(p_line) then
    raise exception '拦截：劳务费通过工资表发放，请在课题页提报劳务';
  end if;
  if coalesce((select finance_only from expense_type where id = p_type), false)$a$);
  if d = o then raise exception '0315: submit_project_request 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 06 登记学校下达：劳务随支出申请一起挂卡、撤销时摘下 ----------
do $mig$
declare d text; o text;
begin
  d := pg_get_functiondef('public.register_school_issue(integer, uuid, uuid, jsonb, date, text, text, date, date)'::regprocedure); o := d;
  d := replace(d, $a$  get diagnostics nreq = row_count;$a$, $a$  get diagnostics nreq = row_count;
  update labor_entry e set card_id = c.id, issue_id = iid
  from project_budget_line l join project_budget b on b.id = l.budget_id
  where l.id = e.line_id and b.year = p_year and e.fund_project_id = p_project and e.card_id is null and e.subject_id = any (subs);$a$);
  if d = o then raise exception '0315: register_school_issue 没改上'; end if;
  execute d;
  d := pg_get_functiondef('public.undo_school_issue(integer, uuid)'::regprocedure); o := d;
  d := replace(d, $a$  update expense_request set card_id = null, issue_id = null, updated_at = now() where issue_id = i.id;$a$,
    $a$  update expense_request set card_id = null, issue_id = null, updated_at = now() where issue_id = i.id;
  update labor_entry set card_id = null, issue_id = null where issue_id = i.id;$a$);
  d := replace(d, $a$  if school_issue_used(i.id) then$a$, $a$  if exists (select 1 from labor_entry e join salary_month sm on sm.month = e.month and sm.status = 'confirmed' where e.issue_id = i.id and e.status = 'confirmed') then
    raise exception '这次挂上卡的劳务已随工资表确认，不能撤销登记';
  end if;
  if school_issue_used(i.id) then$a$);
  if d = o then raise exception '0315: undo_school_issue 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 五、视图 ----------
-- 劳务行：看全部工资的人看全部；课题负责人看本课题的
create view api.labor_line as
select l.id, l.year, l.project_id, p.code as topic_code, p.name as topic_name, p.kind as topic_kind, l.purpose, l.fixed, l.used, coalesce(l.fixed, 0) - l.used as rest,
       line_live(l.id) as live, line_adjuster(l.id, app_uid()) as mine
from v_line l join project p on p.id = l.project_id join budget_category c on c.id = l.category_id
where c.labor and coalesce(l.fixed, 0) > 0 and app_uid() is not null and (has_perm('salary.read') or line_adjuster(l.id, app_uid()));
grant select on api.labor_line to app_api;
comment on view api.labor_line is '劳务行：经工资表发放。rest 剩余（核定数减已用，已用含工资表发的劳务），live 能不能发放（课题核算完成、没驳回）；只给看全部工资的人和这一行的课题负责人看';

create view api.labor_entry as
select e.id, e.month, b.year, e.person_id, pr.name as person_name, e.line_id, l.purpose as line_purpose, b.project_id as topic_id, p.code as topic_code, p.name as topic_name,
       e.amount, e.note, e.source, e.salary_line_id, e.status, f.name as fund_project_name, k.card_no,
       (select name from app_user where id = e.proposed_by) as proposed_by_name, e.proposed_at,
       (select name from app_user where id = e.decided_by) as decided_by_name, e.decided_at, e.decide_note,
       (select status from salary_month where month = e.month) as sheet_status,
       (e.status = 'pending' and has_perm('salary.manage')) as can_decide,
       (e.source = 'topic' and e.status <> 'confirmed' and (e.proposed_by = app_uid() or line_adjuster(e.line_id, app_uid()))) as can_withdraw
from labor_entry e join project_budget_line l on l.id = e.line_id join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id
join person pr on pr.id = e.person_id join fund_project f on f.id = e.fund_project_id left join fund_card k on k.id = e.card_id
where app_uid() is not null and (has_perm('salary.read') or line_adjuster(e.line_id, app_uid()));
grant select on api.labor_entry to app_api;
comment on view api.labor_entry is '劳务行经工资表发放的每一笔：课题提报（topic）和工资条计入（salary）；status pending 待确认 / confirmed 已确认 / returned 已退回。只给看全部工资的人和这一行的课题负责人看';

-- 工资表：末尾加课题提报的劳务（已确认）的笔数、合计
create or replace view api.salary_month as
  select m.month, m.status, m.legacy, m.note, (select count(*)::int from salary_line l where l.month = m.month) as people,
         coalesce((select sum(l.amount) from salary_line l where l.month = m.month), 0) as total,
         c.name as created_by_name, m.created_at, f.name as confirmed_by_name, m.confirmed_at,
         (select count(*)::int from labor_entry e where e.month = m.month and e.source = 'topic' and e.status = 'confirmed') as labor_n,
         coalesce((select sum(e.amount) from labor_entry e where e.month = m.month and e.source = 'topic' and e.status = 'confirmed'), 0) as labor_total,
         (select count(*)::int from labor_entry e where e.month = m.month and e.status = 'pending') as labor_pending
  from salary_month m left join app_user c on c.id = m.created_by left join app_user f on f.id = m.confirmed_by
  where has_perm('salary.read');

-- 工资条：末尾加计入的劳务行
create or replace view api.salary_line as
  select l.id, l.month, l.person_id, p.name as person_name, l.grade_label, l.base, l.amount, l.adjust_note, l.campus, m.status, m.legacy,
         p.user_id = app_uid() as mine,
         case when has_perm('salary.read') then e.line_id end as charge_line_id,
         case when has_perm('salary.read') then (select t.code || ' ' || bl.purpose from project_budget_line bl join project_budget b on b.id = bl.budget_id join project t on t.id = b.project_id where bl.id = e.line_id) end as charge_label
  from salary_line l join salary_month m on m.month = l.month join person p on p.id = l.person_id left join labor_entry e on e.salary_line_id = l.id
  where has_perm('salary.read') or (p.user_id = app_uid() and app_uid() is not null and m.status = 'confirmed');
