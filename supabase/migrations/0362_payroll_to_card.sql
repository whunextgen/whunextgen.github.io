-- 0362 人这条线（b）之三：工资表确认后生成经费卡排布
--   一、确认工资表（confirm_salary_month）时，把当月已确认、已挂上经费卡的劳务（labor_entry：课题提报的和工资条计入的）
--       按 人员 · 经费卡 · 科目 汇总，生成人员经费排布（staff_assignment，salary_month 记来自哪个月的工资表），进而能进发放表。
--       科目对应的发放类型取 pay_type.subject_code 相同的一种；没有的，建一种「工资表劳务（科目 代码）」。
--       没挂卡的劳务（学校还没下达）不生成，等登记下达挂上卡时补生成。撤回确认时删掉这个月生成、还没进发放表的排布；
--       已进发放表的不能撤回。
--   二、确认时私信这个月工资条和劳务上的成员：工资表已确认，可查看。
--   三、退回的劳务可以改后重交（resubmit_labor）。
--   四、手工排布（set_staff）只能给在岗或非编的人排；改挂经费卡（reassign_staff）只动手工排布。
--   五、发放表送出：submit_payroll 把草稿发放表改为已送出（submitted）；入账照旧。

alter table staff_assignment add column if not exists salary_month date;
comment on column staff_assignment.salary_month is '由哪个月的工资表确认时生成；空为手工排布';
alter table staff_assignment drop constraint if exists staff_assignment_person_id_pay_type_id_month_key;
create unique index if not exists staff_assignment_manual_key on staff_assignment (person_id, pay_type_id, month) where salary_month is null;
create unique index if not exists staff_assignment_salary_key on staff_assignment (person_id, pay_type_id, month, card_id) where salary_month is not null;

create or replace view api.staff as
 SELECT a.id, a.person_id, a.pay_type_id, a.month, a.card_id, a.amount, a.sheet_id, g.why AS gap, a.salary_month
   FROM staff_assignment a LEFT JOIN v_staff_gap g ON g.assignment_id = a.id
  WHERE has_perm('read.people'::text);

-- 科目对应的发放类型
create or replace function salary_pay_type(p_subject uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare cd text; nm text; pid uuid;
begin
  select code, name into cd, nm from template_subject where id = p_subject;
  if cd is null then return null; end if;
  select id into pid from pay_type where subject_code = cd order by name limit 1;
  if pid is null then
    insert into pay_type (name, subject_code) values (format('工资表劳务（科目 %s）', cd), cd)
    on conflict (name) do update set subject_code = excluded.subject_code returning id into pid;
  end if;
  return pid;
end $$;

-- 按当月工资表重新生成排布（只动这个月生成、还没进发放表的）；返回生成的行数
create or replace function salary_staff_sync(p_month date)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  delete from staff_assignment where salary_month = p_month and sheet_id is null;
  if not exists (select 1 from salary_month where month = p_month and status = 'confirmed') then return 0; end if;
  insert into staff_assignment (person_id, pay_type_id, month, card_id, amount, salary_month)
  select x.person_id, x.pt, x.month, x.card_id, x.amt, p_month
  from (select e.person_id, salary_pay_type(e.subject_id) pt, e.month, e.card_id, sum(e.amount) amt
        from labor_entry e where e.month = p_month and e.status = 'confirmed' and e.card_id is not null
        group by e.person_id, e.subject_id, e.month, e.card_id) x
  where x.pt is not null and x.amt > 0
    and not exists (select 1 from staff_assignment s where s.salary_month = p_month and s.person_id = x.person_id
                    and s.pay_type_id = x.pt and s.month = x.month and s.card_id = x.card_id)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 登记学校下达时劳务挂上或摘下经费卡：所在月份工资表已确认的，补生成
create or replace function trg_b_labor_card_sync()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from salary_month where month = new.month and status = 'confirmed') then
    perform salary_staff_sync(new.month);
  end if;
  return null;
end $$;
drop trigger if exists zz_b_labor_card_sync on labor_entry;
create trigger zz_b_labor_card_sync after update of card_id on labor_entry for each row
  when (new.card_id is distinct from old.card_id) execute function trg_b_labor_card_sync();

