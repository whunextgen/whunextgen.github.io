-- 0460 联动修补第二轮 j 线：负责人到底
--   一、v_owned_by 补上：会议排期人、联席议题提案人、组内宣传审批人、人事资料保管人、视频会议主持人、
--       招录经办 / 二面负责人 / 审批老师 / 面试官、入职办理经办、离开办理经办。离开时一并列进交接单。
--   二、交接单指定接手人时，对象真的改到接手人名下（handover_reassign）；再次改派从上一位接手人转出。
--       面试官、在途支出、劳务排布、本人考核只列不改（须经各自的流程办）。
--   三、交接人点「完成交接」：写 hr_handover.completed 事件，订阅规则私信离开办理的经办人；全部完成时写明可办结。
--   四、免去助理岗位：反馈分工不再置空，先归作决定的中心负责人，并进他的待办「改派给接手的人」。
--   五、负责人缺位的兜底待办（todo_src_j_owner_gap）：反馈分工、组内宣传审批人、人事资料保管人、视频会议主持人停用或空着时，进中心负责人待办。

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
  from person p join trial t on t.mentor_id = p.user_id and t.status = 'running'
  -- 以下 0460 新增
  union all
  -- 会议排期人：同一系列合成一项，单场的一场一项
  select p.id, p.user_id, 'session_scheduler', g.k, g.oid,
         left(format('会议排期人：%s，未开的 %s 场（最近 %s）',
           case g.kind when 'seminar' then '研讨会' when 'council' then '联席会议' when 'lecture' then '讲座' when 'training' then '培训' when 'finance' then '财务会议' else '会议' end,
           g.c, to_char(g.d, 'YYYY-MM-DD')), 200), '#/iterate'
  from person p join (
    select m.scheduled_by, coalesce('series:' || m.series_id, m.id::text) as k, coalesce(m.series_id, m.id) as oid,
           min(m.kind) as kind, count(*) as c, min(coalesce(m.held_on, (m.starts_at at time zone 'Asia/Shanghai')::date)) as d
    from meeting_session m where m.status in ('scheduled','open') and m.scheduled_by is not null
    group by m.scheduled_by, coalesce('series:' || m.series_id, m.id::text), coalesce(m.series_id, m.id)) g on g.scheduled_by = p.user_id
  union all
  select p.id, p.user_id, 'motion_proposer', m.id::text, m.id, left(format('联席议题第 %s 号「%s」的提案人', m.seq, m.title), 200), '#/council'
  from person p join motion m on m.proposer_id = p.user_id and m.status in ('proposed','seconded','voting','passed')
  union all
  select p.id, p.user_id, 'promotion_approver', 'promotion', null::uuid, '组内宣传的审批人', '#/promotion'
  from person p join promotion_setting s on s.approver_id = p.user_id
  union all
  select p.id, p.user_id, 'hr_custodian', 'hr_private', null::uuid, '人事资料保管人（入职材料、合同、个人信息）', '#/hr/onboarding'
  from person p join hr_private_settings s on s.id and s.custodian_id = p.user_id
  union all
  select p.id, p.user_id, 'vc_owner', 'calendar_vc_owner', null::uuid, '中心日历视频会议的主持人账号', '#/iterate'
  from person p join path_param pp on pp.key = 'calendar_vc_owner' and jsonb_typeof(pp.value) = 'string' and pp.value #>> '{}' = p.user_id::text
  union all
  select p.id, p.user_id, 'hr_application_owner', a.id::text, a.id, left(format('招录经办：%s', a.candidate_name), 200), '#/hr/recruit?case=' || a.id
  from person p join hr_application a on a.owner_id = p.user_id and a.state not in ('completed','rejected','closed','cancelled','withdrawn','declined')
  union all
  select p.id, p.user_id, 'hr_application_second', a.id::text, a.id, left(format('二面负责人：%s', a.candidate_name), 200), '#/hr/recruit?case=' || a.id
  from person p join hr_application a on a.second_manager_id = p.user_id and a.state not in ('completed','rejected','closed','cancelled','withdrawn','declined','onboarding')
  union all
  select p.id, p.user_id, 'hr_application_approver', a.id::text, a.id, left(format('招录审批老师：%s', a.candidate_name), 200), '#/hr/recruit?case=' || a.id
  from person p join hr_application a on a.approver_id = p.user_id and a.state not in ('completed','rejected','closed','cancelled','withdrawn','declined','onboarding')
  union all
  select p.id, p.user_id, 'hr_interviewer', a.id::text, a.id, left(format('面试官：%s（须在招录申请上更换面试官）', a.candidate_name), 200), '#/hr/recruit?case=' || a.id
  from person p join hr_application a on p.user_id in (a.judge1_id, a.judge2_id)
    and a.state in ('new','collecting','direction_pending','judge1','judge2','hr_confirm','scheduled','scoring','replacement_pending')
  union all
  select p.id, p.user_id, 'hr_onboarding_owner', o.id::text, o.id, left(format('入职办理经办：%s', coalesce((select q.name from person q where q.id = o.person_id), '—')), 200), '#/hr/onboarding?case=' || o.id
  from person p join hr_onboarding o on o.owner_id = p.user_id and o.stage <> 'completed'
  union all
  select p.id, p.user_id, 'hr_exit_owner', x.id::text, x.id, left(format('离开办理经办：%s', coalesce((select q.name from person q where q.id = x.person_id), '—')), 200), '#/hr/exit?case=' || x.id
  from person p join hr_exit x on x.owner_id = p.user_id and x.person_id <> p.id and x.state in ('draft','pending','approved');

