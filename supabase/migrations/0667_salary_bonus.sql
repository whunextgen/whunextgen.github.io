-- 0667 工资表改为「基本工资 + 奖金」两条线（议题 #387，况紫嫣已拍板）：
--   一、基本工资照旧按职级自动算；没有职级（或职级已停用）的人这一条记 0，只发奖金也能列入工资表。
--   二、奖金由财务岗为每个人设置，可以有多项，每项写明原因和金额；实发 = 基本工资 + 各项奖金。
--       奖金金额不受劳务行余额限制（不进 labor_entry、不走劳务行余额校验），由中心负责人审核把关。
--   三、整张工资表照旧走 0634 的三步流程：财务岗提交、中心负责人确认或退回、支出确认、逐人私信工资条；
--       工资条分列基本工资和每一项奖金的原因、金额，让学生看清每笔钱是什么。
--   四、原有的劳务提报（labor_entry / propose_labor / charge_salary_line）路径不动；
--       旧入口 set_salary_amount 保留兼容，仍按「与基本工资及奖金合计不同的须写原因」校验。
-- 指南：已同步（web/src/guide.tsx「工资：职级、每月工资表与本人工资条」、docs/manual/finance.md、docs/manual/director.md）

-- ---------- 一、奖金明细 ----------
create table salary_bonus (
  id              uuid primary key default gen_random_uuid(),
  salary_line_id  uuid not null references salary_line(id) on delete cascade,
  reason          text not null check (length(btrim(reason)) between 1 and 200),
  amount          numeric(12,2) not null check (amount > 0),
  created_by      uuid references app_user(id),
  created_at      timestamptz not null default now()
);
create index on salary_bonus (salary_line_id);
select seal('salary_bonus');
create trigger audit after insert or update or delete on salary_bonus for each row execute function trg_audit();
comment on table salary_bonus is '工资条的奖金明细：每人可有多项，每项写明原因和金额；实发等于基本工资加各项奖金，不受劳务行余额限制';

-- 0187 的「amount = base 或须写原因」已由奖金明细承担，实发允许等于基本工资加奖金合计
alter table salary_line drop constraint if exists salary_line_check;

-- 奖金增删改后，实发跟着重算；奖金不计入劳务行，也不受劳务行余额校验（临时标记让 0315 的同步触发器放行）
create or replace function trg_salary_bonus_sync() returns trigger language plpgsql security definer set search_path = public as $$
declare v_line uuid := coalesce(new.salary_line_id, old.salary_line_id); tot numeric;
begin
  select coalesce(sum(amount), 0) into tot from salary_bonus where salary_line_id = v_line;
  perform set_config('app.salary_bonus_sync', 'on', true);
  update salary_line set amount = base + tot where id = v_line;
  perform set_config('app.salary_bonus_sync', 'off', true);
  return null;
end $$;
create trigger salary_bonus_sync after insert or update or delete on salary_bonus
  for each row execute function trg_salary_bonus_sync();

create or replace function trg_salary_line_labor() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.salary_bonus_sync', true) = 'on' then return null; end if;
  if new.amount = old.amount then return null; end if;
  if new.amount <= 0 then delete from labor_entry where salary_line_id = new.id;
  else update labor_entry set amount = new.amount where salary_line_id = new.id;
  end if;
  return null;
end $$;

