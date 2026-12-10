-- 0327 财务人事会议议程补缺（中心负责人 2026-12-10 问「核算没做完的怎么不上会」）
--   0324 的议程二、三、四部分漏了几条要财务岗、秘书岗、人事、中心负责人办的在途流程，这里补上。各函数照旧只读、只拼字。
--   一、二、财务 前面加年度预算：每个没决算的年度走到第几步（八步：01 方案 02 申档 03 评定 04 核算 05 申请 06 下达 07 执行 08 复盘，
--       与 web 的 yearAt 一致；评定完成（fixed）以后按实际进度细分：还有课题待核算是 04，都核算完成、还没报学校是 05，报了是 06）。
--       评定完成的年度另写核算进度（已提交、核算完成、待核算、最久等了几天、最久的几个课题；没放完的行、其中驳回待调整的行；
--       设备行资源计划没填的行），和申请、下达（报学校日期、API 充值行放满几季、已登记学校下达的项目、还要登记的项目、没挂卡等着的支出申请）。
--       待核算从「提交」和「评定完成」两者较晚的那天算起（评定完成之前本来不能核算）。
--   二、二、财务 后面加：预算待批（调剂、上限申请、驳回行的调整、核定数调整、季度复盘、经费卡预算变更）、资源申领（待财务岗批准、待分发）、
--       到期未结清的经费卡、学校账同步（最近一次导入明细账；超过 finmeet_sync_days 天标出来）。
--   三、三、人事 后面加：人事审批、到期提醒（合同、考勤等，14 天内到期和已过期的）、考核与加入（学期考核、身份考核、加入申请，
--       其中等中心负责人决定的）、平行投稿报备（待受理）。
--   四、四、决策与分工 自动列入加：待核算超过 finmeet_issue_days（默认 7）天的课题，逐个一条；学校账超过 finmeet_sync_days（默认 7）天没同步；
--       预算待批、资源申领待财务岗批准、劳务待确认、人事审批、等中心负责人决定的考核与加入、平行投稿报备待受理，超过 finmeet_wait_days（默认 7）天的；
--       已过期没办的到期提醒；到期超过 finmeet_settle_days（默认 14）天还没结清的经费卡。
--   五、finmeet_agenda_parts 取当前定义只换三处（没换上即报错），不动其他函数。

insert into path_param (key, value) values
  ('finmeet_issue_days', to_jsonb(7)),     -- 课题待核算超过几天自动列入待决定
  ('finmeet_sync_days', to_jsonb(7)),      -- 学校账超过几天没同步标出并自动列入
  ('finmeet_wait_days', to_jsonb(7)),      -- 预算待批、资源申领、劳务、人事审批、考核与加入、平行投稿报备超过几天自动列入
  ('finmeet_settle_days', to_jsonb(14))    -- 经费卡到期超过几天还没结清自动列入
on conflict (key) do nothing;

-- 北京时间某一刻到 p_today 过了几天
create function finmeet_age(p_at timestamptz, p_today date) returns int language sql immutable as $$ select p_today - finmeet_bj_day(p_at) $$;

-- ---------- 一、年度预算走到第几步 ----------
create function finmeet_budget_step(p_year int, p_today date) returns int language sql stable security definer set search_path = public as $$
  select case
    when y.stage = 'closed' then 8
    when y.stage = 'issued' then 7
    when y.stage = 'fixed' then case
      when exists (select 1 from project_budget b join project p on p.id = b.project_id
                   where b.year = y.year and b.status = 'submitted' and b.issued_at is null and p.layer = 'big') then 4
      when y.applied_on is null then 5 else 6 end
    when y.stage <> 'declare' then 2
    when y.plan_at is null then 1
    when exists (select 1 from tier_pick k where k.year = y.year and (k.decided_tier_id is not null or k.rejected)) or p_today > y.due_date then 3
    else 2 end
  from budget_year y where y.year = p_year
$$;
revoke execute on function finmeet_budget_step(int, date) from public;

