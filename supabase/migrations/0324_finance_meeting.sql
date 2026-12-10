-- 财务人事会议（2026-12-10，中心负责人）：中心日历上每周四 18:00–19:00（北京时间）的「CLAIN-财务人事会议」进正则，和联席会议一样
-- 同步、开会、签到、发议程、散会小结。新的会议类别 finance。
--   一、参会人：中心负责人（app_user.role = 'director'，可以有几位，一视同仁）、财务岗（role = 'finance'，或单独授了财务岗角色的）、
--       秘书岗（有 budget.evaluate 权限的：中心助理）。名单按角色即时算（finmeet_member），不写死人名。只有他们收到通知、看得到这场会、
--       能进会议现场页签到；签到照其他会计 attend（到场签到 4 名义币）。
--   二、日历：calendar_title_map 加「财务人事会议」→ finance，下次同步就拉进来；日历上的飞书视频会议链接照旧挂上。
--   三、议程四部分，系统按正则里的数据生成。数据区间：上次财务人事会议开会以来；没有上次的，最近 7 天（path_param finmeet_window_days）。
--       一、上次分工的执行情况：以前各场会上的交办事项，进行中的逐条列（已办结 / 进行中，计划 X 月 X 日完成 / 已逾期 N 天），
--           上次会议以来办结的列一次，此后不再列。
--       二、财务：公账（经费卡上的学校余额，区间内到账和入账支出）、备用金、待审批 / 待付款 / 待报销 / 异常（退回）的支出申请（最久的几笔）、
--           经费卡（区间内支出、30 天内到期要回收或结转的）、本月工资表、本季度 API 充值和代币兑换。每行一类，空的写「无」。
--       三、人事：进入（新成员、入职未完成、待人事确认的新登录）、退出（交接未完）、临时（本月劳务）、招聘（待排面试、邀请待发、面试在办）、
--           助理轮转（最近结束的一期按期完成率、逾期议题）。岗位空缺、合作与外部事项正则里没有数据，不列。
--       四、决策与分工：自动列入的待决定事项（超过阈值的：支出申请开着超过 14 天、经费卡 7 天内截止、备用金借出超过 30 天未结清；
--           阈值在 path_param）；参会人会前提交的事项（开会前 24 小时截止）；本次会上记下的交办事项。
--   四、交办事项：就是「中心 › 任务」里的任务，多记一个来源会议（task.session_id）。会上或会后由秘书岗或任一位中心负责人记下：
--       事项、负责人、完成日期；负责人收到正则私信，在「我的任务」里看到。负责人开会前可更新进度或办结。下一次会议的第一部分列出执行情况。
--   五、通知：开会前 72 小时私信每位参会人，附四部分议程；同时私信有进行中交办事项的负责人请更新进度。开会时私信签到通知。
--       散会 30 分钟后（path_param finmeet_summary_minutes，留出会后记交办事项的时间）私信散会小结：出席人数，本次交办事项几项、各由谁负责。
--   各处文字按北京时间；不出现请假、缺席、补看。

-- ---------- 小工具：改已有函数、视图的一段文字；没对上或对上不止一处就报错（不悄悄改回早先的版本） ----------
create function _finmeet_patch(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); k int;
begin
  k := (length(d) - length(replace(d, p_from, ''))) / greatest(length(p_from), 1);
  if k <> 1 then raise exception '% 没有改上（对上 % 处）：%', p_fn, k, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $$;
create function _finmeet_patch_view(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); k int;
begin
  k := (length(d) - length(replace(d, p_from, ''))) / greatest(length(p_from), 1);
  if k <> 1 then raise exception '视图 % 没有改上（对上 % 处）：%', p_view, k, left(p_from, 80); end if;
  execute 'create or replace view ' || p_view || ' as ' || replace(d, p_from, p_to);
end $$;

-- ---------- 一、会议类别 ----------
alter table meeting_session drop constraint meeting_session_kind_check;
alter table meeting_session add constraint meeting_session_kind_check check (kind in ('lecture','seminar','council','finance'));
alter table calendar_title_map drop constraint calendar_title_map_kind_check;
alter table calendar_title_map add constraint calendar_title_map_kind_check check (kind in ('lecture','seminar','council','finance'));
alter table attend_event drop constraint attend_event_kind_check;
alter table attend_event add constraint attend_event_kind_check check (kind in ('lecture','seminar','council','training','other','finance'));
alter table meeting_series drop constraint meeting_series_kind_check;
alter table meeting_series add constraint meeting_series_kind_check check (kind in ('lecture','council','finance'));
alter table leave_request drop constraint leave_request_kind_check;
alter table leave_request add constraint leave_request_kind_check check (kind in ('lecture','seminar','council','training','finance'));
-- 到点自动开的财务人事会议不指定开会人（几位中心负责人一视同仁）；其他会照旧必须有
alter table attend_event alter column recorded_by drop not null;
alter table attend_event add constraint attend_event_recorded_by_check check (recorded_by is not null or kind = 'finance');

insert into calendar_title_map (pattern, kind, seminar) values ('财务人事会议', 'finance', null)
on conflict (pattern) do update set kind = excluded.kind, seminar = null, set_at = now();

insert into path_param (key, value) values
  ('finmeet_window_days', to_jsonb(7)),      -- 没有上次会议时，数据看最近几天
  ('finmeet_submit_hours', to_jsonb(24)),    -- 会前提交事项：开会前几小时截止
  ('finmeet_request_days', to_jsonb(14)),    -- 支出申请开着超过几天的，自动列入待决定
  ('finmeet_card_days', to_jsonb(7)),        -- 经费卡几天内截止的，自动列入待决定
  ('finmeet_petty_days', to_jsonb(30)),      -- 备用金借出超过几天未结清的，自动列入待决定
  ('finmeet_expiry_days', to_jsonb(30)),     -- 财务部分列出几天内到期的经费卡
  ('finmeet_summary_minutes', to_jsonb(30))  -- 散会后几分钟发散会小结
on conflict (key) do nothing;

create function finmeet_param(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from path_param where key = p_key), p_default)
$$;

-- ---------- 二、参会人 ----------
-- 中心负责人（几位都算）、财务岗、秘书岗（budget.evaluate：中心助理；中心负责人本来就有）
create function finmeet_member(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active and (
    u.role in ('director','finance')
    or user_perm(u.id, 'budget.evaluate')
    or exists (select 1 from rbac_grant g join rbac_role r on r.id = g.role_id
               where g.user_id = u.id and r.code = 'finance' and g.revoked_at is null and g.project_id is null and g.card_id is null
                 and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today()))))
$$;
-- 记交办事项、开会散会：秘书岗或任一位中心负责人
create function finmeet_recorder() returns boolean language sql stable security definer set search_path = public as $$
  select app_role() = 'director' or has_perm('budget.evaluate')
