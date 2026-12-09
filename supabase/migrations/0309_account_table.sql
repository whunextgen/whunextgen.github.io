-- 0309 年度预算第 04 步核算改成一张表（中心负责人 2026-12-09 定）
--   一、核算时不要经费卡：财务岗把每一行的核定数放到「项目（fund_project）· 科目 · 金额」上；经费卡到第 06 步下达时再挂。
--       budget_allocation 加 fund_project_id（原有的行按经费卡所属项目补上），card_id 可以为空；
--       唯一键改成 (line_id, fund_project_id, card_id, subject_id)，空的 card_id 也算相同（nulls not distinct，Postgres 15 起）；
--       挂了卡的，卡须属于这个项目；任务书科目（template_subject.card_id）只能放在那张卡所属的项目上。
--   二、一个项目可放的科目（fund_project_subjects）：项目下有经费卡自己编了任务书科目的，用最近一张这样的卡的科目；
--       没有的，用项目模板的科目（card_id 为空的）。与 web/src/api.ts 的 projectSubjectsOf 一致。
--   三、place_lines：一次保存若干行；出现的每一行，原有的放法整行换成给的几份；原来同一项目·科目上挂了卡的，卡留着。
--       suggest_placement：各行还没放的部分，按各项目本年度可用（budget_source）减去已放的、剩得多的先放，只算不写。
--   四、驳回：reject_line 记下驳回时间、人、理由，清掉这一行的放法，通知课题负责人；unreject_line 撤销驳回。
--       驳回的行不挡「核算完成」和「登记学校已下达」，也不能支出、兑换。
--   五、核算完成（issue_topic、topic_issue.can_issue）：没驳回、核定数大于 0 的各行都放完（合计等于核定数），不看卡。
--       撤回核算不再清掉放法，改了再点「核算完成」。
--   六、已结束的经费卡（不是 active，或单据截止日、结清日早于今天 app_today()）不再推荐、不再自动分配，也不能再分配上去。
--   读 budget_allocation 而默认有卡的地方：没卡的行不占任何经费卡的格子（v_alloc 与支出按卡、科目对应，自然对不上），
--   调减核定数时先收没挂卡的（revise_fixed、apply_shift、adjust_fixed 原来只看挂了卡的）。

-- ---------- 一、budget_allocation ----------
alter table budget_allocation add column fund_project_id uuid references fund_project;
update budget_allocation a set fund_project_id = c.project_id from fund_card c where c.id = a.card_id;
alter table budget_allocation alter column fund_project_id set not null, alter column card_id drop not null;
alter table budget_allocation drop constraint budget_allocation_line_id_card_id_subject_id_key;
alter table budget_allocation add constraint budget_allocation_place_key unique nulls not distinct (line_id, fund_project_id, card_id, subject_id);
create index on budget_allocation (fund_project_id);

create function trg_alloc_project() returns trigger language plpgsql as $$
declare cp uuid; sc uuid;
begin
  if new.card_id is not null then
    select project_id into cp from fund_card where id = new.card_id;
    if new.fund_project_id is null then new.fund_project_id := cp;
    elsif cp is distinct from new.fund_project_id then raise exception '经费卡不属于这个项目';
    end if;
  end if;
  if new.fund_project_id is null then raise exception '请选择项目'; end if;
  select card_id into sc from template_subject where id = new.subject_id;
  if sc is not null and new.card_id is null and not exists (select 1 from fund_card where id = sc and project_id = new.fund_project_id) then
    raise exception '该科目是另一个项目的经费卡上的任务书科目';
  end if;
  return new;
end $$;
create trigger alloc_project before insert or update of card_id, fund_project_id, subject_id on budget_allocation for each row execute function trg_alloc_project();

-- ---------- 二、一个项目可放的科目 ----------
create function fund_project_subjects(p_project uuid) returns setof template_subject language sql stable security definer set search_path = public as $$
  with own as (
    select c.id from fund_card c where c.project_id = p_project and exists (select 1 from template_subject s where s.card_id = c.id)
    order by c.year desc, c.start_date desc, c.card_no limit 1)
  select s.* from template_subject s where s.card_id = (select id from own)
  union all
  select s.* from template_subject s join fund_project p on p.id = p_project
  where s.template_id = p.template_id and s.card_id is null and not exists (select 1 from own)
$$;
revoke all on function fund_project_subjects(uuid) from public;

