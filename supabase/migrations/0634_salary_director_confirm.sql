-- 0634 工资表加中心负责人确认（反馈 #246 第二点，中心负责人 12-10 定；整体上传不做，见 #255）
-- 指南：已同步（web/src/guide.tsx「工资：职级、每月工资表与本人工资条」、docs/manual/finance.md、docs/manual/director.md）
--   财务岗编好当月工资表后点「提交确认」：工资表转为待中心负责人确认，此后不能再改；正则私信各位中心负责人，
--   附当月人数、合计（另有课题提报的劳务时连笔数、合计一起写）和链接。确认权看权限点 salary.confirm，
--   私信、待办、按钮都按 salary_confirmers 这一份名单找人；名单为空（没人有确认权，或只剩编表、提交的两位）
--   时提交就报错，不会停在没人能确认的状态。
--   中心负责人（有 salary.confirm 权限）在工资页点「确认」或「退回」：任一位确认即可，编表和提交的人不能自己确认
--   （参照 sod_self）。待办和按钮与 sod_self 同一口径：编表或提交的人不列这条待办、不给按钮，只有全中心就这一位
--   时放行并记一笔。退回须写原因（不超过 300 字），回到草稿，私信提交的人；确认后私信提交的人，等财务岗点「支出确认」。
--   财务岗点「支出确认」（confirm_salary_month）：只有中心负责人已确认的月份才能点；之后照 0187 / 0315 / 0362 的逻辑
--   计入经费卡支出和劳务行，并私信每人工资条，每人只看得到自己的。
--   unconfirm_salary_month 撤回确认：已确认或中心负责人已确认（还没支出确认）的都能撤回，回到草稿，
--   要重新走中心负责人确认；撤回中心负责人已确认的，私信确认的那位中心负责人。
--   状态：draft 草稿 / submitted 待中心负责人确认 / approved 中心负责人已确认（待支出确认）/ confirmed 已确认。

-- ---------- 一、状态与每一步谁、何时办的 ----------
alter table salary_month drop constraint if exists salary_month_status_check;
alter table salary_month add constraint salary_month_status_check check (status in ('draft', 'submitted', 'approved', 'confirmed'));
alter table salary_month
  add column if not exists submitted_by uuid references app_user(id), add column if not exists submitted_at timestamptz,
  add column if not exists director_by uuid references app_user(id), add column if not exists director_at timestamptz,
  add column if not exists return_note text check (return_note is null or length(return_note) <= 300);

insert into rbac_perm (code, name, grp, scope, sort) values
  ('salary.confirm', '确认每月工资表（中心负责人）', '人员劳务', 'global', 47)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm)
select r.id, 'salary.confirm' from rbac_role r where r.code = 'director'
on conflict do nothing;

-- 这个月的工资表谁能确认：有 salary.confirm 的在用账号，去掉编表和提交的人；只剩他一位（全中心就这一位）时放行。
-- 与 director_decide_salary_month 里两次 sod_self 完全同一口径，私信、待办、按钮、提交时的检查都用这一份名单。
-- 只在函数和待办视图内部用（这些都以属主身份执行），不授给 app_api，不对外开放按任意用户查权限的入口。
create or replace function salary_confirmers(p_month date) returns setof uuid language sql stable security definer set search_path = public as $$
  with m as (select created_by, submitted_by from salary_month where month = p_month),
       h as (select u.id from app_user u where u.active and user_perm(u.id, 'salary.confirm'))
  select h.id from h, m
  where (h.id is distinct from m.created_by and h.id is distinct from m.submitted_by)
     or not exists (select 1 from h h2 where h2.id <> h.id)
$$;
revoke all on function salary_confirmers(date) from public;

-- 当前登录的人能不能确认这个月的工资表（api.salary_month 的 can_director_decide 用）：只回答本人，不接受别人的 id
create or replace function salary_can_decide(p_month date) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from salary_confirmers(p_month) x where x = app_uid())
$$;
revoke all on function salary_can_decide(date) from public;
grant execute on function salary_can_decide(date) to app_api;

-- 课题提报、经工资表发放的劳务（与 api.salary_month 的 labor_n / labor_total 同源）：私信和待办里一并写上，确认口径与支出口径一致
create or replace function salary_labor_note(p_month date) returns text language sql stable security definer set search_path = public as $$
  select case when count(*) > 0 then format('；另有课题提报的劳务 %s 笔，合计 %s 元', count(*), to_char(sum(e.amount), 'FM999,999,990.00')) else '' end
  from labor_entry e where e.month = p_month and e.source = 'topic' and e.status = 'confirmed'
