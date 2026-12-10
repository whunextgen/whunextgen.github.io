-- 经费主线（联动修改 a）之三：核定数调整都写同一个事件、同样通知；核定数比已放的多的行进「待补放」
-- 核定数调整留哪条路还没定（计划 4-9），六条路都不删：revise_fixed（复盘页、联席会议决议执行）、adjust_fixed（下达前）、
-- adjust_budget_line（录学校批复时）、apply_shift（调剂）、approve_request（超预算支出批准）、decide_line_adjust（驳回行调整通过）。
-- 每条路改完核定数都调 line_fixed_changed：写 budget_line.fixed_changed 事件（带路径、原数、新数、原因），由同一个处理函数通知课题负责人，
-- 再核对这一行要不要补放。
-- 待补放：课题已核算完成、不是算力行、没驳回，核定数 > 已放。进入时写 budget_line.topup_needed，私信持 budget.issue 的人并进其待办；
-- 放够了（放法变动时核对）写 budget_line.topped_up。

alter table project_budget_line add column if not exists topup_since timestamptz;
alter table project_budget_line add column if not exists topup_src text;

create or replace function fixed_path_label(p text) returns text language sql immutable as $$
  select case p when 'revise' then '复盘调整' when 'fixed_change' then '联席会议决议' when 'adjust_fixed' then '下达前调整'
    when 'adjust_line' then '录学校批复时调整' when 'shift' then '预算调剂' when 'over_budget' then '超预算支出批准'
    when 'line_adjust' then '驳回行调整通过' when 'settle' then '经费卡结清' when 'issue' then '核算完成' else coalesce(p, '调整') end
$$;

