-- 首页待办（0342 todo_t1_home）里「调剂超过年度预算的 10%」改读规则参数 shift_free_ratio（0350），与页面一致；其余照 0342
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
        select 'budget_shift', 'budget_shift', s.id, format('%s 申请由「%s」调剂 %s 至「%s」，全年累计超过年度预算的 %s%%', s.project_name, s.from_purpose, todo_money(s.amount), s.to_purpose, trim_scale(round(shift_free_ratio() * 100, 1))),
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