$$;
revoke all on function salary_labor_note(date) from public;

-- 草稿才能改：待中心负责人确认、中心负责人已确认、已确认都说清楚卡在哪一步
create or replace function salary_draft(p_month date) returns salary_month language plpgsql stable security definer set search_path = public as $$
declare m salary_month;
begin
  select * into m from salary_month where month = p_month;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status = 'submitted' then raise exception '工资表已提交中心负责人确认，要改请等确认或退回'; end if;
  if m.status = 'approved' then raise exception '中心负责人已确认，待支出确认，要改请先撤回确认'; end if;
  if m.status = 'confirmed' then raise exception '工资表已确认，要改请先撤回确认'; end if;
  return m;
end $$;

-- ---------- 二、提交、确认或退回、支出确认 ----------
-- 财务岗提交：草稿 → 待中心负责人确认，此后不能再改
create or replace function submit_salary_month(p_month date) returns void language plpgsql security definer set search_path = public as $$
declare m salary_month; ppl int; tot numeric; d uuid;
begin
  perform need_perm('salary.manage');
  select * into m from salary_month where month = p_month for update;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status <> 'draft' then raise exception '工资表不在草稿状态'; end if;
  if m.legacy then raise exception '自飞书导入的历史工资表不能提交确认'; end if;
  select count(*)::int, coalesce(sum(amount), 0) into ppl, tot from salary_line where month = p_month;
  if ppl = 0 then raise exception '工资表还没有人，不能提交确认'; end if;
  if exists (select 1 from labor_entry where month = p_month and status = 'pending') then
    raise exception '本月还有 % 笔课题提报的劳务待确认，先确认或退回', (select count(*) from labor_entry where month = p_month and status = 'pending');
  end if;
  -- 确认权来自 salary.confirm：一个人都没有就提交不了，免得停在没人能确认的状态
  if not exists (select 1 from app_user u where u.active and user_perm(u.id, 'salary.confirm')) then
    raise exception '中心还没有能确认工资表的人：先在「权限」里给中心负责人授予「确认每月工资表」，再提交';
  end if;
  update salary_month set status = 'submitted', submitted_by = app_uid(), submitted_at = now(),
    director_by = null, director_at = null, return_note = null
  where month = p_month;
  -- 有确认权的只剩编表和提交的两位时，两人都会被职责分离拦下：报错（整笔撤回，仍是草稿），不留没人能确认的工资表
  if not exists (select 1 from salary_confirmers(p_month)) then
    raise exception '编表的人和提交的人都不能确认这张工资表，中心没有另一位能确认的人：请换一位提交，或在「权限」里再给一位中心负责人授予「确认每月工资表」';
  end if;
  -- 私信与待办、按钮同一份名单；编表或提交的人自己收不到（全中心只有他一位时照收，sod_self 放行）
  for d in select x from salary_confirmers(p_month) x loop
    perform notify_user_link(d, format('待确认：%s 工资表 %s 人，合计 %s 元%s。请在工资页确认或退回',
      to_char(p_month, 'YYYY-MM'), ppl, to_char(tot, 'FM999,999,990.00'), salary_labor_note(p_month)), '#/salary');
  end loop;
end $$;

