-- 统一待办（计划 1-3，主线 g）：首页、每日卡片、MCP 都从 my_todo_all 取
-- 一、原来首页 Home.tsx 在页面里现算的约 20 类待办，搬进库里：todo_src_t1_home（按本人身份读同样的 api 视图，判断与原来一致）
--     其中资源「待批准」改按 resource.approve、「待分发」改按 resource.grant（与办理函数同一权限点；原来按 petty.settle，资源岗看不到）
-- 二、原来只在每日卡片里数的六类（会外表决、待附议、报告申请、待记入的质疑、学期考核意见、任务），改成逐条的待办：todo_src_t1_daily
-- 三、补上漏掉的等人办的状态：todo_src_t1_wait（劳务待确认、成果待核对、驳回行待调整、驳回行调整待审、核定数调整待执行、
--     预算变更待确认 / 待批复、接收 / 退组 / 免岗待中心负责人决定、助理逾期议题、新面孔待人事确认、反馈待回复、
--     研究单元 API key 待更换、集群开户申请、研究单元意向、组内宣传待审批）
-- 四、todo_kind：每类待办的标签、色调、按钮字和排序；api.my_todo = my_todo_all 里本人的，带上这些
-- 五、daily_card_json 的「待我办理」改读同一来源（按类计数）

create table if not exists todo_kind (
  kind  text primary key,
  tag   text not null,
  tone  text not null default 'warn' check (tone in ('pri', 'warn', 'bad', 'ok')),
  go    text not null default '办理',
  sort  int not null default 100,
  daily text                      -- 每日卡片里的写法，{n} 换成条数；空的不上卡片
);
select seal('todo_kind');

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('task',              '任务',           'pri',  '办理', 10, '派给本人的任务 {n} 项'),
  ('budget_returned',   '预算已退回',     'bad',  '修改', 20, '年度预算被退回 {n} 个课题'),
  ('budget_declare',    '待申报',         'warn', '填报', 21, '年度预算待申报 {n} 个课题'),
  ('budget_progress',   '年度预算',       'pri',  '查看进度', 22, null),
  ('budget_issue_wait', '待核算',         'warn', '核算', 23, '课题预算待核算 {n} 个'),
  ('year_approve',      '待审批',         'warn', '审批', 24, '年度预算待审批'),
  ('year_summary',      '年度预算',       'pri',  '汇总', 25, null),
  ('year_apply',        '待报学校',       'warn', '登记', 26, '年度预算待报学校'),
  ('year_reply',        '待学校批复',     'pri',  '录入', 27, null),
  ('year_confirm',      '待确认',         'warn', '确认', 28, '年度总预算待确认'),
  ('year_fix',          '待核定',         'warn', '核定', 29, '年度核定数待填写'),
  ('req_confirm',       '待确认',         'warn', '确认', 30, '支出申请待确认 {n} 笔'),
  ('req_over',          '超预算待批',     'bad',  '审批', 31, '超预算支出待审批 {n} 笔'),
  ('req_approve',       '待审批',         'warn', '审批', 32, '支出申请待审批 {n} 笔'),
  ('cap_request',       '上限调整',       'warn', '审批', 33, '上限调整待审批 {n} 项'),
  ('budget_shift',      '预算调剂',       'warn', '审批', 34, '预算调剂待审批 {n} 项'),
  ('req_check',         '待核对',         'warn', '核对', 35, '支出申请待核对 {n} 笔'),
  ('req_submit',        '待提交学校',     'warn', '提交', 36, '已核对的申请待提交学校 {n} 笔'),
  ('req_buying',        '采购中',         'pri',  '推进', 37, null),
  ('req_writeback',     '待回写',         'pri',  '回写', 38, null),
  ('req_returned',      '已退回',         'bad',  '处理', 39, '学校退回的单据 {n} 笔'),
  ('req_mine_returned', '已退回',         'bad',  '查看', 40, null),
  ('fund_event',        '待办',           'warn', '处理', 41, '到账认领或借票核销 {n} 笔'),
  ('petty_approve',     '待审批',         'warn', '审批', 42, '备用金待审批 {n} 笔'),
  ('petty_settle',      '待核销',         'pri',  '核销', 43, '备用金待核销 {n} 笔'),
  ('res_review',        '待批示',         'warn', '批示', 44, '资源申请待批示 {n} 笔'),
  ('res_approve',       '资源待批准',     'warn', '审批', 45, '资源申请待批准 {n} 笔'),
  ('res_fulfil',        '资源待分发',     'warn', '分发', 46, '资源申请待分发 {n} 笔'),
  ('unit_ok',           '待课题负责人同意', 'warn', '办理', 47, '研究单元申请待同意 {n} 份'),
  ('unit_check',        '待核对',         'warn', '核对', 48, '研究单元申请待核对 {n} 份'),
  ('unit_back',         '已退回',         'bad',  '查看', 49, '研究单元申请被退回 {n} 份'),
  ('arr_claim',         'ARR 担保',       'warn', '答复', 50, 'ARR 担保待答复 {n} 项'),
  ('parallel_accept',   '平行投稿报备',   'warn', '受理', 51, '平行投稿报备待受理 {n} 条'),
  ('parallel_back',     '报备已退回',     'bad',  '修改', 52, '平行投稿报备被退回 {n} 条'),
  ('biweekly_open',     '双周表',         'warn', '登记', 53, null),
  ('biweekly_late',     '双周表',         'bad',  '查看', 54, null),
  ('card_over',         '超支',           'bad',  '查看', 60, null),
  ('card_node_due',     '未达标',         'bad',  '查看', 61, null),
  ('card_node',         '预计不达标',     'warn', '查看', 62, null),
  ('card_risk',         '执行预警',       'bad',  '查看', 63, null),
  ('card_cutoff',       '临近截止',       'warn', '查看', 64, null),
  ('motion_vote',       '待表决',         'warn', '表决', 70, '待表决（会外）{n} 项'),
  ('motion_second',     '待附议',         'pri',  '查看', 71, '待附议 {n} 项'),
  ('pitch_accept',      '报告申请',       'warn', '决定', 72, '待决定接收的报告申请 {n} 份'),
  ('query_draft',       '待记入的质疑',   'warn', '记入', 73, '待记入的质疑 {n} 条'),
  ('term_review',       '学期考核',       'warn', '出具意见', 74, '学期考核待出具意见 {n} 份'),
  ('labor_confirm',     '劳务待确认',     'warn', '确认', 80, '劳务待确认 {n} 笔'),
  ('outcome_check',     '成果待核对',     'warn', '核对', 81, '成果待核对 {n} 项'),
  ('line_rejected',     '驳回待调整',     'bad',  '调整', 82, '被驳回的预算行待调整 {n} 行'),
  ('line_adjust',       '调整待审',       'warn', '审核', 83, '驳回行的调整待审 {n} 项'),
  ('fixed_change',      '调整待执行',     'warn', '执行', 84, '核定数调整待执行 {n} 项'),
  ('change_confirm',    '变更待确认',     'warn', '确认', 85, '预算变更待确认 {n} 项'),
  ('change_record',     '变更待批复',     'pri',  '登记', 86, '预算变更待登记批复 {n} 项'),
  ('director_decide',   '待决定',         'warn', '决定', 87, '待中心负责人决定 {n} 项'),
  ('assist_overdue',    '议题逾期',       'bad',  '查看', 88, '逾期议题 {n} 个'),
  ('person_pending',    '待人事确认',     'warn', '确认', 89, '新面孔待人事确认 {n} 人'),
  ('feedback_reply',    '反馈待回复',     'warn', '回复', 90, '反馈待回复 {n} 条'),
  ('unit_key_due',      'key 待更换',     'warn', '更换', 91, '研究单元 API key 待更换 {n} 个'),
  ('cluster_request',   '集群开户',       'warn', '查看', 92, '集群开户申请待办 {n} 个'),
  ('recruit_interest',  '意向',           'pri',  '查看', 93, '研究单元收到的意向 {n} 条'),
  ('promotion_review',  '宣传待审',       'warn', '审批', 94, '组内宣传待审批 {n} 项')
