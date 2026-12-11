-- 0380 联动修复 · 会议线（d）之一：联席会议决议的执行人、撤回、会上表决通报、中心负责人待决定
--   一、决议生效即有执行人和期限：普通决议（不挂申请的主议题）生效时，默认由提案人执行，期限为生效日起 motion_exec_days 天；
--       建一条任务进执行人的待办，与财务人事会议的交办事项（finmeet_assign）一样。秘书岗或中心负责人可改执行人和期限（assign_motion_executor）。
--       执行人在任务里更新进度、办结、被撤销，都记成一条决议执行进度（motion_progress），会上「决议执行汇报」照此列出。
--       会前提醒填执行进度时，除秘书岗外也私信各决议的执行人。
--   二、议题状态一变就写事件（motion.*）；撤回只走 motion_withdraw 一个函数：写 motion.withdrawn 事件，由事件规则通知提案人和附议人。
--       原来七处直接改状态的（提案人撤回、申请撤回、录入会外表决、研究单元申请退回、特批定档、录入会外评定、恢复登记双周表）都改为调用它；
--       研究单元申请退回时，正在表决的议题不再一并撤下，改为报错；撤回身份考核申请时，挂着的议题一并撤回（正在表决的报错）。
--   三、会上表决的结果、生效、否决，与在线表决一样在联席会议群通报。
--   四、待中心负责人决定的（接收、退组、免去助理岗位、学期考核退组建议）进中心负责人的待办（todo_src_d_director_decide）；
--       待附议、待投票的议题进有表决权成员的待办。

insert into path_param (key, value) values ('motion_exec_days', to_jsonb(14)) on conflict (key) do nothing;

alter table motion add column if not exists executor_id uuid references app_user(id);
alter table motion add column if not exists exec_due date;
alter table motion add column if not exists exec_task uuid references task(id) on delete set null;
create index if not exists motion_exec_task on motion (exec_task) where exec_task is not null;

-- 私信：办事人发的用办事人的名义，定时任务里发的用正则的名义
create or replace function d_notify(p_user uuid, p_text text, p_url text default null, p_btn text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  if app_uid() is null then perform notify_sys_link(p_user, p_text, p_url, p_btn); else perform notify_user_link(p_user, p_text, p_url, p_btn); end if;
end $$;
revoke execute on function d_notify(uuid, text, text, text) from public;

create or replace function d_param_num(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric end from path_param where key = p_key), p_default)
$$;
revoke execute on function d_param_num(text, numeric) from public;

-- ---------- 议题状态一变就写事件 ----------
create or replace function trg_motion_event() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform emit_event('motion', new.id, 'created', null, new.status, jsonb_build_object('ref_kind', new.ref_kind, 'mtype', new.mtype));
    return null;
  end if;
  -- 撤回由 motion_withdraw 写事件
  if new.status is distinct from old.status and new.status <> 'withdrawn' then
    perform emit_event('motion', new.id,
      case new.status when 'seconded' then case when old.status = 'proposed' then 'seconded' else 'requeued' end
                      when 'voting' then 'vote_opened' when 'effective' then 'took_effect' else new.status end,
      old.status, new.status, jsonb_build_object('ref_kind', new.ref_kind, 'mtype', new.mtype, 'online', new.online));
  end if;
  return null;
end $$;
-- 名字以 a_ 开头：同一行上的 AFTER 触发器按名字先后执行，生效事件（指定执行人）先于联席会议群的通报
drop trigger if exists a_motion_event on motion;
create trigger a_motion_event after insert or update of status on motion for each row execute function trg_motion_event();

