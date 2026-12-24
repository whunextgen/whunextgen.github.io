-- 0720 人员的状态只有一条线（2026-12-23 定）
--   一、主档两份：人是 person，申请人是 candidate。各有一条状态线，取值用约束限定，能不能这样变由 status_allowed 一处说了算。
--       人：待入职 onboarding → 在岗 active（非编是在岗的标记，仍写 offroll）→ 已离开 left；待确认 pending、已忽略 ignored 只用于没有档案的登录账号。
--       申请人：待处理 new → 面试 interview → 待决定 deciding → 已录用 hired；没录用前任何一步可到不录用 reject、本人放弃 withdrawn。
--   二、状态只能由办理动作改（person_move、person_leave、cand_move），直接 update 的一律拦下；每次变动写一条 status_change，只增不改。
--   三、编辑档案（save_person_record）不再改状态；确认在岗、标非编、恢复在岗、确认入职、没来入职各有一个函数，都凭 people.manage。
--   四、不改任何人现在的状态，不发消息。
-- 指南：已同步（「人员」一节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0720：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、状态变动记录 ----------
create table status_change (
  id bigint generated always as identity primary key,
  obj_kind text not null check (obj_kind in ('person', 'candidate')),
  obj_id uuid not null,
  from_status text, to_status text not null,
  act text not null, reason text,
  ref_kind text, ref_id uuid,          -- 依据：center_decision、hr_exit、hr_application 一类
  actor uuid references app_user(id),  -- 空：系统或本人登录
  at timestamptz not null default now()
);
create index status_change_obj on status_change (obj_kind, obj_id, id);
comment on table status_change is '人和申请人的状态变动，两份主档共用；只增，不改不删';
alter table status_change enable row level security;

create function trg_status_change_keep() returns trigger language plpgsql as $$ begin
  -- 合并账号时把操作人换成合并后的账号，其余一律不许改
  if tg_op = 'UPDATE' and coalesce(current_setting('app.account_merge', true), '') = 'on' then return new; end if;
  raise exception '状态变动记录只增，不能改也不能删'; end $$;