on conflict (kind) do update set tag = excluded.tag, tone = excluded.tone, go = excluded.go, sort = excluded.sort, daily = excluded.daily;

-- 集群开户申请：同步程序一般几分钟内就办了，超过这么多小时还开着的才进待办
insert into path_param (key, value) values ('todo_cluster_wait_hours', '24'), ('todo_card_cutoff_days', '30') on conflict (key) do nothing;

-- 经费卡执行预警（与 web/src/pages/Overview.tsx 的 cardRisk 同一算法）：到期回收的卡，执行落后时间进度 20% 以上，或 60 天内截止且预计结余超过一成
create or replace function card_risk_bad(p_cur numeric, p_actual numeric, p_commit numeric, p_start date, p_cutoff date, p_end_rule text, p_today date)
returns table(bad boolean, time_pct int, exec_pct int, left_amt numeric)
language sql immutable as $$
  with a as (
    select coalesce(p_cur, 0) cur, coalesce(p_actual, 0) act, coalesce(p_commit, 0) com,
           case when p_cutoff > p_start then least(1.0, greatest(0.0, (p_today - p_start)::numeric / (p_cutoff - p_start))) else 1.0 end tm,
           greatest(0, p_cutoff - p_today) dl),
  b as (select *, case when cur > 0 then act / cur else 0 end ex,
                  least(cur, greatest(act + com, case when tm > 0 then act / tm else act end)) fc from a),
  c as (select *, greatest(0, cur - fc) lf from b)
  select not (cur <= 0 or lf < 1) and coalesce(p_end_rule, '') <> 'carry' and ((tm - ex) > 0.2 or (dl <= 60 and lf / cur > 0.1)),
         round(tm * 100)::int, round(ex * 100)::int, lf
  from c
$$;

create or replace function todo_money(p numeric) returns text language sql immutable as $$
  select to_char(coalesce(p, 0), 'FM999,999,999,990.00')
$$;

