-- 0560 联动修补第三轮 s 线：人事（hr_）与学期考核（ad_）
--   一、人员档案：新面孔登录记 person.pending 事件（按姓名唯一对上原档案的照旧）；
--       人事确认在岗或并入已有档案记 person.confirmed，通知本人，没有入职办理的发起一条（自动进「完善入职个人资料」）
--   二、身份：加入时记一条身份变化 rank_change（起止都是加入时的身份，依据写「加入中心」）；加入时的身份按类别取参数 join_rank_by_kind（待定，默认一律 Intern）；
--       身份变化是否随之改联席会议名单取参数 council_roster_follows_rank（待定，默认不改）
--   三、结果信与时间信：人事岗（招聘）或中心负责人在「招聘」页确认三种信的正文（set_hr_mail_tpl），确认前照旧不发
--   四、交接：面试官离开可指定接手人（须有该方向资格的在岗博士），未办事项和已排日程一并改；经费项目（连同在用经费卡）列进交接单并可改派
--   五、名单移出：不是负责人自己移出的，私信研究单元或课题负责人
--   六、离开：各条离开路都作废此人还没到期的合同提醒，已派的提醒事项办结；到期的提醒派给入职经办，其次招录经办，再次默认人事经办
--   七、嘉许可撤回（本期内）；个人信息链接生成后私信本人；人事记录的出勤只记已签到、未签到、待确认，旧取值改为未签到
--   八、学期考核：记录改进目标未达成时记 term_review.goals_checked 事件，主持人收到私信；连续两次需改进且未达成的，主持人待办里列出，有表决权的成员收到私信

-- ---------- 参数（待定的规则：默认维持现状） ----------
insert into path_param (key, value) values
  ('join_rank_by_kind', '{"postdoc": "intern", "ra": "intern"}'::jsonb),
  ('council_roster_follows_rank', 'false'::jsonb)
on conflict (key) do nothing;



-- ---- login_feishu_before_onboarding（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.login_feishu_before_onboarding(p_open_id text, p_name text, p_email text DEFAULT NULL::text, p_union_id text DEFAULT NULL::text)
 RETURNS app_user
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u app_user; pr person; e text := nullif(lower(trim(p_email)), ''); n text := nullif(trim(p_union_id), '');
  nm text := coalesce(nullif(btrim(coalesce(p_name, '')), ''), '未填姓名'); byname boolean := false; pid uuid;
begin
  if coalesce(p_open_id, '') = '' then raise exception '缺少 open_id'; end if;
  if n is not null then
    select * into u from app_user where feishu_union_id = n;
  end if;
  if u.id is null then
    select * into u from app_user where feishu_open_id = p_open_id;
    if u.id is not null and n is not null and u.feishu_union_id is null then
      update app_user set feishu_union_id = n, updated_at = now() where id = u.id returning * into u;
    end if;
  end if;
  if u.id is null and e is not null then
    update app_user set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
    where email = e and feishu_open_id is null and feishu_union_id is null returning * into u;
  end if;
  -- 档案上记着这个 union_id、档案所连账号还没有 union_id（只有别的应用的旧 open_id）：就是这个账号
  if u.id is null and n is not null then
    update app_user a set feishu_open_id = p_open_id, feishu_union_id = n, updated_at = now()
      from person pp where pp.feishu_union_id = n and pp.user_id = a.id and a.feishu_union_id is null
    returning a.* into u;
  end if;
  if u.id is null and n is not null then
    select * into pr from person where feishu_union_id = n and user_id is null;
  end if;
  if u.id is null then
    -- 按姓名对没有账号的档案
    if pr.id is null and n is not null and nm <> '未填姓名' and not exists (select 1 from hr_onboarding ho join person hp on hp.id=ho.person_id where hp.name=nm and hp.user_id is null and ho.stage in ('notification','accounts')) and not exists (select 1 from app_user where name = nm)
       and (select count(*) from person where name = nm) = 1 then
      select * into pr from person where name = nm and user_id is null and feishu_union_id is null and status in ('active','offroll');
      byname := pr.id is not null;
    end if;
    insert into app_user (feishu_open_id, feishu_union_id, name, email, active)
    values (p_open_id, n, nm, case when exists (select 1 from app_user where email = e) then null else e end,
            pr.id is not null and pr.status in ('active','offroll'))
    returning * into u;
    if pr.id is not null then
      update person set user_id = u.id, feishu_union_id = coalesce(feishu_union_id, n), updated_at = now() where id = pr.id;
      if byname then
        perform notify_people_admin(format('人员档案自动对应：%s 首次登录中台，已按姓名对应到原有档案，账号已启用。如非同一人，请在「人员档案」中处理', nm));
      end if;
    else
      insert into person (name, user_id, status, feishu_union_id) values (nm, u.id, 'pending', n) returning id into pid;
      -- 新面孔建待确认档案记事件（0560）；按姓名唯一对上原档案的照旧（中心负责人定的规矩）
      perform emit_event('person', pid, 'pending', null, 'pending', jsonb_build_object('user_id', u.id, 'name', nm));
      perform notify_people_admin(format('人员档案待确认：%s 首次登录中台，没有对应的人员档案，账号暂未启用。请在「人员档案」中确认在岗或并入已有档案', nm));
    end if;
    select * into u from app_user where id = u.id;
  end if;
  return u;
end $function$;