$$;
create function finmeet_post_label(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select concat_ws('、', case when u.role = 'director' then '中心负责人' end,
    case when u.role = 'finance' or exists (select 1 from rbac_grant g join rbac_role r on r.id = g.role_id where g.user_id = u.id and r.code = 'finance' and g.revoked_at is null
      and g.project_id is null and g.card_id is null and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today())) then '财务岗' end,
    case when u.role <> 'director' and user_perm(u.id, 'budget.evaluate') then '秘书岗' end)
  from app_user u where u.id = p_user
$$;

-- ---------- 三、交办事项：任务多记来源会议和负责人填的进度 ----------
alter table task add column session_id uuid references meeting_session(id) on delete set null;
alter table task add column progress text check (progress is null or length(progress) <= 300);
alter table task add column progress_at timestamptz;
create index task_session on task (session_id) where session_id is not null;

-- 会前提交的事项
create table finmeet_topic (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid not null references meeting_session(id) on delete cascade,
  title      text not null check (length(btrim(title)) between 1 and 80),
  body       text check (body is null or length(body) <= 1000),
  by_id      uuid not null references app_user(id),
  at         timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index finmeet_topic_session on finmeet_topic (session_id);
select seal('finmeet_topic');
create trigger audit after insert or update or delete on finmeet_topic for each row execute function trg_audit();

-- ---------- 四、议程 ----------
create function finmeet_yuan(p numeric) returns text language sql immutable as $$
  select to_char(round(coalesce(p, 0)), 'FM999,999,999,990') || ' 元'
$$;
create function finmeet_md(p date) returns text language sql immutable as $$
  select format('%s 月 %s 日', extract(month from p)::int, extract(day from p)::int)
$$;
create function finmeet_bj_day(p timestamptz) returns date language sql immutable as $$ select (p at time zone 'Asia/Shanghai')::date $$;

-- 数据区间：上次财务人事会议开会以来（不含这一场本身）；没有上次的，最近 7 天。截到现在，散了会的截到散会
create function finmeet_bounds(p_session uuid) returns table (from_at timestamptz, to_at timestamptz, starts timestamptz, prev_at timestamptz)
language sql stable security definer set search_path = public as $$
  with m as (select m.id, m.event_id, e.ended_at,
                    coalesce(e.started_at, m.starts_at, (m.held_on::timestamp at time zone 'Asia/Shanghai')) as at
             from meeting_session m left join attend_event e on e.id = m.event_id where m.id = p_session),
  -- 上一次：正则里开过的（含临时开的），或日历上排着、到点没在正则开的（会照样在飞书上开了）
  p as (select max(x.at) as prev from m, lateral (
          select e.started_at as at from attend_event e where e.kind = 'finance' and e.started_at is not null and e.id is distinct from m.event_id
          union all
          select s.starts_at from meeting_session s where s.kind = 'finance' and s.status = 'missed' and s.id <> p_session and s.starts_at is not null) x
        where x.at < m.at),
  t as (select least(app_now(), coalesce(m.ended_at, 'infinity')) as to_at from m)
  select coalesce(p.prev, t.to_at - make_interval(days => finmeet_param('finmeet_window_days', 7)::int)), t.to_at, m.at, p.prev from m, p, t
$$;

-- 交办事项一行：「事项」（负责人）：已办结 / 进行中，计划 X 月 X 日完成 / 已逾期 N 天。进度
create function finmeet_item_line(t task, p_today date) returns text language sql stable security definer set search_path = public as $$
  select format('「%s」（%s）：%s%s', t.title, coalesce((select name from app_user where id = t.assignee), '—'),
    case when t.status = 'done' then '已办结' || coalesce('（' || to_char(t.closed_at at time zone 'Asia/Shanghai', 'MM-DD') || '）', '')
         when t.status = 'cancelled' then '已撤销'
         when t.due_date is null then '进行中'
         when t.due_date < p_today then format('已逾期 %s 天', p_today - t.due_date)
         else format('进行中，计划 %s完成', finmeet_md(t.due_date)) end,
    coalesce('。' || text_flat(case when t.status = 'done' then coalesce(t.close_note, t.progress) else t.progress end, 120), ''))
$$;
revoke execute on function finmeet_item_line(task, date) from public;
grant execute on function finmeet_item_line(task, date) to app_api;   -- api.finmeet_item 里直接调用

-- 一、上次分工的执行情况：以前各场会上的交办事项；进行中的都列，上次会议以来办结的列一次
create function finmeet_review(p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('task_id', t.id, 'owner_id', t.assignee,
           'state', case when t.status = 'done' then 'done' when t.due_date < finmeet_bj_day(b.to_at) then 'overdue' else 'open' end,
           'line', finmeet_item_line(t, finmeet_bj_day(b.to_at)))
         order by coalesce(s.starts_at, s.held_on::timestamptz), t.due_date nulls last, t.created_at), '[]')
  from finmeet_bounds(p_session) b
  join task t on t.session_id is not null and t.session_id <> p_session
  join meeting_session s on s.id = t.session_id
  where coalesce(s.starts_at, s.held_on::timestamptz) < b.starts
    and (t.status = 'open' or (t.status = 'done' and t.closed_at > b.from_at))
$$;
revoke execute on function finmeet_review(uuid) from public;

-- 支出申请某一类：笔数、金额、最久几天，附最久的两笔和最大的一笔
create function finmeet_req_line(p_label text, p_status text, p_today date) returns text language plpgsql stable security definer set search_path = public as $$
declare n int; s numeric; old int; tops text; big text;
begin
  select count(*), sum(amount), max(p_today - finmeet_bj_day(created_at)) into n, s, old from expense_request where status = p_status;
  if n = 0 then return p_label || '：无'; end if;
  select string_agg(format('「%s」%s 天', text_flat(x.title, 20), p_today - finmeet_bj_day(x.created_at)), '、' order by x.created_at, x.id) into tops
  from (select * from expense_request where status = p_status order by created_at, id limit 2) x;
  select format('；最大「%s」%s', text_flat(x.title, 20), finmeet_yuan(x.amount)) into big
  from expense_request x where x.status = p_status and n > 2
    and x.id not in (select id from expense_request where status = p_status order by created_at, id limit 2)
    and x.amount > (select max(amount) from (select amount from expense_request where status = p_status order by created_at, id limit 2) y)
  order by x.amount desc, x.id limit 1;
  return format('%s：%s 笔 %s，最久 %s 天（%s%s）', p_label, n, finmeet_yuan(s), old, tops, coalesce(big, ''));
end $$;
revoke execute on function finmeet_req_line(text, text, date) from public;

