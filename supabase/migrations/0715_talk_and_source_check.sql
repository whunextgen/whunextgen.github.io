-- 0715 退组前谈一次 1v1；预算调整先由财务核对经费来源（中心负责人 2026-12-23 定）
--   一、建议退组、学期考核结论为建议退组的：中心负责人和本人谈过一次 1v1 才能同意；退回不需要。
--       1v1 沿用面谈记录（dmeet）：提出之后中心负责人和本人已有一次办结的面谈，直接算数；没有的，在「决定」里登记日期和纪要（选填）。
--       纪要只有中心负责人和本人看得到。学期考核里建议退组的不再书面申辩；考核人签署照旧，其他结论不变。
--   二、预算调整（追加、调减同一个入口）：提交后先由财务核对，写明经费来源；通过后才进中心负责人的「决定」，没核对的不能同意。
--       财务自己提交的由另一位财务核对；中心只有一位财务时由本人核对，页面上注明；一位也没有时由中心负责人核对。
--   三、执行时：已在等待的预算调整自动回到财务核对；不改金额、不发消息。
-- 指南：已同步（「决定」一节、学期考核一节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0715：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、1v1 ----------
-- 登记的 1v1：只记日期（held_on），没登录过正则的人按档案记（person_id），账号可以空
alter table dmeet add column held_on date, add column person_id uuid references person(id), alter column guest_id drop not null;
alter table dmeet add constraint dmeet_guest_known check (guest_id is not null or person_id is not null);

-- 这一项要谈的人；不需要 1v1 的为空
create function center_talk_person(d center_decision) returns uuid language sql stable security definer set search_path = public as $$
  select case d.kind when 'removal' then d.ref_id when 'term_review' then (select r.person_id from term_review r where r.id = d.ref_id and r.conclusion = 'leave') end $$;
-- 提出之后，中心负责人和本人办结的最近一次面谈
create function center_talk_on(d center_decision) returns uuid language sql stable security definer set search_path = public as $$
  select m.id from dmeet m join app_user h on h.id = m.host_id and h.role = 'director' join person p on p.id = center_talk_person(d)
  where m.status = 'done' and (m.person_id = p.id or m.guest_id = p.user_id)
    and case when m.held_on is not null then m.held_on >= (d.created_at at time zone 'Asia/Shanghai')::date and m.held_on <= app_today()
             else m.starts_at >= d.created_at and m.starts_at <= app_now() end
  order by m.starts_at desc limit 1 $$;
create function need_center_talk(p_kind text, p_ref uuid) returns void language plpgsql stable security definer set search_path = public as $$
declare d center_decision;
begin
  select * into d from center_decision where kind = p_kind and ref_id = p_ref and status = 'open' order by seq desc limit 1;
  if not found or (center_talk_person(d) is not null and center_talk_on(d) is null) then
    raise exception '请先和本人谈一次 1v1，登记后才能同意退组';
  end if;
end $$;

