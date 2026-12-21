-- 0653 人只经研究单元进入课题（中心负责人 2026-12-18 定：「课题不直接加人，人只通过研究单元进入课题。」）
--   课题（layer = 'big'）管钱，研究单元（layer = 'paper'）管迭代。0652 已把下属有效研究单元的成员和负责人推导为课题成员，
--   这里把入口收到研究单元上：
--   一、名单：roster_add（add_project_member、试做结论、质疑小队、申诉决议、毕业论文单元都经它）对课题一律不加，
--       报「课题不直接加人」并指向研究单元。中心公共开支（kind = 'public'）原来就不设名单（roster_add 照旧先报这一条），不受影响；
--       公共开支的支出按 can_use_project 放行，不读名单。移出名单（remove_project_member）照旧，原有直属名单可以移出。
--   二、双选：express_interest 只收研究单元；start_trial 只在研究单元开（指导人规则不变）。
--       已有的课题意向不动，课题负责人仍可「不接收」（decline_interest），本人仍可撤回。
--   三、过渡（不删、不搬数据）：
--       1. 课题上进行中的试做，期满「继续参与」须选定该课题下一个有效研究单元（p_unit），本人加入该研究单元名单，记在 trial.to_unit；
--          也可以给「调整」「结束」「延长」。研究单元上的试做照旧，p_unit 不填或填本单元。
--       2. 课题上试做的申诉决议生效：不再回到课题名单，私信课题负责人把本人加进下属研究单元，并告诉本人。
--       3. 只读的过渡清单（视图 topic_direct_legacy）：现有直属名单逐人一行，分三类——
--            in_unit 已在该课题下的有效研究单元里（或是其负责人），直属一行多余；
--            trial   不在研究单元，但在该课题上有进行中的试做；
--            none    两者都不是。
--          视图 api.topic_direct_legacy 按 can_see_project 给登录用户看；线上直接查 select class, count(*) from topic_direct_legacy group by 1。
--          清理由中心负责人另定，这里不改 project_member 的任何一行。
--   四、文字：试做结论的说法改为「调整研究单元或指导安排」「结束参与」；双选提醒、待办里不再说加入课题。
--       双选提醒的对象口径不变（原直属名单里的人仍算已加入，待清理时一并定）。
-- 指南：已同步（web/src/guide.tsx「双选」「接收成员与安排试做」「试做」；docs/manual 的 member、intern、unit-owner、topic-owner）

alter table trial add column if not exists to_unit uuid references project(id);

