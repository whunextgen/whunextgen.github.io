-- 0727 工资表的校内外按那个月的学校身份带出；判断老师、博后、博士、硕士的地方改读学校身份（2026-12-23 定）
--   一、新读法：person_role_now(人)、user_role_now(账号)。有当前一段学校身份的取那一段；没有的取旧列里同样四种值。
--       研究助理、研究实习生、访问、外部、本科、在职都取空，与原来的判断结果相同。
--   二、工资表新加一行：校内外取那个月最后一天的学校身份；当月离开的取离开那天。月内换过身份的，以当月最后一天为准。
--       没有登记单位的留空（待补），财务可以手选，只对这一行有效，沿用名单时不带到下个月。已有的行不改。
--       校内外只记在工资条上，不影响金额、计入、提交、确认。
--   三、系统设置和名册导入改类别：已有学校身份的人改走换一段，免得两处对不上。
--   不改的：名义币、主线任务下达、公共设备申领，里面用到研究助理、研究实习生，见 docs/zhengze-kind-uses-1223.md。
-- 指南：已同步（「工资」一节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0727：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0727：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;

-- ---------- 一、现在的学校身份 ----------
create or replace function school_role4(p text) returns text language sql immutable as $$
  select case when p in ('teacher','postdoc','phd','master') then p end $$;

-- 登记为访问的取空：访问的博士原来就不算在博士里
create or replace function person_role_now(p_person uuid) returns text language sql stable security definer set search_path = public as $$
  select case when p.kind = 'visitor' then null when s.id is not null then school_role4(s.role) else school_role4(p.kind) end
  from person p left join person_school s on s.person_id = p.id and s.voided_at is null
    and coalesce(s.start_on <= app_today(), true) and coalesce(s.end_on >= app_today(), true)
  where p.id = p_person $$;