-- 课题负责人：预算行所在课题的负责人；挂在课题下的研究单元的，连同课题负责人
create or replace function line_owners(p_line uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct x from (
    select p.owner_id as x from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id where l.id = p_line
    union all
    select pp.owner_id from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id join project pp on pp.id = p.parent_id where l.id = p_line) s
  where x is not null
$$;
revoke execute on function line_owners(uuid) from public;

-- 核对一行要不要补放（只进入或离开「待补放」时写事件）
create or replace function line_topup_check(p_line uuid, p_src text default null) returns void
language plpgsql security definer set search_path = public as $$
declare l v_line; pl project_budget_line; iss timestamptz; need boolean;
begin
  select * into l from v_line where id = p_line;
  if not found then return; end if;
  select * into pl from project_budget_line where id = p_line;
  select b.issued_at into iss from project_budget b where b.id = pl.budget_id;
  need := iss is not null and l.rejected_at is null and not line_is_coin(p_line) and coalesce(l.fixed, 0) > l.allocated + 0.005;
  if need and pl.topup_since is null then
    update project_budget_line set topup_since = now(), topup_src = p_src where id = p_line;
    perform emit_event('budget_line', p_line, 'topup_needed', 'placed', 'topup',
      jsonb_build_object('src', p_src, 'fixed', l.fixed, 'allocated', l.allocated, 'gap', coalesce(l.fixed, 0) - l.allocated, 'year', l.year, 'project_id', l.project_id));
  elsif not need and pl.topup_since is not null then
    update project_budget_line set topup_since = null, topup_src = null where id = p_line;
    perform emit_event('budget_line', p_line, 'topped_up', 'topup', 'placed',
      jsonb_build_object('fixed', l.fixed, 'allocated', l.allocated, 'year', l.year, 'project_id', l.project_id));
  end if;
end $$;
revoke execute on function line_topup_check(uuid, text) from public;

-- 六条路共用：写事件，核对补放
create or replace function line_fixed_changed(p_line uuid, p_old numeric, p_new numeric, p_path text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare pth text := coalesce(nullif(current_setting('app.fixed_path', true), ''), p_path);
begin
  if p_old is not distinct from p_new then return; end if;
  perform emit_event('budget_line', p_line, 'fixed_changed', p_old::text, p_new::text,
    jsonb_build_object('path', pth, 'old', p_old, 'new', p_new, 'note', p_note));
  perform line_topup_check(p_line, pth);
end $$;
revoke execute on function line_fixed_changed(uuid, numeric, numeric, text, text) from public;

-- 处理函数：核定数调整，通知课题负责人（各条路一样）
create or replace function a_on_fixed_changed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare l record; who uuid;
begin
  select b.year, p.name as pname, pl.purpose into l from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = e.obj_id;
  if not found then return; end if;
  for who in select line_owners(e.obj_id) loop
    perform notify_user_link(who, format('课题「%s」%s 年度预算行「%s」核定数调整（%s）：%s 元 → %s 元%s', l.pname, l.year, l.purpose, fixed_path_label(e.data->>'path'),
      to_char(coalesce((e.data->>'old')::numeric, 0), 'FM999,999,990.00'), to_char(coalesce((e.data->>'new')::numeric, 0), 'FM999,999,990.00'),
      coalesce('。原因：' || nullif(e.data->>'note', ''), '')), '#/project/' || (select b.project_id from project_budget_line pl join project_budget b on b.id = pl.budget_id where pl.id = e.obj_id), null);
  end loop;
end $$;

-- 处理函数：进入待补放，私信持 budget.issue 的人
create or replace function a_on_topup_needed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare l record; h record;
begin
  select b.year, p.name as pname, pl.purpose into l from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = e.obj_id;
  if not found then return; end if;
  for h in select * from budget_issue_holders() loop
    perform notify_user_link(h.id, format('待补放：课题「%s」%s 年度预算行「%s」核定数 %s 元，已放 %s 元，差 %s 元（%s）。请在年度预算第 04 步补放到项目·科目，已下达的挂上卡',
      l.pname, l.year, l.purpose, to_char((e.data->>'fixed')::numeric, 'FM999,999,990.00'), to_char((e.data->>'allocated')::numeric, 'FM999,999,990.00'),
      to_char((e.data->>'gap')::numeric, 'FM999,999,990.00'), fixed_path_label(e.data->>'src')), '#/budget-year/' || l.year || '/04', '去补放');
  end loop;
end $$;
revoke execute on function a_on_fixed_changed(object_event), a_on_topup_needed(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('budget_line', 'fixed_changed', 'a_on_fixed_changed', '核定数调整：六条路同一通知'),
  ('budget_line', 'topup_needed', 'a_on_topup_needed', '待补放：私信持 budget.issue 的人')
on conflict do nothing;

-- 放法变动：放够了就离开待补放（只离开，不进入：调整过程中先删放法再改核定数，不能误报）
create or replace function trg_alloc_topup() returns trigger
language plpgsql security definer set search_path = public as $$
declare lid uuid := coalesce(new.line_id, old.line_id);
begin
  if exists (select 1 from project_budget_line where id = lid and topup_since is not null) then perform line_topup_check(lid, null); end if;
  if tg_op = 'UPDATE' and new.line_id is distinct from old.line_id and exists (select 1 from project_budget_line where id = old.line_id and topup_since is not null) then
    perform line_topup_check(old.line_id, null);
  end if;
  return null;
end $$;
drop trigger if exists alloc_topup on budget_allocation;
create trigger alloc_topup after insert or update or delete on budget_allocation for each row execute function trg_alloc_topup();

-- 待办：待补放，给持 budget.issue 的人
create or replace view todo_src_a_topup as
  select h.id as user_id, 'budget_topup'::text as kind, 'budget_line'::text as obj_kind, pl.id as obj_id,
         format('待补放：%s · %s，差 %s 元', p.name, pl.purpose, to_char(coalesce(v.fixed, 0) - v.allocated, 'FM999,999,990.00')) as title,
         '#/budget-year/' || b.year || '/04' as link, pl.topup_since as since, null::date as due
  from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id
    join v_line v on v.id = pl.id
    cross join lateral (select u.id from app_user u where u.active and user_perm(u.id, 'budget.issue')) h
  where pl.topup_since is not null;

-- ---------- 六条路 ----------
create or replace function public.revise_fixed(p_line uuid, p_amount numeric, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare l v_line; y budget_year; s numeric; over numeric; a record; cut numeric; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('director');
  select * into l from v_line where id = p_line;
  if not found then raise exception '预算行不存在'; end if;
  y := lock_year(l.year);
  if y.stage <> 'issued' then raise exception '预算下达后、年度决算前方可调整核定数'; end if;
  if p_amount is null or p_amount < 0 then raise exception '金额不得为空，且不得为负'; end if;
  if n is null then raise exception '请填写调整原因'; end if;
  if p_amount = l.fixed then raise exception '金额未变化'; end if;
  if p_amount < l.used then raise exception '该预算行已使用 %，核定数不得低于该数', l.used; end if;
  select coalesce(sum(fixed), 0) - l.fixed + p_amount into s from v_line where year = l.year;
  if s > y.fixed_total then raise exception '调整后各研究单元核定数合计 % 超过年度总预算 %', s, y.fixed_total; end if;
  over := l.allocated - p_amount;
  if over > 0 then
    for a in select x.id, x.amount, x.used from v_alloc x left join fund_card k on k.id = x.card_id where x.line_id = p_line
             order by (k.id is not null), case k.end_rule when 'carry' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date) desc loop
      exit when over <= 0;
      cut := least(over, a.amount - a.used);
      if cut >= a.amount then delete from budget_allocation where id = a.id;
      elsif cut > 0 then update budget_allocation set amount = amount - cut where id = a.id;
      end if;
      over := over - greatest(cut, 0);
    end loop;
  end if;
  update project_budget_line set fixed = p_amount where id = p_line;
  insert into budget_revision (line_id, old_amount, new_amount, note, revised_by) values (p_line, l.fixed, p_amount, n, app_uid());
  perform line_fixed_changed(p_line, l.fixed, p_amount, 'revise', n);
end $function$;

create or replace function public.execute_fixed_change(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare c fixed_change; m motion;
begin
  perform need_role('director');
  select * into c from fixed_change where id = p_id for update;
  if not found or c.status <> 'approved' then raise exception '只有联席会议决议已生效的申请可以执行'; end if;
  select * into m from motion where ref_kind = 'fixed_change' and ref_id = p_id and status = 'effective' order by effective_at desc limit 1;
  perform set_config('app.fixed_path', 'fixed_change', true);
  perform revise_fixed(c.line_id, c.amount_to, format('联席会议第 %s 号决议：%s', m.seq, left(c.reason, 200)));
  perform set_config('app.fixed_path', '', true);
  update fixed_change set status = 'done', done_by = app_uid(), done_at = now() where id = p_id;
  perform notify_user(c.requested_by, format('预算已按联席会议决议调整：核定数 %s 元 → %s 元', c.amount_from, c.amount_to));
end $function$;

create or replace function public.adjust_fixed(p_id uuid, p_amount numeric, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare l project_budget_line; b project_budget; y budget_year; p project; big uuid; cap numeric; tot numeric; al numeric; over numeric; a record; cut numeric;
        n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  select * into l from project_budget_line where id = p_id for update;
  if not found then raise exception '该预算行不存在'; end if;
  if l.rejected_at is not null then raise exception '该行已驳回，等课题负责人调整、审核通过'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage = 'issued' then raise exception '已登记学校下达，核定数的调整由中心负责人在年度预算第 08 步复盘办理'; end if;
  if y.stage <> 'fixed' then raise exception '年度评定完成之后、登记学校下达之前方可调整核定数'; end if;
  if b.status <> 'submitted' then raise exception '该课题预算尚未提交，请直接修改明细'; end if;
  if b.issued_at is not null then raise exception '该课题已核算完成。请先在「按课题核算」中撤回核算，调整后再点「核算完成」'; end if;
  if p_amount is null or p_amount < 0 then raise exception '金额不得为空，且不得为负'; end if;
  if n is null then raise exception '请填写调整原因'; end if;
  if p_amount = coalesce(l.fixed, 0) then raise exception '金额未变化'; end if;
  select * into p from project where id = b.project_id;
  big := coalesce(p.parent_id, p.id);
  cap := topic_fixed_cap(b.year, big);
  if cap is not null then
    select coalesce(sum(coalesce(x.fixed, 0)), 0) - coalesce(l.fixed, 0) + p_amount into tot
    from project_budget_line x join project_budget xb on xb.id = x.budget_id join project xp on xp.id = xb.project_id
    where xb.year = b.year and xb.status = 'submitted' and (xp.id = big or xp.parent_id = big);
    if tot > cap then raise exception '调整后本课题核定数合计 % 超过档次金额 %，超出 %', tot, cap, tot - cap; end if;
  end if;
  select coalesce(sum(amount), 0) into al from budget_allocation where line_id = p_id;
  over := al - p_amount;
  if over > 0 then
    for a in select x.id, x.amount from budget_allocation x left join fund_card k on k.id = x.card_id where x.line_id = p_id
             order by (k.id is not null), case k.end_rule when 'carry' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date) desc loop
      exit when over <= 0;
      cut := least(over, a.amount);
      if cut >= a.amount then delete from budget_allocation where id = a.id; else update budget_allocation set amount = amount - cut where id = a.id; end if;
      over := over - cut;
    end loop;
  end if;
  update project_budget_line set fixed = p_amount, adjust_note = n where id = p_id;
  insert into budget_revision (line_id, old_amount, new_amount, note, revised_by) values (p_id, coalesce(l.fixed, 0), p_amount, n, app_uid());
  perform line_fixed_changed(p_id, coalesce(l.fixed, 0), p_amount, 'adjust_fixed', n);
end $function$;

create or replace function public.adjust_budget_line(p_id uuid, p_amount numeric, p_note text DEFAULT NULL::text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare l project_budget_line; b project_budget; y budget_year; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  select * into l from project_budget_line where id = p_id;
  if not found then raise exception '该预算行不存在'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if b.status <> 'submitted' then raise exception '该研究单元预算尚未提交，未纳入汇总'; end if;
  if p_amount is null or p_amount < 0 then raise exception '金额不得为空，且不得为负'; end if;
  if y.stage = 'summary' then
    if p_amount <> l.q1 + l.q2 + l.q3 + l.q4 and n is null then raise exception '申请数与申报数不一致时，请填写原因'; end if;
    update project_budget_line set applied = p_amount, adjust_note = case when p_amount = l.q1 + l.q2 + l.q3 + l.q4 then null else n end where id = p_id;
  elsif y.stage = 'granted' then
    update project_budget_line set fixed = p_amount where id = p_id;
    perform line_fixed_changed(p_id, l.fixed, p_amount, 'adjust_line', n);
  else
    raise exception '当前阶段不可调整金额';
  end if;
end $function$;

create or replace function public.apply_shift(p_shift uuid)
 returns void language plpgsql as $function$
declare s budget_shift; f v_line; t v_line; over numeric; a record; cut numeric; fn text; tn text; word text;
begin
  select * into s from budget_shift where id = p_shift;
  select * into f from v_line where id = s.from_line;
  select * into t from v_line where id = s.to_line;
  if f.id is null or t.id is null then raise exception '预算行不存在'; end if;
  if coalesce(f.fixed, 0) - f.used < s.amount then
    raise exception '调出预算行核定 %，已用 %，剩余 %，不足以调出 %', coalesce(f.fixed, 0), f.used, coalesce(f.fixed, 0) - f.used, s.amount;
  end if;
  -- 调出的一行多下达的部分收回，先收可结转的卡
  over := f.allocated - (f.fixed - s.amount);
  if over > 0 then
    for a in select x.id, x.amount, x.used from v_alloc x left join fund_card k on k.id = x.card_id where x.line_id = f.id
             order by (k.id is not null), case k.end_rule when 'carry' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date) desc loop
      exit when over <= 0;
      cut := least(over, a.amount - a.used);
      if cut >= a.amount then delete from budget_allocation where id = a.id;
      elsif cut > 0 then update budget_allocation set amount = amount - cut where id = a.id;
      end if;
      over := over - greatest(cut, 0);
    end loop;
  end if;
  update project_budget_line set fixed = fixed - s.amount where id = f.id;
  update project_budget_line set fixed = coalesce(fixed, 0) + s.amount where id = t.id;
  if s.to_project is null then
    word := '科目间调剂'; fn := f.purpose; tn := t.purpose;
  else
    word := '跨研究单元调剂';
    select name || ' · ' || f.purpose into fn from project where id = f.project_id;
    select name || ' · ' || t.purpose into tn from project where id = t.project_id;
  end if;
  insert into budget_revision (line_id, old_amount, new_amount, note, revised_by) values
    (f.id, f.fixed, f.fixed - s.amount, word || '，调出到「' || tn || '」：' || s.note, s.requested_by),
    (t.id, coalesce(t.fixed, 0), coalesce(t.fixed, 0) + s.amount, word || '，从「' || fn || '」调入：' || s.note, s.requested_by);
  perform line_fixed_changed(f.id, f.fixed, f.fixed - s.amount, 'shift', word || '，调出到「' || tn || '」：' || s.note);
  perform line_fixed_changed(t.id, coalesce(t.fixed, 0), coalesce(t.fixed, 0) + s.amount, 'shift', word || '，从「' || fn || '」调入：' || s.note);
end $function$;

create or replace function public.approve_request(p_req uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare r expense_request; a numeric; l v_line; y budget_year; need numeric; s numeric;
begin
  perform need_role('director');
  select * into r from expense_request where id = p_req;
  if r.card_id is not null then perform lock_card(r.card_id); end if;
  select * into r from expense_request where id = p_req for update;
  if r.status <> 'pending' then raise exception '该申请不在待审批状态'; end if;
  if r.step is not null and r.step <> 'director' then
    raise exception '该申请当前%，无需中心负责人审批', case r.step when 'confirm' then '待研究单元负责人确认' else '待财务岗核对' end;
  end if;
  perform sod_self('request.approve', r.requested_by, '支出申请');
  if r.step is null then
    if r.card_id is null then raise exception '该预算行还没有经费卡，学校下达登记卡号后再批'; end if;
    a := avail(r.card_id, r.subject_id);
    if r.amount > a then raise exception '无法批准：可用 %，不足 %', a, r.amount; end if;
    update expense_request set status = 'committed', approved_by = app_uid(), updated_at = now() where id = p_req;
    perform log_event(p_req, 'approve');
    return;
  end if;
  select * into l from v_line where id = r.budget_line_id;
  need := least(r.amount, greatest(l.used - coalesce(l.fixed, 0), 0));
  if need > 0 then
    if r.card_id is null then raise exception '该预算行还没有经费卡，学校下达登记卡号后再批'; end if;
    y := lock_year(l.year);
    if y.stage <> 'issued' and not line_live(l.id) then raise exception '% 年度预算不在执行期，不得再批准超预算支出', l.year; end if;
    select coalesce(sum(fixed), 0) + need into s from v_line where year = l.year;
    if s > y.fixed_total then
      raise exception '无法批准：该笔超出预算 %，批准后各研究单元核定数合计 % 超过年度总预算 %。请先调减其他预算行，或调高年度总预算', need, s, y.fixed_total;
    end if;
    update project_budget_line set fixed = coalesce(fixed, 0) + need where id = l.id;
    insert into budget_revision (line_id, old_amount, new_amount, note, revised_by)
    values (l.id, coalesce(l.fixed, 0), coalesce(l.fixed, 0) + need, format('超预算支出 %s 经中心负责人批准', coalesce(r.code, r.title)), app_uid());
    update budget_allocation set amount = amount + need where line_id = l.id and card_id = r.card_id and subject_id = r.subject_id;
    if not found then
      insert into budget_allocation (line_id, card_id, subject_id, amount) values (l.id, r.card_id, r.subject_id, need);
    end if;
    perform line_fixed_changed(l.id, coalesce(l.fixed, 0), coalesce(l.fixed, 0) + need, 'over_budget', format('超预算支出 %s 经中心负责人批准', coalesce(r.code, r.title)));
  end if;
  update expense_request set step = 'check', approved_by = app_uid(), updated_at = now() where id = p_req;
  perform log_event(p_req, 'approve', case when need > 0 then format('超出预算 %s 元，已调高该预算行核定数', to_char(need, 'FM999,999,999,990.00')) end);
end $function$;

create or replace function public.decide_line_adjust(p_id uuid, p_ok boolean, p_note text DEFAULT NULL::text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare a budget_line_adjust; l project_budget_line; b project_budget; y budget_year; p project; amt numeric; who uuid; msg text;
        n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  select * into a from budget_line_adjust where id = p_id for update;
  if not found then raise exception '调整不存在'; end if;
  if a.status <> 'pending' then raise exception '该调整已审核'; end if;
  select * into l from project_budget_line where id = a.line_id for update;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可审核'; end if;
  select * into p from project where id = b.project_id;
  if p_ok then
    perform sod_self('budget.issue', a.submitted_by, '预算行调整');
    amt := a.q1 + a.q2 + a.q3 + a.q4;
    perform line_adjust_cap(l.id, amt);
    update project_budget_line set category_id = a.category_id, purpose = a.purpose, q1 = a.q1, q2 = a.q2, q3 = a.q3, q4 = a.q4, fixed = amt,
           adjust_note = a.note, rejected_at = null, rejected_by = null, reject_note = null where id = l.id;
    if amt is distinct from coalesce(l.fixed, 0) then
      insert into budget_revision (line_id, old_amount, new_amount, note, revised_by) values (l.id, coalesce(l.fixed, 0), amt, '驳回后调整：' || a.note, app_uid());
    end if;
    update budget_line_adjust set status = 'approved', decided_by = app_uid(), decided_at = now(), decide_note = n where id = p_id;
    perform emit_event('budget_line', l.id, 'adjust_approved', 'adjust_pending', 'placed', jsonb_build_object('adjust_id', p_id, 'old_fixed', l.fixed, 'new_fixed', amt, 'note', n));
    -- 通过后的行由课题负责人在下面的私信里得知，核定数的变动走统一事件；这里已经私信，事件处理不再重复（notice_dup 十分钟内同文去重）
    perform line_fixed_changed(l.id, coalesce(l.fixed, 0), amt, 'line_adjust', a.note);
    msg := format('课题「%s」%s 年度预算行「%s」的调整已通过，核定数 %s%s', p.name, b.year, a.purpose, to_char(amt, 'FM999,999,990.00'),
                  case when amt > 0 then '，等财务岗重新核算' else '，这一行撤掉' end);
  else
    if n is null then raise exception '退回须填写原因'; end if;
    update budget_line_adjust set status = 'returned', decided_by = app_uid(), decided_at = now(), decide_note = n where id = p_id;
    perform emit_event('budget_line', l.id, 'adjust_returned', 'adjust_pending', 'rejected', jsonb_build_object('adjust_id', p_id, 'note', n));
    msg := format('课题「%s」%s 年度预算行「%s」的调整已退回：%s。请在课题页重新调整', p.name, b.year, l.purpose, n);
  end if;
  for who in select distinct x from (select a.submitted_by as x union select p.owner_id union select owner_id from project where id = p.parent_id) s where x is not null loop
    perform notify_user(who, msg);
  end loop;
end $function$;

-- 核算完成：写事件；有核定数比已放多的行（算力行除外）进待补放。撤回核算：写事件，通知课题负责人和成员
create or replace function public.issue_topic(p_year integer, p_project uuid, p_note text DEFAULT NULL::text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare y budget_year; b project_budget; p project; short numeric; bad text; who uuid; ln uuid;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度预算核定之后才能按课题下达', p_year; end if;
  select * into p from project where id = p_project;
  select * into b from project_budget where year = p_year and project_id = p_project for update;
  if not found or b.status <> 'submitted' then raise exception '「%」的 % 年度预算尚未提交', coalesce(p.name, '该课题'), p_year; end if;
  if b.issued_at is not null then raise exception '「%」已下达', p.name; end if;
  if not exists (select 1 from v_line where year = p_year and project_id = p_project and coalesce(fixed, 0) > 0) then raise exception '「%」没有核定的明细', p.name; end if;
  select string_agg(format('%s「%s」还差 %s 元%s', c.name, v.purpose, to_char(v.fixed - v.allocated, 'FM999,999,990.00'), case when v.rejected_at is not null then '（已驳回）' end), '、') into bad
  from v_line v join budget_category c on c.id = v.category_id where v.year = p_year and v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated and (v.rejected_at is not null or not line_is_coin(v.id));
  if bad is not null then
    raise exception '以下预算行尚未放完：%。请先在第 04 步核算表里放到项目·科目上；驳回的行要等课题负责人调整、审核通过后再放，再点「核算完成」', bad;
  end if;
  update project_budget set issued_at = now(), issued_by = app_uid(), issue_note = nullif(btrim(coalesce(p_note, '')), '') where id = b.id;
  perform emit_event('topic', p_project, 'issued', 'submitted', 'issued', jsonb_build_object('year', p_year, 'budget_id', b.id));
  for ln in select id from project_budget_line where budget_id = b.id loop perform line_topup_check(ln, 'issue'); end loop;
  for who in select distinct x from (select p.owner_id x union select u.owner_id from project u where u.parent_id = p_project and u.active
             union select m.user_id from project_member m join project u on u.id = m.project_id where (u.id = p_project or u.parent_id = p_project) and u.active and m.left_on is null) s
           where x is not null loop
    perform notify_user(who, format('课题「%s」%s 年度预算已由财务岗核算完成，课题及其研究单元现在可以提交支出申请', p.name, p_year));
  end loop;
end $function$;

create or replace function public.unissue_topic(p_year integer, p_project uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare b project_budget; p project; who uuid;
begin
  perform need_role('finance','director');
  select * into b from project_budget where year = p_year and project_id = p_project for update;
  if not found or b.issued_at is null then raise exception '该课题尚未核算完成'; end if;
  if exists (select 1 from v_line where year = p_year and project_id = p_project and (used > 0 or pending > 0)) then raise exception '已有支出或在办的申请，不能撤回核算'; end if;
  if exists (select 1 from budget_year where year = p_year and stage = 'issued') then raise exception '已登记学校下达，不能单独撤回核算'; end if;
  update project_budget set issued_at = null, issued_by = null, issue_note = null where id = b.id;
  update project_budget_line set topup_since = null, topup_src = null where budget_id = b.id and topup_since is not null;
  perform emit_event('topic', p_project, 'unissued', 'issued', 'submitted', jsonb_build_object('year', p_year, 'budget_id', b.id));
  select * into p from project where id = p_project;
  for who in select distinct x from (select p.owner_id x union select u.owner_id from project u where u.parent_id = p_project and u.active
             union select m.user_id from project_member m join project u on u.id = m.project_id where (u.id = p_project or u.parent_id = p_project) and u.active and m.left_on is null) s
           where x is not null loop
    perform notify_user(who, format('课题「%s」%s 年度预算的核算已由财务岗撤回，重新核算完成前暂不能提交支出申请', p.name, p_year));
  end loop;
end $function$;

select rebuild_my_todo();