-- 二、财务
create function finmeet_finance(p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d0 date := finmeet_bj_day(p_from); d1 date := finmeet_bj_day(p_to); out jsonb := '[]';
  bal numeric; syn timestamptz; ni int; si numeric; ne int; se numeric; np int; sp numeric; po int; pn int; pa numeric; ps int; pss numeric; pp int;
  nproc int; nc int; sc numeric; topc text; nexp int; lexp text; mon date := date_trunc('month', finmeet_bj_day(p_to))::date; sm salary_month;
  sheets text; q date := center_quarter(finmeet_bj_day(p_to)); na int; sa numeric; nx int; sx numeric; cx numeric; ln text;
begin
  -- 公账：经费卡上学校余额（在用的卡，导入明细账时更新）；区间内到账、入账支出
  select sum(school_balance), max(school_synced_at) into bal, syn from fund_card where status = 'active';
  select count(*), sum(amount) into ni, si from card_income where posted_on between d0 and d1;
  select count(*), sum(amount) into ne, se from voucher where posted_on between d0 and d1;
  ln := concat_ws('；',
    case when bal is not null then format('余额 %s%s', finmeet_yuan(bal), coalesce('（学校账 ' || to_char(syn at time zone 'Asia/Shanghai', 'MM-DD') || ' 同步）', '')) end,
    case when ni > 0 then format('到账 %s 笔 %s', ni, finmeet_yuan(si)) end,
    case when ne > 0 then format('入账支出 %s 笔 %s', ne, finmeet_yuan(se)) end);
  out := out || jsonb_build_object('key', 'account', 'line', '公账收支：' || coalesce(nullif(ln, ''), '无'));
  -- 备用金：未结清的（已批准、还没结清），区间内借出、结清，待审批
  select count(*), sum(amount), max(d1 - finmeet_bj_day(coalesce(decided_at, created_at))) into np, sp, po from petty_cash where status = 'approved';
  select count(*), sum(amount) into pn, pa from petty_cash where status in ('approved','settled') and finmeet_bj_day(coalesce(decided_at, created_at)) between d0 and d1;
  select count(*), sum(spent) into ps, pss from petty_cash where status = 'settled' and settled_on between d0 and d1;
  select count(*) into pp from petty_cash where status = 'pending';
  ln := concat_ws('；',
    case when np > 0 then format('未结清 %s 笔 %s，最久 %s 天', np, finmeet_yuan(sp), po) end,
    case when pn > 0 then format('本期借出 %s 笔 %s', pn, finmeet_yuan(pa)) end,
    case when ps > 0 then format('本期结清 %s 笔，用去 %s', ps, finmeet_yuan(pss)) end,
    case when pp > 0 then format('待审批 %s 笔', pp) end);
  out := out || jsonb_build_object('key', 'petty', 'line', '备用金：' || coalesce(nullif(ln, ''), '无'));
  -- 支出申请：待审批、待付款（已承诺；其中采购在办的）、待报销（学校审核中）、异常（被退回）
  out := out || jsonb_build_object('key', 'pending', 'line', finmeet_req_line('待审批', 'pending', d1));
  select count(*) into nproc from procurement p join expense_request r on r.id = p.request_id where r.status = 'committed' and p.stage < p.stages;
  out := out || jsonb_build_object('key', 'committed', 'line', finmeet_req_line('待付款', 'committed', d1) || case when nproc > 0 then format('；其中采购在办 %s 笔', nproc) else '' end);
  out := out || jsonb_build_object('key', 'at_school', 'line', finmeet_req_line('待报销', 'at_school', d1));
  out := out || jsonb_build_object('key', 'returned', 'line', finmeet_req_line('异常（被退回）', 'returned', d1));
  -- 项目经费：在用的经费卡，区间内入账支出（最多的一张）；30 天内截止的，到期回收、结转或上缴
  select count(*) into nc from fund_card where status = 'active';
  select sum(v.amount) into sc from voucher v join expense_request r on r.id = v.request_id where v.posted_on between d0 and d1;
  select format('，最多「%s」%s', c.name, finmeet_yuan(x.s)) into topc
  from (select r.card_id, sum(v.amount) s from voucher v join expense_request r on r.id = v.request_id where v.posted_on between d0 and d1 and r.card_id is not null group by 1 order by 2 desc limit 1) x
  join fund_card c on c.id = x.card_id;
  out := out || jsonb_build_object('key', 'cards', 'line', case when nc = 0 then '经费卡：无'
    else format('经费卡：在用 %s 张，本期入账支出 %s%s', nc, finmeet_yuan(sc), coalesce(topc, '')) end);
  select count(*), string_agg(format('「%s」%s 截止，余 %s，%s', c.name, to_char(c.cutoff_date, 'MM-DD'), finmeet_yuan(coalesce(c.school_available, c.school_balance)),
           case c.end_rule when 'recall' then '到期回收' when 'carry' then '到期结转' else '到期上缴' end), '、' order by c.cutoff_date, c.card_no)
    into nexp, lexp
  from fund_card c where c.status = 'active' and c.cutoff_date between d1 and d1 + finmeet_param('finmeet_expiry_days', 30)::int;
  out := out || jsonb_build_object('key', 'expiry', 'line', format('%s 天内到期的经费卡：', finmeet_param('finmeet_expiry_days', 30)::int)
    || case when nexp = 0 then '无' else format('%s 张：%s', nexp, lexp) end);
  -- 工资：本月工资表和工资单
  select * into sm from salary_month where month = mon;
  select string_agg(format('%s %s 张', case st when 'draft' then '草稿' when 'submitted' then '已提交' else '已入账' end, k), '、' order by case st when 'draft' then 0 when 'submitted' then 1 else 2 end)
    into sheets from (select status st, count(*) k from payroll_sheet where month = mon group by 1) z;
  out := out || jsonb_build_object('key', 'salary', 'line', format('%s 月工资：', extract(month from mon)::int) || case
    when sm.month is null then '工资表还没建'
    when sm.status = 'confirmed' then format('工资表已确认（%s，%s）', to_char(sm.confirmed_at at time zone 'Asia/Shanghai', 'MM-DD'),
      coalesce((select case when role = 'director' then '中心负责人 ' else '' end || name from app_user where id = sm.confirmed_by), '—'))
    else '工资表草稿，待确认' end || coalesce('；工资单 ' || sheets, ''));
  -- API 充值、代币兑换：本季度（中心季度）
  select count(*), sum(r.amount) into na, sa from expense_request r join expense_type t on t.id = r.expense_type_id
  where t.name = 'API 充值' and r.status not in ('rejected','released') and finmeet_bj_day(r.created_at) >= q;
  select count(*), sum(amount), sum(coins) into nx, sx, cx from budget_coin_exchange where q_start = q;
  ln := concat_ws('；', case when na > 0 then format('API 充值 %s 笔 %s', na, finmeet_yuan(sa)) end,
    case when nx > 0 then format('代币兑换 %s 笔 %s，折 %s 币', nx, finmeet_yuan(sx), round(cx)) end);
  out := out || jsonb_build_object('key', 'api', 'line', format('本季度（%s 起）API 与代币：', to_char(q, 'MM-DD')) || coalesce(nullif(ln, ''), '无'));
  return out;
end $$;
revoke execute on function finmeet_finance(timestamptz, timestamptz) from public;

-- 三、人事
create function finmeet_hr(p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d0 date := finmeet_bj_day(p_from); d1 date := finmeet_bj_day(p_to); out jsonb := '[]'; mon date := date_trunc('month', finmeet_bj_day(p_to))::date;
  nj int; lj text; no int; oo int; nl int; ne int; le text; nh int; nlb int; slb numeric; plb int; nslot int; ninv int; nfail int; nint int;
  per date; due int; ontime int; nov int; lov text; ln text;
begin
  -- 进入：区间内入职的、入职手续没办完的、新登录待人事确认的
  select count(*), string_agg(name, '、' order by joined_on, name) into nj, lj from person where joined_on between d0 and d1 and status in ('active','offroll');
  select count(*), max(d1 - finmeet_bj_day(created_at)) into no, oo from hr_onboarding where stage <> 'completed' and completed_at is null;
  select count(*) into nl from app_user u join person p on p.user_id = u.id
  where p.status = 'pending' and not u.active and u.role = 'member' and (u.feishu_union_id is not null or u.feishu_open_id is not null);
  ln := concat_ws('；', case when nj > 0 then format('新成员 %s 人（%s）', nj, lj) end,
    case when no > 0 then format('入职未办完 %s 人，最久 %s 天', no, oo) end,
    case when nl > 0 then format('新登录待人事确认 %s 人', nl) end);
  out := out || jsonb_build_object('key', 'join', 'line', '进入：' || coalesce(nullif(ln, ''), '无'));
  -- 退出：离职在办的（没完成、没撤销），交接未完的项
  select count(*), string_agg(p.name || '（' || to_char(x.effective_on, 'MM-DD') || ' 生效）', '、' order by x.effective_on, p.name) into ne, le
  from hr_exit x join person p on p.id = x.person_id where x.state not in ('completed','cancelled');
  select count(*) into nh from hr_handover h join hr_exit x on x.id = h.exit_id where not h.done and x.state <> 'cancelled';
  ln := concat_ws('；', case when ne > 0 then format('离职在办 %s 人：%s', ne, le) end, case when nh > 0 then format('交接未完 %s 项', nh) end);
  out := out || jsonb_build_object('key', 'exit', 'line', '退出：' || coalesce(nullif(ln, ''), '无'));
  -- 临时：本月劳务
  select count(distinct person_id), sum(amount), count(*) filter (where status = 'pending') into nlb, slb, plb from labor_entry where month = mon and status <> 'returned';
  out := out || jsonb_build_object('key', 'labor', 'line', format('临时（%s 月劳务）：', extract(month from mon)::int)
    || case when nlb = 0 then '无' else format('%s 人 %s', nlb, finmeet_yuan(slb)) || case when plb > 0 then format('，待确认 %s 笔', plb) else '' end end);
  -- 招聘：待排面试、邀请待发（发送失败的另计）、面试在办
  select count(*) into nslot from hr_talent where state = 'awaiting_slots';
  select count(*) filter (where state in ('queued','sending')), count(*) filter (where state = 'failed') into ninv, nfail from hr_invitation;
  select count(*) into nint from hr_application where state in ('scheduled','scoring','first_approval','second');
  ln := concat_ws('；', case when nslot > 0 then format('待排面试 %s 人', nslot) end, case when ninv > 0 then format('邀请待发 %s 封', ninv) end,
    case when nfail > 0 then format('邀请发送失败 %s 封', nfail) end, case when nint > 0 then format('面试在办 %s 人', nint) end);
  out := out || jsonb_build_object('key', 'recruit', 'line', '招聘：' || coalesce(nullif(ln, ''), '无'));
  -- 助理轮转（0323）：最近结束的一期的按期完成率；现在逾期的议题
  select max(period_start) into per from assist_periods() where ended;
  select sum(due_n), sum(ontime_n) into due, ontime from assist_periods() where ended and period_start = per;
  select count(*), string_agg(format('%s #%s 逾期 %s 天', coalesce(u.name, r.login), r.issue, ceil(r.overdue_days)), '、' order by r.overdue_days desc, r.issue)
    into nov, lov from assist_rows() r left join app_user u on u.id = r.user_id where r.finished_at is null and r.overdue_days > 0;
  ln := concat_ws('；', case when coalesce(due, 0) > 0 then format('%s 一期按期完成 %s / %s（%s%%）', to_char(per, 'MM-DD'), ontime, due, round(100.0 * ontime / due)) end,
    case when nov > 0 then format('逾期议题 %s 个：%s', nov, lov) end);
  out := out || jsonb_build_object('key', 'assist', 'line', '助理轮转：' || coalesce(nullif(ln, ''), '无'));
  return out;
end $$;
revoke execute on function finmeet_hr(timestamptz, timestamptz) from public;

-- 四之一：超过阈值、自动列入待决定的
create function finmeet_auto(p_today date) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.j order by x.k, x.o), '[]') from (
    select 1 k, r.created_at::text o, jsonb_build_object('kind', 'auto', 'ref', 'request', 'id', r.id,
      'line', format('自动列入：支出申请「%s」%s，%s已 %s 天', text_flat(r.title, 30), finmeet_yuan(r.amount),
        case r.status when 'pending' then '待审批' when 'committed' then '待付款' when 'at_school' then '待报销' else '被退回' end, p_today - finmeet_bj_day(r.created_at))) j
    from expense_request r where r.status in ('pending','committed','at_school','returned')
      and p_today - finmeet_bj_day(r.created_at) > finmeet_param('finmeet_request_days', 14)
    union all
    select 2, c.cutoff_date::text, jsonb_build_object('kind', 'auto', 'ref', 'card', 'id', c.id,
      'line', format('自动列入：经费卡「%s」%s 截止，余 %s，须定%s', c.name, to_char(c.cutoff_date, 'MM-DD'), finmeet_yuan(coalesce(c.school_available, c.school_balance)),
        case c.end_rule when 'recall' then '回收' when 'carry' then '结转' else '上缴' end))
    from fund_card c where c.status = 'active' and c.cutoff_date between p_today and p_today + finmeet_param('finmeet_card_days', 7)::int
    union all
    select 3, p.created_at::text, jsonb_build_object('kind', 'auto', 'ref', 'petty', 'id', p.id,
      'line', format('自动列入：备用金「%s」%s 已借出 %s 天未结清', text_flat(p.purpose, 30), finmeet_yuan(p.amount), p_today - finmeet_bj_day(coalesce(p.decided_at, p.created_at))))
    from petty_cash p where p.status = 'approved' and p_today - finmeet_bj_day(coalesce(p.decided_at, p.created_at)) > finmeet_param('finmeet_petty_days', 30)
  ) x