-- ---------- 一、原首页的待办：以本人身份读 api 视图 ----------
-- 本函数在事务内临时把 app.uid 换成 p_user，读完复原；只给待办视图用，不对外开放
create or replace function todo_t1_home(p_user uuid)
returns table(kind text, obj_kind text, obj_id uuid, title text, link text, since timestamptz, due date)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare old text := current_setting('app.uid', true); staff boolean; cards boolean; now_ date;
begin
  if p_user is null then return; end if;
  -- 只算本人的；没有登录身份的（定时任务）和中心负责人（预览每日卡片）可以算别人的
  if old is not null and old <> '' and old <> p_user::text and app_role() is distinct from 'director' then return; end if;
  perform set_config('app.uid', p_user::text, true);
  begin
    now_ := app_today();
    staff := has_perm('read.finance');
    cards := staff or exists (select 1 from rbac_grant g join rbac_role_perm rp on rp.role_id = g.role_id
                              where g.user_id = p_user and rp.perm = 'card.read' and g.revoked_at is null
                                and g.from_date <= now_ and (g.to_date is null or g.to_date >= now_));
    -- 年度预算：课题负责人的待申报 / 已退回
    return query
      select case when b.status = 'returned' then 'budget_returned' else 'budget_declare' end, 'topic', p.id,
             case when b.status = 'returned' then format('%s 的 %s 年度预算被财务岗退回：%s', p.name, y.year, coalesce(b.return_note, ''))
                  else format('%s 的 %s 年度预算尚未提交，%s 截止', p.name, y.year, y.due_date) end,
             format('#/topic/%s/budget/%s', p.id, y.year), y.created_at, y.due_date
      from budget_year y join api.project p on p.active and p.layer <> 'paper' and p.owner_id = p_user
      left join project_budget b on b.year = y.year and b.project_id = p.id
      where y.stage = 'declare' and b.status is distinct from 'submitted';
    if has_perm('budget.compile') and not has_perm('budget.approve') then
      return query
        select 'budget_progress', 'budget_year', null::uuid,
               format('%s 年度预算申报 %s 截止，%s / %s 个课题（含公共开支）已提交', y.year, y.due_date,
                      (select count(*) from project p join project_budget b on b.project_id = p.id and b.year = y.year and b.status = 'submitted' where p.active and p.layer <> 'paper'),
                      (select count(*) from project p where p.active and p.layer <> 'paper')),
               format('#/budget-year/%s/02', y.year), y.created_at, y.due_date
        from budget_year y where y.stage = 'declare';
    end if;
    if has_perm('budget.issue') then
      return query
        select 'budget_issue_wait', 'project_budget', b.id, format('%s 的 %s 年度预算已提交，待核算', p.name, y.year),
               case when staff then format('#/budget-year/%s/04', y.year) else format('#/topic/mine/budget/%s', y.year) end, b.submitted_at, null::date
        from budget_year y join project_budget b on b.year = y.year and b.status = 'submitted' and b.issued_at is null
        join project p on p.id = b.project_id
        where y.stage in ('fixed', 'issued');
    end if;
    return query
      select x.k, 'budget_year', null::uuid, x.t, case when staff then format('#/budget-year/%s', y.year) else format('#/topic/mine/budget/%s', y.year) end, y.created_at, null::date
      from budget_year y
      cross join lateral (select todo_money(sum(l.applied)) ap, todo_money(sum(l.fixed)) fx from project_budget_line l join project_budget b on b.id = l.budget_id where b.year = y.year) s
      cross join lateral (values
        (case when y.stage = 'summary' and has_perm('budget.approve') then 'year_approve' end, format('%s 年度预算申请数合计 %s，待审批后报学校', y.year, s.ap)),
        (case when y.stage = 'summary' and not has_perm('budget.approve') and has_perm('budget.compile') then 'year_summary' end, format('%s 年度预算汇总中，申请数合计 %s，调整后提请中心负责人批准', y.year, s.ap)),
        (case when y.stage = 'approved' and has_perm('budget.compile') and not has_perm('budget.approve') then 'year_apply' end, format('%s 年度预算申请数已批准，报学校后登记报送日期', y.year)),
        (case when y.stage = 'applied' and has_perm('budget.compile') and not has_perm('budget.approve') then 'year_reply' end, format('%s 年度预算已于 %s 报学校，批复后录入批复数', y.year, y.applied_on)),
        (case when y.stage = 'granted' and has_perm('budget.approve') then 'year_confirm' end, format('%s 年度学校已批复，各研究单元核定数合计 %s，待确认年度总预算', y.year, s.fx)),
        (case when y.stage = 'granted' and not has_perm('budget.approve') and has_perm('budget.compile') then 'year_fix' end, format('%s 年度学校已批复，按联席会议决定填写各研究单元核定数', y.year))
      ) x(k, t)
      where x.k is not null;
    -- 支出申请
    return query
      select x.k, 'expense', r.id,
             format('%s · %s %s%s', r.title, coalesce(r.project_name, ''), todo_money(case when r.status = 'posted' then coalesce(r.posted_amount, r.amount) else r.amount end),
                    case x.k when 'req_confirm' then '，属本人负责的研究单元，待确认' when 'req_over' then '，超出预算行，待审批' when 'req_approve' then '，待审批'
                             when 'req_check' then '，研究单元负责人已确认，待核对' when 'req_submit' then '，已核对，待提交单据至学校'
                             when 'req_buying' then '，采购尚未进入验收' when 'req_writeback' then '，单据在学校审核，入账后回写'
                             when 'req_returned' then '，学校退回，变更经费卡或释放' else '，学校退回，财务岗处理中' end),
             case x.k when 'req_submit' then '#/requests/committed' when 'req_buying' then '#/school/procure' when 'req_writeback' then '#/school'
                      when 'req_returned' then '#/requests/returned' when 'req_mine_returned' then '#/requests/returned' else '#/requests/mine' end,
             r.created_at, r.eta_date
      from api.request_live r
      cross join lateral (select r.path is not null and r.stage is not null and r.stages is not null and r.stage < r.stages as buying) bb
      cross join lateral (values
        (case when r.status = 'pending' and r.can_confirm then 'req_confirm' end),
        (case when r.status = 'pending' and has_perm('request.approve') and r.step = 'director' and coalesce(r.over_amount, 0) > 0 then 'req_over' end),
        (case when r.status = 'pending' and has_perm('request.approve') and (r.step is null or (r.step = 'director' and not coalesce(r.over_amount, 0) > 0)) then 'req_approve' end),
        (case when r.status = 'pending' and has_perm('request.process') and r.step = 'check' then 'req_check' end),
        (case when r.status = 'committed' and has_perm('request.process') and not bb.buying then 'req_submit' end),
        (case when r.status = 'committed' and has_perm('request.process') and bb.buying then 'req_buying' end),
        (case when r.status = 'at_school' and has_perm('request.process') then 'req_writeback' end),
        (case when r.status = 'returned' and (has_perm('request.process') or has_perm('request.adjust')) then 'req_returned' end),
        (case when r.status = 'returned' and r.requested_by = p_user and not (has_perm('request.process') or has_perm('request.adjust')) then 'req_mine_returned' end)
      ) x(k)
      where x.k is not null;
    if has_perm('budget.approve') then
      return query
        select 'cap_request', 'cap_request', c.id, format('%s 申请将 %s 年上限由 %s 调整为 %s', c.project_name, c.year, todo_money(c.cap), todo_money(c.amount)),
               format('#/budget-year/%s/07', c.year), c.created_at, null::date
        from api.cap_request c where c.status = 'pending';
      return query
        select 'budget_shift', 'budget_shift', s.id, format('%s 申请由「%s」调剂 %s 至「%s」，全年累计超过年度预算的 10%%', s.project_name, s.from_purpose, todo_money(s.amount), s.to_purpose),
               format('#/budget-year/%s/07', s.year), s.created_at, null::date
        from api.budget_shift s where s.status = 'pending';
    end if;
    if has_perm('card.fund') then
      return query
        select 'fund_event', 'fund_card', e.card_id, format('%s %s：%s', e.event_date, todo_money(e.amount), coalesce(nullif(e.todo, ''), '到账认领或借票核销未办理')),
               '#/school', e.created_at, e.event_date
        from api.fund_event e where not e.done;
    end if;
    -- 备用金、资源申领
    return query
      select x.k, 'petty_cash', c.id, format('%s · %s %s', c.requester_name, c.purpose, todo_money(c.amount)), '#/requests/petty', c.created_at, null::date
      from api.petty_cash c
      cross join lateral (values (case when c.status = 'pending' and has_perm('petty.approve') then 'petty_approve' end),
                                 (case when c.status = 'approved' and has_perm('petty.settle') then 'petty_settle' end)) x(k)
      where x.k is not null;
    return query
      select x.k, 'resource_request', q.id, format('%s · %s %s %s', q.requester_name, coalesce(q.resource_name, q.purpose, '资源'), trim_scale(q.amount), coalesce(q.unit, '')),
             case when x.k = 'res_review' then '#/resource' else '#/resource/pool' end, q.created_at, null::date
      from api.resource_request q
      cross join lateral (values (case when q.status = 'reviewed' and has_perm('resource.approve') then 'res_approve' end),
                                 (case when q.status = 'approved' and has_perm('resource.grant') then 'res_fulfil' end),
                                 (case when q.status = 'pending' and q.my_project and q.requested_by <> p_user then 'res_review' end)) x(k)
      where x.k is not null;
    -- 研究单元申请、ARR 担保、平行投稿报备
    return query
      select x.k, 'unit', u.id,
             case x.k when 'unit_ok' then format('研究单元申请「%s」挂在本人负责的课题「%s」之下，待课题负责人同意', u.name, u.parent_name)
                      when 'unit_check' then format('研究单元申请「%s」，待按联席会议纪要核对', u.name)
                      else format('研究单元申请「%s」已退回，待修改后重新提交：%s', u.name, u.return_note) end,
             '#/research/apply/' || u.id, u.applied_at, null::date
      from api.unit_apply u
      cross join lateral (values (case when u.can_ok and u.proposed and u.return_note is null and u.parent_ok_at is null then 'unit_ok' end),
                                 (case when u.proposed and u.return_note is null and u.parent_ok_at is not null and has_perm('budget.evaluate') then 'unit_check' end),
                                 (case when u.mine and u.proposed and u.return_note is not null then 'unit_back' end)) x(k)
      where x.k is not null;
    return query
      select 'arr_claim', 'unit', c.project_id, format('%s 请本人为研究单元「%s」在「%s」一轮担保，待答复', coalesce(c.asked_by_name, ''), c.unit_name, c.cycle),
             '#/unit/' || c.project_id, c.asked_at, null::date
      from api.arr_claim c where c.can_answer;
    return query
      select case when r.can_accept then 'parallel_accept' else 'parallel_back' end, 'parallel_report', r.id,
             case when r.can_accept then format('第 %s 号平行投稿报备（%s · %s）待受理', r.seq, r.user_name, coalesce(r.project_name, ''))
                  else format('第 %s 号平行投稿报备被退回，按退回原因补充后重新提交', r.seq) end,
             '#/parallel-report', coalesce(r.submitted_at, r.created_at), null::date
      from api.parallel_report r where r.can_accept or (r.mine and r.status = 'returned');
    -- 双周表：登记日当天未登记的；过了登记日未登记的提示逾期和下一个登记日
    return query
      select case when s.open then 'biweekly_open' else 'biweekly_late' end, 'unit', s.project_id,
             case when s.open then format('今天是登记日：%s 的双周表请在今天 24:00（北京时间）前登记，过期不补登', s.unit_name)
                  else format('%s 本期（%s 至 %s）的双周表没有在登记日 %s 24:00（北京时间）前登记，已逾期%s；下一个登记日 %s', s.unit_name, s.period_start, s.period_end,
                              to_char(s.period_start, 'MM-DD'),
                              case when s.missed >= 2 then format('，已连续 %s 期，转为停滞，负责人须到联席会议说明', s.missed) else '，由联席会议优先过问' end, s.register_day) end,
             format('#/unit/%s/biweekly', s.project_id), s.period_start::timestamptz, case when s.open then s.period_start end
      from api.biweekly_status s where s.can_fill and not s.filled;
    -- 经费卡风险：能看经费卡的人
    if cards then
      return query
        select 'card_over', 'fund_card', c.card_id, format('%s %s 年经费卡可用为 %s', c.name, c.year, todo_money(c.avail)), '#/card/' || c.card_id, null::timestamptz, null::date
        from api.card c where c.status = 'active' and c.avail < 0;
      return query
        select case when n.node_date < now_ then 'card_node_due' else 'card_node' end, 'fund_card', n.card_id,
               format('%s：%s 节点要求 %s，预测 %s，差额 %s', c.name, n.node_date, todo_money(n.need), todo_money(n.forecast), todo_money(n.need - n.forecast)),
               '#/card/' || n.card_id, null::timestamptz, n.node_date
        from api.node n join api.card c on c.card_id = n.card_id and c.status = 'active'
        where coalesce(n.need, 0) - coalesce(n.forecast, 0) > 0;
      return query
        select 'card_risk', 'fund_card', c.card_id,
               format('%s %s 年经费卡：时间进度 %s%%，执行 %s%%，预计至截止日结余 %s（%s）', c.name, c.year, k.time_pct, k.exec_pct, todo_money(k.left_amt),
                      case c.end_rule when 'carry' then '可结转' when 'recall' then '到期回收' else coalesce(c.end_rule, '') end),
               '#/card/' || c.card_id, null::timestamptz, c.cutoff_date
        from api.card c cross join lateral card_risk_bad(c.cur, c.actual, c.commit, c.start_date, c.cutoff_date, c.end_rule, now_) k
        where c.status = 'active' and k.bad;
      return query
        select 'card_cutoff', 'fund_card', c.card_id, format('%s %s 年经费卡单据截止 %s，尚有可用 %s', c.name, c.year, c.cutoff_date, todo_money(c.avail)),
               '#/card/' || c.card_id, null::timestamptz, c.cutoff_date
        from api.card c where c.status = 'active' and c.cutoff_date >= now_ and c.cutoff_date - now_ <= pp_int('todo_card_cutoff_days', 30);
    end if;
  exception when others then
    perform set_config('app.uid', coalesce(old, ''), true);
    raise;
  end;
  perform set_config('app.uid', coalesce(old, ''), true);
