-- 0641 学校驳回或少给之后怎么重新核算（济民 2026-12-16 定：这件事让财务决定）：登记学校驳回或少给时，财务岗当场选重新核算的范围。
--   一、只重放这个项目（scope = 'project'，默认）：本年度放在这个项目上的预算行退回「待重放」——这几行放在这个项目上的放法清掉
--       （已有支出或在办申请的一份留下已用的数，已经发生的支出不动），行上记 school_hold（哪一次学校驳回）；这个项目上的 API 充值份也清掉，回到第 04 步按季度重放。只有这几行暂停提新支出
--       （line_live 不再放行，提交时拦截原因 school_hold），别的行照常；年度仍在原来的步骤上，各课题的核算完成不撤。
--       财务岗把这几行改放到别的项目·科目上，或者驳回给课题负责人商量减额（沿用 reject_line、submit_line_adjust、decide_line_adjust；
--       待重放的行所在课题已核算完成也可以放、驳回、撤销驳回）。全部放好后在第 04 步点「核算完成」，记为核算第 N 版。
--   二、整年重新核算（scope = 'year'）：即使已经有支出，也撤回整年的核算（各课题回到待核算），这个项目上的行同样退回待重放。
--       已经发生的支出不动，只是重新核算完成之前不能提新的支出申请。只能在评定完成、登记学校已下达之前（fixed）选。
--   三、核算版次 budget_account_version：每次「核算完成」记一版（年度内从 1 起），记这一版重放了哪些行、原因（学校驳回的哪个项目、
--       学校说的原因）。迁移前已核算完成的年度补记第 1 版。account_year_complete：没有待核算的课题、但有待重放的行都放好了，
--       也可以完成（记新的一版，放开这几行，私信课题负责人）。这一版完成后，学校驳回的项目上已经不放任何预算的，学校驳回随之了结；
--       还放着的，到第 05 步重新报学校了结。重放没完成前，这个项目不能再报学校（apply_school 拦）。
--   四、api.budget_account_year 末尾加：version（已完成到第几版）、held（待重放的行数）、held_open（其中还没放好的）、held_reason；
--       can_complete 也算「待重放的行都放好了」的情况。api.line_exec、api.budget_line、api.line_pick 末尾加 school_hold、hold_note，
--       支出申请的预算行列表里列出待重放的行（标暂停、写原因），提交时拦截。
--   五、权限同 register_school_reject（财务岗、中心负责人）。课题负责人收到私信：哪几行暂停、为什么；第 N 版完成后再收到恢复的私信。
--       学校驳回的待办（todo_src_i_school_reject）也发给待重放行的课题负责人。
-- 指南：已同步（使用指南 04、06，财务手册 04、06，课题负责人手册：学校驳回或少给后财务岗选只重放这个项目或整年重新核算，核算按版次记）

alter table school_apply_reject add column if not exists scope text check (scope in ('project','year')),
  add column if not exists reaccount_n int;
alter table project_budget_line add column if not exists school_hold uuid references school_apply_reject(id);
create index if not exists project_budget_line_school_hold on project_budget_line (school_hold) where school_hold is not null;

-- ---------- 三、核算版次 ----------
create table if not exists budget_account_version (
  id         uuid primary key default gen_random_uuid(),
  year       int not null references budget_year(year),
  n          int not null check (n >= 1),
  done_at    timestamptz not null default now(),
  done_by    uuid references app_user(id),
  note       text,
  reason     text,
  topics     int not null default 0,
  lines      jsonb not null default '[]'::jsonb,
  reject_ids uuid[] not null default '{}',
  unique (year, n)
);
select seal('budget_account_version');
drop trigger if exists audit on budget_account_version;
create trigger audit after insert or update or delete on budget_account_version for each row execute function trg_audit();

insert into budget_account_version (year, n, done_at, reason, topics)
select b.year, 1, max(b.issued_at), '迁移前已核算完成', count(*) from project_budget b
where b.issued_at is not null and not exists (select 1 from budget_account_version v where v.year = b.year)
group by b.year;

create or replace view api.budget_account_version as
  select v.year, v.n, v.done_at, u.name as done_by_name, v.note, v.reason, v.topics, v.lines
  from budget_account_version v left join app_user u on u.id = v.done_by
  where has_perm('read.finance') or has_perm('budget.issue');