-- ---------- 一、名单加人：课题不加 ----------
create or replace function roster_add(p_project uuid, p_person uuid, p_why text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare p project; pr person; mid uuid;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if p.kind = 'public' then raise exception '中心公共开支不设成员名单'; end if;
  if p.layer = 'big' then raise exception '课题不直接加人：请在课题「%」下选一个研究单元加人，没有合适的可以申请新的研究单元', p.name; end if;
  if not p.active then raise exception '课题或研究单元已停用'; end if;
  select * into pr from person where id = p_person;
  if not found then raise exception '人员不存在'; end if;
  if not person_on_duty(pr.id) then raise exception '%不在岗或账号已停用，不能加入名单', pr.name; end if;
  if exists (select 1 from project_member where project_id = p_project and person_id = pr.id and left_on is null) then raise exception '该用户已在名单内'; end if;
  insert into project_member (project_id, person_id, joined_on, added_by) values (p_project, pr.id, app_today(), app_uid()) returning id into mid;
  if app_uid() is null then
    perform notify_sys(pr.user_id, format('已加入研究单元「%s」成员名单%s，可从这里提交支出申请、申领资源', p.name, coalesce('（' || p_why || '）', '')));
  else
    perform notify_user_link(pr.user_id, format('已加入研究单元「%s」成员名单%s，可从这里提交支出申请、申领资源', p.name, coalesce('（' || p_why || '）', '')),
      '#/unit/' || p.id, null);
  end if;
  return mid;
end $$;

-- ---------- 二、双选：意向、试做只在研究单元 ----------
create or replace function express_interest(p_project uuid, p_note text, p_link text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; v_id uuid; lk text := nullif(btrim(coalesce(p_link, '')), ''); me uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  me := my_person();
  if me is null then raise exception '此人还没有人员档案，请人事先建档'; end if;
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '课题或研究单元不存在'; end if;
  if p.layer <> 'paper' then raise exception '课题不直接收意向：请在课题「%」下选一个研究单元表达意向，没有合适的可以申请新的研究单元', p.name; end if;
  if not p.recruiting then raise exception '研究单元「%」现在不招募，不收新的意向；可以直接私聊负责人', p.name; end if;
  if exists (select 1 from project_member where project_id = p_project and person_id = me and left_on is null) or p.owner_id = app_uid() then raise exception '已在成员名单里'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明本人情况和兴趣'; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  insert into recruit_interest (project_id, person_id, note, link) values (p_project, me, btrim(p_note), lk) returning recruit_interest.id into v_id;
  perform notify_user(p.owner_id, format('双选意向：%s 想参与「%s」：%s', (select name from person where id = me), p.name, left(btrim(p_note), 120)));
  return v_id;
exception when unique_violation then raise exception '已表达过意向，等负责人联系';
end $$;

create or replace function start_trial(p_project uuid, p_user uuid, p_mentor uuid, p_end date, p_task_title text, p_task_detail text, p_task_due date, p_no_conflict boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; pr person; mentor uuid; v_id uuid; tt text := btrim(coalesce(p_task_title, '')); td text := btrim(coalesce(p_task_detail, ''));
begin
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '课题或研究单元不存在'; end if;
  if p.layer <> 'paper' then raise exception '试做只在研究单元开：请在课题「%」下选一个研究单元', p.name; end if;
  if not has_perm('budget.project', p_project) then raise exception '由负责人或副手开试做期' using errcode = '42501'; end if;
  select * into pr from person where id = roster_person(p_user);
  if not person_on_duty(pr.id) then raise exception '%不在岗，不能开试做期', pr.name; end if;
  if coalesce(pr.rank, 'intern') not in ('intern','assistant') then raise exception '试做期适用于 Intern 和 Assistant'; end if;
  select user_id into mentor from person where id = roster_person(p_mentor);
  if mentor is null then raise exception '指导人还没有登录过中台，请另选指导人'; end if;
  if not user_rank_at_least(mentor, 'researcher') then raise exception '指导人由 Researcher 及以上担任'; end if;
  if mentor is not distinct from pr.user_id then raise exception '指导人不能是本人'; end if;
  if not coalesce(p_no_conflict, false) then raise exception '指导人须与成员没有私人关系；有的，请另选指导人'; end if;
  if p_end is null or p_end <= app_today() or p_end > app_today() + 31 then raise exception '试做期为一个月，截止日期须在今天之后、一个月以内'; end if;
  if p_task_due is null or p_task_due < app_today() or p_task_due > p_end then raise exception '小任务的提交日期须在试做期内'; end if;
  if tt = '' or td = '' then raise exception '请写明首个小任务做什么、交付什么'; end if;
  if length(tt) > 80 then raise exception '首个小任务「做什么」不超过 80 字（现在 % 字），细节写进「交付什么」', length(tt); end if;
  if length(td) > 1000 then raise exception '首个小任务「交付什么」不超过 1000 字（现在 % 字）', length(td); end if;
  if exists (select 1 from trial where project_id = p_project and person_id = pr.id and status = 'running') then raise exception '这名成员在这里已有试做期'; end if;
  if not exists (select 1 from project_member where project_id = p_project and person_id = pr.id and left_on is null) then perform add_project_member(p_project, pr.id); end if;
  insert into trial (project_id, person_id, mentor_id, start_on, end_on, task_title, task_detail, task_due, started_by)
  values (p_project, pr.id, mentor, app_today(), p_end, tt, td, p_task_due, app_uid()) returning trial.id into v_id;
  insert into trial_log (trial_id, kind, note, end_on) values (v_id, 'start', tt, p_end);
  perform notify_user(pr.user_id, format('试做期开始：「%s」，指导人 %s，至 %s。首个小任务：%s，%s 前提交', p.name, (select name from app_user where id = mentor), p_end, tt, p_task_due));
  if mentor <> app_uid() then perform notify_user(mentor, format('试做期指导：你是 %s 在「%s」的试做期指导人，至 %s', pr.name, p.name, p_end)); end if;
  return v_id;
end $$;

-- ---------- 四、结论的说法 ----------
create or replace function public.trial_label(c text) returns text language sql immutable as $$
  select case c when 'continue' then '继续参与' when 'extend' then '延长试做' when 'adjust' then '调整研究单元或指导安排' when 'end' then '结束参与'
                when 'left' then '本人离开，试做终止' when 'unit_end' then '研究单元结束，试做终止' end
$$;

-- ---------- 三、1. 期满结论：课题上的试做，继续参与须选定下属研究单元 ----------
drop function if exists public.conclude_trial(uuid, text, text, date, text);
create or replace function public.conclude_trial(p_id uuid, p_conclusion text, p_note text, p_new_end date default null, p_new_task text default null, p_unit uuid default null)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare t trial; p project; u project; dest uuid; n text := btrim(coalesce(p_note, '')); k int; who uuid; nm text; joined text := '';
begin
  select * into t from trial where id = p_id for update;
  if not found or t.mentor_id is distinct from app_uid() then raise exception '由指导人给出期满结论' using errcode = '42501'; end if;
  if t.status <> 'running' then raise exception '试做期已办结'; end if;
  if p_conclusion in ('left', 'unit_end') or trial_label(p_conclusion) is null then raise exception '结论只有继续参与、延长试做、调整研究单元或指导安排、结束参与'; end if;
  if n = '' or length(n) > 1500 then raise exception '请对照考察标准写明结论的理由'; end if;
  select * into p from project where id = t.project_id;
  select name into nm from person where id = t.person_id;
  -- 继续参与落到哪个研究单元：研究单元上的试做就是本单元；课题上的（过渡）须选定下属有效研究单元
  if p_conclusion = 'continue' then
    if p.layer = 'paper' then
      if p_unit is not null and p_unit <> p.id then raise exception '研究单元上的试做，继续参与留在本研究单元'; end if;
      dest := p.id;
    else
      if p_unit is null then raise exception '课题不直接加人：继续参与须选定课题「%」下的一个研究单元；不合适的，结论选调整或结束', p.name; end if;
      select * into u from project where id = p_unit;
      if not found or u.layer <> 'paper' or u.parent_id is distinct from p.id then raise exception '所选研究单元不在课题「%」之下', p.name; end if;
      if not u.active or u.proposed then raise exception '研究单元「%」不在进行中', u.name; end if;
      dest := u.id;
    end if;
  elsif p_unit is not null then
    raise exception '只有继续参与时选研究单元';
  end if;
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
    if exists (select 1 from project_member where project_id = dest and person_id = t.person_id and left_on is null) then
      joined := case when dest = p.id then '，已在成员名单里' else format('，已在研究单元「%s」名单里', u.name) end;
    else
      perform roster_add(dest, t.person_id, '试做期满，继续参与');
      joined := case when dest = p.id then '，已加入成员名单' else format('，已加入研究单元「%s」名单', u.name) end;
    end if;
  end if;
  update trial set status = 'done', conclusion = p_conclusion, conclusion_note = n, concluded_at = now(),
    to_unit = case when p_conclusion = 'continue' then dest end where id = p_id;
  insert into trial_log (trial_id, kind, conclusion, note) values (p_id, 'conclude', p_conclusion, n || coalesce(case when dest is distinct from p.id and dest is not null then format('（转入研究单元「%s」）', u.name) end, ''));
  perform emit_event('trial', p_id, 'concluded', 'running', 'done', jsonb_build_object('conclusion', p_conclusion, 'unit', dest));
  perform notify_user(t.user_id, format('试做期结论：「%s」%s%s。%s%s', p.name, trial_label(p_conclusion), joined, left(n, 200),
    case when p_conclusion = 'end' then '。结论只影响这里的成员资格，不影响身份；不同意的，可以在七日内向联席会议申诉' else '' end));
  perform notify_user(p.owner_id, format('试做期结论：%s 在「%s」的试做结论为%s%s', nm, p.name, trial_label(p_conclusion),
    case when dest is distinct from p.id and dest is not null then format('，转入研究单元「%s」', u.name) else '' end)) where p.owner_id is distinct from app_uid();
  if dest is distinct from p.id and dest is not null and u.owner_id is distinct from app_uid() and u.owner_id is distinct from p.owner_id then
    perform notify_user(u.owner_id, format('试做期结论：%s 在课题「%s」的试做期满，继续参与，已加入你负责的研究单元「%s」', nm, p.name, u.name));
  end if;
  if p_conclusion = 'adjust' then
    for who in select id from app_user where active and user_perm(id, 'budget.evaluate') loop
      perform notify_user(who, format('试做期待协调：%s 在「%s」的试做结论为调整研究单元或指导安排，请协调', nm, p.name));
    end loop;
  end if;
end $function$;
select expose('conclude_trial(uuid, text, text, date, text, uuid)');

-- ---------- 三、2. 申诉决议：课题上的试做不回到课题名单 ----------
create or replace function trg_c_motion_effective() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare u project; t trial; tp project; n int := 0; who uuid; what text;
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
    select * into tp from project where id = t.project_id;
    if exists (select 1 from project_member x where x.project_id = t.project_id and x.person_id = t.person_id and x.left_on is null) then return null; end if;
    if tp.layer = 'big' then
      if person_on_duty(t.person_id) and tp.active then
        perform notify_sys(tp.owner_id, format('申诉决议生效：%s 在课题「%s」的成员资格恢复。课题不直接加人，请在课题下选一个研究单元把他加进名单',
          (select name from person where id = t.person_id), tp.name));
        perform notify_sys(t.user_id, format('申诉决议生效：你在课题「%s」的成员资格恢复，由课题负责人在课题下选一个研究单元把你加进名单', tp.name));
      end if;
      return null;
    end if;
    if person_on_duty(t.person_id) and tp.active then
      perform roster_add(t.project_id, t.person_id, format('联席会议第 %s 号决议恢复成员资格', new.seq));
      perform notify_sys(tp.owner_id,
        format('申诉决议生效：%s 在「%s」的成员资格已恢复，已回到名单', (select name from person where id = t.person_id), tp.name));
    end if;
  end if;
  return null;
end $$;

-- ---------- 三、3. 过渡清单：现有直属名单逐人分类（只读） ----------
-- 底层视图不对接口开放（线上直接查）；接口视图按 can_see_project 过滤
create or replace view topic_direct_legacy as
  with d as (
    select t.id as topic_id, t.code as topic_code, t.name as topic_name, m.person_id, pr.user_id, pr.name, min(m.joined_on) as joined_on
    from project t join project_member m on m.project_id = t.id join person pr on pr.id = m.person_id
    where t.layer = 'big' and t.active and not t.proposed and t.kind <> 'public'
      and m.left_on is null
    group by t.id, t.code, t.name, m.person_id, pr.user_id, pr.name
  ), x as (
    select d.*,
      (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'owner', c.owner_id is not distinct from d.user_id and d.user_id is not null) order by c.code), '[]'::jsonb)
         from project c
        where c.parent_id = d.topic_id and c.layer = 'paper' and c.active and not c.proposed and c.kind <> 'public'
          and ((d.user_id is not null and c.owner_id = d.user_id)
               or exists (select 1 from project_member um where um.project_id = c.id and um.person_id = d.person_id
                            and um.joined_on <= app_today() and (um.left_on is null or um.left_on > app_today())))) as units,
      (select tr.id from trial tr where tr.project_id = d.topic_id and tr.person_id = d.person_id and tr.status = 'running' limit 1) as trial_id
    from d
  )
  select x.topic_id, x.topic_code, x.topic_name, x.person_id, x.user_id, x.name, x.joined_on,
         case when jsonb_array_length(x.units) > 0 then 'in_unit' when x.trial_id is not null then 'trial' else 'none' end as class,
         x.units, x.trial_id
  from x;