create function finmeet_budget(p_today date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb := '[]'; y budget_year; st int; nm text[] := array['方案','申档','评定','核算','申请','下达','执行','复盘'];
  sapi numeric; ns int; ni int; nw int; ow int; lw text; nopen int; nrej int; neq int; nq int; napi int; nproj int; nreg int; ncl int; scl numeric; np int; nd int; ln text;
begin
  for y in select * from budget_year where stage <> 'closed' order by year desc loop
    st := finmeet_budget_step(y.year, p_today);
    if y.stage = 'fixed' then
      -- 核算：大课题（研究单元随所属课题）的预算
      select count(*), count(*) filter (where b.issued_at is not null), count(*) filter (where b.issued_at is null),
             max(finmeet_age(greatest(b.submitted_at, y.fixed_at), p_today)) filter (where b.issued_at is null)
        into ns, ni, nw, ow
      from project_budget b join project p on p.id = b.project_id where b.year = y.year and b.status = 'submitted' and p.layer = 'big';
      select string_agg(format('「%s」%s 天', text_flat(x.name, 20), x.d), '、' order by x.d desc, x.name) into lw
      from (select p.name, finmeet_age(greatest(b.submitted_at, y.fixed_at), p_today) d
            from project_budget b join project p on p.id = b.project_id
            where b.year = y.year and b.status = 'submitted' and p.layer = 'big' and b.issued_at is null
            order by 2 desc, p.name limit 3) x;
      -- 还挡着核算完成的行：核定数没放完的（算力行不逐行放，驳回了的照样挡），其中驳回待调整的
      select count(*) filter (where coalesce(v.fixed, 0) > v.allocated and (v.rejected_at is not null or not line_is_coin(v.id))),
             count(*) filter (where v.rejected_at is not null and coalesce(v.fixed, 0) > v.allocated),
             count(*) filter (where coalesce(v.fixed, 0) > 0 and not equipment_plan_ok(v.id))
        into nopen, nrej, neq
      from v_line v join project_budget b on b.year = v.year and b.project_id = v.project_id
      where v.year = y.year and b.issued_at is null;
      ln := concat_ws('；',
        format('已提交 %s 个课题，核算完成 %s 个，待核算 %s 个', ns, ni, nw) || case when nw > 0 then format('，最久 %s 天（%s）', ow, lw) else '' end,
        case when nopen > 0 then format('没放完 %s 行', nopen) || case when nrej > 0 then format('，其中驳回待调整 %s 行', nrej) else '' end end,
        case when neq > 0 then format('设备行资源计划没填 %s 行', neq) end);
      out := out || jsonb_build_object('key', 'budget', 'year', y.year,
        'line', format('%s 年度预算：第 %s 步 · %s。%s', y.year, lpad(st::text, 2, '0'), nm[st], ln));
      -- 申请、下达：报学校，API 充值行四季放满没有，已登记学校下达的项目和还要登记的项目，没挂卡等着的支出申请
      select count(*) filter (where q.placed >= q.due), sum(q.due) into napi, sapi from (
        select qq.q, coalesce((select sum(case qq.q when 1 then l.q1 when 2 then l.q2 when 3 then l.q3 else l.q4 end)
                               from project_budget_line l join project_budget b on b.id = l.budget_id
                               where b.year = y.year and b.status = 'submitted' and l.rejected_at is null and line_is_coin(l.id)), 0) due,
               coalesce((select sum(a.amount) from budget_api_place a where a.year = y.year and a.q = qq.q), 0) placed
        from generate_series(1, 4) qq(q)) q;
      nq := 4;
      select count(*) into nreg from budget_issue where year = y.year;
      select count(distinct x.fp) into nproj from (
        select a.fund_project_id fp from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
        where b.year = y.year and a.card_id is null and a.fund_project_id is not null
        union select fund_project_id from budget_api_place where year = y.year and card_id is null and fund_project_id is not null) x
      where not exists (select 1 from budget_issue i where i.year = y.year and i.fund_project_id = x.fp);
      select count(*), sum(r.amount) into ncl, scl from expense_request r
      where r.card_id is null and r.status in ('pending','committed') and r.budget_line_id in
        (select l.id from project_budget_line l join project_budget b on b.id = l.budget_id where b.year = y.year);
      out := out || jsonb_build_object('key', 'issue', 'year', y.year, 'line', format('%s 年度申请与下达：', y.year) || concat_ws('；',
        case when y.applied_on is null then '还没报学校' else format('%s 已报学校', to_char(y.applied_on, 'MM-DD')) end,
        case when sapi > 0 then format('API 充值行放满 %s / %s 季', napi, nq) end,
        format('学校下达已登记 %s 个项目', nreg) || case when nproj > 0 then format('，还有 %s 个项目待登记', nproj) else '' end,
        case when ncl > 0 then format('没挂卡、等登记学校下达的支出申请 %s 笔 %s', ncl, finmeet_yuan(scl)) end));
    elsif y.stage = 'issued' then
      out := out || jsonb_build_object('key', 'budget', 'year', y.year, 'line', format('%s 年度预算：第 07 步 · 执行（学校下达 %s 已登记）', y.year,
        coalesce(to_char(y.issued_at at time zone 'Asia/Shanghai', 'MM-DD'), '—')));
    elsif y.stage = 'declare' then
      select count(*), count(*) filter (where decided_tier_id is not null or rejected) into np, nd from tier_pick where year = y.year;
      out := out || jsonb_build_object('key', 'budget', 'year', y.year, 'line', format('%s 年度预算：第 %s 步 · %s', y.year, lpad(st::text, 2, '0'), nm[st])
        || case st when 1 then '，方案还没批准'
                   when 2 then format('，已申档 %s 个课题%s', np, coalesce('，' || to_char(y.due_date, 'MM-DD') || ' 截止', ''))
                   else format('，已评定 %s / %s 个课题', nd, np) end);
    else
      out := out || jsonb_build_object('key', 'budget', 'year', y.year, 'line', format('%s 年度预算：旧流程在办（预算编制页办理）', y.year));
    end if;
  end loop;
  if jsonb_array_length(out) = 0 then out := jsonb_build_array(jsonb_build_object('key', 'budget', 'line', '年度预算：无')); end if;
  return out;
end $$;
revoke execute on function finmeet_budget(date) from public;

-- ---------- 二、财务的其余在途 ----------
create function finmeet_finance_more(p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d1 date := finmeet_bj_day(p_to); out jsonb := '[]'; ln text; old int; syn timestamptz; sd int := finmeet_param('finmeet_sync_days', 7)::int;
  a int; b int; c int; d int; e int; f int; g int; h int; ns int; ls text;
begin
  -- 预算待批
  select count(*) filter (where k = 1), count(*) filter (where k = 2), count(*) filter (where k = 3), count(*) filter (where k = 4),
         count(*) filter (where k = 5), count(*) filter (where k = 6), max(finmeet_age(at, d1))
    into a, b, c, d, e, f, old
  from (select 1 k, created_at at from budget_shift where status = 'pending'
        union all select 2, created_at from cap_request where status = 'pending'
        union all select 3, submitted_at from budget_line_adjust where status = 'pending'
        union all select 4, requested_at from fixed_change where status = 'pending'
        union all select 5, submitted_at from period_report where status = 'pending'
        union all select 6, created_at from budget_change where status in ('pending','filed')) x;
  ln := concat_ws('、', case when a > 0 then format('调剂 %s 条', a) end, case when b > 0 then format('上限申请 %s 条', b) end,
    case when c > 0 then format('驳回行的调整 %s 条', c) end, case when d > 0 then format('核定数调整 %s 条', d) end,
    case when e > 0 then format('季度复盘 %s 份', e) end, case when f > 0 then format('经费卡预算变更 %s 条', f) end);
  out := out || jsonb_build_object('key', 'budget_wait', 'line', '预算待批：' || coalesce(nullif(ln, '') || format('，最久 %s 天', old), '无'));
  -- 资源申领：研究单元负责人批示后待财务岗批准；批准后待分发
  select count(*) filter (where status = 'reviewed'), max(finmeet_age(coalesce(reviewed_at, created_at), d1)) filter (where status = 'reviewed'),
         count(*) filter (where status = 'approved')
    into g, old, h from resource_request;
  ln := concat_ws('；', case when g > 0 then format('待财务岗批准 %s 条，最久 %s 天', g, old) end, case when h > 0 then format('待分发 %s 条', h) end);
  out := out || jsonb_build_object('key', 'resource', 'line', '资源申领：' || coalesce(nullif(ln, ''), '无'));
  -- 到期未结清的经费卡
  select count(*), string_agg(format('「%s」%s 到期', c.name, to_char(coalesce(c.settle_date, c.cutoff_date), 'MM-DD')), '、' order by coalesce(c.settle_date, c.cutoff_date), c.card_no)
    into ns, ls from fund_card c where c.status = 'active' and coalesce(c.settle_date, c.cutoff_date) < d1;
  out := out || jsonb_build_object('key', 'settle', 'line', '到期未结清的经费卡：' || case when ns = 0 then '无' else format('%s 张：%s', ns, ls) end);
  -- 学校账同步：在用的经费卡最近一次导入学校明细账
  select max(school_synced_at) into syn from fund_card where status = 'active';
  out := out || jsonb_build_object('key', 'sync', 'stale', syn is null or finmeet_age(syn, d1) > sd, 'line', '学校账同步：' || case
    when not exists (select 1 from fund_card where status = 'active') then '无在用的经费卡'
    when syn is null then '还没导入过学校明细账'
    when finmeet_age(syn, d1) > sd then format('最近一次 %s，已 %s 天没同步，余额和入账可能不准', to_char(syn at time zone 'Asia/Shanghai', 'MM-DD'), finmeet_age(syn, d1))
    else format('最近一次 %s（%s 天前）', to_char(syn at time zone 'Asia/Shanghai', 'MM-DD'), finmeet_age(syn, d1)) end);
  return out;
end $$;
revoke execute on function finmeet_finance_more(timestamptz, timestamptz) from public;

-- ---------- 三、人事的其余在途 ----------
create function finmeet_hr_label(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'application' then '面试与录用' when 'exit' then '离职' when 'onboarding' then '入职' when 'assessment' then '考核'
    when 'record' then '档案' when 'contract' then '合同到期' when 'attendance' then '考勤' when 'dual' then '双选' when 'project' then '项目' else p_kind end
$$;

create function finmeet_hr_more(p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d1 date := finmeet_bj_day(p_to); out jsonb := '[]'; ln text; n int; old int; nr int; lr text; no int;
  t1 int; t2 int; s1 int; s2 int; m1 int; m2 int;
begin
  -- 人事审批（入职、离职、录用等，等审批人的）
  select count(*), max(finmeet_age(created_at, d1)), string_agg(distinct finmeet_hr_label(object_kind), '、') into n, old, ln from hr_approval where state = 'pending';
  out := out || jsonb_build_object('key', 'hr_approval', 'line', '人事审批：' || case when n = 0 then '无' else format('待审批 %s 件（%s），最久 %s 天', n, ln, old) end);
  -- 到期提醒：14 天内到期的、已过期没办的
  select count(*) filter (where r.due_on >= d1), count(*) filter (where r.due_on < d1),
         string_agg(format('%s%s %s', p.name, finmeet_hr_label(r.kind), to_char(r.due_on, 'MM-DD')), '、' order by r.due_on, p.name)
    into nr, no, lr
  from hr_reminder r join person p on p.id = r.person_id where r.state = 'pending' and r.due_on <= d1 + 14;
  out := out || jsonb_build_object('key', 'hr_reminder', 'line', '到期提醒：' || case when nr + no = 0 then '无'
    else concat_ws('，', case when nr > 0 then format('14 天内到期 %s 项', nr) end, case when no > 0 then format('已过期没办 %s 项', no) end) || format('（%s）', lr) end);
  -- 考核与加入：在办的，其中等中心负责人决定的
  select count(*), count(*) filter (where status = 'leave_pending') into t1, t2 from term_review where status in ('open','voting','leave_pending');
  select count(*), count(*) filter (where status = 'recommended') into s1, s2 from assessment where status in ('applied','examining','recommended');
  select count(*), count(*) filter (where status = 'recommended') into m1, m2 from admission where status in ('pending','voting','recommended');
  ln := concat_ws('；', case when t1 > 0 then format('学期考核在办 %s 人', t1) || case when t2 > 0 then format('（待中心负责人决定 %s）', t2) else '' end end,
    case when s1 > 0 then format('身份考核在办 %s 人', s1) || case when s2 > 0 then format('（待认定 %s）', s2) else '' end end,
    case when m1 > 0 then format('加入申请在办 %s 人', m1) || case when m2 > 0 then format('（待决定接收 %s）', m2) else '' end end);
  out := out || jsonb_build_object('key', 'review', 'line', '考核与加入：' || coalesce(nullif(ln, ''), '无'));
  -- 平行投稿报备：待受理
  select count(*), max(finmeet_age(coalesce(submitted_at, created_at), d1)) into n, old from parallel_report where status = 'pending';
  out := out || jsonb_build_object('key', 'parallel', 'line', '平行投稿报备：' || case when n = 0 then '无' else format('待受理 %s 份，最久 %s 天', n, old) end);
  return out;
end $$;
revoke execute on function finmeet_hr_more(timestamptz, timestamptz) from public;

-- ---------- 四、自动列入的补充 ----------
create function finmeet_auto_more(p_today date) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.j order by x.k, x.o), '[]') from (
    -- 待核算超过阈值的课题，逐个一条
    select 1 k, lpad((9999 - finmeet_age(greatest(b.submitted_at, y.fixed_at), p_today))::text, 6, '0') || p.name o,
      jsonb_build_object('kind', 'auto', 'ref', 'issue', 'id', b.id, 'line',
        format('自动列入：课题「%s」%s 年度预算待核算 %s 天，未核算完成前不能支出', p.name, b.year, finmeet_age(greatest(b.submitted_at, y.fixed_at), p_today))) j
    from project_budget b join project p on p.id = b.project_id join budget_year y on y.year = b.year
    where y.stage = 'fixed' and b.status = 'submitted' and b.issued_at is null and p.layer = 'big'
      and finmeet_age(greatest(b.submitted_at, y.fixed_at), p_today) > finmeet_param('finmeet_issue_days', 7)
    union all
    -- 学校账太久没同步
    select 2, '', jsonb_build_object('kind', 'auto', 'ref', 'sync', 'line', case when s.at is null then '自动列入：学校明细账还没导入过，经费卡余额和入账都不准'
        else format('自动列入：学校账已 %s 天没同步（最近一次 %s），请导入学校明细账', finmeet_age(s.at, p_today), to_char(s.at at time zone 'Asia/Shanghai', 'MM-DD')) end)
    from (select max(school_synced_at) at from fund_card where status = 'active' having count(*) > 0) s
    where s.at is null or finmeet_age(s.at, p_today) > finmeet_param('finmeet_sync_days', 7)
    union all
    -- 预算待批
    select 3, w.at::text, jsonb_build_object('kind', 'auto', 'ref', w.ref, 'id', w.id, 'line', format('自动列入：%s待批 %s 天', w.what, finmeet_age(w.at, p_today)))
    from (select 'shift' ref, s.id, s.created_at at, format('课题「%s」预算调剂 %s ', p.name, finmeet_yuan(s.amount)) what
            from budget_shift s join project p on p.id = s.project_id where s.status = 'pending'
          union all select 'cap', c.id, c.created_at, format('课题「%s」上限申请 %s ', p.name, finmeet_yuan(c.amount))
            from cap_request c join project p on p.id = c.project_id where c.status = 'pending'
          union all select 'line_adjust', a.id, a.submitted_at, format('课题「%s」驳回行「%s」的调整', p.name, text_flat(l.purpose, 20))
            from budget_line_adjust a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id where a.status = 'pending'
          union all select 'fixed_change', f.id, f.requested_at, format('课题「%s」核定数调整 %s → %s ', p.name, finmeet_yuan(f.amount_from), finmeet_yuan(f.amount_to))
            from fixed_change f join project p on p.id = f.project_id where f.status = 'pending'
          union all select 'period_report', r.id, r.submitted_at, format('课题「%s」%s 年第 %s 季度复盘', p.name, r.year, r.quarter)
            from period_report r join project p on p.id = r.project_id where r.status = 'pending'
          union all select 'budget_change', c.id, c.created_at, format('经费卡「%s」预算变更（%s）', k.name, case c.status when 'filed' then '已报学校' else '待报学校' end)
            from budget_change c join fund_card k on k.id = c.card_id where c.status in ('pending','filed')) w
    where w.at is not null and finmeet_age(w.at, p_today) > finmeet_param('finmeet_wait_days', 7)
    union all
    -- 资源申领待财务岗批准
    select 4, coalesce(r.reviewed_at, r.created_at)::text, jsonb_build_object('kind', 'auto', 'ref', 'resource', 'id', r.id, 'line',
      format('自动列入：资源申领「%s」待财务岗批准 %s 天', text_flat(coalesce(r.purpose, '—'), 30), finmeet_age(coalesce(r.reviewed_at, r.created_at), p_today)))
    from resource_request r where r.status = 'reviewed' and finmeet_age(coalesce(r.reviewed_at, r.created_at), p_today) > finmeet_param('finmeet_wait_days', 7)
    union all
    -- 劳务待确认
    select 5, e.proposed_at::text, jsonb_build_object('kind', 'auto', 'ref', 'labor', 'id', e.id, 'line',
      format('自动列入：%s %s 月劳务 %s 待确认 %s 天', p.name, extract(month from e.month)::int, finmeet_yuan(e.amount), finmeet_age(e.proposed_at, p_today)))
    from labor_entry e join person p on p.id = e.person_id
    where e.status = 'pending' and e.proposed_at is not null and finmeet_age(e.proposed_at, p_today) > finmeet_param('finmeet_wait_days', 7)
    union all
    -- 经费卡到期很久还没结清
    select 6, coalesce(c.settle_date, c.cutoff_date)::text, jsonb_build_object('kind', 'auto', 'ref', 'settle', 'id', c.id, 'line',
      format('自动列入：经费卡「%s」%s 到期，已过 %s 天还没结清', c.name, to_char(coalesce(c.settle_date, c.cutoff_date), 'MM-DD'), p_today - coalesce(c.settle_date, c.cutoff_date)))
    from fund_card c where c.status = 'active' and p_today - coalesce(c.settle_date, c.cutoff_date) > finmeet_param('finmeet_settle_days', 14)
    union all
    -- 人事审批
    select 7, a.created_at::text, jsonb_build_object('kind', 'auto', 'ref', 'hr_approval', 'id', a.id, 'line',
      format('自动列入：%s审批待 %s 办理 %s 天', finmeet_hr_label(a.object_kind), coalesce(u.name, '—'), finmeet_age(a.created_at, p_today)))
    from hr_approval a left join app_user u on u.id = a.approver_id
    where a.state = 'pending' and finmeet_age(a.created_at, p_today) > finmeet_param('finmeet_wait_days', 7)
    union all
    -- 到期提醒已过期没办
    select 8, r.due_on::text, jsonb_build_object('kind', 'auto', 'ref', 'hr_reminder', 'id', r.id, 'line',
      format('自动列入：%s%s提醒 %s 到期，已过 %s 天没办', p.name, finmeet_hr_label(r.kind), to_char(r.due_on, 'MM-DD'), p_today - r.due_on))
    from hr_reminder r join person p on p.id = r.person_id where r.state = 'pending' and r.due_on < p_today
    union all
    -- 等中心负责人决定的考核与加入
    select 9, z.at::text, jsonb_build_object('kind', 'auto', 'ref', z.ref, 'id', z.id, 'line', format('自动列入：%s，等中心负责人决定 %s 天', z.what, finmeet_age(z.at, p_today)))
    from (select 'term_review' ref, t.id, coalesce(t.decided_at, t.created_at) at, format('%s 学期考核（%s）', p.name, t.term) what
            from term_review t join person p on p.id = t.person_id where t.status = 'leave_pending'
          union all select 'assessment', s.id, coalesce(s.decided_at, s.applied_at), format('%s 身份考核已推荐，待认定', p.name)
            from assessment s join person p on p.id = s.person_id where s.status = 'recommended'
          union all select 'admission', m.id, m.created_at, format('%s 加入申请已推荐，待决定接收', m.name)
            from admission m where m.status = 'recommended') z
    where z.at is not null and finmeet_age(z.at, p_today) > finmeet_param('finmeet_wait_days', 7)
    union all
    -- 平行投稿报备待受理
    select 10, coalesce(r.submitted_at, r.created_at)::text, jsonb_build_object('kind', 'auto', 'ref', 'parallel', 'id', r.id, 'line',
      format('自动列入：平行投稿报备「%s」待受理 %s 天', text_flat(r.project_name, 30), finmeet_age(coalesce(r.submitted_at, r.created_at), p_today)))
    from parallel_report r where r.status = 'pending' and finmeet_age(coalesce(r.submitted_at, r.created_at), p_today) > finmeet_param('finmeet_wait_days', 7)
  ) x
$$;
revoke execute on function finmeet_auto_more(date) from public;

-- ---------- 五、议程接上 ----------
do $mig$
declare d text; n int; r record;
begin
  d := pg_get_functiondef('public.finmeet_agenda_parts(uuid)'::regprocedure);
  for r in select * from (values
    ($a$'finance', finmeet_finance(b.from_at, b.to_at),$a$, $a$'finance', finmeet_budget(today) || finmeet_finance(b.from_at, b.to_at) || finmeet_finance_more(b.from_at, b.to_at),$a$),
    ($a$'hr', finmeet_hr(b.from_at, b.to_at),$a$, $a$'hr', finmeet_hr(b.from_at, b.to_at) || finmeet_hr_more(b.from_at, b.to_at),$a$),
    ($a$'decide', finmeet_auto(today)$a$, $a$'decide', finmeet_auto(today) || finmeet_auto_more(today)$a$)) v(a, b) loop
    n := (length(d) - length(replace(d, r.a, ''))) / length(r.a);
    if n <> 1 then raise exception '0327：finmeet_agenda_parts 里「%」出现 % 次', r.a, n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $mig$;