end $$;
revoke all on function todo_t1_home(uuid) from public;

create or replace view todo_src_t1_home as
  select u.id as user_id, t.kind, t.obj_kind, t.obj_id, t.title, t.link, t.since, t.due
  from app_user u cross join lateral todo_t1_home(u.id) t
  where u.active;

-- ---------- 二、原每日卡片里数的几类，逐条列出 ----------
create or replace view todo_src_t1_daily as
  -- 派给本人的任务
  select t.assignee as user_id, 'task'::text as kind, 'task'::text as obj_kind, t.id as obj_id,
         t.title || case when (select count(*) from task_step s where s.task_id = t.id) > 0
                         then format('，%s / %s 步', (select count(*) from task_step s where s.task_id = t.id and s.done), (select count(*) from task_step s where s.task_id = t.id)) else '' end
           || case when t.created_by <> t.assignee then format(' · %s 指派', (select name from app_user where id = t.created_by)) else '' end as title,
         '#/tasks/' || t.id as link, t.created_at as since, t.due_date as due
  from task t join app_user u on u.id = t.assignee and u.active
  where t.status = 'open'
  union all
  -- 会外表决待投票
  select u.id, 'motion_vote', 'motion', m.id, format('第 %s 号议题「%s」会外表决中，待投票', m.seq, m.title), '#/motion/' || m.id, coalesce(m.vote_open_at, m.created_at),
         (m.vote_until at time zone 'Asia/Shanghai')::date
  from motion m join app_user u on u.active
  where m.status = 'voting' and m.online and motion_can_vote(m.id, u.id)
    and not exists (select 1 from motion_vote v where v.motion_id = m.id and v.round = m.round and v.user_id = u.id)
  union all
  -- 议题待附议
  select u.id, 'motion_second', 'motion', m.id, format('第 %s 号议题「%s」待附议', m.seq, m.title), '#/motion/' || m.id, m.created_at, null::date
  from motion m join app_user u on u.active
  where m.status = 'proposed' and m.proposer_id <> u.id and council_voter(u.id) and not (u.id = any(m.subjects))
  union all
  -- 报告申请待组织者决定接收
  select o.user_id, 'pitch_accept', 'snapshot_pitch', x.id, format('%s 的报告申请待决定接收', coalesce((select name from project where id = sn.project_id), '研究单元')),
         '#/iterate', sn.submitted_at, null::date
  from snapshot_pitch x join snapshot sn on sn.id = x.snapshot_id join seminar_organizer o on o.seminar = x.seminar
  join app_user u on u.id = o.user_id and u.active
  where x.status = 'pending' and coalesce(x.target_period, sn.period_start) >= token_period(app_today())
  union all
  -- 逐字稿提取的质疑草稿待记入
  select o.user_id, 'query_draft', 'query_draft', d.id, format('质疑草稿待记入：%s', left(d.body, 40)), '#/iterate', d.created_at, null::date
  from query_draft d join snapshot_pitch x on x.id = d.pitch_id join seminar_organizer o on o.seminar = x.seminar
  join app_user u on u.id = o.user_id and u.active
  where d.status = 'pending'
  union all
  -- 学期考核待出具意见
  select t.user_id, 'term_review', 'term_review', r.id, format('%s 学期考核：%s，待出具意见', r.term, coalesce((select name from person where id = r.person_id), '')), '#/members', r.created_at, null::date
  from term_reviewer t join term_review r on r.id = t.review_id join app_user u on u.id = t.user_id and u.active
  where t.signed_at is null and r.status = 'open';

