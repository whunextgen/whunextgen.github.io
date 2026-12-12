-- 0331 名下对象自动列出交接单（联动计划第 0 阶段 0-5）
--   一、v_owned_by：某人名下或被指派的全部对象——研究单元、课题、未办结的任务、在途支出、反馈分工、未结的考核和考核人身份、
--       学期考核的考核人、研讨会组织者、还没进发放表的劳务排布、带的试做。离开交接、换负责人、过问都从它取。
--   二、交接单预填：离职登记经老师批准时，按 v_owned_by 逐项列进交接单（责任人空着），人事逐项指定接手人；
--       不经离职登记离开的（档案改状态、学期考核退组、联席会议退组、名册导入），person.left 时自动建一条离开登记（途径写明），同样预填。
--   三、消息接手人：person_receiver（单独一张表，不改人员档案的列）。人事指定第一项交接的接手人时默认设为他，也可以单独改；发给已停用账号的私信转给他（见 0332）。
--   四、离开时告诉受影响的人：所负责研究单元的上级课题负责人、维护工资表的人。编工资表、生成劳务发放表时跳过已离开的人。

-- ---------- 一、名下对象 ----------
create or replace view v_owned_by as
  select p.id as person_id, p.user_id, 'unit'::text as obj_kind, x.id::text as obj_key, x.id as obj_id,
         format('研究单元「%s」的负责人', x.name) as title, '#/project/' || x.id as link
  from person p join project x on x.owner_id = p.user_id and x.layer = 'paper' and x.active
  union all
  select p.id, p.user_id, 'topic', x.id::text, x.id, format('课题「%s」的负责人', x.name), '#/project/' || x.id
  from person p join project x on x.owner_id = p.user_id and x.layer = 'big' and x.active
  union all
  select p.id, p.user_id, 'task', t.id::text, t.id, left(format('未办结的任务「%s」', t.title), 200), '#/tasks/' || t.id
  from person p join task t on t.assignee = p.user_id and t.status = 'open'
  union all
  select p.id, p.user_id, 'expense', r.id::text, r.id, left(format('在途的支出申请 %s「%s」', coalesce(r.code, ''), r.title), 200), '#/requests'
  from person p join expense_request r on r.requested_by = p.user_id and r.status in ('pending','committed','at_school')
  union all
  select p.id, p.user_id, 'feedback_route', f.page, null::uuid, format('反馈分工：「%s」页面的负责人', coalesce(f.label, f.page)), '#/feedback'
  from person p join feedback_route f on f.owner_id = p.user_id
  union all
  select p.id, p.user_id, 'assessment', a.id::text, a.id, '本人未结的身份考核', '#/path'
  from person p join assessment a on a.person_id = p.id and a.status in ('applied','examining','recommended')
  union all
  select p.id, p.user_id, 'examiner', a.id::text, a.id, left(format('身份考核的考核人（%s）', coalesce((select q.name from person q where q.id = a.person_id), '—')), 200), '#/path'
  from person p join assessment_examiner e on e.user_id = p.user_id and e.decided_at is null
    join assessment a on a.id = e.assessment_id and a.status in ('applied','examining')
  union all
  select p.id, p.user_id, 'assessment_mentor', a.id::text, a.id, left(format('身份考核的导师（%s）', coalesce((select q.name from person q where q.id = a.person_id), '—')), 200), '#/path'
  from person p join assessment a on a.mentor_id = p.user_id and a.status in ('applied','examining','recommended')
  union all
  select p.id, p.user_id, 'term_reviewer', r.id::text, r.id, left(format('学期考核的考核人（%s %s）', r.term, coalesce((select q.name from person q where q.id = r.person_id), '—')), 200), '#/council'
  from person p join term_reviewer v on v.user_id = p.user_id and v.signed_at is null
    join term_review r on r.id = v.review_id and r.status in ('open','voting')
  union all
  select p.id, p.user_id, 'seminar_organizer', o.seminar, null::uuid, format('研讨会「%s」的组织者', coalesce(s.name, o.seminar)), '#/seminar/' || o.seminar
  from person p join seminar_organizer o on o.person_id = p.id left join seminar s on s.code = o.seminar
  union all
  select p.id, p.user_id, 'staff_assignment', a.id::text, a.id, format('%s 的劳务排布（%s 元，尚未进发放表）', to_char(a.month, 'YYYY-MM'), a.amount), '#/staff'
  from person p join staff_assignment a on a.person_id = p.id and a.sheet_id is null
    and a.month >= date_trunc('month', coalesce(case when p.status = 'left' then p.left_on end, app_today()))::date
  union all
  select p.id, p.user_id, 'trial_mentor', t.id::text, t.id, left(format('带的试做：%s 在「%s」', coalesce((select q.name from person q where q.id = t.person_id), '—'),
         coalesce((select x.name from project x where x.id = t.project_id), '—')), 200), '#/project/' || t.project_id
  from person p join trial t on t.mentor_id = p.user_id and t.status = 'running';