$$;
revoke execute on function finmeet_auto(date) from public;

-- 四部分合在一起
create function finmeet_agenda_parts(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; b record; today date;
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'finance' then return null; end if;
  select * into b from finmeet_bounds(p_session);
  today := finmeet_bj_day(b.to_at);
  return jsonb_build_object(
    'from', b.from_at, 'to', b.to_at, 'prev', b.prev_at,
    'window', case when b.prev_at is not null then format('上次财务人事会议（%s）以来', bj_at(b.prev_at))
                   else format('最近 %s 天（%s 起）', finmeet_param('finmeet_window_days', 7)::int, bj_at(b.from_at)) end,
    'submit_until', m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int),
    'review', finmeet_review(p_session),
    'finance', finmeet_finance(b.from_at, b.to_at),
    'hr', finmeet_hr(b.from_at, b.to_at),
    'decide', finmeet_auto(today)
      || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'topic', 'id', x.id, 'by_id', x.by_id,
            'line', format('会前提交：「%s」（%s 提）%s', x.title, u.name, coalesce('：' || text_flat(x.body, 200), ''))) order by x.at), '[]')
          from finmeet_topic x join app_user u on u.id = x.by_id where x.session_id = p_session and x.withdrawn_at is null)
      || (select coalesce(jsonb_agg(jsonb_build_object('kind', 'assign', 'id', t.id, 'owner_id', t.assignee,
            'line', format('本次分工：「%s」由 %s 负责，%s前完成', t.title, coalesce(u.name, '—'), finmeet_md(t.due_date))) order by t.created_at), '[]')
          from task t left join app_user u on u.id = t.assignee where t.session_id = p_session and t.status <> 'cancelled'));
