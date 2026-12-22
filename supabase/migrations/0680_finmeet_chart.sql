-- 0680 财务人事会议现场改成会议幻灯（#285）：给幻灯配图用的数。
--   现场页按议程一页一页投屏，每页的图取这里的数，不从议程文字里抠数字。各项的口径与议程（0324、0327、0634）相同：
--   同一个数据区间（finmeet_bounds）、同一批状态，截到同一天。
--   一、finmeet_chart_data(场次)：支出申请四类的笔数、金额、最久几天；区间内到账与入账支出；在用经费卡的余额（最多 8 张）；
--       未结清备用金；预算核算进度（已提交、核算完成）；预算待批各类条数；本季度 API 充值与代币兑换；
--       在册人员按类别人数；人事在办各类件数；助理轮转最近 6 期的应完成与按期完成。
--   二、视图 api.finmeet_chart：可见范围与 api.finmeet 相同，只给参会人（finmeet_member）。只读，不改议程和已有函数。
-- 指南：已同步（web/src/guide.tsx「财务人事会议」；docs/manual/assistant.md 十三）

create or replace function finmeet_chart_data(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b record; d0 date; d1 date; q date; out jsonb;
begin
  if not finmeet_member(app_uid()) then return null; end if;
  if not exists (select 1 from meeting_session where id = p_session and kind = 'finance') then return null; end if;
  select * into b from finmeet_bounds(p_session);
  d0 := finmeet_bj_day(b.from_at); d1 := finmeet_bj_day(b.to_at); q := center_quarter(d1);
  out := jsonb_build_object(
    'requests', (select jsonb_agg(jsonb_build_object('key', s.k, 'n', coalesce(r.n, 0), 'amount', coalesce(r.a, 0), 'oldest', r.old) order by s.o)
      from (values (1, 'pending'), (2, 'committed'), (3, 'at_school'), (4, 'returned')) s(o, k)
      left join (select status, count(*)::int n, sum(amount) a, max(d1 - finmeet_bj_day(created_at)) old from expense_request group by 1) r on r.status = s.k),
    'flow', jsonb_build_object(
      'income', (select coalesce(sum(amount), 0) from card_income where posted_on between d0 and d1),
      'spend', (select coalesce(sum(amount), 0) from voucher where posted_on between d0 and d1)),
    'cards', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'balance', c.bal, 'cutoff', c.cutoff_date) order by c.bal desc, c.name), '[]')
      from (select name, coalesce(school_available, school_balance) bal, cutoff_date from fund_card
            where status = 'active' and coalesce(school_available, school_balance) is not null order by 2 desc, name limit 8) c),
    'petty', (select jsonb_build_object('n', count(*)::int, 'amount', coalesce(sum(amount), 0)) from petty_cash where status = 'approved'),
    'budget', (select coalesce(jsonb_agg(jsonb_build_object('year', y.year, 'submitted', x.ns, 'issued', x.ni) order by y.year desc), '[]')
      from budget_year y cross join lateral (
        select count(*)::int ns, count(*) filter (where pb.issued_at is not null)::int ni
        from project_budget pb join project p on p.id = pb.project_id where pb.year = y.year and pb.status = 'submitted' and p.layer = 'big') x
      where y.stage = 'fixed' and x.ns > 0),
    'budget_wait', (select jsonb_agg(jsonb_build_object('label', z.l, 'n', z.n) order by z.o) from (values
      (1, '调剂', (select count(*)::int from budget_shift where status = 'pending')),
      (2, '上限申请', (select count(*)::int from cap_request where status = 'pending')),
      (3, '驳回行的调整', (select count(*)::int from budget_line_adjust where status = 'pending')),
      (4, '核定数调整', (select count(*)::int from fixed_change where status = 'pending')),
      (5, '季度复盘', (select count(*)::int from period_report where status = 'pending')),
      (6, '经费卡预算变更', (select count(*)::int from budget_change where status in ('pending', 'filed')))) z(o, l, n)),
    'compute', jsonb_build_object(
      'recharge', (select coalesce(sum(r.amount), 0) from expense_request r join expense_type t on t.id = r.expense_type_id
        where t.name = 'API 充值' and r.status not in ('rejected', 'released') and finmeet_bj_day(r.created_at) >= q),
      'exchange', (select coalesce(sum(amount), 0) from budget_coin_exchange where q_start = q)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'n', x.n) order by x.n desc, x.kind), '[]')
      from (select kind, count(*)::int n from person where status in ('active', 'offroll') and kind is not null group by 1) x),
    'hr_open', (select jsonb_agg(jsonb_build_object('label', z.l, 'n', z.n) order by z.o) from (values
      (1, '入职未办完', (select count(*)::int from hr_onboarding where stage <> 'completed' and completed_at is null)),
      (2, '离职在办', (select count(*)::int from hr_exit where state not in ('completed', 'cancelled'))),
      (3, '待排面试', (select count(*)::int from hr_talent where state = 'awaiting_slots')),
      (4, '面试在办', (select count(*)::int from hr_application where state in ('scheduled', 'scoring', 'first_approval', 'second'))),
      (5, '人事审批', (select count(*)::int from hr_approval where state = 'pending')),
      (6, '到期提醒', (select count(*)::int from hr_reminder where state = 'pending' and due_on <= d1 + 14)),
      (7, '学期考核', (select count(*)::int from term_review where status in ('open', 'voting', 'leave_pending'))),
      (8, '身份考核', (select count(*)::int from assessment where status in ('applied', 'examining', 'recommended'))),
      (9, '加入申请', (select count(*)::int from admission where status in ('pending', 'voting', 'recommended')))) z(o, l, n)),
    'assist', (select coalesce(jsonb_agg(jsonb_build_object('period', x.period_start, 'due', x.due, 'ontime', x.ontime) order by x.period_start), '[]')
      from (select period_start, sum(due_n)::int due, sum(ontime_n)::int ontime from assist_periods() where ended group by 1 order by 1 desc limit 6) x));
  return out;
end $$;
revoke all on function finmeet_chart_data(uuid) from public;
grant execute on function finmeet_chart_data(uuid) to app_api;

create or replace view api.finmeet_chart as
  select m.id as session_id, m.event_id, finmeet_chart_data(m.id) as data
  from meeting_session m
  where m.kind = 'finance' and m.status <> 'cancelled' and m.held_on >= app_today() - 60 and finmeet_member(app_uid());
grant select on api.finmeet_chart to app_api;
