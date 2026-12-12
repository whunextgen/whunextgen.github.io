-- 0461 联动修补第二轮 j 线：离开、工资与人员经费
--   一、质疑队员离开中心：从未回应的质疑队伍里移出，分配份额按剩下的队员重算（close_pitch 按 query_member 现算）；告诉研究单元负责人。
--   二、离开的人移出工资草稿：离开月份以后的草稿工资条删掉，待确认的劳务退回；确认工资表时再查一遍，剔除的人记在 salary_month.confirmed 事件里。
--   三、劳务发放表入账：私信表上的人「劳务已入账」。
--   四、人员经费排布待办（payroll_check）：入职办理完成、在岗与非编互改、人员类别有变动时，给能办劳务发放的人（payroll.run）一条待办；
--       排上劳务或列进工资表即自动办结，也可点「不需要」办结。
--   五、D5 收款信息：身份证号、银行卡只在导出劳务发放表时，由有 payroll.run 的人读；页面只显示后四位；每读一次记一行 hr_private_read。

-- ---------- 一、质疑队员离开 ----------
create or replace function j_leave_query(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := case when e.data->>'user_id' ~ '^[0-9a-f-]{36}$' then (e.data->>'user_id')::uuid else (select user_id from person where id = e.obj_id) end;
  r record; rest int; nm text := coalesce(e.data->>'name', (select name from person where id = e.obj_id));
begin
  if u is null then return; end if;
  for r in with d as (
             delete from query_member m using query q
             where q.id = m.query_id and m.user_id = u and q.status = 'open'
             returning q.id, q.project_id, q.body)
           select d.*, p.owner_id, p.name as pname
           from d join project p on p.id = d.project_id loop
    select count(*) into rest from query_member x where x.query_id = r.id;
    perform emit_event('query', r.id, 'member_removed', null, null, jsonb_build_object('user_id', u, 'via', 'person_left', 'rest', rest));
    perform f_tell(r.owner_id, format('质疑队伍变动：%s 已离开中心，已从「%s」的质疑「%s」队伍里移出，分配份额按剩下的 %s 人重算',
      nm, r.pname, left(r.body, 40), rest), '#/project/' || r.project_id, '查看质疑');
  end loop;
end $$;
revoke execute on function j_leave_query(object_event) from public;

-- ---------- 二、工资草稿与待确认劳务 ----------
create or replace function j_leave_payroll(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare d date := coalesce((e.data->>'date')::date, app_today()); nm text := coalesce(e.data->>'name', (select name from person where id = e.obj_id));
  ms text; nl int := 0; r record;
begin
  -- 离开当月照发；之后月份的草稿工资条删掉（计入的劳务随之删掉）
  with x as (delete from salary_line l using salary_month m
             where m.month = l.month and m.status = 'draft' and l.person_id = e.obj_id and l.month > d
             returning to_char(l.month, 'YYYY-MM') as ym)
  select string_agg(ym, '、' order by ym) into ms from x;
  -- 离开以后月份课题提报、尚待确认的劳务退回，告诉提报的人
  for r in update labor_entry set status = 'returned', decided_at = now(), decide_note = '本人已离开中心'
           where person_id = e.obj_id and status = 'pending' and month > d
           returning id, month, proposed_by, amount loop
    nl := nl + 1;
    perform f_tell(r.proposed_by, format('劳务退回：%s 已于 %s 离开中心，%s 的劳务 %s 元已退回', nm, to_char(d, 'YYYY-MM-DD'), to_char(r.month, 'YYYY-MM'), r.amount), '#/salary', '查看');
  end loop;
  if ms is not null or nl > 0 then
    perform notify_perm('salary.manage', format('人员离开：%s 已于 %s 离开中心。%s%s', nm, to_char(d, 'YYYY-MM-DD'),
      coalesce('已从 ' || ms || ' 的工资草稿里移出；', ''), case when nl > 0 then format('%s 笔待确认的劳务已退回', nl) else '' end));
  end if;
end $$;
revoke execute on function j_leave_payroll(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'j_leave_query', '离开：从未回应的质疑队伍移出，份额按剩下的队员重算，告诉研究单元负责人（0461）'),
  ('person', 'left', 'j_leave_payroll', '离开：移出离开月份以后的工资草稿，退回待确认的劳务（0461）')
on conflict do nothing;

-- 确认工资表：先剔除这个月之前已离开的人（离开当月照发）
create or replace function confirm_salary_month(p_month date) returns void
language plpgsql security definer set search_path = public as $$
declare n int; nocard int; u uuid; ym text := to_char(p_month, 'YYYY-MM'); gone text;
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  if exists (select 1 from labor_entry where month = p_month and status = 'pending') then
    raise exception '本月还有 % 笔课题提报的劳务待确认，先确认或退回', (select count(*) from labor_entry where month = p_month and status = 'pending');
  end if;
  with x as (delete from salary_line l using person p
             where p.id = l.person_id and l.month = p_month and p.status = 'left' and coalesce(p.left_on, '-infinity'::date) < p_month
             returning p.name)
  select string_agg(name, '、') into gone from x;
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
  perform emit_event('salary_month', null, 'confirmed', 'draft', 'confirmed', jsonb_build_object('month', p_month, 'staff_rows', n, 'no_card', nocard, 'removed_left', gone));
end $$;

-- ---------- 三、劳务发放表入账：告诉表上的人 ----------
create or replace function j_payroll_posted(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; r record; tn text;
begin
  select * into s from payroll_sheet where id = e.obj_id;
  if not found then return; end if;
  select name into tn from pay_type where id = s.pay_type_id;
  for r in select distinct p.user_id from staff_assignment a join person p on p.id = a.person_id
           where a.sheet_id = s.id and p.user_id is not null loop
    perform f_tell(r.user_id, format('%s 的%s已由学校入账发放', to_char(s.month, 'YYYY-MM'), coalesce(tn, '劳务')), '#/salary', '查看');
  end loop;
end $$;
revoke execute on function j_payroll_posted(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('payroll_sheet', 'posted', 'j_payroll_posted', '劳务发放表入账：私信表上的人（0461）')
on conflict do nothing;

-- ---------- 四、人员经费排布待办 ----------
create table if not exists payroll_check (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references person on delete cascade,
  reason     text not null check (reason in ('onboarded','duty_changed','kind_changed')),
  detail     text,
  since      timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid references app_user,
  done_note  text
);
create unique index if not exists payroll_check_open on payroll_check (person_id) where done_at is null;
select seal('payroll_check');

create or replace function payroll_check_open(p_person uuid, p_reason text, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from person where id = p_person and status in ('active','offroll')) then return; end if;
  insert into payroll_check (person_id, reason, detail) values (p_person, p_reason, left(p_detail, 300)) on conflict do nothing;
end $$;
revoke execute on function payroll_check_open(uuid, text, text) from public;

-- 在岗与非编互改、人员类别变动：写事件（离开和回来另有 person.left / returned）
create or replace function trg_j_person_duty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'left' or old.status = 'left' then return null; end if;
  if new.status is distinct from old.status and old.status in ('active','offroll') and new.status in ('active','offroll') then
    perform emit_event('person', new.id, 'duty_changed', old.status, new.status, jsonb_build_object('user_id', new.user_id, 'name', new.name));
  end if;
  if new.kind is distinct from old.kind and old.kind is not null and new.status in ('active','offroll') then
    perform emit_event('person', new.id, 'kind_changed', old.kind, new.kind, jsonb_build_object('user_id', new.user_id, 'name', new.name));
  end if;
  return null;
end $$;
drop trigger if exists zz_j_person_duty on person;
create trigger zz_j_person_duty after update of status, kind on person for each row execute function trg_j_person_duty();

create or replace function j_person_payroll(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := case when e.data->>'user_id' ~ '^[0-9a-f-]{36}$' then (e.data->>'user_id')::uuid end;
  lb text := case e.to_state when 'active' then '在岗' when 'offroll' then '非编' else e.to_state end;
  lf text := case e.from_state when 'active' then '在岗' when 'offroll' then '非编' else e.from_state end;
begin
  if e.event = 'duty_changed' then
    perform payroll_check_open(e.obj_id, 'duty_changed', format('由%s改为%s', lf, lb));
    perform f_tell(u, format('人员档案变动：你已由%s改为%s。人员经费排布由财务核对', lf, lb), '#/members', '查看');
  else
    perform payroll_check_open(e.obj_id, 'kind_changed', '人员类别有变动');
  end if;
end $$;
revoke execute on function j_person_payroll(object_event) from public;

create or replace function j_onboard_payroll(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform payroll_check_open((select person_id from hr_onboarding where id = e.obj_id), 'onboarded', '入职办理已完成');
end $$;
revoke execute on function j_onboard_payroll(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'duty_changed', 'j_person_payroll', '在岗与非编互改：人员经费排布待办，告诉本人（0461）'),
  ('person', 'kind_changed', 'j_person_payroll', '人员类别变动：人员经费排布待办（0461）'),
  ('onboarding', 'completed', 'j_onboard_payroll', '入职办理完成：人员经费排布待办（0461）')
on conflict do nothing;

-- 排上劳务或列进工资表，待办自动办结
create or replace function trg_j_payroll_check_close() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update payroll_check set done_at = now(), done_by = app_uid(), done_note = case tg_table_name when 'salary_line' then '已列进工资表' else '已排布劳务' end
  where person_id = new.person_id and done_at is null;
  return null;
end $$;
drop trigger if exists zz_j_payroll_check on staff_assignment;
create trigger zz_j_payroll_check after insert on staff_assignment for each row execute function trg_j_payroll_check_close();
drop trigger if exists zz_j_payroll_check on salary_line;
create trigger zz_j_payroll_check after insert on salary_line for each row execute function trg_j_payroll_check_close();

-- 核对后不需要排布的，点「不需要」办结
create or replace function payroll_check_done(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('payroll.run');
  update payroll_check set done_at = now(), done_by = app_uid(), done_note = left(coalesce(nullif(btrim(coalesce(p_note, '')), ''), '核对后不需要排布'), 200)
  where id = p_id and done_at is null;
  if not found then raise exception '这条核对已办结或不存在'; end if;
end $$;
select expose('payroll_check_done(uuid, text)');

create or replace view api.payroll_check as
  select c.id, c.person_id, p.name as person_name, p.status as person_status, c.reason, c.detail, c.since, c.done_at, c.done_note
  from payroll_check c join person p on p.id = c.person_id
  where app_role() is not null and has_perm('payroll.run');
grant select on api.payroll_check to app_api;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('payroll_check', '人员经费', 'warn', '核对', 86, '人员经费排布待核对 {n} 人')
on conflict (kind) do nothing;

create or replace view todo_src_j_payroll as
  select u.id as user_id, 'payroll_check'::text as kind, 'person'::text as obj_kind, c.person_id as obj_id,
         format('人员经费排布：%s %s，核对是否要排布', p.name, coalesce(c.detail, '')) as title, '#/staff'::text as link,
         c.since, (c.since at time zone 'Asia/Shanghai')::date + 7 as due
  from payroll_check c join person p on p.id = c.person_id and p.status in ('active','offroll')
  cross join lateral f_perm_holders('payroll.run') as u(id)
  where c.done_at is null;

select rebuild_my_todo();

-- ---------- 五、D5 收款信息只在导出发放表时读 ----------
create table if not exists hr_private_read (
  id        bigint generated always as identity primary key,
  person_id uuid not null references person,
  read_by   uuid not null references app_user,
  purpose   text not null check (purpose in ('payout_view','payout_export')),
  sheet_id  uuid references payroll_sheet,
  at        timestamptz not null default now()
);
create index if not exists hr_private_read_person on hr_private_read (person_id, at desc);
select seal('hr_private_read');

-- 给接口层：一张劳务发放表上每个人的金额和加密的个人信息；每读一人记一行。解密与只给后四位在接口层做
create or replace function hr_private_payout(p_sheet uuid, p_full boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; out jsonb;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform need_perm('payroll.run');
  select * into s from payroll_sheet where id = p_sheet;
  if not found then raise exception '发放表不存在'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('person_id', x.person_id, 'name', x.name, 'amount', x.amount, 'sealed', x.sealed) order by x.name), '[]')
  into out
  from (select a.person_id, p.name, sum(a.amount) as amount, pp.sealed
        from staff_assignment a join person p on p.id = a.person_id left join hr_personal_private pp on pp.person_id = a.person_id
        where a.sheet_id = p_sheet group by a.person_id, p.name, pp.sealed) x;
  insert into hr_private_read (person_id, read_by, purpose, sheet_id)
  select distinct a.person_id, app_uid(), case when p_full then 'payout_export' else 'payout_view' end, p_sheet
  from staff_assignment a join hr_personal_private pp on pp.person_id = a.person_id where a.sheet_id = p_sheet;
  return jsonb_build_object('month', s.month, 'pay_type', (select name from pay_type where id = s.pay_type_id),
    'card', (select coalesce(card_no, name) from fund_card where id = s.card_id), 'rows', out);
end $$;
select expose('hr_private_payout(uuid, boolean)');

-- 谁读过：人事、中心负责人和本人可查
create or replace view api.hr_private_read as
  select r.id, r.person_id, p.name as person_name, r.read_by, u.name as read_by_name, r.purpose, r.sheet_id, r.at
  from hr_private_read r join person p on p.id = r.person_id left join app_user u on u.id = r.read_by
  where app_role() is not null and (has_perm('hr.manage') or app_role() = 'director' or p.user_id = app_uid());
grant select on api.hr_private_read to app_api;