create or replace view api.owned_by as
  select o.person_id, (select name from person where id = o.person_id) as person_name, o.user_id, o.obj_kind, o.obj_key, o.obj_id, o.title, o.link
  from v_owned_by o
  where app_role() is not null and (has_perm('people.manage') or has_perm('hr.manage') or o.user_id = app_uid());
grant select on api.owned_by to app_api;

-- ---------- 二、交接单 ----------
alter table hr_handover alter column assignee_id drop not null;
alter table hr_handover add column if not exists obj_kind text;
alter table hr_handover add column if not exists obj_key text;
create unique index if not exists hr_handover_obj on hr_handover (exit_id, obj_kind, obj_key) where obj_kind is not null;

alter table hr_exit drop constraint if exists hr_exit_kind_check;
alter table hr_exit add constraint hr_exit_kind_check check (kind in ('voluntary','dismissal','other'));
alter table hr_exit add column if not exists via text;
create table if not exists person_receiver (
  person_id uuid primary key references person on delete cascade,
  user_id uuid not null references app_user,
  set_by uuid references app_user,
  set_at timestamptz not null default now()
);
alter table person_receiver enable row level security;

-- 按名下对象预填，已有的不重复；返回新列入几项
create or replace function hr_exit_prefill(p_exit uuid) returns int language plpgsql security definer set search_path = public as $$
declare x hr_exit; n int;
begin
  select * into x from hr_exit where id = p_exit;
  if not found then return 0; end if;
  insert into hr_handover (exit_id, title, assignee_id, obj_kind, obj_key)
  select x.id, o.title, null, o.obj_kind, o.obj_key from v_owned_by o where o.person_id = x.person_id
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function trg_hr_exit_approved() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.state = 'approved' and old.state is distinct from 'approved' then perform hr_exit_prefill(new.id); end if;
  return null;
end $$;
drop trigger if exists hr_exit_approved on hr_exit;
create trigger hr_exit_approved after update of state on hr_exit for each row execute function trg_hr_exit_approved();