-- ---------- 三、漏掉的等人办的状态 ----------
-- 有某个全局权限点的在用账号
create or replace view todo_perm_user as
  select u.id as user_id, p.perm from app_user u cross join lateral user_global_perms(u.id) p(perm) where u.active;

create or replace view todo_src_t1_wait as
  -- 劳务提报待财务岗确认（decide_labor：salary.manage）
  select pu.user_id, 'labor_confirm'::text as kind, 'labor_entry'::text as obj_kind, e.id as obj_id,
         format('%s %s 劳务 %s 待确认', coalesce(pr.name, ''), to_char(e.month, 'YYYY-MM'), todo_money(e.amount)) as title,
         '#/staff/salary'::text as link, e.proposed_at as since, null::date as due
  from labor_entry e left join person pr on pr.id = e.person_id join todo_perm_user pu on pu.perm = 'salary.manage'
  where e.status = 'pending'
  union all
  -- 成果待核对（check_outcome：budget.evaluate）
  select pu.user_id, 'outcome_check', 'outcome', o.id, format('%s 提交的 %s 级成果待核对', coalesce((select name from project where id = o.project_id), '研究单元'), o.level),
         '#/outcome', o.submitted_at, null::date
  from outcome o join todo_perm_user pu on pu.perm = 'budget.evaluate'
  where o.checked_at is null
  union all
  -- 核算阶段驳回的预算行，待课题负责人调整（submit_line_adjust：line_adjuster）
  select u.id, 'line_rejected', 'budget_line', l.id, format('%s 的预算行「%s」被驳回，待调整：%s', p.name, l.purpose, coalesce(l.reject_note, '')),
         format('#/topic/%s/budget/%s', p.id, b.year), l.rejected_at, null::date
  from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id
  join budget_year y on y.year = b.year and y.stage = 'fixed'
  join app_user u on u.active and line_adjuster(l.id, u.id)
  where l.rejected_at is not null and not exists (select 1 from budget_line_adjust a where a.line_id = l.id and a.status = 'pending')
  union all
  -- 驳回行的调整待审（decide_line_adjust：budget.issue）
  select pu.user_id, 'line_adjust', 'budget_line', a.line_id, format('%s 提交的驳回行调整「%s」待审', coalesce((select name from app_user where id = a.submitted_by), ''), a.purpose),
         format('#/budget-year/%s/04', b.year), a.submitted_at, null::date
  from budget_line_adjust a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
  join todo_perm_user pu on pu.perm = 'budget.issue'
  where a.status = 'pending'
  union all
  -- 核定数调整决议已生效，待中心负责人执行（execute_fixed_change）
  select u.id, 'fixed_change', 'fixed_change', c.id, format('%s %s 年核定数由 %s 调整为 %s，决议已生效，待执行', p.name, c.year, todo_money(c.amount_from), todo_money(c.amount_to)),
         '#/council', c.requested_at, null::date
  from fixed_change c join project p on p.id = c.project_id join app_user u on u.active and u.role = 'director'
  where c.status = 'approved'
  union all
  -- 预算变更：待确认（confirm_change：change.confirm）、已报发规办待登记批复（approve_change：change.record）
  select pu.user_id, case when ch.status = 'pending' then 'change_confirm' else 'change_record' end, 'fund_card', ch.card_id,
         format('%s 的预算变更%s：%s', coalesce((select name from fund_card where id = ch.card_id), '经费卡'), case when ch.status = 'pending' then '待确认' else '已报发规办，待登记批复' end, ch.reason),
         '#/card/' || ch.card_id, ch.created_at, null::date
  from budget_change ch join todo_perm_user pu on pu.perm = case when ch.status = 'pending' then 'change.confirm' else 'change.record' end
  where ch.status in ('pending', 'filed')
  union all
  -- 接收申请已获联席会议推荐，待中心负责人决定（decide_admission）
  select u.id, 'director_decide', 'admission', a.id, format('加入申请：%s，联席会议已推荐，待决定是否接收', a.name), '#/members', a.created_at, null::date
  from admission a join app_user u on u.active and u.role = 'director'
  where a.status = 'recommended'
  union all
  -- 退组、免去助理岗位的建议已生效，待中心负责人决定（decide_removal / decide_assist_removal）
  select u.id, 'director_decide', 'motion', m.id, format('第 %s 号议题「%s」已生效，待决定%s', m.seq, m.title, case m.ref_kind when 'removal' then '是否退组' else '是否免去助理岗位' end),
         '#/motion/' || m.id, m.effective_at, null::date
  from motion m join app_user u on u.active and u.role = 'director'
  where m.status = 'effective' and m.ref_kind in ('removal', 'assist_removal') and m.director_decision is null
  union all
  -- 助理轮转议题逾期：本人逐条
  select r.user_id, 'assist_overdue', 'gh_issue', null::uuid, format('议题 #%s %s 已逾期 %s 天', r.issue, left(coalesce(r.title, ''), 40), ceil(r.overdue_days)::int),
         '#/tasks/rotation', r.started_at, (r.due_at at time zone 'Asia/Shanghai')::date
  from assist_rows() r join app_user u on u.id = r.user_id and u.active
  where r.finished_at is null and r.overdue_days > 0
  union all
  -- 中心负责人：按助理汇总一条
  select d.id, 'assist_overdue', 'person', null::uuid, format('%s 有 %s 个议题逾期', au.name, x.n), '#/tasks/rotation', x.since, null::date
  from (select r.user_id, count(*) n, min(r.started_at) since from assist_rows() r where r.finished_at is null and r.overdue_days > 0 group by r.user_id) x
  join app_user au on au.id = x.user_id join app_user d on d.active and d.role = 'director'
  union all
  -- 新面孔首次登录，待人事确认（people.manage）
  select pu.user_id, 'person_pending', 'person', p.id, format('%s 已用飞书登录，待确认在岗或并入已有档案', p.name), '#/people', p.created_at, null::date
  from person p join todo_perm_user pu on pu.perm = 'people.manage'
  where p.status = 'pending' and p.ignored_at is null
  union all
  -- 反馈待负责人回复（与系统纵览「待我回复」同一口径：分给本人、还没有回复）
  select o.oid, 'feedback_reply', 'feedback', f.id, format('第 %s 号反馈待回复：%s', f.seq, left(replace(f.body, E'\n', ' '), 40)), '#/feedback', f.created_at, null::date
  from feedback f cross join lateral (select feedback_owner_id(f.page) oid) o join app_user u on u.id = o.oid and u.active
  where not exists (select 1 from feedback_reply r where r.feedback_id = f.id)
  union all
  -- 研究单元成员移出后 API key 待更换（secret.manage）
  select pu.user_id, 'unit_key_due', 'unit', k.project_id, format('%s 的 API key 待更换（%s）', coalesce((select name from project where id = k.project_id), '研究单元'), coalesce(k.who, '名单变动')),
         '#/resource/api', k.since, null::date
  from unit_key_due k join todo_perm_user pu on pu.perm = 'secret.manage'
  union all
  -- 集群开户申请：同步程序超过一段时间还没办的，资源岗看
  select pu.user_id, 'cluster_request', 'cluster_request', c.id, format('%s 申请集群账号 %s，已等 %s 小时', coalesce((select name from app_user where id = c.user_id), ''), c.username,
                                                                         floor(extract(epoch from now() - c.created_at) / 3600)::int),
         '#/resource/cluster', c.created_at, null::date
  from cluster_request c join todo_perm_user pu on pu.perm = 'resource.grant'
  where c.status = 'open' and c.created_at < now() - make_interval(hours => pp_int('todo_cluster_wait_hours', 24))
  union all
  -- 研究单元在招募，收到的意向（负责人）
  select p.owner_id, 'recruit_interest', 'unit', p.id, format('%s 想加入研究单元「%s」', coalesce((select name from app_user where id = i.user_id), ''), p.name),
         '#/unit/' || p.id, i.created_at, null::date
  from recruit_interest i join project p on p.id = i.project_id and p.active and p.recruiting join app_user u on u.id = p.owner_id and u.active
  where i.status = 'open'
  union all
  -- 组内宣传待审批（审批人；没有在用的审批人时给中心负责人）
  select u.id, 'promotion_review', 'promotion', pm.id, format('第 %s 号宣传申请待审批', pm.seq), '#/promotion', pm.created_at, null::date
  from promotion pm join app_user u on u.active and (u.id = promotion_approver() or (promotion_approver() is null and u.role = 'director'))
  where pm.status = 'pending';