grant select on api.budget_account_version to app_api;

-- 一行为什么暂停（给课题页、支出申请、核算表用）
create or replace function line_hold_note(p_line uuid) returns text language sql stable security definer set search_path = public as $$
  select format('项目「%s」%s 年度报学校的预算%s（%s）。财务岗把这一行改放到别的项目后，第 %s 版核算完成时恢复',
           f.name, r.year,
           case r.kind when 'rejected' then '被学校驳回' else format('学校少给，只同意 %s 元', to_char(coalesce(r.amount, 0), 'FM999,999,990.00')) end,
           r.note,
           (select coalesce(max(v.n), 0) + 1 from budget_account_version v where v.year = r.year))
  from project_budget_line l join school_apply_reject r on r.id = l.school_hold join fund_project f on f.id = r.fund_project_id
  where l.id = p_line
$$;
grant execute on function line_hold_note(uuid) to app_api;

-- 一行能不能提支出：原来的条件（课题核算完成，或学校下达后的当年），不看待重放；line_live 再加「不在待重放」
create or replace function line_live_base(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_budget_line pl join project_budget b on b.id = pl.budget_id join budget_year y on y.year = b.year
    where pl.id = p_line and b.status = 'submitted' and pl.rejected_at is null and (
      (y.stage = 'issued' and app_today() between budget_year_start(b.year) and budget_year_end(b.year))
      or (y.stage in ('fixed','issued') and b.issued_at is not null)))
$$;
grant execute on function line_live_base(uuid) to app_api;

