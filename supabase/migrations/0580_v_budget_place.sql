-- 联动修补第三轮 v 线（经费）之一：驳回行调整通过后「待重放」、放法只留一条路并通知、下达后补放自动挂卡、调剂收回按卡说清。
-- 一、decide_line_adjust 通过后该行进「待重放」（事件 to_state=replay），持 budget.issue 的人的待办 v_line_replay，放够了自动消失；
-- 二、place_lines 放完的行写 topic.lines_placed 事件，v_on_lines_placed 私信课题负责人（allocate_line / allocate_topic / auto_allocate 从 /api 撤下，见 worker）；
-- 三、place_lines / place_api_rows 放到已登记学校下达的项目·科目上，新放法自动挂到那张卡（放得下才挂），记 budget_issue_move 以便撤销登记；
--     同一行同一项目·科目上等卡的支出申请、劳务随之挂卡，经同一事件通知申请人和办理支出的人；
-- 四、apply_shift 收回多放的部分时记下每张卡（或未挂卡的项目·科目）收回多少，写 budget_line.allocation_recalled，v_on_alloc_recalled 私信课题负责人。

-- ---------- 一、待重放 ----------
create or replace function public.decide_line_adjust(p_id uuid, p_ok boolean, p_note text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
    -- 核定数大于 0 的进「待重放」：财务岗在第 04 步重新放到项目·科目上（待办 todo_src_v_line_replay，放够了自动消失）
    perform emit_event('budget_line', l.id, 'adjust_approved', 'adjust_pending', case when amt > 0 then 'replay' else 'placed' end,
      jsonb_build_object('adjust_id', p_id, 'old_fixed', l.fixed, 'new_fixed', amt, 'note', n, 'year', b.year, 'project_id', b.project_id));
    perform line_fixed_changed(l.id, coalesce(l.fixed, 0), amt, 'line_adjust', a.note);
    msg := format('课题「%s」%s 年度预算行「%s」的调整已通过，核定数 %s%s', p.name, b.year, a.purpose, to_char(amt, 'FM999,999,990.00'),
                  case when amt > 0 then '，这一行进入待重放，等财务岗重新放到项目·科目上' else '，这一行撤掉' end);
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

-- 待重放：调整已通过、核定数还没放够、课题还没核算完成（核算完成后的缺口走待补放 budget_topup）
create or replace view todo_src_v_line_replay as
  select h.id as user_id, 'v_line_replay'::text as kind, 'budget_line'::text as obj_kind, pl.id as obj_id,
         format('待重放：%s · %s，调整已通过，核定 %s 元，已放 %s 元', p.name, pl.purpose,
                to_char(coalesce(v.fixed, 0), 'FM999,999,990.00'), to_char(v.allocated, 'FM999,999,990.00')) as title,
         '#/budget-year/' || b.year || '/04' as link, a.decided_at as since, null::date as due
  from project_budget_line pl
  join project_budget b on b.id = pl.budget_id
  join project p on p.id = b.project_id
  join budget_year y on y.year = b.year
  join v_line v on v.id = pl.id
  join lateral (select max(x.decided_at) as decided_at from budget_line_adjust x where x.line_id = pl.id and x.status = 'approved') a on a.decided_at is not null
  cross join lateral budget_issue_holders() h
  where pl.rejected_at is null and b.issued_at is null and y.stage in ('fixed', 'issued')
    and not line_is_coin(pl.id) and coalesce(v.fixed, 0) > v.allocated + 0.005;

-- ---------- 三、挂卡的余地：与 check_cell_alloc 同一算法 ----------
create or replace function public.cell_room(p_card uuid, p_subject uuid)
 returns numeric
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(avail(p_card, p_subject), 0) - coalesce((
    select sum(greatest(x.amount - x.used, 0))
    from v_alloc x join project_budget_line l on l.id = x.line_id join project_budget b on b.id = l.budget_id join budget_year y on y.year = b.year
    where x.card_id = p_card and x.subject_id = p_subject and y.stage <> 'closed'), 0)
$function$;

-- ---------- 二、三：place_lines ----------
create or replace function public.place_lines(p_year integer, p_parts jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare y budget_year; x record; s numeric; lid uuid; n int := 0; keep jsonb; old_amt numeric; new_amt numeric; fx numeric; pid uuid; pur text;
  r record; done jsonb := '{}'::jsonb; carded jsonb := '{}'::jsonb; reqs jsonb := '{}'::jsonb; k text; rid uuid;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '年度评定完成后方可核算'; end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then raise exception '请填写各行放到的项目、科目和金额'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where coalesce(e->>'line_id', '') = '') then raise exception '缺预算行'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where (e->>'amount') is not null and (e->>'amount')::numeric < 0) then raise exception '金额不得为负'; end if;
  -- 各行：属于这一年度、已提交；没驳回；评定完成后（fixed）已核算完成的课题先撤回核算再改
  for x in select v.id, v.year, v.purpose, coalesce(v.fixed, 0) as fixed, v.rejected_at, b.issued_at, p.name as topic
           from (select distinct (e->>'line_id')::uuid as id from jsonb_array_elements(p_parts) e) w
           left join v_line v on v.id = w.id left join project_budget_line pl on pl.id = w.id left join project_budget b on b.id = pl.budget_id left join project p on p.id = b.project_id loop
    if x.id is null or x.year <> p_year then raise exception '预算行不存在，或不属于 % 年度', p_year; end if;
    if x.rejected_at is not null then raise exception '「%」已驳回，先撤销驳回再放', x.purpose; end if;
    if line_is_coin(x.id) then raise exception '「%」：算力与模型接口按季度汇成 API 充值行放，不逐行放', x.purpose; end if;
    if y.stage = 'fixed' and x.issued_at is not null then raise exception '「%」已核算完成，请先撤回核算再改', x.topic; end if;
    select coalesce(sum((e->>'amount')::numeric), 0) into s from jsonb_array_elements(p_parts) e where (e->>'line_id')::uuid = x.id and (e->>'amount') is not null;
    if s > x.fixed then raise exception '「%」放的合计 % 超过核定数 %', x.purpose, s, x.fixed; end if;
  end loop;
  -- 各份：项目在用、科目是这个项目可放的、同一行同一项目·科目不重复
  for x in select (e->>'line_id')::uuid as line_id, (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub, (e->>'amount')::numeric as amount
           from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0 loop
    if x.fp is null or x.sub is null then raise exception '请选择项目和科目'; end if;
    if not exists (select 1 from fund_project where id = x.fp and status = 'active') then raise exception '项目不存在或已结束'; end if;
    if not exists (select 1 from fund_project_subjects(x.fp) t where t.id = x.sub) then
      raise exception '「%」没有科目「%」', (select name from fund_project where id = x.fp), coalesce((select name from template_subject where id = x.sub), '?');
    end if;
  end loop;
  if (select count(*) <> count(distinct (e->>'line_id') || (e->>'fund_project_id') || (e->>'subject_id')) from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0) then
    raise exception '同一行在同一项目·科目上重复列出';
  end if;
  -- 已有支出的（挂了卡的份）不能撤，也不能减到已用以下
  for x in select a.line_id, a.used, f.name as fp, t.name as sub,
                  coalesce((select sum((e->>'amount')::numeric) from jsonb_array_elements(p_parts) e where (e->>'line_id')::uuid = a.line_id
                    and (e->>'fund_project_id')::uuid = a.fund_project_id and (e->>'subject_id')::uuid = a.subject_id and (e->>'amount') is not null), 0) as want
           from v_alloc a join fund_project f on f.id = a.fund_project_id join template_subject t on t.id = a.subject_id
           where a.used > 0 and a.line_id in (select (e->>'line_id')::uuid from jsonb_array_elements(p_parts) e) loop
    if x.want < x.used then raise exception '% · % 上该预算行已使用 %，放的数不得低于该数', x.fp, x.sub, x.used; end if;
  end loop;
  -- 换掉：原来同一项目·科目上挂了卡的，卡留着（有几张的留金额大的那张）
  for lid in select distinct (e->>'line_id')::uuid from jsonb_array_elements(p_parts) e loop
    select coalesce(sum(amount), 0) into old_amt from budget_allocation where line_id = lid;
    select coalesce(jsonb_object_agg(k.fp::text || '|' || k.sub::text, k.card), '{}'::jsonb) into keep
    from (select distinct on (a.fund_project_id, a.subject_id) a.fund_project_id as fp, a.subject_id as sub, a.card_id as card
          from budget_allocation a where a.line_id = lid and a.card_id is not null order by a.fund_project_id, a.subject_id, a.amount desc) k;
    delete from budget_allocation where line_id = lid;
    insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount)
    select lid, w.fp, case when t.card_id is null or t.card_id = w.card then w.card end, w.sub, w.amount
    from (select (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub, round((e->>'amount')::numeric, 2) as amount,
                 (keep->>(((e->>'fund_project_id')::uuid)::text || '|' || ((e->>'subject_id')::uuid)::text))::uuid as card
          from jsonb_array_elements(p_parts) e where (e->>'line_id')::uuid = lid and coalesce((e->>'amount')::numeric, 0) > 0) w
    join template_subject t on t.id = w.sub;
    select b.project_id, pl.purpose, coalesce(pl.fixed, 0) into pid, pur, fx from project_budget_line pl join project_budget b on b.id = pl.budget_id where pl.id = lid;
    k := pid::text;
    -- 已登记学校下达的项目·科目：新放法挂到那张卡上（放得下才挂；放不下的留着不挂，财务岗走预算变更）
    for r in select a.id, a.fund_project_id, a.subject_id, a.amount, i.id as iid, i.card_id, c.card_no, s2.name as sub_name
             from budget_allocation a
             join budget_issue i on i.year = p_year and i.fund_project_id = a.fund_project_id
             join fund_card c on c.id = i.card_id and c.status = 'active'
             join template_subject s2 on s2.id = a.subject_id
             where a.line_id = lid and a.card_id is null and a.subject_id in (select card_subject_ids(i.card_id)) loop
      continue when cell_room(r.card_id, r.subject_id) < r.amount;
      update budget_allocation set card_id = r.card_id where id = r.id;
      carded := jsonb_set(carded, array[k], coalesce(carded->k, '[]'::jsonb) || jsonb_build_object('purpose', pur, 'card_no', r.card_no, 'subject', r.sub_name, 'amount', r.amount));
      -- 同一行同一项目·科目上等卡的支出申请、劳务随之挂上
      for rid in update expense_request set card_id = r.card_id, issue_id = r.iid, updated_at = now()
                 where budget_line_id = lid and fund_project_id = r.fund_project_id and subject_id = r.subject_id and card_id is null
                   and status not in ('rejected', 'released') returning id loop
        reqs := jsonb_set(reqs, array[k], coalesce(reqs->k, '[]'::jsonb) || to_jsonb(rid));
      end loop;
      update labor_entry set card_id = r.card_id, issue_id = r.iid
      where line_id = lid and fund_project_id = r.fund_project_id and subject_id = r.subject_id and card_id is null;
    end loop;
    -- 撤销登记时要摘下的：旧行已删的记录去掉，挂在登记卡上的新行补记
    delete from budget_issue_move m where m.kind = 'line' and m.line_id = lid and not exists (select 1 from budget_allocation a where a.id = m.row_id);
    insert into budget_issue_move (issue_id, kind, row_id, line_id, subject_id)
    select i.id, 'line', a.id, a.line_id, a.subject_id
    from budget_allocation a join budget_issue i on i.year = p_year and i.fund_project_id = a.fund_project_id and i.card_id = a.card_id
    where a.line_id = lid and not exists (select 1 from budget_issue_move m where m.row_id = a.id);
    select coalesce(sum(amount), 0) into new_amt from budget_allocation where line_id = lid;
    if fx > 0 and new_amt >= fx - 0.005 and old_amt < fx - 0.005 then
      done := jsonb_set(done, array[k], coalesce(done->k, '[]'::jsonb) || jsonb_build_object('line_id', lid, 'purpose', pur, 'amount', new_amt));
    end if;
    n := n + 1;
  end loop;
  for x in select distinct a.card_id, a.subject_id from budget_allocation a
           where a.card_id is not null and a.line_id in (select (e->>'line_id')::uuid from jsonb_array_elements(p_parts) e) loop
    perform check_cell_alloc(x.card_id, x.subject_id);
  end loop;
  -- 放完的行、新挂上卡的放法：按课题各写一条事件，由 v_on_lines_placed 通知
  for k in select distinct z from (select jsonb_object_keys(done) z union select jsonb_object_keys(carded) union select jsonb_object_keys(reqs)) s loop
    perform emit_event('topic', k::uuid, 'lines_placed', null, null,
      jsonb_build_object('year', p_year, 'stage', y.stage, 'done', coalesce(done->k, '[]'::jsonb), 'carded', coalesce(carded->k, '[]'::jsonb), 'requests', coalesce(reqs->k, '[]'::jsonb)));
  end loop;
  return n;
end $function$;

create or replace function public.place_api_rows(p_year integer, p_parts jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare y budget_year; x record; s numeric; d numeric; qq int; n int := 0; keep jsonb;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '年度评定完成后方可核算'; end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then raise exception '请填写各季度放到的项目、科目和金额'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where coalesce(e->>'q', '') !~ '^[1-4]$') then raise exception '季度须为 1 到 4'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where (e->>'amount') is not null and (e->>'amount')::numeric < 0) then raise exception '金额不得为负'; end if;
  for x in select (e->>'q')::int as q, (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub
           from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0 loop
    if x.fp is null or x.sub is null then raise exception '请选择项目和科目'; end if;
    if not exists (select 1 from fund_project where id = x.fp and status = 'active') then raise exception '项目不存在或已结束'; end if;
    if not exists (select 1 from fund_project_subjects(x.fp) t where t.id = x.sub) then
      raise exception '「%」没有科目「%」', (select name from fund_project where id = x.fp), coalesce((select name from template_subject where id = x.sub), '?');
    end if;
  end loop;
  if (select count(*) <> count(distinct (e->>'q') || (e->>'fund_project_id') || (e->>'subject_id')) from jsonb_array_elements(p_parts) e where coalesce((e->>'amount')::numeric, 0) > 0) then
    raise exception '同一季度在同一项目·科目上重复列出';
  end if;
  for qq in select distinct (e->>'q')::int from jsonb_array_elements(p_parts) e order by 1 loop
    select coalesce(sum((e->>'amount')::numeric), 0) into s from jsonb_array_elements(p_parts) e where (e->>'q')::int = qq and (e->>'amount') is not null;
    d := api_due(p_year, qq);
    if s > d then raise exception '%放的合计 % 超过应充值 %', api_q_label(qq), s, d; end if;
    select coalesce(jsonb_object_agg(k.fp::text || '|' || k.sub::text, k.card), '{}'::jsonb) into keep
    from (select distinct on (a.fund_project_id, a.subject_id) a.fund_project_id as fp, a.subject_id as sub, a.card_id as card
          from budget_api_place a where a.year = p_year and a.q = qq and a.card_id is not null order by a.fund_project_id, a.subject_id, a.amount desc) k;
    delete from budget_api_place where year = p_year and q = qq;
    insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount)
    select p_year, qq, w.fp, case when t.card_id is null or t.card_id = w.card then w.card end, w.sub, w.amount
    from (select (e->>'fund_project_id')::uuid as fp, (e->>'subject_id')::uuid as sub, round((e->>'amount')::numeric, 2) as amount,
                 (keep->>(((e->>'fund_project_id')::uuid)::text || '|' || ((e->>'subject_id')::uuid)::text))::uuid as card
          from jsonb_array_elements(p_parts) e where (e->>'q')::int = qq and coalesce((e->>'amount')::numeric, 0) > 0) w
    join template_subject t on t.id = w.sub;
    -- 已登记学校下达的项目·科目：新充值行挂到那张卡上
    update budget_api_place a set card_id = i.card_id
    from budget_issue i join fund_card c on c.id = i.card_id and c.status = 'active'
    where a.year = p_year and a.q = qq and a.card_id is null and i.year = p_year and i.fund_project_id = a.fund_project_id
      and a.subject_id in (select card_subject_ids(i.card_id));
    delete from budget_issue_move m where m.kind = 'api' and m.q = qq and not exists (select 1 from budget_api_place a where a.id = m.row_id);
    insert into budget_issue_move (issue_id, kind, row_id, q, subject_id)
    select i.id, 'api', a.id, a.q, a.subject_id
    from budget_api_place a join budget_issue i on i.year = p_year and i.fund_project_id = a.fund_project_id and i.card_id = a.card_id
    where a.year = p_year and a.q = qq and not exists (select 1 from budget_issue_move m where m.row_id = a.id);
    n := n + 1;
  end loop;
  return n;
