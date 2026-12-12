-- 联动修补 e 线（二）：资源申领、库存与调配
-- 1. 批准时查库存；不足的给财务岗建采购任务，并在同一预算行预填一份支出草稿
-- 2. 入库、充值、到货后告知等待分发的申请人；列出待分发的申领，可一键按序分发
-- 3. 申领撤回、直接分配、资源岗收回都告知当事人
-- 4. 分配到期前提醒、到期自动收回并告知
-- 5. 到货按资源编号对应，不再按名称并到同名资源上
-- 6. 年度盘点的差额挂到支出申请或报损记录上
-- 7. 首页资源待批准、待分发按权限点给资源岗；集群开户申请提醒资源岗
-- 待定的规矩 4-6（资源岗能不能分发和入库）只做成参数 resource_ops_roles：
--   perm（缺省，照现状：按 rbac_fn 对应的权限点 resource.grant / resource.manage，资源管理员可办）；finance_only 只许财务岗和中心负责人

insert into path_param (key, value) values
  ('resource_ops_roles', '"perm"'),
  ('alloc_expiry_notice_days', '7'),       -- 分配到期前几天提醒持有人
  ('alloc_auto_reclaim', '"on"'),          -- 分配过了到期日自动收回
  ('purchase_assignee', '""')              -- 库存不足时采购任务派给谁（账号编号）；空则派给最早的财务岗
on conflict (key) do nothing;

create or replace function res_ops_gate() returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if e_param('resource_ops_roles', 'perm') = 'finance_only' and app_role() is distinct from 'finance' and app_role() is distinct from 'director' then
    raise exception '分发、入库和收回由财务岗或中心负责人办理' using errcode = '42501';
  end if;
end $$;

-- 现有可分发的数量：单件资产在库为 1；成批资产和设了总配额的接口按库存减去在用；不限量的返回 null
create or replace function res_free(p_resource uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select case
    when r.kind = 'asset' and r.total is null then
      case when exists (select 1 from resource_allocation a where a.resource_id = r.id and a.returned_on is null) then 0 else 1 end
    when r.total is null then null
    else r.total - coalesce((select sum(coalesce(a.quota, 1)) from resource_allocation a where a.resource_id = r.id and a.returned_on is null
                             and (r.kind = 'asset' or a.to_date is null or a.to_date >= app_today())), 0)
  end
  from resource r where r.id = p_resource
$$;

-- ---------- 1. 采购任务与支出草稿 ----------
create table if not exists expense_draft (
  id             uuid primary key default gen_random_uuid(),
  budget_line_id uuid not null references project_budget_line(id),
  project_id     uuid references project(id),
  resource_id    uuid references resource(id),
  qty            numeric not null check (qty > 0),
  amount         numeric check (amount is null or amount >= 0),
  title          text not null check (length(title) between 1 and 80),
  request_id     uuid references resource_request(id),
  task_id        uuid references task(id),
  status         text not null default 'open' check (status in ('open', 'used', 'dropped')),
  expense_request_id uuid references expense_request(id),
  close_note     text check (close_note is null or length(close_note) <= 200),
  created_at     timestamptz not null default now(),
  closed_by      uuid,
  closed_at      timestamptz
);
create index if not exists expense_draft_line on expense_draft (budget_line_id, status);
select seal('expense_draft');
create trigger audit after insert or update or delete on expense_draft for each row execute function trg_audit();

create or replace function purchase_assignee() returns uuid
language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select u.id from app_user u where u.active and u.id::text = e_param('purchase_assignee', '')),
    (select u.id from app_user u where u.active and u.role = 'finance' order by u.created_at limit 1),
    (select u.id from app_user u where u.active and u.role = 'director' order by u.created_at limit 1))
$$;

