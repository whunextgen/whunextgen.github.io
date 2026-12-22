-- 0690 工资表收没有职级的人；编了多少人、提交多少人，对不上的写明是谁、为什么（议题 #387，反馈 #100099、#100110）
-- 指南：已同步（web/src/guide.tsx「工资：职级、每月工资表与本人工资条」、docs/manual/finance.md、director.md、member.md）
--   一、有在用职级的人照旧自动取基本工资；没有职级（或职级已停用）的人也能列入，金额由财务岗填写，必须写发放原因。
--       之后照 0634 的三步走：财务岗提交、中心负责人确认、支出确认后私信每人；私信和本人的工资条都带发放原因。
--   二、一次列入多人在一个事务里（add_salary_lines）：要么都列入，要么都不列入；已经在表里的跳过，重试不会卡住。
--       原来页面逐人调 add_salary_line，中途断了就只列入前面几位，再点又因为第一位「已在本月工资表里」而停住。
--   三、定职级时可以同时改这个月的草稿（set_person_grade 带月份）：不在表里的列入，在表里的更新基本工资。
--       原来只改人员档案，草稿的名单和金额都不变，改了 18 个人、表里仍是 10 个人。
--   四、api.salary_left_out：草稿和待确认的工资表，还有谁没列入、为什么。工资页在名单下面和提交前都列出来。
--   五、支出确认时移出已离开的人（0461），告诉财务岗和确认的中心负责人，不再只记在事件里。