-- 合并账号会把所有表里的旧账号换成新账号
select pg_temp.fn_sub('merge_user(uuid,uuid)', '  for f in select c.conrelid::regclass::text as tbl', '  perform set_config(''app.account_merge'', ''on'', true);
  for f in select c.conrelid::regclass::text as tbl');
select pg_temp.fn_sub('merge_user(uuid,uuid)', '  update app_user set feishu_open_id = null, feishu_union_id = null', '  perform set_config(''app.account_merge'', '''', true);
  update app_user set feishu_open_id = null, feishu_union_id = null');
create trigger status_change_keep before update or delete on status_change for each row execute function trg_status_change_keep();

-- 允许的变动。from 为空是新建
create function status_allowed(p_kind text, p_from text, p_to text) returns boolean language sql immutable as $$
  select case p_kind
    when 'person' then case coalesce(p_from, '')
      when '' then p_to in ('active', 'offroll', 'left', 'onboarding', 'pending')
      when 'pending' then p_to in ('active', 'offroll', 'onboarding', 'ignored')
      when 'ignored' then p_to = 'pending'
      when 'onboarding' then p_to in ('active', 'offroll', 'left')
      when 'active' then p_to in ('offroll', 'left')
      when 'offroll' then p_to in ('active', 'left')
      when 'left' then p_to in ('active', 'offroll', 'onboarding')
      else false end
    when 'candidate' then case coalesce(p_from, '')
      when '' then p_to in ('new', 'deciding')
      when 'new' then p_to in ('interview', 'deciding', 'reject', 'withdrawn')
      when 'interview' then p_to in ('new', 'deciding', 'reject', 'withdrawn')
      when 'deciding' then p_to in ('new', 'interview', 'hired', 'reject', 'withdrawn')
      when 'reject' then p_to = 'new'
      when 'withdrawn' then p_to = 'new'
      else false end
    else false end $$;

create function status_label(p_kind text, p_status text) returns text language sql immutable as $$
  select case p_kind || ':' || p_status
    when 'person:onboarding' then '待入职' when 'person:active' then '在岗' when 'person:offroll' then '在岗（非编）' when 'person:left' then '已离开'
    when 'person:pending' then '待确认' when 'person:ignored' then '已忽略'
    when 'candidate:new' then '待处理' when 'candidate:interview' then '面试' when 'candidate:deciding' then '待决定' when 'candidate:hired' then '已录用'
    when 'candidate:reject' then '不录用' when 'candidate:withdrawn' then '本人放弃'
    when 'candidate:hold' then '待定（旧）' when 'candidate:offer' then '已推荐加入（旧）' else coalesce(p_status, '—') end $$;

-- 办理动作的上下文：只有下面几个函数设它，触发器据此放行并记账
create function status_ctx(p_act text, p_reason text default null, p_ref_kind text default null, p_ref uuid default null) returns void language sql security definer set search_path = public as $$
  select set_config('app.status_ctx', case when p_act is null then '' else jsonb_strip_nulls(jsonb_build_object('act', p_act, 'reason', left(nullif(btrim(coalesce(p_reason, '')), ''), 500), 'ref_kind', p_ref_kind, 'ref_id', p_ref))::text end, true) $$;

create function trg_status_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := tg_argv[0]; c jsonb := nullif(current_setting('app.status_ctx', true), '')::jsonb;
begin
  if new.status is not distinct from old.status then return new; end if;
  if c is null then raise exception '状态只能由办理动作改，不能直接改成「%」', status_label(k, new.status); end if;
  if c->>'act' <> 'merge' and not status_allowed(k, old.status, new.status) then
    raise exception '「%」不能改为「%」', status_label(k, old.status), status_label(k, new.status);
  end if;
  return new;
end $$;
create function trg_status_log() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := tg_argv[0]; c jsonb := coalesce(nullif(current_setting('app.status_ctx', true), '')::jsonb, '{}');
begin
  if tg_op = 'UPDATE' then
    if new.status is not distinct from old.status then return null; end if;
    insert into status_change (obj_kind, obj_id, from_status, to_status, act, reason, ref_kind, ref_id, actor)
    values (k, new.id, old.status, new.status, coalesce(c->>'act', 'direct'), c->>'reason', c->>'ref_kind', (c->>'ref_id')::uuid, app_uid());
  else
    if not status_allowed(k, null, new.status) and coalesce(c->>'act', '') <> 'merge' then raise exception '新建时状态不能是「%」', status_label(k, new.status); end if;
    insert into status_change (obj_kind, obj_id, from_status, to_status, act, reason, ref_kind, ref_id, actor)
    values (k, new.id, null, new.status, coalesce(c->>'act', case when new.status = 'pending' then 'login' else 'create' end), c->>'reason', c->>'ref_kind', (c->>'ref_id')::uuid, app_uid());
  end if;
  return null;
end $$;

-- ---------- 二、人 ----------
alter table person drop constraint person_status_check;
alter table person add constraint person_status_check check (status in ('pending', 'ignored', 'onboarding', 'active', 'offroll', 'left'));
alter table person add column candidate_id uuid references candidate(id);
comment on column person.status is '待入职 onboarding → 在岗 active（非编 offroll）→ 已离开 left；pending、ignored 是没有档案的登录账号。只能由办理动作改';
comment on column person.candidate_id is '由哪位申请人录用而来（最近一次）；candidate.person_id 记着反向';
create trigger ab_status_guard before update of status on person for each row execute function trg_status_guard('person');
create trigger ab_status_log after insert or update of status on person for each row execute function trg_status_log('person');

select pg_temp.fn_sub('person_validate()', 'new.status not in (''pending'',''active'',''offroll'',''left'',''ignored'')', 'new.status not in (''pending'',''onboarding'',''active'',''offroll'',''left'',''ignored'')');
select pg_temp.fn_sub('person_validate()', '状态仅限待确认、在岗、非编、已离开或已忽略', '状态仅限待确认、已忽略、待入职、在岗、非编或已离开');
select pg_temp.fn_sub('person_validate()', 'new.status in (''active'',''offroll'')
     and exists (select 1 from person where name = new.name and id is distinct from new.id and status in (''active'',''offroll''))', 'new.status in (''onboarding'',''active'',''offroll'')
     and exists (select 1 from person where name = new.name and id is distinct from new.id and status in (''onboarding'',''active'',''offroll''))');
-- 待入职的人登录后账号可用：入职材料要由本人在正则里交
select pg_temp.fn_sub('trg_person_sync()', 'old.status in (''left'',''pending'',''ignored'') and new.status in (''active'',''offroll'')', 'old.status in (''left'',''pending'',''ignored'') and new.status in (''onboarding'',''active'',''offroll'')');
select pg_temp.fn_sub('link_person(uuid,uuid)', 'if was_pending and tgt.status in (''active'',''offroll'') then', 'if was_pending and tgt.status in (''onboarding'',''active'',''offroll'') then');
select pg_temp.fn_sub('login_feishu_before_onboarding(text,text,text,text)', 'feishu_union_id is null and status in (''active'',''offroll'')', 'feishu_union_id is null and status in (''onboarding'',''active'',''offroll'')');
select pg_temp.fn_sub('login_feishu_before_onboarding(text,text,text,text)', 'pr.id is not null and pr.status in (''active'',''offroll'')', 'pr.id is not null and pr.status in (''onboarding'',''active'',''offroll'')');
select pg_temp.fn_sub('hr_start_person_onboarding(uuid)', 'p.status not in(''active'',''offroll'')', 'p.status not in(''onboarding'',''active'',''offroll'')');

create function person_move(p_person uuid, p_to text, p_act text, p_reason text default null, p_ref_kind text default null, p_ref uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform status_ctx(p_act, p_reason, p_ref_kind, p_ref);
  update person set status = p_to, updated_at = now(), left_on = case when p_to = 'left' then coalesce(left_on, app_today()) end where id = p_person;
  perform status_ctx(null);
end $$;
comment on function person_move(uuid, text, text, text, text, uuid) is '内部：改人的状态并记账，不对外；权限由调用它的动作判断。离开走 person_leave';

select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '  update person set status = ''left''', '  perform status_ctx(case when p.status = ''onboarding'' then ''no_show'' else ''leave'' end, p_reason, ''via'', null);
  update person set status = ''left''');
select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '  perform set_config(''app.leave_ctx'', '''', true);', '  perform set_config(''app.leave_ctx'', '''', true); perform status_ctx(null);');
select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '  if p.status = ''left'' then return false; end if;', '  if p.status = ''left'' then return false; end if;
  if p.status in (''pending'', ''ignored'') then raise exception ''没有档案的账号不办离开：不是本中心人员的，请忽略''; end if;');
select pg_temp.fn_sub('ignore_person(uuid,text)', '  update person set', '  perform status_ctx(''ignore'', n);
  update person set');
select pg_temp.fn_sub('ignore_person(uuid,text)', 'updated_at = now() where id = p_person;', 'updated_at = now() where id = p_person;
  perform status_ctx(null);');
select pg_temp.fn_sub('feishu_union_found(text,text)', '    update person set status = ''ignored''', '    perform status_ctx(''ignore'', ''重复账号：飞书编号已并回原账号'');
    update person set status = ''ignored''');
select pg_temp.fn_sub('feishu_union_found(text,text)', '     where user_id = dup.id and status = ''pending'';', '     where user_id = dup.id and status = ''pending'';
    perform status_ctx(null);');
select pg_temp.fn_sub('unignore_person(uuid)', '  update person set', '  perform status_ctx(''unignore'');
  update person set');
select pg_temp.fn_sub('unignore_person(uuid)', 'updated_at = now() where id = p_person;', 'updated_at = now() where id = p_person;
  perform status_ctx(null);');
select pg_temp.fn_sub('hr_roster_apply(text,jsonb,text)', '    update person set name', '    perform status_ctx(''roster'', format(''名册导入（%s）'', p_source));
    update person set name');
select pg_temp.fn_sub('hr_roster_apply(text,jsonb,text)', '    where id = pid;
    if st', '    where id = pid;
    perform status_ctx(null);
    if st');

-- 编辑档案不改状态。新登记的可以直接写在岗、非编，或补录已离开的
create or replace function save_person_record(p_id uuid, p_no text, p_name text, p_kind text, p_status text, p_joined date, p_left date, p_edu text, p_school text, p_direction text, p_mentor text, p_note text, p_approver uuid default null, p_work_mode text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); no_ text := nullif(btrim(coalesce(p_no, '')), ''); k text := nullif(btrim(coalesce(p_kind, '')), '');
  s text := nullif(btrim(coalesce(p_status, '')), ''); old person; pid uuid; nx int; wm text := nullif(btrim(coalesce(p_work_mode, '')), '');
  t text[] := array[nullif(btrim(coalesce(p_edu, '')), ''), nullif(btrim(coalesce(p_school, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''),
                    nullif(btrim(coalesce(p_mentor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  perform need_perm('people.manage');
  if n = '' then raise exception '请填写姓名'; end if;
  if length(n) > 40 then raise exception '姓名不得超过 40 个字'; end if;
  if k is not null and k not in ('teacher','postdoc','phd','master','ra','ri','visitor','external') then
    raise exception '类别仅限教师、博士后、博士、硕士、研究助理、研究实习生、访问学生或外部人员';
  end if;
  if wm is not null and wm not in ('online','offline') then raise exception '工作方式仅限线上或线下'; end if;
  if exists (select 1 from person where name = n and id is distinct from p_id) then raise exception '已有名为「%」的人员，同名请加备注区分', n; end if;
  if no_ is not null and length(no_) > 20 then raise exception '编号不得超过 20 个字符'; end if;
  if no_ is not null and exists (select 1 from person where no = no_ and id is distinct from p_id) then raise exception '编号「%」已被占用', no_; end if;
  if exists (select 1 from unnest(t) x where length(x) > 300) then raise exception '学历、学校、研究方向、导师和备注每项不得超过 300 个字'; end if;
  if p_joined is not null and p_left is not null and p_left < p_joined then raise exception '离开日期不得早于加入日期'; end if;
  if p_id is null then
    s := coalesce(s, 'active');
    if s not in ('active','offroll','left') then raise exception '新登记的人员只能是在岗、非编或已离开（补录）；待入职的由录用产生'; end if;
    if no_ is null and k in ('ra','ri','master') then
      perform pg_advisory_xact_lock(hashtext('person_no'));
      select coalesce(max(substring(no from '-(\d+)$')::int), 0) + 1 into nx from person where no ~ '^[A-Za-z]+-\d+$';
      no_ := case k when 'ra' then 'RA' when 'ri' then 'RI' else 'Master' end || '-' || lpad(nx::text, 3, '0');
    end if;
    perform status_ctx('register', case when s = 'left' then '补录已离开的人员' end);
    insert into person (no, name, kind, status, joined_on, left_on, edu, school, direction, mentor, note, work_mode)
    values (no_, n, k, s, p_joined, case when s = 'left' then coalesce(p_left, app_today()) end, t[1], t[2], t[3], t[4], t[5], wm) returning id into pid;
    perform status_ctx(null);
    return pid;
  end if;
  select * into old from person where id = p_id for update;
  if not found then raise exception '人员档案不存在'; end if;
  if s is not null and s <> old.status then
    raise exception '修改档案不能改状态（现在是「%」）。%', status_label('person', old.status), case
      when old.status in ('pending','ignored') then '确认在岗请用 confirm_person'
      when old.status = 'onboarding' and s in ('active','offroll') then '确认入职请用 confirm_onboard'
      when s = 'left' then '离开请用 register_leave 登记，由中心负责人确认'
      when old.status = 'left' then '恢复在岗请用 restore_person'
      else '改非编请用 set_person_offroll' end;
  end if;
  update person set no = no_, name = n, kind = k, joined_on = p_joined, left_on = case when old.status = 'left' then coalesce(p_left, old.left_on) else old.left_on end,
    edu = t[1], school = t[2], direction = t[3], mentor = t[4], note = t[5], work_mode = wm, updated_at = now() where id = p_id;
  return p_id;
end $$;

-- 待确认的登录账号 → 在岗
create function confirm_person(p_person uuid, p_kind text default null, p_joined date default null, p_offroll boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare p person; k text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  perform need_perm('people.manage');
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status <> 'pending' then raise exception '「%」现在是「%」，%', p.name, status_label('person', p.status), case when p.status = 'ignored' then '先恢复为待确认（unignore_person）' else '不用确认' end; end if;
  if exists (select 1 from person where name = p.name and id <> p.id and status in ('onboarding','active','offroll')) then raise exception '已有名为「%」的在册人员：是同一人的请并入（link_person），不是的请先改名区分', p.name; end if;
  update person set kind = coalesce(k, kind), joined_on = coalesce(p_joined, joined_on) where id = p.id;
  perform person_move(p.id, case when coalesce(p_offroll, false) then 'offroll' else 'active' end, 'confirm');
end $$;

-- 非编标记
create function set_person_offroll(p_person uuid, p_offroll boolean) returns void language plpgsql security definer set search_path = public as $$
declare p person;
begin
  perform need_perm('people.manage');
  if p_offroll is null then raise exception '请选择是否非编'; end if;
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status not in ('active','offroll') then raise exception '只有在岗的人能标非编，「%」现在是「%」', p.name, status_label('person', p.status); end if;
  if (p.status = 'offroll') = p_offroll then return; end if;
  perform person_move(p.id, case when p_offroll then 'offroll' else 'active' end, 'offroll');
end $$;

-- 恢复在岗
create function restore_person(p_person uuid, p_reason text, p_offroll boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare p person; r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform need_perm('people.manage');
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status <> 'left' then raise exception '「%」现在是「%」，不用恢复', p.name, status_label('person', p.status); end if;
  if r is null then raise exception '请写明恢复在岗的理由'; end if;
  perform person_move(p.id, case when coalesce(p_offroll, false) then 'offroll' else 'active' end, 'restore', r);
end $$;

select expose('confirm_person(uuid,text,date,boolean)');
select expose('set_person_offroll(uuid,boolean)');
select expose('restore_person(uuid,text,boolean)');
insert into rbac_fn (fn, perm) values ('confirm_person', 'people.manage'), ('set_person_offroll', 'people.manage'), ('restore_person', 'people.manage'), ('save_person_record', 'people.manage') on conflict do nothing;

create view api.status_change with (security_barrier) as
  select s.id, s.obj_kind, s.obj_id, s.from_status, s.to_status, status_label(s.obj_kind, s.from_status) as from_label, status_label(s.obj_kind, s.to_status) as to_label, s.act, s.reason, s.ref_kind, s.ref_id,
    (select name from app_user where id = s.actor) as actor_name, s.at
  from status_change s
  where case s.obj_kind when 'person' then has_perm('read.people') or exists (select 1 from person p where p.id = s.obj_id and p.user_id = app_uid()) else has_perm('recruit.manage') end;
grant select on api.status_change to app_api;