-- ---------- 二、指定接手人时把对象改到接手人名下 ----------
-- 返回一句说明，写进给接手人的私信；只列不改的返回 null
create or replace function handover_reassign(p_kind text, p_key text, p_from uuid, p_to uuid) returns text
language plpgsql security definer set search_path = public as $$
declare id_ uuid := case when p_key ~ '^[0-9a-f-]{36}$' then p_key::uuid end; n int; r record; pto uuid;
begin
  if p_from is null or p_to is null or p_from = p_to then return null; end if;
  case p_kind
  when 'unit', 'topic' then
    update project set owner_id = p_to where id = id_ and owner_id = p_from and active;
    get diagnostics n = row_count;
    if n > 0 then return '负责人已改为你'; end if;
  when 'task' then
    update task set assignee = p_to where id = id_ and assignee = p_from and status = 'open'
      and not exists (select 1 from hr_work_item w where w.task_id = task.id);
    get diagnostics n = row_count;
    if n > 0 then return '任务已转给你'; end if;
  when 'feedback_route' then
    update feedback_route set owner_id = p_to, updated_by = app_uid(), updated_at = now() where page = p_key and owner_id = p_from;
    get diagnostics n = row_count;
    if n > 0 then
      perform emit_event('feedback_route', null, 'owner_changed', p_from::text, p_to::text, jsonb_build_object('page', p_key, 'via', 'handover'));
      return '这一页的反馈改由你负责';
    end if;
  when 'examiner' then
    if exists (select 1 from assessment_examiner where assessment_id = id_ and user_id = p_to) then
      delete from assessment_examiner where assessment_id = id_ and user_id = p_from and decided_at is null;
    else
      update assessment_examiner set user_id = p_to where assessment_id = id_ and user_id = p_from and decided_at is null;
    end if;
    get diagnostics n = row_count;
    if n > 0 then return '考核人已改为你'; end if;
  when 'assessment_mentor' then
    update assessment set mentor_id = p_to where id = id_ and mentor_id = p_from;
    get diagnostics n = row_count;
    if n > 0 then return '导师已改为你'; end if;
  when 'term_reviewer' then
    if exists (select 1 from term_reviewer where review_id = id_ and user_id = p_to) then
      delete from term_reviewer where review_id = id_ and user_id = p_from and signed_at is null;
    else
      update term_reviewer set user_id = p_to where review_id = id_ and user_id = p_from and signed_at is null;
    end if;
    get diagnostics n = row_count;
    if n > 0 then return '学期考核的考核人已改为你'; end if;
  when 'seminar_organizer' then
    select id into pto from person where user_id = p_to and status in ('active','offroll') limit 1;
    if pto is null then raise exception '接手研讨会组织者的人须有在岗的人员档案'; end if;
    delete from seminar_organizer where seminar = p_key and user_id = p_from;
    insert into seminar_organizer (seminar, person_id) values (p_key, pto) on conflict do nothing;
    perform session_hosts_changed('seminar', p_key);
    return '研讨会组织者已加上你';
  when 'trial_mentor' then
    update trial set mentor_id = p_to where id = id_ and mentor_id = p_from and status = 'running';
    get diagnostics n = row_count;
    if n > 0 then return '试做的带教人已改为你'; end if;
  when 'session_scheduler' then
    update meeting_session set scheduled_by = p_to
    where scheduled_by = p_from and status in ('scheduled','open')
      and (case when p_key like 'series:%' then series_id = substr(p_key, 8)::uuid else id = id_ end);
    get diagnostics n = row_count;
    if n > 0 then return format('%s 场会议的排期人已改为你', n); end if;
  when 'motion_proposer' then
    update motion set proposer_id = p_to where id = id_ and proposer_id = p_from and status in ('proposed','seconded','voting','passed');
    get diagnostics n = row_count;
    if n > 0 then return '议题的提案人已改为你，可继续推进或撤回'; end if;
  when 'promotion_approver' then
    update promotion_setting set approver_id = p_to, updated_by = app_uid(), updated_at = now() where approver_id = p_from;
    get diagnostics n = row_count;
    if n > 0 then return '组内宣传改由你审批'; end if;
  when 'hr_custodian' then
    if not user_perm(p_to, 'hr.manage') then raise exception '人事资料保管人须是人事岗'; end if;
    update hr_private_settings set custodian_id = p_to where id and custodian_id = p_from;
    get diagnostics n = row_count;
    if n > 0 then return '人事资料改由你保管'; end if;
  when 'vc_owner' then
    update path_param set value = to_jsonb(p_to::text) where key = 'calendar_vc_owner' and value #>> '{}' = p_from::text;
    get diagnostics n = row_count;
    if n > 0 then return '中心日历的视频会议改由你的账号主持'; end if;
  when 'hr_application_owner', 'hr_application_second', 'hr_application_approver' then
    update hr_application set owner_id = case when p_kind = 'hr_application_owner' and owner_id = p_from then p_to else owner_id end,
      second_manager_id = case when p_kind = 'hr_application_second' and second_manager_id = p_from then p_to else second_manager_id end,
      approver_id = case when p_kind = 'hr_application_approver' and approver_id = p_from then p_to else approver_id end
    where id = id_;
    for r in select * from hr_work_item where object_kind = 'application' and object_id = id_ and assignee_id = p_from and state = 'open' loop
      update hr_work_item set state = 'done' where id = r.id;
      perform hr_task(p_to, 'application', id_, r.text);
    end loop;
    return '招录申请上的这一角色已改为你，未办的事项一并转来';
  when 'hr_onboarding_owner' then
    update hr_onboarding set owner_id = p_to where id = id_ and owner_id = p_from and stage <> 'completed';
    for r in select * from hr_work_item where object_kind = 'onboarding' and object_id = id_ and assignee_id = p_from and state = 'open' loop
      update hr_work_item set state = 'done' where id = r.id;
      perform hr_task(p_to, 'onboarding', id_, r.text);
    end loop;
    return '入职办理改由你经办';
  when 'hr_exit_owner' then
    update hr_exit set owner_id = p_to where id = id_ and owner_id = p_from and state in ('draft','pending','approved');
    for r in select * from hr_work_item where object_kind = 'exit' and object_id = id_ and assignee_id = p_from and state = 'open' and handover_id is null loop
      update hr_work_item set state = 'done' where id = r.id;
      perform hr_task(p_to, 'exit', id_, r.text);
    end loop;
    return '离开办理改由你经办';
  else
    return null;   -- expense / staff_assignment / assessment / hr_interviewer：只列不改
  end case;
  return null;
