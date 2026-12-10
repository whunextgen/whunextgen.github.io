-- 研究线（c）二：研究单元与课题的生命周期写成事件，收尾和名单走一条路
-- 事件（obj_kind=unit/topic）：established 成立、ended 结束、reopened 重新开始、owner_changed 换负责人、
--   member_added / member_removed 名单增减、resources_recall 收回 key 和卡时（e 线订阅）；topic：stopped / started / owner_changed
-- 结束一律经 c_unit_ended 收尾：结算名义币、撤待定报告申请、终止试做、关意向、撤飞书任务，并发 resources_recall
-- 名单加人一律经 roster_add：校验在岗、私信本人、写事件（add_project_member、试做结论、质疑小队、申诉决议）

-- ---------- 规矩参数 ----------
create or replace function c_param(p_key text, p_default jsonb) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value from path_param where key = p_key), p_default)
$$;
insert into path_param (key, value) values
  ('unit_end_coins', '"expire_now"'),          -- 研究单元结束时账上名义币：expire_now 按作废规则当即作废；keep 留到原到期日
  ('unit_apply_min_rank', '"assistant"'),       -- 待定（4-4）：申请研究单元的最低身份，现行 Assistant
  ('query_team_joins_roster', 'true')           -- 待定（4-5）：加入质疑小队是否进研究单元名单，现行算
on conflict (key) do nothing;