create or replace function confirm_salary_month(p_month date)
returns void language plpgsql security definer set search_path to 'public' as $$
declare n int; nocard int; u uuid; ym text := to_char(p_month, 'YYYY-MM');
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  if exists (select 1 from labor_entry where month = p_month and status = 'pending') then
    raise exception '本月还有 % 笔课题提报的劳务待确认，先确认或退回', (select count(*) from labor_entry where month = p_month and status = 'pending');
  end if;
  update salary_month set status = 'confirmed', confirmed_by = app_uid(), confirmed_at = now() where month = p_month;
  n := salary_staff_sync(p_month);
  select count(*) into nocard from labor_entry where month = p_month and status = 'confirmed' and card_id is null;
  for u in select distinct p.user_id from person p
           where p.user_id is not null and (exists (select 1 from salary_line l where l.month = p_month and l.person_id = p.id)
                                            or exists (select 1 from labor_entry e where e.month = p_month and e.person_id = p.id and e.status = 'confirmed')) loop
    perform notify_user_link(u, format('%s 工资表已确认，可查看本人的工资条', ym), '#/salary', '查看工资条');
  end loop;
  if nocard > 0 then
    perform notify_user(app_uid(), format('%s 工资表已确认：有 %s 笔劳务还没挂上经费卡（学校未下达），登记下达挂卡后自动进人员经费排布', ym, nocard));
  end if;
  perform emit_event('salary_month', null, 'confirmed', 'draft', 'confirmed', jsonb_build_object('month', p_month, 'staff_rows', n, 'no_card', nocard));
end $$;