select rebuild_my_todo();

-- ---------- 四、本人的待办 ----------
-- 视图里调用的函数按查询者的权限检查，待办的来源要读许多不对外开放的函数，所以经一个以定义者身份运行的函数取本人的
create or replace function my_todo_mine() returns setof my_todo_all language sql stable security definer set search_path = public as $$
  select * from my_todo_all where app_uid() is not null and user_id = app_uid()
$$;
revoke all on function my_todo_mine() from public;
grant execute on function my_todo_mine() to app_api;

create or replace view api.my_todo as
  select t.kind, coalesce(k.tag, '待办') as tag, coalesce(k.tone, 'warn') as tone, coalesce(k.go, '办理') as go, coalesce(k.sort, 500) as sort,
         t.obj_kind, t.obj_id, t.title, t.link, t.since, t.due
  from my_todo_mine() t left join todo_kind k on k.kind = t.kind
  order by coalesce(k.sort, 500), t.due nulls last, t.since nulls last;
grant select on api.my_todo to app_api;

-- 每日卡片、MCP 用：某人的待办按类计数（每日卡片里的写法取 todo_kind.daily）
create or replace function todo_daily_items(p_user uuid) returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(replace(k.daily, '{n}', x.n::text) order by k.sort), '{}')
  from (select kind, count(*) n from my_todo_all where user_id = p_user group by kind) x join todo_kind k on k.kind = x.kind
  where k.daily is not null