-- ---------- 二、基本工资：没职级记 0 ----------
create or replace function add_salary_line(p_month date, p_person uuid, p_campus text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr person; g pay_grade; v uuid;
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  select * into pr from person where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  if pr.status not in ('active', 'offroll') then raise exception '%不在岗，不能列入工资表', pr.name; end if;
  -- 没定职级或职级已停用：基本工资记 0，奖金由财务岗另设
  select * into g from pay_grade where id = pr.pay_grade_id and active;
  if p_campus is not null and p_campus not in ('in', 'out') then raise exception '校内或校外填错了'; end if;
  if exists (select 1 from salary_line where month = p_month and person_id = p_person) then raise exception '%已在本月工资表里', pr.name; end if;
  insert into salary_line (month, person_id, grade_id, grade_label, base, amount, campus, created_by)
  values (p_month, p_person, g.id, case when g.id is not null then pay_grade_label(g) end, coalesce(g.base, 0), coalesce(g.base, 0), p_campus, app_uid()) returning id into v;
  return v;
end $$;

-- 沿用上一张名单时不再要求「已定职级」，无职级的人同样带过来（基本工资 0，奖金不自动沿用）
create or replace function open_salary_month(p_month date, p_copy boolean default false) returns integer
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; prev date; n int := 0; r record;
begin
  perform need_perm('salary.manage');
  if p_month is null then raise exception '请选月份'; end if;
  if m > (date_trunc('month', app_today()) + interval '1 month')::date then raise exception '最多只能提前编下个月的工资表'; end if;
  if exists (select 1 from salary_month where month = m) then raise exception '这个月的工资表已经有了'; end if;
  insert into salary_month (month, created_by) values (m, app_uid());
  if p_copy then
    select max(month) into prev from salary_month where month < m;
    for r in select l.person_id, l.campus from salary_line l join person pr on pr.id = l.person_id
             where l.month = prev and pr.status in ('active', 'offroll') and (pr.left_on is null or pr.left_on >= m) loop
      perform add_salary_line(m, r.person_id, r.campus); n := n + 1;
    end loop;
  end if;
  return n;
end $$;

-- 旧入口兼容：实发与「基本工资 + 奖金合计」不同的仍须写原因；新增奖金请用 add_salary_bonus
create or replace function set_salary_amount(p_line uuid, p_amount numeric, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare l salary_line; n text := nullif(btrim(coalesce(p_note, '')), ''); btot numeric; adj numeric;
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  if p_amount is null or p_amount < 0 then raise exception '金额不能为负'; end if;
  select coalesce(sum(amount), 0) into btot from salary_bonus where salary_line_id = p_line;
  adj := round(p_amount, 2) - l.base - btot;
  if adj < 0 then raise exception '金额不能低于基本工资与奖金合计'; end if;
  if adj > 0 and n is null then raise exception '实发与基本工资不同，请写明原因'; end if;
  update salary_line set amount = round(p_amount, 2), adjust_note = case when adj = 0 then null else n end where id = p_line;
end $$;

-- ---------- 三、奖金的增改删 ----------
create function add_salary_bonus(p_line uuid, p_reason text, p_amount numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare l salary_line; r text := nullif(btrim(coalesce(p_reason, '')), ''); v uuid;
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  if r is null then raise exception '奖金须写明原因'; end if;
  if length(r) > 200 then raise exception '奖金原因不超过 200 个字'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '奖金金额须大于 0'; end if;
  insert into salary_bonus (salary_line_id, reason, amount, created_by)
  values (p_line, r, round(p_amount, 2), app_uid()) returning id into v;
  return v;
end $$;

create function set_salary_bonus(p_id uuid, p_reason text, p_amount numeric) returns void
language plpgsql security definer set search_path = public as $$
declare b salary_bonus; l salary_line; r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform need_perm('salary.manage');
  select * into b from salary_bonus where id = p_id;
  if not found then raise exception '没有这笔奖金'; end if;
  select * into l from salary_line where id = b.salary_line_id;
  perform salary_draft(l.month);
  if r is null then raise exception '奖金须写明原因'; end if;
  if length(r) > 200 then raise exception '奖金原因不超过 200 个字'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '奖金金额须大于 0'; end if;
  update salary_bonus set reason = r, amount = round(p_amount, 2) where id = p_id;
end $$;

create function remove_salary_bonus(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b salary_bonus; l salary_line;
begin
  perform need_perm('salary.manage');
  select * into b from salary_bonus where id = p_id;
  if not found then raise exception '没有这笔奖金'; end if;
  select * into l from salary_line where id = b.salary_line_id;
  perform salary_draft(l.month);
  delete from salary_bonus where id = p_id;
end $$;

select expose('add_salary_bonus(uuid, text, numeric)', 'set_salary_bonus(uuid, text, numeric)', 'remove_salary_bonus(uuid)');

-- ---------- 四、视图：工资条分列每一项奖金的原因与金额 ----------
create view api.salary_bonus as
  select b.id, b.salary_line_id, l.month, l.person_id, p.name as person_name, b.reason, b.amount, m.status,
         p.user_id = app_uid() as mine, u.name as created_by_name, b.created_at
  from salary_bonus b join salary_line l on l.id = b.salary_line_id join salary_month m on m.month = l.month
  join person p on p.id = l.person_id left join app_user u on u.id = b.created_by
  where has_perm('salary.read') or (p.user_id = app_uid() and app_uid() is not null and m.status = 'confirmed');
grant select on api.salary_bonus to app_api;
comment on view api.salary_bonus is '工资条奖金：每人可有多项，每项写明原因和金额；本人只看已确认月份自己的';

-- 在 0634 的 api.salary_line 末尾追加奖金合计与逐项明细
create or replace view api.salary_line as
  select l.id, l.month, l.person_id, p.name as person_name, l.grade_label, l.base, l.amount, l.adjust_note, l.campus, m.status, m.legacy,
         p.user_id = app_uid() as mine,
         case when has_perm('salary.read') then e.line_id end as charge_line_id,
         case when has_perm('salary.read') then (select t.code || ' ' || bl.purpose from project_budget_line bl join project_budget b on b.id = bl.budget_id join project t on t.id = b.project_id where bl.id = e.line_id) end as charge_label,
         b.bonus_total,
         b.bonuses
  from salary_line l join salary_month m on m.month = l.month join person p on p.id = l.person_id left join labor_entry e on e.salary_line_id = l.id
  cross join lateral (
    select coalesce(sum(x.amount), 0) as bonus_total,
           coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'reason', x.reason, 'amount', x.amount) order by x.created_at, x.id), '[]'::jsonb) as bonuses
    from salary_bonus x where x.salary_line_id = l.id
  ) b
  where has_perm('salary.read') or (p.user_id = app_uid() and app_uid() is not null and m.status = 'confirmed');