end $function$;

-- ---------- 四、调剂收回：按卡记下收回多少 ----------
create or replace function public.apply_shift(p_shift uuid)
 returns void
 language plpgsql
as $function$
declare s budget_shift; f v_line; t v_line; over numeric; a record; cut numeric; fn text; tn text; word text; back jsonb := '[]'::jsonb;
begin
  select * into s from budget_shift where id = p_shift;
  select * into f from v_line where id = s.from_line;
  select * into t from v_line where id = s.to_line;
  if f.id is null or t.id is null then raise exception '预算行不存在'; end if;
  if coalesce(f.fixed, 0) - f.used < s.amount then
    raise exception '调出预算行核定 %，已用 %，剩余 %，不足以调出 %', coalesce(f.fixed, 0), f.used, coalesce(f.fixed, 0) - f.used, s.amount;
  end if;
  -- 调出的一行多下达的部分收回，先收可结转的卡；每一份收回多少记下来，通知课题负责人
  over := f.allocated - (f.fixed - s.amount);
  if over > 0 then
    for a in select x.id, x.amount, x.used, k.card_no, fp.name as fp_name, ts.name as sub_name from v_alloc x left join fund_card k on k.id = x.card_id
             left join fund_project fp on fp.id = x.fund_project_id left join template_subject ts on ts.id = x.subject_id where x.line_id = f.id
             order by (k.id is not null), case k.end_rule when 'carry' then 0 when 'return' then 1 else 2 end, coalesce(k.settle_date, k.cutoff_date) desc loop
      exit when over <= 0;
      cut := least(over, a.amount - a.used);
      if cut >= a.amount then delete from budget_allocation where id = a.id;
      elsif cut > 0 then update budget_allocation set amount = amount - cut where id = a.id;
      end if;
      if cut > 0 then
        back := back || jsonb_build_object('card_no', a.card_no, 'fund_project', a.fp_name, 'subject', a.sub_name, 'amount', cut);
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
  if jsonb_array_length(back) > 0 then
    perform emit_event('budget_line', f.id, 'allocation_recalled', null, null, jsonb_build_object('shift_id', p_shift, 'path', 'shift', 'items', back));
  end if;
