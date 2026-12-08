-- 名单改挂人员档案（0305）：课题与研究单元布局整理第 8 步（12-08 定）。
--   原来研究单元和课题的名单、试做、双选意向、研讨会组织者都记在账号（app_user）上：没登录过的人进不了名单，离开只能靠停用账号表示。
--   现在一律以人员档案（person）为准：一人一条档案，最多对应一个账号；身份和在岗、离开都看档案。
--
--   一、四张表加 person_id：project_member（名单）、trial（试做）、recruit_interest（双选意向）、seminar_organizer（研讨会组织者）。
--       回填：按 user_id → person.user_id（只 update person_id 为空的行，不改其它列、不删行；重复跑不变）。回填后仍有对不上的行，报错中止。
--       回填完加外键（延迟到事务末检查，账号合并、并入档案时先删待确认档案再改挂也不出错）并设为必填。
--   二、user_id 保留（现有视图、通知、按账号的查询照用），改为可空，由触发器从档案同步：
--       写入时给了档案就按档案填 user_id（档案没对应账号的为空）；只给了账号的按账号找档案，找不到即报「此人还没有人员档案，请人事先建档」。
--       档案日后对上账号（本人首次登录认领、人事并入），这几张表里此人的行随即填上 user_id；被指定为组织者的，此时收到通知。
--       唯一约束改按档案：同一人在同一处只有一条有效名单、一条进行中的试做、一条未处理的意向；组织者主键改为（研讨会, 档案）。
--   三、写入的函数一律以档案为准，参数既可以是档案编号，也可以是账号编号（旧调用照用，签名不变）：
--       add_project_member、remove_project_member、start_trial（成员）、set_seminar_organizer(s)、add_pending_organizer（改为直接设为组织者）。
--       express_interest、withdraw_interest 是本人办的，按当前账号找档案。
--       没登录过的在岗人员可以加进名单、设为组织者、开试做（试做的进展须本人登录后提交）；指导人须是已登录的人。
--   四、权限经档案：is_on_project、on_unit_roster、is_organizer 改为「当前账号 → 档案 → 名单/组织者」；can_edit_review 等都经 is_on_project，随之改过来。
--       本人才能办的（提交试做进展、申诉）改用 is distinct from，user_id 为空的行不会被别人当成本人的。
--   五、试做期满结论为「继续参与」（转正）：不在名单里的自动加入（已在的不重复），通知本人时一并说明。
--       试做开始时已把成员加进名单（0120 起就是这样），转正这一步只补被移出过的情形。
--   六、档案登记为已离开（之后发生的才算，不回溯）：名单里的行记 left_on（不删），进行中的试做终止（结论记「本人离开，试做终止」），
--       未处理的意向撤回，组织者移除；研究单元负责人和指导人收到通知。
--   七、组织者待对应表 seminar_organizer_pending（0113，按档案记还没有账号的组织者）不再需要：没账号的档案现在直接是组织者。
--       表里的每一行若都已在组织者里（按档案对上），连同触发器一并删掉；有没对上的，保留表和触发器，迁移只发出提示。正式库核对时为 0 行。
--   八、视图：名单、意向、试做、双选名单、研讨会组织者显示档案姓名，末尾加 person_id；人员档案加所在研究单元、试做、组织的研讨会；
--       新增 api.person_pick 供选人（在岗、非编的档案，含没有账号的）。
--   不改人事（hr_*）的函数：hr_execute_person_exit 照旧按账号把名单记离开，之后档案改为已离开时这里不再有要处理的名单行。

-- ---------- 一、加列、回填、中止条件 ----------
alter table project_member add column if not exists person_id uuid;
alter table trial add column if not exists person_id uuid;
alter table recruit_interest add column if not exists person_id uuid;
alter table seminar_organizer add column if not exists person_id uuid;

update project_member x set person_id = p.id from person p where x.person_id is null and p.user_id = x.user_id;
update trial x set person_id = p.id from person p where x.person_id is null and p.user_id = x.user_id;
update recruit_interest x set person_id = p.id from person p where x.person_id is null and p.user_id = x.user_id;
update seminar_organizer x set person_id = p.id from person p where x.person_id is null and p.user_id = x.user_id;

do $$
declare a int; b int; c int; d int;
begin
  select count(*) into a from project_member where person_id is null;
  select count(*) into b from trial where person_id is null;
  select count(*) into c from recruit_interest where person_id is null;
  select count(*) into d from seminar_organizer where person_id is null;
  if a + b + c + d > 0 then
    raise exception '名单改挂人员档案：有账号对不上档案，迁移中止（名单 % 行、试做 % 行、意向 % 行、组织者 % 行）。请人事先为这些账号建档或并入档案', a, b, c, d;
  end if;
end $$;

