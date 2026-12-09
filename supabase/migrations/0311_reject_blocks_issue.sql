-- 0311 驳回的行也挡「核算完成」和「登记学校已下达」（中心负责人 2026-12-09 定：必须把预算放好才算核算完成）
--   0309 让驳回的行不挡；现在改成：核定数大于 0 的各行（驳回了的也算）都放完，才能核算完成、登记学校下达。
--   驳回会清掉放法，所以驳回且核定数大于 0 的行一定挡着。中心负责人同日补充：「驳回不算，要等他们调整通过」——
--     驳回的行只能由课题负责人在课题页「调整」（改类别、用途、各季度金额，或调到 0 撤掉这一行），财务岗或中心负责人审核：
--     通过后按调整改这一行、撤掉驳回，回到「还没放」由财务岗重新放；退回的仍是驳回，负责人可以再调整。
--     财务岗不能再用调整核定数（adjust_fixed）自己了结驳回的行；撤销驳回（unreject_line）只用于驳回错了。
--   一、api.topic_issue：can_issue、open_n 不再排除驳回的行；末尾加 rejected_n（驳回且核定数大于 0、还挡着的行数）。
--   二、issue_topic：没放完的行一并列出，驳回的标「（已驳回）」，提示等课题负责人调整、审核通过后再放。
--   三、advance_budget_year('issue')：驳回的行也算没放完，单独说其中驳回几行。
--   四、reject_line 的通知：请在课题页对这一行点「调整」，调整通过后由财务岗重新核算；在此之前课题不能核算完成。
--   五、budget_line_adjust：驳回行的调整。每行同时只有一条待审。submit_line_adjust（课题负责人，研究单元的行也可由所属课题负责人）、
--       decide_line_adjust（budget.issue，与 reject_line 相同）；api.line_adjust 给财务岗和看得到这个课题的人。
--       调整后课题（连同研究单元）核定数合计不得超过档次金额，提交和通过时各查一次（同 adjust_fixed）。只在评定完成后（fixed）。

-- ---------- 一、api.topic_issue ----------
create or replace view api.topic_issue as
  select b.year, b.project_id, p.code, p.name, b.status, b.issued_at,
         (select name from app_user where id = b.issued_by) as issued_by_name, b.issue_note,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as fixed,
         (select coalesce(sum(v.allocated), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as allocated,
         (b.issued_at is null and b.status = 'submitted' and y.stage = 'fixed' and (has_perm('read.finance') or app_role() in ('finance','director'))
          and exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0)
          and not exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > v.allocated)) as can_issue,
         (b.issued_at is not null and y.stage = 'fixed' and app_role() in ('finance','director')) as can_unissue,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is not null) as rejected,
         (select count(*) from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > v.allocated)::int as open_n,
         (select count(*) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is not null and coalesce(v.fixed, 0) > v.allocated)::int as rejected_n
  from project_budget b join project p on p.id = b.project_id join budget_year y on y.year = b.year
  where app_role() is not null and p.layer = 'big';

-- ---------- 五、驳回行的调整 ----------
create table budget_line_adjust (
  id           uuid primary key default gen_random_uuid(),
  line_id      uuid not null references project_budget_line on delete cascade,
  category_id  uuid not null references budget_category,
  purpose      text not null,
  q1 numeric(14,2) not null default 0 check (q1 >= 0),
  q2 numeric(14,2) not null default 0 check (q2 >= 0),
  q3 numeric(14,2) not null default 0 check (q3 >= 0),
  q4 numeric(14,2) not null default 0 check (q4 >= 0),
  note         text not null,                 -- 调整理由
  reject_note  text,                          -- 提交时这一行的驳回理由（通过后行上的驳回清掉，这里留着）
  old_fixed    numeric(14,2),
  status       text not null default 'pending' check (status in ('pending','approved','returned')),
  submitted_by uuid references app_user,
  submitted_at timestamptz not null default now(),
  decided_by   uuid references app_user,
  decided_at   timestamptz,
  decide_note  text
);
create unique index budget_line_adjust_one_pending on budget_line_adjust (line_id) where status = 'pending';
select seal('budget_line_adjust');

-- 能调整这一行的人：这一行所在课题（或研究单元）的负责人，研究单元的行还有所属课题的负责人（与 reject_line 通知的人相同）
create function line_adjuster(p_line uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id
                 left join project q on q.id = p.parent_id
                 where l.id = p_line and p_user is not null and (p.owner_id = p_user or q.owner_id = p_user))
$$;

