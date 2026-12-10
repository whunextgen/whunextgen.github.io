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