-- ---------- 驳回的三列 ----------
alter table project_budget_line add column rejected_at timestamptz, add column rejected_by uuid references app_user, add column reject_note text;

-- ---------- 视图：v_line、v_alloc 在末尾加列；对外的几个视图跟上 ----------
create or replace view v_line as
  select l.id, b.year, b.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4, l.fixed,
         coalesce((select sum(amount) from budget_allocation a where a.line_id = l.id), 0) as allocated,
         coalesce(u.used, 0) as used, coalesce(u.actual, 0) as actual, coalesce(u.pending, 0) as pending,
         coalesce(u.a1, 0) as a1, coalesce(u.a2, 0) as a2, coalesce(u.a3, 0) as a3, coalesce(u.a4, 0) as a4,
         l.rejected_at, l.rejected_by, l.reject_note
  from project_budget_line l join project_budget b on b.id = l.budget_id
  left join (
    select x.line_id, sum(x.amt) as used, sum(x.amt) filter (where x.posted) as actual, sum(x.amt) filter (where x.pending) as pending,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 1) as a1,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 2) as a2,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 3) as a3,
           sum(x.amt) filter (where x.posted and budget_q(xb.year, x.posted_on) = 4) as a4
    from v_line_use x join project_budget_line xl on xl.id = x.line_id join project_budget xb on xb.id = xl.budget_id
    group by 1
  ) u on u.line_id = l.id
  where b.status = 'submitted';

-- 没挂卡的一份：与支出（按卡、科目）对不上，已用为 0，也不占任何经费卡格子的可用额（check_cell_alloc 只数挂在这张卡上的）
create or replace view v_alloc as
  select a.id, a.line_id, a.card_id, a.subject_id, a.amount,
         coalesce(sum(u.amt), 0) as used, coalesce(sum(u.amt) filter (where u.posted), 0) as actual,
         a.fund_project_id
  from budget_allocation a left join v_line_use u on u.line_id = a.line_id and u.card_id = a.card_id and u.subject_id = a.subject_id
  group by a.id;

-- 没挂卡的也列出来（原来与 fund_card 内连接，没卡的会丢）；末尾加项目
create or replace view api.budget_alloc as
  select a.id, a.line_id, l.year, l.project_id,
         case when can_see_card(a.card_id) then a.card_id end as card_id,
         case when can_see_card(a.card_id) then k.card_no end as card_no,
         case when can_see_card(a.card_id) then k.name end as card_name,
         k.end_rule, coalesce(k.settle_date, k.cutoff_date) as card_end, a.subject_id, s.name as subject_name, a.amount, a.used, a.actual,
         a.fund_project_id, f.name as fund_project_name
  from v_alloc a join v_line l on l.id = a.line_id left join fund_card k on k.id = a.card_id
  join template_subject s on s.id = a.subject_id join fund_project f on f.id = a.fund_project_id
  where can_manage_project(l.project_id);

create or replace view api.line_exec as
  select l.id, l.year, l.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4, l.fixed, l.allocated, l.used, l.actual, l.pending,
         l.a1, l.a2, l.a3, l.a4,
         l.rejected_at, l.reject_note, (select name from app_user where id = l.rejected_by) as rejected_by_name
  from v_line l where can_see_project(l.project_id);

create or replace view api.budget_line as
  select l.id, l.budget_id, b.year, b.project_id, l.category_id, l.purpose, l.q1, l.q2, l.q3, l.q4,
         l.q1 + l.q2 + l.q3 + l.q4 as declared, l.applied, l.adjust_note, l.fixed,
         l.resource_id, r.name as resource_name, r.kind as resource_kind, r.unit as resource_unit, l.plan_qty,
         l.rejected_at, l.reject_note, (select name from app_user where id = l.rejected_by) as rejected_by_name
  from project_budget_line l join project_budget b on b.id = l.budget_id left join resource r on r.id = l.resource_id
  where can_see_project(b.project_id);