$$;
revoke all on function todo_daily_items(uuid) from public;

-- ---------- 五、每日卡片的「待我办理」读同一来源（其余各节同 0276、0324） ----------
create or replace function daily_card_json(p_user uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u app_user; per date := token_period(p_day); units uuid[]; sections jsonb := '[]'; items text[]; q query; qp project; s snapshot; sp project;
  daily_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'daily'); review_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'review_note');
  r record; n int; reg date; earned numeric; left_days int;
begin
  select * into u from app_user where id = p_user;
  if not found then return null; end if;
  select coalesce(array_agg(p.id), '{}') into units from project p where p.layer = 'paper' and p.active and not p.proposed
    and (p.owner_id = p_user or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p_user and m.left_on is null));
  -- 一、当日三项
  items := '{}';
  if cardinality(units) > 0 then
    items := items || format('修订稿件：%s（日常登记，记 %s 名义币）', case when exists (select 1 from daily_rev where user_id = p_user and day = p_day) then '已登记' else '还没登记' end, daily_amt);
  end if;
  select * into q from query where id = today_pick_query(p_user, p_day);
  if found then
    select * into qp from project where id = q.project_id;
    items := items || format('推进质疑：%s · %s「%s」：%s（回应后按队伍分 16 名义币）', qp.name, axis_label(q.axis), left(q.body, 30),
      case when exists (select 1 from daily_rev where user_id = p_user and day = p_day and query_id = q.id) then '今天已推进' else '今天还没推进' end);
  end if;
  select * into s from snapshot where id = today_pick_snapshot(p_user, p_day);
  if found then
    select * into sp from project where id = s.project_id;
    items := items || format('审阅阶段稿：%s 第 %s 次阶段稿：%s（写点评，记 %s 名义币）', sp.name, s.seq,
      case when exists (select 1 from review_note where author_id = p_user and day = p_day) then '已提交意见' else '还没提交意见' end, review_amt);
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '当日三项', 'items', to_jsonb(items))); end if;
  -- 二、今天的会：讲座、研讨会人人可去；联席会议给有表决权的、中心负责人和中心助理
  items := '{}';
  for r in select m.* from meeting_session m where m.held_on = p_day and m.status in ('scheduled','open')
             and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))
             and (m.kind <> 'finance' or finmeet_member(p_user))
           order by m.starts_at nulls last loop
    items := items || concat_ws(' · ', coalesce(to_char(r.starts_at at time zone 'Asia/Shanghai', 'HH24:MI'), '时间未定'), session_short(r.kind, r.seminar) || coalesce('：' || r.theme, ''),
      case when session_meet_url(r.id) is not null then '会议链接 ' || session_meet_url(r.id) end,
      case when r.zoom_id is not null then 'Zoom 会议号 ' || r.zoom_id || coalesce('，密码 ' || r.zoom_pwd, '') end);
  end loop;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '今天的会（签到在会上）', 'items', to_jsonb(items))); end if;
  -- 三、48 小时内截止的
  items := '{}';
  for r in select m.* from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' order by m.cfp_until loop
    items := items || format('%s的报告申请 %s 截止（北京时间）%s', session_name(r.kind, r.seminar), bj_at(r.cfp_until), case when apply_done(p_user, r.id) then '，本人已提交' else '' end);
  end loop;
  if cardinality(units) > 0 and per + 13 <= p_day + 1
     and exists (select 1 from unnest(units) x where not exists (select 1 from snapshot sn where sn.project_id = x and sn.period_start = per)) then
    items := items || format('本回合阶段稿 %s截止：所在研究单元还有没交的', bj_day(per + 13));
  end if;
  -- 登记日：每期第一天；今天起两天内（48 小时内开始）的
  reg := (select min(x) from generate_series(p_day, p_day + 2, interval '1 day') g(t), lateral (select g.t::date as x) y where token_period(x) = x);
  if reg is not null then
    if exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = reg)) then
      items := items || format('双周表登记日 %s：只在这一天登记，不补登', bj_day(reg));
    end if;
    if user_rank_at_least(p_user, 'assistant') then items := items || format('研究单元申请 %s：只在这一天办理', bj_day(reg)); end if;
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '48 小时内截止', 'items', to_jsonb(items))); end if;
  -- 四、待我办理：与首页同一来源（my_todo_all），按类计数（0342）
  items := todo_daily_items(p_user);
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '待我办理', 'items', to_jsonb(items))); end if;
  -- 五、一行账
  select coalesce(sum(a.amount), 0) into earned from coin_task_award a where a.user_id = p_user and (a.created_at at time zone 'Asia/Shanghai')::date = p_day - 1;
  left_days := per + 13 - p_day + 1;
  return jsonb_build_object('title', '今日 · ' || bj_day(p_day), 'tone', 'fyi', 'tag', '每日',
    'fields', jsonb_build_array(jsonb_build_array('昨天得名义币', trim_scale(earned)::text), jsonb_build_array('本回合还剩', left_days || ' 天')),
    'sections', sections,
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的待办', 'url', '#/', 'primary', true))
      -- 48 小时内截止、本人还没提交报告申请的那一场：直达提交（0275）
      || coalesce((select jsonb_agg(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id))) from (
           select m.id from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' and apply_eligible(p_user) and not apply_done(p_user, m.id)
           order by m.cfp_until limit 1) m), '[]'::jsonb));
end $function$;