-- 交接事项：添加、指定（或改派）责任人、完成。指定第一位接手人时，人员的消息接手人默认是他
create or replace function hr_action_v4(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare h hr_handover; x hr_exit; rid uuid; d jsonb := coalesce(p_payload, '{}'); who uuid;
begin
  if app_role() is null then raise exception '请先登录'; end if;
  if p_kind = 'handover' then
    if p_action = 'create' then
      perform need_perm('hr.manage'); select * into x from hr_exit where id = (d->>'exit_id')::uuid for update;
      if x.id is null or x.state <> 'approved' then raise exception '老师批准后才能登记交接'; end if;
      if not exists (select 1 from app_user where id = (d->>'assignee_id')::uuid and active) then raise exception '请选择有效交接人'; end if;
      insert into hr_handover (exit_id, title, assignee_id) values (x.id, d->>'title', (d->>'assignee_id')::uuid) returning * into h;
      insert into hr_work_item (text, assignee_id, object_kind, object_id, handover_id) values ('完成离职交接', h.assignee_id, 'exit', h.exit_id, h.id); rid := h.id;
    elsif p_action = 'assign' then
      perform need_perm('hr.manage');
      select * into h from hr_handover where id = p_id for update;
      if h.id is null or h.done then raise exception '只能给未完成的交接事项指定接手人'; end if;
      who := (d->>'assignee_id')::uuid;
      if not exists (select 1 from app_user where id = who and active) then raise exception '请选择有效交接人'; end if;
      update hr_handover set assignee_id = who where id = p_id;
      update hr_work_item set assignee_id = who, state = 'open' where handover_id = p_id;
      if not found then insert into hr_work_item (text, assignee_id, object_kind, object_id, handover_id) values ('完成离职交接', who, 'exit', h.exit_id, h.id); end if;
      insert into person_receiver (person_id, user_id, set_by) select person_id, who, app_uid() from hr_exit where id = h.exit_id on conflict (person_id) do nothing;
      perform notify_user_link(who, format('交接：%s 的「%s」交给你接手，办完后在离职登记里点「完成交接」并写明情况',
        (select p.name from hr_exit e join person p on p.id = e.person_id where e.id = h.exit_id), h.title), '#/hr/exit?case=' || h.exit_id, '查看交接');
      rid := p_id;
    elsif p_action = 'complete' then
      select * into h from hr_handover where id = p_id for update;
      if h.id is null or h.assignee_id <> app_uid() or h.done or nullif(btrim(d->>'note'), '') is null then raise exception '仅指定交接人可完成未办事项，且须填写证据'; end if;
      update hr_handover set done = true, note = left(d->>'note', 3000) where id = p_id;
      update hr_work_item set state = 'done' where handover_id = p_id and state = 'open'; rid := p_id;
    else raise exception '不支持的交接操作'; end if;
    insert into hr_event (object_kind, object_id, actor_id, action, note) values ('handover', rid, app_uid(), p_action, d::text); return rid;
  end if;
  return hr_action_v3(p_kind, p_id, p_action, d, p_revision);
end $$;

-- 消息接手人：维护人员或人事指定，清空填 null
create or replace function set_handover_receiver(p_person uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (has_perm('hr.manage') or has_perm('people.manage')) then raise exception '由人事或维护人员的人指定' using errcode = '42501'; end if;
  if not exists (select 1 from person where id = p_person) then raise exception '人员档案不存在'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '接手人须是在岗的账号'; end if;
  if p_user is not null and p_user = (select user_id from person where id = p_person) then raise exception '接手人不能是本人'; end if;
  if p_user is null then delete from person_receiver where person_id = p_person;
  else insert into person_receiver (person_id, user_id, set_by) values (p_person, p_user, app_uid())
    on conflict (person_id) do update set user_id = excluded.user_id, set_by = excluded.set_by, set_at = now(); end if;
end $$;

-- ---------- 三、person.left：建离开登记、预填交接单、告诉受影响的人 ----------
create or replace function leave_h_handover(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare p person; x hr_exit; own uuid; n int; d date := coalesce((e.data->>'date')::date, app_today()); r record; nm text;
begin
  select * into p from person where id = e.obj_id;
  nm := p.name;
  -- 一、交接单：经离职登记办理的，批准时已预填；其余途径的，有开着的登记就预填进去，没有就自动建一条
  if coalesce(e.data->>'via', '') <> 'hr_exit' and exists (select 1 from v_owned_by o where o.person_id = p.id) then
    select * into x from hr_exit where person_id = p.id and state in ('draft','pending','approved') order by created_at desc limit 1;
    if not found then
      own := case when e.actor is not null and user_perm(e.actor, 'hr.manage') then e.actor end;
      if own is null then select u.id into own from app_user u where u.active and user_perm(u.id, 'hr.manage') order by u.created_at limit 1; end if;
      if own is null then own := coalesce(e.actor, (select id from app_user where active and role = 'director' order by created_at limit 1)); end if;
      if own is not null then
        insert into hr_exit (person_id, owner_id, approver_id, kind, effective_on, public_note, state, via)
        values (p.id, own, coalesce(e.actor, own), 'other', d,
                coalesce(e.data->>'reason', '已离开中心') || case e.data->>'via' when 'term_review' then '（学期考核退组）' when 'council_removal' then '（联席会议退组）'
                  when 'roster' then '（名册导入）' when 'record' then '（人员档案改为已离开）' else '' end,
                'approved', coalesce(e.data->>'via', 'direct'))
        returning * into x;
        if exists (select 1 from app_user where id = own and active) then perform hr_task(own, 'exit', x.id, '为离开人员的交接事项指定接手人'); end if;
      end if;
    end if;
    if x.id is not null then
      n := hr_exit_prefill(x.id);
    end if;
  end if;
  -- 二、所负责研究单元的上级课题负责人
  for r in select u.id, u.name, t.owner_id from project u join project t on t.id = u.parent_id
           where p.user_id is not null and u.owner_id = p.user_id and u.layer = 'paper' and u.active and t.owner_id is distinct from p.user_id loop
    perform notify_user_link(r.owner_id, format('研究单元负责人离开：%s 已离开中心，研究单元「%s」的负责人待人事指定接手人', nm, r.name), '#/project/' || r.id, '查看研究单元');
  end loop;
  -- 三、维护工资表的人：有职级、近三个月有工资、或还有没进发放表的劳务排布的
  if p.pay_grade_id is not null or exists (select 1 from salary_line l where l.person_id = p.id and l.month >= (date_trunc('month', d) - interval '3 months')::date)
     or exists (select 1 from staff_assignment a where a.person_id = p.id and a.sheet_id is null and a.month >= date_trunc('month', d)::date) then
    perform notify_perm('salary.manage', format('人员离开：%s 已于 %s 离开中心。之后编的工资表和劳务发放表不再列入；还没进发放表的劳务排布列进了交接单', nm, to_char(d, 'YYYY-MM-DD')));
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'leave_h_handover', '离开：建离开登记、按名下对象预填交接单，告诉上级课题负责人和维护工资表的人（0331）')
on conflict do nothing;

-- ---------- 四、工资和劳务跳过已离开的人 ----------
create or replace function open_salary_month(p_month date, p_copy boolean default false) returns integer
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; prev date; n int := 0; r record;
begin
  perform need_perm('salary.manage');
  if p_month is null then raise exception '请选月份'; end if;
  if m > (date_trunc('month', app_today()) + interval '1 month')::date then raise exception '最多只能提前编下个月的工资表'; end if;
  if exists (select 1 from salary_month where month = m) then raise exception '这个月的工资表已经有了'; end if;
  insert into salary_month (month, created_by) values (m, app_uid());
  if p_copy then
    select max(month) into prev from salary_month where month < m;
    for r in select l.person_id, l.campus from salary_line l join person pr on pr.id = l.person_id join pay_grade g on g.id = pr.pay_grade_id and g.active
             where l.month = prev and pr.status in ('active', 'offroll') and (pr.left_on is null or pr.left_on >= m) loop
      perform add_salary_line(m, r.person_id, r.campus); n := n + 1;
    end loop;
  end if;
  return n;
end $$;

-- 劳务发放表：离开当月仍照排布发，离开以后月份的排布不进发放表（留在交接单里由人事处理）
create or replace function build_payroll(p_month date) returns integer
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('finance');
  insert into payroll_sheet (month, pay_type_id, card_id)
  select distinct a.month, a.pay_type_id, a.card_id
  from staff_assignment a join fund_card c on c.id = a.card_id
  where a.month = p_month and a.sheet_id is null and c.status = 'active'
    and pay_date(a.month) between c.start_date and c.cutoff_date
    and not exists (select 1 from person p where p.id = a.person_id and p.status = 'left' and coalesce(p.left_on, '-infinity'::date) < a.month)
  on conflict (month, pay_type_id, card_id) do nothing;
  update staff_assignment a set sheet_id = ps.id
  from payroll_sheet ps, fund_card c
  where a.month = p_month and a.sheet_id is null
    and ps.month = a.month and ps.pay_type_id = a.pay_type_id and ps.card_id = a.card_id and ps.status = 'draft'
    and c.id = a.card_id and pay_date(a.month) between c.start_date and c.cutoff_date
    and not exists (select 1 from person p where p.id = a.person_id and p.status = 'left' and coalesce(p.left_on, '-infinity'::date) < a.month);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 五、页面视图：交接单带上对象，离开登记带上途径和消息接手人 ----------
create or replace view api.hr_handover as
  select h.id, h.exit_id, h.title, h.assignee_id, h.done, h.note, h.obj_kind, h.obj_key
  from hr_handover h
  where app_role() is not null and (has_perm('hr.manage') or h.assignee_id = app_uid());

create or replace view api.hr_exit as
  select x.id, x.person_id, p.name as person_name, x.owner_id, x.approver_id, x.kind, x.effective_on, x.public_note,
         case when has_perm('hr.manage') or x.approver_id = app_uid() then x.internal_note end as internal_note,
         x.state, x.revision, x.created_at, x.via, pr.user_id as handover_to, (select name from app_user where id = pr.user_id) as handover_to_name
  from hr_exit x join person p on p.id = x.person_id left join person_receiver pr on pr.person_id = x.person_id
  where app_role() is not null and (has_perm('hr.manage') or p.user_id = app_uid() or x.owner_id = app_uid()
    or exists (select 1 from hr_approval ap where ap.object_id = x.id and ap.object_kind = 'exit' and ap.approver_id = app_uid())
    or exists (select 1 from hr_handover h where h.exit_id = x.id and h.assignee_id = app_uid()));

-- 只在库里调用的：不开放给接口角色
revoke execute on function hr_exit_prefill(uuid) from public;
revoke execute on function leave_h_handover(object_event) from public;