end $function$;

-- ---------- 处理：放完通知、收回通知 ----------
create or replace function public.v_on_lines_placed(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare p project; yr int := (e.data->>'year')::int; issued boolean; who uuid; done text; carded text; r expense_request; k fund_card; nreq int;
begin
  select * into p from project where id = e.obj_id;
  if not found then return; end if;
  select b.issued_at is not null into issued from project_budget b where b.year = yr and b.project_id = p.id;
  -- 放完的行写明挂上的卡；只挂了卡、本来就放够的行另列
  select string_agg(format('「%s」%s 元%s', x->>'purpose', to_char((x->>'amount')::numeric, 'FM999,999,990.00'),
           coalesce((select string_agg(format('（经费卡 %s · %s）', c->>'card_no', c->>'subject'), '') from jsonb_array_elements(e.data->'carded') c where c->>'purpose' = x->>'purpose'), '')), '、')
    into done from jsonb_array_elements(e.data->'done') x;
  select string_agg(format('「%s」%s 元挂到经费卡 %s · %s', x->>'purpose', to_char((x->>'amount')::numeric, 'FM999,999,990.00'), x->>'card_no', x->>'subject'), '、') into carded
    from jsonb_array_elements(e.data->'carded') x
    where not exists (select 1 from jsonb_array_elements(e.data->'done') d where d->>'purpose' = x->>'purpose');
  if done is not null or carded is not null then
    for who in select distinct z from (select p.owner_id as z union select owner_id from project where id = p.parent_id) s where z is not null loop
      perform notify_user_link(who, format('课题「%s」%s 年度预算%s%s', p.name, yr,
        case when done is not null then format('已放到项目·科目上：%s%s', done,
          case when coalesce(issued, false) then '，可以支出' else '，等财务岗核算完成后可以支出' end) else '' end,
        case when carded is not null then format('%s补放后挂到已登记学校下达的经费卡：%s', case when done is not null then '；' else '' end, carded) else '' end),
        '#/project/' || p.id, '查看');
    end loop;
  end if;
  nreq := jsonb_array_length(coalesce(e.data->'requests', '[]'::jsonb));
  if nreq > 0 then
    for r in select * from expense_request where id in (select (x #>> '{}')::uuid from jsonb_array_elements(e.data->'requests') x) loop
      select * into k from fund_card where id = r.card_id;
      if r.requested_by is not null then
        perform notify_user(r.requested_by, format('支出申请「%s」已挂上经费卡 %s，可以继续审批', r.title, k.card_no));
      end if;
    end loop;
    perform notify_perm('request.process', format('课题「%s」%s 年度补放后，%s 笔等着经费卡的支出申请已挂上卡，可以继续审批', p.name, yr, nreq));
  end if;
end $function$;
revoke all on function public.v_on_lines_placed(object_event) from public;

create or replace function public.v_on_alloc_recalled(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare l record; who uuid; items text; tot numeric;
begin
  select b.year, b.project_id, p.name as pname, pl.purpose into l from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = e.obj_id;
  if not found then return; end if;
  select string_agg(case when x->>'card_no' is not null then format('经费卡 %s · %s 收回 %s 元', x->>'card_no', x->>'subject', to_char((x->>'amount')::numeric, 'FM999,999,990.00'))
                         else format('%s · %s（未挂卡）收回 %s 元', x->>'fund_project', x->>'subject', to_char((x->>'amount')::numeric, 'FM999,999,990.00')) end, '；'),
         sum((x->>'amount')::numeric)
    into items, tot from jsonb_array_elements(e.data->'items') x;
  if items is null then return; end if;
  for who in select line_owners(e.obj_id) loop
    perform notify_user_link(who, format('课题「%s」%s 年度预算行「%s」%s后，已放的预算收回 %s 元：%s', l.pname, l.year, l.purpose, fixed_path_label(e.data->>'path'),
      to_char(tot, 'FM999,999,990.00'), items), '#/project/' || l.project_id, '查看');
  end loop;
end $function$;
revoke all on function public.v_on_alloc_recalled(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('topic', 'lines_placed', 'v_on_lines_placed', '第 04 步放完的行、补放后挂上卡的放法：私信课题负责人；挂上卡的支出申请私信申请人、通知办理支出的人'),
  ('budget_line', 'allocation_recalled', 'v_on_alloc_recalled', '调剂调出时收回已放的预算：按卡私信课题负责人')
on conflict do nothing;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('v_line_replay', '待重放', 'warn', '去放', 84, '调整已通过、待重新放到项目·科目上的预算行 {n} 行')
on conflict (kind) do nothing;

select rebuild_my_todo();