create or replace function user_role_now(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select case when u.kind = 'visitor' then null when s.id is not null then school_role4(s.role) else school_role4(u.kind) end
  from app_user u left join person p on p.user_id = u.id left join person_school s on s.person_id = p.id and s.voided_at is null
    and coalesce(s.start_on <= app_today(), true) and coalesce(s.end_on >= app_today(), true)
  where u.id = p_user limit 1 $$;

-- ---------- 二、改读处 ----------
select pg_temp.fn_sub('is_thesis_student(uuid)', 'u.kind in (''master'', ''phd'')', 'user_role_now(u.id) in (''master'', ''phd'')');
select pg_temp.fn_sub('thesis_add_senior(uuid)', '(select kind from app_user where id = p.owner_id)', 'user_role_now(p.owner_id)');
select pg_temp.fn_sub('thesis_need_senior(uuid)', 'o.kind = ''master''', 'user_role_now(o.id) = ''master''');
select pg_temp.fn_sub('thesis_need_senior(uuid)', 'u.kind in (''phd'', ''postdoc'')', 'user_role_now(u.id) in (''phd'', ''postdoc'')');
select pg_temp.fn_sub('dtask_item_done(uuid)', 'pp.kind in (''phd'', ''master'')', 'person_role_now(pp.id) in (''phd'', ''master'')');
select pg_temp.fn_sub('handover_reassign(text,text,uuid,uuid)', 'p.kind = ''phd''', 'person_role_now(p.id) = ''phd''');
select pg_temp.fn_sub('hr_teacher(uuid)', 'p.kind=''teacher''', 'person_role_now(p.id)=''teacher''');
select pg_temp.fn_sub('hr_set_interviewer(uuid,text,boolean)', 'p.kind in (''phd'',''master'')', 'person_role_now(p.id) in (''phd'',''master'')');
select pg_temp.fn_sub('hr_balanced_pair(text)', 'p.kind=''phd''', 'person_role_now(p.id)=''phd''');
select pg_temp.fn_sub('hr_direction_ready(text)', 'p.kind=''phd''', 'person_role_now(p.id)=''phd''');
select pg_temp.fn_sub('hr_interviewer_rank(text,text)', 'p.kind=', 'person_role_now(p.id)=');
select pg_temp.fn_sub('hr_action_v6(text,uuid,text,jsonb,integer)', 'p.kind=''phd''', 'person_role_now(p.id)=''phd''');
select pg_temp.fn_sub('hr_action_v1(text,uuid,text,jsonb,integer)', 'p.kind=''phd''', 'person_role_now(p.id)=''phd''');
select pg_temp.fn_sub('hr_save_group(uuid,text,uuid,text)', 'where id=p_leader and kind=''phd''', 'where id=p_leader and person_role_now(id)=''phd''');

select pg_temp.view_sub('api.thesis_overview', '(u.kind = ANY (ARRAY[''phd''::text, ''master''::text]))', '(user_role_now(u.id) = ANY (ARRAY[''phd''::text, ''master''::text]))');
select pg_temp.view_sub('api.hr_interview_load', '(p.kind = ANY (ARRAY[''phd''::text, ''master''::text]))', '(person_role_now(p.id) = ANY (ARRAY[''phd''::text, ''master''::text]))');
select pg_temp.view_sub('api.hr_navigation', 'person.kind = ''phd''::text', 'person_role_now(person.id) = ''phd''::text');
select pg_temp.view_sub('api.hr_option', 'p.kind = ''teacher''::text AS teacher', 'person_role_now(p.id) IS NOT DISTINCT FROM ''teacher''::text AS teacher');
select pg_temp.view_sub('api.hr_option', '(p.kind = ANY (ARRAY[''phd''::text, ''teacher''::text]))', '(person_role_now(p.id) = ANY (ARRAY[''phd''::text, ''teacher''::text]))');
select pg_temp.view_sub('api.arrange_person', 'AND kind IS DISTINCT FROM ''teacher''::text', 'AND person_role_now(id) IS DISTINCT FROM ''teacher''::text');
select pg_temp.view_sub('api.selection_roster', 'p.kind = ''master''::text', 'person_role_now(p.id) = ''master''::text');
-- 网页要用的：本人现在的学校身份；人事名单上每人的学校身份（kind 照旧带出）
select pg_temp.view_sub('api.me', 'AS has_salary', 'AS has_salary, user_role_now(app_user.id) AS school_role');
select pg_temp.view_sub('api.hr_people', 'u.active AS account_active', 'u.active AS account_active, person_role_now(p.id) AS school_role');

-- ---------- 三、改类别的两个旧入口 ----------
create or replace function person_school_now(p_person uuid) returns person_school language sql stable security definer set search_path = public as $$
  select s from person_school s where s.person_id = p_person and s.voided_at is null and coalesce(s.start_on <= app_today(), true) and coalesce(s.end_on >= app_today(), true) $$;

-- 内部：没有学校身份的照旧写类别；有的，老师、博后、博士、硕士从今天起换一段，单位、院系、导师沿用
create or replace function person_kind_put(p_person uuid, p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare p person; s person_school;
begin
  select * into p from person where id = p_person for update;
  s := person_school_now(p_person);
  if s.id is null then update person set kind = p_kind, updated_at = now() where id = p_person; return; end if;
  if p.kind is not distinct from p_kind then return; end if;
  if school_role4(p_kind) is not null then
    perform person_span_put('school', p_person, app_today(), null, jsonb_build_object('org', s.org, 'dept', s.dept, 'role', p_kind, 'mentor', s.mentor));
  elsif school_role4(s.role) is null and p_kind in ('ra','ri','external') and p.kind is distinct from 'visitor' then
    update person set kind = p_kind, updated_at = now() where id = p_person;
  end if;
  if (select kind from person where id = p_person) is distinct from p_kind then
    raise exception '「%」已登记学校身份或访问，类别由它们得出，请在「人员」里改', p.name;
  end if;
end $$;

select pg_temp.fn_sub('set_user_kind(uuid,text)', 'begin
  perform need_role', 'declare pid uuid;
begin
  perform need_role');
select pg_temp.fn_sub('set_user_kind(uuid,text)', 'update person set kind = p_kind, updated_at = now() where user_id = p_user;
  if not found then', 'select id into pid from person where user_id = p_user;
  if pid is not null then perform person_kind_put(pid, p_kind); else');
select pg_temp.fn_sub('hr_roster_apply(text,jsonb,text)', 'kind = item->>''kind'',', 'kind = case when (person_school_now(pid)).id is null then item->>''kind'' else kind end,');
select pg_temp.fn_sub('hr_roster_apply(text,jsonb,text)', '    perform status_ctx(null);
', '    perform status_ctx(null);
    if (person_school_now(pid)).id is not null then perform person_kind_put(pid, item->>''kind''); end if;
');

-- ---------- 四、工资表的校内外 ----------
-- 内部：那个月按学校身份是校内还是校外，单位没登记为空
create or replace function salary_campus_at(p_person uuid, p_month date) returns text language sql stable security definer set search_path = public as $$
  select a.campus from person p, lateral person_at(p.id, case when p.left_on >= p_month then least(p.left_on, (p_month + interval '1 month - 1 day')::date) else (p_month + interval '1 month - 1 day')::date end) a
  where p.id = p_person $$;

-- 内部：带出的为准；带不出的用手选的
create or replace function salary_campus_pick(p_person uuid, p_month date, p_campus text) returns text language plpgsql stable security definer set search_path = public as $$
declare c text := salary_campus_at(p_person, p_month);
begin
  if p_campus is not null and p_campus not in ('in', 'out') then raise exception '校内或校外填错了'; end if;
  if c <> p_campus then
    raise exception '%这个月按学校身份是%，不能手选；登记错了请人事更正', (select name from person where id = p_person), case c when 'in' then '校内' else '校外' end;
  end if;
  return coalesce(c, p_campus);
end $$;

select pg_temp.fn_sub('add_salary_line(date,uuid,text)', '  if p_campus is not null and p_campus not in (''in'', ''out'') then raise exception ''校内或校外填错了''; end if;
', '');
select pg_temp.fn_sub('add_salary_line(date,uuid,text)', 'coalesce(g.base, 0), p_campus, app_uid())', 'coalesce(g.base, 0), salary_campus_pick(p_person, p_month, p_campus), app_uid())');
select pg_temp.fn_sub('open_salary_month(date,boolean)', 'select l.person_id, l.campus from salary_line l', 'select l.person_id from salary_line l');
select pg_temp.fn_sub('open_salary_month(date,boolean)', 'add_salary_line(m, r.person_id, r.campus)', 'add_salary_line(m, r.person_id, null)');

-- 草稿里待补的一行：单位没登记的手选；后来登记了的，按登记的写
create or replace function set_salary_campus(p_line uuid, p_campus text) returns void language plpgsql security definer set search_path = public as $$
declare l salary_line;
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  update salary_line set campus = salary_campus_pick(l.person_id, l.month, nullif(p_campus, '')) where id = p_line;
end $$;

-- 草稿里每一行按学校身份应是校内还是校外；空的要手选。只给看得到工资的人
create or replace function salary_line_campus(p_line uuid) returns text language sql stable security definer set search_path = public as $$
  select salary_campus_at(l.person_id, l.month) from salary_line l where l.id = p_line and has_perm('salary.read') $$;
select pg_temp.view_sub('api.salary_line', 'b.bonuses
', 'b.bonuses,
        CASE
            WHEN m.status = ''draft''::text THEN salary_line_campus(l.id)
            ELSE NULL::text
        END AS campus_due
');

do $$ declare f text; r text; begin
  foreach f in array array['person_school_now(uuid)','person_kind_put(uuid,text)','salary_campus_at(uuid,date)','salary_campus_pick(uuid,date,text)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
select expose('school_role4(text)', 'person_role_now(uuid)', 'user_role_now(uuid)', 'set_salary_campus(uuid,text)', 'salary_line_campus(uuid)');