end $$;

create function finmeet_parts_text(p jsonb) returns text language sql immutable as $$
  select concat_ws(E'\n',
    '数据：' || (p->>'window'),
    '一、上次分工的执行情况',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'review') with ordinality as t(x, i)), '上次没有分工'),
    '二、财务',
    (select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'finance') with ordinality as t(x, i)),
    '三、人事',
    (select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'hr') with ordinality as t(x, i)),
    '四、决策与分工',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'decide') with ordinality as t(x, i)),
      '暂无待决定的事项；参会人可在开会前 24 小时以前提交'))
$$;

create function finmeet_sections(p jsonb) returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('title', s.title, 'items', case when n.items is null then jsonb_build_array(s.empty) else n.items end, 'muted', n.items is null) order by s.k)
  from (values (1, 'review', '一、上次分工的执行情况', '上次没有分工'), (2, 'finance', '二、财务', '无'), (3, 'hr', '三、人事', '无'),
               (4, 'decide', '四、决策与分工', '暂无待决定的事项；参会人可在开会前 24 小时以前提交')) as s(k, key, title, empty)
  cross join lateral (select jsonb_agg(format('%s. %s', i, x->>'line') order by i) items from jsonb_array_elements(p->s.key) with ordinality as t(x, i)) n
$$;

-- 通知正文和卡片（开会前 72 小时）
create function finmeet_notice_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select format('财务人事会议通知：财务人事会议定于 %s（北京时间）召开，时长 %s 分钟。%s会前要议的事项请在 %s（北京时间）以前到正则「财务人事会议」提交。',
           bj_at(m.starts_at), m.minutes, coalesce(session_meet_line(m.id), ''), bj_at(m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int)))
         || E'\n议程：\n' || finmeet_parts_text(finmeet_agenda_parts(m.id))
  from meeting_session m where m.id = p_session
$$;
create function finmeet_notice_card(p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', '财务人事会议 · 通知', 'tone', 'post', 'tag', '通知',
    'fields', jsonb_build_array(jsonb_build_array('时间（北京时间）', bj_at(m.starts_at)), jsonb_build_array('时长', m.minutes || ' 分钟'),
      jsonb_build_array('数据', p->>'window'),
      jsonb_build_array('会前提交截止（北京时间）', bj_at(m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int))),
      jsonb_build_array('Zoom 会议号 / 密码', coalesce(session_zoom_text(m.id), '')), jsonb_build_array('说明', coalesce(m.note, ''))),
    'sections', finmeet_sections(p),
    'buttons', session_buttons(jsonb_build_array(jsonb_build_object('text', '查看议程', 'url', '#/finmeet', 'primary', true)), m.id))
  from meeting_session m cross join lateral (select finmeet_agenda_parts(m.id) p) z where m.id = p_session
$$;

-- 开会前提醒交办事项的负责人更新进度
create function finmeet_owner_remind(p_session uuid) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; n int := 0;
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'finance' then return 0; end if;
  for r in select t.assignee, count(*) k, string_agg(format('「%s」', t.title), '、' order by t.due_date nulls last, t.created_at) lst, min(t.id::text)::uuid one
           from task t join meeting_session s on s.id = t.session_id
           where t.status = 'open' and t.session_id <> m.id and coalesce(s.starts_at, s.held_on::timestamptz) < coalesce(m.starts_at, app_now())
           group by t.assignee order by t.assignee loop
    perform notify_sys_link(r.assignee, format('财务人事会议交办事项待更新：财务人事会议定于 %s（北京时间）召开，议程第一项通报上次分工的执行情况。你负责的 %s 项：%s。请在开会前到正则更新进度，办完的点「办结」。',
      bj_at(m.starts_at), r.k, r.lst), case when r.k = 1 then '#/tasks/' || r.one else '#/finmeet' end, '更新进度');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function finmeet_owner_remind(uuid) from public;

-- 散会小结
create function finmeet_summary_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select format('财务人事会议散会：财务人事会议已散会。出席 %s 人；本次交办事项 %s 项%s。',
      (select count(*) from attend a where a.event_id = m.event_id and a.status = 'present'),
      (select count(*) from task t where t.session_id = m.id and t.status <> 'cancelled'),
      coalesce('，' || (select string_agg(format('%s %s 项', z.name, z.k), '、' order by z.k desc, z.name)
                       from (select coalesce(u.name, '—') as name, count(*) k from task t left join app_user u on u.id = t.assignee
                             where t.session_id = m.id and t.status <> 'cancelled' group by 1) z), ''))
    || coalesce(E'\n' || (select string_agg(format('%s. 「%s」：%s，%s前完成', i, x.title, x.name, finmeet_md(x.due_date)), E'\n' order by i)
                          from (select t.title, coalesce(u.name, '—') as name, t.due_date, row_number() over (order by t.created_at) i
                                from task t left join app_user u on u.id = t.assignee where t.session_id = m.id and t.status <> 'cancelled') x), '')
  from meeting_session m where m.id = p_session
$$;
revoke execute on function finmeet_summary_text(uuid) from public;