revoke all on topic_direct_legacy from public;

create or replace view api.topic_direct_legacy as
  select l.* from public.topic_direct_legacy l
  where app_role() is not null and can_see_project(l.topic_id);
grant select on api.topic_direct_legacy to app_api;

-- ---------- 四、待办的说法 ----------
create or replace view todo_src_c_trial_mentor as
  select p.owner_id as user_id, 'trial_mentor'::text as kind, 'trial'::text as obj_kind, t.id as obj_id,
         format('另指定试做指导人：%s 在「%s」的指导人已不在岗', pr.name, p.name) as title,
         case when p.layer = 'paper' then '#/unit/' || p.id || '/roster' else '#/research/select' end as link, t.created_at as since, t.end_on as due
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id left join person mp on mp.user_id = t.mentor_id
  where t.status = 'running' and p.active and (mp.id is null or not person_on_duty(mp.id));

create or replace view todo_src_c_trial_conclude as
  select t.mentor_id as user_id, 'trial_conclude'::text as kind, 'trial'::text as obj_kind, t.id as obj_id,
         case when p.layer = 'paper' then format('试做期满待结论：%s 在「%s」', pr.name, p.name)
              else format('试做期满待结论：%s 在课题「%s」，继续参与须选定下属研究单元', pr.name, p.name) end as title,
         '#/research/select' as link, (t.end_on::timestamp at time zone 'Asia/Shanghai') as since, t.end_on as due
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id
  where t.status = 'running' and p.active and t.end_on <= app_today() and t.mentor_id is not null;

