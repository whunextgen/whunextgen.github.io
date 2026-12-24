-- 0723 入职和离开（2026-12-23 定）
--   一、确认入职（confirm_onboard，people.manage）：待入职 → 在岗，记加入日期和身份，之后才发 Aldine 邀请、网站条目和「安排到研究单元」的任务。没来入职的用 drop_onboard。
--       入职清单（hr_onboarding）办到哪一步和是否在岗分开：清单没办完也可以先确认入职。
--   二、离开：本人提出（request_leave）→ 秘书登记（register_leave，hr.manage）→ 中心负责人在「决定」里确认。本人自己提出的不需要 1v1；其余情形和建议退组一样，先谈 1v1。
--       同意后日期已到的当场离开；日期在以后的，到日子由定时程序办（leave_tick），办不成的写明原因、留给经办人。
--   三、hr_exit 留作离开记录，hr_handover 是交接清单；每次离开都有一条记录，交接全部办完自动办结。不再请老师审批离开。
--   四、已有的离职单：人已离开的，草稿和待批的就地办结并注明；人还在岗的，草稿保留为待办，待老师批的、老师已批但还没离开的，都改成待中心负责人确认。
--   五、上线时不发消息、不改任何人的在岗状态。
-- 指南：已同步（「人员」「离开」两节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0723：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、入职 ----------
create function confirm_onboard(p_person uuid, p_joined date default null, p_offroll boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare p person; c candidate; u project; dir uuid; tid uuid; oid uuid; d date := coalesce(p_joined, app_today()); back boolean; uname text; prior_left date;
begin
  perform need_perm('people.manage');
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status <> 'onboarding' then raise exception '「%」现在是「%」，不用确认入职', p.name, status_label('person', p.status); end if;
  if d > app_today() then raise exception '入职日期不能在以后，到岗当天再确认'; end if;
  back := exists (select 1 from status_change where obj_kind = 'person' and obj_id = p.id and from_status = 'left' and to_status = 'onboarding');
  update person set joined_on = d where id = p.id;
  perform person_move(p.id, case when coalesce(p_offroll, false) then 'offroll' else 'active' end, 'onboard');
  select * into c from candidate where id = p.candidate_id;
  insert into rank_change (person_id, from_rank, to_rank, basis, decided_by, pay_checked_at, pay_checked_by)
  values (p.id, coalesce(p.rank, 'intern'), coalesce(p.rank, 'intern'), left(case when back then '再次加入中心' else '加入中心' end || coalesce(format('（加入申请第 %s 号）', c.join_seq), ''), 300), app_uid(), now(), app_uid());
  select id into oid from hr_onboarding where person_id = p.id;
  -- 拟加入的研究单元：中心负责人收到任务
  select id into dir from app_user where active and role = 'director' order by created_at limit 1;
  if c.unit_id is not null and dir is not null then
    select * into u from project where id = c.unit_id; uname := coalesce(u.name, u.code);
    insert into task (title, detail, assignee, created_by)
    values (left(format('新成员 %s：安排到研究单元', p.name), 80),
      format(E'%s（%s）已入职，拟加入研究单元「%s」。请在「人员」里打开这个人，定去哪个研究单元，也可以安排到别的研究单元；安排好后这条任务自动办结。\n#/people/%s/units', p.name, admission_kind_label(c.join_kind), uname, p.id), dir, coalesce(app_uid(), dir)) returning id into tid;
    update candidate set unit_task_id = tid where id = c.id;
    perform notify_user_link(dir, format('新成员 %s（%s）已入职，拟加入研究单元「%s」：请安排到研究单元', p.name, admission_kind_label(c.join_kind), uname), '#/tasks/' || tid, '查看任务') where dir is distinct from app_uid();
  end if;
  perform person_ext_queue(p.id, 'aldine', 'invite', jsonb_strip_nulls(jsonb_build_object('unit_id', c.unit_id)));
  perform person_ext_queue(p.id, 'website', 'add', jsonb_build_object('rank', coalesce(p.rank, 'intern'), 'kind', p.kind));
  if back then perform emit_event('person', p.id, 'returned', 'left', 'active', jsonb_build_object('user_id', p.user_id, 'name', p.name)); end if;
  perform emit_event('person', p.id, 'joined', 'onboarding', case when coalesce(p_offroll, false) then 'offroll' else 'active' end,
    jsonb_strip_nulls(jsonb_build_object('admission_id', c.id, 'kind', p.kind, 'unit_id', c.unit_id, 'onboarding_id', oid, 'unit_task_id', tid)));
end $$;

create function drop_onboard(p_person uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare p person; r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform need_perm('people.manage');
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status <> 'onboarding' then raise exception '「%」现在是「%」，这里只登记没有来入职的', p.name, status_label('person', p.status); end if;
  if r is null then raise exception '请写明没有来入职的原因'; end if;
  perform person_leave(p.id, app_today(), '没有来入职：' || r, 'direct');
end $$;

-- 登录时按飞书编号或申请邮箱找待入职的档案（没有面试、直接录用的也认申请人的邮箱）
select pg_temp.fn_sub('login_feishu(text,text,text,text)', 'from hr_onboarding x join hr_application a on a.id = x.application_id join person p on p.id = x.person_id', 'from hr_onboarding x join person p on p.id = x.person_id left join hr_application a on a.id = x.application_id left join candidate c on c.id = p.candidate_id');
select pg_temp.fn_sub('login_feishu(text,text,text,text)', 'p.status = ''active''', 'p.status in (''onboarding'', ''active'', ''offroll'')');
select pg_temp.fn_sub('login_feishu(text,text,text,text)', 'lower(btrim(a.email)) = em', 'em in (lower(btrim(a.email)), lower(btrim(c.email)))');

-- ---------- 二、离开记录 ----------
alter table hr_exit alter column approver_id drop not null;
alter table hr_exit add column run_note text, add column done_note text;
comment on table hr_exit is '离开记录：草稿=本人提出、待秘书登记；pending=待中心负责人确认；approved=已同意（到日子离开）或已离开、交接未完；completed=办结。人是否离开看 person.status';
comment on column hr_exit.approver_id is '旧：原来审批离开的老师，不再写';
comment on table hr_handover is '离开的交接清单，挂在离开记录上';

-- 谁来登记离开
create function leave_clerk() returns uuid language sql stable security definer set search_path = public as $$
  -- 指定了默认经办人的用他；没指定的先找秘书，没有才落到中心负责人
  select coalesce((select u.id from app_user u where u.active and user_perm(u.id, 'hr.manage')
      order by (u.id::text = hr_param('hr_default_handler') #>> '{}') desc nulls last, (u.role = 'director'),
        (select count(*) from hr_work_item w where w.assignee_id = u.id and w.state = 'open'), u.created_at, u.id limit 1),
    (select id from app_user where active and role = 'director' order by created_at limit 1)) $$;

-- 本人提出离开
create function request_leave(p_on date, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare p person; r text := nullif(btrim(coalesce(p_reason, '')), ''); own uuid := leave_clerk(); xid uuid;
begin
  select * into p from person where user_id = app_uid() and status in ('active','offroll') for update;
  if not found then raise exception '没有找到你的在岗档案' using errcode = '42501'; end if;
  if p_on is null then raise exception '请填写打算离开的日期'; end if;
  if p_on < app_today() then raise exception '离开日期不能早于今天'; end if;
  if r is null or length(r) > 500 then raise exception '请写明离开的原因，不超过 500 个字'; end if;
  if exists (select 1 from hr_exit where person_id = p.id and state in ('draft','pending','approved')) then raise exception '已有一份办理中的离开记录'; end if;
  insert into hr_exit (person_id, owner_id, kind, effective_on, public_note, state, via) values (p.id, coalesce(own, app_uid()), 'voluntary', p_on, r, 'draft', 'leave') returning id into xid;
  if own is not null then perform hr_task(own, 'exit', xid, '登记本人提出的离开'); end if;
  insert into hr_event (object_kind, object_id, actor_id, action) values ('exit', xid, app_uid(), 'request');
  return xid;
end $$;

-- 秘书登记离开，送中心负责人确认。本人提出的不需要 1v1；其余的先谈 1v1
create function register_leave(p_person uuid, p_on date, p_kind text, p_reason text, p_internal text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare p person; x hr_exit; r text := nullif(btrim(coalesce(p_reason, '')), ''); vol boolean := p_kind = 'voluntary';
begin
  perform need_perm('hr.manage');
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status not in ('active','offroll') then raise exception '「%」现在是「%」，不能登记离开', p.name, status_label('person', p.status); end if;
  if p.rank = 'director' then raise exception '中心负责人不在这里办离开'; end if;
  if p_kind is null or p_kind not in ('voluntary','dismissal','other') then raise exception '请选择离开的情形：本人提出（voluntary）、退组（dismissal）或其他（other）'; end if;
  if p_on is null then raise exception '请填写离开日期'; end if;
  if p.joined_on is not null and p_on < p.joined_on then raise exception '离开日期不得早于加入日期'; end if;
  if r is null or length(r) > 500 then raise exception '请写明离开的原因，不超过 500 个字'; end if;
  if exists (select 1 from center_decision where kind = 'removal' and ref_id = p.id and status = 'open') then raise exception '「%」的离开已在等中心负责人决定', p.name; end if;
  select * into x from hr_exit where person_id = p.id and state in ('draft','pending','approved') order by created_at desc limit 1 for update;
  if x.state = 'approved' then raise exception '「%」的离开已经同意，不用再登记', p.name; end if;
  if x.id is null then
    insert into hr_exit (person_id, owner_id, kind, effective_on, public_note, internal_note, state, via) values (p.id, app_uid(), p_kind, p_on, r, nullif(btrim(coalesce(p_internal, '')), ''), 'pending', 'leave') returning * into x;
  else
    update hr_exit set kind = p_kind, effective_on = p_on, public_note = r, internal_note = coalesce(nullif(btrim(coalesce(p_internal, '')), ''), internal_note), owner_id = app_uid(), state = 'pending', via = 'leave', revision = revision + 1 where id = x.id returning * into x;
    update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = x.id and state = 'open' and handover_id is null;
  end if;
  perform center_submit('removal', p.id, null, format(case when vol then '确认离开：%s' else '建议 %s 退组' end, p.name),
    format(E'%s（%s）\n情形：%s\n离开日期：%s\n登记人：%s\n\n原因：\n%s%s', p.name, rank_label(p.rank), case p_kind when 'voluntary' then '本人提出' when 'dismissal' then '退组' else '其他' end, to_char(p_on, 'YYYY-MM-DD'),
      (select name from app_user where id = app_uid()), r, case when vol then '' else E'\n\n中心负责人和本人谈过一次 1v1 后才能同意。' end), app_uid(), case when vol then 'voluntary' end);
  insert into hr_event (object_kind, object_id, actor_id, action) values ('exit', x.id, app_uid(), 'submit');
  perform emit_event('hr_exit', x.id, 'submitted', null, 'pending', jsonb_build_object('person_id', p.id, 'via', 'leave', 'kind', p_kind));
  return x.id;
end $$;

-- 交接全部办完、人也离开了，离开记录办结
create function leave_finish(p_exit uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare x hr_exit;
begin
  select * into x from hr_exit where id = p_exit for update;
  if not found or x.state <> 'approved' or not exists (select 1 from person where id = x.person_id and status = 'left') or exists (select 1 from hr_handover where exit_id = x.id and not done) then return false; end if;
  update hr_exit set state = 'completed', revision = revision + 1, done_note = coalesce(done_note, '交接已全部办完') where id = x.id;
  update hr_reminder set state = 'cancelled' where person_id = x.person_id and state = 'pending';
  update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = x.id and state = 'open' and handover_id is null;
  return true;
end $$;
create function trg_leave_finish() returns trigger language plpgsql security definer set search_path = public as $$ begin perform leave_finish(new.exit_id); return null; end $$;
create trigger zz_leave_finish after update of done on hr_handover for each row when (new.done and not old.done) execute function trg_leave_finish();

-- 离开时没办完的入职清单一起关掉，不当成要交接的事
select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '  perform set_config(''app.leave_ctx'', jsonb_build_object(', '  update hr_work_item w set state = ''done'' from hr_onboarding o where o.person_id = p.id and w.object_kind = ''onboarding'' and w.object_id = o.id and w.state = ''open'';
  update hr_onboarding set completed_at = now(), revision = revision + 1 where person_id = p.id and completed_at is null;
  perform set_config(''app.leave_ctx'', jsonb_build_object(');

-- 本人的入职任务不是要交接的事
select pg_temp.fn_sub('hr_exit_prefill(uuid)', 'where o.person_id = x.person_id', 'where o.person_id = x.person_id
    and not (o.obj_kind = ''task'' and exists (select 1 from hr_work_item w join hr_onboarding b on b.id = w.object_id where w.object_kind = ''onboarding'' and b.person_id = x.person_id and w.task_id = o.obj_id))');

-- 决定的类别名：本人提出的离开也走这一类
select pg_temp.fn_sub('center_kind_label(text)', 'when ''removal'' then ''建议退组''', 'when ''removal'' then ''离开''');

-- 内部：按离开记录办离开
create function leave_run(p_exit uuid) returns void language plpgsql security definer set search_path = public as $$
declare x hr_exit; p person;
begin
  select * into x from hr_exit where id = p_exit for update;
  if not found or x.state <> 'approved' then raise exception '这份离开还没有同意'; end if;
  if x.effective_on > app_today() then raise exception '还没到离开日期（%）', to_char(x.effective_on, 'YYYY-MM-DD'); end if;
  select * into p from person where id = x.person_id for update;
  if p.status <> 'left' then
    if exists (select 1 from project_member m where m.user_id = p.user_id and m.left_on is null and member_holding(m.project_id, p.user_id) > 0) then raise exception '项目接口额度尚未收回，请负责人先办理回收'; end if;
    perform person_leave(p.id, x.effective_on, x.public_note, 'hr_exit');
    -- 人已离开，还在等决定的退组建议和学期考核不用再决定
    update center_decision d set status = 'withdrawn', note = '人已离开，不用再决定', decided_by = app_uid(), decided_at = now()
      where d.status = 'open' and (d.kind = 'removal' and d.ref_id = p.id or d.kind = 'term_review' and exists (select 1 from term_review r where r.id = d.ref_id and r.person_id = p.id));
    update term_review set status = 'done', decided_note = '人已离开' where person_id = p.id and status in ('voting', 'leave_pending');
    update project_member set left_on = x.effective_on, removed_by = app_uid() where person_id = p.id and left_on is null;
  end if;
  update hr_exit set run_note = null where id = x.id and run_note is not null;
  insert into hr_event (object_kind, object_id, actor_id, action) values ('exit', x.id, coalesce(app_uid(), x.owner_id), 'person_exit_applied');
  if not leave_finish(x.id) then perform hr_task(x.owner_id, 'exit', x.id, '为离开人员的交接事项指定接手人'); end if;
end $$;

-- 中心负责人对「退组、确认离开」的决定落到离开记录上。由 decide_center 调用
create function leave_decided(p_person uuid, p_accept boolean, p_note text) returns text language plpgsql security definer set search_path = public as $$
declare x hr_exit; p person;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into p from person where id = p_person for update;
  select * into x from hr_exit where person_id = p_person and state = 'pending' order by created_at desc limit 1 for update;
  if not found then
    if p_accept then perform person_leave(p_person, app_today(), '中心负责人决定退组', 'director_removal'); return '人员档案记为已离开'; end if;
    return null;
  end if;
  update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = x.id and state = 'open' and handover_id is null;
  if not p_accept then
    update hr_exit set state = 'rejected', revision = revision + 1, done_note = left('中心负责人未同意：' || coalesce(p_note, ''), 500) where id = x.id;
    return null;
  end if;
  update hr_exit set state = 'approved', revision = revision + 1 where id = x.id;
  if x.effective_on <= app_today() then perform leave_run(x.id); return '人员档案记为已离开'; end if;
  return format('到 %s 自动办理离开', to_char(x.effective_on, 'YYYY-MM-DD'));
end $$;
create or replace function center_talk_person(d center_decision) returns uuid language sql stable security definer set search_path = public as $$
  select case d.kind when 'removal' then case when d.ref_code = 'voluntary' then null else d.ref_id end when 'term_review' then (select r.person_id from term_review r where r.id = d.ref_id and r.conclusion = 'leave') end $$;
select pg_temp.fn_sub('decide_center(uuid,boolean,text)', 'perform person_leave(pr.id, app_today(), ''中心负责人决定退组'', ''director_removal''); end if;', 'end if;
    what := leave_decided(pr.id, p_accept, nt);
    perform notify_user(d.proposer_id, format(''%s：中心负责人%s%s%s'', d.title, case when p_accept then ''已同意'' else ''未同意'' end, coalesce(''，'' || what, ''''), coalesce(''。说明：'' || nt, ''''))) where d.proposer_id is distinct from app_uid();');
select pg_temp.fn_sub('decide_center(uuid,boolean,text)', 'format(''中心负责人决定：%s 的退组建议%s%s'', pr.name, case when p_accept then ''予以采纳，人员档案记为已离开'' else ''不予采纳'' end', 'format(case when d.ref_code = ''voluntary'' then ''中心负责人决定：%s 的离开%s%s'' else ''中心负责人决定：%s 的退组建议%s%s'' end, pr.name, case when d.ref_code = ''voluntary'' then case when p_accept then ''已同意，'' || what else ''未同意'' end when p_accept then ''予以采纳，'' || what else ''不予采纳'' end');

-- 到日子的离开
create function leave_tick() returns int language plpgsql security definer set search_path = public as $$
declare x hr_exit; n int := 0; msg text; prior text := coalesce(current_setting('app.uid', true), '');
begin
  if app_uid() is not null then raise exception '仅服务身份可以执行'; end if;
  for x in select e.* from hr_exit e join person p on p.id = e.person_id where e.state = 'approved' and e.via = 'leave' and e.effective_on <= app_today() and p.status <> 'left' order by e.effective_on, e.id loop
    msg := null;
    perform set_config('app.uid', coalesce((select d.decided_by from center_decision d where d.kind = 'removal' and d.ref_id = x.person_id and d.status = 'approved' order by d.decided_at desc limit 1), x.owner_id)::text, true);
    perform set_config('app.role_cache', '', true);
    begin perform leave_run(x.id); n := n + 1; exception when others then msg := left(sqlerrm, 300); end;
    if msg is not null and msg is distinct from x.run_note then
      update hr_exit set run_note = msg where id = x.id;
      perform hr_task(x.owner_id, 'exit', x.id, '离开日期已到，没有办成，请核对后办理');
    end if;
    perform set_config('app.uid', prior, true); perform set_config('app.role_cache', '', true);
  end loop;
  return n;
end $$;
select pg_temp.fn_sub('hr_process_due()', ' perform hr_attachment_purge();', ' perform hr_attachment_purge();
 perform leave_tick();');

-- 每次离开都有一条记录；没有要交接的当场办结
select pg_temp.fn_sub('leave_h_handover(object_event)', '  nm := p.name;', '  if not found then return; end if;
  nm := p.name;');
select pg_temp.fn_sub('leave_h_handover(object_event)', 'if coalesce(e.data->>''via'', '''') <> ''hr_exit'' and exists (select 1 from v_owned_by o where o.person_id = p.id) then', 'if coalesce(e.data->>''via'', '''') <> ''hr_exit'' then');
select pg_temp.fn_sub('leave_h_handover(object_event)', 'values (p.id, own, coalesce(e.actor, own), ''other'', d,', 'values (p.id, own, null, case when e.data->>''via'' in (''term_review'', ''council_removal'', ''director_removal'') then ''dismissal'' else ''other'' end, d,');
select pg_temp.fn_sub('leave_h_handover(object_event)', 'if exists (select 1 from app_user where id = own and active) then perform hr_task', 'if exists (select 1 from v_owned_by o where o.person_id = p.id) and exists (select 1 from app_user where id = own and active) then perform hr_task');
select pg_temp.fn_sub('leave_h_handover(object_event)', '      n := hr_exit_prefill(x.id);', '      update hr_exit set state = ''approved'', revision = revision + 1 where id = x.id and state <> ''approved'';
      n := hr_exit_prefill(x.id);
      perform leave_finish(x.id);');

-- ---------- 三、旧入口 ----------
create or replace function hr_execute_person_exit(p_id uuid, p_revision int) returns uuid language plpgsql security definer set search_path = public as $$
declare x hr_exit;
begin
  perform need_perm('hr.manage'); perform need_perm('people.manage');
  select * into x from hr_exit where id = p_id for update;
  if x.id is null or x.revision is distinct from p_revision then raise exception '离开记录不存在或版本已变化，请刷新'; end if;
  if exists (select 1 from person where id = x.person_id and user_id = app_uid()) then raise exception '不得将本人登记为已离开'; end if;
  perform leave_run(p_id);
  return p_id;
end $$;
select pg_temp.fn_sub('hr_cancel_exit(uuid,integer,text)', '  if n is null then raise exception ''请写明撤销原因''; end if;', '  if n is null then raise exception ''请写明撤销原因''; end if;
  if x.state = ''approved'' and exists (select 1 from person where id = x.person_id and status = ''left'') then raise exception ''人已离开，这份记录不能撤销；要恢复请用 restore_person''; end if;
  if x.state = ''pending'' then perform center_close(''removal'', x.person_id, null, ''withdrawn'', ''离开登记已撤销：'' || n); end if;');
-- hr_action('exit', …)：建单、送审、核验转到新的函数
-- 登记以后就可以列交接事项，不必等到同意
select pg_temp.fn_sub('hr_action_v4(text,uuid,text,jsonb,integer)', 'if x.id is null or x.state <> ''approved'' then raise exception ''老师批准后才能登记交接''; end if;', 'if x.id is null or x.state not in (''pending'', ''approved'') then raise exception ''登记离开以后、办结之前才能登记交接''; end if;');
create function hr_exit_action(p_id uuid, p_action text, d jsonb, p_revision int) returns uuid language plpgsql security definer set search_path = public as $$
declare x hr_exit;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_action = 'create' then
    if has_perm('hr.manage') then return register_leave((d->>'person_id')::uuid, (d->>'effective_on')::date, d->>'kind', d->>'public_note', d->>'internal_note'); end if;
    if not exists (select 1 from person where id = (d->>'person_id')::uuid and user_id = app_uid()) then raise exception '只能为本人提出离开' using errcode = '42501'; end if;
    return request_leave((d->>'effective_on')::date, d->>'public_note');
  end if;
  select * into x from hr_exit where id = p_id for update;
  if x.id is null or x.revision is distinct from p_revision then raise exception '离开记录不存在或版本已变化，请刷新'; end if;
  if p_action = 'submit' then
    if x.state <> 'draft' then raise exception '这份离开已经登记过了'; end if;
    return register_leave(x.person_id, x.effective_on, x.kind, x.public_note, x.internal_note);
  elsif p_action = 'verify' then
    perform need_perm('hr.manage');
    if x.state = 'completed' or leave_finish(p_id) then return p_id; end if;
    raise exception '交接还没有全部办完，或人还没有离开';
  end if;
  raise exception '不支持的离开操作';
end $$;
select pg_temp.fn_sub('hr_action(text,uuid,text,jsonb,integer)', 'then return hr_cancel_exit(p_id,p_revision,p_payload->>''note''); end if;', 'then return hr_cancel_exit(p_id,p_revision,p_payload->>''note''); end if;
 if p_kind=''exit'' then return hr_exit_action(p_id,p_action,coalesce(p_payload,''{}''),p_revision); end if;');
select pg_temp.fn_sub('hr_action_v2(text,uuid,text,jsonb,integer)', 'elsif ap.object_kind=''exit'' and ap.state=''approved'' then', 'elsif false then');
select pg_temp.fn_sub('hr_action_v1(text,uuid,text,jsonb,integer)', '  elsif ap.object_kind=''exit'' then', '  elsif ap.object_kind=''exit'' then
   raise exception ''离开由中心负责人在「首页 › 决定」里确认，不再由老师审批'';');
delete from event_rule where handler = 's_exit_record_decided';
drop trigger zz_s_exit_record_decided on hr_approval;
drop function trg_s_exit_record_decided(); drop function s_exit_record_decided(object_event);

-- 主线第二次逾期的 Intern：登记离开，送中心负责人（先谈 1v1），不再送老师审批
do $$
declare d text := pg_get_functiondef('dtask_late_take(uuid)'::regprocedure); a int; b int;
begin
  a := position('    select u into ap from unnest(heads) u where hr_teacher(u)' in d); b := position('      perform notify_user_link(own, format(''离开登记通知' in d);
  if a = 0 or b < a then raise exception '0723：dtask_late_take 找不到登记离开的一段'; end if;
  d := left(d, a - 1) || '    ap := boss;
    if ap is not null then
      select u.id into own from app_user u where u.active and u.id <> it.user_id and user_perm(u.id, ''hr.manage'') order by (u.id = leave_clerk()) desc, u.created_at, u.id limit 1;
      own := coalesce(own, ap);
      insert into hr_exit (person_id, owner_id, kind, effective_on, public_note, state, via)
      values (pr.id, own, ''dismissal'', app_today(), left(format(''本学期第%s次逾期（%s），按培养路径第二十四条办理离开'', cn_ord(k), titles), 300), ''pending'', ''leave'') returning id into xid;
      if not exists (select 1 from center_decision where kind = ''removal'' and ref_id = pr.id and status = ''open'') then
        perform center_submit(''removal'', pr.id, null, format(''建议 %s 退组'', nm), format(E''%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条办理离开。\n\n中心负责人和本人谈过一次 1v1 后才能同意，同意即办理离开。'', nm, dtask_term_label(tm), cn_ord(k), titles), own);
      end if;
      perform emit_event(''hr_exit'', xid, ''submitted'', null, ''pending'', jsonb_build_object(''person_id'', pr.id, ''via'', ''leave'', ''dtask_item'', p_item));
' || substr(d, b);
  d := replace(d, '离开登记已由正则送审批，批准后办理离开、指定交接事项的接手人。', '离开已由正则登记，等中心负责人和本人谈过 1v1 后决定。');
  d := replace(d, '正则未找到可审批的老师，请在「人员档案」办理离开。', '没有可以决定的中心负责人账号，请在「人员」里登记离开。');
  d := replace(d, '离开登记经审批后办理；已登记的成果、属性照旧保留。', '中心负责人和你谈过一次 1v1 后决定；已登记的成果、属性照旧保留。');
  d := replace(d, '，正则未找到可审批的老师，已请维护人员的人在「人员档案」办理', '，已请管人员的人在「人员」里办理');
  d := replace(d, 'approver_id = h and state = ''pending'') then ''，离开登记已送您审批（「人事 › 离职登记」）''', 'state = ''pending'') and h = boss then ''，已列入「首页 › 决定」，先和本人谈一次 1v1''');
  execute d;
end $$;

-- ---------- 四、并已有的离职单 ----------
create function people_merge_exits() returns jsonb language plpgsql security definer set search_path = public as $$
declare x hr_exit; p person; n_done int := 0; n_center int := 0; st text;
begin
  for x in select e.* from hr_exit e where (e.state in ('draft', 'pending') or e.state = 'approved' and exists (select 1 from person y where y.id = e.person_id and y.status in ('active', 'offroll'))) and e.via is distinct from 'leave' order by e.created_at, e.id loop
    select * into p from person where id = x.person_id;
    if p.status = 'left' then
      st := case when exists (select 1 from hr_handover where exit_id = x.id and not done) then 'approved' else 'completed' end;
      insert into people_merge_log (tab, obj_id, was, now_, note) values ('hr_exit', x.id, x.state, st, '人已离开，就地办结');
      update hr_exit set state = st, revision = revision + 1, effective_on = coalesce(p.left_on, effective_on), done_note = format('原来停在%s，人已于 %s 离开，2026-12-23 改版时就地办结', case x.state when 'draft' then '草稿' else '待审批' end, coalesce(to_char(p.left_on, 'YYYY-MM-DD'), '此前')) where id = x.id;
      n_done := n_done + 1;
    elsif x.state in ('pending', 'approved') and p.status in ('active', 'offroll') then
      insert into people_merge_log (tab, obj_id, was, now_, note) values ('hr_exit', x.id, x.state, 'pending', '离开改由中心负责人确认');
      update hr_exit set via = 'leave', state = 'pending' where id = x.id;
      if not exists (select 1 from center_decision where kind = 'removal' and ref_id = p.id and status = 'open') then
        insert into center_decision (kind, ref_id, ref_code, title, body, proposer_id)
        values ('removal', p.id, case when x.kind = 'voluntary' then 'voluntary' end, format(case when x.kind = 'voluntary' then '确认离开：%s' else '建议 %s 退组' end, p.name),
          format(E'%s（%s）\n离开日期：%s\n登记人：%s\n\n原因：\n%s', p.name, coalesce(rank_label(p.rank), '—'), to_char(x.effective_on, 'YYYY-MM-DD'), (select name from app_user where id = x.owner_id), x.public_note), x.owner_id);
      end if;
      n_center := n_center + 1;
    elsif x.state = 'draft' and p.status in ('active', 'offroll') then
      update hr_exit set via = 'leave' where id = x.id;  -- 还是待办，等秘书登记
      continue;
    else continue; end if;
    update hr_approval set state = 'cancelled', note = left(coalesce(note || '；', '') || '离开改由中心负责人确认', 500), revision = revision + 1, decided_at = now() where object_kind = 'exit' and object_id = x.id and state = 'pending';
    update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = x.id and state = 'open' and handover_id is null;
  end loop;
  return jsonb_build_object('done', n_done, 'center', n_center);
end $$;
comment on function people_merge_exits() is '内部：并已有的离职单，可以重复执行';
-- 待办的触发器要开着：关待办时它把对应的任务一起关掉（不发消息）
select people_merge_exits();

-- 离开只能走登记和决定：person_leave 只留给上面的函数用；名册导入里写「已离开」的，中心负责人导入的当场办，别人导入的转成登记离开
do $$ declare x text; begin foreach x in array array['public', 'app_api', 'anon', 'authenticated'] loop if x = 'public' or exists (select 1 from pg_roles where rolname = x) then execute format('revoke all on function person_leave(uuid,date,text,text) from %s', case x when 'public' then x else quote_ident(x) end); end if; end loop; end $$;
select pg_temp.fn_sub('hr_roster_apply(text,jsonb,text)', $x$      perform person_leave(pid, case when item ? 'left_on' then nullif(item->>'left_on', '')::date end, format('名册导入（%s）', p_source), 'roster');$x$,
$x$      if app_role() is distinct from 'director' and cur in ('active', 'offroll') then
        perform register_leave(pid, coalesce(case when item ? 'left_on' then nullif(item->>'left_on', '')::date end, app_today()), 'other', format('名册导入（%s）写明已离开', p_source));
      else
        perform person_leave(pid, case when item ? 'left_on' then nullif(item->>'left_on', '')::date end, format('名册导入（%s）', p_source), 'roster');
      end if;$x$);

select expose('confirm_onboard(uuid,date,boolean)', 'drop_onboard(uuid,text)', 'request_leave(date,text)', 'register_leave(uuid,date,text,text,text)');
insert into rbac_fn (fn, perm) values ('confirm_onboard', 'people.manage'), ('drop_onboard', 'people.manage'), ('register_leave', 'hr.manage') on conflict do nothing;