-- ---------- 五、交办事项、会前提交 ----------
create function finmeet_assign(p_session uuid, p_title text, p_owner uuid, p_due date, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m meeting_session; ti text := btrim(coalesce(p_title, '')); nt text := nullif(btrim(coalesce(p_note, '')), ''); v uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not finmeet_recorder() then raise exception '交办事项由秘书岗或中心负责人记录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'finance' then raise exception '财务人事会议不存在'; end if;
  if m.status = 'cancelled' or (m.status = 'scheduled' and coalesce(m.starts_at, 'infinity') > app_now()) then raise exception '交办事项在会上或会后记录'; end if;
  if ti = '' or length(ti) > 80 then raise exception '请写明事项，不超过 80 个字'; end if;
  if p_owner is null or not exists (select 1 from app_user where id = p_owner and active) then raise exception '请选负责人'; end if;
  if p_due is null then raise exception '请填完成日期'; end if;
  if nt is not null and length(nt) > 2000 then raise exception '说明不超过 2000 字'; end if;
  insert into task (title, detail, assignee, due_date, created_by, session_id) values (ti, nt, p_owner, p_due, app_uid(), p_session) returning id into v;
  perform notify_user_link(p_owner, format('财务人事会议交办：%s的财务人事会议交由你负责「%s」，%s前完成。办理中可在正则更新进度，办完点「办结」。',
    finmeet_md(m.held_on), ti, finmeet_md(p_due)), '#/tasks/' || v, '查看交办事项');
  return v;
end $$;
select expose('finmeet_assign(uuid, text, uuid, date, text)');

-- 负责人（或记录人）更新进度、办结；办结的可改回进行中
create function finmeet_item_update(p_task uuid, p_done boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t task; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_task for update;
  if not found or t.session_id is null then raise exception '交办事项不存在'; end if;
  if not (t.assignee = app_uid() or finmeet_recorder()) then raise exception '由负责人更新' using errcode = '42501'; end if;
  if t.status = 'cancelled' then raise exception '已撤销的事项不再更新'; end if;
  if nt is not null and length(nt) > 300 then raise exception '进度不超过 300 字'; end if;
  if coalesce(p_done, false) then
    update task set status = 'done', closed_by = app_uid(), closed_at = coalesce(case when t.status = 'done' then t.closed_at end, app_now()),
      close_note = coalesce(nt, close_note), progress = coalesce(nt, progress), progress_at = app_now() where id = p_task;
  else
    if nt is null then raise exception '请写明进度'; end if;
    update task set status = 'open', closed_by = null, closed_at = null, close_note = null, progress = nt, progress_at = app_now() where id = p_task;
  end if;
end $$;
select expose('finmeet_item_update(uuid, boolean, text)');

create function finmeet_submit(p_session uuid, p_title text, p_body text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m meeting_session; ti text := btrim(coalesce(p_title, '')); bd text := nullif(btrim(coalesce(p_body, '')), ''); cut timestamptz; v uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not finmeet_member(app_uid()) then raise exception '财务人事会议的事项由中心负责人、财务岗和秘书岗提交' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'finance' then raise exception '财务人事会议不存在'; end if;
  cut := m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int);
  if m.status <> 'scheduled' or m.starts_at is null or app_now() >= cut then
    raise exception '会前提交在开会前 % 小时截止，这一场已截止（%，北京时间）；请在会上提出或交下一场', finmeet_param('finmeet_submit_hours', 24)::int, coalesce(bj_at(cut), '时间未定');
  end if;
  if ti = '' or length(ti) > 80 then raise exception '请写明事项，不超过 80 个字'; end if;
  if bd is not null and length(bd) > 1000 then raise exception '说明不超过 1000 字'; end if;
  insert into finmeet_topic (session_id, title, body, by_id, at) values (p_session, ti, bd, app_uid(), app_now()) returning id into v;
  return v;
end $$;
select expose('finmeet_submit(uuid, text, text)');

create function finmeet_withdraw(p_topic uuid) returns void language plpgsql security definer set search_path = public as $$
declare x finmeet_topic; m meeting_session;
begin
  select * into x from finmeet_topic where id = p_topic for update;
  if not found or x.withdrawn_at is not null then raise exception '事项不存在'; end if;
  if x.by_id is distinct from app_uid() then raise exception '只有提交人可以撤回' using errcode = '42501'; end if;
  select * into m from meeting_session where id = x.session_id;
  if m.status <> 'scheduled' or app_now() >= m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int) then raise exception '已截止，不能撤回'; end if;
  update finmeet_topic set withdrawn_at = app_now() where id = p_topic;
end $$;
select expose('finmeet_withdraw(uuid)');

-- ---------- 六、各处加上财务人事会议 ----------
-- 名字
select _finmeet_patch('session_name(text,text)', $q$when 'lecture' then '周日讲座' else '联席会议' end$q$, $q$when 'lecture' then '周日讲座' when 'finance' then '财务人事会议' else '联席会议' end$q$);
select _finmeet_patch('session_short(text,text)', $q$when 'lecture' then '周日讲座' else '联席会议' end$q$, $q$when 'lecture' then '周日讲座' when 'finance' then '财务人事会议' else '联席会议' end$q$);
select _finmeet_patch('session_summary(meeting_session)', $q$when 'lecture' then '周日讲座' else '联席会议' end$q$, $q$when 'lecture' then '周日讲座' when 'finance' then '财务人事会议' else '联席会议' end$q$);
-- 签到：只有参会人
select _finmeet_patch('check_in(text)', $q$  if not found then raise exception '签到码不对，或这场会已经散会'; end if;$q$,
  $q$  if not found then raise exception '签到码不对，或这场会已经散会'; end if;
  if e.kind = 'finance' and not finmeet_member(app_uid()) then raise exception '财务人事会议由中心负责人、财务岗和秘书岗参加' using errcode = '42501'; end if;$q$);
select _finmeet_patch('check_in(text)', $q$else '联席会议' end);$q$, $q$when 'finance' then '财务人事会议' else '联席会议' end);$q$);
select _finmeet_patch('live_heartbeat(uuid,boolean)', $q$  if not found then raise exception '会议不存在'; end if;$q$,
  $q$  if not found then raise exception '会议不存在'; end if;
  if e.kind = 'finance' and not finmeet_member(app_uid()) then raise exception '财务人事会议由中心负责人、财务岗和秘书岗参加' using errcode = '42501'; end if;$q$);
-- 谁能开会、排期、改日历标题
select _finmeet_patch('can_run_meeting(text,text)', $q$or (p_kind = 'council' and has_perm('budget.evaluate'))$q$,
  $q$or (p_kind = 'council' and has_perm('budget.evaluate'))
      or (p_kind = 'finance' and finmeet_recorder())$q$);