-- 组织者主键改为（研讨会, 档案），user_id 才能改为可空
do $$
begin
  if not exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
                 where c.conrelid = 'seminar_organizer'::regclass and c.contype = 'p' and a.attname = 'person_id') then
    alter table seminar_organizer drop constraint if exists seminar_organizer_pkey;
    alter table seminar_organizer alter column person_id set not null;
    alter table seminar_organizer add constraint seminar_organizer_pkey primary key (seminar, person_id);
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['project_member','trial','recruit_interest','seminar_organizer'] loop
    if not exists (select 1 from pg_constraint where conrelid = t::regclass and conname = t || '_person_fk') then
      execute format('alter table %I add constraint %I foreign key (person_id) references person(id) deferrable initially deferred', t, t || '_person_fk');
    end if;
    execute format('alter table %I alter column person_id set not null', t);
    execute format('alter table %I alter column user_id drop not null', t);
    execute format('create index if not exists %I on %I (person_id)', t || '_person_idx', t);
  end loop;
end $$;

-- 唯一约束改按档案
drop index if exists project_member_open;
create unique index if not exists project_member_open_person on project_member (project_id, person_id) where left_on is null;
drop index if exists trial_running;
create unique index if not exists trial_running_person on trial (project_id, person_id) where status = 'running';
drop index if exists recruit_interest_open;
create unique index if not exists recruit_interest_open_person on recruit_interest (project_id, person_id) where status = 'open';

-- 试做结论加一种：本人离开，试做终止（档案登记为已离开时由触发器记）
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'trial'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%conclusion%';
  if c is not null then execute format('alter table trial drop constraint %I', c); end if;
end $$;
alter table trial add constraint trial_conclusion_check check (conclusion in ('continue','extend','adjust','end','left'));
create or replace function trial_label(c text) returns text language sql immutable as $$
  select case c when 'continue' then '继续参与' when 'extend' then '延长试做' when 'adjust' then '调整课题或指导安排' when 'end' then '结束本课题参与'
                when 'left' then '本人离开，试做终止' end
$$;