-- 中心负责人确认或退回：待中心负责人确认 → 已确认（待支出确认）/ 草稿
create or replace function director_decide_salary_month(p_month date, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m salary_month; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('salary.confirm');
  select * into m from salary_month where month = p_month for update;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status <> 'submitted' then raise exception '工资表不在待中心负责人确认状态'; end if;
  if not p_ok and n is null then raise exception '退回须写明原因'; end if;
  if length(n) > 300 then raise exception '退回原因不超过 300 个字'; end if;
  -- 编表和提交的人不能自己确认：自己提的不能自己批，全中心只有一位时放行并记一笔
  perform sod_self('salary.confirm', m.submitted_by, '工资表');
  if m.created_by is distinct from m.submitted_by then perform sod_self('salary.confirm', m.created_by, '工资表'); end if;
  if p_ok then
    update salary_month set status = 'approved', director_by = app_uid(), director_at = now(), return_note = null where month = p_month;
    perform notify_user_link(m.submitted_by, format('%s 工资表中心负责人已确认，请在工资页点「支出确认」', to_char(m.month, 'YYYY-MM')), '#/salary');
  else
    update salary_month set status = 'draft', director_by = app_uid(), director_at = now(), return_note = n where month = p_month;
    perform notify_user_link(m.submitted_by, format('%s 工资表已退回：%s', to_char(m.month, 'YYYY-MM'), n), '#/salary');
  end if;
end $$;

-- 支出确认：只有中心负责人已确认的月份才能点；之后照 0187 / 0315 / 0362 的逻辑计入经费卡支出和劳务行、
-- 生成人员经费排布、写事件，并私信每人工资条
create or replace function confirm_salary_month(p_month date) returns void language plpgsql security definer set search_path = public as $$
declare m salary_month; n int; nocard int; r record; ym text := to_char(p_month, 'YYYY-MM'); gone text;
begin
  perform need_perm('salary.manage');
  select * into m from salary_month where month = p_month for update;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status = 'draft' then raise exception '工资表要先提交中心负责人确认，确认后才能支出确认'; end if;
  if m.status = 'submitted' then raise exception '中心负责人还没有确认工资表，不能支出确认'; end if;
  if m.status = 'confirmed' then raise exception '工资表已确认，要改请先撤回确认'; end if;
  if exists (select 1 from labor_entry where month = p_month and status = 'pending') then
    raise exception '本月还有 % 笔课题提报的劳务待确认，先确认或退回', (select count(*) from labor_entry where month = p_month and status = 'pending');
  end if;
  -- 0461：先剔除这个月之前已离开的人（离开当月照发）
  with x as (delete from salary_line l using person p
             where p.id = l.person_id and l.month = p_month and p.status = 'left' and coalesce(p.left_on, '-infinity'::date) < p_month
             returning p.name)
  select string_agg(name, '、') into gone from x;
  update salary_month set status = 'confirmed', confirmed_by = app_uid(), confirmed_at = now() where month = p_month;
  n := salary_staff_sync(p_month);
  select count(*) into nocard from labor_entry where month = p_month and status = 'confirmed' and card_id is null;
  for r in select p.user_id, (select sum(l.amount) from salary_line l where l.month = p_month and l.person_id = p.id) as amt
           from person p
           where p.user_id is not null
             and (exists (select 1 from salary_line l where l.month = p_month and l.person_id = p.id)
                  or exists (select 1 from labor_entry e where e.month = p_month and e.person_id = p.id and e.status = 'confirmed')) loop
    perform notify_user_link(r.user_id, case when r.amt is not null
      then format('%s 的工资条已确认，实发 %s 元，可在「我的工资」查看', ym, to_char(r.amt, 'FM999,999,990.00'))
      else format('%s 工资表已确认，可查看本人的工资条', ym) end, '#/salary', '查看工资条');
  end loop;
  if nocard > 0 then
    perform notify_user(app_uid(), format('%s 工资表已确认：有 %s 笔劳务还没挂上经费卡（学校未下达），登记下达挂卡后自动进人员经费排布', ym, nocard));
  end if;
  perform emit_event('salary_month', null, 'confirmed', 'approved', 'confirmed', jsonb_build_object('month', p_month, 'staff_rows', n, 'no_card', nocard, 'removed_left', gone));
end $$;

-- 撤回确认：回到草稿，要重新走中心负责人确认。
-- 已确认（支出确认过）的：这个月生成、还没进发放表的排布一并删掉；
-- 中心负责人已确认、还没支出确认的：还没计入支出，直接回草稿，私信确认的那位中心负责人（不用先支出确认再冲回）
create or replace function unconfirm_salary_month(p_month date, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare m salary_month;
begin
  perform need_perm('salary.manage');
  select * into m from salary_month where month = p_month for update;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status not in ('approved', 'confirmed') then raise exception '工资表还没有确认'; end if;
  if m.legacy then raise exception '自飞书导入的历史工资表不能撤回'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明撤回确认的原因'; end if;
  if m.status = 'confirmed' and exists (select 1 from staff_assignment where salary_month = p_month and sheet_id is not null) then
    raise exception '这个月生成的人员经费排布已进入发放表，不能撤回确认';
  end if;
  update salary_month set status = 'draft', confirmed_by = null, confirmed_at = null,
    submitted_by = null, submitted_at = null, director_by = null, director_at = null, return_note = null,
    note = left(concat_ws('；', note, to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' 撤回确认：' || btrim(p_note)), 300)
  where month = p_month;
  if m.status = 'confirmed' then
    delete from staff_assignment where salary_month = p_month and sheet_id is null;
  elsif m.director_by is not null and m.director_by is distinct from app_uid() then
    perform notify_user_link(m.director_by, format('%s 工资表已撤回中心负责人确认，回到草稿：%s。改好后会重新提交给你确认', to_char(p_month, 'YYYY-MM'), btrim(p_note)), '#/salary');
  end if;
  perform emit_event('salary_month', null, 'unconfirmed', m.status, 'draft', jsonb_build_object('month', p_month, 'note', btrim(p_note)));
end $$;

select expose('submit_salary_month(date)', 'director_decide_salary_month(date, boolean, text)');

-- ---------- 三、提交后劳务也不能再改 ----------
-- 改动 labor_entry 的入口都要卡住，不然结余会被事后改掉，或者留下没人能处理的待确认劳务，工资表卡在无出口的状态：
--   提报 propose_labor、确认或退回 decide_labor、撤回 withdraw_labor、退回后重交 resubmit_labor。
-- 挂卡只改经费卡、不动金额和状态（学校下达后补），照旧放行；工资条的金额经 salary_draft 卡住。
do $mig$
declare d text; o text;
begin
  d := pg_get_functiondef('public.propose_labor(uuid, uuid, date, numeric, text)'::regprocedure); o := d;
  d := replace(d, $a$  if exists (select 1 from salary_month where month = m and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(m, 'YYYY-MM'); end if;$a$,
    $a$  if exists (select 1 from salary_month where month = m and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(m, 'YYYY-MM'); end if;
  if exists (select 1 from salary_month where month = m and status in ('submitted', 'approved')) then
    raise exception '% 的工资表已提交中心负责人确认，不能再提报', to_char(m, 'YYYY-MM');
  end if;$a$);
  if d = o then raise exception '0634: propose_labor 没改上'; end if;
  execute d;

  d := pg_get_functiondef('public.decide_labor(uuid, boolean, text)'::regprocedure); o := d;
  d := replace(d, $a$  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '工资表已确认，要改请先撤回确认'; end if;$a$,
    $a$  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '工资表已确认，要改请先撤回确认'; end if;
  if exists (select 1 from salary_month where month = e.month and status in ('submitted', 'approved')) then
    raise exception '工资表已提交中心负责人确认，不能再改';
  end if;$a$);
  if d = o then raise exception '0634: decide_labor 没改上'; end if;
  execute d;

  d := pg_get_functiondef('public.withdraw_labor(uuid)'::regprocedure); o := d;
  d := replace(d, $a$  if e.source <> 'topic' or e.status = 'confirmed' then raise exception '已确认的劳务不能撤回'; end if;$a$,
    $a$  if e.source <> 'topic' or e.status = 'confirmed' then raise exception '已确认的劳务不能撤回'; end if;
  if exists (select 1 from salary_month where month = e.month and status in ('submitted', 'approved')) then
    raise exception '% 的工资表已提交中心负责人确认，要改请等确认或退回', to_char(e.month, 'YYYY-MM');
  end if;$a$);
  if d = o then raise exception '0634: withdraw_labor 没改上'; end if;
  execute d;

  d := pg_get_functiondef('public.resubmit_labor(uuid, numeric, text)'::regprocedure); o := d;
  d := replace(d, $a$  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(e.month, 'YYYY-MM'); end if;$a$,
    $a$  if exists (select 1 from salary_month where month = e.month and status = 'confirmed') then raise exception '% 的工资表已确认，不能再提报', to_char(e.month, 'YYYY-MM'); end if;
  if exists (select 1 from salary_month where month = e.month and status in ('submitted', 'approved')) then
    raise exception '% 的工资表已提交中心负责人确认，不能再提报', to_char(e.month, 'YYYY-MM');
  end if;$a$);
  if d = o then raise exception '0634: resubmit_labor 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 四、财务人事会议的本月工资一行跟上状态 ----------
do $mig$
declare d text; o text;
begin
  d := pg_get_functiondef('public.finmeet_finance(timestamptz, timestamptz)'::regprocedure); o := d;
  d := replace(d, $a$    else '工资表草稿，待确认' end$a$, $a$    when sm.status = 'submitted' then '工资表待中心负责人确认'
    when sm.status = 'approved' then '工资表中心负责人已确认，待支出确认'
    else '工资表草稿，待确认' end$a$);
  if d = o then raise exception '0634: finmeet_finance 没改上'; end if;
  execute d;
end $mig$;

-- ---------- 五、视图：工资表末尾加每一步谁、何时办的 ----------
create or replace view api.salary_month as
  select m.month, m.status, m.legacy, m.note, (select count(*)::int from salary_line l where l.month = m.month) as people,
         coalesce((select sum(l.amount) from salary_line l where l.month = m.month), 0) as total,
         c.name as created_by_name, m.created_at, f.name as confirmed_by_name, m.confirmed_at,
         (select count(*)::int from labor_entry e where e.month = m.month and e.source = 'topic' and e.status = 'confirmed') as labor_n,
         coalesce((select sum(e.amount) from labor_entry e where e.month = m.month and e.source = 'topic' and e.status = 'confirmed'), 0) as labor_total,
         (select count(*)::int from labor_entry e where e.month = m.month and e.status = 'pending') as labor_pending,
         s.name as submitted_by_name, m.submitted_at, d.name as director_by_name, m.director_at, m.return_note,
         (m.status = 'draft' and has_perm('salary.manage') and not m.legacy) as can_submit,
         (m.status = 'submitted' and salary_can_decide(m.month)) as can_director_decide,
         (m.status = 'approved' and has_perm('salary.manage')) as can_confirm_pay
  from salary_month m left join app_user c on c.id = m.created_by left join app_user f on f.id = m.confirmed_by
  left join app_user s on s.id = m.submitted_by left join app_user d on d.id = m.director_by
  where has_perm('salary.read');
comment on view api.salary_month is '每月工资表：draft 草稿 / submitted 待中心负责人确认 / approved 中心负责人已确认（待支出确认）/ confirmed 已确认；带每一步谁、何时办的';

-- 工资条：本人只看中心负责人确认、财务岗支出确认之后的
create or replace view api.salary_line as
  select l.id, l.month, l.person_id, p.name as person_name, l.grade_label, l.base, l.amount, l.adjust_note, l.campus, m.status, m.legacy,
         p.user_id = app_uid() as mine,
         case when has_perm('salary.read') then e.line_id end as charge_line_id,
         case when has_perm('salary.read') then (select t.code || ' ' || bl.purpose from project_budget_line bl join project_budget b on b.id = bl.budget_id join project t on t.id = b.project_id where bl.id = e.line_id) end as charge_label
  from salary_line l join salary_month m on m.month = l.month join person p on p.id = l.person_id left join labor_entry e on e.salary_line_id = l.id
  where has_perm('salary.read') or (p.user_id = app_uid() and app_uid() is not null and m.status = 'confirmed');

-- ---------- 六、中心负责人首页待办：走统一待办，不在 Home.tsx 里拼 ----------
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('salary_confirm', '工资表待确认', 'warn', '确认', 79, '工资表待中心负责人确认 {n} 张')
on conflict (kind) do update set tag = excluded.tag, tone = excluded.tone, go = excluded.go, sort = excluded.sort, daily = excluded.daily;

-- 不列编表或提交的人那条必然被 sod_self 拒绝的待办；全中心就他一位时照列（与 can_director_decide 同一份名单 salary_confirmers）
create or replace view todo_src_salary_confirm as
  select u.id as user_id, 'salary_confirm'::text as kind, 'salary_month'::text as obj_kind, null::uuid as obj_id,
         format('%s 年 %s 月 工资表 %s 人，合计 %s 元%s，待中心负责人确认',
                to_char(m.month, 'YYYY'), to_char(m.month, 'FMMM'),
                (select count(*)::int from salary_line l where l.month = m.month),
                to_char(coalesce((select sum(l.amount) from salary_line l where l.month = m.month), 0), 'FM999,999,990.00'),
                salary_labor_note(m.month)) as title,
         '#/salary'::text as link,
         m.submitted_at as since,
         null::date as due
  from salary_month m
  cross join lateral salary_confirmers(m.month) as u(id)
  where m.status = 'submitted';

select rebuild_my_todo();