end $$;
revoke execute on function handover_reassign(text, text, uuid, uuid) from public;

-- 交接事项：添加、指定（或改派）责任人、完成。指定时对象一并改到接手人名下；完成时写事件
create or replace function hr_action_v4(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare h hr_handover; x hr_exit; rid uuid; d jsonb := coalesce(p_payload, '{}'); who uuid; src uuid; moved text; left_n int;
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
      select * into x from hr_exit where id = h.exit_id;
      if who = (select user_id from person where id = x.person_id) then raise exception '接手人不能是离开的本人'; end if;
      -- 对象从上一位接手人（第一次指定时是离开的人）转到新接手人
      src := coalesce(h.assignee_id, (select user_id from person where id = x.person_id));
      if h.obj_kind is not null then moved := handover_reassign(h.obj_kind, h.obj_key, src, who); end if;
      update hr_handover set assignee_id = who where id = p_id;
      update hr_work_item set assignee_id = who, state = 'open' where handover_id = p_id;
      if not found then insert into hr_work_item (text, assignee_id, object_kind, object_id, handover_id) values ('完成离职交接', who, 'exit', h.exit_id, h.id); end if;
      insert into person_receiver (person_id, user_id, set_by) values (x.person_id, who, app_uid()) on conflict (person_id) do nothing;
      perform notify_user_link(who, format('交接：%s 的「%s」交给你接手%s，办完后在离职登记里点「完成交接」并写明情况',
        (select p.name from person p where p.id = x.person_id), h.title, coalesce('（' || moved || '）', '')), '#/hr/exit?case=' || h.exit_id, '查看交接');
      rid := p_id;
    elsif p_action = 'complete' then
      select * into h from hr_handover where id = p_id for update;
      if h.id is null or h.assignee_id <> app_uid() or h.done or nullif(btrim(d->>'note'), '') is null then raise exception '仅指定交接人可完成未办事项，且须填写证据'; end if;
      update hr_handover set done = true, note = left(d->>'note', 3000) where id = p_id;
      update hr_work_item set state = 'done' where handover_id = p_id and state = 'open'; rid := p_id;
      select count(*) into left_n from hr_handover where exit_id = h.exit_id and not done;
      perform emit_event('hr_handover', p_id, 'completed', 'open', 'done', jsonb_build_object('exit_id', h.exit_id, 'title', h.title, 'remaining', left_n));
    else raise exception '不支持的交接操作'; end if;
    insert into hr_event (object_kind, object_id, actor_id, action, note) values ('handover', rid, app_uid(), p_action, d::text); return rid;
  end if;
  return hr_action_v3(p_kind, p_id, p_action, d, p_revision);
end $$;

-- ---------- 三、交接完成告诉离开办理的经办人 ----------
create or replace function j_on_handover_completed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare x hr_exit; nm text; who text;
begin
  select * into x from hr_exit where id = (e.data->>'exit_id')::uuid;
  if not found then return; end if;
  select name into nm from person where id = x.person_id;
  who := coalesce((select name from app_user where id = e.actor), '接手人');
  perform f_tell(x.owner_id,
    case when coalesce((e.data->>'remaining')::int, 0) = 0
      then format('交接完成：%s 已办完 %s 的「%s」。交接单上的事项已全部完成，可以办结离开', who, nm, e.data->>'title')
      else format('交接完成：%s 已办完 %s 的「%s」，还有 %s 项未完成', who, nm, e.data->>'title', e.data->>'remaining') end,
    '#/hr/exit?case=' || x.id, '查看交接');
end $$;
revoke execute on function j_on_handover_completed(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('hr_handover', 'completed', 'j_on_handover_completed', '交接人完成一项交接：私信离开办理的经办人，全部完成时写明可办结（0460）')
on conflict do nothing;

-- ---------- 四、免去助理岗位：反馈分工先归作决定的人，进他的待办 ----------
create or replace function decide_assist_removal(p_id uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m motion; pg text[]; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into m from motion where id = p_id for update;
  if not found or m.ref_kind <> 'assist_removal' or m.status <> 'effective' or m.director_decision is not null then raise exception '只能对已生效、尚未决定的免去助理岗位建议作决定'; end if;
  update motion set director_decision = case when p_accept then 'accepted' else 'declined' end, decided_note = nt where id = p_id;
  if p_accept then
    -- 不再置空：先归作决定的中心负责人，待办里提示改派给接手的人（todo_src_j_owner_gap）
    with r as (update feedback_route set owner_id = app_uid(), updated_by = app_uid(), updated_at = now() where owner_id = m.ref_id returning page)
    select coalesce(array_agg(page order by page), '{}') into pg from r;
    if cardinality(pg) > 0 then
      perform emit_event('feedback_route', null, 'owner_changed', m.ref_id::text, app_uid()::text, jsonb_build_object('pages', to_jsonb(pg), 'via', 'assist_removal'));
    end if;
    insert into assist_revoke (motion_id, user_id, pages, by_id, note) values (p_id, m.ref_id, pg, app_uid(), nt);
    perform assist_handover(m.ref_id, '免去助理岗位', app_uid());
    perform council_notify(m.ref_id, format('中心负责人决定：根据联席会议第 %s 号决议，免去你的助理岗位，反馈分工已收回%s', m.seq, coalesce('。说明：' || nt, '')));
  else
    perform council_notify(m.ref_id, format('中心负责人决定：联席会议第 %s 号免去助理岗位的建议不予采纳%s', m.seq, coalesce('。说明：' || nt, '')));
  end if;
end $$;

-- ---------- 五、负责人缺位的兜底待办 ----------
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('owner_gap', '待指定', 'warn', '指定', 85, '有 {n} 处负责人缺位待指定')
on conflict (kind) do nothing;

create or replace view todo_src_j_owner_gap as
  with d as (select id from app_user where active and role = 'director')
  select d.id as user_id, 'owner_gap'::text as kind, 'feedback_route'::text as obj_kind, null::uuid as obj_id,
         format('反馈分工：「%s」页面没有在岗的负责人，请另指定', coalesce(f.label, f.page)) as title, '#/feedback/routes'::text as link,
         f.updated_at as since, null::date as due
  from feedback_route f cross join d
  -- 负责人账号已停用的；空着的只算以前免去助理岗位时被置空的（迁移种下的空行不算）
  where (f.owner_id is not null and not exists (select 1 from app_user u where u.id = f.owner_id and u.active))
     or (f.owner_id is null and exists (select 1 from assist_revoke r where f.page = any(r.pages)))
  union all
  select d.id, 'owner_gap', 'promotion_setting', null::uuid, '组内宣传没有在岗的审批人，请另指定（现由中心负责人代审）', '#/promotion', s.updated_at, null::date
  from promotion_setting s cross join d
  where not exists (select 1 from app_user u where u.id = s.approver_id and u.active)
  union all
  select d.id, 'owner_gap', 'hr_private_settings', null::uuid, '人事资料保管人已停用，请另指定（现由人事岗都能看）', '#/hr/onboarding', null::timestamptz, null::date
  from hr_private_settings s cross join d
  where s.id and not exists (select 1 from app_user u where u.id = s.custodian_id and u.active)
  union all
  select d.id, 'owner_gap', 'path_param', null::uuid, '中心日历视频会议的主持人账号已停用，请另指定，或改回由排期的人主持', '#/iterate', null::timestamptz, null::date
  from path_param pp cross join d
  where pp.key = 'calendar_vc_owner' and jsonb_typeof(pp.value) = 'string'
    and not exists (select 1 from app_user u where u.id::text = pp.value #>> '{}' and u.active)
  union all
  -- 免去助理岗位后收回的反馈分工，仍在作决定的人名下的
  select r.by_id, 'owner_gap', 'feedback_route', r.motion_id,
         format('免去助理岗位后收回的反馈分工「%s」暂由你负责，请改派给接手的人', coalesce(f.label, f.page)), '#/feedback/routes', r.created_at, (r.created_at at time zone 'Asia/Shanghai')::date + 7
  from assist_revoke r join feedback_route f on f.page = any(r.pages) and f.owner_id = r.by_id
  join app_user u on u.id = r.by_id and u.active;

select rebuild_my_todo();