-- 核算完成的条件：没驳回、核定数大于 0 的各行都放完；末尾加驳回的核定数合计、还没放完的行数
create or replace view api.topic_issue as
  select b.year, b.project_id, p.code, p.name, b.status, b.issued_at,
         (select name from app_user where id = b.issued_by) as issued_by_name, b.issue_note,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as fixed,
         (select coalesce(sum(v.allocated), 0) from v_line v where v.year = b.year and v.project_id = b.project_id) as allocated,
         (b.issued_at is null and b.status = 'submitted' and y.stage = 'fixed' and (has_perm('read.finance') or app_role() in ('finance','director'))
          and exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0 and v.rejected_at is null)
          and not exists (select 1 from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is null and coalesce(v.fixed, 0) > v.allocated)) as can_issue,
         (b.issued_at is not null and y.stage = 'fixed' and app_role() in ('finance','director')) as can_unissue,
         (select coalesce(sum(v.fixed), 0) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is not null) as rejected,
         (select count(*) from v_line v where v.year = b.year and v.project_id = b.project_id and v.rejected_at is null and coalesce(v.fixed, 0) > v.allocated)::int as open_n
  from project_budget b join project p on p.id = b.project_id join budget_year y on y.year = b.year
  where app_role() is not null and p.layer = 'big';