select _finmeet_patch('open_meeting(text,text,text)', $q$if p_kind not in ('lecture','seminar','council','other') then$q$, $q$if p_kind not in ('lecture','seminar','council','finance','other') then$q$);
select _finmeet_patch('open_meeting(text,text,text)', $q$'讲座由人事岗、研讨会由组织者、联席会议由中心助理开会'$q$, $q$'讲座由人事岗、研讨会由组织者、联席会议由中心助理、财务人事会议由秘书岗或中心负责人开会'$q$);
select _finmeet_patch('schedule_session(text,text,date,text,integer,date,text,text,text)', $q$if p_kind not in ('lecture','seminar','council') then$q$, $q$if p_kind not in ('lecture','seminar','council','finance') then$q$);
select _finmeet_patch('save_calendar_title(text,text,text)', $q$if p_kind not in ('lecture','seminar','council') then$q$, $q$if p_kind not in ('lecture','seminar','council','finance') then$q$);
-- 通知对象：私信每位参会人
select _finmeet_patch('session_targets(uuid)', $q$case when m.kind = 'council' then array['council']$q$, $q$case when m.kind = 'finance' then array['finmeet'] when m.kind = 'council' then array['council']$q$);
select _finmeet_patch('session_post(text[],text,text,text,jsonb,jsonb)', $q$    if t <> 'council' then$q$,
  $q$    -- 财务人事会议：私信每位参会人（0324）
    if t = 'finmeet' then
      insert into feishu_outbox (target, payload, user_id)
      select coalesce(u.feishu_union_id, u.feishu_open_id), pl, u.id from app_user u
      where finmeet_member(u.id) and coalesce(u.feishu_union_id, u.feishu_open_id) is not null order by u.id;
      continue;
    end if;
    if t <> 'council' then$q$);
select _finmeet_patch('session_attendees(uuid)', $q$u.role <> 'director'$q$, $q$(u.role <> 'director' or m.kind = 'finance')$q$);
select _finmeet_patch('session_attendees(uuid)', $q$      when 'council' then user_perm(u.id, 'budget.evaluate')$q$, $q$      when 'council' then user_perm(u.id, 'budget.evaluate')
      when 'finance' then finmeet_member(u.id)$q$);
-- 议程文字、通知
select _finmeet_patch('session_agenda_text(uuid)', $q$  select case when (select kind from meeting_session where id = p_session) = 'council' then$q$,
  $q$  select case when (select kind from meeting_session where id = p_session) = 'finance' then finmeet_parts_text(finmeet_agenda_parts(p_session))
    when (select kind from meeting_session where id = p_session) = 'council' then$q$);
select _finmeet_patch('session_card_text(uuid,text)', $q$  if p_kind = 'cfp' and m.kind = 'seminar' then return session_cfp_text(m.id);$q$,
  $q$  if p_kind = 'cfp' and m.kind = 'finance' then return finmeet_notice_text(m.id);
  elsif p_kind = 'cfp' and m.kind = 'seminar' then return session_cfp_text(m.id);$q$);
select _finmeet_patch('session_card_json(uuid,text)', $q$  if p_kind = 'cfp' and m.kind = 'seminar' then$q$,
  $q$  if p_kind = 'cfp' and m.kind = 'finance' then
    return finmeet_notice_card(m.id);
  elsif p_kind = 'cfp' and m.kind = 'seminar' then$q$);
select _finmeet_patch('session_card_send(uuid,text)', $q$when m.kind = 'council' then '#/council' end$q$, $q$when m.kind = 'council' then '#/council' when m.kind = 'finance' then '#/finmeet' end$q$);
select _finmeet_patch('session_card_send(uuid,text)', $q$when m.kind = 'council' then '查看联席会议' end$q$, $q$when m.kind = 'council' then '查看联席会议' when m.kind = 'finance' then '查看财务人事会议' end$q$);
select _finmeet_patch('session_send_cfp(uuid)', $q$if m.kind not in ('seminar','council') or$q$, $q$if m.kind not in ('seminar','council','finance') or$q$);
select _finmeet_patch('session_send_cfp(uuid)', $q$  if m.kind = 'council' then perform council_progress_remind(m.id); end if;$q$,
  $q$  if m.kind = 'council' then perform council_progress_remind(m.id); end if;
  -- 财务人事会议：同时提醒交办事项的负责人更新进度（0324）
  if m.kind = 'finance' then perform finmeet_owner_remind(m.id); end if;$q$);