-- ---- link_person（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.link_person(p_person uuid, p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tgt person; cur person; a app_user; was_pending boolean := false;
begin
  perform need_perm('people.manage');
  select * into tgt from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  select * into a from app_user where id = p_user for update;
  if not found then raise exception '账号不存在'; end if;
  if tgt.user_id = p_user then return; end if;
  if tgt.user_id is not null then raise exception '该档案已对应账号「%」', (select name from app_user where id = tgt.user_id); end if;
  if tgt.status = 'pending' then raise exception '待确认的档案不能作为并入的目标，请先确认在岗'; end if;
  select * into cur from person where user_id = p_user for update;
  if found then
    if cur.status <> 'pending' or exists (select 1 from staff_assignment s where s.person_id = cur.id) then
      raise exception '该账号已有档案「%」，一个账号只能对应一条档案', cur.name;
    end if;
    delete from person where id = cur.id;
    was_pending := true;
  end if;
  update person set user_id = p_user, feishu_union_id = coalesce(feishu_union_id, a.feishu_union_id), updated_at = now() where id = p_person;
  if was_pending and tgt.status in ('active','offroll') then
    update app_user set active = true, updated_at = now() where id = p_user and not active;
    -- 并入已有档案也是一次「确认」：通知本人、没有入职办理的发起一条（s_on_person_confirmed）
    perform emit_event('person', p_person, 'confirmed', 'pending', tgt.status, jsonb_build_object('user_id', p_user, 'via', 'link'));
  end if;
end $function$;

-- ---- admission_person（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.admission_person(a admission)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid; ap hr_application; owner uuid; oid uuid; u project; tid uuid; uname text;
  rk text := coalesce(nullif(hr_param('join_rank_by_kind', '{}'::jsonb)->>a.kind, ''), 'intern');
begin
  -- 加入时的身份按类别取参数 join_rank_by_kind（博士后、研究助理是否也定为 Intern 尚待定；默认一律 Intern）
  if rk not in ('intern','assistant','researcher','rising_star','pi') then rk := 'intern'; end if;
  insert into person (name, kind, status, joined_on, school, direction, rank, note)
  values (a.name, a.kind, 'active', app_today(), a.school, a.direction, rk, format('加入申请第 %s 号', a.seq))
  returning id into pid;
  -- 加入即定身份，记一条身份变化（起止相同，依据写「加入中心」）；加入时的工资职级由人员经费排布另行核对，这里不再列「核对工资职级」
  insert into rank_change (person_id, from_rank, to_rank, basis, decided_by, pay_checked_at, pay_checked_by)
  values (pid, rk, rk, left(format('加入中心（加入申请第 %s 号）', a.seq), 300), app_uid(), now(), app_uid());
  -- 入职：有对应招录申请的由原经办人办；没有的由办理人（人事岗）或默认经办人办
  select h.* into ap from candidate c join hr_application h on h.candidate_id = c.id
   where c.admission_id = a.id and h.closed_at is null order by h.created_at desc limit 1;
  owner := case when ap.id is not null and exists (select 1 from app_user where id = ap.owner_id and active) then ap.owner_id
                when has_perm('hr.manage') then app_uid() else hr_default_handler() end;
  if owner is not null then
    insert into hr_onboarding (application_id, person_id, owner_id) values (ap.id, pid, owner) returning id into oid;
    perform hr_task(owner, 'onboarding', oid, '通知录用结果');
    if ap.id is not null then
      update hr_application set state = 'completed', person_id = pid, revision = revision + 1 where id = ap.id and state = 'onboarding';
      update hr_work_item set state = 'done' where object_kind = 'application' and object_id = ap.id and state = 'open';
      insert into hr_event (object_kind, object_id, actor_id, action, note) values ('application', ap.id, coalesce(app_uid(), owner), 'onboard', '加入申请建档后自动发起入职');
    end if;
  end if;
  -- 拟加入的研究单元：负责人收到任务
  if a.unit_id is not null then
    select * into u from project where id = a.unit_id;
    if u.owner_id is not null and exists (select 1 from app_user where id = u.owner_id and active) then
      uname := coalesce(u.name, u.code);
      insert into task (title, detail, assignee, created_by)
      values (left(format('新成员 %s：开始试做或加入名单', a.name), 80),
              format(E'%s（%s）已加入中心，拟加入研究单元「%s」。请为其开始试做，或直接加入名单；本人首次用飞书登录正则后才能选到。此人进名单或开始试做后，这条任务自动办结。\n#/unit/%s',
                     a.name, admission_kind_label(a.kind), uname, u.id),
              u.owner_id, coalesce(app_uid(), u.owner_id))
      returning id into tid;
      update admission set unit_task_id = tid where id = a.id;
      perform notify_user_link(u.owner_id, format('新成员 %s（%s）已加入中心，拟加入你负责的研究单元「%s」：请开始试做或加入名单', a.name, admission_kind_label(a.kind), uname),
                               '#/tasks/' || tid, '查看任务');
    end if;
  end if;
  -- 外部系统：Aldine 邀请、网站人员条目
  perform person_ext_queue(pid, 'aldine', 'invite', jsonb_strip_nulls(jsonb_build_object('unit_id', a.unit_id)));
  perform person_ext_queue(pid, 'website', 'add', jsonb_build_object('rank', rk, 'kind', a.kind));
  perform emit_event('person', pid, 'joined', null, 'active',
    jsonb_strip_nulls(jsonb_build_object('admission_id', a.id, 'kind', a.kind, 'unit_id', a.unit_id, 'onboarding_id', oid, 'application_id', ap.id, 'unit_task_id', tid)));
  return pid;
end $function$;

-- ---- handover_reassign（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.handover_reassign(p_kind text, p_key text, p_from uuid, p_to uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare id_ uuid := case when p_key ~ '^[0-9a-f-]{36}$' then p_key::uuid end; n int; r record; pto uuid; ap hr_application;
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
  when 'hr_interviewer' then
    -- 面试官离开：接手人须是有该方向面试资格的在岗博士；时段、评分等未办事项一并转来，已排的面试日程改参会人
    select * into ap from hr_application where id = id_ for update;
    if ap.id is null or p_from not in (coalesce(ap.judge1_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(ap.judge2_id, '00000000-0000-0000-0000-000000000000'::uuid)) then return null; end if;
    if p_to in (coalesce(ap.judge1_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(ap.judge2_id, '00000000-0000-0000-0000-000000000000'::uuid)) then
      raise exception '接手人已是这份申请的另一位面试官，请另选一人';
    end if;
    if not exists (select 1 from person p join app_user u on u.id = p.user_id where u.id = p_to and u.active and p.kind = 'phd' and p.status in ('active','offroll')) then
      raise exception '面试官须由在岗博士接手';
    end if;
    if ap.direction_code is not null and not exists (select 1 from hr_interviewer_direction where user_id = p_to and direction_code = ap.direction_code)
       and not exists (select 1 from hr_direction where code = ap.direction_code and p_to in (judge1_id, judge2_id)) then
      raise exception '接手人尚未配置这一方向的面试资格';
    end if;
    update hr_application set judge1_id = case when judge1_id = p_from then p_to else judge1_id end,
      judge2_id = case when judge2_id = p_from then p_to else judge2_id end, revision = revision + 1 where id = id_;
    insert into hr_interview_assignment (application_id, user_id, position) values (id_, p_to, case when ap.judge1_id = p_from then 1 else 2 end);
    for r in select * from hr_work_item where object_kind = 'application' and object_id = id_ and assignee_id = p_from and state = 'open' loop
      update hr_work_item set state = 'done' where id = r.id;
      perform hr_task(p_to, 'application', id_, r.text);
    end loop;
    if ap.confirmed_start is not null and ap.confirmed_end is not null and ap.closed_at is null then perform hr_calendar_queue(id_, 'first', 'upsert'); end if;
    perform emit_event('hr_application', id_, 'interviewer_reassigned', p_from::text, p_to::text, jsonb_build_object('via', 'handover'));
    return '面试官已改为你，未办的事项一并转来';
  when 'fund_project' then
    -- 经费项目负责人离开：项目和其下在用的经费卡改由接手人负责
    update fund_project set owner_id = p_to, updated_at = now() where id = id_ and owner_id = p_from;
    get diagnostics n = row_count;
    if n > 0 then
      update fund_card set owner_id = p_to, updated_at = now() where project_id = id_ and status = 'active' and owner_id is not distinct from p_from;
      perform emit_event('fund_project', id_, 'owner_changed', p_from::text, p_to::text, jsonb_build_object('via', 'handover'));
      return '经费项目及其经费卡改由你负责';
    end if;
  else
    return null;   -- expense / staff_assignment / assessment：只列不改
  end case;
  return null;
end $function$;

-- ---- hr_process_due_v3（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.hr_process_due_v3()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r hr_reminder; who uuid; tid uuid; prior text := current_setting('app.uid', true);
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒'; end if;
 perform hr_process_interview_due();
 for r in select * from hr_reminder where due_on<=app_today() and state='pending' and task_id is null for update skip locked loop
  -- 人已离开（或已忽略）的，提醒作废，不再派
  if exists (select 1 from person p where p.id=r.person_id and p.status in ('left','ignored')) then
   update hr_reminder set state='cancelled', note=coalesce(note,'人员已离开，提醒作废') where id=r.id;
   continue;
  end if;
  -- 经办人：此人入职办理的经办 → 招录申请的经办 → 默认人事经办（参数指定或手上事项最少的人事岗）
  who := null;
  select o.owner_id into who from hr_onboarding o join app_user u on u.id=o.owner_id and u.active where o.person_id=r.person_id limit 1;
  if who is null then
   select h.owner_id into who from hr_application h join app_user u on u.id=h.owner_id and u.active
    where h.person_id=r.person_id order by h.created_at desc limit 1;
  end if;
  who := coalesce(who, hr_default_handler());
  if who is not null then
   perform set_config('app.uid',who::text,true);
   insert into hr_work_item(text,assignee_id,object_kind,object_id) values(case r.kind when 'join_month' then '核对入职满月合同办理' else '核对到期前一月合同安排' end,who,'record',r.record_id) returning task_id into tid;
   update hr_reminder set task_id=tid where id=r.id;
   perform set_config('app.uid',coalesce(prior,''),true);
  end if;
 end loop;
end $function$;

-- ---- check_term_goals（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.check_term_goals(p_id uuid, p_met boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r term_review;
begin
  select * into r from term_review where id = p_id for update;
  if not found or not exists (select 1 from term_reviewer where review_id = p_id and user_id = app_uid()) then raise exception '由考核人记录' using errcode = '42501'; end if;
  if r.conclusion <> 'improve' or r.status <> 'done' then raise exception '只有已办结的需改进结论有改进目标'; end if;
  if p_met is null then raise exception '请选择是否达成'; end if;
  update term_review set goals_met = p_met, goals_note = nullif(btrim(coalesce(p_note, '')), ''), goals_at = now() where id = p_id;
  perform emit_event('term_review', p_id, 'goals_checked', null, case when p_met then 'met' else 'unmet' end,
    jsonb_build_object('user_id', r.user_id, 'person_id', r.person_id, 'term', r.term, 'met', p_met));
  perform notify_user(r.user_id, format('%s 学期考核的改进目标：%s%s', r.term, case when p_met then '已达成' else '未达成' end, coalesce('。说明：' || nullif(btrim(coalesce(p_note, '')), ''), '')));
end $function$;

-- ---- hr_action_v1（自 v1.18.48 定义起改）
CREATE OR REPLACE FUNCTION public.hr_action_v1(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application; x hr_exit; r hr_record; ap hr_approval; h hr_handover; t hr_template; rid uuid:=p_id; uid uuid:=app_uid(); mgr boolean:=has_perm('hr.manage'); d jsonb:=coalesce(p_payload,'{}'); next_state text; who uuid; n numeric; item jsonb; person_ person; ds date; de date; decision text;
begin
 if app_role() is null then raise exception '请先登录' using errcode='42501'; end if;
 if jsonb_typeof(d)<>'object' or length(d::text)>100000 then raise exception '无效或过大的请求';end if;
 if p_kind='application' then
  if p_action='create' then
   perform need_perm('hr.manage');
   if not hr_teacher((d->>'approver_id')::uuid) or (d->>'approver_id')::uuid=uid then raise exception '请选择有效老师，且不能自批'; end if;
   insert into hr_application(candidate_name,email,kind,direction,material_ref,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,duration,pause_invite)
   values(d->>'candidate_name',d->>'email',d->>'kind',d->>'direction',d->>'material_ref',uid,(d->>'second_manager_id')::uuid,(d->>'approver_id')::uuid,(d->>'judge1_id')::uuid,(d->>'judge2_id')::uuid,coalesce((d->>'duration')::int,30),d->>'kind'='phd') returning id into rid;
   if exists(select 1 from hr_application z where z.id=rid and (not exists(select 1 from app_user where id=z.judge1_id and active) or not exists(select 1 from app_user where id=z.judge2_id and active) or not exists(select 1 from app_user where id=z.second_manager_id and active))) then raise exception '处理人不存在或停用';end if;
  else
   select * into a from hr_application where id=p_id for update;
   if a.id is null or not hr_app_visible(a) then raise exception '无权办理此申请' using errcode='42501';end if;
   if a.revision<>p_revision then raise exception '版本已变化，请刷新';end if;
   next_state:=a.state;
   if p_action='resume' then
    if not mgr or a.state not in ('new','collecting') then raise exception '当前状态或权限不允许解除暂停';end if;
    update hr_application set pause_invite=false where id=p_id;
   elsif p_action='update' then
    if not mgr or a.state not in ('new','collecting') then raise exception '当前状态或权限不允许修改';end if;
    update hr_application set candidate_name=coalesce(d->>'candidate_name',candidate_name),email=coalesce(d->>'email',email),direction=coalesce(d->>'direction',direction),material_ref=coalesce(d->>'material_ref',material_ref) where id=p_id;
   elsif p_action='invite' then
    if not mgr or a.pause_invite or a.state not in ('new','collecting') then raise exception '当前状态、权限或暂停规则不允许邀约';end if;
    if not exists(select 1 from hr_template where id=(d->>'template_id')::uuid) or length(btrim(coalesce(d->>'note','')))=0 then raise exception '请选择模板并登记人工发送依据';end if;
    d:=d||jsonb_build_object('template_snapshot',(select to_jsonb(v) from hr_template v where id=(d->>'template_id')::uuid));next_state:='collecting';
   elsif p_action='collect' then
    if not mgr or a.pause_invite or a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled') then raise exception '当前状态、权限或暂停规则不允许收集';end if;
    perform hr_check_slots(d->'slots',null,a.duration);
    update hr_application set slots=d->'slots',first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null where id=p_id;
    update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
    perform hr_task(a.judge1_id,'application',p_id,'博士一选择可用时段');next_state:='judge1';
   elsif p_action in ('first_slots','second_slots') then
    if p_action='first_slots' and (a.state<>'judge1' or uid<>a.judge1_id) or p_action='second_slots' and (a.state<>'judge2' or uid<>a.judge2_id) then raise exception '选时阶段或指定人不符合顺序';end if;
    perform hr_check_slots(d->'slots',case when p_action='first_slots' then a.slots else a.first_slots end,a.duration);
    if p_action='first_slots' then update hr_application set first_slots=d->'slots' where id=p_id;next_state:='judge2';perform hr_task(a.judge2_id,'application',p_id,'博士二选择交集时段');
    else update hr_application set second_slots=d->'slots' where id=p_id;next_state:='hr_confirm';perform hr_task(a.owner_id,'application',p_id,'人事确认最终面试时间');end if;
    update hr_work_item set state='done' where object_kind='application' and object_id=p_id and assignee_id=uid;
   elsif p_action='confirm' then
    if not mgr or a.state<>'hr_confirm' then raise exception '当前状态或权限不允许确认';end if;
    perform hr_check_slots(jsonb_build_array(d),a.second_slots,a.duration);
    if exists(select 1 from hr_application z where z.id<>p_id and z.confirmed_start is not null and z.state not in ('rejected','completed') and array[z.judge1_id,z.judge2_id]&&array[a.judge1_id,a.judge2_id] and tstzrange(z.confirmed_start,z.confirmed_end,'[)')&&tstzrange((d->>'start')::timestamptz,(d->>'end')::timestamptz,'[)')) then raise exception '评委已确认场次冲突';end if;
    update hr_application set confirmed_start=(d->>'start')::timestamptz,confirmed_end=(d->>'end')::timestamptz where id=p_id;next_state:='scheduled';
   elsif p_action='held' then
    if not mgr or a.state<>'scheduled' then raise exception '当前状态或权限不允许登记面试';end if;
    next_state:='scoring';perform hr_task(a.judge1_id,'application',p_id,'提交初面评价');perform hr_task(a.judge2_id,'application',p_id,'提交初面评价');
   elsif p_action in ('submit_first','submit_acceptance') then
    if not mgr or p_action='submit_first' and a.state<>'scoring' or p_action='submit_acceptance' and a.state<>'acceptance_ready' then raise exception '当前状态或权限不允许送审';end if;
    if p_action='submit_first' and (select count(*) from hr_score where application_id=p_id)<>2 then raise exception '两位评委评价尚未收齐';end if;
    if not hr_teacher(a.approver_id) or a.approver_id=uid then raise exception '老师身份无效或不得自批';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('application',p_id,case when p_action='submit_first' then 'first' else 'acceptance' end,a.approver_id,uid,jsonb_build_object('application',to_jsonb(a),'scores',(select jsonb_agg(to_jsonb(s)) from hr_score s where application_id=p_id)));
    next_state:=case when p_action='submit_first' then 'first_approval' else 'acceptance_approval' end;perform hr_task(a.approver_id,'application',p_id,'老师审批面试材料');
   elsif p_action='second' then
    if uid<>a.second_manager_id or a.state<>'second' then raise exception '仅指定二面负责人可以在当前状态填写';end if;
    if d->>'result' is null or d->>'result' not in ('pass','fail') or nullif(d->>'second_on','') is null or nullif(btrim(d->>'note'),'') is null then raise exception '请填写二面日期、结论及理由';end if;
    update hr_application set second_on=(d->>'second_on')::date,second_result=d->>'result' where id=p_id;next_state:=case when d->>'result'='pass' then 'acceptance_ready' else 'rejected' end;
   elsif p_action='onboard' then
    if not mgr or a.state<>'onboarding' then raise exception '尚未获得老师最终接收批准';end if;
    select * into person_ from person where id=(d->>'person_id')::uuid;
    if person_.id is null or person_.status not in ('active','offroll') or person_.joined_on is distinct from (d->>'joined_on')::date then raise exception '请先在原人员档案建立并核对加入日期';end if;
    update hr_application set person_id=person_.id,joined_on=person_.joined_on where id=p_id;next_state:='completed';
   else raise exception '不支持的申请操作';end if;
   update hr_application set state=next_state,revision=revision+1 where id=p_id;
  end if;
 elsif p_kind='score' and p_action='submit' then
  select * into a from hr_application where id=(d->>'application_id')::uuid for update;
  if a.id is null or uid not in (a.judge1_id,a.judge2_id) then raise exception '仅指定评委本人可以评分';end if;
  if a.state<>'scoring' then raise exception '当前状态不能评分';end if;
  if d->'dimensions' is null or jsonb_typeof(d->'dimensions')<>'object' or (select count(*) from jsonb_each(d->'dimensions'))<>4 then raise exception '请填写四项维度';end if;
  for item in select value from jsonb_each(d->'dimensions') loop if jsonb_typeof(item)<>'number' or (item::text)::numeric not between 1 and 5 then raise exception '维度必须为1至5分';end if;end loop;
  insert into hr_score(application_id,judge_id,overall,bonus,dimensions,reason) values(a.id,uid,(d->>'overall')::numeric,coalesce((d->>'bonus')::numeric,0),d->'dimensions',d->>'reason') returning id into rid;
  update hr_work_item set state='done' where object_kind='application' and object_id=a.id and assignee_id=uid;
 elsif p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id for update;
  if ap.id is null or uid<>ap.approver_id or not hr_teacher(uid) or uid=ap.requested_by then raise exception '仅指定老师可审批，禁止自批';end if;
  if ap.revision<>p_revision or ap.state<>'pending' then raise exception '审批版本已变化或已处理';end if;
  decision:=d->>'decision';if decision is null or decision not in ('approved','rejected','returned') then raise exception '无效审批决定';end if;
  if decision<>'approved' and nullif(btrim(d->>'note'),'') is null then raise exception '拒绝或退回必须填写理由';end if;
  if ap.object_kind='application' then
   select * into a from hr_application where id=ap.object_id for update;
   if a.state<>(case when ap.stage='first' then 'first_approval' else 'acceptance_approval' end) then raise exception '业务状态已变化';end if;
   next_state:=case when decision='rejected' then 'rejected' when decision='returned' then case when ap.stage='first' then 'scoring' else 'acceptance_ready' end when ap.stage='first' then 'second' else 'onboarding' end;
   update hr_application set state=next_state,revision=revision+1 where id=a.id;
   if decision='approved' and ap.stage='first' then perform hr_task(a.owner_id,'application',a.id,'协同二面办理');perform hr_task(a.second_manager_id,'application',a.id,'安排二面并登记结论');end if;
  elsif ap.object_kind='exit' then
   select * into x from hr_exit where id=ap.object_id for update;
   if x.state<>'pending' or exists(select 1 from person where id=x.person_id and user_id=uid) then raise exception '状态不允许或不得审批本人离职';end if;
   update hr_exit set state=case decision when 'approved' then 'approved' when 'rejected' then 'rejected' else 'draft' end,revision=revision+1 where id=x.id;
  elsif ap.object_kind='assessment' then
   select * into r from hr_record where id=ap.object_id for update;
   if r.state<>'pending' or exists(select 1 from person where id=r.person_id and user_id=uid) then raise exception '状态不允许或不得自批';end if;
   update hr_record set state=decision,revision=revision+1 where id=r.id;
  else raise exception '不支持的审批对象';end if;
  update hr_approval set state=decision,note=d->>'note',decided_at=now(),revision=revision+1 where id=p_id;
  update hr_work_item set state='done' where object_kind=ap.object_kind and object_id=ap.object_id and assignee_id=uid;
 elsif p_kind='record' then
  if p_action='create' then
   who:=(d->>'person_id')::uuid;
   if not mgr and not (d->>'kind'='dual' and exists(select 1 from person where id=who and user_id=uid)) then raise exception '无权维护人员记录';end if;
   insert into hr_record(person_id,kind,data) values(who,d->>'kind',d->'data') returning * into r;rid:=r.id;
  else
   select * into r from hr_record where id=p_id for update;
   if r.id is null or r.revision<>p_revision then raise exception '记录不存在或版本冲突';end if;
   if p_action='update' then
    if not mgr or r.state='pending' then raise exception '权限不足或已送审不可修改';end if;
    update hr_record set data=d->'data',revision=revision+1 where id=p_id returning * into r;
   elsif p_action='dual_confirm' then
    if r.kind<>'dual' or (r.data->>'mentor_id')::uuid<>uid or r.state<>'recorded' then raise exception '仅指定博士可确认待办双选';end if;
    if d->>'decision' is null or d->>'decision' not in ('accepted','rejected') then raise exception '无效双选决定';end if;
    update hr_record set state=d->>'decision',revision=revision+1 where id=p_id;
   elsif p_action='submit_assessment' then
    if not mgr or r.kind<>'assessment' or r.state='pending' then raise exception '无权限或状态不允许送审';end if;
    who:=(r.data->>'approver_id')::uuid;
    if not hr_teacher(who) or who=uid or exists(select 1 from person where id=r.person_id and user_id=who) then raise exception '请选择非本人有效老师';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('assessment',p_id,'assessment',who,uid,to_jsonb(r));
    update hr_record set state='pending',revision=revision+1 where id=p_id;perform hr_task(who,'assessment',p_id,'审批人员考核');
   else raise exception '不支持的记录操作';end if;
  end if;
  if p_action in ('create','update') then
   if r.kind='contract' then
    ds:=(r.data->>'start_on')::date;de:=(r.data->>'end_on')::date;
    if ds is null or de is null or de<=ds then raise exception '合同起止日期无效';end if;
    select * into person_ from person where id=r.person_id;
    if not exists(select 1 from hr_reminder z where z.person_id=r.person_id and z.kind='join_month' and z.record_id<>r.id) then
    insert into hr_reminder(record_id,person_id,kind,due_on) values(r.id,r.person_id,'join_month',(coalesce(person_.joined_on,ds)+interval '1 month')::date) on conflict(record_id,kind) do update set due_on=excluded.due_on where hr_reminder.state='pending';
    end if;
    insert into hr_reminder(record_id,person_id,kind,due_on) values(r.id,r.person_id,'end_month',(de-interval '1 month')::date) on conflict(record_id,kind) do update set due_on=excluded.due_on where hr_reminder.state='pending';
   elsif r.kind='attendance' then
    if r.data->>'status' is null or r.data->>'status' not in ('present','not_signed','unknown') or nullif(r.data->>'meeting','') is null or nullif(r.data->>'date','') is null then raise exception '请填写会议日期及出席状态（出勤只记已签到、未签到或待确认）';end if;
   elsif r.kind='dual' then
    who:=(r.data->>'mentor_id')::uuid;
    if not exists(select 1 from person p join app_user u on u.id=p.user_id where u.id=who and u.active and p.kind='phd') then raise exception '请选择有效博士';end if;
    if exists(select 1 from hr_record z where z.id<>r.id and z.person_id=r.person_id and z.kind='dual' and z.state in ('recorded','accepted')) then raise exception '已有单一双选意向，请先核对';end if;
    perform hr_task(who,'record',r.id,'确认课题双选意向');
   elsif r.kind='project' then
    if not exists(select 1 from project where id=(r.data->>'project_id')::uuid) then raise exception '请选择原系统项目';end if;
   elsif r.kind='assessment' then
    if nullif(r.data->>'period','') is null or nullif(r.data->>'criteria','') is null then raise exception '考核须填写周期和标准';end if;
   end if;
  end if;
 elsif p_kind='exit' then
  if p_action='create' then
   select * into person_ from person where id=(d->>'person_id')::uuid;
   if person_.id is null or not mgr and (d->>'kind'<>'voluntary' or person_.user_id is distinct from uid) then raise exception '无权发起离职';end if;
   who:=(d->>'approver_id')::uuid;
   if not hr_teacher(who) or who=uid or who=person_.user_id then raise exception '请选择非本人有效老师';end if;
   insert into hr_exit(person_id,owner_id,approver_id,kind,effective_on,public_note,internal_note) values(person_.id,uid,who,d->>'kind',(d->>'effective_on')::date,d->>'public_note',case when mgr then d->>'internal_note' end) returning id into rid;
  else
   select * into x from hr_exit where id=p_id for update;
   if x.id is null or x.revision<>p_revision then raise exception '离职记录不存在或版本冲突';end if;
   if p_action='submit' then
    if x.state<>'draft' or not mgr and x.owner_id<>uid then raise exception '状态或权限不允许送审';end if;
    if not hr_teacher(x.approver_id) or uid=x.approver_id then raise exception '老师无效或不得自批';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('exit',p_id,'exit',x.approver_id,uid,to_jsonb(x));
    update hr_exit set state='pending',revision=revision+1 where id=p_id;perform hr_task(x.approver_id,'exit',p_id,'老师审批离职登记');
   elsif p_action='verify' then
    perform need_perm('hr.manage');
    if x.state<>'approved' or x.effective_on>app_today() then raise exception '未批准或未到生效日期';end if;
    if not exists(select 1 from hr_handover where exit_id=p_id) or exists(select 1 from hr_handover where exit_id=p_id and not done) then raise exception '交接尚未完成';end if;
    if not exists(select 1 from person p left join app_user u on u.id=p.user_id where p.id=x.person_id and p.status='left' and p.left_on=x.effective_on and (p.user_id is null or not u.active)) then raise exception '原档案状态、日期或账号停用尚未核验';end if;
    update hr_exit set state='completed',revision=revision+1 where id=p_id;update hr_reminder set state='cancelled' where person_id=x.person_id and state='pending';
   else raise exception '不支持的离职操作';end if;
  end if;
 elsif p_kind='handover' then
  if p_action='create' then
   perform need_perm('hr.manage');
   select * into x from hr_exit where id=(d->>'exit_id')::uuid for update;
   if x.state<>'approved' then raise exception '老师批准后才能登记交接';end if;
   insert into hr_handover(exit_id,title,assignee_id) values(x.id,d->>'title',(d->>'assignee_id')::uuid) returning id into rid;
   perform hr_task((d->>'assignee_id')::uuid,'exit',x.id,'完成离职交接');
  elsif p_action='complete' then
   select * into h from hr_handover where id=p_id for update;
   if h.id is null or h.assignee_id<>uid or h.done then raise exception '仅指定交接人可完成未办事项';end if;
   update hr_handover set done=true,note=d->>'note' where id=p_id;
  else raise exception '不支持的交接操作';end if;
 elsif p_kind='reminder' and p_action='acknowledge' then
  perform need_perm('hr.manage');
  update hr_reminder set state='acknowledged',note=d->>'note' where id=p_id and state='pending';if not found then raise exception '提醒已处理或不存在';end if;
 elsif p_kind='template' and p_action='save' then
  perform need_perm('hr.manage');
  if nullif(btrim(d->>'name'),'') is null or nullif(btrim(d->>'body'),'') is null then raise exception '模板名称和正文必填';end if;
  if p_id is null then insert into hr_template(name,kind,body) values(d->>'name',d->>'kind',d->>'body') returning id into rid;
  else update hr_template set name=d->>'name',kind=d->>'kind',body=d->>'body',revision=revision+1 where id=p_id and revision=p_revision;if not found then raise exception '模板版本冲突';end if;end if;
 else raise exception '不支持的业务操作';end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values(p_kind,rid,uid,p_action,d::text);
 return rid;
end $function$;

create or replace view v_owned_by as
 SELECT p.id AS person_id,
    p.user_id,
    'unit'::text AS obj_kind,
    (x.id)::text AS obj_key,
    x.id AS obj_id,
    format('研究单元「%s」的负责人'::text, x.name) AS title,
    ('#/project/'::text || x.id) AS link
   FROM (person p
     JOIN project x ON (((x.owner_id = p.user_id) AND (x.layer = 'paper'::text) AND x.active)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'topic'::text AS obj_kind,
    (x.id)::text AS obj_key,
    x.id AS obj_id,
    format('课题「%s」的负责人'::text, x.name) AS title,
    ('#/project/'::text || x.id) AS link
   FROM (person p
     JOIN project x ON (((x.owner_id = p.user_id) AND (x.layer = 'big'::text) AND x.active)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'task'::text AS obj_kind,
    (t.id)::text AS obj_key,
    t.id AS obj_id,
    "left"(format('未办结的任务「%s」'::text, t.title), 200) AS title,
    ('#/tasks/'::text || t.id) AS link
   FROM (person p
     JOIN task t ON (((t.assignee = p.user_id) AND (t.status = 'open'::text))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'expense'::text AS obj_kind,
    (r.id)::text AS obj_key,
    r.id AS obj_id,
    "left"(format('在途的支出申请 %s「%s」'::text, COALESCE(r.code, ''::text), r.title), 200) AS title,
    '#/requests'::text AS link
   FROM (person p
     JOIN expense_request r ON (((r.requested_by = p.user_id) AND (r.status = ANY (ARRAY['pending'::text, 'committed'::text, 'at_school'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'feedback_route'::text AS obj_kind,
    f.page AS obj_key,
    NULL::uuid AS obj_id,
    format('反馈分工：「%s」页面的负责人'::text, COALESCE(f.label, f.page)) AS title,
    '#/feedback'::text AS link
   FROM (person p
     JOIN feedback_route f ON ((f.owner_id = p.user_id)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'assessment'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    '本人未结的身份考核'::text AS title,
    '#/path'::text AS link
   FROM (person p
     JOIN assessment a ON (((a.person_id = p.id) AND (a.status = ANY (ARRAY['applied'::text, 'examining'::text, 'recommended'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'examiner'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('身份考核的考核人（%s）'::text, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = a.person_id)), '—'::text)), 200) AS title,
    '#/path'::text AS link
   FROM ((person p
     JOIN assessment_examiner e ON (((e.user_id = p.user_id) AND (e.decided_at IS NULL))))
     JOIN assessment a ON (((a.id = e.assessment_id) AND (a.status = ANY (ARRAY['applied'::text, 'examining'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'assessment_mentor'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('身份考核的导师（%s）'::text, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = a.person_id)), '—'::text)), 200) AS title,
    '#/path'::text AS link
   FROM (person p
     JOIN assessment a ON (((a.mentor_id = p.user_id) AND (a.status = ANY (ARRAY['applied'::text, 'examining'::text, 'recommended'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'term_reviewer'::text AS obj_kind,
    (r.id)::text AS obj_key,
    r.id AS obj_id,
    "left"(format('学期考核的考核人（%s %s）'::text, r.term, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = r.person_id)), '—'::text)), 200) AS title,
    '#/council'::text AS link
   FROM ((person p
     JOIN term_reviewer v ON (((v.user_id = p.user_id) AND (v.signed_at IS NULL))))
     JOIN term_review r ON (((r.id = v.review_id) AND (r.status = ANY (ARRAY['open'::text, 'voting'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'seminar_organizer'::text AS obj_kind,
    o.seminar AS obj_key,
    NULL::uuid AS obj_id,
    format('研讨会「%s」的组织者'::text, COALESCE(s.name, o.seminar)) AS title,
    ('#/seminar/'::text || o.seminar) AS link
   FROM ((person p
     JOIN seminar_organizer o ON ((o.person_id = p.id)))
     LEFT JOIN seminar s ON ((s.code = o.seminar)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'staff_assignment'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    format('%s 的劳务排布（%s 元，尚未进发放表）'::text, to_char((a.month)::timestamp with time zone, 'YYYY-MM'::text), a.amount) AS title,
    '#/staff'::text AS link
   FROM (person p
     JOIN staff_assignment a ON (((a.person_id = p.id) AND (a.sheet_id IS NULL) AND (a.month >= (date_trunc('month'::text, (COALESCE(
        CASE
            WHEN (p.status = 'left'::text) THEN p.left_on
            ELSE NULL::date
        END, app_today()))::timestamp with time zone))::date))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'trial_mentor'::text AS obj_kind,
    (t.id)::text AS obj_key,
    t.id AS obj_id,
    "left"(format('带的试做：%s 在「%s」'::text, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = t.person_id)), '—'::text), COALESCE(( SELECT x.name
           FROM project x
          WHERE (x.id = t.project_id)), '—'::text)), 200) AS title,
    ('#/project/'::text || t.project_id) AS link
   FROM (person p
     JOIN trial t ON (((t.mentor_id = p.user_id) AND (t.status = 'running'::text))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'session_scheduler'::text AS obj_kind,
    g.k AS obj_key,
    g.oid AS obj_id,
    "left"(format('会议排期人：%s，未开的 %s 场（最近 %s）'::text,
        CASE g.kind
            WHEN 'seminar'::text THEN '研讨会'::text
            WHEN 'council'::text THEN '联席会议'::text
            WHEN 'lecture'::text THEN '讲座'::text
            WHEN 'training'::text THEN '培训'::text
            WHEN 'finance'::text THEN '财务会议'::text
            ELSE '会议'::text
        END, g.c, to_char((g.d)::timestamp with time zone, 'YYYY-MM-DD'::text)), 200) AS title,
    '#/iterate'::text AS link
   FROM (person p
     JOIN ( SELECT m.scheduled_by,
            COALESCE(('series:'::text || m.series_id), (m.id)::text) AS k,
            COALESCE(m.series_id, m.id) AS oid,
            min(m.kind) AS kind,
            count(*) AS c,
            min(COALESCE(m.held_on, ((m.starts_at AT TIME ZONE 'Asia/Shanghai'::text))::date)) AS d
           FROM meeting_session m
          WHERE ((m.status = ANY (ARRAY['scheduled'::text, 'open'::text])) AND (m.scheduled_by IS NOT NULL))
          GROUP BY m.scheduled_by, COALESCE(('series:'::text || m.series_id), (m.id)::text), COALESCE(m.series_id, m.id)) g ON ((g.scheduled_by = p.user_id)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'motion_proposer'::text AS obj_kind,
    (m.id)::text AS obj_key,
    m.id AS obj_id,
    "left"(format('联席议题第 %s 号「%s」的提案人'::text, m.seq, m.title), 200) AS title,
    '#/council'::text AS link
   FROM (person p
     JOIN motion m ON (((m.proposer_id = p.user_id) AND (m.status = ANY (ARRAY['proposed'::text, 'seconded'::text, 'voting'::text, 'passed'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'promotion_approver'::text AS obj_kind,
    'promotion'::text AS obj_key,
    NULL::uuid AS obj_id,
    '组内宣传的审批人'::text AS title,
    '#/promotion'::text AS link
   FROM (person p
     JOIN promotion_setting s ON ((s.approver_id = p.user_id)))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_custodian'::text AS obj_kind,
    'hr_private'::text AS obj_key,
    NULL::uuid AS obj_id,
    '人事资料保管人（入职材料、合同、个人信息）'::text AS title,
    '#/hr/onboarding'::text AS link
   FROM (person p
     JOIN hr_private_settings s ON ((s.id AND (s.custodian_id = p.user_id))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'vc_owner'::text AS obj_kind,
    'calendar_vc_owner'::text AS obj_key,
    NULL::uuid AS obj_id,
    '中心日历视频会议的主持人账号'::text AS title,
    '#/iterate'::text AS link
   FROM (person p
     JOIN path_param pp ON (((pp.key = 'calendar_vc_owner'::text) AND (jsonb_typeof(pp.value) = 'string'::text) AND ((pp.value #>> '{}'::text[]) = (p.user_id)::text))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_application_owner'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('招录经办：%s'::text, a.candidate_name), 200) AS title,
    ('#/hr/recruit?case='::text || a.id) AS link
   FROM (person p
     JOIN hr_application a ON (((a.owner_id = p.user_id) AND (a.state <> ALL (ARRAY['completed'::text, 'rejected'::text, 'closed'::text, 'cancelled'::text, 'withdrawn'::text, 'declined'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_application_second'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('二面负责人：%s'::text, a.candidate_name), 200) AS title,
    ('#/hr/recruit?case='::text || a.id) AS link
   FROM (person p
     JOIN hr_application a ON (((a.second_manager_id = p.user_id) AND (a.state <> ALL (ARRAY['completed'::text, 'rejected'::text, 'closed'::text, 'cancelled'::text, 'withdrawn'::text, 'declined'::text, 'onboarding'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_application_approver'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('招录审批老师：%s'::text, a.candidate_name), 200) AS title,
    ('#/hr/recruit?case='::text || a.id) AS link
   FROM (person p
     JOIN hr_application a ON (((a.approver_id = p.user_id) AND (a.state <> ALL (ARRAY['completed'::text, 'rejected'::text, 'closed'::text, 'cancelled'::text, 'withdrawn'::text, 'declined'::text, 'onboarding'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_interviewer'::text AS obj_kind,
    (a.id)::text AS obj_key,
    a.id AS obj_id,
    "left"(format('面试官：%s'::text, a.candidate_name), 200) AS title,
    ('#/hr/recruit?case='::text || a.id) AS link
   FROM (person p
     JOIN hr_application a ON ((((p.user_id = a.judge1_id) OR (p.user_id = a.judge2_id)) AND (a.state = ANY (ARRAY['new'::text, 'collecting'::text, 'direction_pending'::text, 'judge1'::text, 'judge2'::text, 'hr_confirm'::text, 'scheduled'::text, 'scoring'::text, 'replacement_pending'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_onboarding_owner'::text AS obj_kind,
    (o.id)::text AS obj_key,
    o.id AS obj_id,
    "left"(format('入职办理经办：%s'::text, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = o.person_id)), '—'::text)), 200) AS title,
    ('#/hr/onboarding?case='::text || o.id) AS link
   FROM (person p
     JOIN hr_onboarding o ON (((o.owner_id = p.user_id) AND (o.stage <> 'completed'::text))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'hr_exit_owner'::text AS obj_kind,
    (x.id)::text AS obj_key,
    x.id AS obj_id,
    "left"(format('离开办理经办：%s'::text, COALESCE(( SELECT q.name
           FROM person q
          WHERE (q.id = x.person_id)), '—'::text)), 200) AS title,
    ('#/hr/exit?case='::text || x.id) AS link
   FROM (person p
     JOIN hr_exit x ON (((x.owner_id = p.user_id) AND (x.person_id <> p.id) AND (x.state = ANY (ARRAY['draft'::text, 'pending'::text, 'approved'::text])))))
UNION ALL
 SELECT p.id AS person_id,
    p.user_id,
    'fund_project'::text AS obj_kind,
    (f.id)::text AS obj_key,
    f.id AS obj_id,
    "left"(format('经费项目「%s」的负责人（在用经费卡 %s 张）'::text, f.name, (SELECT count(*) FROM fund_card c WHERE c.project_id = f.id AND c.status = 'active'::text)), 200) AS title,
    ('#/fund/'::text || f.id) AS link
   FROM (person p
     JOIN fund_project f ON (((f.owner_id = p.user_id) AND (f.status = 'active'::text) AND (NOT f.auto))));

-- ---------- 一、人事确认在岗 / 并入已有档案 ----------
create or replace function trg_s_person_confirmed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if old.status = 'pending' and new.status in ('active','offroll') then
    perform emit_event('person', new.id, 'confirmed', 'pending', new.status, jsonb_build_object('user_id', new.user_id, 'via', 'record'));
  end if;
  return null;
end $$;
drop trigger if exists zz_s_person_confirmed on person;
create trigger zz_s_person_confirmed after update of status on person
  for each row when (old.status = 'pending' and new.status in ('active','offroll')) execute function trg_s_person_confirmed();

-- 确认后：私信本人账号已启用；没有入职办理的发起一条，直接进「完善入职个人资料」
create or replace function s_on_person_confirmed(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p person; own uuid; oid uuid; prior text := current_setting('app.uid', true);
begin
  select * into p from person where id = e.obj_id;
  if p.id is null or p.user_id is null or not exists (select 1 from app_user where id = p.user_id and active) then return; end if;
  perform notify_user_link(p.user_id, '你的人员档案已由人事确认，正则账号已启用', '#/', '打开正则');
  if exists (select 1 from hr_onboarding where person_id = p.id) then return; end if;
  own := case when e.actor is not null and user_perm(e.actor, 'hr.manage') then e.actor else hr_default_handler() end;
  if own is null then return; end if;
  insert into hr_onboarding (person_id, owner_id, stage) values (p.id, own, 'profile') returning id into oid;
  if app_uid() is null then perform set_config('app.uid', own::text, true); end if;
  perform hr_task(p.user_id, 'onboarding', oid, '完善入职个人资料');
  insert into hr_event (object_kind, object_id, actor_id, action, note) values ('onboarding', oid, coalesce(e.actor, own), 'started', '人事确认在岗后自动发起入职办理');
  perform set_config('app.uid', coalesce(prior, ''), true);
end $$;

-- ---------- 二、身份变化 → 联席会议名单（待定规则：参数关着时不动名单） ----------
create or replace function s_council_on_rank(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u uuid; f boolean; t boolean; v_id uuid;
begin
  if coalesce(hr_param('council_roster_follows_rank', 'false'::jsonb), 'false'::jsonb) <> 'true'::jsonb or not council_roster_on() then return; end if;
  select user_id into u from person where id = e.obj_id;
  if u is null then return; end if;
  f := coalesce(e.from_state, '') in ('researcher','rising_star','pi');
  t := coalesce(e.to_state, '') in ('researcher','rising_star','pi');
  if t and not f and not exists (select 1 from council_member where user_id = u and removed_at is null)
     and exists (select 1 from app_user where id = u and active) then
    insert into council_member (user_id, added_by, add_reason) values (u, e.actor, left('身份变为 ' || coalesce(rank_label(e.to_state), e.to_state), 200)) returning id into v_id;
    perform emit_event('council_member', v_id, 'added', null, 'in', jsonb_build_object('user', u, 'via', 'rank'));
    perform notify_user_link(u, format('联席会议名单：身份变为 %s，你已加入联席会议名单，有表决权', rank_label(e.to_state)), '#/council', '查看联席会议');
  elsif f and not t then
    for v_id in select id from council_member where user_id = u and removed_at is null loop
      update council_member set removed_at = now(), removed_by = e.actor, remove_reason = left('身份变为 ' || coalesce(rank_label(e.to_state), e.to_state), 200) where id = v_id;
      perform emit_event('council_member', v_id, 'removed', 'in', null, jsonb_build_object('user', u, 'via', 'rank'));
      perform notify_user_link(u, format('联席会议名单：身份变为 %s，你已移出联席会议名单', rank_label(e.to_state)), '#/council', '查看联席会议');
    end loop;
  end if;
end $$;

-- ---------- 三、名单移出：不是负责人自己移出的，私信负责人 ----------
create or replace function s_on_member_removed(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; nm text; why text;
begin
  select * into p from project where id = e.obj_id;
  if p.id is null or p.owner_id is null or p.owner_id is not distinct from e.actor or p.owner_id::text = coalesce(e.data->>'user', '') then return; end if;
  if not exists (select 1 from app_user where id = p.owner_id and active) then return; end if;
  select name into nm from person where id = (e.data->>'person')::uuid;
  why := case when exists (select 1 from hr_exit x where x.person_id = (e.data->>'person')::uuid and x.state = 'approved') then '（离开中心）' else '' end;
  perform notify_user_link(p.owner_id, format('名单变动：%s 已移出%s「%s」的名单%s', coalesce(nm, '一位成员'), case when p.layer = 'paper' then '研究单元' else '课题' end, coalesce(p.name, p.code), why),
                           '#/project/' || p.id, '查看名单');
end $$;

-- ---------- 四、离开：合同提醒作废 ----------
create or replace function s_person_left_reminders(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare prior text := current_setting('app.uid', true);
begin
  if app_uid() is null and e.actor is not null then perform set_config('app.uid', e.actor::text, true); end if;
  update hr_work_item w set state = 'done' from hr_reminder r
   where r.person_id = e.obj_id and r.state = 'pending' and r.task_id is not null and w.task_id = r.task_id and w.state = 'open';
  update hr_reminder set state = 'cancelled', note = coalesce(note, '人员已离开，提醒作废') where person_id = e.obj_id and state = 'pending';
  perform set_config('app.uid', coalesce(prior, ''), true);
end $$;

-- ---------- 五、人事记录的出勤：只记签到 ----------
update hr_record set data = jsonb_set(data, '{status}', '"not_signed"'), revision = revision + 1
 where kind = 'attendance' and data->>'status' in ('leave','absent');
create or replace function trg_s_attendance_signin_only() returns trigger
language plpgsql as $$
begin
  if new.kind = 'attendance' and coalesce(new.data->>'status', '') not in ('present','not_signed','unknown') then
    raise exception '出勤以签到为准，只记已签到、未签到或待确认';
  end if;
  return new;
end $$;
drop trigger if exists s_attendance_signin_only on hr_record;
create trigger s_attendance_signin_only before insert or update of data, kind on hr_record
  for each row execute function trg_s_attendance_signin_only();

-- ---------- 六、嘉许撤回 ----------
create or replace function withdraw_praise(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare x praise;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into x from praise where id = p_id for update;
  if not found or x.from_user <> app_uid() then raise exception '只能撤回自己给出的嘉许' using errcode = '42501'; end if;
  if x.period_start <> token_period(app_today()) then raise exception '只能撤回本期给出的嘉许'; end if;
  delete from praise where id = p_id;
  perform emit_event('praise', p_id, 'withdrawn', x.virtue, null, jsonb_build_object('to_user', x.to_user, 'period_start', x.period_start));
end $$;
select expose('withdraw_praise(uuid)');

-- ---------- 七、个人信息链接私信本人 ----------
-- 链接由 worker 生成（库里只存哈希）；生成后 worker 带上原文调这里，核对哈希一致后私信本人
create or replace function hr_private_link_send(p_person uuid, p_token text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare p person; h text;
begin
  perform hr_private_context(p_person, null);
  if coalesce(p_token, '') !~ '^[a-f0-9]{64}$' then raise exception '无效链接'; end if;
  h := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not exists (select 1 from hr_personal_link where token_hash = h and person_id = p_person and not revoked and used_at is null and expires_at > now()) then
    raise exception '链接失效或已提交';
  end if;
  select * into p from person where id = p_person;
  if p.user_id is null or p.user_id = app_uid()
     or not exists (select 1 from app_user where id = p.user_id and active and coalesce(feishu_union_id, feishu_open_id) is not null) then
    return false;
  end if;
  perform notify_user_link(p.user_id, '请填写入职个人资料：人事为你生成了个人信息填写链接，七天内有效，提交后加密保存', '#/hr-personal/' || p_token, '填写资料');
  perform emit_event('person', p_person, 'personal_link_sent', null, null, jsonb_build_object('user_id', p.user_id));
  return true;
end $$;
select expose('hr_private_link_send(uuid, text)');

-- ---------- 八、结果信与时间信的正文：人事岗（招聘）或中心负责人确认后才发 ----------
create or replace view api.hr_mail_tpl as
  select k.key, k.label, k.sort, pp.value->>'subject' as subject, coalesce(pp.value->>'body', '') as body, coalesce(pp.value->>'draft', '') as draft,
         nullif(btrim(coalesce(pp.value->>'body', '')), '') is not null as enabled
  from (values ('hr_mail_tpl_decline', '婉拒信（人才库婉拒、候选人不录用）', 1), ('hr_mail_tpl_fail', '未通过信（面试未通过）', 2),
               ('hr_mail_tpl_schedule', '面试时间信（初面、二面排定后）', 3)) k(key, label, sort)
  left join path_param pp on pp.key = k.key
  where has_perm('recruit.manage') or has_perm('people.manage') or app_role() = 'director';
grant select on api.hr_mail_tpl to app_api;

create or replace function set_hr_mail_tpl(p_key text, p_subject text, p_body text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s text := btrim(coalesce(p_subject, '')); b text := btrim(coalesce(p_body, '')); old jsonb;
begin
  if app_role() is distinct from 'director' and not has_perm('recruit.manage') then raise exception '结果信和时间信的正文由人事岗（招聘）或中心负责人确认' using errcode = '42501'; end if;
  if p_key not in ('hr_mail_tpl_decline','hr_mail_tpl_fail','hr_mail_tpl_schedule') then raise exception '没有这种信'; end if;
  if s = '' or length(s) > 100 then raise exception '请填写标题，不超过 100 字'; end if;
  if length(b) > 5000 then raise exception '正文不得超过 5000 字'; end if;
  select value into old from path_param where key = p_key;
  insert into path_param (key, value) values (p_key, jsonb_build_object('subject', s, 'body', b, 'draft', coalesce(old->>'draft', '')))
  on conflict (key) do update set value = excluded.value;
  perform emit_event('rule_param', null, 'changed', old::text, (select value::text from path_param where key = p_key), jsonb_build_object('key', p_key));
end $$;
select expose('set_hr_mail_tpl(text, text, text)');

-- ---------- 九、学期考核改进目标未达成 ----------
create or replace function s_on_term_goals(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r term_review; nm text; twice boolean; u record;
begin
  if e.event <> 'goals_checked' or e.to_state <> 'unmet' then return; end if;
  select * into r from term_review where id = e.obj_id;
  if r.id is null then return; end if;
  select name into nm from person where id = r.person_id;
  select coalesce(p.conclusion = 'improve' and p.goals_met = false, false) into twice
    from term_review p where p.person_id = r.person_id and p.id <> r.id and p.created_at < r.created_at order by p.created_at desc limit 1;
  twice := coalesce(twice, false);
  perform notify_perm('budget.evaluate', format('学期考核：%s 在 %s 学期考核中的改进目标未达成%s', nm, r.term,
    case when twice then '。已连续两次需改进且未达成，按章程可以提议建议退组，已列入你的待办' else '，下学期考核时一并参考' end));
  if twice then
    for u in select a.id from app_user a where a.active and council_voter(a.id) and a.id <> r.user_id and not user_perm(a.id, 'budget.evaluate') loop
      perform notify_user_link(u.id, format('学期考核：%s 已连续两次需改进且未达成改进目标。按章程，有表决权的成员可以提议建议退组（须附议、三分之二同意）', nm), '#/council', '查看联席会议');
    end loop;
  end if;
end $$;

create or replace view todo_src_s_term_goals as
  select a.id as user_id, 's_term_goals_twice'::text as kind, 'term_review'::text as obj_kind, r.id as obj_id,
         left(format('学期考核：%s 连续两次需改进且未达成，是否提议建议退组', p.name), 200) as title,
         '#/council'::text as link, r.goals_at as since, null::date as due
  from term_review r
  join person p on p.id = r.person_id and p.status in ('active','offroll')
  join lateral (select q.conclusion, q.goals_met from term_review q where q.person_id = r.person_id and q.id <> r.id and q.created_at < r.created_at
                order by q.created_at desc limit 1) prev on prev.conclusion = 'improve' and prev.goals_met = false
  cross join app_user a
  where r.conclusion = 'improve' and r.status = 'done' and r.goals_met = false
    and not exists (select 1 from term_review n where n.person_id = r.person_id and n.created_at > r.created_at)
    and not exists (select 1 from motion m where m.ref_kind = 'removal' and m.ref_id = r.person_id and m.created_at >= r.goals_at)
    and a.active and user_perm(a.id, 'budget.evaluate') and a.id <> r.user_id;

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('s_term_goals_twice', '考核待议', 'warn', '查看', 70, '连续两次未达成改进目标、待议是否建议退组 {n} 人')
on conflict (kind) do nothing;

-- ---------- 事件订阅 ----------
insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'confirmed', 's_on_person_confirmed', 's：人事确认在岗或并入已有档案 → 私信本人、没有入职办理的发起一条'),
  ('person', 'rank_changed', 's_council_on_rank', 's：身份变化 → 联席会议名单（参数 council_roster_follows_rank 开着时）'),
  ('person', 'left', 's_person_left_reminders', 's：离开 → 未到期的合同提醒作废，已派的办结'),
  ('unit', 'member_removed', 's_on_member_removed', 's：名单移出 → 不是负责人自己移出的私信负责人'),
  ('topic', 'member_removed', 's_on_member_removed', 's：名单移出 → 不是负责人自己移出的私信负责人'),
  ('term_review', 'goals_checked', 's_on_term_goals', 's：改进目标未达成 → 主持人私信；连续两次的私信有表决权的成员并进主持人待办')
on conflict (obj_kind, event, handler) do nothing;

select rebuild_my_todo();
