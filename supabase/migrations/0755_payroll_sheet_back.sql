-- 0755 发放表能往回走（财务流程表缺口 2，2026-12-27）
--   草稿可以删，表上的人和金额放出来，工资表随之可以撤回确认；已送出的可以退回草稿；已入账的可以撤回入账，回到已送出。后两样写原因。
--   已入账、已送出是按发放表的状态算进经费卡的（v_flow），撤回以后决算数和承诺数自动回来，不另外记账。
--   经费卡已结清的都不能动：先请中心负责人把卡改回未结清。
-- 指南：已同步（web/src/guide.tsx「人员经费」、docs/manual/finance.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0755：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- 最近一次退回或撤回入账的原因，写在发放表上
alter table payroll_sheet add column if not exists note text;
-- 看过收款信息的记录留着，发放表删了只把对应的表编号去掉
alter table hr_private_read drop constraint if exists hr_private_read_sheet_id_fkey;
alter table hr_private_read add constraint hr_private_read_sheet_id_fkey foreign key (sheet_id) references payroll_sheet on delete set null;

insert into rbac_fn (fn, sig, perm) values ('delete_payroll', '*', 'payroll.run'), ('return_payroll', '*', 'payroll.run'), ('unpost_payroll', '*', 'payroll.run')
on conflict do nothing;

-- 取这张表并锁住；卡已结清的说清楚怎么办
create or replace function payroll_sheet_open(p_sheet uuid) returns payroll_sheet language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; c fund_card;
begin
  select * into s from payroll_sheet where id = p_sheet for update;
  if not found then raise exception '发放表不存在'; end if;
  select * into c from fund_card where id = s.card_id for update;
  if c.status = 'settled' then raise exception '经费卡 % 已结清，发放表不能再改。请中心负责人在「结清」页把这张卡改回未结清，再办', c.card_no; end if;
  return s;
end $$;
revoke execute on function payroll_sheet_open(uuid) from public;

create or replace function delete_payroll(p_sheet uuid) returns int language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; n int; t numeric;
begin
  perform need_role('finance');
  s := payroll_sheet_open(p_sheet);
  if s.status = 'submitted' then raise exception '发放表已送出，请先退回草稿再删'; end if;
  if s.status = 'posted' then raise exception '发放表已入账，请先撤回入账、退回草稿再删'; end if;
  select coalesce(sum(amount), 0) into t from staff_assignment where sheet_id = p_sheet;
  update staff_assignment set sheet_id = null where sheet_id = p_sheet;
  get diagnostics n = row_count;
  delete from payroll_sheet where id = p_sheet;
  perform emit_event('payroll_sheet', p_sheet, 'deleted', 'draft', null, jsonb_build_object('month', s.month, 'pay_type_id', s.pay_type_id, 'card_id', s.card_id, 'n', n, 'total', t));
  return n;
end $$;

create or replace function return_payroll(p_sheet uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance');
  s := payroll_sheet_open(p_sheet);
  if s.status = 'draft' then raise exception '发放表还是草稿，不用退回'; end if;
  if s.status = 'posted' then raise exception '发放表已入账，请先撤回入账'; end if;
  if nt is null then raise exception '请写明退回草稿的原因'; end if;
  if length(nt) > 300 then raise exception '原因不超过 300 字'; end if;
  update payroll_sheet set status = 'draft', note = '退回草稿：' || nt where id = p_sheet;
  perform emit_event('payroll_sheet', p_sheet, 'returned', 'submitted', 'draft', jsonb_build_object('note', nt));
end $$;

create or replace function unpost_payroll(p_sheet uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance');
  s := payroll_sheet_open(p_sheet);
  if s.status <> 'posted' then raise exception '发放表还没有入账'; end if;
  if nt is null then raise exception '请写明撤回入账的原因'; end if;
  if length(nt) > 300 then raise exception '原因不超过 300 字'; end if;
  update payroll_sheet set status = 'submitted', posted_on = null, note = '撤回入账：' || nt where id = p_sheet;
  perform emit_event('payroll_sheet', p_sheet, 'unposted', 'posted', 'submitted', jsonb_build_object('note', nt, 'posted_on', s.posted_on));
end $$;
select expose('delete_payroll(uuid)', 'return_payroll(uuid, text)', 'unpost_payroll(uuid, text)');

-- 入账时告诉过表上的人「已发放」，撤回时也告诉一声；原因只给财务看，不写进去
create or replace function j_payroll_unposted(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare s payroll_sheet; r record; tn text;
begin
  select * into s from payroll_sheet where id = e.obj_id;
  if not found then return; end if;
  select name into tn from pay_type where id = s.pay_type_id;
  for r in select distinct p.user_id from staff_assignment a join person p on p.id = a.person_id where a.sheet_id = s.id and p.user_id is not null loop
    perform f_tell(r.user_id, format('%s 的%s入账登记有误，已撤回，学校实际入账后会再通知', to_char(s.month, 'YYYY-MM'), coalesce(tn, '劳务')), '#/salary', '查看');
  end loop;
end $$;
revoke execute on function j_payroll_unposted(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values ('payroll_sheet', 'unposted', 'j_payroll_unposted', '劳务发放表撤回入账：告诉表上的人（0755）') on conflict do nothing;

-- 重新送出、重新入账后，旧的原因不再显示
select pg_temp.fn_sub('submit_payroll(uuid)', $x$set status = 'submitted' where$x$, $x$set status = 'submitted', note = null where$x$);
select pg_temp.fn_sub('post_payroll(uuid,date)', $x$posted_on = p_on where$x$, $x$posted_on = p_on, note = null where$x$);
-- 入账日期空着时原来也能存，补上
select pg_temp.fn_sub('post_payroll(uuid,date)', $x$raise exception '发放表不存在或已入账'; end if;$x$, $x$raise exception '发放表不存在或已入账'; end if;
  if p_on is null then raise exception '请填写学校入账日期'; end if;$x$);
-- 工资表撤回确认被挡时，说清楚怎么办
select pg_temp.fn_sub('unconfirm_salary_month(date,text)', '这个月生成的人员经费排布已进入发放表，不能撤回确认', '这个月生成的人员经费排布已进入发放表，不能撤回确认。请先在「人员经费」删除这个月的发放表：已入账的先撤回入账，已送出的先退回草稿');

create or replace view api.payroll_sheet as
 select id, month, pay_type_id, card_id, status, posted_on, (select coalesce(sum(a.amount), 0) from staff_assignment a where a.sheet_id = ps.id) as total, note
 from payroll_sheet ps where has_perm('read.people');
grant select on api.payroll_sheet to app_api;