create or replace function e_purchase_need(p_req uuid, p_short numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare q resource_request; r resource; who uuid := purchase_assignee(); tid uuid; did uuid; ti text; topic uuid; amt numeric;
begin
  select * into q from resource_request where id = p_req;
  select * into r from resource where id = q.resource_id;
  if exists (select 1 from expense_draft where request_id = p_req and status = 'open') then return null; end if;
  select b.project_id into topic from project_budget_line l join project_budget b on b.id = l.budget_id where l.id = q.budget_line_id;
  amt := case when r.kind = 'asset' then p_short * r.unit_price when r.unit_price is not null then p_short * r.unit_price else p_short * coalesce(r.fx_rate, 1) end;
  ti := left(format('采购「%s」%s%s（申领补库存）', r.name, trim_scale(p_short), coalesce(' ' || r.unit, '')), 80);
  if who is not null then
    insert into task (title, detail, assignee, created_by)
    values (ti, left(format('资源申领已批准，但库存不足 %s%s：%s。同一预算行已预填一份支出草稿（「资源调配 › 待采购」），按草稿提交支出申请，批准并到货后在「资产盘点」入库，再分发给等待的申请人。%s#/resource/pool',
      trim_scale(p_short), coalesce(' ' || r.unit, ''), q.purpose, E'\n'), 2000), who, app_uid()) returning id into tid;
    perform e_tell(who, format('资源申领库存不足，派给你一项采购任务：%s', ti), '#/resource/pool');
  end if;
  insert into expense_draft (budget_line_id, project_id, resource_id, qty, amount, title, request_id, task_id)
  values (q.budget_line_id, topic, r.id, p_short, amt, ti, p_req, tid) returning id into did;
  perform emit_event('resource_request', p_req, 'short', null, null, jsonb_build_object('short', p_short, 'task_id', tid, 'draft_id', did));
  return did;
end $$;

-- 草稿用上（挂到提交的支出申请）或不用了；任务随之办结
create or replace function close_expense_draft(p_id uuid, p_request uuid, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d expense_draft; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not (has_perm('request.process') or has_perm('resource.manage')) then raise exception '需要权限：request.process 或 resource.manage' using errcode = '42501'; end if;
  select * into d from expense_draft where id = p_id for update;
  if not found or d.status <> 'open' then raise exception '没有这份待用的支出草稿'; end if;
  if p_request is not null then
    if not exists (select 1 from expense_request where id = p_request and budget_line_id = d.budget_line_id) then raise exception '所选支出申请不在这份草稿的预算行上'; end if;
  elsif nt is null then raise exception '不用这份草稿的，须写明原因';
  end if;
  if length(nt) > 200 then raise exception '说明不超过 200 个字'; end if;
  update expense_draft set status = case when p_request is null then 'dropped' else 'used' end, expense_request_id = p_request, close_note = nt,
         closed_by = app_uid(), closed_at = now() where id = p_id;
  if d.task_id is not null then
    update task set status = 'done', closed_by = app_uid(), closed_at = now(), close_note = left(coalesce(nt, '已按草稿提交支出申请'), 300)
    where id = d.task_id and status = 'open';
  end if;
  perform emit_event('expense_draft', p_id, case when p_request is null then 'dropped' else 'used' end, 'open', null, jsonb_build_object('expense_request_id', p_request));
end $$;

create or replace view api.expense_draft as
  select d.id, d.budget_line_id, l.purpose as line_purpose, d.project_id, p.code as project_code, p.name as project_name,
         d.resource_id, r.name as resource_name, r.unit, d.qty, d.amount, d.title, d.request_id, d.task_id, d.status,
         d.expense_request_id, d.close_note, d.created_at, d.closed_at
  from expense_draft d
  left join project_budget_line l on l.id = d.budget_line_id
  left join project p on p.id = d.project_id
  left join resource r on r.id = d.resource_id
  where has_perm('read.resource') or has_perm('request.process') or (p.owner_id = app_uid());
grant select on api.expense_draft to app_api;

-- ---------- 申领：批准查库存，撤回告知 ----------
create or replace function decide_resource_request(p_id uuid, p_action text, p_amount numeric default null, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r resource_request; own uuid; pl project_budget_line; taken numeric; cash numeric; n text := nullif(btrim(coalesce(p_note, '')), ''); what text;
        free numeric; waiting numeric; short numeric := 0; u uuid;
begin
  perform need_role('finance','director','leader','member');
  select * into r from resource_request where id = p_id for update;
  if not found then raise exception '申请不存在'; end if;
  select owner_id into own from project where id = r.project_id;
  if length(n) > 300 then raise exception '意见不得超过 300 个字'; end if;
  what := case r.kind when 'api' then '接口额度' else '资产' end;
  if p_action = 'withdraw' then
    if r.requested_by <> app_uid() then raise exception '仅可撤回本人的申请'; end if;
    if r.status not in ('pending','reviewed','approved') then raise exception '该申请已处理完毕，不得撤回'; end if;
    update resource_request set status = 'withdrawn', updated_at = now() where id = p_id;
    -- 告知已批示、已批准的人；待批示的告知研究单元负责人
    for u in select distinct x from unnest(array[r.reviewed_by, r.decided_by, case when r.status = 'pending' then own end]) x where x is not null loop
      perform notify_user(u, format('%s申请已由申请人撤回：%s', what, r.purpose));
    end loop;
    perform emit_event('resource_request', p_id, 'withdrawn', r.status, 'withdrawn');
  elsif p_action = 'review' then
    if not has_perm('resource.review', r.project_id) then raise exception '仅研究单元负责人可批示'; end if;
    if r.status <> 'pending' then raise exception '该申请不在待批示状态'; end if;
    update resource_request set status = 'reviewed', reviewed_by = app_uid(), reviewed_at = now(), decide_note = coalesce(n, decide_note), updated_at = now() where id = p_id;
    perform notify_role('finance', format('%s申请已经研究单元负责人批示，待财务岗处理：%s', what, r.purpose));
    perform emit_event('resource_request', p_id, 'reviewed', 'pending', 'reviewed');
  elsif p_action = 'approve' then
    if not has_perm('resource.approve') then raise exception '仅财务岗和中心负责人可批准'; end if;
    perform sod_self('resource.approve', r.requested_by, '资源申请');
    if r.status = 'pending' and not has_perm('resource.fasttrack') then raise exception '须待研究单元负责人批示'; end if;
    if r.status not in ('pending','reviewed') then raise exception '该申请不在待批准状态'; end if;
    p_amount := coalesce(p_amount, r.amount);
    if p_amount <= 0 then raise exception '批准数量须大于 0'; end if;
    if p_amount > r.amount then raise exception '批准数量不得超过申请的 %', r.amount; end if;
    if r.kind = 'asset' and p_amount <> trunc(p_amount) then raise exception '数量须为整数'; end if;
    if p_amount < r.amount and n is null then raise exception '批准数量少于申请数量，请填写原因'; end if;
    -- 接口额度超出本行资源计划的，批准即追加资源计划：追加后本行支出加资源占用不得超过核定数（#158）
    if r.kind = 'api' then
      select * into pl from project_budget_line where id = r.budget_line_id for update;
      select coalesce(sum(coalesce(q.approved_amount, q.amount)), 0) into taken from resource_request q
      where q.budget_line_id = r.budget_line_id and q.status in ('pending','reviewed','approved','fulfilled') and q.id <> p_id;
      if pl.resource_id is null or taken + p_amount > coalesce(pl.plan_qty, 0) then
        select coalesce(sum(amt), 0) into cash from v_line_use where line_id = r.budget_line_id;
        if cash + (taken + p_amount) * coalesce((select fx_rate from resource where id = r.resource_id), 1) > coalesce(pl.fixed, 0) then
          raise exception '拦截：该预算行核定 %，已支出 %，其他额度申请 %，批准 % 将超出核定数。可少批，或先调整核定数', coalesce(pl.fixed, 0), cash, taken, p_amount;
        end if;
        if pl.resource_id is not null and pl.resource_id <> r.resource_id then raise exception '该预算行计划的是另一种资源，不能追加'; end if;
        update project_budget_line set resource_id = coalesce(resource_id, r.resource_id), plan_qty = taken + p_amount where id = r.budget_line_id;
        n := concat_ws('；', n, format('资源计划由 %s 追加至 %s', coalesce(pl.plan_qty, 0), taken + p_amount));
      end if;
    end if;
    -- 查库存：现有可发的减去已批准待分发的，不够的转采购
    if r.resource_id is not null then
      free := res_free(r.resource_id);
      if free is not null then
        select coalesce(sum(case when (select total from resource where id = r.resource_id) is null then 1 else coalesce(q.approved_amount, q.amount) end), 0) into waiting
        from resource_request q where q.resource_id = r.resource_id and q.status = 'approved' and q.id <> p_id;
        short := greatest(p_amount - greatest(free - waiting, 0), 0);
      end if;
    end if;
    update resource_request set status = 'approved', approved_amount = p_amount, decided_by = app_uid(), decided_at = now(), decide_note = coalesce(n, decide_note), updated_at = now() where id = p_id;
    perform emit_event('resource_request', p_id, 'approved', r.status, 'approved', jsonb_build_object('amount', p_amount, 'short', short));
    if short > 0 then
      perform e_purchase_need(p_id, short);
      perform notify_user(r.requested_by, format('%s申请已批准：%s。库存暂缺 %s，已转采购，到货入库后分发并通知你', what, r.purpose, trim_scale(short)));
    else
      perform notify_user(r.requested_by, format('%s申请已批准，待财务岗分发：%s', what, r.purpose));
    end if;
  elsif p_action = 'reject' then
    if not has_perm('resource.review', r.project_id) and not has_perm('resource.approve') then raise exception '仅研究单元负责人、财务岗和中心负责人可驳回'; end if;
    if r.status not in ('pending','reviewed','approved') then raise exception '该申请已处理完毕'; end if;
    if n is null then raise exception '请填写驳回原因'; end if;
    update resource_request set status = 'rejected', decided_by = app_uid(), decided_at = now(), decide_note = n, updated_at = now() where id = p_id;
    perform notify_user(r.requested_by, format('%s申请被驳回：%s。原因：%s', what, r.purpose, n));
    perform emit_event('resource_request', p_id, 'rejected', r.status, 'rejected');
  else
    raise exception '无效操作';
  end if;
end $$;

-- ---------- 调配：直接分配、按申领分发、收回 ----------
create or replace function allocate_resource(p_resource uuid, p_user uuid, p_quota numeric default null, p_from date default null, p_to date default null, p_note text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare r resource; f date := coalesce(p_from, app_today()); out_ numeric; aid uuid; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  perform res_ops_gate();
  select * into r from resource where id = p_resource for update;
  if not found then raise exception '资源不存在'; end if;
  if not r.active then raise exception '「%」已停用，不得分配', r.name; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '使用人不存在或已停用'; end if;
  if p_to is not null and p_to < f then raise exception '到期日不得早于起始日'; end if;
  if length(nt) > 200 then raise exception '备注不得超过 200 个字'; end if;
  if nt ~ '[A-Za-z0-9_\-]{32,}' then raise exception '备注中不得填写密钥'; end if;
  if r.kind = 'asset' then
    if r.total is null then
      -- 单件资产：一次只能在一个人名下
      if exists (select 1 from resource_allocation where resource_id = p_resource and returned_on is null) then
        raise exception '「%」尚在他人名下，请先登记归还', r.name;
      end if;
      p_quota := null;
    else
      -- 有库存数量的一类资产：按件数发放，发出去的不超过库存
      p_quota := coalesce(p_quota, 1);
      if p_quota <= 0 or p_quota <> trunc(p_quota) then raise exception '数量须为正整数'; end if;
      select coalesce(sum(quota), 0) into out_ from resource_allocation where resource_id = p_resource and returned_on is null;
      if out_ + p_quota > r.total then raise exception '「%」库存 %，已发出 %，不足以再发放 %', r.name, r.total, out_, p_quota; end if;
    end if;
  else
    if p_quota is not null and p_quota <= 0 then raise exception '配额须大于 0'; end if;
    if r.total is not null then
      if p_quota is null then raise exception '「%」已设总配额，分配时须填写配额', r.name; end if;
      select coalesce(sum(quota), 0) into out_ from resource_allocation
        where resource_id = p_resource and returned_on is null and (to_date is null or to_date >= app_today());
      if out_ + p_quota > r.total then raise exception '「%」剩余配额 %，不足 %', r.name, r.total - out_, p_quota; end if;
    end if;
  end if;
  insert into resource_allocation (resource_id, user_id, quota, from_date, to_date, note, created_by)
  values (p_resource, p_user, p_quota, f, p_to, nt, app_uid()) returning id into aid;
  perform emit_event('allocation', aid, 'created', null, 'active', jsonb_build_object('resource_id', p_resource, 'user_id', p_user, 'quota', p_quota));
  -- 按申领分发的由 fulfil_resource_request 另行通知；直接分配的在这里告知使用人
  if coalesce(current_setting('app.e_via_fulfil', true), '') <> 'on' then
    perform notify_user(p_user, format('资源岗把「%s」%s直接分配到你名下%s%s，请到「资源申领」查看', r.name,
      case when p_quota is not null then trim_scale(p_quota) || coalesce(' ' || r.unit, '') || ' ' else '' end,
      case when p_to is not null then format('，%s 到期', to_char(p_to, 'YYYY-MM-DD')) else '' end, coalesce('（' || nt || '）', '')));
  end if;
  return aid;
end $$;

create or replace function fulfil_resource_request(p_id uuid, p_resource uuid default null, p_to date default null, p_note text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare r resource_request; res resource; aid uuid; waiting numeric; out_ numeric; left_ numeric; qty numeric;
begin
  perform need_role('finance','director');
  perform res_ops_gate();
  select * into r from resource_request where id = p_id for update;
  if not found then raise exception '申请不存在'; end if;
  if r.status <> 'approved' then raise exception '批准后方可分发'; end if;
  select * into res from resource where id = coalesce(p_resource, r.resource_id);
  if not found then raise exception '请选择分发来源资源'; end if;
  if res.kind <> r.kind then raise exception '资源类型与申请不一致'; end if;
  if res.kind = 'asset' and not asset_priority(res.id, r.requested_by) then
    select coalesce(sum(case when res.total is null then 1 else coalesce(q.approved_amount, q.amount) end), 0) into waiting
    from resource_request q
    where q.resource_id = res.id and q.id <> p_id and q.status in ('pending','reviewed','approved') and asset_priority(res.id, q.requested_by);
    if waiting > 0 then
      select coalesce(sum(coalesce(quota, 1)), 0) into out_ from resource_allocation where resource_id = res.id and returned_on is null;
      qty := case when res.total is null then 1 else r.approved_amount end;
      left_ := coalesce(res.total, 1) - out_ - qty;
      if left_ < waiting then
        raise exception '拦截：出资购置该批设备的研究单元尚有 % 件申领未发放，其优先领用。请先发放给该研究单元，剩余部分再发放', waiting;
      end if;
    end if;
  end if;
  perform set_config('app.e_via_fulfil', 'on', true);
  aid := allocate_resource(res.id, r.requested_by, case when res.kind = 'asset' and res.total is null then null else r.approved_amount end,
                           app_today(), p_to, coalesce(nullif(btrim(coalesce(p_note, '')), ''), '按申请分发'));
  perform set_config('app.e_via_fulfil', '', true);
  update resource_allocation set request_id = p_id where id = aid;
  update resource_request set status = 'fulfilled', resource_id = res.id, fulfilled_at = now(), updated_at = now() where id = p_id;
  perform emit_event('resource_request', p_id, 'fulfilled', 'approved', 'fulfilled', jsonb_build_object('allocation_id', aid));
  perform notify_user(r.requested_by, format('所申请的「%s」已分发，请到「资源申领」查看', res.name));
  return aid;
end $$;

-- 一键分发：某资源下已批准、待分发的申领，出资单元的优先，其余按批准先后，库存发完即止。返回分发了几笔
create or replace function fulfil_waiting(p_resource uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare q record; n int := 0; res resource;
begin
  perform need_perm('resource.grant');
  perform res_ops_gate();
  select * into res from resource where id = p_resource;
  if not found then raise exception '资源不存在'; end if;
  for q in select id, period from resource_request where resource_id = p_resource and status = 'approved'
           order by asset_priority(p_resource, requested_by) desc, decided_at, created_at loop
    begin
      perform fulfil_resource_request(q.id, null,
        case when res.kind = 'api' and q.period is not null then (date_trunc('month', q.period) + interval '1 month - 1 day')::date end, '入库后一键分发');
      n := n + 1;
    exception when others then
      if sqlstate = '42501' then raise; end if;
      exit;   -- 库存不够了：后面的留着等下一批
    end;
  end loop;
  return n;
end $$;

-- 待分发清单：按资源列已批准、尚未分发的申领和现有可发数
create or replace view api.resource_waiting as
  select q.id, q.resource_id, r.name as resource_name, r.kind, r.unit, q.requested_by, u.name as requester_name,
         q.project_id, p.code as project_code, coalesce(q.approved_amount, q.amount) as amount, q.purpose, q.decided_at,
         asset_priority(q.resource_id, q.requested_by) as priority, res_free(q.resource_id) as free,
         exists (select 1 from expense_draft d where d.request_id = q.id and d.status = 'open') as purchasing
  from resource_request q join resource r on r.id = q.resource_id
  left join app_user u on u.id = q.requested_by left join project p on p.id = q.project_id
  where q.status = 'approved' and has_perm('read.resource');
grant select on api.resource_waiting to app_api;

create or replace function return_allocation(p_id uuid, p_on date default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a resource_allocation; rname text;
begin
  perform need_role('finance','director');
  perform res_ops_gate();
  update resource_allocation set returned_on = coalesce(p_on, app_today()) where id = p_id and returned_on is null returning * into a;
  if not found then raise exception '该分配不存在或已收回'; end if;
  select name into rname from resource where id = a.resource_id;
  perform emit_event('allocation', p_id, 'returned', 'active', 'returned', jsonb_build_object('by', 'staff'));
  perform notify_user(a.user_id, format('「%s」已由资源岗登记收回（%s）%s', rname, to_char(a.returned_on, 'YYYY-MM-DD'),
    case when exists (select 1 from resource where id = a.resource_id and kind = 'api') then '，发给你的密钥随之作废' else '' end));
end $$;

-- ---------- 2. 入库、充值、到货：告知等待分发的申请人和出资课题的负责人 ----------
create or replace function trg_stock_waiting() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r resource; u uuid; own uuid;
begin
  select * into r from resource where id = new.resource_id;
  perform emit_event('resource', new.resource_id, 'stocked', null, null, jsonb_build_object('stock_id', new.id, 'qty', new.qty, 'source', new.source));
  for u in select distinct requested_by from resource_request where resource_id = new.resource_id and status = 'approved' loop
    perform e_tell(u, format('你已获批的「%s」已%s %s%s，等资源岗分发', r.name, case when r.kind = 'api' then '充值' else '到货入库' end,
      trim_scale(new.qty), coalesce(' ' || r.unit, '')), '#/resource');
  end loop;
  if exists (select 1 from resource_request where resource_id = new.resource_id and status = 'approved') then
    perform e_tell_perm('resource.grant', format('「%s」已%s %s%s，有已批准的申领等着分发，可在「资源调配 › 入库后待分发」一键分发', r.name,
      case when r.kind = 'api' then '充值' else '入库' end, trim_scale(new.qty), coalesce(' ' || r.unit, '')), '#/resource/pool');
  end if;
  if new.project_id is not null then
    select owner_id into own from project where id = new.project_id;
    perform e_tell(own, format('课题出资购置的「%s」已到货 %s%s', r.name, trim_scale(new.qty), coalesce(' ' || r.unit, '')), '#/resource');
  end if;
  return null;
end $$;
drop trigger if exists stock_waiting on resource_stock;
create trigger stock_waiting after insert on resource_stock for each row execute function trg_stock_waiting();

-- 入库和充值：权限照旧（rbac_fn 对应 resource.manage），另受参数 resource_ops_roles 约束
create or replace function stock_in(p_resource uuid, p_qty numeric, p_unit_price numeric default null, p_on date default null, p_supplier text default null, p_note text default null, p_request uuid default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare r resource; sid uuid; sp text := nullif(btrim(coalesce(p_supplier, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  perform res_ops_gate();
  select * into r from resource where id = p_resource for update;
  if not found then raise exception '资源不存在'; end if;
  if p_qty is null or p_qty <= 0 then raise exception '数量须大于 0'; end if;
  if r.kind = 'asset' then
    if r.total is null then raise exception '「%」为单件资产，不记库存。成批管理的资产请先填写库存数量', r.name; end if;
    if p_qty <> trunc(p_qty) then raise exception '资产数量须为整数'; end if;
  end if;
  if length(sp) > 60 or length(nt) > 200 then raise exception '供应商不得超过 60 个字，备注不得超过 200 个字'; end if;
  if nt ~ '[A-Za-z0-9_\-]{32,}' then raise exception '备注中不得填写密钥'; end if;
  if p_request is null then raise exception '入库和充值均须对应一笔已批准的支出申请：采购先走预算，再办理入库'; end if;
  if not exists (select 1 from expense_request where id = p_request and status in ('committed','at_school','posted')) then raise exception '对应的支出申请不存在或尚未批准'; end if;
  -- 先改库存，再记入库流水：入库流水的触发器据此告知等待的人
  update resource set total = coalesce(total, 0) + p_qty,
         unit_price = coalesce(p_unit_price, unit_price),
         balance = case when kind = 'api' then coalesce(balance, 0) + p_qty else balance end,
         balance_on = case when kind = 'api' then coalesce(p_on, app_today()) else balance_on end
  where id = p_resource;
  insert into resource_stock (resource_id, qty, unit_price, supplier, note, expense_request_id, received_on, created_by)
  values (p_resource, p_qty, p_unit_price, sp, nt, p_request, coalesce(p_on, app_today()), app_uid()) returning id into sid;
  -- 按这笔支出预填的草稿视为用上
  update expense_draft set status = 'used', expense_request_id = p_request, closed_by = app_uid(), closed_at = now(), close_note = '已入库'
  where status = 'open' and resource_id = p_resource and budget_line_id = (select budget_line_id from expense_request where id = p_request);
  return sid;
end $$;

-- ---------- 5. 到货按资源编号对应 ----------
create or replace function receive_line_item(p_item uuid, p_qty numeric default null, p_unit_price numeric default null, p_supplier text default null, p_on date default null, p_resource uuid default null, p_unit uuid default null, p_request uuid default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare i budget_line_item; rq expense_request; r resource; qy numeric; pr numeric; sp text := nullif(btrim(coalesce(p_supplier, '')), ''); sid uuid;
begin
  perform need_role('finance','director');
  perform res_ops_gate();
  select * into i from budget_line_item where id = p_item for update;
  if not found then raise exception '资源计划里没有这一项'; end if;
  if i.received_at is not null then raise exception '「%」已登记到货', i.name; end if;
  if p_request is not null then
    select * into rq from expense_request where id = p_request and line_item_id = p_item and status in ('committed','at_school','posted');
    if not found then raise exception '所选支出申请不是买这一项的，或者还没有批准'; end if;
  else
    select * into rq from expense_request where line_item_id = p_item and status in ('committed','at_school','posted') order by created_at desc limit 1;
    if not found then raise exception '「%」还没有批准的支出申请：采购先提支出申请、选这一项资源计划，批准后再登记到货', i.name; end if;
  end if;
  qy := coalesce(p_qty, i.qty); pr := coalesce(p_unit_price, i.unit_price);
  if qy <= 0 or qy <> trunc(qy) then raise exception '到货数量要填大于 0 的整数'; end if;
  if pr < 0 then raise exception '单价不能小于 0'; end if;
  if length(sp) > 60 then raise exception '供应商不超过 60 个字'; end if;
  if coalesce(p_resource, i.resource_id) is not null then
    select * into r from resource where id = coalesce(p_resource, i.resource_id) for update;
    if not found or r.kind <> 'asset' then raise exception '所选资源不存在或不是资产'; end if;
  else
    -- 没选资源、计划项也没挂资源的，新建一项资源；不再按名称并到同名资源上（同名的不同设备会混在一起）
    insert into resource (kind, name, spec, unit_price, total, unit) values ('asset', i.name, i.spec, pr, 0, null) returning * into r;
  end if;
  update resource set total = coalesce(total, 0) + qy, unit_price = pr where id = r.id;
  update budget_line_item set resource_id = r.id where id = p_item;
  insert into resource_stock (resource_id, qty, unit_price, supplier, expense_request_id, received_on, created_by, source, unit_id, line_item_id)
  values (r.id, qy, pr, sp, rq.id, coalesce(p_on, app_today()), app_uid(), 'budget', coalesce(p_unit, i.unit_id), p_item) returning id into sid;
  return sid;
end $$;

-- ---------- 6. 盘点差额挂到支出或报损 ----------
alter table year_check add column if not exists expense_request_id uuid references expense_request(id);
alter table year_check add column if not exists writeoff boolean not null default false;
alter table year_check add column if not exists settle_note text check (settle_note is null or length(settle_note) <= 300);
alter table year_check add column if not exists settled_by uuid;
alter table year_check add column if not exists settled_at timestamptz;

create or replace function link_year_check(p_year integer, p_resource uuid, p_request uuid, p_writeoff boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare k year_check; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('resource.manage');
  select * into k from year_check where year = p_year and resource_id = p_resource for update;
  if not found then raise exception '这项资源本年度还没有盘点'; end if;
  if k.actual = k.book then raise exception '账实相符，没有差额要挂'; end if;
  if (select stage from budget_year where year = p_year) = 'closed' then raise exception '% 年度已决算，盘点结果不得修改', p_year; end if;
  if p_request is null and not coalesce(p_writeoff, false) then raise exception '差额须挂到一笔支出申请，或记为报损'; end if;
  if p_request is not null and coalesce(p_writeoff, false) then raise exception '支出和报损只能选一个'; end if;
  if p_request is not null and not exists (select 1 from expense_request where id = p_request) then raise exception '支出申请不存在'; end if;
  if coalesce(p_writeoff, false) and nt is null then raise exception '报损须写明原因'; end if;
  if length(nt) > 300 then raise exception '说明不超过 300 个字'; end if;
  update year_check set expense_request_id = p_request, writeoff = coalesce(p_writeoff, false), settle_note = nt, settled_by = app_uid(), settled_at = now()
  where id = k.id;
  perform emit_event('year_check', k.id, case when p_request is null then 'written_off' else 'linked' end, null, null,
    jsonb_build_object('resource_id', p_resource, 'diff', k.actual - k.book, 'expense_request_id', p_request));
end $$;

create or replace view api.year_check as
 SELECT y.year,
    r.id AS resource_id,
    r.kind,
    r.name AS resource_name,
    r.unit,
        CASE
            WHEN (r.kind = 'api'::text) THEN COALESCE(r.balance, (0)::numeric)
            ELSE COALESCE(r.total, (1)::numeric)
        END AS book_now,
    k.book,
    k.actual,
    (k.actual - k.book) AS diff,
    k.note,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = k.checked_by)) AS checked_by_name,
    k.checked_at,
    k.expense_request_id,
    ( SELECT x.title FROM expense_request x WHERE x.id = k.expense_request_id) AS expense_title,
    k.writeoff,
    k.settle_note,
    k.settled_at
   FROM ((budget_year y
     CROSS JOIN resource r)
     LEFT JOIN year_check k ON (((k.year = y.year) AND (k.resource_id = r.id))))
  WHERE (has_perm('read.resource'::text) AND (y.stage = ANY (ARRAY['issued'::text, 'closed'::text])) AND (r.active OR (k.id IS NOT NULL)));

-- ---------- 7. 待办与集群开户提醒 ----------
create or replace view todo_src_e_res_approve as
  select u.id as user_id, 'resource_approve'::text as kind, 'resource_request'::text as obj_kind, q.id as obj_id,
         format('资源申领待批准：%s', left(q.purpose, 40)) as title, '#/resource/pool'::text as link, coalesce(q.reviewed_at, q.created_at) as since, null::date as due
  from resource_request q join app_user u on u.active and u.id <> q.requested_by and user_perm(u.id, 'resource.approve')
  where q.status = 'reviewed';

create or replace view todo_src_e_res_fulfil as
  select u.id as user_id, 'resource_fulfil'::text as kind, 'resource_request'::text as obj_kind, q.id as obj_id,
         format('资源申领待分发：%s%s', left(q.purpose, 40), case when res_free(q.resource_id) is not null and res_free(q.resource_id) <= 0 then '（库存不足，等采购）' else '' end) as title,
         '#/resource/pool'::text as link, q.decided_at as since, null::date as due
  from resource_request q join app_user u on u.active and user_perm(u.id, 'resource.grant')
  where q.status = 'approved'
    and (e_param('resource_ops_roles', 'perm') <> 'finance_only' or u.role in ('finance', 'director'));

create or replace view todo_src_e_purchase as
  select d_user as user_id, 'purchase_draft'::text as kind, 'expense_draft'::text as obj_kind, d.id as obj_id,
         format('按草稿提交支出申请：%s', d.title) as title, '#/resource/pool'::text as link, d.created_at as since, null::date as due
  from expense_draft d cross join lateral (select coalesce((select assignee from task where id = d.task_id), purchase_assignee()) as d_user) x
  where d.status = 'open' and d_user is not null;

create or replace view todo_src_e_check_diff as
  select u.id as user_id, 'check_diff'::text as kind, 'year_check'::text as obj_kind, k.id as obj_id,
         format('%s 年盘点「%s」差额 %s 未挂支出或报损', k.year, r.name, trim_scale(k.actual - k.book)) as title, '#/resource/stock'::text as link, k.checked_at as since, null::date as due
  from year_check k join resource r on r.id = k.resource_id join budget_year y on y.year = k.year
  join app_user u on u.active and user_perm(u.id, 'resource.manage')
  where k.actual <> k.book and k.expense_request_id is null and not k.writeoff and y.stage <> 'closed';

create or replace function trg_cluster_request_notice() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare nm text; u uuid;
begin
  if tg_op = 'INSERT' then
    select name into nm from app_user where id = new.user_id;
    perform emit_event('cluster_request', new.id, 'created', null, 'open', jsonb_build_object('user_id', new.user_id, 'username', new.username));
    for u in select id from app_user where active and (user_perm(id, 'resource.grant') or user_perm(id, 'cluster.sync')) loop
      perform e_tell(u, format('%s 申请开集群账号（用户名 %s），集群同步程序下一轮开通；没开通的会回报原因', coalesce(nm, '成员'), new.username), '#/resource/cluster');
    end loop;
  elsif new.status is distinct from old.status then
    perform emit_event('cluster_request', new.id, case new.status when 'done' then 'done' when 'failed' then 'failed' when 'cancelled' then 'cancelled' else new.status end, old.status, new.status);
  end if;
  return null;
end $$;
drop trigger if exists cluster_request_notice on cluster_request;
create trigger cluster_request_notice after insert or update of status on cluster_request for each row execute function trg_cluster_request_notice();

-- ---------- 4. 分配到期：提前提醒，到期收回 ----------
create or replace function e_alloc_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare a record; n int := 0; d int := e_param('alloc_expiry_notice_days', '7')::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for a in select x.id, x.user_id, x.to_date, r.name, r.kind from resource_allocation x join resource r on r.id = x.resource_id
           where x.returned_on is null and x.to_date is not null and x.to_date >= app_today() and x.to_date <= app_today() + d loop
    if e_once('alloc_expiry:' || a.id || ':' || a.to_date) then
      perform e_tell(a.user_id, format('你名下的「%s」%s 到期，到期后自动收回%s。要续用请找资源岗。', a.name, to_char(a.to_date, 'YYYY-MM-DD'),
        case when a.kind = 'api' then '，发给你的密钥随之作废' else '，请按时归还' end), '#/resource');
      n := n + 1;
    end if;
  end loop;
  if e_param('alloc_auto_reclaim', 'on') = 'on' then
    for a in select x.id, x.user_id, x.to_date, r.name, r.kind from resource_allocation x join resource r on r.id = x.resource_id
             where x.returned_on is null and x.to_date is not null and x.to_date < app_today() for update of x loop
      update resource_allocation set returned_on = a.to_date where id = a.id;
      perform emit_event('allocation', a.id, 'returned', 'active', 'returned', jsonb_build_object('by', 'expiry'));
      perform e_tell(a.user_id, format('你名下的「%s」已于 %s 到期，系统已登记收回%s', a.name, to_char(a.to_date, 'YYYY-MM-DD'),
        case when a.kind = 'api' then '，密钥作废' else '；实物请交还资源岗' end), '#/resource');
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;

create or replace function resource_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return e_cluster_tick() + e_alloc_tick();
end $$;

select rebuild_my_todo();