select _finmeet_patch('session_notify_cancel(uuid,text)', $q$  elsif m.kind = 'lecture' and (session_soon(m.starts_at)$q$,
  $q$  elsif m.kind = 'finance' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(session_targets(m.id), format('财务人事会议取消：原定 %s（北京时间）的财务人事会议取消。%s会前提交的事项转到下次会议。', bj_at(m.starts_at), why), '#/finmeet', '查看财务人事会议');
  elsif m.kind = 'lecture' and (session_soon(m.starts_at)$q$);
select _finmeet_patch('session_notify_change(uuid,timestamp with time zone,timestamp with time zone)', $q$  if m.kind in ('seminar','council') then$q$, $q$  if m.kind in ('seminar','council','finance') then$q$);
select _finmeet_patch('session_notify_change(uuid,timestamp with time zone,timestamp with time zone)', $q$    else
      perform session_post(session_targets(m.id), format('联席会议时间更改：$q$,
  $q$    elsif m.kind = 'finance' then
      perform session_post(session_targets(m.id), format('财务人事会议时间更改：财务人事会议改为 %s（北京时间）召开，时长 %s 分钟。原定 %s。', bj_at(m.starts_at), m.minutes, bj_at(p_old_start)), '#/finmeet', '查看财务人事会议');
    else
      perform session_post(session_targets(m.id), format('联席会议时间更改：$q$);
-- 定时：72 小时通知；到点自动开会不指定开会人
select _finmeet_patch('meeting_schedule_tick()', $q$where s.kind in ('seminar','council') and s.status = 'scheduled' and s.cfp_sent_at is null$q$,
  $q$where s.kind in ('seminar','council','finance') and s.status = 'scheduled' and s.cfp_sent_at is null$q$);
select _finmeet_patch('meeting_schedule_tick()', $q$    who := coalesce(m.scheduled_by, (select updated_by from meeting_series where id = m.series_id),
      (select user_id from seminar_organizer where seminar = m.seminar and user_id is not null order by set_at, user_id limit 1),
      (select id from app_user where role = 'director' and active order by id limit 1));
    if who is null then continue; end if;$q$,
  $q$    who := case when m.kind = 'finance' then m.scheduled_by else coalesce(m.scheduled_by, (select updated_by from meeting_series where id = m.series_id),
      (select user_id from seminar_organizer where seminar = m.seminar and user_id is not null order by set_at, user_id limit 1),
      (select id from app_user where role = 'director' and active order by id limit 1)) end;
    if who is null and m.kind <> 'finance' then continue; end if;$q$);
-- 开会：签到通知附四部分议程；散会后私信散会小结
select _finmeet_patch('meeting_live_tick()', $q$ag := case when m.kind in ('seminar','council') then session_agenda_text(m.id) else '' end;$q$,
  $q$ag := case when m.kind in ('seminar','council','finance') then session_agenda_text(m.id) else '' end;$q$);
select _finmeet_patch('meeting_live_tick()', $q$'list', case when m.kind <> 'lecture' then jsonb_build_object('title', '今日议程', 'items', session_items(m.id)) end,$q$,
  $q$'list', case when m.kind not in ('lecture','finance') then jsonb_build_object('title', '今日议程', 'items', session_items(m.id)) end,
        'sections', case when m.kind = 'finance' then finmeet_sections(finmeet_agenda_parts(m.id)) end,$q$);
select _finmeet_patch('meeting_live_tick()', $q$  return k;
end$q$, $q$  -- 财务人事会议散会小结：散会后一段时间（留出会后记交办事项的时间）私信参会人（0324）
  for m in select s.* from meeting_session s join attend_event x on x.id = s.event_id
            where s.kind = 'finance' and s.status = 'done' and s.final_sent_at is null and x.ended_at is not null
              and app_now() >= x.ended_at + make_interval(mins => finmeet_param('finmeet_summary_minutes', 30)::int) for update of s loop
    perform session_post(session_targets(m.id), finmeet_summary_text(m.id), '#/finmeet', '查看财务人事会议');
    update meeting_session set final_sent_at = app_now() where id = m.id;
    k := k + 1;
  end loop;
  return k;
end$q$);
-- 签到得币：财务人事会议照其他会计到场签到
select _finmeet_patch('coin_task_tick()', $q$e.kind in ('seminar','lecture','council','training')$q$, $q$e.kind in ('seminar','lecture','council','training','finance')$q$);
select _finmeet_patch('coin_task_tick()', $q$e.kind in ('seminar','lecture','council')$q$, $q$e.kind in ('seminar','lecture','council','finance')$q$);
-- 每日卡片「今天的会」：财务人事会议只给参会人
select _finmeet_patch('daily_card_json(uuid,date)', $q$and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))$q$,
  $q$and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))
             and (m.kind <> 'finance' or finmeet_member(p_user))$q$);

-- ---------- 七、视图：财务人事会议只给参会人看 ----------
select _finmeet_patch_view('api.meeting_session', $q$WHERE app_role() IS NOT NULL AND held_on >=$q$, $q$WHERE app_role() IS NOT NULL AND (kind <> 'finance'::text OR finmeet_member(app_uid())) AND held_on >=$q$);
select _finmeet_patch_view('api.meeting', $q$WHERE app_role() IS NOT NULL$q$, $q$WHERE app_role() IS NOT NULL AND (kind <> 'finance'::text OR finmeet_member(app_uid()))$q$);
select _finmeet_patch_view('api.attend_event', $q$WHERE app_role() IS NOT NULL$q$, $q$WHERE app_role() IS NOT NULL AND (kind <> 'finance'::text OR finmeet_member(app_uid()))$q$);
select _finmeet_patch_view('api.calendar_mark', $q$ELSE '联席会议'::text$q$, $q$WHEN 'finance'::text THEN '财务人事会议'::text
            ELSE '联席会议'::text$q$);
select _finmeet_patch_view('api.calendar_mark', $q$WHERE app_role() IS NOT NULL AND$q$, $q$WHERE app_role() IS NOT NULL AND (kind <> 'finance'::text OR finmeet_member(app_uid())) AND$q$);
-- 任务：末尾加来源会议和进度
select _finmeet_patch_view('api.task', $q$    can_manage_task(t.*) AS can_manage
   FROM task t$q$, $q$    can_manage_task(t.*) AS can_manage,
    t.session_id,
    t.progress,
    t.progress_at
   FROM task t$q$);

-- 本人是否参会（边栏「中心 › 财务人事会议」按它显示）
create view api.finmeet_navigation as
  select finmeet_member(app_uid()) as member, finmeet_recorder() as recorder where app_uid() is not null;
grant select on api.finmeet_navigation to app_api;

-- 参会人名单（按角色算）
create view api.finmeet_roster as
  select u.id as user_id, u.name, finmeet_post_label(u.id) as post
  from app_user u where finmeet_member(u.id) and finmeet_member(app_uid());
grant select on api.finmeet_roster to app_api;

-- 各场财务人事会议（近 60 天以来的和以后的）：议程四部分
create view api.finmeet as
  select m.id, m.held_on, m.starts_at, m.minutes, m.status, m.event_id, m.cal_url as meet_url, m.note,
         m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int) as submit_until,
         (m.status = 'scheduled' and m.starts_at is not null and app_now() < m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int)) as can_submit,
         (finmeet_recorder() and m.status <> 'cancelled' and not (m.status = 'scheduled' and coalesce(m.starts_at, 'infinity') > app_now())) as can_record,
         finmeet_recorder() as can_run,
         m.cfp_sent_at is not null as notice_sent,
         case when m.status <> 'cancelled' then finmeet_agenda_parts(m.id) end as agenda_parts
  from meeting_session m
  where m.kind = 'finance' and m.held_on >= app_today() - 60 and finmeet_member(app_uid());
grant select on api.finmeet to app_api;

-- 交办事项：参会人看全部，负责人看自己的
create view api.finmeet_item as
  select t.id, t.session_id, s.held_on as session_on, t.title, t.detail, t.assignee as owner_id, u.name as owner_name, t.due_date, t.status,
         case when t.status = 'done' then 'done' when t.status = 'cancelled' then 'cancelled' when t.due_date < app_today() then 'overdue' else 'open' end as state,
         finmeet_item_line(t, app_today()) as line, t.progress, t.progress_at, t.close_note, t.closed_at, c.name as recorded_by_name, t.created_at,
         t.assignee = app_uid() as mine, (t.assignee = app_uid() or finmeet_recorder()) and t.status <> 'cancelled' as can_update
  from task t join meeting_session s on s.id = t.session_id left join app_user u on u.id = t.assignee left join app_user c on c.id = t.created_by
  where app_uid() is not null and (finmeet_member(app_uid()) or t.assignee = app_uid());
grant select on api.finmeet_item to app_api;

-- 会前提交的事项
create view api.finmeet_topic as
  select x.id, x.session_id, x.title, x.body, x.by_id, u.name as by_name, x.at, x.withdrawn_at,
         x.by_id = app_uid() as mine,
         x.by_id = app_uid() and x.withdrawn_at is null and m.status = 'scheduled'
           and app_now() < m.starts_at - make_interval(hours => finmeet_param('finmeet_submit_hours', 24)::int) as can_withdraw
  from finmeet_topic x join meeting_session m on m.id = x.session_id join app_user u on u.id = x.by_id
  where finmeet_member(app_uid());
grant select on api.finmeet_topic to app_api;

revoke execute on function finmeet_agenda_parts(uuid) from public;
grant execute on function finmeet_agenda_parts(uuid) to app_api;

drop function _finmeet_patch(text, text, text);
drop function _finmeet_patch_view(text, text, text);
