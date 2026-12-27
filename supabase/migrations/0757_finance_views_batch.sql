-- 0757 财务几页的慢视图整批算（2026-12-27）：api.project、api.line_pick 原来对每一行各调几次函数，改成各查一次再按编号对上；api.users 每行要调的 device_state 改轻。
-- 只改算法：列、行、权限和文字都不变（test/finance-views-batch.test.mjs 逐字核对）。
-- 单个课题、单条预算行的判断函数照旧保留，别处还在用；以后改 can_edit_project、can_see_project、is_on_project、can_use_project、
-- project_member_count、line_live_base 的规矩，这里要一起改（同一个测试会拿两边逐行比，不一致就不通过）。
-- 这两张视图原来没写排序：课题读出来是表里存放的次序，照旧（ctid）；预算行的次序随执行办法变，现在固定按年度、课题编号、类别、用途排。
-- 可重跑
-- 指南：不涉及

-- 一、课题与研究单元的人数，一次算完。口径同 project_member_count、topic_member_effective
create or replace function project_member_counts() returns table(project_id uuid, members integer, direct_members integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare d date := app_today();
begin
  if app_role() is null then return; end if;
  return query
  with ok as (
    select p.id, p.layer, p.parent_id, p.owner_id from project p where p.active and not p.proposed and p.kind <> 'public'
  ), roster as materialized (
    select m.project_id, m.person_id from project_member m join person pr on pr.id = m.person_id left join app_user u on u.id = pr.user_id
    where pr.status in ('active', 'offroll') and (pr.user_id is null or u.active) and m.joined_on <= d and (m.left_on is null or m.left_on > d)
  ), direct as (
    select r.project_id, count(distinct r.person_id)::integer as n from roster r group by r.project_id
  ), units as (
    select c.id, c.parent_id as topic, c.owner_id from ok c join ok t on t.id = c.parent_id and t.layer = 'big' where c.layer = 'paper'
  ), rolled as (
    select z.topic, count(distinct z.k)::integer as n from (
      select r.project_id as topic, r.person_id::text as k from roster r
      union all select un.topic, r.person_id::text from units un join roster r on r.project_id = un.id
      union all select un.topic, coalesce(pr.id::text, 'u:' || u.id::text) from units un join app_user u on u.id = un.owner_id left join person pr on pr.user_id = u.id
        where u.active and (pr.id is null or pr.status in ('active', 'offroll'))
    ) z group by z.topic
  )
  select o.id, case when o.layer = 'big' then coalesce(rl.n, 0) else coalesce(dr.n, 0) end, coalesce(dr.n, 0)
  from ok o left join direct dr on dr.project_id = o.id left join rolled rl on rl.topic = o.id;
end $$;
revoke execute on function project_member_counts() from public;
grant execute on function project_member_counts() to app_api;

-- 二、当前登录的人对每个课题和研究单元的权限，一次算完。口径同 is_on_project、can_edit_project、can_see_project、has_perm
create or replace function my_project_flags() returns table(project_id uuid, on_project boolean, can_edit boolean, can_see boolean, can_budget boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := app_uid(); d date := app_today(); live boolean; role_ok boolean;
  all_bud boolean; all_rd boolean; own_bud boolean; own_rd boolean; h_comp boolean; h_bud boolean; h_rd boolean; h_all boolean;
begin
  if me is null then return; end if;
  live := exists (select 1 from app_user u where u.id = me and u.active);
  role_ok := app_role() is not null;
  all_bud := user_perm(me, 'budget.project'); all_rd := user_perm(me, 'read.budget');   -- 不限课题的那部分
  own_bud := live and exists (select 1 from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where r.code = 'project_owner' and rp.perm = 'budget.project');
  own_rd := live and exists (select 1 from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where r.code = 'project_owner' and rp.perm = 'read.budget');
  h_comp := has_perm('budget.compile'); h_bud := has_perm('budget.project'); h_rd := has_perm('read.budget');
  h_all := has_perm('read.budget') and has_perm('read.finance');
  return query
  with g as (   -- 只在某个课题上的授权
    select g.project_id, bool_or(rp.perm = 'budget.project') as bud, bool_or(rp.perm = 'read.budget') as rd
    from rbac_grant g join rbac_role_perm rp on rp.role_id = g.role_id
    where live and g.user_id = me and g.project_id is not null and rp.perm in ('budget.project', 'read.budget')
      and g.revoked_at is null and g.from_date <= d and (g.to_date is null or g.to_date >= d)
    group by g.project_id
  ), mem as (
    select distinct m.project_id from project_member m join person pr on pr.id = m.person_id where pr.user_id = me and m.left_on is null
  ), x as materialized (
    select p.id, p.parent_id, p.active, p.proposed, mem.project_id is not null as mem,
      all_bud or coalesce(g.bud, false) or (own_bud and coalesce(p.owner_id = me, false)) as bud,
      all_rd or coalesce(g.rd, false) or (own_rd and coalesce(p.owner_id = me, false)) as rd
    from project p left join g on g.project_id = p.id left join mem on mem.project_id = p.id
  )
  select x.id, x.mem or x.bud,
    h_comp or ((h_bud or x.bud) and x.active),
    h_comp or ((h_bud or x.bud) and x.active) or ((h_rd or x.rd) and x.active) or h_all
      or (x.active and coalesce(t.active, false) and (h_bud or t.bud))
      or (role_ok and x.active and not x.proposed),
    h_bud or x.bud
  from x left join x t on t.id = x.parent_id;
end $$;
revoke execute on function my_project_flags() from public;
grant execute on function my_project_flags() to app_api;

-- 当前登录的人能用哪些课题的预算。口径同 can_use_project
create or replace function my_usable_projects() returns table(project_id uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if has_perm('budget.compile') or has_perm('request.process') then return query select p.id from project p; return; end if;
  return query
  with f as materialized (select f.project_id as id from my_project_flags() f where f.on_project)
  select p.id from project p
  where case when p.kind = 'public' then exists (select 1 from f join project a on a.id = f.id where a.active and not a.proposed)
             else p.id in (select f.id from f) or p.id in (select c.parent_id from project c join f on f.id = c.id where c.active and not c.proposed and c.parent_id is not null) end;
end $$;
revoke execute on function my_usable_projects() from public;
grant execute on function my_usable_projects() to app_api;

-- 按编号分组再连接：读的人没要人数、权限这几列时，数据库自动省掉这两次计算
create or replace view api.project as
  select p.id, p.code, p.name, p.kind, p.owner_id, u.name as owner_name, p.active,
    coalesce(f.can_edit, false) as mine,
    p.labor_cap_ratio, p.layer, p.parent_id, pp.code as parent_code, pp.name as parent_name, pp.owner_id as parent_owner_id,
    coalesce(f.can_see, false) as seen,
    coalesce(f.on_project, false) as member,
    p.kind <> 'public' and p.active and (select app_role()) = 'director' as can_roster,
    coalesce(c.members, 0) as members,
    u.scholar_url as owner_scholar_url,
    coalesce(c.direct_members, 0) as direct_members,
    p.unit_status, p.recruiting, p.aldine_main, p.repo_url, p.target_venue,
    p.layer = 'paper' and coalesce(p.owner_id = (select app_uid()) or f.on_project or (select app_role()) = 'director', false) as can_edit_basics,
    p.layer = 'paper' and coalesce(p.owner_id = (select app_uid()) or (select app_role()) = 'director', false) as can_manage_unit,
    p.target_due,
    p.kind <> 'public' and p.active and (coalesce(f.can_budget, false) or (select has_perm('budget.setup'))) as can_recall
  from project p
  left join app_user u on u.id = p.owner_id
  left join project pp on pp.id = p.parent_id
  left join (select z.project_id, bool_or(z.can_edit) as can_edit, bool_or(z.can_see) as can_see, bool_or(z.on_project) as on_project, bool_or(z.can_budget) as can_budget
             from my_project_flags() z group by z.project_id) f on f.project_id = p.id
  left join (select z.project_id, max(z.members) as members, max(z.direct_members) as direct_members from project_member_counts() z group by z.project_id) c on c.project_id = p.id
  where (select app_role()) is not null and (p.active or (select has_perm('budget.setup'))
    or (p.layer = 'paper' and (p.owner_id = (select app_uid()) or (select app_role()) = 'director'
      or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = (select app_uid()) and m.left_on is null))))
  order by p.ctid;

-- 三、参与方式（api.users 每个账号调一次，视图不动）。原来经 person_at 把学校、编制、级别都查一遍，这里只用得到线上线下。同一个人同一天只有一条有效的参与方式（person_mode_once）
create or replace function device_state(p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare d date := app_today();
begin
  return coalesce((select case when p.status = 'left' then 'left' when m.mode in ('offline', 'both') then 'ok' when m.mode = 'online' then 'online' else 'blank' end
    from person p left join person_mode m on m.person_id = p.id and m.voided_at is null and coalesce(m.start_on <= d, true) and coalesce(m.end_on >= d, true)
    where p.user_id = p_user limit 1), 'blank');
end $$;

-- 四、选预算行。拦在哪一步的文字只写一处，单行的 line_block_now 和整批的视图都用它
create or replace function line_block_text(p_hold text, p_fixed numeric, p_allocated numeric, p_coin boolean, p_settled numeric, p_open numeric, p_cards integer) returns text
language sql stable as $$
  select case
    when p_hold is not null then '暂停：' || p_hold
    when p_settled > 0 and p_open <= 0 then '卡已结清：这一行的预算还挂在已结清的经费卡上，等财务岗改挂'
    when coalesce(p_fixed, 0) > p_allocated and not p_coin then
      format('调增未补放：核定数比已放的多 %s 元，补放前只能用已放的部分', to_char(coalesce(p_fixed, 0) - p_allocated, 'FM999,999,990.00'))
    when p_allocated <= 0 then '还没放到经费卡'
    when p_cards > 1 then format('分放在 %s 张经费卡上，超出单张卡剩余的自动拆单', p_cards) end
$$;
revoke execute on function line_block_text(text, numeric, numeric, boolean, numeric, numeric, integer) from public;
grant execute on function line_block_text(text, numeric, numeric, boolean, numeric, numeric, integer) to app_api;
create or replace function line_block_now(p_line uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare l v_line; cs record;
begin
  select * into l from v_line where id = p_line;
  if not found then return null; end if;
  select * into cs from line_card_state(p_line);
  return line_block_text(line_hold_note(p_line), l.fixed, l.allocated, line_is_coin(p_line), cs.settled_rest, cs.active_rest + cs.cardless_rest, cs.active_cards);
end $$;

create or replace view api.line_pick as
  select l.id, l.project_id, p.code as project_code, p.name as project_name, l.category_id, c.name as category_name, l.purpose, c.asset,
    (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'spec', i.spec, 'qty', i.qty, 'received', i.received_at is not null) order by i.sort, i.created_at), '[]'::jsonb)
       from budget_line_item i where i.line_id = l.id) as items,
    greatest(coalesce(l.fixed, 0) - l.used, 0) as remaining,
    b.issued_at,
    line_block_text(h.note, l.fixed, l.allocated, coalesce(c.coin, false), coalesce(s.settled, 0), coalesce(s.open, 0), coalesce(s.cards, 0)) as block,
    coalesce(s.card_n, 0) as cards,
    h.note as hold_note
  from v_line l
  join project_budget_line pl on pl.id = l.id
  join project p on p.id = l.project_id
  join budget_category c on c.id = l.category_id
  join budget_year y on y.year = l.year
  join project_budget b on b.year = l.year and b.project_id = l.project_id
  -- 各行放在卡上的情况，一次算完。口径同 line_card_state
  left join (select a.line_id,
      coalesce(sum(a.amount - a.used) filter (where k.status <> 'active'), 0) as settled,
      coalesce(sum(a.amount - a.used) filter (where k.status = 'active' or a.card_id is null), 0) as open,
      (count(distinct a.card_id) filter (where k.status = 'active' and a.amount - a.used > 0))::integer as cards,
      (count(distinct a.card_id) filter (where k.status = 'active'))::integer as card_n
    from v_alloc a left join fund_card k on k.id = a.card_id group by a.line_id) s on s.line_id = l.id
  cross join lateral (select case when pl.school_hold is not null then line_hold_note(l.id) end as note) h
  where (select app_role()) is not null and p.active and coalesce(l.fixed, 0) > 0
    -- 口径同 line_live_base（v_line 里只有已提交的预算）
    and l.rejected_at is null
    and ((y.stage = 'issued' and (select app_today()) between budget_year_start(b.year) and budget_year_end(b.year)) or (y.stage in ('fixed', 'issued') and b.issued_at is not null))
    and p.id in (select z.project_id from my_usable_projects() z)
  order by b.year, p.code nulls last, c.sort, l.purpose, l.id;