-- ---------- 撤回：只走这一个函数 ----------
create or replace function motion_withdraw(p_id uuid, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare m motion; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from motion where id = p_id for update;
  if not found then return false; end if;
  if m.status = 'voting' then raise exception '%正在联席会议表决，表决结束前不能撤回', motion_label(m); end if;
  if m.status not in ('proposed','seconded') then return false; end if;
  update motion set status = 'withdrawn', decided_at = now(), note = coalesce(nt, note) where id = p_id;
  perform emit_event('motion', p_id, 'withdrawn', m.status, 'withdrawn', jsonb_strip_nulls(jsonb_build_object('note', nt, 'ref_kind', m.ref_kind)));
  return true;
end $$;
revoke execute on function motion_withdraw(uuid, text) from public;

-- 撤回后通知提案人、附议人（本人撤回的不通知本人）
create or replace function d_motion_withdrawn_notify(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare m motion; txt text;
begin
  select * into m from motion where id = e.obj_id;
  if not found then return; end if;
  txt := format('联席会议议题撤回：%s 已撤回%s', motion_label(m), coalesce('。' || (e.data->>'note'), ''));
  perform d_notify(m.proposer_id, txt, '#/motion/' || m.id, '查看议题');
  if m.seconder_id is distinct from m.proposer_id then perform d_notify(m.seconder_id, txt, '#/motion/' || m.id, '查看议题'); end if;
end $$;
revoke execute on function d_motion_withdrawn_notify(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values ('motion', 'withdrawn', 'd_motion_withdrawn_notify', '议题撤回：通知提案人和附议人') on conflict do nothing;

create or replace function withdraw_motion(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare m motion;
begin
  select * into m from motion where id = p_id for update;
  if not found then raise exception '议题不存在'; end if;
  if m.proposer_id is distinct from app_uid() then raise exception '由提案人撤回' using errcode = '42501'; end if;
  if m.status not in ('proposed','seconded') then raise exception '表决开始后不能撤回'; end if;
  if m.auto then raise exception '这份议题由申请生成，请撤回申请'; end if;
  perform motion_withdraw(p_id, null);
end $$;

create or replace function motion_auto_withdraw(p_kind text, p_ref uuid, p_year integer) returns void language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  if exists (select 1 from motion where ref_kind = p_kind and ref_id = p_ref and ref_year is not distinct from p_year and status = 'voting') then raise exception '这份申请正在联席会议表决，表决结束前不能撤回'; end if;
  for x in select id from motion where ref_kind = p_kind and ref_id = p_ref and ref_year is not distinct from p_year and status in ('proposed','seconded') order by seq loop
    perform motion_withdraw(x, '申请已撤回');
  end loop;
end $$;

create or replace function record_council_vote(p_id uuid, p_pass boolean, p_on date, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare a assessment; pr person; nt text := nullif(btrim(coalesce(p_note, '')), ''); x uuid;
begin
  if not (has_perm('budget.evaluate') or app_role() = 'director') then raise exception '联席会议的表决由中心助理录入' using errcode = '42501'; end if;
  select * into a from assessment where id = p_id for update;
  if not found or a.kind = 'ra' then raise exception '这项考核不经联席会议表决'; end if;
  if a.status <> 'applied' then raise exception '已录入表决结果'; end if;
  if exists (select 1 from motion where ref_kind = 'assessment' and ref_id = p_id and status in ('voting','passed')) then raise exception '这项考核正在联席会议议题上表决'; end if;
  if p_on is null or p_on > app_today() then raise exception '会议日期不能晚于今天'; end if;
  for x in select id from motion where ref_kind = 'assessment' and ref_id = p_id and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '已按录入的联席会议表决结果办理');
  end loop;
  select * into pr from person where id = a.person_id;
  update assessment set status = case when p_pass then 'recommended' else 'failed' end, council_on = p_on, council_note = nt,
    decided_at = case when p_pass then null else now() end where id = p_id;
  if p_pass then perform notify_directors(format('考核待决定：联席会议表决同意推荐 %s 通过%s，请中心负责人决定', pr.name, assess_label(a.kind)));
  else perform notify_user(pr.user_id, format('%s未通过：联席会议表决未通过%s', assess_label(a.kind), case when nt is null then '' else '。说明：' || nt end)); end if;
end $$;

-- 研究单元申请退回：正在表决的不退（与撤回申请一致），其余挂着的议题撤回
create or replace function return_unit(p_unit uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare u project; n text := nullif(btrim(coalesce(p_note, '')), ''); x uuid;
begin
  if not is_register_day() then raise exception '研究单元申请只在每期第一天办理，下一个办理日为 %', to_char(next_register_day(), 'MM-DD'); end if;
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
  if not (has_perm('budget.evaluate') or has_perm('budget.project', u.parent_id)) then raise exception '需要权限：录入评定结果，或为所挂课题的负责人' using errcode = '42501'; end if;
  if n is null then raise exception '请填写退回原因'; end if;
  if exists (select 1 from motion where ref_kind = 'unit' and ref_id = p_unit and status = 'voting') then
    raise exception '这份申请正在联席会议表决，表决结束前不能退回'; end if;
  update project set parent_ok_by = null, parent_ok_at = null, return_note = n, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform notify_user(u.owner_id, format('研究单元申请「%s」已退回：%s', u.name, n));
  for x in select id from motion where ref_kind = 'unit' and ref_id = p_unit and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '申请已退回');
  end loop;
end $$;

create or replace function special_tier(p_project uuid, p_year integer, p_tier uuid, p_reason text) returns integer language plpgsql security definer set search_path = public as $$
declare p project; t budget_tier; y budget_year; n int; s special_approval; r text := btrim(coalesce(p_reason, '')); x uuid;
begin
  if app_role() is distinct from 'director' then raise exception '特批由中心负责人办理' using errcode = '42501'; end if;
  if r = '' or length(r) > 500 then raise exception '请写明特批的理由，不超过 500 字'; end if;
  select * into p from project where id = p_project;
  if not found or p.layer <> 'big' or not p.active or p.kind = 'public' then raise exception '档次按在用的课题特批'; end if;
  select * into y from budget_year where year = p_year;
  if not found then raise exception '% 年度预算不存在', p_year; end if;
  select * into t from budget_tier where id = p_tier and year = p_year;
  if not found then raise exception '档次不存在'; end if;
  if exists (select 1 from tier_pick where year = p_year and project_id = p_project and (decided_tier_id is not null or rejected)) then raise exception '该课题本年度已评定档次'; end if;
  select count(*) into n from tier_pick where year = p_year and decided_tier_id = p_tier and project_id <> p_project;
  if n >= t.slots then raise exception '「%」的名额 % 个已用满，请先在档次表里增加名额', t.name, t.slots; end if;
  -- 不触发列入联席会议议程和「评定」通知
  perform set_config('app.special', 'on', true);
  insert into tier_pick (year, project_id, tier_id, reason, picked_by, kind, decided_tier_id, decided_by, decided_at, decide_note)
  values (p_year, p_project, p_tier, '中心负责人特批', app_uid(), case when p.proposed then 'new' else 'renew' end, p_tier, app_uid(), now(), '中心负责人特批，不经联席会议评定：' || r)
  on conflict (year, project_id) do update set tier_id = excluded.tier_id, decided_tier_id = excluded.decided_tier_id, decided_by = excluded.decided_by,
    decided_at = excluded.decided_at, decide_note = excluded.decide_note;
  perform set_config('app.special', '', true);
  for x in select id from motion where ref_kind = 'tier' and ref_id = p_project and ref_year = p_year and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '中心负责人特批');
  end loop;
  if y.stage <> 'declare' then
    insert into project_cap (year, project_id, amount, set_by) values (p_year, p_project, t.amount, app_uid())
    on conflict (year, project_id) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
    update project set proposed = false where (id = p_project or parent_id = p_project) and proposed;
  end if;
  insert into special_approval (kind, project_id, year, tier_id, reason, approved_by) values ('tier', p_project, p_year, p_tier, r, app_uid()) returning * into s;
  perform special_notice(s, format('课题「%s」%s 年度档次定为「%s」，%s 元%s', p.name, p_year, t.name, to_char(t.amount, 'FM999,999,990'),
    case when y.stage <> 'declare' then '，额度已下达' else '' end));
  return s.seq;
end $$;

create or replace function tier_motion_settle(p_year integer, p_project uuid) returns void language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  if exists (select 1 from motion where ref_kind = 'tier' and ref_id = p_project and ref_year = p_year and status = 'voting') then
    raise exception '这份申请正在联席会议表决，表决结束前不能录入会外结果'; end if;
  for x in select id from motion where ref_kind = 'tier' and ref_id = p_project and ref_year = p_year and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '已按联席会议会外结果录入评定，议题撤下');
  end loop;
end $$;

create or replace function trg_stall_resume() returns trigger language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  for x in select id from motion where ref_id = new.project_id and (ref_kind = 'unit_stall' or (ref_kind = 'project_end' and ref_code = 'stall')) and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '研究单元已恢复登记双周表');
  end loop;
  return new;
end $$;

-- 撤回身份考核申请：挂着的联席会议议题一并撤回；正在表决的不能撤回
create or replace function withdraw_assessment(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a assessment; x uuid;
begin
  select * into a from assessment where id = p_id for update;
  if not found then raise exception '考核不存在'; end if;
  if not exists (select 1 from person where id = a.person_id and user_id = app_uid()) and app_role() is distinct from 'director' then raise exception '由申请人撤回' using errcode = '42501'; end if;
  if a.status not in ('applied','examining','recommended') then raise exception '这项考核已办结'; end if;
  if exists (select 1 from motion where ref_kind = 'assessment' and ref_id = p_id and status = 'voting') then raise exception '这项考核正在联席会议表决，表决结束前不能撤回'; end if;
  update assessment set status = 'withdrawn', decided_at = now() where id = p_id;
  for x in select id from motion where ref_kind = 'assessment' and ref_id = p_id and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '考核申请已撤回');
  end loop;
end $$;

-- ---------- 决议的执行人与期限 ----------
create or replace function motion_set_executor(p_motion uuid, p_user uuid, p_due date, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m motion; t task; v uuid; ti text; nt text := nullif(btrim(coalesce(p_note, '')), ''); old_u uuid;
begin
  select * into m from motion where id = p_motion for update;
  if not found or m.status <> 'effective' or m.mtype <> 'main' then raise exception '只有已生效的决议指定执行人'; end if;
  if p_user is null or not exists (select 1 from app_user where id = p_user and active) then raise exception '请选执行人'; end if;
  if p_due is null then raise exception '请填完成日期'; end if;
  if nt is not null and length(nt) > 1000 then raise exception '说明不超过 1000 字'; end if;
  ti := format('执行联席会议第 %s 号决议「%s」', m.seq, m.title);
  if length(ti) > 80 then ti := left(ti, 78) || '…」'; end if;
  if m.exec_task is not null then select * into t from task where id = m.exec_task for update; end if;
  old_u := case when t.status = 'open' then t.assignee end;
  if t.id is not null and t.status = 'open' then
    update task set assignee = p_user, due_date = p_due, detail = coalesce(left(concat_ws(E'\n', nt, '决议：#/motion/' || m.id), 2000), detail) where id = t.id;
    v := t.id;
  else
    insert into task (title, detail, assignee, due_date, created_by)
    values (ti, left(concat_ws(E'\n', nt, '决议：#/motion/' || m.id), 2000), p_user, p_due, coalesce(app_uid(), m.proposer_id, p_user)) returning id into v;
  end if;
  update motion set executor_id = p_user, exec_due = p_due, exec_task = v where id = m.id;
  perform emit_event('motion', m.id, 'executor_assigned', null, null, jsonb_build_object('executor', p_user, 'due', p_due, 'task', v));
  if old_u is distinct from p_user then
    perform d_notify(p_user, format('联席会议决议执行：%s 已生效，由你负责执行，%s 前完成。办理中在正则任务里更新进度，进度记入决议执行汇报；办完点「办结」。',
      motion_label(m), to_char(p_due, 'MM-DD')), '#/tasks/' || v, '查看任务');
    if old_u is not null then
      perform d_notify(old_u, format('联席会议决议执行：%s 改由 %s 执行，原任务已转交', motion_label(m), (select name from app_user where id = p_user)), '#/motion/' || m.id, '查看议题');
    end if;
  else
    perform d_notify(p_user, format('联席会议决议执行：%s 的完成日期改为 %s', motion_label(m), to_char(p_due, 'MM-DD')), '#/tasks/' || v, '查看任务');
  end if;
  return v;
end $$;
revoke execute on function motion_set_executor(uuid, uuid, date, text) from public;

-- 秘书岗或中心负责人改执行人、期限
create or replace function assign_motion_executor(p_motion uuid, p_user uuid, p_due date, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not council_chair() then raise exception '决议的执行人由秘书岗或中心负责人指定' using errcode = '42501'; end if;
  return motion_set_executor(p_motion, p_user, p_due, p_note);
end $$;
select expose('assign_motion_executor(uuid, uuid, date, text)');

-- 生效即指定：普通决议默认由提案人执行（提案人不在了的交秘书岗、再交中心负责人）
create or replace function d_motion_took_effect(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare m motion; who uuid; on_ date;
begin
  select * into m from motion where id = e.obj_id;
  if not found or m.mtype <> 'main' or m.ref_kind is not null or m.exec_task is not null then return; end if;
  who := coalesce((select id from app_user where id = m.proposer_id and active),
                  (select id from app_user where active and user_perm(id, 'budget.evaluate') order by id limit 1),
                  (select id from app_user where active and role = 'director' order by id limit 1));
  if who is null then return; end if;
  on_ := (coalesce(m.effective_at, now()) at time zone 'Asia/Shanghai')::date;
  perform motion_set_executor(m.id, who, on_ + d_param_num('motion_exec_days', 14)::int, null);
end $$;
revoke execute on function d_motion_took_effect(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values ('motion', 'took_effect', 'd_motion_took_effect', '普通决议生效：指定执行人和期限，建任务') on conflict do nothing;

-- 执行人更新任务进度、办结、被撤销：记成一条决议执行进度
create or replace function trg_task_motion_progress() returns trigger language plpgsql security definer set search_path = public as $$
declare m motion; st text; pr text;
begin
  select * into m from motion where exec_task = new.id;
  if not found then return null; end if;
  if new.status = old.status and new.progress is not distinct from old.progress then return null; end if;
  st := case new.status when 'done' then 'done' when 'cancelled' then 'blocked' else 'in_progress' end;
  pr := case when new.progress is distinct from old.progress and new.progress is not null then new.progress
             when new.status = 'done' then coalesce(nullif(btrim(new.close_note), ''), '执行任务已办结')
             when new.status = 'cancelled' then '执行任务已撤销' || coalesce('：' || nullif(btrim(new.close_note), ''), '')
             else '执行任务重新开启' end;
  insert into motion_progress (motion_id, state, progress, plan, by_id, at) values (m.id, st, left(pr, 2000), null, coalesce(app_uid(), new.assignee), app_now());
  perform emit_event('motion', m.id, 'progress_reported', null, st, jsonb_build_object('task', new.id));
  return null;
end $$;
drop trigger if exists task_motion_progress on task;
create trigger task_motion_progress after update of status, progress on task for each row execute function trg_task_motion_progress();

-- 任务进度：办理人或指派人填写（交办事项另有 finmeet_item_update）
create or replace function task_progress(p_task uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare t task; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_task for update;
  if not found then raise exception '任务不存在'; end if;
  if not (t.assignee = app_uid() or can_manage_task(t)) then raise exception '由办理人或指派人更新进度' using errcode = '42501'; end if;
  if t.status <> 'open' then raise exception '已办结或已撤销的任务不再更新'; end if;
  if nt is null or length(nt) > 300 then raise exception '请写明进度，不超过 300 字'; end if;
  update task set progress = nt, progress_at = app_now() where id = p_task;
  perform notify_user(t.created_by, format('任务进度：%s 更新了「%s」的进度：%s', (select name from app_user where id = app_uid()), t.title, nt));
end $$;
select expose('task_progress(uuid, text)');

-- 生效后的定时任务：不再另提醒提案人「请按决议办理」（普通决议已有执行人和任务）
create or replace function council_tick() returns integer language plpgsql security definer set search_path = public as $$
declare m motion; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for m in select * from motion where status = 'voting' and online and vote_until < now() loop perform motion_close(m.id); k := k + 1; end loop;
  for m in select * from motion where status = 'passed' and mtype = 'main' and veto_until < now() loop
    update motion set status = 'effective', effective_at = now() where id = m.id;
    if m.ref_kind is not null then
      perform motion_apply(m.id, 'effective');
      perform council_notify(m.proposer_id, format('联席会议决议生效：%s，请按决议办理', motion_label(m)));
    end if;
    k := k + 1;
  end loop;
  k := k + council_vote_daily();
  return k;
end $$;

-- 会前提醒：秘书岗之外，私信还没汇报的决议的执行人
create or replace function council_progress_remind(p_session uuid) returns integer language plpgsql security definer set search_path = public as $$
declare m meeting_session; lst text; k int; one uuid; u uuid; n int := 0; txt text; ex record;
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'council' then return 0; end if;
  select string_agg(format('第 %s 号「%s」', r.seq, r.title), '、' order by r.seq), count(*), min(r.motion_id::text)::uuid into lst, k, one
  from council_report(council_session_prev(p_session)) r where not r.fresh;
  if coalesce(k, 0) = 0 then return 0; end if;
  txt := format('联席会议决议执行汇报待填写：联席会议定于 %s（北京时间）召开，议程第一项由秘书岗汇报决议执行进度。上次会议以来还没有汇报的决议 %s 份：%s。请在开会前到议题页「执行进度」填写执行状态、进展和下一步计划。',
    bj_at(m.starts_at), k, lst);
  for u in select id from app_user where active and user_perm(id, 'budget.evaluate') order by id loop
    perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
  end loop;
  if n = 0 then
    for u in select id from app_user where active and role = 'director' order by id loop
      perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
    end loop;
  end if;
  for ex in select x.executor_id, x.exec_task, string_agg(format('第 %s 号「%s」', x.seq, x.title), '、' order by x.seq) l
           from council_report(council_session_prev(p_session)) c join motion x on x.id = c.motion_id
           join task t on t.id = x.exec_task and t.status = 'open'
           where not c.fresh and x.executor_id is not null group by x.executor_id, x.exec_task loop
    perform notify_sys_link(ex.executor_id, format('联席会议决议执行进度：联席会议定于 %s（北京时间）召开，会上汇报决议执行进度。你负责执行的%s上次会议以来还没有更新进度，请在开会前到任务里更新。',
      bj_at(m.starts_at), ex.l), '#/tasks/' || ex.exec_task, '更新进度');
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 会上表决：结果、生效、否决在联席会议群通报 ----------
create or replace function council_meeting_result_post(p_motion uuid) returns void language plpgsql security definer set search_path = public as $$
declare x motion; l text;
begin
  select * into x from motion where id = p_motion;
  if not found then return; end if;
  l := case x.status
    when 'passed' then format('第 %s 号「%s」会上表决通过（同意 %s、反对 %s、弃权 %s），%s（北京时间）前中心负责人未否决的生效', x.seq, x.title, x.yes, x.no, x.abstain, bj_at(x.veto_until))
    when 'failed' then format('第 %s 号「%s」会上表决未通过（同意 %s、反对 %s、弃权 %s）%s', x.seq, x.title, x.yes, x.no, x.abstain, coalesce('。' || x.note, ''))
    when 'effective' then format('第 %s 号「%s」决议生效%s%s', x.seq, x.title,
      case when x.yes is not null and x.decided_at > now() - interval '1 hour' then format('（同意 %s、反对 %s、弃权 %s）', x.yes, x.no, x.abstain) else '' end,
      case when x.executor_id is not null then format('，由 %s 执行，%s 前完成', (select name from app_user where id = x.executor_id), to_char(x.exec_due, 'MM-DD')) else '' end)
    when 'vetoed' then format('第 %s 号「%s」被中心负责人否决%s', x.seq, x.title, coalesce('：' || x.veto_reason, '')) end;
  if l is null then return; end if;
  perform session_post(array['council'], '联席会议表决结果：' || l, '#/motion/' || p_motion, '查看议题', null,
    jsonb_build_object('motion', p_motion, 'kind', 'vote_result', 'status', x.status));
end $$;
revoke execute on function council_meeting_result_post(uuid) from public;

create or replace function trg_council_vote_chat() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.mtype <> 'main' then return new; end if;
  if new.online and new.status = 'voting' and old.status is distinct from 'voting' then
    perform council_vote_open_post(new.id);
  elsif (new.status = 'failed' and old.status = 'voting')
     or (new.status = 'passed' and new.veto_until is not null and (old.status is distinct from 'passed' or old.veto_until is null))
     or (new.status = 'effective' and old.status in ('voting', 'passed'))
     or (new.status = 'vetoed' and old.status = 'passed') then
    if not new.online then perform council_meeting_result_post(new.id); return new; end if;
    -- 研究单元立项在线表决通过：motion_apply 随后在群里发成立公告（带赞成人数），不另发结果
    if new.status = 'effective' and new.ref_kind = 'unit' and new.threshold = 'abs_majority'
       and exists (select 1 from project p where p.id = new.ref_id and p.proposed and p.applied_at is not null and p.parent_ok_at is not null) then
      return new;
    end if;
    perform council_vote_result_post(new.id);
  end if;
  return new;
end $$;

-- ---------- 待办 ----------
-- 待中心负责人决定：接收、退组、免去助理岗位、学期考核退组建议
create or replace view todo_src_d_director_decide as
  select u.id as user_id, 'director_decide'::text as kind, 'motion'::text as obj_kind, x.id as obj_id,
         format('待决定：%s（联席会议决议已生效）', motion_label(x)) as title, '#/motion/' || x.id as link, x.effective_at as since, null::date as due
  from motion x join app_user u on u.active and u.role = 'director'
  where x.ref_kind in ('removal','assist_removal') and x.status = 'effective' and x.director_decision is null
  union all
  select u.id, 'director_decide', 'admission', a.id, format('待决定：接收 %s（联席会议已推荐）', a.name), '#/members', coalesce(a.decided_at, a.created_at), null::date
  from admission a join app_user u on u.active and u.role = 'director'
  where a.status = 'recommended'
  union all
  select u.id, 'director_decide', 'term_review', r.id, format('待决定：%s 学期考核的退组建议', coalesce((select name from person where id = r.person_id), '—')), '#/members', r.created_at, null::date
  from term_review r join app_user u on u.active and u.role = 'director'
  where r.status = 'leave_pending';

-- 待附议：提出了、还没人附议的议题（不含本人提的）
create or replace view todo_src_d_motion_second as
  select u.id as user_id, 'motion_second'::text as kind, 'motion'::text as obj_kind, x.id as obj_id,
         format('待附议：%s', motion_label(x)) as title, '#/motion/' || x.id as link, x.created_at as since, null::date as due
  from motion x join app_user u on u.active and council_voter(u.id) and u.id is distinct from x.proposer_id
  where x.status = 'proposed' and not x.auto;

-- 待投票：在线表决中、本人能投还没投的
create or replace view todo_src_d_motion_vote as
  select u.id as user_id, 'motion_vote'::text as kind, 'motion'::text as obj_kind, x.id as obj_id,
         format('待投票：%s', motion_label(x)) as title, '#/motion/' || x.id as link, x.vote_open_at as since, (x.vote_until at time zone 'Asia/Shanghai')::date as due
  from motion x join app_user u on u.active and council_voter(u.id)
  where x.status = 'voting' and x.online and motion_can_vote(x.id, u.id)
    and not exists (select 1 from motion_vote v where v.motion_id = x.id and v.round = x.round and v.user_id = u.id);

select rebuild_my_todo();
