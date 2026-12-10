-- 经费主线（联动修改 a）之六：预算和经费卡各环节写事件、发通知
-- 1. 支出申请的每条 request_event 同时写 expense 事件；trg_notify_request 补上提交学校（带报销单号）、补登在途、修改已入账、
--    改挂预算行、撤销下达摘卡几个分支；set_request_line 写事件；撤销下达登记摘掉的申请逐笔记一条 unissue，私信申请人
-- 2. 年度预算阶段变动（budget_year）写 budget_year.stage_changed / plan_withdrawn 事件：撤回方案批准通知全体；老路径截止申报、
--    退回上一阶段、批准、报学校、录批复、核定通知下一步的人；进入执行、年度决算通知课题负责人（档次路径已有的通知不重复）
-- 3. 课题预算退回、撤回提交写 topic 事件，通知课题负责人或财务岗；直接写复盘结论通知课题负责人
-- 4. 05 已报学校、06 下达登记、撤销登记、学校驳回写 fund_project 事件，通知相关课题负责人、财务岗、中心负责人、劳务提报人
-- 5. 备用金核销通知申请人；超期未核销每周提醒申请人一次（finance_tick），并进申请人待办
-- 6. 预算期复盘：每期给课题负责人一条待办，带本期计划、本年已入账和在途；新一期开始时私信提醒一次（finance_tick）

create table if not exists a_notice_log (key text primary key, at timestamptz not null default now());
select seal('a_notice_log');

-- ---------- 1. 支出申请 ----------
create or replace function trg_request_event_emit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('expense', new.request_id, new.kind, null, (select status from expense_request where id = new.request_id),
    jsonb_strip_nulls(jsonb_build_object('note', new.note)));
  return null;
end $$;
drop trigger if exists request_event_emit on request_event;
create trigger request_event_emit after insert on request_event for each row execute function trg_request_event_emit();

create or replace function public.trg_notify_request()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r expense_request; msg text; cmsg text;
begin
  select * into r from expense_request where id = new.request_id;
  msg := req_msg(r);
  cmsg := format('「%s」%s 元（%s）', r.title, to_char(r.amount, 'FM999,999,999,990.00'), coalesce((select name from fund_card where id = r.card_id), (select name from fund_project where id = r.fund_project_id) || '，还没有经费卡'));
  case new.kind
    when 'submit' then
      if coalesce(current_setting('app.via_line', true), '') = '1' and r.status = 'pending' then null;
      elsif r.status = 'pending' then perform notify_role('director', '待审批：' || cmsg);
      else perform notify_role('director', '紧急通道已直接承诺，请事后补批：' || cmsg); end if;
    when 'approve' then
      if r.status = 'committed' then
        perform notify_user(r.requested_by, '已批准：' || msg);
        perform notify_role('finance', '已批准，待提交学校：' || cmsg);
      else
        perform notify_user(r.requested_by, '中心负责人已批准超预算部分，待财务岗核对：' || msg);
        perform notify_role('finance', '待核对：' || cmsg);
      end if;
    when 'confirm' then
      perform notify_user(r.requested_by, '研究单元负责人已确认：' || msg);
      if r.step = 'director' then perform notify_role('director', '超出预算，待审批：' || msg || coalesce('。' || new.note, ''));
      else perform notify_role('finance', '待核对：' || cmsg); end if;
    when 'check' then perform notify_user(r.requested_by, '财务岗核对通过，开始办理：' || msg);
    when 'reject' then perform notify_user(r.requested_by, '已退回：' || msg || coalesce('。原因：' || new.note, ''));
    when 'return' then
      perform notify_user(r.requested_by, '学校退回：' || msg || coalesce('。原因：' || new.note, ''));
      perform notify_role('director', '学校退回：' || cmsg || coalesce('。原因：' || new.note, ''));
    when 'move' then perform notify_user(r.requested_by, '已变更经费卡重新送审：' || msg);
    when 'post' then perform notify_user(r.requested_by, '学校已入账：' || msg);
    when 'release' then perform notify_user(r.requested_by, '已释放，该申请作废：' || msg);
    when 'to_school' then
      if new.note is distinct from '补登时已提交学校' then
        perform notify_user(r.requested_by, '已提交学校报销：' || msg || coalesce('。学校报销单号 ' || r.school_reimb_no, ''));
      end if;
    when 'backfill' then
      perform notify_user(r.requested_by, '财务岗已补登你的在途支出：' || msg || case when r.status = 'at_school' then '，已提交学校' else '，待提交学校' end);
    when 'edit' then perform notify_user(r.requested_by, '已入账的支出有修改：' || msg || coalesce('。' || new.note, ''));
    when 'line' then perform notify_user(r.requested_by, '支出改挂预算行：' || msg || coalesce('。' || new.note, ''));
    when 'unissue' then perform notify_user(r.requested_by, '学校下达登记已撤销，这笔支出申请暂时没有经费卡，重新登记后再继续：' || cmsg);
    else null;
  end case;
  return new;