create function log_center_talk(p_id uuid, p_on date, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare d center_decision; pr person; nt text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid; since date;
begin
  if app_role() is distinct from 'director' then raise exception '1v1 由中心负责人登记' using errcode = '42501'; end if;
  select * into d from center_decision where id = p_id for update;
  if not found or d.status <> 'open' then raise exception '这一项不存在或已办结'; end if;
  if center_talk_person(d) is null then raise exception '这一项不需要 1v1'; end if;
  if center_talk_on(d) is not null then raise exception '已经有一次 1v1 的记录，不必再登记'; end if;
  since := (d.created_at at time zone 'Asia/Shanghai')::date;
  if p_on is null then raise exception '请填写 1v1 的日期'; end if;
  if p_on > app_today() then raise exception '1v1 的日期不能在以后'; end if;
  if p_on < since then raise exception '须是提出之后谈的，最早 %', to_char(since, 'YYYY-MM-DD'); end if;
  if length(nt) > 300 then raise exception '纪要不超过 300 个字'; end if;
  select * into pr from person where id = center_talk_person(d);
  insert into dmeet (host_id, guest_id, person_id, starts_at, minutes, status, held_on, closed_by, closed_at, close_note)
  values (app_uid(), pr.user_id, pr.id, p_on::timestamp at time zone 'Asia/Shanghai', 0, 'done', p_on, app_uid(), now(), nt) returning id into v_id;
  return v_id;
end $$;

select pg_temp.fn_sub('decide_center(uuid,boolean,text)', 'select * into pr from person where id = d.ref_id;
    if p_accept then perform person_leave', 'select * into pr from person where id = d.ref_id;
    if p_accept then perform need_center_talk(''removal'', d.ref_id); perform person_leave');
select pg_temp.fn_sub('decide_term_review(uuid,boolean,text)', 'perform center_close(''term_review'', p_id, null, ''approved'', nt);', 'if r.conclusion = ''leave'' then perform need_center_talk(''term_review'', p_id); end if;
  perform center_close(''term_review'', p_id, null, ''approved'', nt);');
select pg_temp.fn_sub('propose_removal(uuid,text)', '同意即办理离开。', '中心负责人和本人谈过一次 1v1 后才能同意，同意即办理离开。');
-- 建议退组的不再书面申辩
select pg_temp.fn_sub('defend_term_review(uuid,text)', 'if r.defense is not null', 'if r.conclusion = ''leave'' then raise exception ''建议退组的不再书面申辩，由中心负责人和你谈一次 1v1''; end if;
  if r.defense is not null');
select pg_temp.fn_sub('term_review_body(term_review)', '本人可书面申辩一次。', '中心负责人和本人谈过一次 1v1 后才能同意退组。');
select pg_temp.fn_sub('term_review_route(uuid)', '。你可以在「加入与考核」页书面申辩一次', '。决定之前，中心负责人会和你谈一次 1v1');

create or replace view api.dmeet as
select m.id, m.item_id, t.title, i.due_at as task_due_at, m.host_id, h.name as host_name, m.guest_id, g.name as guest_name, m.starts_at, m.minutes, m.status, m.rebooked_at, m.created_at,
  m.created_at + make_interval(days => dmeet_rebook_days()) as rebook_until,
  m.guest_id = app_uid() and m.status = 'booked' and m.rebooked_at is null and app_now() <= m.created_at + make_interval(days => dmeet_rebook_days()) and app_now() < m.starts_at as can_rebook,
  m.close_note, m.closed_at, m.held_on
from dmeet m join app_user h on h.id = m.host_id join app_user g on g.id = m.guest_id
left join director_task_item i on i.id = m.item_id left join director_task t on t.id = i.task_id
where app_uid() is not null and (m.guest_id = app_uid() or m.host_id = app_uid() or app_role() = 'director');

-- ---------- 二、预算调整先由财务核对 ----------
alter table fixed_change add column checked_by uuid references app_user(id), add column checked_at timestamptz, add column source text check (length(source) <= 200), add column check_note text check (length(check_note) <= 400);

create function fixed_checkers(p_requester uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  with f as (select h.id from f_perm_holders('budget.compile') h(id) join app_user u on u.id = h.id where u.role is distinct from 'director'),
       o as (select id from f where id is distinct from p_requester)
  select id from o
  union all select id from f where not exists (select 1 from o)
  union all select id from app_user where active and role = 'director' and not exists (select 1 from f) $$;
create function can_check_fixed(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from fixed_change c where c.id = p_id and c.status in ('pending', 'approved') and c.checked_at is null and app_uid() in (select fixed_checkers(c.requested_by))) $$;

create or replace function center_ready(d center_decision) returns boolean language sql stable security definer set search_path = public as $$
  select d.status = 'open' and case d.kind
    when 'unit' then exists (select 1 from project p where p.id = d.ref_id and p.proposed and p.parent_ok_at is not null and p.return_note is null)
    when 'fixed_change' then exists (select 1 from fixed_change c where c.id = d.ref_id and c.checked_at is not null)
    else true end $$;

create function check_fixed_change(p_id uuid, p_ok boolean, p_source text default null, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c fixed_change; d center_decision; src text := nullif(btrim(coalesce(p_source, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into c from fixed_change where id = p_id for update;
  if not found or c.status not in ('pending', 'approved') then raise exception '这份申请不存在或已办结'; end if;
  if app_uid() is null or app_uid() not in (select fixed_checkers(c.requested_by)) then
    raise exception '%', case when app_uid() = c.requested_by and has_perm('budget.compile') then '自己提交的由另一位财务核对' else '由财务核对经费来源' end using errcode = '42501';
  end if;
  if c.checked_at is not null then raise exception '已经核对过，等中心负责人决定'; end if;
  if p_ok is null then raise exception '请选择核对通过或退回'; end if;
  if length(nt) > 400 then raise exception '说明不超过 400 字'; end if;
  if not p_ok then
    if nt is null then raise exception '请写明退回的理由'; end if;
    update fixed_change set status = 'rejected', note = nt where id = p_id;
    perform center_close('fixed_change', p_id, null, 'returned', nt);
    perform notify_user(c.requested_by, format('预算调整申请已由财务退回：核定数 %s 元 → %s 元。理由：%s', c.amount_from, c.amount_to, nt));
    return;
  end if;
  if src is null then raise exception '请写明经费来源（经费卡或项目）'; end if;
  if length(src) > 200 then raise exception '经费来源不超过 200 字'; end if;
  update fixed_change set checked_by = app_uid(), checked_at = now(), source = src, check_note = nt where id = p_id;
  select * into d from center_decision where kind = 'fixed_change' and ref_id = p_id and status = 'open';
  if found then perform center_tell(d); end if;
end $$;

select pg_temp.fn_sub('execute_fixed_change(uuid)', 'perform set_config(''app.fixed_path'', ''fixed_change'', true);', 'if c.checked_at is null then raise exception ''财务还没有核对经费来源，核对通过后才能同意''; end if;
  perform set_config(''app.fixed_path'', ''fixed_change'', true);');
select pg_temp.fn_sub('submit_fixed_change(uuid,numeric,text)', '  return v_id;', '  perform notify_user_link(x, format(''预算调整待核对经费来源：%s'', p.name), ''#/decide/'' || (select d.id from center_decision d where d.kind = ''fixed_change'' and d.ref_id = v_id and d.status = ''open''), ''去核对'')
  from fixed_checkers(app_uid()) x where x is distinct from app_uid();
  return v_id;');

-- ---------- 三、视图与待办 ----------
do $$ declare v text := rtrim(pg_get_viewdef('api.center_decision'::regclass, true), E'; \n'); x text;
begin
  x := replace(v, E'\n   FROM center_decision d\n', $q$,
    coalesce(d.proposer_id = app_uid(), false) as mine,
    center_talk_person(d.*) is not null as needs_talk,
    case when app_role() = 'director' then (select coalesce(m.held_on, (m.starts_at at time zone 'Asia/Shanghai')::date) from dmeet m where m.id = center_talk_on(d.*)) end as talk_on,
    case when app_role() = 'director' then (select m.close_note from dmeet m where m.id = center_talk_on(d.*)) end as talk_note,
    coalesce(d.kind = 'fixed_change' and d.status = 'open' and can_check_fixed(d.ref_id), false) as can_check,
    (select jsonb_build_object('by', u.name, 'at', c.checked_at, 'source', c.source, 'note', c.check_note, 'self', c.checked_by = c.requested_by)
       from fixed_change c left join app_user u on u.id = c.checked_by where d.kind = 'fixed_change' and c.id = d.ref_id and c.checked_at is not null) as fund_check
   FROM center_decision d
$q$);
  if x = v then raise exception '0715：api.center_decision 没改到'; end if;
  v := x;
  x := replace(v, 'OR proposer_id = app_uid()', 'OR proposer_id = app_uid() OR (kind = ''fixed_change'' AND has_perm(''budget.compile''))');
  if x = v then raise exception '0715：api.center_decision 的范围没改到'; end if;
  execute 'create or replace view api.center_decision as ' || x;
end $$;

create or replace view todo_src_d_director_decide as
select u.id as user_id, 'director_decide'::text as kind, 'center_decision'::text as obj_kind, d.id as obj_id, d.title, '#/decide/' || d.id as link, d.created_at as since, null::date as due
from center_decision d join app_user u on u.active and u.role = 'director' where center_ready(d) and not (center_talk_person(d) is not null and center_talk_on(d) is null)
union all
select u.id, 'director_talk', 'center_decision', d.id, d.title, '#/decide/' || d.id, d.created_at, null::date
from center_decision d join app_user u on u.active and u.role = 'director' where center_ready(d) and center_talk_person(d) is not null and center_talk_on(d) is null
union all
select x, 'fixed_check', 'center_decision', d.id, d.title, '#/decide/' || d.id, d.created_at, null::date
from center_decision d join fixed_change c on c.id = d.ref_id and c.checked_at is null cross join lateral fixed_checkers(c.requested_by) x
where d.kind = 'fixed_change' and d.status = 'open';
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('director_talk', '待 1v1', 'warn', '登记', 87, '退组建议待 1v1 {n} 项'),
  ('fixed_check', '待核对', 'warn', '核对', 36, '预算调整待核对经费来源 {n} 项');

grant execute on function center_talk_person(center_decision), center_talk_on(center_decision), log_center_talk(uuid, date, text), can_check_fixed(uuid), check_fixed_change(uuid, boolean, text, text) to app_api;
revoke all on function need_center_talk(text, uuid), fixed_checkers(uuid) from public;

-- 已在等中心负责人决定的退组意见：材料里的「书面申辩」改成 1v1，已交的申辩照样留在材料里
update center_decision set body = replace(body, '本人可书面申辩一次。', '中心负责人和本人谈过一次 1v1 后才能同意退组。') where status = 'open' and kind = 'term_review' and body like '%本人可书面申辩一次。%';
update center_decision set body = replace(body, E'\n\n同意即办理离开。', E'\n\n中心负责人和本人谈过一次 1v1 后才能同意，同意即办理离开。') where status = 'open' and kind = 'removal';