create or replace function unconfirm_salary_month(p_month date, p_note text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare m salary_month;
begin
  perform need_perm('salary.manage');
  select * into m from salary_month where month = p_month;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status <> 'confirmed' then raise exception '工资表还没有确认'; end if;
  if m.legacy then raise exception '自飞书导入的历史工资表不能撤回'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明撤回确认的原因'; end if;
  if exists (select 1 from staff_assignment where salary_month = p_month and sheet_id is not null) then
    raise exception '这个月生成的人员经费排布已进入发放表，不能撤回确认';
  end if;
  update salary_month set status = 'draft', confirmed_by = null, confirmed_at = null,
    note = left(concat_ws('；', note, to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' 撤回确认：' || btrim(p_note)), 300)
  where month = p_month;
  delete from staff_assignment where salary_month = p_month and sheet_id is null;
  perform emit_event('salary_month', null, 'unconfirmed', 'confirmed', 'draft', jsonb_build_object('month', p_month, 'note', btrim(p_note)));
end $$;

-- 退回的劳务改后重交
create or replace function resubmit_labor(p_id uuid, p_amount numeric default null, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare e labor_entry; pr person; pk record; amt numeric; nt text; tp project; pl text;
begin
  select * into e from labor_entry where id = p_id for update;
  if not found then raise exception '没有这笔劳务'; end if;
  if e.source <> 'topic' or e.status <> 'returned' then raise exception '只有退回的课题劳务能重交'; end if;
  if not (e.proposed_by = app_uid() or line_adjuster(e.line_id, app_uid()) or has_perm('salary.manage')) then raise exception '由提报人重交' using errcode = '42501'; end if;
  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(e.month, 'YYYY-MM'); end if;
  select * into pr from person where id = e.person_id;
  if pr.status not in ('active','offroll') then raise exception '%不在岗，不能发放劳务', pr.name; end if;
  amt := round(coalesce(p_amount, e.amount), 2);
  nt := coalesce(nullif(btrim(coalesce(p_note, '')), ''), e.note);
  if length(nt) > 200 then raise exception '说明不超过 200 个字'; end if;
  select * into pk from labor_pick(e.line_id, amt);
  update labor_entry set amount = amt, note = nt, status = 'pending', fund_project_id = pk.fund_project_id, subject_id = pk.subject_id, card_id = pk.card_id,
    proposed_by = app_uid(), proposed_at = now(), decided_by = null, decided_at = null, decide_note = null where id = p_id;
  select p.* into tp from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id where l.id = e.line_id;
  select purpose into pl from project_budget_line where id = e.line_id;
  perform notify_perm('salary.manage', format('待确认：%s「%s」重交 %s 劳务，%s %s 元。请在工资页的 %s 工资表里确认或退回',
    tp.code, pl, to_char(e.month, 'YYYY-MM'), pr.name, to_char(amt, 'FM999,999,990.00'), to_char(e.month, 'YYYY-MM')));
end $$;

create or replace function set_staff(p_person uuid, p_pay_type uuid, p_from date, p_to date, p_card uuid, p_amount numeric)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare c fund_card; pt pay_type; sid uuid; n int; a numeric; pr person;
  f date := date_trunc('month', p_from)::date; t date := date_trunc('month', coalesce(p_to, p_from))::date;
begin
  perform need_role('finance','director');
  select * into pr from person where id = p_person;
  if not found then raise exception '人员不存在'; end if;
  select * into pt from pay_type where id = p_pay_type;
  if not found then raise exception '发放类型不存在'; end if;
  if f is null then raise exception '请填写起始月份'; end if;
  if t < f then raise exception '结束月份不得早于起始月份'; end if;
  if t > f + interval '35 months' then raise exception '单次最多排布 36 个月'; end if;
  if exists (select 1 from staff_assignment where person_id = p_person and pay_type_id = p_pay_type
             and month between f and t and sheet_id is not null and salary_month is null) then
    raise exception '部分月份已进入发放表，不得修改';
  end if;
  if coalesce(p_amount, 0) = 0 then
    delete from staff_assignment where person_id = p_person and pay_type_id = p_pay_type and month between f and t and salary_month is null;
    get diagnostics n = row_count;
    return n;
  end if;
  if pr.status not in ('active','offroll') then raise exception '%不在岗，不能排人员经费', pr.name; end if;
  if pr.left_on is not null and t > date_trunc('month', pr.left_on)::date then raise exception '%已于 % 离开，排布不能晚于离开当月', pr.name, pr.left_on; end if;
  if p_amount < 0 then raise exception '金额须大于 0'; end if;
  if pt.monthly_cap is not null and p_amount > pt.monthly_cap then raise exception '超过「%」每月上限 %', pt.name, pt.monthly_cap; end if;
  c := lock_card(p_card);
  select id into sid from template_subject where template_id = c.template_id and code = pt.subject_code;
  if sid is null then raise exception '该经费卡无对应科目'; end if;
  insert into staff_assignment (person_id, pay_type_id, month, card_id, amount)
  select p_person, p_pay_type, m::date, p_card, p_amount from generate_series(f, t, interval '1 month') m
  on conflict (person_id, pay_type_id, month) where salary_month is null do update set card_id = excluded.card_id, amount = excluded.amount;
  get diagnostics n = row_count;
  a := avail(p_card, sid);
  if a < 0 then raise exception '该经费卡该科目超出现行预算 %，请先办理预算变更', -a; end if;
  return n;
end $$;

create or replace function reassign_staff(p_person uuid, p_pay_type uuid, p_from date, p_to date, p_card uuid)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare c fund_card; pt pay_type; sid uuid; n int; a numeric;
begin
  perform need_role('director');
  c := lock_card(p_card);
  select * into pt from pay_type where id = p_pay_type;
  select id into sid from template_subject where template_id = c.template_id and code = pt.subject_code;
  if sid is null then raise exception '目标经费卡无对应科目'; end if;
  if exists (select 1 from staff_assignment
             where person_id = p_person and pay_type_id = p_pay_type and month between p_from and p_to
               and sheet_id is null and card_id <> p_card and salary_month is null
               and not (pay_date(month) between c.start_date and c.cutoff_date)) then
    raise exception '部分月份的发放日不在目标经费卡有效期内';
  end if;
  update staff_assignment set card_id = p_card
  where person_id = p_person and pay_type_id = p_pay_type and month between p_from and p_to
    and sheet_id is null and card_id <> p_card and salary_month is null;
  get diagnostics n = row_count;
  a := avail(p_card, sid);
  if a < 0 then raise exception '目标经费卡该科目超出现行预算 %，请先办理预算变更', -a; end if;
  return n;
end $$;

-- 发放表送出（草稿 → 已送出）
create or replace function submit_payroll(p_sheet uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform need_role('finance');
  if not exists (select 1 from staff_assignment where sheet_id = p_sheet) then raise exception '发放表里没有人员'; end if;
  update payroll_sheet set status = 'submitted' where id = p_sheet and status = 'draft';
  if not found then raise exception '只有草稿发放表能送出'; end if;
  perform emit_event('payroll_sheet', p_sheet, 'submitted', 'draft', 'submitted', '{}'::jsonb);
end $$;

create or replace function post_payroll(p_sheet uuid, p_on date)
returns void language plpgsql security definer set search_path to 'public' as $$
declare s payroll_sheet;
begin
  perform need_role('finance');
  select * into s from payroll_sheet where id = p_sheet for update;
  if not found or s.status = 'posted' then raise exception '发放表不存在或已入账'; end if;
  update payroll_sheet set status = 'posted', posted_on = p_on where id = p_sheet;
  perform emit_event('payroll_sheet', p_sheet, 'posted', s.status, 'posted', jsonb_build_object('posted_on', p_on));
end $$;