create or replace view todo_src_c_interest as
  select p.owner_id as user_id, 'interest_open'::text as kind, 'interest'::text as obj_kind, i.id as obj_id,
         case when p.layer = 'paper' then format('双选意向：%s 想参与「%s」', pr.name, p.name)
              else format('双选意向：%s 想参与课题「%s」，请引到下属研究单元或不接收', pr.name, p.name) end as title,
         case when p.layer = 'paper' then '#/unit/' || p.id || '/roster' else '#/research/select' end as link, i.created_at as since, null::date as due
  from recruit_interest i join project p on p.id = i.project_id join person pr on pr.id = i.person_id
  where i.status = 'open' and p.active and p.owner_id is not null;

-- 双选提醒：对象口径不变，只改说法
create or replace function public.selection_reminder_targets()
 RETURNS TABLE(user_id uuid, name text, audience text, message text, blocked text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform need_perm('selection.remind');
  return query
  with candidates as (
    select r.* from api.selection_roster r
    where r.rank='intern' and r.selection_status <> 'joined'
      and not exists (
        select 1 from project_member m join project p on p.id=m.project_id
        where m.user_id=r.user_id and m.joined_on<=app_today() and (m.left_on is null or m.left_on>app_today())
          and p.active and not p.proposed and p.kind<>'public' and p.layer in ('big','paper')
      )
  ), targets as (
    select c.user_id,c.name,
      case when jsonb_array_length(c.interests)>0 then 'contact' else 'apply' end as audience,
      case when jsonb_array_length(c.interests)>0
        then '双选提醒：你已在正则表达研究意向，目前尚未加入研究单元。请主动联系相应负责人，沟通研究安排及需要完成的小任务；双方确认接收后，请负责人在研究单元主页把你加入名单。'
        else '双选提醒：你目前尚未加入研究单元。请尽快在正则「双选」中选一个研究单元表达意向，主动联系负责人；若已在线下谈妥，请负责人在研究单元主页把你加入名单。' end as message
    from candidates c
    union all
    select p.owner_id,coalesce(u.name,'负责人待明确'),'owner',
      format('双选接收提醒：你负责的 %s 尚有 Intern 的未处理意向。请尽快主动联系申请者，沟通研究安排及需要完成的小任务，并及时确认是否接收；谈妥接收后，请在研究单元主页「名单与招募」将对方加入名单（课题不直接加人，课题上的意向请引到下属研究单元）。',string_agg(distinct p.code||'「'||p.name||'」','、' order by p.code||'「'||p.name||'」'))
    from candidates c join recruit_interest i on i.user_id=c.user_id and i.status='open'
      join project p on p.id=i.project_id left join app_user u on u.id=p.owner_id
    where c.selection_status='interested' and p.active and not p.proposed and p.kind<>'public' and p.layer in ('big','paper')
    group by p.owner_id,u.name
  )
  select t.user_id,t.name,t.audience,t.message,
    case when t.user_id is null then case when t.audience='owner' then '负责人待明确' else '待关联账号' end
      when not coalesce(u.active,false) then '账号已停用'
      when t.user_id=app_uid() then '本人经办，无需私发给本人'
      when nullif(btrim(coalesce(u.feishu_union_id,u.feishu_open_id)), '') is null then '尚未绑定可用飞书身份'
      when exists(select 1 from selection_reminder_log l where l.user_id=t.user_id and l.audience=t.audience and l.remind_on=(now() at time zone 'Asia/Shanghai')::date) then '今日同类提醒已入队'
      else null end
  from targets t left join app_user u on u.id=t.user_id
  order by t.audience,t.name;
end $function$;

select rebuild_my_todo();