-- ---------- 逐个函数换几处（取当前定义，没换上或不止一处即报错） ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    (1, 'public.line_live(uuid)', $a$pl.rejected_at is null and ($a$, $a$pl.rejected_at is null and pl.school_hold is null and ($a$),
    -- 提交支出：待重放的行先说清原因
    (2, 'public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid)', $a$  if not line_live(l.id) then$a$,
        $a$  if exists (select 1 from project_budget_line where id = l.id and school_hold is not null) then
    perform line_block_raise('school_hold', p_line, p_amount, '拦截：这一行暂停提新支出：' || coalesce(line_hold_note(l.id), '学校驳回，等财务岗重放'));
  end if;
  if not line_live(l.id) then$a$),
    -- 放法：待重放的行所在课题已核算完成也可以放
    (3, 'public.place_lines(integer, jsonb)', $a$v.rejected_at, b.issued_at, p.name as topic$a$, $a$v.rejected_at, b.issued_at, p.name as topic, pl.school_hold$a$),
    (4, 'public.place_lines(integer, jsonb)', $a$if y.stage = 'fixed' and x.issued_at is not null then$a$, $a$if y.stage = 'fixed' and x.issued_at is not null and x.school_hold is null then$a$),
    -- 驳回、撤销驳回：待重放的行同上
    (5, 'public.reject_line(uuid, text)', $a$if b.issued_at is not null then$a$, $a$if b.issued_at is not null and l.school_hold is null then$a$),
    (6, 'public.unreject_line(uuid)', $a$if b.issued_at is not null then$a$, $a$if b.issued_at is not null and l.school_hold is null then$a$),
    -- 重放没完成前不能再报学校
    (7, 'public.apply_school(integer, uuid, date)', $a$if not exists (select 1 from fund_project where id = p_project) then raise exception '项目不存在'; end if;$a$,
        $a$if not exists (select 1 from fund_project where id = p_project) then raise exception '项目不存在'; end if;
  if exists (select 1 from school_apply_reject where year = p_year and fund_project_id = p_project and resolved_at is null and scope is not null and reaccount_n is null) then
    raise exception '这个项目学校驳回后还在重新核算：先在第 04 步把待重放的行放好、点「核算完成」（第 % 版），再报学校',
      (select coalesce(max(n), 0) + 1 from budget_account_version where year = p_year);
  end if;$a$),
    -- 选了范围的登记，课题负责人的私信由 register_school_reject 按行写（哪几行暂停、为什么），这里不再发笼统的一条
    (8, 'public.a_on_fund_project(object_event)', $a$for who in select * from project_year_owners(yr, p.id) loop
      perform notify_user(who, format('项目「%s」%s 年度报学校的预算：%s。原因：%s。财务岗调整核算后重新报$a$,
        $a$for who in select * from project_year_owners(yr, p.id) where not (e.data ? 'scope') loop
      perform notify_user(who, format('项目「%s」%s 年度报学校的预算：%s。原因：%s。财务岗调整核算后重新报$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    if (length(d) - length(replace(d, r.o, ''))) / length(r.o) <> 1 then raise exception '0641：% 里要换的一处出现 % 次（%）', r.sig, (length(d) - length(replace(d, r.o, ''))) / length(r.o), r.o; end if;
    n := replace(d, r.o, r.nw);
    execute n;
  end loop;
end $mig$;

create or replace function line_block_label(p_code text) returns text language sql immutable as $$
  select case p_code when 'topic_not_issued' then '课题未核算完成' when 'need_split' then '分放需拆单' when 'topup_pending' then '调增未补放'
    when 'card_settled' then '卡已结清' when 'not_placed' then '还没放到经费卡' when 'school_hold' then '学校驳回待重放' else '经费卡规则' end
$$;

-- 一行当前的拦截原因：待重放的放在最前
create or replace function line_block_now(p_line uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare l v_line; cs record; h text;
begin
  select * into l from v_line where id = p_line;
  if not found then return null; end if;
  h := line_hold_note(p_line);
  if h is not null then return '暂停：' || h; end if;
  select * into cs from line_card_state(p_line);
  if cs.settled_rest > 0 and cs.active_rest + cs.cardless_rest <= 0 then return '卡已结清：这一行的预算还挂在已结清的经费卡上，等财务岗改挂'; end if;
  if coalesce(l.fixed, 0) > l.allocated and not line_is_coin(p_line) then
    return format('调增未补放：核定数比已放的多 %s 元，补放前只能用已放的部分', to_char(coalesce(l.fixed, 0) - l.allocated, 'FM999,999,990.00'));
  end if;
  if l.allocated <= 0 then return '还没放到经费卡'; end if;
  if cs.active_cards > 1 then return format('分放在 %s 张经费卡上，超出单张卡剩余的自动拆单', cs.active_cards); end if;
  return null;
end $$;

-- ---------- 四、视图末尾加列 ----------
create or replace view api.line_exec as
  select l.id, l.year, l.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4, l.fixed, l.allocated, l.used, l.actual, l.pending,
         l.a1, l.a2, l.a3, l.a4,
         l.rejected_at, l.reject_note, (select name from app_user where id = l.rejected_by) as rejected_by_name,
         pl.school_hold is not null as school_hold, line_hold_note(l.id) as hold_note
  from v_line l join project_budget_line pl on pl.id = l.id where can_see_project(l.project_id);

create or replace view api.budget_line as
  select l.id, l.budget_id, b.year, b.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4,
         l.q1 + l.q2 + l.q3 + l.q4 as declared, l.applied, l.adjust_note, l.fixed,
         l.resource_id, r.name as resource_name, r.kind as resource_kind, r.unit as resource_unit, l.plan_qty,
         l.rejected_at, l.reject_note, (select name from app_user where id = l.rejected_by) as rejected_by_name,
         l.school_hold is not null as school_hold, line_hold_note(l.id) as hold_note
  from project_budget_line l join project_budget b on b.id = l.budget_id left join resource r on r.id = l.resource_id
  where can_see_project(b.project_id);

-- 支出申请的预算行列表：待重放的行照样列出（标暂停、写原因），提交时拦截
create or replace view api.line_pick as
 SELECT l.id, l.project_id, p.code AS project_code, p.name AS project_name, l.category_id, c.name AS category_name, l.purpose,
    c.asset,
    (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'spec', i.spec, 'qty', i.qty, 'received', i.received_at is not null) order by i.sort, i.created_at), '[]')
       from budget_line_item i where i.line_id = l.id) as items,
    greatest(coalesce(l.fixed, 0) - l.used, 0) as remaining,
    b.issued_at,
    line_block_now(l.id) as block,
    (select (count(distinct a.card_id) filter (where k.status = 'active'))::int from budget_allocation a join fund_card k on k.id = a.card_id where a.line_id = l.id) as cards,
    line_hold_note(l.id) as hold_note
   FROM v_line l
     JOIN project p ON p.id = l.project_id
     JOIN budget_category c ON c.id = l.category_id
     JOIN budget_year y ON y.year = l.year
     JOIN project_budget b ON b.year = l.year AND b.project_id = l.project_id
  WHERE app_role() IS NOT NULL AND p.active AND line_live_base(l.id) AND COALESCE(l.fixed, 0::numeric) > 0::numeric AND can_use_project(p.id);

-- 学校驳回的待办：待重放行的课题负责人也收到（放法清掉后 project_year_owners 找不到他们）
create or replace view todo_src_i_school_reject as
  select o as user_id, 'i_school_reject'::text as kind, 'school_apply_reject'::text as obj_kind, r.id as obj_id,
         format('%s：项目「%s」%s 年度报学校的预算。涉及本课题，需要调减的在课题页申请调整，财务岗重报后了结', case r.kind when 'rejected' then '学校驳回' else '学校少给' end, f.name, r.year) as title,
         '#/budget-year/' || r.year as link, r.registered_at as since, null::date as due
  from school_apply_reject r join fund_project f on f.id = r.fund_project_id
  cross join lateral (select x from project_year_owners(r.year, r.fund_project_id) x
                      union select y from project_budget_line hl cross join lateral line_owners(hl.id) y where hl.school_hold = r.id) oo(o)
  where r.resolved_at is null
  union all
  select h.id, 'i_school_reject_redo', 'school_apply_reject', r.id,
         format('%s：项目「%s」%s 年度。在第 04 步调整核算，再到第 05 步重新报学校', case r.kind when 'rejected' then '学校驳回' else '学校少给' end, f.name, r.year),
         '#/budget-year/' || r.year || '/04', r.registered_at, null::date
  from school_apply_reject r join fund_project f on f.id = r.fund_project_id cross join lateral budget_issue_holders() h
  where r.resolved_at is null;

-- api.school_apply_reject 末尾加：范围、第几版核算完成
create or replace view api.school_apply_reject as
  select x.id, x.year, x.fund_project_id, p.name as project_name, x.kind, x.note, x.amount, u.name as registered_by_name, x.registered_at,
         x.resolved_at, x.resolve_note, x.resolved_at is null as open, x.scope, x.reaccount_n
  from school_apply_reject x join fund_project p on p.id = x.fund_project_id left join app_user u on u.id = x.registered_by
  where has_perm('read.finance') or has_perm('card.manage');

-- ---------- 一、二：登记学校驳回或少给，当场选范围 ----------
drop function if exists register_school_reject(int, uuid, text, text, numeric);
create or replace function register_school_reject(p_year int, p_project uuid, p_kind text, p_note text, p_amount numeric default null, p_scope text default 'project') returns uuid
language plpgsql security definer set search_path = public as $$
declare y budget_year; p fund_project; n text := nullif(btrim(coalesce(p_note, '')), ''); rid uuid; sc text := coalesce(nullif(btrim(coalesce(p_scope, '')), ''), 'project');
  x text; vn int; who uuid; ls text; r record; k int := 0;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  select * into p from fund_project where id = p_project;
  if not found then raise exception '项目不存在'; end if;
  if p_kind is null or p_kind not in ('rejected','reduced') then raise exception '类型只能是驳回或少给'; end if;
  if sc not in ('project','year') then raise exception '重新核算的范围只能是只重放这个项目或整年重新核算'; end if;
  if n is null then raise exception '请写明学校驳回或少给的原因'; end if;
  if length(n) > 500 then raise exception '原因不超过 500 个字'; end if;
  if p_kind = 'reduced' and (p_amount is null or p_amount < 0) then raise exception '少给的请填写学校同意的数'; end if;
  if not exists (select 1 from budget_apply where year = p_year and fund_project_id = p_project) then raise exception '这个项目 % 年度还没有报学校', p_year; end if;
  if exists (select 1 from budget_issue where year = p_year and fund_project_id = p_project) then raise exception '已登记学校下达，要改先撤销登记'; end if;
  if exists (select 1 from school_apply_reject where year = p_year and fund_project_id = p_project and resolved_at is null) then raise exception '已登记过一次，还没处理完'; end if;
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后才能登记学校驳回', p_year; end if;
  if sc = 'year' and y.stage <> 'fixed' then raise exception '% 年度已登记学校已下达，不能整年重新核算，请选只重放这个项目', p_year; end if;
  insert into school_apply_reject (year, fund_project_id, kind, note, amount, registered_by, scope)
  values (p_year, p_project, p_kind, n, case when p_kind = 'reduced' then round(p_amount, 2) end, app_uid(), sc) returning id into rid;
  -- 事件照旧（通知财务岗、中心负责人）；data 里带 scope，课题负责人的私信在下面按行写
  perform emit_event('fund_project', p_project, 'school_rejected', 'applied', p_kind,
    jsonb_build_object('year', p_year, 'reject_id', rid, 'kind', p_kind, 'note', n, 'amount', p_amount, 'scope', sc));
  -- 放在这个项目上的预算行（算力行按季度汇成 API 充值，不逐行放，不在内）退回待重放：清掉这个项目上的放法，记 school_hold
  update project_budget_line l set school_hold = rid
  where l.id in (select a.line_id from budget_allocation a join project_budget_line pl on pl.id = a.line_id join project_budget b on b.id = pl.budget_id
                 where b.year = p_year and b.status = 'submitted' and a.fund_project_id = p_project)
    and not line_is_coin(l.id);
  -- 已经发生的支出不动：这个项目上已有支出或在办申请的一份留下已用的数，其余清掉
  update budget_allocation a set amount = v.used from v_alloc v, project_budget_line pl
  where v.id = a.id and pl.id = a.line_id and pl.school_hold = rid and a.fund_project_id = p_project and v.used > 0 and v.used < a.amount;
  delete from budget_allocation a using project_budget_line pl
  where pl.id = a.line_id and pl.school_hold = rid and a.fund_project_id = p_project
    and not exists (select 1 from v_alloc v where v.id = a.id and v.used > 0);
  delete from budget_api_place where year = p_year and fund_project_id = p_project and card_id is null;
  vn := (select coalesce(max(v.n), 0) + 1 from budget_account_version v where v.year = p_year);
  x := case p_kind when 'rejected' then '学校驳回' else format('学校少给（同意 %s 元）', to_char(coalesce(p_amount, 0), 'FM999,999,990.00')) end;
  -- 二、整年重新核算：各课题撤回核算（不看有没有支出），已经发生的支出不动
  if sc = 'year' then
    for r in select b.id, b.project_id, pj.name from project_budget b join project pj on pj.id = b.project_id
             where b.year = p_year and b.issued_at is not null order by pj.code loop
      update project_budget set issued_at = null, issued_by = null, issue_note = null where id = r.id;
      update project_budget_line set topup_since = null, topup_src = null where budget_id = r.id and topup_since is not null;
      perform emit_event('topic', r.project_id, 'unissued', 'issued', 'submitted', jsonb_build_object('year', p_year, 'budget_id', r.id, 'school_reject', rid));
      for who in select distinct z from (select pj2.owner_id z from project pj2 where pj2.id = r.project_id
                 union select u.owner_id from project u where u.parent_id = r.project_id and u.active
                 union select m.user_id from project_member m join project u on u.id = m.project_id where (u.id = r.project_id or u.parent_id = r.project_id) and u.active and m.left_on is null) s
               where z is not null loop
        perform notify_user(who, format('项目「%s」%s 年度报学校的预算：%s。财务岗决定整年重新核算，课题「%s」的核算已撤回：已经发生的支出不受影响，第 %s 版核算完成前不能提交新的支出申请', p.name, p_year, x, r.name, vn));
      end loop;
      k := k + 1;
    end loop;
  end if;
  -- 课题负责人：本课题哪几行暂停、为什么
  for who, ls in select o, string_agg(format('「%s」%s', l.purpose, pj.name), '、' order by pj.code, l.purpose)
                 from project_budget_line l join project_budget b on b.id = l.budget_id join project pj on pj.id = b.project_id
                 cross join lateral line_owners(l.id) o where l.school_hold = rid group by o loop
    perform notify_user(who, format('项目「%s」%s 年度报学校的预算：%s。原因：%s。本课题放在这个项目上的预算行暂停提新支出：%s。财务岗把它们改放到别的项目（或和你商量减额），第 %s 版核算完成后恢复；已经发生的支出不受影响%s',
      p.name, p_year, x, n, ls, vn, case when sc = 'year' then '。财务岗选了整年重新核算，重新核算完成前当年各课题都不能提新的支出申请' else '，其余预算行照常' end));
  end loop;
  return rid;
end $$;
select expose('register_school_reject(int, uuid, text, text, numeric, text)');

-- ---------- 三、整年状态：待重放 ----------
create or replace function account_year_state(p_year int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_topics int; v_lines int; v_todo int; v_done int; v_used boolean; api text[] := '{}'; s numeric; d numeric; c numeric; k int;
  v_held int; v_held_open int; v_ver int;
begin
  select count(distinct v.project_id), count(*) into v_topics, v_lines
  from v_line v join project_budget b on b.year = v.year and b.project_id = v.project_id and b.status = 'submitted'
  where v.year = p_year and coalesce(v.fixed, 0) > v.allocated and (v.rejected_at is not null or not line_is_coin(v.id));
  for k in 1..4 loop
    d := api_due(p_year, k); c := api_coin_total(p_year, k);
    select coalesce(sum(amount), 0) into s from budget_api_place where year = p_year and q = k;
    if c is not null and d > c then api := api || format('第%s季度算力预算 %s 超过兑换总数 %s', k, to_char(d, 'FM999,999,990.00'), to_char(c, 'FM999,999,990.00'));
    elsif s < d then api := api || format('第%s季度 API 充值还差 %s 没放', k, to_char(d - s, 'FM999,999,990.00'));
    elsif s > d then api := api || format('第%s季度 API 充值多放了 %s', k, to_char(s - d, 'FM999,999,990.00'));
    end if;
  end loop;
  select count(*) filter (where b.issued_at is null), count(*) filter (where b.issued_at is not null) into v_todo, v_done
  from project_budget b where b.year = p_year and b.status = 'submitted'
    and exists (select 1 from v_line v where v.year = p_year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0);
  v_used := exists (select 1 from v_line v where v.year = p_year and (v.used > 0 or v.pending > 0));
  select count(*), count(*) filter (where coalesce(v.fixed, 0) > v.allocated or v.rejected_at is not null) into v_held, v_held_open
  from v_line v join project_budget_line pl on pl.id = v.id where v.year = p_year and pl.school_hold is not null;
  select coalesce(max(n), 0) into v_ver from budget_account_version where year = p_year;
  return jsonb_build_object('topics', v_topics, 'lines', v_lines, 'api', to_jsonb(api), 'todo', v_todo, 'done', v_done, 'used', v_used,
    'held', v_held, 'held_open', v_held_open, 'version', v_ver,
    'ready', v_topics = 0 and cardinality(api) = 0 and (v_todo > 0 or v_held > 0));
end $$;

create or replace function account_year_hold_reason(p_year int) returns text language sql stable security definer set search_path = public as $$
  select string_agg(format('项目「%s」%s：%s', f.name, case r.kind when 'rejected' then '学校驳回' else format('学校少给，只同意 %s 元', to_char(coalesce(r.amount, 0), 'FM999,999,990.00')) end, r.note), '；' order by r.registered_at)
  from school_apply_reject r join fund_project f on f.id = r.fund_project_id
  where r.year = p_year and r.scope is not null and r.reaccount_n is null
$$;
grant execute on function account_year_hold_reason(int) to app_api;

create or replace view api.budget_account_year as
  select y.year, y.stage, (s->>'topics')::int as topics, (s->>'lines')::int as lines, array(select jsonb_array_elements_text(s->'api')) as api,
         (s->>'todo')::int as todo, (s->>'done')::int as done, (s->>'used')::boolean as used,
         y.stage in ('fixed','issued') and (s->>'ready')::boolean as can_complete,
         y.stage = 'fixed' and (s->>'done')::int > 0 and not (s->>'used')::boolean as can_reopen,
         (s->>'version')::int as version, (s->>'held')::int as held, (s->>'held_open')::int as held_open, account_year_hold_reason(y.year) as held_reason
  from budget_year y cross join lateral account_year_state(y.year) s
  where has_perm('read.finance') or has_perm('budget.issue');

-- 核算完成：有待核算的课题，或者待重放的行都放好了，都记新的一版
create or replace function account_year_complete(p_year int, p_note text default null) returns int language plpgsql security definer set search_path = public as $$
declare y budget_year; s jsonb; gaps text[] := '{}'; r record; n int := 0; vn int; ls jsonb; rj uuid[]; why text; who uuid; lt text; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后才能核算', p_year; end if;
  s := account_year_state(p_year);
  if (s->>'lines')::int > 0 then gaps := gaps || format('还差 %s 个课题、%s 行没放好', s->>'topics', s->>'lines'); end if;
  if (s->>'held_open')::int > 0 then gaps := gaps || format('其中 %s 行学校驳回待重放', s->>'held_open'); end if;
  gaps := gaps || array(select jsonb_array_elements_text(s->'api'));
  if cardinality(gaps) > 0 then
    raise exception '% 年度还不能核算完成：%。请先在第 04 步核算表里把各行放到项目·科目上；驳回的行要等课题负责人调整、审核通过后再放', p_year, array_to_string(gaps, '；');
  end if;
  if (s->>'todo')::int = 0 and (s->>'held')::int = 0 then
    raise exception '%', case when (s->>'done')::int > 0 then format('%s 年度各课题已核算完成', p_year) else format('%s 年度没有核定了预算的课题', p_year) end;
  end if;
  -- 这一版重放了哪些行、为什么（先记下，再放开）
  select coalesce(jsonb_agg(jsonb_build_object('line_id', l.id, 'topic', pj.name, 'purpose', l.purpose, 'fixed', l.fixed,
           'placed', (select coalesce(sum(a.amount), 0) from budget_allocation a where a.line_id = l.id)) order by pj.code, l.purpose), '[]'::jsonb)
    into ls
  from project_budget_line l join project_budget b on b.id = l.budget_id join project pj on pj.id = b.project_id
  where b.year = p_year and l.school_hold is not null;
  select coalesce(array_agg(id), '{}') into rj from school_apply_reject where year = p_year and scope is not null and reaccount_n is null;
  why := account_year_hold_reason(p_year);
  for r in select b.project_id from project_budget b join project p on p.id = b.project_id
           where b.year = p_year and b.status = 'submitted' and b.issued_at is null
             and exists (select 1 from v_line v where v.year = p_year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0)
           order by p.code loop
    perform issue_topic(p_year, r.project_id, p_note);
    n := n + 1;
  end loop;
  vn := (select coalesce(max(v.n), 0) + 1 from budget_account_version v where v.year = p_year);
  insert into budget_account_version (year, n, done_by, note, reason, topics, lines, reject_ids)
  values (p_year, vn, app_uid(), nt, coalesce(why, nt), n, ls, rj);
  update school_apply_reject set reaccount_n = vn where id = any(rj);
  -- 待重放的行放开，课题负责人收到恢复的私信
  for who, lt in select o, string_agg(format('「%s」%s', l.purpose, pj.name), '、' order by pj.code, l.purpose)
                 from project_budget_line l join project_budget b on b.id = l.budget_id join project pj on pj.id = b.project_id
                 cross join lateral line_owners(l.id) o where b.year = p_year and l.school_hold is not null group by o loop
    perform notify_user(who, format('%s 年度第 %s 版核算已完成：学校驳回后暂停的预算行已由财务岗重放好，恢复可以提交支出申请：%s', p_year, vn, lt));
  end loop;
  update project_budget_line l set school_hold = null from project_budget b where b.id = l.budget_id and b.year = p_year and l.school_hold is not null;
  -- 学校驳回的项目上已经不放任何预算的，不用再报学校，随之了结；还放着的到第 05 步重新报学校了结
  for r in select x.fund_project_id from school_apply_reject x where x.id = any(rj) and x.resolved_at is null
             and not exists (select 1 from v_school_placed v where v.year = p_year and v.fund_project_id = x.fund_project_id and v.amount > 0) loop
    perform resolve_school_reject(p_year, r.fund_project_id, format('第 %s 版核算已把这个项目上的预算全部改放到别的项目', vn));
  end loop;
  return n;
end $$;