-- 调整后课题核定数合计不超过档次金额（同 adjust_fixed）
create function line_adjust_cap(p_line uuid, p_amount numeric) returns void language plpgsql security definer set search_path = public as $$
declare l project_budget_line; b project_budget; p project; big uuid; cap numeric; tot numeric;
begin
  select * into l from project_budget_line where id = p_line;
  select * into b from project_budget where id = l.budget_id;
  select * into p from project where id = b.project_id;
  big := coalesce(p.parent_id, p.id);
  cap := topic_fixed_cap(b.year, big);
  if cap is null then return; end if;
  select coalesce(sum(coalesce(x.fixed, 0)), 0) - coalesce(l.fixed, 0) + p_amount into tot
  from project_budget_line x join project_budget xb on xb.id = x.budget_id join project xp on xp.id = xb.project_id
  where xb.year = b.year and xb.status = 'submitted' and (xp.id = big or xp.parent_id = big);
  if tot > cap then raise exception '调整后本课题核定数合计 % 超过档次金额 %，超出 %', tot, cap, tot - cap; end if;
end $$;

create function submit_line_adjust(p_line uuid, p_category uuid, p_purpose text, p_q1 numeric, p_q2 numeric, p_q3 numeric, p_q4 numeric, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare l project_budget_line; b project_budget; y budget_year; p project; rid uuid; amt numeric;
        n text := nullif(btrim(coalesce(p_note, '')), ''); pu text := nullif(btrim(coalesce(p_purpose, '')), '');
begin
  if app_role() is null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into l from project_budget_line where id = p_line for update;
  if not found then raise exception '该预算行不存在'; end if;
  if not line_adjuster(p_line, app_uid()) then raise exception '仅课题负责人可调整驳回的预算行' using errcode = '42501'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可调整驳回的预算行'; end if;
  if l.rejected_at is null then raise exception '该行没有驳回，不用调整'; end if;
  if exists (select 1 from budget_line_adjust where line_id = p_line and status = 'pending') then raise exception '该行已有调整待审'; end if;
  if n is null then raise exception '请填写调整理由'; end if;
  if coalesce(p_q1, 0) < 0 or coalesce(p_q2, 0) < 0 or coalesce(p_q3, 0) < 0 or coalesce(p_q4, 0) < 0 then raise exception '金额不得为负'; end if;
  amt := coalesce(p_q1, 0) + coalesce(p_q2, 0) + coalesce(p_q3, 0) + coalesce(p_q4, 0);
  if p_category is not null and not exists (select 1 from budget_category where id = p_category) then raise exception '类别不存在'; end if;
  perform line_adjust_cap(p_line, amt);
  insert into budget_line_adjust (line_id, category_id, purpose, q1, q2, q3, q4, note, reject_note, old_fixed, submitted_by)
  values (p_line, coalesce(p_category, l.category_id), coalesce(pu, l.purpose), round(coalesce(p_q1, 0), 2), round(coalesce(p_q2, 0), 2),
          round(coalesce(p_q3, 0), 2), round(coalesce(p_q4, 0), 2), n, l.reject_note, l.fixed, app_uid())
  returning id into rid;
  select * into p from project where id = b.project_id;
  perform notify_perm('budget.issue', format('课题「%s」%s 年度驳回的预算行「%s」已提交调整，核定数 %s → %s，待审核：%s',
    p.name, b.year, l.purpose, to_char(coalesce(l.fixed, 0), 'FM999,999,990.00'), to_char(amt, 'FM999,999,990.00'), n));
  return rid;
end $$;

-- 通过：按调整改这一行（核定数 = 各季度合计）、撤掉驳回，回到还没放；退回：仍是驳回，负责人可再调整
create function decide_line_adjust(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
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
    msg := format('课题「%s」%s 年度预算行「%s」的调整已通过，核定数 %s%s', p.name, b.year, a.purpose, to_char(amt, 'FM999,999,990.00'),
                  case when amt > 0 then '，等财务岗重新核算' else '，这一行撤掉' end);
  else
    if n is null then raise exception '退回须填写原因'; end if;
    update budget_line_adjust set status = 'returned', decided_by = app_uid(), decided_at = now(), decide_note = n where id = p_id;
    msg := format('课题「%s」%s 年度预算行「%s」的调整已退回：%s。请在课题页重新调整', p.name, b.year, l.purpose, n);
  end if;
  for who in select distinct x from (select a.submitted_by as x union select p.owner_id union select owner_id from project where id = p.parent_id) s where x is not null loop
    perform notify_user(who, msg);
  end loop;
end $$;

create view api.line_adjust as
  select a.id, a.line_id, b.year, b.project_id, a.category_id, c.name as category_name, a.purpose, a.q1, a.q2, a.q3, a.q4,
         a.q1 + a.q2 + a.q3 + a.q4 as amount, a.old_fixed, a.note, a.reject_note, a.status, a.submitted_at, a.decided_at, a.decide_note,
         (select name from app_user where id = a.submitted_by) as submitted_by_name, (select name from app_user where id = a.decided_by) as decided_by_name,
         (a.status = 'pending' and has_perm('budget.issue')) as can_decide
  from budget_line_adjust a join project_budget_line l on l.id = a.line_id join project_budget b on b.id = l.budget_id join budget_category c on c.id = a.category_id
  where has_perm('read.finance') or can_see_project(b.project_id);
grant select on api.line_adjust to app_api;

select expose('submit_line_adjust(uuid, uuid, text, numeric, numeric, numeric, numeric, text)', 'decide_line_adjust(uuid, boolean, text)');
insert into rbac_fn (fn, sig, perm) values ('decide_line_adjust', '*', 'budget.issue') on conflict do nothing;

-- ---------- 二至四：改原有函数（按原文替换，改不上就报错） ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    (1, 'public.issue_topic(int, uuid, text)', $a$project_id = p_project and coalesce(fixed, 0) > 0 and rejected_at is null)$a$, $a$project_id = p_project and coalesce(fixed, 0) > 0)$a$),
    (2, 'public.issue_topic(int, uuid, text)', $a$format('%s「%s」还差 %s 元', c.name, v.purpose, to_char(v.fixed - v.allocated, 'FM999,999,990.00'))$a$,
        $a$format('%s「%s」还差 %s 元%s', c.name, v.purpose, to_char(v.fixed - v.allocated, 'FM999,999,990.00'), case when v.rejected_at is not null then '（已驳回）' end)$a$),
    (3, 'public.issue_topic(int, uuid, text)', $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated and v.rejected_at is null;$a$, $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated;$a$),
    (4, 'public.issue_topic(int, uuid, text)', $a$请先在第 04 步核算表里放到项目·科目上（放不下的驳回给课题负责人），再点「核算完成」$a$,
        $a$请先在第 04 步核算表里放到项目·科目上；驳回的行要等课题负责人调整、审核通过后再放，再点「核算完成」$a$),
    (5, 'public.advance_budget_year(int, text, numeric, date)', $a$declare y budget_year; s numeric; n int;$a$, $a$declare y budget_year; s numeric; n int; nr int;$a$),
    (6, 'public.advance_budget_year(int, text, numeric, date)',
        $a$select count(*), coalesce(sum(fixed - allocated), 0) into n, s from v_line where year = p_year and coalesce(fixed, 0) > allocated and rejected_at is null;
    if n > 0 then raise exception '尚有 % 行核定数未放到项目·科目上，合计 %', n, s; end if;$a$,
        $a$select count(*), count(*) filter (where rejected_at is not null), coalesce(sum(fixed - allocated), 0) into n, nr, s from v_line where year = p_year and coalesce(fixed, 0) > allocated;
    if nr > 0 then raise exception '尚有 % 行核定数未放到项目·科目上（其中驳回 % 行），合计 %。驳回的行要等课题负责人调整、审核通过后再放', n, nr, s; end if;
    if n > 0 then raise exception '尚有 % 行核定数未放到项目·科目上，合计 %', n, s; end if;$a$),
    (7, 'public.reject_line(uuid, text)', $a$核定数暂不变，如需调整请联系财务岗。$a$, $a$请在课题页对这一行点「调整」，调整通过后由财务岗重新核算；在此之前课题不能核算完成。$a$),
    (8, 'public.adjust_fixed(uuid, numeric, text)', $a$  select * into l from project_budget_line where id = p_id for update;
  if not found then raise exception '该预算行不存在'; end if;$a$,
        $a$  select * into l from project_budget_line where id = p_id for update;
  if not found then raise exception '该预算行不存在'; end if;
  if l.rejected_at is not null then raise exception '该行已驳回，等课题负责人调整、审核通过'; end if;$a$),
    (9, 'public.unreject_line(uuid)', $a$  if l.rejected_at is null then raise exception '该行没有驳回'; end if;$a$,
        $a$  if l.rejected_at is null then raise exception '该行没有驳回'; end if;
  if exists (select 1 from budget_line_adjust where line_id = p_line and status = 'pending') then raise exception '该行有调整待审，请先通过或退回'; end if;$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0311：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $mig$;