end $function$;

create or replace function public.set_request_line(p_req uuid, p_line uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare r expense_request; l v_line; old_name text; new_name text;
begin
  perform need_role('finance','director');
  select * into r from expense_request where id = p_req for update;
  if not found then raise exception '申请不存在'; end if;
  if r.status in ('rejected','released') then raise exception '该申请已作废'; end if;
  select p.name || ' · ' || pl.purpose into old_name from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = r.budget_line_id;
  if p_line is null then
    update expense_request set budget_line_id = null, project_id = null, updated_at = now() where id = p_req;
    if r.budget_line_id is not null then perform log_event(p_req, 'line', format('取消关联预算行「%s」', old_name)); end if;
    return;
  end if;
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  if exists (select 1 from budget_year where year = l.year and stage = 'closed') then raise exception '% 年度已决算', l.year; end if;
  update expense_request set budget_line_id = p_line, project_id = l.project_id, updated_at = now() where id = p_req;
  select * into l from v_line where id = p_line;
  if l.used > coalesce(l.fixed, 0) then raise exception '关联后该预算行超出核定数 %', l.used - coalesce(l.fixed, 0); end if;
  if p_line is distinct from r.budget_line_id then
    select p.name || ' · ' || pl.purpose into new_name from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = p_line;
    perform log_event(p_req, 'line', case when old_name is null then format('关联到预算行「%s」', new_name) else format('预算行「%s」改为「%s」', old_name, new_name) end);
  end if;
end $function$;

-- 撤销下达登记摘掉的申请：逐笔记一条
create or replace function trg_request_unissue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform log_event(new.id, 'unissue', '撤销学校下达登记，摘下经费卡');
  return null;
end $$;
drop trigger if exists request_unissue on expense_request;
create trigger request_unissue after update of issue_id on expense_request for each row
  when (old.issue_id is not null and new.issue_id is null and new.status not in ('rejected','released')) execute function trg_request_unissue();

-- ---------- 2. 年度预算 ----------
create or replace function year_topic_owners(p_year int) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct p.owner_id from project_budget b join project p on p.id = b.project_id where b.year = p_year and b.status = 'submitted' and p.owner_id is not null
$$;
revoke execute on function year_topic_owners(int) from public;

create or replace function trg_a_year_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.stage is distinct from new.stage then
    perform emit_event('budget_year', null, 'stage_changed', old.stage, new.stage, jsonb_build_object('year', new.year, 'fixed_total', new.fixed_total, 'granted_amount', new.granted_amount));
  end if;
  if old.plan_at is not null and new.plan_at is null then
    perform emit_event('budget_year', null, 'plan_withdrawn', 'approved', 'declare', jsonb_build_object('year', new.year));
  end if;
  return null;
end $$;
drop trigger if exists a_year_event on budget_year;
create trigger a_year_event after update on budget_year for each row execute function trg_a_year_event();

create or replace function a_on_budget_year(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare yr int := (e.data->>'year')::int; f text := e.from_state; t text := e.to_state; who uuid; u record;
begin
  if e.event = 'plan_withdrawn' then
    for u in select id from app_user where active loop
      perform notify_user(u.id, format('%s 年度预算方案的批准已撤回，方案重新编制，批准后再提交课题的立项与延续申请', yr));
    end loop;
    return;
  end if;
  if f = 'declare' and t = 'summary' then
    for who in select distinct p.owner_id from project_budget b join project p on p.id = b.project_id where b.year = yr and b.status <> 'submitted' and p.owner_id is not null loop
      perform notify_user(who, format('%s 年度预算申报已截止，本课题的预算没有提交，未纳入汇总', yr));
    end loop;
    perform notify_role('director', format('%s 年度预算申报已截止，转入汇总', yr));
  elsif (f, t) in (('summary','declare'), ('approved','summary'), ('fixed','granted')) then
    perform notify_role('finance', format('%s 年度预算退回上一阶段：%s → %s', yr, f, t));
    perform notify_role('director', format('%s 年度预算退回上一阶段：%s → %s', yr, f, t));
    if f = 'summary' then
      for who in select * from year_topic_owners(yr) loop perform notify_user(who, format('%s 年度预算重新开放申报，已提交的预算可以撤回修改', yr)); end loop;
    end if;
  elsif f = 'summary' and t = 'approved' then perform notify_role('finance', format('%s 年度预算已由中心负责人批准，待报学校', yr));
  elsif f = 'approved' and t = 'applied' then perform notify_role('director', format('%s 年度预算已报学校，等学校批复', yr));
  elsif t = 'granted' and f = 'applied' then perform notify_role('director', format('%s 年度学校已批复 %s 元，待核定年度总预算', yr, to_char(coalesce((e.data->>'granted_amount')::numeric, 0), 'FM999,999,990.00')));
  elsif f = 'granted' and t = 'fixed' then perform notify_role('finance', format('%s 年度总预算已核定 %s 元，转入核算', yr, to_char(coalesce((e.data->>'fixed_total')::numeric, 0), 'FM999,999,990.00')));
  elsif f = 'fixed' and t = 'issued' then
    for who in select * from year_topic_owners(yr) loop
      perform notify_user_link(who, format('%s 年度预算已进入执行：课题和研究单元可以按预算行提交支出申请；预算行之间可以调剂', yr), '#/requests', '去提交');
    end loop;
  elsif f = 'issued' and t = 'closed' then
    for who in select * from year_topic_owners(yr) loop perform notify_user(who, format('%s 年度预算已决算，这一年度的预算不再支出', yr)); end loop;
    perform notify_role('finance', format('%s 年度预算已决算', yr));
  end if;
end $$;
revoke execute on function a_on_budget_year(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('budget_year', 'stage_changed', 'a_on_budget_year', '年度预算各阶段通知下一步的人'),
  ('budget_year', 'plan_withdrawn', 'a_on_budget_year', '撤回方案批准通知全体')
on conflict do nothing;

-- ---------- 3. 课题预算 ----------
create or replace function trg_a_topic_budget() returns trigger
language plpgsql security definer set search_path = public as $$
declare p project;
begin
  select * into p from project where id = new.project_id;
  if new.status = 'returned' and old.status = 'submitted' then
    perform emit_event('topic', new.project_id, 'budget_returned', 'submitted', 'returned', jsonb_build_object('year', new.year, 'note', new.return_note));
    if p.owner_id is not null then
      perform notify_user_link(p.owner_id, format('课题「%s」%s 年度预算已退回：%s。请在课题页修改后重新提交', p.name, new.year, coalesce(new.return_note, '')), '#/project/' || p.id, null);
    end if;
  elsif new.status = 'draft' and old.status = 'submitted' then
    perform emit_event('topic', new.project_id, 'budget_withdrawn', 'submitted', 'draft', jsonb_build_object('year', new.year));
    perform notify_role('finance', format('课题「%s」撤回了 %s 年度已提交的预算', p.name, new.year));
  end if;
  return null;
end $$;
drop trigger if exists a_topic_budget on project_budget;
create trigger a_topic_budget after update of status on project_budget for each row execute function trg_a_topic_budget();

create or replace function public.review_project(p_year integer, p_quarter integer, p_project uuid, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare y budget_year; n text := nullif(btrim(coalesce(p_note, '')), ''); p project;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('issued','closed') then raise exception '预算下达后方可复盘'; end if;
  if p_quarter is null or p_quarter not between 1 and 4 then raise exception '请选择预算期'; end if;
  if n is null then raise exception '请填写复盘结论'; end if;
  if not exists (select 1 from project_budget where year = p_year and project_id = p_project and status = 'submitted') then
    raise exception '该研究单元该年度无预算';
  end if;
  insert into budget_review (year, quarter, project_id, note, reviewed_by) values (p_year, p_quarter, p_project, n, app_uid())
  on conflict (year, quarter, project_id) do update set note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  perform emit_event('topic', p_project, 'reviewed', null, null, jsonb_build_object('year', p_year, 'quarter', p_quarter, 'note', n));
  select * into p from project where id = p_project;
  if p.owner_id is not null then
    perform notify_user_link(p.owner_id, format('课题「%s」%s 年第 %s 预算期的复盘结论：%s', p.name, p_year, p_quarter, n), '#/project/' || p.id, null);
  end if;
end $function$;

-- ---------- 4. 报学校、下达登记、撤销、学校驳回 ----------
create or replace function project_year_owners(p_year int, p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct o from budget_allocation a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id
    cross join lateral line_owners(a.line_id) o
  where b.year = p_year and a.fund_project_id = p_project
$$;
revoke execute on function project_year_owners(int, uuid) from public;

-- 06 下达登记：函数里挂卡做完之后（事务结束前）写事件
create or replace function trg_budget_issue_done() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from budget_issue where id = new.id) then return null; end if;   -- 同一事务里又撤销了
  perform resolve_school_reject(new.year, new.fund_project_id, '已登记学校下达');
  perform emit_event('fund_project', new.fund_project_id, 'school_issued', 'applied', 'issued',
    jsonb_build_object('year', new.year, 'issue_id', new.id, 'card_id', new.card_id, 'card_created', new.card_created,
      'amount', (select coalesce(sum(amount), 0) from budget_issue_line where issue_id = new.id),
      'lines', (select coalesce(jsonb_agg(distinct m.line_id), '[]') from budget_issue_move m where m.issue_id = new.id and m.kind = 'line')));
  return null;
end $$;
drop trigger if exists budget_issue_done on budget_issue;
create constraint trigger budget_issue_done after insert on budget_issue deferrable initially deferred for each row execute function trg_budget_issue_done();

create or replace function trg_budget_issue_undo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('fund_project', old.fund_project_id, 'school_issue_undone', 'issued', 'applied',
    jsonb_build_object('year', old.year, 'card_id', old.card_id,
      'lines', (select coalesce(jsonb_agg(distinct m.line_id), '[]') from budget_issue_move m where m.issue_id = old.id and m.kind = 'line')));
  return old;
end $$;
drop trigger if exists budget_issue_undo on budget_issue;
create trigger budget_issue_undo before delete on budget_issue for each row execute function trg_budget_issue_undo();

create or replace function a_on_fund_project(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare p fund_project; yr int := (e.data->>'year')::int; who uuid; h record; k fund_card; x text;
begin
  select * into p from fund_project where id = e.obj_id;
  if not found then return; end if;
  if e.event = 'school_applied' then
    for who in select * from project_year_owners(yr, p.id) loop
      perform notify_user(who, format('项目「%s」%s 年度预算已报学校（05），等学校下达。本课题放在这个项目上的预算随之报送', p.name, yr));
    end loop;
    perform notify_role('director', format('项目「%s」%s 年度预算已%s报学校，合计 %s 元', p.name, yr, case when (e.data->>'again')::boolean then '重新' else '' end,
      to_char(coalesce((e.data->>'amount')::numeric, 0), 'FM999,999,990.00')));
  elsif e.event = 'school_rejected' then
    x := case e.data->>'kind' when 'rejected' then '学校驳回' else format('学校少给（同意 %s 元）', to_char(coalesce((e.data->>'amount')::numeric, 0), 'FM999,999,990.00')) end;
    for who in select * from project_year_owners(yr, p.id) loop
      perform notify_user(who, format('项目「%s」%s 年度报学校的预算：%s。原因：%s。财务岗调整核算后重新报，涉及本课题的会再通知', p.name, yr, x, e.data->>'note'));
    end loop;
    for h in select * from budget_issue_holders() loop
      perform notify_user_link(h.id, format('项目「%s」%s 年度报学校的预算：%s。请在第 04 步调整核算，再到第 05 步重新报学校', p.name, yr, x), '#/budget-year/' || yr || '/05', null);
    end loop;
    perform notify_role('director', format('项目「%s」%s 年度报学校的预算：%s。原因：%s', p.name, yr, x, e.data->>'note'));
  elsif e.event = 'school_issued' then
    select * into k from fund_card where id = (e.data->>'card_id')::uuid;
    for who in select distinct o from jsonb_array_elements_text(e.data->'lines') li cross join lateral line_owners(li::uuid) o loop
      perform notify_user(who, format('项目「%s」%s 年度学校已下达（06，卡号 %s），本课题放在这个项目上的预算已挂上卡', p.name, yr, k.card_no));
    end loop;
    if p.owner_id is not null then
      perform notify_user(p.owner_id, format('项目「%s」%s 年度学校下达已登记：经费卡 %s，下达 %s 元', p.name, yr, k.card_no, to_char(coalesce((e.data->>'amount')::numeric, 0), 'FM999,999,990.00')));
    end if;
    for who in select distinct proposed_by from labor_entry where issue_id = (e.data->>'issue_id')::uuid and proposed_by is not null loop
      perform notify_user(who, format('你提报的劳务已随项目「%s」%s 年度学校下达挂上经费卡 %s', p.name, yr, k.card_no));
    end loop;
  elsif e.event = 'school_issue_undone' then
    for who in select distinct o from jsonb_array_elements_text(e.data->'lines') li cross join lateral line_owners(li::uuid) o loop
      perform notify_user(who, format('项目「%s」%s 年度的学校下达登记已撤销，本课题放在这个项目上的预算摘下经费卡，重新登记后再挂上', p.name, yr));
    end loop;
  end if;
end $$;
revoke execute on function a_on_fund_project(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('fund_project', 'school_applied', 'a_on_fund_project', '05 已报学校'),
  ('fund_project', 'school_rejected', 'a_on_fund_project', '学校驳回或少给'),
  ('fund_project', 'school_issued', 'a_on_fund_project', '06 下达登记'),
  ('fund_project', 'school_issue_undone', 'a_on_fund_project', '撤销下达登记')
on conflict do nothing;

-- ---------- 5. 备用金 ----------
create or replace function public.settle_petty_cash(p_id uuid, p_spent numeric, p_on date DEFAULT NULL::date, p_note text DEFAULT NULL::text, p_request uuid DEFAULT NULL::uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare r petty_cash; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance');
  select * into r from petty_cash where id = p_id for update;
  if not found then raise exception '备用金申请不存在'; end if;
  if r.status <> 'approved' then raise exception '仅已批准且未核销的备用金可核销'; end if;
  if p_spent is null or p_spent < 0 then raise exception '实际支出须为不小于 0 的数字'; end if;
  if p_spent > r.amount then raise exception '实际支出 % 超过领用的 %，超出部分请另行提交支出申请', p_spent, r.amount; end if;
  if p_spent > 0 then
    if p_request is null then raise exception '已支出款项须对应一笔支出申请：请先将票据按支出申请或补登入账至该预算行，再办理核销'; end if;
    if not exists (select 1 from expense_request e where e.id = p_request and e.budget_line_id = r.budget_line_id and e.status in ('committed','at_school','posted')) then
      raise exception '对应的支出申请不存在、尚未批准，或不在该备用金的预算行上';
    end if;
  else
    p_request := null;
  end if;
  update petty_cash set status = 'settled', spent = p_spent, settled_on = coalesce(p_on, app_today()), settle_note = n,
         expense_request_id = p_request, updated_at = now() where id = p_id;
  perform emit_event('petty_cash', p_id, 'settled', 'approved', 'settled', jsonb_build_object('spent', p_spent, 'amount', r.amount, 'request_id', p_request));
  perform notify_user_link(r.requested_by, format('备用金「%s」%s 元已核销：实际支出 %s 元%s%s', r.purpose, to_char(r.amount, 'FM999,999,990.00'), to_char(p_spent, 'FM999,999,990.00'),
    case when r.amount > p_spent then format('，退回 %s 元', to_char(r.amount - p_spent, 'FM999,999,990.00')) else '' end, coalesce('。' || n, '')), '#/petty/' || p_id, null);
end $function$;

create or replace view todo_src_a_petty as
  select p.requested_by as user_id, 'petty_overdue'::text as kind, 'petty_cash'::text as obj_kind, p.id as obj_id,
         format('备用金「%s」%s 元领用超过 %s 天未核销，请把票据交财务岗', p.purpose, to_char(p.amount, 'FM999,999,990.00'), finmeet_param('finmeet_petty_days', 30)) as title,
         '#/petty/' || p.id as link, coalesce(p.decided_at, p.created_at) as since,
         ((coalesce(p.decided_at, p.created_at) at time zone 'Asia/Shanghai')::date + finmeet_param('finmeet_petty_days', 30)::int) as due
  from petty_cash p
  where p.status = 'approved' and app_today() - (coalesce(p.decided_at, p.created_at) at time zone 'Asia/Shanghai')::date > finmeet_param('finmeet_petty_days', 30);

-- ---------- 6. 预算期复盘 ----------
-- 课题当前预算期：本期计划、本年已入账、在途
create or replace function topic_period_numbers(p_year int, p_project uuid, p_q int)
returns table (plan numeric, posted numeric, inflight numeric)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case p_q when 1 then l.q1 when 2 then l.q2 when 3 then l.q3 else l.q4 end), 0),
         coalesce(sum(l.actual), 0), coalesce(sum(l.used - l.actual), 0)
  from v_line l where l.year = p_year and l.project_id = p_project
$$;

create or replace view todo_src_a_review as
  select p.owner_id as user_id, 'period_review'::text as kind, 'topic'::text as obj_kind, p.id as obj_id,
         format('%s 年第 %s 预算期复盘：%s。本期计划 %s 元，本年已入账 %s 元，在途 %s 元', y.year, q.q, p.name,
           to_char(n.plan, 'FM999,999,990.00'), to_char(n.posted, 'FM999,999,990.00'), to_char(n.inflight, 'FM999,999,990.00')) as title,
         '#/project/' || p.id as link, now() as since, null::date as due
  from budget_year y
    join project_budget b on b.year = y.year and b.status = 'submitted' and b.issued_at is not null
    join project p on p.id = b.project_id and p.layer = 'big' and p.kind <> 'public' and p.active and p.owner_id is not null
    cross join lateral (select budget_q(y.year, app_today()) as q) q
    cross join lateral topic_period_numbers(y.year, p.id, q.q) n
  where y.stage = 'issued' and app_today() between budget_year_start(y.year) and budget_year_end(y.year)
    and not exists (select 1 from period_report r where r.year = y.year and r.quarter = q.q and r.project_id = p.id);

-- 定时：备用金超期提醒申请人（每周一次）；新一期开始提醒课题负责人复盘（每期一次）
create or replace function finance_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare k int := 0; t record; d int := finmeet_param('finmeet_petty_days', 30)::int; age int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for t in select p.*, (coalesce(p.decided_at, p.created_at) at time zone 'Asia/Shanghai')::date as d0 from petty_cash p where p.status = 'approved' loop
    age := app_today() - t.d0;
    continue when age <= d;
    insert into a_notice_log (key) values ('petty:' || t.id || ':' || ((age - d - 1) / 7)) on conflict do nothing;
    if found then
      if not exists (select 1 from object_event where obj_kind = 'petty_cash' and obj_id = t.id and event = 'overdue') then
        perform emit_event('petty_cash', t.id, 'overdue', 'approved', 'approved', jsonb_build_object('days', age));
      end if;
      perform notify_sys(t.requested_by, format('备用金「%s」%s 元已领用 %s 天，还没核销。请尽快把票据交财务岗核销', t.purpose, to_char(t.amount, 'FM999,999,990.00'), age));
      k := k + 1;
    end if;
  end loop;
  for t in select x.user_id, x.obj_id, x.title, y.year, budget_q(y.year, app_today()) as q from todo_src_a_review x
           join project_budget b on b.project_id = x.obj_id and b.issued_at is not null join budget_year y on y.year = b.year and y.stage = 'issued'
           where app_today() between budget_year_start(y.year) and budget_year_end(y.year) loop
    insert into a_notice_log (key) values ('review:' || t.year || ':' || t.q || ':' || t.obj_id) on conflict do nothing;
    if found then
      perform notify_sys(t.user_id, '请提交' || t.title || '。在课题页「预算」标签写上一期复盘和本期预算');
      k := k + 1;
    end if;
  end loop;
  return k;
end $$;
revoke execute on function finance_tick() from public;
grant execute on function finance_tick() to app_api;

select rebuild_my_todo();