-- ---------- 逐个函数换几处（取当前定义，没换上即报错） ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    -- 已结束的经费卡不再分配、推荐、自动分配
    (1,  'public.allocate_line(uuid, jsonb)', $a$select c.card_no, c.status, c.start_date, c.cutoff_date,$a$, $a$select c.card_no, c.status, c.start_date, c.cutoff_date, c.settle_date,$a$),
    (2,  'public.allocate_line(uuid, jsonb)', $a$raise exception '% 的有效期不在 % 年度内', x.card_no, l.year;
    end if;$a$,
         $a$raise exception '% 的有效期不在 % 年度内', x.card_no, l.year;
    end if;
    if x.cutoff_date < app_today() or x.settle_date < app_today() then raise exception '% 已结束（%），不能再放', x.card_no, least(x.cutoff_date, coalesce(x.settle_date, x.cutoff_date)); end if;$a$),
    (3,  'public.allocate_line(uuid, jsonb)', $a$on conflict (line_id, card_id, subject_id)$a$, $a$on conflict (line_id, fund_project_id, card_id, subject_id)$a$),
    (4,  'public.allocate_line(uuid, jsonb)', $a$if not found then raise exception '该预算行不存在，或所在研究单元预算尚未提交'; end if;$a$,
         $a$if not found then raise exception '该预算行不存在，或所在研究单元预算尚未提交'; end if;
  if l.rejected_at is not null then raise exception '该行已驳回，先撤销驳回再放'; end if;$a$),
    (5,  'public.allocate_topic(int, uuid)', $a$on conflict (line_id, card_id, subject_id)$a$, $a$on conflict (line_id, fund_project_id, card_id, subject_id)$a$),
    (6,  'public.allocate_topic(int, uuid)', $a$where k.status = 'active' and k.start_date$a$, $a$where k.status = 'active' and coalesce(k.settle_date, k.cutoff_date) >= app_today() and k.cutoff_date >= app_today() and k.start_date$a$),
    (7,  'public.allocate_topic(int, uuid)', $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated$a$, $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated and v.rejected_at is null$a$),
    (8,  'public.auto_allocate(int)', $a$on conflict (line_id, card_id, subject_id)$a$, $a$on conflict (line_id, fund_project_id, card_id, subject_id)$a$),
    (9,  'public.auto_allocate(int)', $a$where k.status = 'active' and k.start_date$a$, $a$where k.status = 'active' and coalesce(k.settle_date, k.cutoff_date) >= app_today() and k.cutoff_date >= app_today() and k.start_date$a$),
    (10, 'public.auto_allocate(int)', $a$where v.year = p_year and coalesce(v.fixed, 0) > v.allocated$a$, $a$where v.year = p_year and coalesce(v.fixed, 0) > v.allocated and v.rejected_at is null$a$),
    (11, 'public.suggest_allocation(uuid)', $a$where k.status = 'active' and k.start_date$a$, $a$where k.status = 'active' and coalesce(k.settle_date, k.cutoff_date) >= app_today() and k.cutoff_date >= app_today() and k.start_date$a$),
    -- 调减核定数：没挂卡的份先收（原来与 fund_card 内连接，没卡的收不到）
    (12, 'public.revise_fixed(uuid, numeric, text)', $a$from v_alloc x join fund_card k on k.id = x.card_id$a$, $a$from v_alloc x left join fund_card k on k.id = x.card_id$a$),
    (13, 'public.revise_fixed(uuid, numeric, text)', $a$order by case k.end_rule$a$, $a$order by (k.id is not null), case k.end_rule$a$),
    (14, 'public.apply_shift(uuid)', $a$from v_alloc x join fund_card k on k.id = x.card_id$a$, $a$from v_alloc x left join fund_card k on k.id = x.card_id$a$),
    (15, 'public.apply_shift(uuid)', $a$order by case k.end_rule$a$, $a$order by (k.id is not null), case k.end_rule$a$),
    (16, 'public.adjust_fixed(uuid, numeric, text)', $a$from budget_allocation x join fund_card k on k.id = x.card_id$a$, $a$from budget_allocation x left join fund_card k on k.id = x.card_id$a$),
    (17, 'public.adjust_fixed(uuid, numeric, text)', $a$order by case k.end_rule$a$, $a$order by (k.id is not null), case k.end_rule$a$),
    -- 核算完成：驳回的行不算；放到项目·科目即可，不看卡
    (18, 'public.issue_topic(int, uuid, text)', $a$project_id = p_project and coalesce(fixed, 0) > 0)$a$, $a$project_id = p_project and coalesce(fixed, 0) > 0 and rejected_at is null)$a$),
    (19, 'public.issue_topic(int, uuid, text)', $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated$a$, $a$v.project_id = p_project and coalesce(v.fixed, 0) > v.allocated and v.rejected_at is null$a$),
    (20, 'public.issue_topic(int, uuid, text)', $a$以下预算行尚未分配到经费卡：%。请先在「各预算行分配情况」中逐行分配（对话框已按推荐预填，请核对后保存），再点「核算完成」$a$,
         $a$以下预算行尚未放完：%。请先在第 04 步核算表里放到项目·科目上（放不下的驳回给课题负责人），再点「核算完成」$a$),
    -- 撤回核算：放法留着，改了再点「核算完成」
    (21, 'public.unissue_topic(int, uuid)', $a$delete from budget_allocation a using project_budget_line pl where pl.id = a.line_id and pl.budget_id = b.id;$a$, ''),
    -- 登记学校下达：驳回的行不算
    (22, 'public.advance_budget_year(int, text, numeric, date)', $a$from v_line where year = p_year and coalesce(fixed, 0) > allocated;$a$, $a$from v_line where year = p_year and coalesce(fixed, 0) > allocated and rejected_at is null;$a$),
    (23, 'public.advance_budget_year(int, text, numeric, date)', $a$'尚有 % 行核定数未分配至经费卡，合计 %'$a$, $a$'尚有 % 行核定数未放到项目·科目上，合计 %'$a$),
    (24, 'public.advance_budget_year(int, text, numeric, date)', $a$'已有预算行放到经费卡，请先撤回核算、清空分配再退回'$a$, $a$'已有预算行放到项目·科目上，请先撤回核算、清空再退回'$a$),
    (25, 'public.unsettle_tiers(int)', $a$'已有预算行放到经费卡，请先撤回核算、清空分配再撤回'$a$, $a$'已有预算行放到项目·科目上，请先撤回核算、清空再撤回'$a$),
    -- 驳回的行不能支出、兑换、申领资源
    (26, 'public.line_live(uuid)', $a$where pl.id = p_line and b.status = 'submitted' and ($a$, $a$where pl.id = p_line and b.status = 'submitted' and pl.rejected_at is null and ($a$),
    (27, 'public.notify_topic_review()', $a$在各预算行放好经费卡后点「核算完成」$a$, $a$把各预算行放到项目·科目上后点「核算完成」$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0309：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $mig$;

-- ---------- 三、批量保存：place_lines ----------
-- p_parts：[{line_id, fund_project_id, subject_id, amount}, ...]。出现的每一行，原有的放法整行换成给的几份（金额为 0 或空的只表示这一行要清空）。
create function place_lines(p_year int, p_parts jsonb) returns int language plpgsql security definer set search_path = public as $$
declare y budget_year; x record; s numeric; lid uuid; n int := 0; keep jsonb;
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
    n := n + 1;
  end loop;
  for x in select distinct a.card_id, a.subject_id from budget_allocation a
           where a.card_id is not null and a.line_id in (select (e->>'line_id')::uuid from jsonb_array_elements(p_parts) e) loop
    perform check_cell_alloc(x.card_id, x.subject_id);
  end loop;
  return n;
end $$;

-- ---------- 三、推荐：suggest_placement ----------
-- 各行还没放的部分（没驳回的），按核定数从大到小；项目按本年度可用（budget_source）减去已放、减去前面推荐的，剩得多的先放；
-- 科目取这一行的预算科目对应的学校科目（category_subject）里、这个项目可放的、排序最前的一个。没有能放的行不给推荐。只算不写。
create function suggest_placement(p_year int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record; p record; need numeric; take numeric; sub uuid; rem jsonb; out jsonb := '[]'::jsonb;
begin
  perform need_role('finance','director');
  select coalesce(jsonb_object_agg(s.fund_project_id::text, s.amount - coalesce(pl.placed, 0)), '{}'::jsonb) into rem
  from budget_source s join fund_project f on f.id = s.fund_project_id
  left join (select a.fund_project_id, sum(a.amount) as placed from budget_allocation a join project_budget_line bl on bl.id = a.line_id
             join project_budget b on b.id = bl.budget_id where b.year = p_year group by 1) pl on pl.fund_project_id = s.fund_project_id
  where s.year = p_year and f.status = 'active';
  for l in select v.id, v.category_id, coalesce(v.fixed, 0) - v.allocated as need from v_line v
           where v.year = p_year and v.rejected_at is null and coalesce(v.fixed, 0) > v.allocated order by v.fixed desc, v.id loop
    need := l.need;
    for p in select key::uuid as fp, value::numeric as left_amt from jsonb_each_text(rem) where value::numeric > 0 order by value::numeric desc, key loop
      exit when need <= 0;
      select t.id into sub from fund_project_subjects(p.fp) t join category_subject m on m.subject_id = t.id and m.category_id = l.category_id
      order by t.sort, t.code limit 1;
      continue when sub is null;
      take := least(need, p.left_amt);
      out := out || jsonb_build_object('line_id', l.id, 'fund_project_id', p.fp, 'subject_id', sub, 'amount', take);
      rem := jsonb_set(rem, array[p.fp::text], to_jsonb(p.left_amt - take));
      need := need - take;
    end loop;
  end loop;
  return out;
end $$;

-- ---------- 四、驳回 ----------
create function reject_line(p_line uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare l project_budget_line; b project_budget; y budget_year; p project; who uuid; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director');
  select * into l from project_budget_line where id = p_line for update;
  if not found then raise exception '该预算行不存在'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可驳回'; end if;
  if b.status <> 'submitted' then raise exception '该课题预算尚未提交'; end if;
  if b.issued_at is not null then raise exception '该课题已核算完成，请先撤回核算再驳回'; end if;
  if l.rejected_at is not null then raise exception '该行已驳回'; end if;
  if n is null then raise exception '请填写驳回理由'; end if;
  if exists (select 1 from v_alloc where line_id = p_line and used > 0) then raise exception '该行已有支出，不能驳回'; end if;
  delete from budget_allocation where line_id = p_line;
  update project_budget_line set rejected_at = now(), rejected_by = app_uid(), reject_note = n where id = p_line;
  select * into p from project where id = b.project_id;
  for who in select distinct x from (select p.owner_id as x union select owner_id from project where id = p.parent_id) s where x is not null loop
    perform notify_user(who, format('课题「%s」%s 年度的预算行「%s」核算时放不下，已驳回：%s。核定数暂不变，如需调整请联系财务岗。', p.name, b.year, l.purpose, n));
  end loop;
end $$;

create function unreject_line(p_line uuid) returns void language plpgsql security definer set search_path = public as $$
declare l project_budget_line; b project_budget; y budget_year;
begin
  perform need_role('finance','director');
  select * into l from project_budget_line where id = p_line for update;
  if not found then raise exception '该预算行不存在'; end if;
  if l.rejected_at is null then raise exception '该行没有驳回'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可撤销驳回'; end if;
  if b.issued_at is not null then raise exception '该课题已核算完成，请先撤回核算'; end if;
  update project_budget_line set rejected_at = null, rejected_by = null, reject_note = null where id = p_line;
end $$;

select expose('place_lines(int, jsonb)', 'suggest_placement(int)', 'reject_line(uuid, text)', 'unreject_line(uuid)');
insert into rbac_fn (fn, sig, perm) values ('place_lines', '*', 'budget.issue'), ('suggest_placement', '*', 'budget.issue'),
  ('reject_line', '*', 'budget.issue'), ('unreject_line', '*', 'budget.issue') on conflict do nothing;