-- ---------- 二、档案与账号：找档案、写入时同步 user_id ----------
-- 档案编号或账号编号 → 档案编号。账号没有档案的、编号都不是的，报清楚的错
create or replace function roster_person(p_id uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare pid uuid;
begin
  if p_id is null then raise exception '请选择人员'; end if;
  select id into pid from person where id = p_id;
  if found then return pid; end if;
  select id into pid from person where user_id = p_id;
  if found then return pid; end if;
  if exists (select 1 from app_user where id = p_id) then raise exception '此人还没有人员档案，请人事先建档'; end if;
  raise exception '人员不存在';
end $$;
revoke all on function roster_person(uuid) from public;

-- 当前账号的档案
create or replace function my_person() returns uuid
language sql stable security definer set search_path = public as $$
  select id from person where user_id = app_uid() and app_uid() is not null
$$;
revoke all on function my_person() from public;

-- 档案在不在岗：在岗或非编，对应了账号的账号须启用
create or replace function person_on_duty(p_person uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from person p left join app_user u on u.id = p.user_id
                 where p.id = p_person and p.status in ('active','offroll') and (p.user_id is null or u.active))
$$;
revoke all on function person_on_duty(uuid) from public;

-- 四张表写入前：person_id 为准，user_id 跟着档案
create or replace function trg_roster_person() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid; pu uuid;
begin
  if tg_op = 'INSERT' then
    if new.person_id is null then
      if new.user_id is null then raise exception '请选择人员'; end if;
      select id into pid from person where user_id = new.user_id;
      if pid is null then raise exception '此人还没有人员档案，请人事先建档'; end if;
      new.person_id := pid;
    end if;
    select user_id into pu from person where id = new.person_id;
    if not found then raise exception '人员不存在'; end if;
    new.user_id := pu;
  elsif new.person_id is distinct from old.person_id then
    select user_id into pu from person where id = new.person_id;
    if not found then raise exception '人员不存在'; end if;
    new.user_id := pu;
  elsif new.user_id is distinct from old.user_id and new.user_id is not null then
    -- 按账号改的（如合并账号）：账号已有档案的跟到那条档案；还没有的先不动，等档案对上账号时再同步
    select id into pid from person where user_id = new.user_id;
    if pid is not null then new.person_id := pid; end if;
  end if;
  return new;
end $$;
drop trigger if exists aa_roster_person on project_member;
drop trigger if exists aa_roster_person on trial;
drop trigger if exists aa_roster_person on recruit_interest;
drop trigger if exists aa_roster_person on seminar_organizer;
create trigger aa_roster_person before insert or update on project_member for each row execute function trg_roster_person();
create trigger aa_roster_person before insert or update on trial for each row execute function trg_roster_person();
create trigger aa_roster_person before insert or update on recruit_interest for each row execute function trg_roster_person();
create trigger aa_roster_person before insert or update on seminar_organizer for each row execute function trg_roster_person();

-- 档案变动之后：对上账号的，把 user_id 填进这几张表；登记为已离开的，名单、试做、意向、组织者随之处理
create or replace function trg_person_roster() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; d date; nm text := new.name;
begin
  if new.user_id is not null and new.user_id is distinct from old.user_id then
    -- 原来挂在这个账号上、档案已删的行（并入档案、合并账号时先删了待确认的档案），改挂到这条档案
    update project_member set person_id = new.id where user_id = new.user_id and person_id <> new.id;
    update trial set person_id = new.id where user_id = new.user_id and person_id <> new.id;
    update recruit_interest set person_id = new.id where user_id = new.user_id and person_id <> new.id;
    update seminar_organizer set person_id = new.id where user_id = new.user_id and person_id <> new.id;
    update project_member set user_id = new.user_id where person_id = new.id and user_id is distinct from new.user_id;
    update trial set user_id = new.user_id where person_id = new.id and user_id is distinct from new.user_id;
    update recruit_interest set user_id = new.user_id where person_id = new.id and user_id is distinct from new.user_id;
    for r in update seminar_organizer o set user_id = new.user_id from seminar s
             where s.code = o.seminar and o.person_id = new.id and o.user_id is distinct from new.user_id returning o.seminar, s.name loop
      perform notify_sys(new.user_id, format('研讨会组织者：你已被指定为「%s」主题研讨会的组织者之一，与其他组织者一起接收报告申请、决定口头报告或海报、开会并记入质疑', r.name));
      perform session_hosts_changed('seminar', r.seminar);
    end loop;
  end if;
  if new.status = 'left' and old.status is distinct from 'left' then
    d := coalesce(new.left_on, app_today());
    for r in update project_member m set left_on = greatest(m.joined_on, d), removed_by = app_uid()
             where m.person_id = new.id and m.left_on is null returning m.project_id loop
      perform notify_user((select owner_id from project where id = r.project_id),
        format('名单变动：%s 已登记为离开中心，已从「%s」的名单移出', nm, (select name from project where id = r.project_id)));
    end loop;
    for r in update trial t set status = 'done', conclusion = 'left', conclusion_note = '本人已离开中心', concluded_at = now()
             where t.person_id = new.id and t.status = 'running' returning t.id, t.mentor_id, t.project_id loop
      insert into trial_log (trial_id, kind, conclusion, note) values (r.id, 'conclude', 'left', '本人已离开中心');
      perform notify_user(r.mentor_id, format('试做终止：%s 已登记为离开中心，在「%s」的试做期随之终止，不必再给结论', nm, (select name from project where id = r.project_id)));
    end loop;
    update recruit_interest set status = 'withdrawn' where person_id = new.id and status = 'open';
    delete from seminar_organizer where person_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists roster_person_sync on person;
create trigger roster_person_sync after update of user_id, status on person for each row execute function trg_person_roster();

-- ---------- 三、写入的函数 ----------
create or replace function add_project_member(p_project uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; pr person; mid uuid;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.setup')) then
    raise exception '仅研究单元负责人、副手和财务岗可修改成员名单' using errcode = '42501';
  end if;
  if p.kind = 'public' then raise exception '中心公共开支不设成员名单'; end if;
  if not p.active then raise exception '课题或研究单元已停用'; end if;
  select * into pr from person where id = roster_person(p_user);
  if not person_on_duty(pr.id) then raise exception '%不在岗或账号已停用，不能加入名单', pr.name; end if;
  if exists (select 1 from project_member where project_id = p_project and person_id = pr.id and left_on is null) then
    raise exception '该用户已在名单内';
  end if;
  insert into project_member (project_id, person_id, joined_on, added_by) values (p_project, pr.id, app_today(), app_uid()) returning id into mid;
  perform notify_user(pr.user_id, format('已加入研究单元「%s」成员名单，可从该研究单元提交支出申请、申请资源', p.name));
  return mid;
end $$;

create or replace function remove_project_member(p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p project; pr person; n int;
begin
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.setup')) then
    raise exception '仅研究单元负责人、副手和财务岗可修改成员名单' using errcode = '42501';
  end if;
  select * into pr from person where id = roster_person(p_user);
  perform 1 from project_member where project_id = p_project and person_id = pr.id and left_on is null for update;
  if not found then raise exception '该用户不在名单内'; end if;
  n := member_holding(p_project, pr.user_id);
  if n > 0 then raise exception '拦截：该用户在本研究单元名下尚有 % 项接口额度未收回，逐项收回后方可移出', n; end if;
  update project_member set left_on = app_today(), removed_by = app_uid() where project_id = p_project and person_id = pr.id and left_on is null;
  perform notify_user(pr.user_id, format('已被移出研究单元「%s」成员名单', p.name));
end $$;

create or replace function express_interest(p_project uuid, p_note text, p_link text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; v_id uuid; lk text := nullif(btrim(coalesce(p_link, '')), ''); me uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  me := my_person();
  if me is null then raise exception '此人还没有人员档案，请人事先建档'; end if;
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '课题或研究单元不存在'; end if;
  if p.layer = 'paper' and not p.recruiting then raise exception '研究单元「%」现在不招募，不收新的意向；可以直接私聊负责人', p.name; end if;
  if exists (select 1 from project_member where project_id = p_project and person_id = me and left_on is null) or p.owner_id = app_uid() then raise exception '已在成员名单里'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明本人情况和兴趣'; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  insert into recruit_interest (project_id, person_id, note, link) values (p_project, me, btrim(p_note), lk) returning recruit_interest.id into v_id;
  perform notify_user(p.owner_id, format('双选意向：%s 想参与「%s」：%s', (select name from person where id = me), p.name, left(btrim(p_note), 120)));
  return v_id;
exception when unique_violation then raise exception '已表达过意向，等负责人联系';
end $$;

create or replace function withdraw_interest(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update recruit_interest set status = 'withdrawn' where id = p_id and person_id = my_person() and status = 'open';
  if not found then raise exception '没有可以撤回的意向'; end if;
end $$;

-- 加入名单时，同一人在这里未处理的意向记为已加入
create or replace function trg_interest_joined() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update recruit_interest set status = 'joined' where project_id = new.project_id and person_id = new.person_id and status = 'open';
  return new;
end $$;

create or replace function start_trial(p_project uuid, p_user uuid, p_mentor uuid, p_end date, p_task_title text, p_task_detail text, p_task_due date, p_no_conflict boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare p project; pr person; mentor uuid; v_id uuid; tt text := btrim(coalesce(p_task_title, '')); td text := btrim(coalesce(p_task_detail, ''));
begin
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '课题或研究单元不存在'; end if;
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

create or replace function submit_trial(p_id uuid, p_stage text, p_note text, p_link text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t trial; n text := btrim(coalesce(p_note, '')); lk text := nullif(btrim(coalesce(p_link, '')), '');
begin
  select * into t from trial where id = p_id for update;
  if not found or t.person_id is distinct from my_person() or my_person() is null then raise exception '只能提交本人的试做' using errcode = '42501'; end if;
  if t.status <> 'running' then raise exception '试做期已办结'; end if;
  if p_stage not in ('mid','final') then raise exception '阶段不对'; end if;
  if n = '' or length(n) > 1500 then raise exception '请写明进展，不超过 1500 字'; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  if p_stage = 'mid' then update trial set mid_note = n, mid_link = lk, mid_at = now() where id = p_id;
  else update trial set final_note = n, final_link = lk, final_at = now() where id = p_id; end if;
  insert into trial_log (trial_id, kind, note) values (p_id, p_stage, left(n, 300));
  perform notify_user(t.mentor_id, format('试做%s：%s 提交了%s，请查看并%s', case p_stage when 'mid' then '阶段进展' else '期满交付' end,
    (select name from person where id = t.person_id), case p_stage when 'mid' then '阶段进展' else '交付物和自述' end, case p_stage when 'mid' then '反馈' else '给出期满结论' end));
end $$;

create or replace function appeal_trial(p_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t trial; p project; r text := btrim(coalesce(p_reason, '')); nm text;
begin
  select * into t from trial where id = p_id;
  if not found or t.person_id is distinct from my_person() or my_person() is null then raise exception '由本人申诉' using errcode = '42501'; end if;
  if t.conclusion is distinct from 'end' then raise exception '只有结束本课题参与的结论可以申诉'; end if;
  if t.concluded_at < now() - interval '7 days' then raise exception '申诉须在结论作出后七日内提出'; end if;
  if r = '' or length(r) > 2000 then raise exception '请写明申诉理由，不超过 2000 字'; end if;
  select * into p from project where id = t.project_id;
  select name into nm from person where id = t.person_id;
  return motion_auto('trial_appeal', p_id, null, 'personnel', format('%s 申诉：恢复在「%s」的成员资格', nm, p.name),
    format(E'%s 对试做期结论的申诉\n课题或研究单元：%s\n指导人：%s\n试做期：%s 至 %s\n指导人的结论：结束本课题参与。%s\n\n申诉理由：\n%s\n\n表决通过、否决期满后，恢复其成员资格。',
      nm, p.name, (select name from app_user where id = t.mentor_id), t.start_on, t.end_on, coalesce(t.conclusion_note, ''), r),
    app_uid(), array[t.user_id, t.mentor_id]);
end $$;

-- 期满结论：继续参与（转正）的，不在名单里即加入（已在的不重复）；结束参与的按档案移出名单
create or replace function conclude_trial(p_id uuid, p_conclusion text, p_note text, p_new_end date default null, p_new_task text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t trial; p project; n text := btrim(coalesce(p_note, '')); k int; who uuid; nm text; joined text := '';
begin
  select * into t from trial where id = p_id for update;
  if not found or t.mentor_id is distinct from app_uid() then raise exception '由指导人给出期满结论' using errcode = '42501'; end if;
  if t.status <> 'running' then raise exception '试做期已办结'; end if;
  if p_conclusion = 'left' or trial_label(p_conclusion) is null then raise exception '结论只有继续参与、延长试做、调整课题或指导安排、结束本课题参与'; end if;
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
      insert into project_member (project_id, person_id, joined_on, added_by) values (t.project_id, t.person_id, app_today(), app_uid());
      joined := '，已加入成员名单';
    end if;
  end if;
  update trial set status = 'done', conclusion = p_conclusion, conclusion_note = n, concluded_at = now() where id = p_id;
  insert into trial_log (trial_id, kind, conclusion, note) values (p_id, 'conclude', p_conclusion, n);
  perform notify_user(t.user_id, format('试做期结论：「%s」%s%s。%s%s', p.name, trial_label(p_conclusion), joined, left(n, 200),
    case when p_conclusion = 'end' then '。结论只影响这里的成员资格，不影响身份；不同意的，可以在七日内向联席会议申诉' else '' end));
  if p_conclusion = 'adjust' then
    for who in select id from app_user where active and user_perm(id, 'budget.evaluate') loop
      perform notify_user(who, format('试做期待协调：%s 在「%s」的试做结论为调整课题或指导安排，请协调', nm, p.name));
    end loop;
  end if;
end $$;

create or replace function trial_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare t record; k int := 0; d int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for t in select x.*, p.name as pname, pr.name as who from trial x join project p on p.id = x.project_id join person pr on pr.id = x.person_id where x.status = 'running' loop
    d := app_today() - t.start_on;
    if d >= 5 and app_today() <= t.task_due then
      insert into trial_notice values (t.id, 'due') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做提醒：「%s」的首个小任务「%s」%s 截止', t.pname, t.task_title, t.task_due)); k := k + 1; end if;
    end if;
    if d >= 14 and t.mid_at is null then
      insert into trial_notice values (t.id, 'mid') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做阶段检查：「%s」已满两周，请在「双选」页提交简短进展并附上链接', t.pname)); k := k + 1; end if;
    end if;
    if d >= 21 then
      insert into trial_notice values (t.id, 'w3') on conflict do nothing;
      if found then perform notify_sys(t.user_id, format('试做提醒：「%s」的试做期 %s 到期，请准备交付物和简短自述', t.pname, t.end_on)); k := k + 1; end if;
    end if;
    if app_today() >= t.end_on then
      insert into trial_notice values (t.id, 'end:' || t.end_on) on conflict do nothing;
      if found then perform notify_sys(t.mentor_id, format('试做期到期：%s 在「%s」的试做期今天到期，请在「双选」页给出期满结论', t.who, t.pname)); k := k + 1; end if;
    end if;
  end loop;
  return k;
end $$;

-- 研讨会组织者：按档案；没有账号的在岗人员也可以设，对上账号时收到通知
create or replace function organizer_person_ok(p_person uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from person p where p.id = p_person and person_on_duty(p.id)
                 and rank_ord(coalesce(p.rank, 'intern')) >= rank_ord('researcher') and rank_ord(coalesce(p.rank, 'intern')) < rank_ord('director'))
$$;
revoke all on function organizer_person_ok(uuid) from public;

create or replace function set_seminar_organizers(p_seminar text, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare s seminar; u uuid; ps uuid[] := '{}'; pid uuid; pu uuid;
begin
  if app_role() is distinct from 'director' then raise exception '组织者由中心负责人指定' using errcode = '42501'; end if;
  select * into s from seminar where code = p_seminar for update;
  if not found then raise exception '研讨会不存在'; end if;
  foreach u in array coalesce(p_users, '{}') loop
    pid := roster_person(u);
    if not (pid = any(ps)) then ps := ps || pid; end if;
  end loop;
  if coalesce(array_length(ps, 1), 0) < 2 then raise exception '每个研讨会至少两位组织者'; end if;
  foreach pid in array ps loop
    if not organizer_person_ok(pid) then raise exception '组织者由 Researcher 及以上担任，Director 不参与组织：%', (select name from person where id = pid); end if;
  end loop;
  delete from seminar_organizer where seminar = p_seminar and not (person_id = any(ps));
  foreach pid in array ps loop
    insert into seminar_organizer (seminar, person_id, set_by) values (p_seminar, pid, app_uid()) on conflict do nothing;
    if found then
      select user_id into pu from person where id = pid;
      perform notify_user(pu, format('研讨会组织者：你已被指定为「%s」主题研讨会的组织者之一，与其他组织者一起接收报告申请、决定口头报告或海报、开会并记入质疑', s.name));
    end if;
  end loop;
  update seminar set updated_at = now() where code = p_seminar;
end $$;

create or replace function set_seminar_organizer(p_seminar text, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s seminar; pid uuid; pu uuid;
begin
  if app_role() is distinct from 'director' then raise exception '组织者由中心负责人指定' using errcode = '42501'; end if;
  select * into s from seminar where code = p_seminar;
  if not found then raise exception '研讨会不存在'; end if;
  if p_user is null then return; end if;
  pid := roster_person(p_user);
  if not organizer_person_ok(pid) then raise exception '组织者由 Researcher 及以上担任，Director 不参与组织'; end if;
  insert into seminar_organizer (seminar, person_id, set_by) values (p_seminar, pid, app_uid()) on conflict do nothing;
  if found then
    select user_id into pu from person where id = pid;
    perform notify_user(pu, format('研讨会组织者：你已被指定为「%s」主题研讨会的组织者之一', s.name));
  end if;
end $$;

-- 旧入口：原来把没有账号的人记为待登录的组织者；现在没账号的档案直接是组织者
create or replace function add_pending_organizer(p_seminar text, p_person uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_seminar_organizer(p_seminar, p_person);
end $$;

-- ---------- 四、权限经档案 ----------
create or replace function is_on_project(p_project uuid, p_user uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_user, app_uid()) is not null and (
    exists (select 1 from project_member m join person pr on pr.id = m.person_id
            where m.project_id = p_project and pr.user_id = coalesce(p_user, app_uid()) and m.left_on is null)
    or user_perm(coalesce(p_user, app_uid()), 'budget.project', p_project))
$$;

create or replace function on_unit_roster(p_project uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null and (
    exists (select 1 from project p where p.id = p_project and p.owner_id = p_user)
    or exists (select 1 from project_member m join person pr on pr.id = m.person_id
               where m.project_id = p_project and pr.user_id = p_user and m.left_on is null))
$$;

create or replace function is_organizer(p_seminar text) returns boolean
language sql stable security definer set search_path = public as $$
  select app_role() = 'director' or exists (select 1 from seminar_organizer o join person pr on pr.id = o.person_id
                                            where o.seminar = p_seminar and pr.user_id = app_uid() and app_uid() is not null)
$$;

-- 人数按档案去重：在岗或非编、对应了账号的账号须启用
create or replace function project_member_count(p_project uuid, p_include_units boolean default true) returns integer
language sql stable security definer set search_path = public as $$
  select count(distinct m.person_id)::integer
  from project root join project scope on scope.id = root.id
    or (p_include_units and root.layer = 'big' and scope.parent_id = root.id and scope.layer = 'paper')
  join project_member m on m.project_id = scope.id
  join person pr on pr.id = m.person_id
  left join app_user u on u.id = pr.user_id
  where root.id = p_project and app_role() is not null and root.active and not root.proposed and root.kind <> 'public'
    and scope.active and not scope.proposed and scope.kind <> 'public'
    and pr.status in ('active','offroll') and (pr.user_id is null or u.active)
    and m.joined_on <= app_today() and (m.left_on is null or m.left_on > app_today())
$$;

-- ---------- 五、user_id 可能为空之后要防的几处 ----------
-- 成长路径的自动打卡：没有账号的不打（path_latch(null) 是全员重算）
create or replace function trg_path_latch_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'project' then perform path_latch(old.owner_id);
  elsif old.user_id is not null then perform path_latch(old.user_id); end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create or replace function trg_path_latch_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'project' then
    if new.owner_id is not null then perform path_latch(new.owner_id); end if;
  elsif tg_table_name = 'project_member' then
    if new.user_id is not null then perform path_latch(new.user_id); end if;
  else perform path_latch(new.submitted_by); end if;
  return null;
end $$;

-- 移出名单提醒更换研究单元 API key：名字取档案
create or replace function trg_unit_key_due() returns trigger
language plpgsql security definer set search_path = public as $$
declare un project; who text;
begin
  if old.left_on is not null or new.left_on is null then return new; end if;
  if not exists (select 1 from secret where owner_kind = 'unit' and owner_id = new.project_id) then return new; end if;
  select * into un from project where id = new.project_id;
  if un.owner_id is not distinct from new.user_id and new.user_id is not null then return new; end if;
  select name into who from person where id = new.person_id;
  insert into unit_key_due (project_id, who) values (new.project_id, who)
  on conflict (project_id) do update set who = unit_key_due.who || '、' || excluded.who;
  perform notify_perm('secret.manage', format('研究单元「%s」的成员 %s 已移出名单，请更换这个研究单元的 API key：在服务商处作废旧 key，新 key 在「资产盘点 › 研究单元 API key」加密保存', un.name, who));
  return new;
end $$;

-- 排会时找记录人、组织研讨会连续奖励、研究单元表决的成员名单：跳过没有账号的组织者，名单按档案列名字
do $$
declare d text; d2 text;
begin
  d := pg_get_functiondef('public.meeting_schedule_tick()'::regprocedure);
  d2 := replace(d, '(select user_id from seminar_organizer where seminar = m.seminar order by set_at, user_id limit 1)',
                   '(select user_id from seminar_organizer where seminar = m.seminar and user_id is not null order by set_at, user_id limit 1)');
  if d2 = d and position('and user_id is not null order by set_at' in d) = 0 then raise exception 'meeting_schedule_tick 里找不到要改的位置'; end if;
  if d2 <> d then execute d2; end if;

  d := pg_get_functiondef('public.coin_task_tick()'::regprocedure);
  d2 := replace(d, 'from attend_event e join seminar_organizer o on o.seminar = e.seminar' || E'\n' || '           where e.kind = ''seminar''',
                   'from attend_event e join seminar_organizer o on o.seminar = e.seminar' || E'\n' || '           where o.user_id is not null and e.kind = ''seminar''');
  if d2 = d and position('where o.user_id is not null and e.kind' in d) = 0 then raise exception 'coin_task_tick 里找不到要改的位置'; end if;
  if d2 <> d then execute d2; end if;

  d := pg_get_functiondef('public.unit_motion_sync(uuid)'::regprocedure);
  d2 := replace(d, 'from project_member m join app_user a on a.id = m.user_id where m.project_id = p_unit',
                   'from project_member m join person a on a.id = m.person_id where m.project_id = p_unit');
  if d2 = d and position('join person a on a.id = m.person_id' in d) = 0 then raise exception 'unit_motion_sync 里找不到要改的位置'; end if;
  if d2 <> d then execute d2; end if;
end $$;

-- ---------- 六、组织者待对应表 ----------
do $$
declare n int;
begin
  if to_regclass('public.seminar_organizer_pending') is null then return; end if;
  select count(*) into n from seminar_organizer_pending p
   where not exists (select 1 from seminar_organizer o where o.seminar = p.seminar and o.person_id = p.person_id);
  if n > 0 then
    raise notice '组织者待对应表还有 % 行没对上组织者，保留该表和触发器，请核对后另行处理', n;
    return;
  end if;
  drop trigger if exists organizer_pending on person;
  drop function if exists trg_organizer_pending();
  drop table seminar_organizer_pending;
end $$;

-- ---------- 七、视图 ----------
create or replace view api.project_member as
  select m.id, m.project_id, m.user_id, pr.name as user_name, m.joined_on, m.left_on,
         (select name from app_user where id = m.added_by) as added_by_name,
         case when m.left_on is null and m.user_id is not null then member_holding(m.project_id, m.user_id) else 0 end as holding,
         u.scholar_url,
         case when pr.status in ('active','offroll') then rank_label(pr.rank) end as rank_label,
         m.person_id, pr.name as person_name, (pr.user_id is not null) as linked
  from project_member m join person pr on pr.id = m.person_id left join app_user u on u.id = m.user_id
  where can_see_project(m.project_id) or (m.user_id = app_uid());

create or replace view api.recruit_interest as
  select i.id, i.project_id, p.name as project_name, i.user_id, pr.name as user_name, rank_label(coalesce(pr.rank, 'intern')) as rank_label,
         i.note, i.link, i.status, i.created_at, (i.user_id = app_uid()) as mine,
         i.person_id, pr.name as person_name
  from recruit_interest i join project p on p.id = i.project_id join person pr on pr.id = i.person_id
  where app_role() is not null and ((i.user_id = app_uid()) or has_perm('budget.project', i.project_id));

create or replace view api.trial as
  select t.id, t.project_id, p.name as project_name, p.layer, t.user_id, pr.name as user_name, rank_label(coalesce(pr.rank, 'intern')) as rank_label,
         t.mentor_id, (select name from app_user where id = t.mentor_id) as mentor_name,
         t.start_on, t.end_on, t.extended, t.task_title, t.task_detail, t.task_due, t.status,
         t.mid_note, t.mid_link, t.mid_at, t.mid_feedback, t.mid_feedback_at, t.final_note, t.final_link, t.final_at,
         t.conclusion, trial_label(t.conclusion) as conclusion_label, t.conclusion_note, t.concluded_at,
         case when t.status <> 'running' then 'done'
              when app_today() >= t.end_on then 'final'
              when t.mid_at is not null and t.mid_feedback_at is null then 'feedback'
              when app_today() - t.start_on >= 14 and t.mid_at is null then 'mid'
              else 'running' end as stage,
         (t.user_id = app_uid()) as mine, (t.mentor_id = app_uid()) as am_mentor, has_perm('budget.project', t.project_id) as can_manage,
         (t.user_id = app_uid() and t.conclusion = 'end' and t.concluded_at > now() - interval '7 days'
           and not exists (select 1 from motion m where m.ref_kind = 'trial_appeal' and m.ref_id = t.id)) as can_appeal,
         (select m.id from motion m where m.ref_kind = 'trial_appeal' and m.ref_id = t.id order by m.created_at desc limit 1) as appeal_motion_id,
         t.person_id, pr.name as person_name, (pr.user_id is not null) as linked
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id
  where app_role() is not null and ((t.user_id = app_uid()) or (t.mentor_id = app_uid()) or has_perm('budget.project', t.project_id));

create or replace view api.trial_filing as
  select t.id, p.name as project_name, pr.name as user_name, rank_label(coalesce(pr.rank, 'intern')) as rank_label,
         (select name from app_user where id = t.mentor_id) as mentor_name,
         t.start_on, t.end_on, trial_label(t.conclusion) as conclusion_label, t.conclusion, t.conclusion_note, t.concluded_at,
         t.person_id
  from trial t join project p on p.id = t.project_id join person pr on pr.id = t.person_id
  where app_role() is not null and t.status = 'done' and (council_voter(app_uid()) or council_chair() or (t.user_id = app_uid()) or (t.mentor_id = app_uid()));

-- 双选名单：名单和意向按档案找，没登录过的在岗人员进了名单也算已加入
create or replace view api.selection_roster as
  select p.id, p.user_id, p.name, p.kind, p.rank, rank_label(p.rank) as rank_label,
         case when p.user_id is not null and not coalesce(u.active, false) then 'inactive'
              when jsonb_array_length(j.projects) > 0 then 'joined'
              when p.user_id is null then 'unlinked'
              when jsonb_array_length(i.interests) > 0 then 'interested'
              else 'unselected' end as selection_status,
         j.projects, i.interests, p.id as person_id
  from person p
  left join app_user u on u.id = p.user_id
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'name', x.name, 'layer', x.layer, 'parent_name', x.parent_name,
                                                 'owner_name', x.owner_name, 'joined_on', x.joined_on) order by x.code), '[]'::jsonb) as projects
    from (select pr.id, pr.code, pr.name, pr.layer, parent.name as parent_name, owner.name as owner_name, m.joined_on
          from project_member m join project pr on pr.id = m.project_id
          left join project parent on parent.id = pr.parent_id left join app_user owner on owner.id = pr.owner_id
          where m.person_id = p.id and m.left_on is null and m.joined_on <= app_today() and pr.active and not pr.proposed
            and pr.kind <> 'public' and pr.layer in ('big','paper')) x) j
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'code', pr.code, 'name', pr.name) order by pr.code), '[]'::jsonb) as interests
    from recruit_interest r join project pr on pr.id = r.project_id
    where r.person_id = p.id and r.status = 'open' and pr.active and not pr.proposed and pr.kind <> 'public' and pr.layer in ('big','paper')) i
  where app_role() is not null and (has_perm('read.people') or has_perm('people.manage') or p.user_id = app_uid())
    and p.status in ('active','offroll') and p.left_on is null and (p.rank in ('intern','assistant') or p.kind = 'master');

-- 研讨会：组织者按档案列；id 仍是账号（没账号的为空），另给 person_id 和有没有登录过
create or replace view api.seminar as
  select s.code, s.name, s.seq, s.organizer_id,
         (select string_agg(pr.name, '、' order by pr.name) from seminar_organizer o join person pr on pr.id = o.person_id where o.seminar = s.code) as organizer_name,
         is_organizer(s.code) as mine, (app_role() = 'director') as can_set,
         (select coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', pr.name, 'person_id', o.person_id, 'linked', o.user_id is not null) order by pr.name), '[]'::jsonb)
            from seminar_organizer o join person pr on pr.id = o.person_id where o.seminar = s.code) as organizers,
         s.oral_minutes, s.poster_minutes, s.oral_target, s.poster_target,
         case when is_organizer(s.code) then s.chat_id end as chat_id,
         (select name from feishu_chat where id = s.chat_id) as chat_name,
         (s.chat_id is not null) as has_chat,
         exists (select 1 from calendar_title_map t where t.seminar = s.code) as on_calendar
  from seminar s
  where app_role() is not null;

-- 选人：在岗、非编的档案（含还没有账号的），对应了账号的账号须启用
create or replace view api.person_pick as
  select p.id, p.name, p.rank, rank_label(p.rank) as rank_label, p.kind, p.user_id, (p.user_id is not null) as linked
  from person p left join app_user u on u.id = p.user_id
  where app_role() is not null and p.status in ('active','offroll') and (p.user_id is null or u.active);

-- 人员档案：末尾加此人所在的名单、进行中的试做、组织的研讨会
create or replace view api.person as
  select p.id, p.name, p.no, p.kind, p.status, p.joined_on, p.left_on, p.edu, p.school, p.direction, p.mentor, p.note,
         p.user_id, u.name as account_name, u.active as account_active, (p.feishu_union_id is not null) as has_feishu,
         exists (select 1 from staff_assignment s where s.person_id = p.id) as has_pay, p.updated_at,
         p.ignore_note, p.ignored_at, (select name from app_user where id = p.ignored_by) as ignored_by_name,
         (select coalesce(jsonb_agg(jsonb_build_object('id', pj.id, 'code', pj.code, 'name', pj.name, 'layer', pj.layer, 'joined_on', m.joined_on) order by pj.code), '[]'::jsonb)
            from project_member m join project pj on pj.id = m.project_id where m.person_id = p.id and m.left_on is null) as units,
         (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'project_id', pj.id, 'code', pj.code, 'name', pj.name, 'end_on', t.end_on) order by t.end_on), '[]'::jsonb)
            from trial t join project pj on pj.id = t.project_id where t.person_id = p.id and t.status = 'running') as trials,
         (select coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.seq), '[]'::jsonb)
            from seminar_organizer o join seminar s on s.code = o.seminar where o.person_id = p.id) as organizes
  from person p left join app_user u on u.id = p.user_id
  where has_perm('read.people');

grant select on api.project_member, api.recruit_interest, api.trial, api.trial_filing, api.selection_roster, api.seminar, api.person_pick, api.person to app_api;