-- ---------- 一、列入工资表 ----------
drop function add_salary_line(date, uuid, text);
create function add_salary_line(p_month date, p_person uuid, p_campus text default null, p_amount numeric default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr person; g pay_grade; v uuid; amt numeric := round(p_amount, 2); r text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  select * into pr from person where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  if pr.status not in ('active', 'offroll') then raise exception '%不在岗，不能列入工资表', pr.name; end if;
  if p_campus is not null and p_campus not in ('in', 'out') then raise exception '校内或校外填错了'; end if;
  if exists (select 1 from salary_line where month = p_month and person_id = p_person) then raise exception '%已在本月工资表里', pr.name; end if;
  if length(r) > 200 then raise exception '原因不超过 200 个字'; end if;
  select * into g from pay_grade where id = pr.pay_grade_id and active;
  if g.id is null then
    if amt is null or r is null then raise exception '%还没有定职级（或职级已停用），请填写本月金额和发放原因', pr.name; end if;
    if amt <= 0 then raise exception '%的金额要大于 0', pr.name; end if;
  else
    amt := coalesce(amt, g.base);
    if amt < 0 then raise exception '金额不能为负'; end if;
    if amt = g.base then r := null; elsif r is null then raise exception '实发与基本工资不同，请写明原因'; end if;
  end if;
  insert into salary_line (month, person_id, grade_id, grade_label, base, amount, adjust_note, campus, created_by)
  values (p_month, p_person, g.id, case when g.id is not null then pay_grade_label(g) end, coalesce(g.base, 0), amt, r, p_campus, app_uid()) returning id into v;
  return v;
end $$;

-- 一次列入多位有职级的人：一个事务，已经在表里的跳过；返回新列入的人数
create function add_salary_lines(p_month date, p_people uuid[], p_campus text default null) returns int
language plpgsql security definer set search_path = public as $$
declare x uuid; n int := 0;
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  if coalesce(cardinality(p_people), 0) = 0 then raise exception '请至少勾选一人'; end if;
  for x in select distinct u from unnest(p_people) u loop
    continue when exists (select 1 from salary_line where month = p_month and person_id = x);
    perform add_salary_line(p_month, x, p_campus);
    n := n + 1;
  end loop;
  return n;
end $$;

-- 改实发：没有职级的人没有基本工资可退回，金额要大于 0，原因必填
create or replace function set_salary_amount(p_line uuid, p_amount numeric, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare l salary_line; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  if p_amount is null or p_amount < 0 then raise exception '金额不能为负'; end if;
  if length(n) > 200 then raise exception '原因不超过 200 个字'; end if;
  if l.grade_id is null then
    if round(p_amount, 2) <= 0 then raise exception '金额要大于 0；这个月不发的，请移出工资表'; end if;
    if n is null then raise exception '没有职级的，请写明发放原因'; end if;
  elsif round(p_amount, 2) <> l.base and n is null then raise exception '实发与基本工资不同，请写明原因'; end if;
  update salary_line set amount = round(p_amount, 2), adjust_note = case when round(p_amount, 2) = l.base then null else n end where id = p_line;
end $$;

-- ---------- 二、定职级，可同时改这个月的草稿 ----------
-- 不带月份：照 0361，只改人员档案。带月份：不在表里的列入；在表里的按新职级更新基本工资，
-- 实发原来等于基本工资的跟着改，手工改过实发的保留金额和原因。
drop function set_person_grade(uuid, uuid);
create function set_person_grade(p_person uuid, p_grade uuid, p_month date default null, p_campus text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare g pay_grade; l salary_line;
begin
  perform need_perm('salary.manage');
  if p_grade is not null then
    select * into g from pay_grade where id = p_grade and active;
    if g.id is null then raise exception '职级不存在或已停用'; end if;
  end if;
  update person set pay_grade_id = p_grade, updated_at = now() where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  update rank_change set pay_checked_at = now(), pay_checked_by = app_uid() where person_id = p_person and pay_checked_at is null;
  if p_month is null or p_grade is null then return; end if;
  perform salary_draft(p_month);
  select * into l from salary_line where month = p_month and person_id = p_person;
  if l.id is null then
    perform add_salary_line(p_month, p_person, p_campus);
  else
    update salary_line set grade_id = g.id, grade_label = pay_grade_label(g), base = g.base,
      amount = case when l.amount = l.base then g.base else l.amount end,
      adjust_note = case when l.amount = l.base or l.amount = g.base then null else l.adjust_note end
    where id = l.id;
  end if;
end $$;

select expose('add_salary_line(date, uuid, text, numeric, text)', 'add_salary_lines(date, uuid[], text)', 'set_person_grade(uuid, uuid, date, text)');

-- ---------- 三、还没列入的人 ----------
-- why：ready 已定职级、还没列入；no_grade 没有职级；grade_off 职级已停用；left 上一张在表里、本人已离开
create view api.salary_left_out as
  select m.month, p.id as person_id, p.name as person_name, pay_grade_label(g) as grade_label, g.base,
         case when p.status = 'left' then 'left' when g.id is null then 'no_grade' when not g.active then 'grade_off' else 'ready' end as why,
         v.id is not null as in_prev, v.campus as prev_campus,
         (select count(*)::int from labor_entry e where e.month = m.month and e.person_id = p.id and e.source = 'topic' and e.status = 'confirmed') as labor_n
  from salary_month m
  cross join person p
  left join pay_grade g on g.id = p.pay_grade_id
  left join salary_line v on v.person_id = p.id and v.month = (select max(x.month) from salary_month x where x.month < m.month)
  where has_perm('salary.read') and m.status in ('draft', 'submitted') and not m.legacy
    and (p.status in ('active', 'offroll') or (p.status = 'left' and v.id is not null))
    and not exists (select 1 from salary_line l where l.month = m.month and l.person_id = p.id);
grant select on api.salary_left_out to app_api;
comment on view api.salary_left_out is '草稿和待中心负责人确认的工资表里还没列入的人；why：ready 已定职级还没列入 / no_grade 没有职级，要填金额和原因 / grade_off 职级已停用 / left 上一张在表里、已离开；in_prev 上一张工资表里有他；labor_n 本月已确认的课题劳务笔数';

-- ---------- 四、支出确认：私信带发放原因；移出已离开的人时说明 ----------
do $mig$
declare d text := pg_get_functiondef('public.confirm_salary_month(date)'::regprocedure); o text;
begin
  o := d;
  d := replace(d, $a$l.person_id = p.id) as amt$a$, $a$l.person_id = p.id) as amt,
                  (select max(l.adjust_note) from salary_line l where l.month = p_month and l.person_id = p.id) as why$a$);
  if d = o then raise exception '0690: confirm_salary_month 没取到原因'; end if;
  o := d;
  d := replace(d, $a$format('%s 的工资条已确认，实发 %s 元，可在「我的工资」查看', ym, to_char(r.amt, 'FM999,999,990.00'))$a$,
                  $a$format('%s 的工资条已确认，实发 %s 元%s，可在「我的工资」查看', ym, to_char(r.amt, 'FM999,999,990.00'), coalesce('（' || r.why || '）', ''))$a$);
  if d = o then raise exception '0690: confirm_salary_month 私信没改上'; end if;
  o := d;
  d := replace(d, $a$  if nocard > 0 then$a$, $a$  if gone is not null then
    -- 办这一步的人自己也要收到：notify_user 不发给本人，用 notify_sys
    perform notify_sys(app_uid(), format('%s 工资表支出确认时移出了已离开的人：%s。人数和合计按移出后的算', ym, gone));
    if m.director_by is distinct from app_uid() then
      perform notify_user_link(m.director_by, format('%s 工资表支出确认时移出了已离开的人：%s。人数和合计按移出后的算', ym, gone), '#/salary');
    end if;
  end if;
  if nocard > 0 then$a$);
  if d = o then raise exception '0690: confirm_salary_month 移出说明没改上'; end if;
  execute d;
end $mig$;