-- ---------- 名单加人：一个入口 ----------
create or replace function roster_add(p_project uuid, p_person uuid, p_why text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare p project; pr person; mid uuid;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if p.kind = 'public' then raise exception '中心公共开支不设成员名单'; end if;
  if not p.active then raise exception '课题或研究单元已停用'; end if;
  select * into pr from person where id = p_person;
  if not found then raise exception '人员不存在'; end if;
  if not person_on_duty(pr.id) then raise exception '%不在岗或账号已停用，不能加入名单', pr.name; end if;
  if exists (select 1 from project_member where project_id = p_project and person_id = pr.id and left_on is null) then raise exception '该用户已在名单内'; end if;
  insert into project_member (project_id, person_id, joined_on, added_by) values (p_project, pr.id, app_today(), app_uid()) returning id into mid;
  if app_uid() is null then
    perform notify_sys(pr.user_id, format('已加入%s「%s」成员名单%s，可从这里提交支出申请、申领资源', case when p.layer = 'paper' then '研究单元' else '课题' end, p.name, coalesce('（' || p_why || '）', '')));
  else
    perform notify_user_link(pr.user_id, format('已加入%s「%s」成员名单%s，可从这里提交支出申请、申领资源', case when p.layer = 'paper' then '研究单元' else '课题' end, p.name, coalesce('（' || p_why || '）', '')),
      case when p.layer = 'paper' then '#/unit/' || p.id else '#/topic/' || p.id end, null);
  end if;
  return mid;
end $$;

create or replace function public.add_project_member(p_project uuid, p_user uuid)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare p project;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.setup')) then
    raise exception '仅研究单元负责人、副手和财务岗可修改成员名单' using errcode = '42501';
  end if;
  return roster_add(p_project, roster_person(p_user), null);
end $function$;

-- 名单增减：写事件；系统直接写进来的（如申诉决议）人不在岗的，当即移出并告诉负责人
create or replace function trg_c_roster() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare p project; nm text;
begin
  select * into p from project where id = new.project_id;
  if tg_op = 'INSERT' then
    if new.left_on is null and not person_on_duty(new.person_id) and app_uid() is null and new.added_by is null then
      update project_member set left_on = new.joined_on where id = new.id;
      select name into nm from person where id = new.person_id;
      perform notify_sys(p.owner_id, format('名单未加：%s 已不在岗，没有加入「%s」的名单', nm, p.name));
      return null;
    end if;
    if new.left_on is null then
      perform emit_event(case when p.layer = 'paper' then 'unit' else 'topic' end, new.project_id, 'member_added', null, null,
        jsonb_build_object('person', new.person_id, 'user', new.user_id, 'member', new.id));
    end if;
  elsif old.left_on is null and new.left_on is not null then
    perform emit_event(case when p.layer = 'paper' then 'unit' else 'topic' end, new.project_id, 'member_removed', null, null,
      jsonb_build_object('person', new.person_id, 'user', new.user_id, 'member', new.id));
  end if;
  return null;
end $$;
drop trigger if exists zz_c_roster on project_member;
create trigger zz_c_roster after insert or update of left_on on project_member for each row execute function trg_c_roster();

-- ---------- 研究单元、课题的状态变动写事件 ----------
create or replace function trg_c_project_events() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare k text := case when new.layer = 'paper' then 'unit' else 'topic' end;
begin
  if tg_op = 'INSERT' then
    if new.layer = 'paper' and new.active and not new.proposed then perform emit_event('unit', new.id, 'established', null, 'active', '{}'::jsonb); end if;
    return null;
  end if;
  if new.layer = 'paper' then
    if new.unit_status = 'active' and old.unit_status = 'applying' then perform emit_event('unit', new.id, 'established', 'applying', 'active', '{}'::jsonb);
    elsif new.unit_status = 'ended' and old.unit_status is distinct from 'ended' then perform emit_event('unit', new.id, 'ended', old.unit_status, 'ended', '{}'::jsonb);
    elsif old.unit_status = 'ended' and new.unit_status is distinct from 'ended' then perform emit_event('unit', new.id, 'reopened', 'ended', new.unit_status, '{}'::jsonb);
    end if;
  elsif new.active is distinct from old.active and not new.proposed then
    perform emit_event('topic', new.id, case when new.active then 'started' else 'stopped' end,
      case when old.active then 'active' else 'stopped' end, case when new.active then 'active' else 'stopped' end, '{}'::jsonb);
  end if;
  if new.owner_id is distinct from old.owner_id then
    perform emit_event(k, new.id, 'owner_changed', old.owner_id::text, new.owner_id::text, jsonb_build_object('old', old.owner_id, 'new', new.owner_id));
  end if;
  return null;
end $$;
drop trigger if exists zz_c_project_events on project;
create trigger zz_c_project_events after insert or update of active, proposed, owner_id, layer on project
  for each row execute function trg_c_project_events();

-- ---------- 结束收尾 ----------
create or replace function c_unit_ended(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; r record; coins numeric := 0; n_pitch int := 0; n_trial int := 0; n_int int := 0; mode text := c_param('unit_end_coins', '"expire_now"') #>> '{}';
begin
  select * into p from project where id = e.obj_id;
  if not found or p.layer <> 'paper' then return; end if;
  -- 一、名义币：按「名义币到期作废」的规则，结束即作废（unit_end_coins=keep 时留到原到期日）
  if mode = 'expire_now' then
    for r in select * from unit_coin where project_id = p.id and remain > 0 for update loop
      insert into unit_coin (project_id, kind, amount, user_id, note) values (p.id, 'expire', -r.remain, r.user_id, '研究单元结束，账上名义币作废');
      update unit_coin set remain = 0 where id = r.id;
      coins := coins + r.remain;
    end loop;
  end if;
  -- 二、API key 和卡时：交给资源一侧（e 线）按事件收回
  perform emit_event('unit', p.id, 'resources_recall', null, null, jsonb_build_object('reason', 'ended', 'api_key', true, 'gpu_hours', true));
  -- 三、还没上会的报告申请撤销
  for r in update snapshot_pitch x set status = 'declined', note = '研究单元已结束，报告申请随之撤销', decided_at = now()
           from snapshot s where s.id = x.snapshot_id and s.project_id = p.id and x.status in ('pending', 'accepted') and x.meeting_id is null
           returning x.id, s.submitted_by loop
    perform notify_sys(r.submitted_by, format('报告申请已撤销：研究单元「%s」已结束，尚未上会的报告申请随之撤销', p.name));
    perform emit_event('pitch', r.id, 'withdrawn', null, 'declined', jsonb_build_object('reason', 'unit_ended'));
    n_pitch := n_pitch + 1;
  end loop;
  -- 四、进行中的试做终止
  for r in update trial t set status = 'done', conclusion = 'unit_end', conclusion_note = '研究单元已结束', concluded_at = now()
           where t.project_id = p.id and t.status = 'running' returning t.id, t.user_id, t.mentor_id loop
    insert into trial_log (trial_id, kind, conclusion, note) values (r.id, 'conclude', 'unit_end', '研究单元已结束');
    perform notify_sys(r.user_id, format('试做终止：研究单元「%s」已结束，试做期随之终止，不影响身份；可以到研究目录「双选」另找研究单元', p.name));
    perform notify_sys(r.mentor_id, format('试做终止：研究单元「%s」已结束，你指导的试做随之终止，不必再给结论', p.name));
    perform emit_event('trial', r.id, 'ended', 'running', 'done', jsonb_build_object('reason', 'unit_ended'));
    n_trial := n_trial + 1;
  end loop;
  -- 五、开着的意向关闭
  for r in update recruit_interest i set status = 'closed' where i.project_id = p.id and i.status = 'open' returning i.id, i.user_id loop
    perform notify_sys(r.user_id, format('意向关闭：研究单元「%s」已结束，你的意向随之关闭；可以到研究目录「双选」另表意向', p.name));
    perform emit_event('interest', r.id, 'closed', 'open', 'closed', jsonb_build_object('reason', 'unit_ended'));
    n_int := n_int + 1;
  end loop;
  -- 六、本期双周表的飞书任务：还没建的不建；已建的由 biweekly_task_plan 撤掉
  update biweekly_task set state = 'dropped', updated_at = now() where project_id = p.id and state = 'new';
  perform emit_event('unit', p.id, 'settled', null, null, jsonb_build_object('coins_expired', coins, 'coin_mode', mode, 'pitches', n_pitch, 'trials', n_trial, 'interests', n_int));
  if coins > 0 or n_pitch + n_trial + n_int > 0 then
    perform notify_sys(p.owner_id, format('研究单元「%s」收尾：%s撤销报告申请 %s 份、终止试做 %s 人、关闭意向 %s 条；API key 和卡时由资源岗收回', p.name,
      case when coins > 0 then format('账上名义币 %s 作废，', coins) else '' end, n_pitch, n_trial, n_int));
  end if;
end $$;

-- 换负责人：通知新旧负责人（研究单元另通知名单；课题另通知下属单元负责人）；本对象上按负责人身份另授的权随之转给新负责人
create or replace function c_owner_changed(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; o uuid := (e.data ->> 'old')::uuid; n uuid := (e.data ->> 'new')::uuid; nn text; on_ text; who uuid;
begin
  select * into p from project where id = e.obj_id;
  if not found then return; end if;
  select name into nn from app_user where id = n;
  select name into on_ from app_user where id = o;
  update rbac_grant g set user_id = n
    from rbac_role r where r.id = g.role_id and r.code = 'project_owner' and g.project_id = p.id and g.user_id = o and g.revoked_at is null and n is not null
      and not exists (select 1 from rbac_grant x where x.user_id = n and x.role_id = g.role_id and x.project_id = p.id and x.revoked_at is null);
  perform notify_sys(n, format('你已成为%s「%s」的负责人（原负责人 %s）', case when p.layer = 'paper' then '研究单元' else '课题' end, p.name, coalesce(on_, '—')));
  perform notify_sys(o, format('%s「%s」的负责人已改为 %s', case when p.layer = 'paper' then '研究单元' else '课题' end, p.name, coalesce(nn, '—')));
  if p.layer = 'paper' then
    for who in select m.user_id from project_member m where m.project_id = p.id and m.left_on is null and m.user_id is not null
                 and m.user_id is distinct from o and m.user_id is distinct from n loop
      perform notify_sys(who, format('研究单元「%s」的负责人已改为 %s', p.name, coalesce(nn, '—')));
    end loop;
    update biweekly_task set user_id = n, updated_at = now() where project_id = p.id and state = 'new' and n is not null;
  else
    for who in select distinct x.owner_id from project x where x.parent_id = p.id and x.active and x.owner_id is not null and x.owner_id is distinct from n and x.owner_id is distinct from o loop
      perform notify_sys(who, format('课题「%s」的负责人已改为 %s', p.name, coalesce(nn, '—')));
    end loop;
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('unit', 'ended', 'c_unit_ended', '研究单元结束收尾：名义币、报告申请、试做、意向、飞书任务；发 resources_recall'),
  ('unit', 'owner_changed', 'c_owner_changed', '换负责人：通知、授权转给新负责人'),
  ('topic', 'owner_changed', 'c_owner_changed', '换负责人：通知、授权转给新负责人')
on conflict do nothing;

create or replace function public.trial_label(c text) returns text language sql immutable as $$
  select case c when 'continue' then '继续参与' when 'extend' then '延长试做' when 'adjust' then '调整课题或指导安排' when 'end' then '结束本课题参与'
                when 'left' then '本人离开，试做终止' when 'unit_end' then '研究单元结束，试做终止' end
$$;
alter table trial drop constraint if exists trial_conclusion_check;
alter table trial add constraint trial_conclusion_check check (conclusion in ('continue', 'extend', 'adjust', 'end', 'left', 'unit_end'));
alter table recruit_interest drop constraint if exists recruit_interest_status_check;
alter table recruit_interest add constraint recruit_interest_status_check check (status in ('open', 'joined', 'withdrawn', 'declined', 'closed'));
alter table recruit_interest add column if not exists decline_note text;

-- ---------- 结束研究单元：收尾已经由事件做 ----------
create or replace function public.end_unit(p_unit uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '结束研究单元由负责人或中心负责人办理' using errcode = '42501'; end if;
  if p.unit_status = 'applying' then raise exception '研究单元还在申请中，不用结束：申请人可以撤回申请'; end if;
  if p.unit_status = 'ended' then raise exception '研究单元已经结束'; end if;
  update project set active = false where id = p_unit;   -- 收尾见 c_unit_ended
  perform notify_user(p.owner_id, format('研究单元「%s」已结束（%s 办理）。已结束的研究单元不再登记双周表、交阶段稿，也不再招募', p.name, (select name from app_user where id = app_uid())))
    where p.owner_id is distinct from app_uid();
  perform notify_user(m.user_id, format('研究单元「%s」已结束，你仍可以加入其他研究单元，或申请成立新的研究单元', p.name))
    from project_member m where m.project_id = p_unit and m.left_on is null and m.user_id is distinct from app_uid() and m.user_id is distinct from p.owner_id;
end $function$;

create or replace function public.reopen_unit(p_unit uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p project;
begin
  if app_role() is distinct from 'director' then raise exception '重新开始已结束的研究单元由中心负责人办理' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if p.unit_status <> 'ended' then raise exception '研究单元没有结束'; end if;
  if not exists (select 1 from project t where t.id = p.parent_id and t.active) then raise exception '所挂课题已停用，研究单元不能重新开始'; end if;
  update project set active = true where id = p_unit;
  perform notify_user(p.owner_id, format('研究单元「%s」已由中心负责人重新开始，恢复为进行中', p.name)) where p.owner_id is distinct from app_uid();
  perform notify_user(m.user_id, format('研究单元「%s」已由中心负责人重新开始，恢复为进行中', p.name))
    from project_member m where m.project_id = p_unit and m.left_on is null and m.user_id is distinct from p.owner_id;
end $function$;

-- ---------- 停滞从成立算起 ----------
create or replace function public.unit_stall(p_project uuid)
 returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare cur date := token_period(app_today());
  from_d date := greatest((select (value #>> '{}')::date from path_param where key = 'daily_from'), biweekly_from(p_project));
  k int := 0; d date;
begin
  d := cur - 14;
  while d >= from_d and k < 4 loop
    if exists (select 1 from biweekly_report where project_id = p_project and period_start = d) then exit; end if;
    k := k + 1; d := d - 14;
  end loop;
  return case when k >= 4 then 'terminate' when k >= 2 then 'stalled' else 'active' end;
end $function$;

-- ---------- 撤回评定：已结束的研究单元不再被重新启用 ----------
create or replace function public.unsettle_tiers(p_year integer)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare y budget_year;
begin
  perform need_perm('budget.approve');
  y := lock_year(p_year);
  if y.stage <> 'fixed' or not exists (select 1 from budget_tier where year = p_year) then raise exception '当前阶段不可撤回'; end if;
  if exists (select 1 from v_line where year = p_year and allocated > 0) then raise exception '已有预算行放到项目·科目上，请先撤回核算、清空再撤回'; end if;
  update project_budget_line l set applied = null, fixed = null from project_budget b where b.id = l.budget_id and b.year = p_year;
  delete from project_cap where year = p_year;
  update project p set proposed = true, active = true from tier_pick k where k.year = p_year and k.kind = 'new' and p.id = k.project_id;
  update project p set proposed = true from tier_pick k where k.year = p_year and k.kind = 'new' and p.parent_id = k.project_id and p.active;
  update budget_year set stage = 'declare', fixed_total = null, fixed_by = null, fixed_at = null where year = p_year;
  perform emit_event('budget_year', null, 'tiers_unsettled', 'fixed', 'declare', jsonb_build_object('year', p_year));
end $function$;

-- ---------- 课题结项、终止决议生效：下属单元结束，课题停用 ----------
-- 挂在决议状态上（决议先改为 effective，再由 motion_apply 办）：这里先办课题，motion_apply 看到课题已停用就不再重复通知
create or replace function trg_c_motion_effective() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare u project; t trial; n int := 0; who uuid; what text;
begin
  if new.ref_kind = 'project_end' then
    select * into u from project where id = new.ref_id for update;
    if not found or u.layer <> 'big' or not u.active then return null; end if;
    what := case when new.ref_code = 'close' then '结项' else '终止' end;
    update project set active = false where parent_id = u.id and layer = 'paper' and active;
    get diagnostics n = row_count;
    update project set active = false where id = u.id;
    perform council_notify(u.owner_id, format('联席会议决议生效：课题「%s」%s，已停用%s', u.name, what, case when n > 0 then format('，下属 %s 个研究单元一并结束', n) else '' end));
    perform council_notify_directors(format('课题%s：%s 决议已生效，课题「%s」已停用，请办理预算行和经费卡的收尾', what, motion_label(new), u.name));
    for who in select id from app_user where active and (user_perm(id, 'budget.setup') or user_perm(id, 'budget.review')) and role is distinct from 'director' loop
      perform council_notify(who, format('课题%s待收尾：%s 决议已生效，课题「%s」已停用，请收尾预算行和经费卡', what, motion_label(new), u.name));
    end loop;
  elsif new.ref_kind = 'trial_appeal' then
    select * into t from trial where id = new.ref_id;
    if not found then return null; end if;
    if exists (select 1 from project_member x where x.project_id = t.project_id and x.person_id = t.person_id and x.left_on is null) then return null; end if;
    if person_on_duty(t.person_id) and exists (select 1 from project where id = t.project_id and active) then
      perform roster_add(t.project_id, t.person_id, format('联席会议第 %s 号决议恢复成员资格', new.seq));
      perform notify_sys((select owner_id from project where id = t.project_id),
        format('申诉决议生效：%s 在「%s」的成员资格已恢复，已回到名单', (select name from person where id = t.person_id), (select name from project where id = t.project_id)));
    end if;
  end if;
  return null;
end $$;
drop trigger if exists zz_c_motion_effective on motion;
create trigger zz_c_motion_effective after update of status on motion for each row
  when (new.status = 'effective' and old.status is distinct from 'effective') execute function trg_c_motion_effective();

-- ---------- 试做 ----------
create or replace function public.conclude_trial(p_id uuid, p_conclusion text, p_note text, p_new_end date default null, p_new_task text default null)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare t trial; p project; n text := btrim(coalesce(p_note, '')); k int; who uuid; nm text; joined text := '';
begin
  select * into t from trial where id = p_id for update;
  if not found or t.mentor_id is distinct from app_uid() then raise exception '由指导人给出期满结论' using errcode = '42501'; end if;
  if t.status <> 'running' then raise exception '试做期已办结'; end if;
  if p_conclusion in ('left', 'unit_end') or trial_label(p_conclusion) is null then raise exception '结论只有继续参与、延长试做、调整课题或指导安排、结束本课题参与'; end if;
  if n = '' or length(n) > 1500 then raise exception '请对照考察标准写明结论的理由'; end if;
  select * into p from project where id = t.project_id;
  select name into nm from person where id = t.person_id;
  if p_conclusion = 'extend' then
    if t.extended then raise exception '试做期只能延长一次'; end if;
    if p_new_end is null or p_new_end <= app_today() or p_new_end > greatest(t.end_on, app_today()) + 31 then raise exception '延长不超过一个月，写明新的截止日期'; end if;
    if nullif(btrim(coalesce(p_new_task, '')), '') is null then raise exception '写明延长期间要完成的任务'; end if;
    update trial set extended = true, end_on = p_new_end, task_title = left(btrim(p_new_task), 80), task_detail = btrim(p_new_task), task_due = p_new_end,
      final_note = null, final_link = null, final_at = null where id = p_id;
    insert into trial_log (trial_id, kind, conclusion, note, end_on) values (p_id, 'conclude', 'extend', n, p_new_end);
    perform notify_user(t.user_id, format('试做期延长：「%s」延长至 %s，任务：%s', p.name, p_new_end, left(btrim(p_new_task), 120)));
    perform emit_event('trial', p_id, 'extended', 'running', 'running', jsonb_build_object('end_on', p_new_end));
    return;
  end if;
  if p_conclusion = 'end' then
    k := member_holding(t.project_id, t.user_id);
    if k > 0 then raise exception '该成员在这里尚有 % 项接口额度未收回，收回后才能结束参与', k; end if;
    update project_member set left_on = app_today(), removed_by = app_uid() where project_id = t.project_id and person_id = t.person_id and left_on is null;
  end if;
  if p_conclusion = 'continue' then
    if exists (select 1 from project_member where project_id = t.project_id and person_id = t.person_id and left_on is null) then
      joined := '，已在成员名单里';
    else
      perform roster_add(t.project_id, t.person_id, '试做期满，继续参与');
      joined := '，已加入成员名单';
    end if;
  end if;
  update trial set status = 'done', conclusion = p_conclusion, conclusion_note = n, concluded_at = now() where id = p_id;
  insert into trial_log (trial_id, kind, conclusion, note) values (p_id, 'conclude', p_conclusion, n);
  perform emit_event('trial', p_id, 'concluded', 'running', 'done', jsonb_build_object('conclusion', p_conclusion));
  perform notify_user(t.user_id, format('试做期结论：「%s」%s%s。%s%s', p.name, trial_label(p_conclusion), joined, left(n, 200),
    case when p_conclusion = 'end' then '。结论只影响这里的成员资格，不影响身份；不同意的，可以在七日内向联席会议申诉' else '' end));
  perform notify_user(p.owner_id, format('试做期结论：%s 在「%s」的试做结论为%s', nm, p.name, trial_label(p_conclusion))) where p.owner_id is distinct from app_uid();
  if p_conclusion = 'adjust' then
    for who in select id from app_user where active and user_perm(id, 'budget.evaluate') loop
      perform notify_user(who, format('试做期待协调：%s 在「%s」的试做结论为调整课题或指导安排，请协调', nm, p.name));
    end loop;
  end if;
end $function$;

-- 指导人不在岗时：研究单元负责人（或中心负责人）另指定指导人
create or replace function set_trial_mentor(p_trial uuid, p_mentor uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t trial; p project; mp uuid;
begin
  select * into t from trial where id = p_trial for update;
  if not found then raise exception '试做不存在'; end if;
  if t.status <> 'running' then raise exception '试做期已办结'; end if;
  select * into p from project where id = t.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director' or has_perm('people.manage')) then raise exception '另指定指导人由研究单元负责人或中心负责人办理' using errcode = '42501'; end if;
  mp := roster_person(p_mentor);
  if not person_on_duty(mp) then raise exception '新的指导人不在岗'; end if;
  if (select user_id from person where id = mp) = t.user_id then raise exception '指导人不能是本人'; end if;
  update trial set mentor_id = (select user_id from person where id = mp) where id = p_trial;
  insert into trial_log (trial_id, kind, note) values (p_trial, 'mentor', format('改由 %s 指导', (select name from person where id = mp)));
  perform emit_event('trial', p_trial, 'mentor_changed', t.mentor_id::text, (select user_id from person where id = mp)::text, '{}'::jsonb);
  perform notify_user((select user_id from person where id = mp), format('试做指导：你已被指定为 %s 在「%s」的试做指导人，试做期 %s 到期', (select name from person where id = t.person_id), p.name, t.end_on));
  perform notify_user(t.user_id, format('试做指导人已改为 %s', (select name from person where id = mp)));
end $$;

create or replace function public.trial_tick()
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare t record; k int := 0; d int; to_ uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for t in select x.*, p.name as pname, p.owner_id as powner, pr.name as who, mp.id as mentor_person
           from trial x join project p on p.id = x.project_id join person pr on pr.id = x.person_id left join person mp on mp.user_id = x.mentor_id
           where x.status = 'running' and p.active loop
    d := app_today() - t.start_on;
    if d >= 5 and app_today() <= t.task_due then
      insert into trial_notice values (t.id, 'due') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做提醒：「%s」的首个小任务「%s」%s 截止', t.pname, t.task_title, t.task_due)); k := k + 1; end if;
    end if;
    if d >= 14 and t.mid_at is null then
      insert into trial_notice values (t.id, 'mid') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做阶段检查：「%s」已满两周，请在研究目录「双选」一栏提交简短进展并附上链接', t.pname)); k := k + 1; end if;
    end if;
    if d >= 21 then
      insert into trial_notice values (t.id, 'w3') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做提醒：「%s」的试做期 %s 到期，请准备交付物和简短自述', t.pname, t.end_on)); k := k + 1; end if;
    end if;
    -- 指导人不在岗的：提醒研究单元负责人另指定指导人
    if t.mentor_person is null or not person_on_duty(t.mentor_person) then
      insert into trial_notice values (t.id, 'mentor_gone:' || coalesce(t.mentor_id::text, '-')) on conflict do nothing;
      if found then perform notify_sys(t.powner, format('试做待另指定指导人：%s 在「%s」的指导人已不在岗，请在研究单元主页「名单与招募」另指定指导人', t.who, t.pname)); k := k + 1; end if;
      continue;
    end if;
    if app_today() >= t.end_on then
      insert into trial_notice values (t.id, 'end:' || t.end_on) on conflict do nothing;
      if found then perform notify_sys(t.mentor_id, format('试做期到期：%s 在「%s」的试做期今天到期，请在研究目录「双选」一栏给出期满结论', t.who, t.pname)); k := k + 1; end if;
    end if;
  end loop;
  return k;
end $function$;

-- ---------- 质疑小队加人（待定 4-5：query_team_joins_roster） ----------
create or replace function public.add_query_member(p_query uuid, p_user uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare q query; p project; joins boolean := coalesce((c_param('query_team_joins_roster', 'true') #>> '{}')::boolean, true); pr uuid;
begin
  select * into q from query where id = p_query;
  if not found or q.parent_id is not null then raise exception '质疑不存在'; end if;
  select * into p from project where id = q.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '入队由研究单元的负责人加人' using errcode = '42501'; end if;
  if q.status <> 'open' then raise exception '这条质疑已回应'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '人员不存在'; end if;
  insert into query_member (query_id, user_id, from_period, added_by) values (p_query, p_user, token_period(app_today()) + 14, app_uid());
  perform emit_event('query', p_query, 'member_added', null, null, jsonb_build_object('user', p_user));
  if joins and p.layer = 'paper' and p.active and p.kind <> 'public' and p.owner_id is distinct from p_user
     and not exists (select 1 from project_member where project_id = p.id and user_id = p_user and left_on is null) then
    pr := roster_person(p_user);
    perform roster_add(p.id, pr, '加入质疑小队');
    perform notify_user_link(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），同时进入该研究单元的成员名单，自下一期起参与分配', p.name, axis_label(q.axis), left(q.body, 60)), '#/unit/' || p.id);
  else
    perform notify_user_link(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），自下一期起参与分配', p.name, axis_label(q.axis), left(q.body, 60)), '#/unit/' || p.id);
  end if;
exception when unique_violation then raise exception '已在队里';
end $function$;

-- ---------- 双周表的飞书任务：研究单元结束的当即撤 ----------
create or replace function public.biweekly_task_plan(p_create boolean default true)
 returns table(act text, project_id uuid, period_start date, target_id text, summary text, due date, task_guid text)
 language plpgsql security definer set search_path to 'public' as $function$
declare cur date := token_period(app_today());
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_create and biweekly_open(cur) then
    insert into biweekly_task (project_id, period_start, user_id)
    select p.id, cur, p.owner_id from project p join app_user u on u.id = p.owner_id
    where p.layer = 'paper' and p.active and not p.proposed and biweekly_from(p.id) <= cur
      and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
      and not exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = cur)
    on conflict do nothing;
  end if;
  return query
    select case when t.state = 'new' then 'create'
                when exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start) then 'done'
                else 'drop' end,
           t.project_id, t.period_start, coalesce(u.feishu_union_id, u.feishu_open_id),
           '登记双周表：' || p.name || '（' || to_char(t.period_start, 'MM-DD') || ' 登记日，当天 24:00 截止）',
           t.period_start, t.task_guid
    from biweekly_task t join project p on p.id = t.project_id join app_user u on u.id = t.user_id
    where t.attempts < 5 and (
      (t.state = 'new' and p_create and p.active and biweekly_open(t.period_start)
        and not exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and (not biweekly_open(t.period_start) or not p.active)))
    order by t.period_start, p.code limit 30;
end $function$;
