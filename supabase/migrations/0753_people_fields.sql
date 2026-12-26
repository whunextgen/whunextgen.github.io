-- 0753 人员字段定稿（2026-12-26）
--   级别：加行政序列（十级到六级）。研究序列九级到四级就是 Intern 到 Director。只存级别；基本工资由级别带出，历史工资表一分不改。
--     行政不算主线、晋升、未安排研究单元，也不改网站上的人员条目；汇报给照级别规则，和研究序列一样归中心负责人。
--   学校身份：加小导师、专业、入学年份、预计毕业。
--   教育经历（person_education）：只记已毕业的，学历取最高的学位。在读的换了身份（毕业）时自动记一行。原来的「学历」文字留着。
--   合同（person_contract）：签约单位、类型、编号、起止、文件。文件由接口加密后存，和入职合同同一种写法；不依赖入职办理。
--   发放办法（person_pay）：基本工资、RA 算法、不发、未定。RA 算法只留选项，没有金额。
--   合同和工资只有 salary.read（中心负责人、财务岗）和本人看得到，读 person_private；person_card、people_list 不返回。
-- 可重跑；搬旧数据的几步只在第一次跑
-- 指南：已同步（web/src/guide.tsx「人员：名单和一个人的页」「工资」）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0753：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
select set_config('app.m0753', case when to_regclass('public.person_pay') is null then 'first' else '' end, false);

-- ---------- 一、级别 ----------
create or replace function rank_admin(p_rank text) returns boolean language sql immutable as $$ select coalesce(p_rank in ('admin_10','admin_9','admin_8','admin_7','admin_6'), false) $$;
create or replace function rank_label(p_rank text) returns text language sql immutable as $$
  select case p_rank when 'intern' then 'Intern（RI）' when 'assistant' then 'Assistant（RA）' when 'researcher' then 'Researcher'
    when 'rising_star' then 'Rising Star' when 'pi' then 'Principal Investigator（PI）' when 'director' then 'Director'
    when 'admin_10' then '行政十级' when 'admin_9' then '行政九级' when 'admin_8' then '行政八级' when 'admin_7' then '行政七级' when 'admin_6' then '行政六级' end
$$;
alter table person drop constraint if exists person_rank_check;
alter table person add constraint person_rank_check check (rank in ('intern','assistant','researcher','rising_star','pi','director','admin_10','admin_9','admin_8','admin_7','admin_6'));
alter table person_rank drop constraint if exists person_rank_rank_check;
alter table person_rank add constraint person_rank_rank_check check (rank in ('intern','assistant','researcher','rising_star','pi','director','admin_10','admin_9','admin_8','admin_7','admin_6'));

-- 行政没有研究序列里的高低：凡是「至少某一级」的都不算（原来比出来是空，有几处会当成够）
create or replace function user_rank_at_least(p_user uuid, p_rank text) returns boolean language sql stable security definer set search_path = public as $$
  select case when rank_admin(user_rank(p_user)) then false else rank_ord(user_rank(p_user)) >= rank_ord(p_rank) end $$;
select pg_temp.fn_sub('set_rank(uuid,text,text)', '级别不在六级之内', '没有这个级别');
-- 旧的「研究助理、研究实习生」一栏：行政的空着
create or replace function person_kind_from(p_role text, p_visiting boolean, p_rank text, p_old text) returns text language sql immutable as $$
  select case when p_visiting then 'visitor' when p_role in ('teacher','postdoc','phd','master') then p_role when p_old = 'external' then p_old when rank_admin(p_rank) then null when p_old in ('ra','ri') then p_old
    when p_role is null and p_old is null then null when p_rank is null or p_rank = 'intern' then 'ri' else 'ra' end $$;
select pg_temp.fn_sub('person_spans_sync(uuid)', 'else p.kind end;', $x$when rank_admin(p.rank) and p.kind in ('ra','ri') then null else p.kind end;$x$);
-- 主线任务：开题只给研究序列；行政的任务逾期不下调、不排面谈、不办离开。岗位职责照旧
select pg_temp.fn_sub('duty_issue()', 'from person p where p.user_id is not null and p.joined_on is not null', 'from person p where p.user_id is not null and p.joined_on is not null and not rank_admin(p.rank)');
select pg_temp.fn_sub('dtask_late_take(uuid)', $x$or pr.rank = 'director' or pr.away_since is not null then$x$, $x$or pr.rank = 'director' or pr.away_since is not null or (rank_admin(pr.rank) and tk.post is null) then$x$);
-- 网站的人员条目没有行政这一类，改成行政级别时不改网站
select pg_temp.fn_sub('site_on_person(object_event)', $x$and e.obj_id is not null;$x$, $x$and e.obj_id is not null and not (e.event in ('joined', 'rank_changed') and exists (select 1 from person where id = e.obj_id and rank_admin(rank)));$x$);
-- 汇报给：级别规则照顾到行政，不用另外写进规则
select pg_temp.fn_sub('person_reports()', 'left join rule k on p.rank = any(k.ranks) and k.to_id <> p.id', 'left join rule k on (p.rank = any(k.ranks) or rank_admin(p.rank)) and k.to_id <> p.id');
select pg_temp.fn_sub('report_rule_set(uuid,text[])', 'if q.rank = any(p_ranks) then', 'if q.rank = any(p_ranks) or rank_admin(q.rank) then');
select pg_temp.fn_sub('b_on_rank_changed(object_event)', '请核对工资职级', '基本工资随级别变，请核对');
select pg_temp.fn_sub('b_on_rank_changed(object_event)', '''核对职级''', '''核对''');
do $$ declare d text := pg_get_viewdef('public.todo_src_b_rank_pay'::regclass); begin
  if position('核对工资职级' in d) > 0 then execute 'create or replace view public.todo_src_b_rank_pay as ' || replace(d, '核对工资职级', '核对基本工资'); end if; end $$;

-- ---------- 二、学校身份 ----------
alter table person_school add column if not exists co_mentor text check (length(co_mentor) between 1 and 300);
alter table person_school add column if not exists major text check (length(major) between 1 and 300);
alter table person_school add column if not exists enroll_year int check (enroll_year between 1950 and 2100);
alter table person_school add column if not exists grad_on date;
alter table person_school drop constraint if exists person_school_check2;
alter table person_school add constraint person_school_check2 check (num_nonnulls(org, dept, role, mentor, co_mentor) > 0);
alter table person_school drop constraint if exists person_school_study;
alter table person_school add constraint person_school_study check (extract(year from grad_on) >= enroll_year and (num_nonnulls(major, enroll_year, grad_on) = 0 or coalesce(role in ('phd','master','undergrad'), false)));

-- 年月：写 YYYY-MM 或 YYYY-MM-DD，都存成当月 1 日
create or replace function ym_day(p text) returns date language plpgsql immutable as $$
declare x text := nullif(btrim(coalesce(p, '')), '');
begin
  if x is null then return null; end if;
  if x !~ '^\d{4}-\d{2}(-\d{2})?$' then raise exception '年月写成 YYYY-MM'; end if;
  return (left(x, 7) || '-01')::date;
exception when datetime_field_overflow or invalid_datetime_format then raise exception '年月写成 YYYY-MM';
end $$;
-- 入学年份：只收四位数的年
create or replace function year_int(p text) returns int language plpgsql immutable as $$
declare x text := nullif(btrim(coalesce(p, '')), '');
begin
  if x is null then return null; end if;
  if x !~ '^\d{4}$' or x::int not between 1950 and 2100 then raise exception '入学年份写成四位数，如 2024'; end if;
  return x::int;
end $$;
create or replace function school_role_ord(p_role text) returns int language sql immutable as $$ select case p_role when 'undergrad' then 1 when 'master' then 2 when 'phd' then 3 when 'postdoc' then 4 when 'staff' then 4 when 'teacher' then 4 end $$;
-- 新加的四格：整理写法、核对。p_drop 为真时，不在读的把后三格清掉，不报错
create or replace function school_extra(f jsonb, p_drop boolean) returns jsonb language plpgsql immutable as $$
declare m text := nullif(btrim(f ->> 'major'), ''); e int := year_int(f ->> 'enroll_year'); g date := ym_day(f ->> 'grad_on');
begin
  if coalesce(f ->> 'role', '') not in ('phd','master','undergrad') and num_nonnulls(m, e, g) > 0 then
    if not p_drop then raise exception '在读的才填专业、入学年份和预计毕业：先把学校身份选成博士、硕士或本科'; end if;
    m := null; e := null; g := null;
  end if;
  if extract(year from g) < e then raise exception '预计毕业要在入学之后'; end if;
  return jsonb_build_object('co_mentor', nullif(btrim(f ->> 'co_mentor'), ''), 'major', m, 'enroll_year', e, 'grad_on', g);
end $$;
-- 「某某（小导师：某某）」拆成两格
create or replace function mentor_split(f jsonb) returns jsonb language sql immutable as $$
  select case when x is null or nullif(btrim(f ->> 'co_mentor'), '') is not null then f else f || jsonb_build_object('mentor', x[1], 'co_mentor', x[2]) end
  from (select regexp_match(btrim(f ->> 'mentor'), '^(.*?\S)\s*[（(]\s*小导师\s*[：:]\s*(\S.*?)\s*[）)]$') as x) z $$;
create or replace function person_school_more(p_person uuid, p_day date) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('co_mentor', s.co_mentor, 'major', s.major, 'enroll_year', s.enroll_year, 'grad_on', s.grad_on) from person_school s
    where s.person_id = p_person and s.voided_at is null and coalesce(s.start_on <= p_day, true) and coalesce(s.end_on >= p_day, true) limit 1), '{"co_mentor":null,"major":null,"enroll_year":null,"grad_on":null}'::jsonb) $$;

-- 换学校身份：四格原样写；新加的四格没有写明的，单位和身份没变就沿用
create or replace function person_school_put(p_person uuid, p_start date, p_fields jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a record; b record; r uuid; f jsonb := mentor_split(coalesce(p_fields, '{}')); s person_school; k text;
begin
  perform need_perm('people.manage');
  for k in select unnest(array['org','dept','role','mentor']) loop f := f || jsonb_build_object(k, nullif(btrim(f ->> k), '')); end loop;
  if f ->> 'role' is not null and school_role_label(f ->> 'role') is null then raise exception '学校身份只能是 teacher 老师、postdoc 博后、phd 博士、master 硕士、undergrad 本科、staff 在职'; end if;
  select * into s from person_school x where x.person_id = p_person and x.voided_at is null order by x.start_on desc nulls last limit 1;
  if s.role is not distinct from f ->> 'role' and s.org is not distinct from f ->> 'org' then
    f := jsonb_build_object('co_mentor', s.co_mentor, 'major', s.major, 'enroll_year', s.enroll_year, 'grad_on', s.grad_on) || f;
  end if;
  f := f || school_extra(f, false);
  select * into a from person_at(p_person, app_today());
  r := person_span_put('school', p_person, p_start, null, (select jsonb_object_agg(x, f -> x) from unnest(array['org','dept','role','mentor','co_mentor','major','enroll_year','grad_on']) x));
  select * into b from person_at(p_person, app_today());
  if a.role <> b.role then perform payroll_check_open(p_person, 'kind_changed', format('学校身份：%s → %s', school_role_label(a.role), school_role_label(b.role))); end if;
  return r;
end $$;
create or replace function person_school_set(p_person uuid, p_start date, p_org text default null, p_dept text default null, p_role text default null, p_mentor text default null) returns uuid language sql security definer set search_path = public as $$
  select person_school_put(p_person, p_start, jsonb_build_object('org', p_org, 'dept', p_dept, 'role', p_role, 'mentor', p_mentor)) $$;
select pg_temp.fn_sub('person_span_set(text,uuid,uuid,date,date,jsonb)', $x$person_school_set(p_person, p_start, p_fields ->> 'org', p_fields ->> 'dept', p_fields ->> 'role', p_fields ->> 'mentor')$x$, 'person_school_put(p_person, p_start, p_fields)');
-- 旧列被别处改了，新的一段沿用没变的几格
select pg_temp.fn_sub('trg_person_spans()', $x$    fill := s.id is null or not$x$, $x$    b := b || jsonb_build_object('co_mentor', s.co_mentor); if role_ is not distinct from s.role then b := b || jsonb_build_object('major', s.major, 'enroll_year', s.enroll_year, 'grad_on', s.grad_on); end if;
    fill := s.id is null or not$x$);
select pg_temp.fn_sub('person_span_fix(text,uuid,jsonb,text)', $x$array['org','dept','role','mentor'] when 'mode'$x$, $x$array['org','dept','role','mentor','co_mentor','major','enroll_year','grad_on'] when 'mode'$x$);
select pg_temp.fn_sub('person_span_fix(text,uuid,jsonb,text)', $x$  begin d1 := nullif(b ->> 'start_on', '')$x$, $x$  if p_part = 'school' and not rm then if p_fields ? 'mentor' and not p_fields ? 'co_mentor' then b := mentor_split(b); end if; b := b || school_extra(b, not p_fields ?| array['major','enroll_year','grad_on']); end if;
  begin d1 := nullif(b ->> 'start_on', '')$x$);

do $$ declare f text; begin foreach f in array array['person_spans()','person_spans_of(uuid)'] loop
  perform pg_temp.fn_sub(f, $x$case when s.mentor is not null then '导师：' || s.mentor end as detail$x$, $x$nullif(concat_ws(' · ', '导师：' || s.mentor, '小导师：' || s.co_mentor, s.major, s.enroll_year || ' 年入学', to_char(s.grad_on, 'YYYY-MM') || ' 预计毕业'), '') as detail$x$);
  perform pg_temp.fn_sub(f, $x$'mentor', s.mentor, 'start_on'$x$, $x$'mentor', s.mentor, 'co_mentor', s.co_mentor, 'major', s.major, 'enroll_year', s.enroll_year, 'grad_on', s.grad_on, 'start_on'$x$);
end loop; end $$;
select pg_temp.fn_sub('person_day(uuid,date)', 'to_jsonb(z) || jsonb_build_object(''rank_label''', 'to_jsonb(z) || person_school_more(p.id, d) || jsonb_build_object(''rank_label''');

-- ---------- 三、教育经历 ----------
create table if not exists person_education (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  school text check (length(school) between 1 and 300), dept text check (length(dept) between 1 and 300), major text check (length(major) between 1 and 300),
  degree text not null check (degree in ('associate','bachelor','master','phd')), enroll_year int check (enroll_year between 1950 and 2100), grad_on date, check (extract(year from grad_on) >= enroll_year),
  span_id uuid references person_school(id) on delete set null, voided_at timestamptz, void_note text, created_by uuid references app_user(id), created_at timestamptz not null default now());
create index if not exists person_education_person on person_education(person_id);
create unique index if not exists person_education_span on person_education(span_id);
create or replace function degree_label(p text) returns text language sql immutable as $$ select case p when 'associate' then '大专' when 'bachelor' then '本科' when 'master' then '硕士' when 'phd' then '博士' end $$;
create or replace function person_degree(p_person uuid) returns text language sql stable security definer set search_path = public as $$
  select degree from person_education where person_id = p_person and voided_at is null order by array_position(array['phd','master','bachelor','associate'], degree) limit 1 $$;
create or replace function person_education_save(p_id uuid, p_person uuid, p_fields jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare o person_education; f jsonb; k text; e int; g date; r uuid;
begin
  perform need_perm('people.manage');
  if jsonb_typeof(p_fields) is distinct from 'object' then raise exception '要填的内容须是对象'; end if;
  for k in select jsonb_object_keys(p_fields) loop if k not in ('school','dept','major','degree','enroll_year','grad_on') then raise exception '没有「%」这一项；可用：school、dept、major、degree、enroll_year、grad_on', k; end if; end loop;
  if p_id is not null then
    select * into o from person_education where id = p_id and voided_at is null for update;
    if not found then raise exception '没有这一段教育经历'; end if;
  elsif not exists (select 1 from person where id = p_person and status not in ('pending','ignored')) then raise exception '没有这个人，或还没有确认在岗'; end if;
  f := coalesce(to_jsonb(o), '{}') || p_fields; e := year_int(f ->> 'enroll_year'); g := ym_day(f ->> 'grad_on');
  if degree_label(f ->> 'degree') is null then raise exception '学位只能是 associate 大专、bachelor 本科、master 硕士、phd 博士'; end if;
  if extract(year from g) < e then raise exception '毕业要在入学之后'; end if;
  if g > app_today() then raise exception '教育经历只记已经毕业的；在读的填在学校身份里'; end if;
  if p_id is null then
    insert into person_education(person_id, school, dept, major, degree, enroll_year, grad_on, created_by) values (p_person, nullif(btrim(f ->> 'school'), ''), nullif(btrim(f ->> 'dept'), ''), nullif(btrim(f ->> 'major'), ''), f ->> 'degree', e, g, app_uid()) returning id into r;
    return r;
  end if;
  update person_education set school = nullif(btrim(f ->> 'school'), ''), dept = nullif(btrim(f ->> 'dept'), ''), major = nullif(btrim(f ->> 'major'), ''), degree = f ->> 'degree', enroll_year = e, grad_on = g where id = p_id;
  return p_id;
end $$;
create or replace function person_education_remove(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('people.manage');
  update person_education set voided_at = now(), void_note = coalesce(nullif(btrim(p_note), ''), '不是这个人的，或记错了') where id = p_id and voided_at is null;
  if not found then raise exception '没有这一段教育经历'; end if;
end $$;
-- 在读的往上换了身份，就是毕业了：刚结束的那一段记成一行。更正和离开不算
create or replace function trg_person_graduated() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.replaces is not null or new.start_on is null or new.voided_at is not null then return null; end if;
  insert into person_education(person_id, school, dept, major, degree, enroll_year, grad_on, span_id, created_by)
  select s.person_id, s.org, s.dept, s.major, case s.role when 'undergrad' then 'bachelor' else s.role end, s.enroll_year, case when extract(year from new.start_on) >= s.enroll_year or s.enroll_year is null then date_trunc('month', new.start_on)::date end, s.id, app_uid()
    from person_school s where s.person_id = new.person_id and s.voided_at is null and s.id <> new.id and s.end_on = new.start_on - 1 and s.role in ('phd','master','undergrad') and school_role_ord(new.role) > school_role_ord(s.role)
  on conflict (span_id) do nothing;
  return null;
end $$;
drop trigger if exists graduated on person_school;
create trigger graduated after insert on person_school for each row execute function trg_person_graduated();

-- ---------- 四、发放办法、基本工资 ----------
create table if not exists person_pay (
  person_id uuid primary key references person(id) on delete cascade, way text not null default 'undecided' check (way in ('base','ra','none','undecided')),
  note text, note_rank text, updated_by uuid references app_user(id), updated_at timestamptz not null default now());
create or replace function pay_way_label(p text) returns text language sql immutable as $$ select case p when 'base' then '基本工资' when 'ra' then 'RA 算法' when 'none' then '不发' when 'undecided' then '未定' end $$;
create or replace function grade_rank(p_track text, p_grade text) returns text language sql immutable as $$
  select case p_track when 'research' then case btrim(p_grade) when '九级' then 'intern' when '八级' then 'assistant' when '七级' then 'researcher' when '六级' then 'rising_star' when '五级' then 'pi' when '四级' then 'director' end
    when 'admin' then case btrim(p_grade) when '十级' then 'admin_10' when '九级' then 'admin_9' when '八级' then 'admin_8' when '七级' then 'admin_7' when '六级' then 'admin_6' end end $$;
-- 这个人的基本工资：发放办法是「基本工资」的，取级别对应的那一行
create or replace function pay_of(p_person uuid) returns table (way text, grade_id uuid, base numeric) language sql stable security definer set search_path = public as $$
  select coalesce(y.way, 'undecided'), g.id, g.base from person p left join person_pay y on y.person_id = p.id
    left join pay_grade g on y.way = 'base' and g.active and grade_rank(g.track, g.grade) = p.rank where p.id = p_person $$;
-- 编工资表时的提示，只提示不拦。基本工资给谁：全职的学生（写了 pay_base_mentor 的，还要是这位老师的）和行政
create or replace function pay_hint(p_person uuid) returns text language sql stable security definer set search_path = public as $$
  select case y.way when 'ra' then 'RA 算法还没有定，基本工资记 0' when 'undecided' then '发放办法还没有定，基本工资记 0'
    when 'base' then nullif(concat_ws('；', case when n.note_rank = p.rank then n.note end, case when y.grade_id is null then '这一级还没有填基本工资，记 0' end,
      case when not rank_admin(p.rank) and not coalesce(a.load = 'full' and a.role in ('phd','master','undergrad') and (m.who is null or btrim(a.mentor) = m.who), false) then format('不是全职的%s学生，也不是行政', coalesce(m.who, '')) end), '') end
  from person p cross join lateral pay_of(p.id) y cross join lateral person_at(p.id, app_today()) a left join person_pay n on n.person_id = p.id
    cross join (select nullif(btrim((select value #>> '{}' from path_param where key = 'pay_base_mentor')), '') as who) m where p.id = p_person $$;
create or replace function person_pay_set(p_people uuid[], p_way text) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_perm('salary.manage');
  if pay_way_label(p_way) is null then raise exception '发放办法只能是 base 基本工资、ra RA 算法、none 不发、undecided 未定'; end if;
  if coalesce(cardinality(p_people), 0) = 0 then raise exception '请选择人员'; end if;
  if exists (select 1 from unnest(p_people) x where not exists (select 1 from person where id = x)) then raise exception '没有这份人员档案'; end if;
  insert into person_pay(person_id, way, updated_by) select distinct x, p_way, app_uid() from unnest(p_people) x
    on conflict (person_id) do update set way = excluded.way, note = null, note_rank = null, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  update rank_change set pay_checked_at = now(), pay_checked_by = app_uid() where person_id = any(p_people) and pay_checked_at is null;
  return n;
end $$;
-- 基本工资只给哪位老师的学生：空是不限
create or replace function pay_rule_set(p_mentor text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('salary.manage');
  if nullif(btrim(p_mentor), '') is null then delete from path_param where key = 'pay_base_mentor'; return; end if;
  insert into path_param(key, value) values ('pay_base_mentor', to_jsonb(btrim(p_mentor))) on conflict (key) do update set value = excluded.value;
end $$;
-- 旧的动作照收：给的是这个人级别对应的那一行，就是「基本工资」；0 元的是「不发」；空是「未定」。和级别对不上的不收
create or replace function set_person_grade(p_person uuid, p_grade uuid) returns void language plpgsql security definer set search_path = public as $$
declare g pay_grade; p person;
begin
  perform need_perm('salary.manage');
  select * into p from person where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  if p_grade is not null then
    select * into g from pay_grade where id = p_grade;
    if g.id is null or (not g.active and g.base > 0) then raise exception '这一级不存在或已停用'; end if;
    if g.base > 0 and grade_rank(g.track, g.grade) is distinct from p.rank then
      raise exception '基本工资跟着级别走：%现在是 %，和「%」对不上。先由中心负责人改级别', p.name, rank_label(p.rank), pay_grade_label(g);
    end if;
  end if;
  update person set pay_grade_id = p_grade, updated_at = now() where id = p_person;
  perform person_pay_set(array[p_person], case when p_grade is null then 'undecided' when g.base > 0 then 'base' else 'none' end);
end $$;
select pg_temp.fn_sub('save_pay_grade(uuid,text,text,numeric,boolean)', '请填写职级', '请选择级别');
select pg_temp.fn_sub('save_pay_grade(uuid,text,text,numeric,boolean)', '这一档职级已经有了', '这一级的基本工资已经有了');
select pg_temp.fn_sub('save_pay_grade(uuid,text,text,numeric,boolean)', '没有这一档职级', '没有这一级的基本工资');
select pg_temp.fn_sub('add_salary_line(date,uuid,text)', $x$  -- 没定职级或职级已停用：基本工资记 0，奖金由财务岗另设
  select * into g from pay_grade where id = pr.pay_grade_id and active;$x$, $x$  -- 基本工资由级别带出（0753）；发放办法不是「基本工资」的记 0，奖金由财务岗另设
  select x.* into g from pay_of(p_person) y join pay_grade x on x.id = y.grade_id;$x$);
select pg_temp.fn_sub('add_salary_line(date,uuid,text)', 'case when g.id is not null then pay_grade_label(g) end,', 'rank_label(pr.rank),');

create or replace view api.pay_grade as
  select g.id, g.track, g.grade, pay_grade_label(g.*) as label, g.base, g.active,
    (select count(*)::integer from person p join person_pay y on y.person_id = p.id where y.way = 'base' and p.rank = grade_rank(g.track, g.grade) and p.status in ('active','offroll')) as people,
    u.name as updated_by_name, g.updated_at, grade_rank(g.track, g.grade) as rank, rank_label(grade_rank(g.track, g.grade)) as rank_label
  from pay_grade g left join app_user u on u.id = g.updated_by where has_perm('salary.read');
create or replace view api.salary_people as
  select p.id, p.name, p.kind, p.status, y.grade_id as pay_grade_id, rank_label(p.rank) as grade_label, y.base::numeric(12,2) as base, p.rank, y.way, pay_way_label(y.way) as way_label, pay_hint(p.id) as hint
  from person p cross join lateral pay_of(p.id) y where p.status in ('active','offroll') and has_perm('salary.read');

-- ---------- 五、合同 ----------
create table if not exists person_contract (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  party text check (length(party) between 1 and 200), kind text check (kind in ('劳动合同','劳务合同','聘用合同','实习协议','其他')), no text check (length(no) between 1 and 80),
  start_on date, end_on date, check (end_on >= start_on), check (num_nonnulls(party, kind, no, start_on, end_on) > 0),
  voided_at timestamptz, void_note text, created_by uuid references app_user(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists person_contract_person on person_contract(person_id);
-- 文件单独一张表，不进改动记录：里面是密文，解密只在接口里
create table if not exists person_contract_doc (contract_id uuid primary key references person_contract(id) on delete cascade, filename text not null, mime text not null, sealed text not null, created_by uuid references app_user(id), created_at timestamptz not null default now());
create or replace function pay_sees(p_person uuid) returns boolean language sql stable security definer set search_path = public as $$
  select has_perm('salary.read') or exists (select 1 from person where id = p_person and user_id = app_uid()) $$;
create or replace function person_contract_save(p_id uuid, p_person uuid, p_fields jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare o person_contract; f jsonb; k text; a date; b date; r uuid;
begin
  perform need_perm('salary.manage');
  if jsonb_typeof(p_fields) is distinct from 'object' then raise exception '要填的内容须是对象'; end if;
  for k in select jsonb_object_keys(p_fields) loop if k not in ('party','kind','no','start_on','end_on') then raise exception '合同里没有「%」这一项；可用：party、kind、no、start_on、end_on', k; end if; end loop;
  if p_id is not null then
    select * into o from person_contract where id = p_id and voided_at is null for update;
    if not found then raise exception '没有这份合同'; end if;
  elsif not exists (select 1 from person where id = p_person and status not in ('pending','ignored')) then raise exception '没有这个人，或还没有确认在岗'; end if;
  f := coalesce(to_jsonb(o), '{}') || p_fields;
  begin a := nullif(btrim(f ->> 'start_on'), '')::date; b := nullif(btrim(f ->> 'end_on'), '')::date; exception when others then raise exception '日期写成 YYYY-MM-DD'; end;
  if b < a then raise exception '到期日不能早于起始日'; end if;
  if nullif(btrim(f ->> 'kind'), '') is not null and btrim(f ->> 'kind') not in ('劳动合同','劳务合同','聘用合同','实习协议','其他') then raise exception '合同类型只能是劳动合同、劳务合同、聘用合同、实习协议、其他'; end if;
  if num_nonnulls(nullif(btrim(f ->> 'party'), ''), nullif(btrim(f ->> 'kind'), ''), nullif(btrim(f ->> 'no'), ''), a, b) = 0 then raise exception '合同至少填一项'; end if;
  if p_id is null then
    insert into person_contract(person_id, party, kind, no, start_on, end_on, created_by) values (p_person, nullif(btrim(f ->> 'party'), ''), nullif(btrim(f ->> 'kind'), ''), nullif(btrim(f ->> 'no'), ''), a, b, app_uid()) returning id into r;
    return r;
  end if;
  update person_contract set party = nullif(btrim(f ->> 'party'), ''), kind = nullif(btrim(f ->> 'kind'), ''), no = nullif(btrim(f ->> 'no'), ''), start_on = a, end_on = b, updated_at = now() where id = p_id;
  return p_id;
end $$;
create or replace function person_contract_remove(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('salary.manage');
  update person_contract set voided_at = now(), void_note = coalesce(nullif(btrim(p_note), ''), '登记错了') where id = p_id and voided_at is null;
  if not found then raise exception '没有这份合同'; end if;
end $$;
-- 合同文件：p_file 空是取，不空是存。只给接口（/api/hr/person-contract）用，不在 rpc 里；入职时传的合同也从这里取
create or replace function person_contract_doc_io(p_id uuid, p_file jsonb default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare w uuid; d jsonb;
begin
  if p_file is not null then
    perform need_perm('salary.manage');
    if not exists (select 1 from person_contract where id = p_id and voided_at is null) then raise exception '没有这份合同'; end if;
    if nullif(p_file ->> 'sealed', '') is null or nullif(p_file ->> 'filename', '') is null then raise exception '没有收到合同文件'; end if;
    insert into person_contract_doc(contract_id, filename, mime, sealed, created_by) values (p_id, left(p_file ->> 'filename', 160), 'application/pdf', p_file ->> 'sealed', app_uid())
      on conflict (contract_id) do update set filename = excluded.filename, mime = excluded.mime, sealed = excluded.sealed, created_by = excluded.created_by, created_at = now();
    insert into hr_event(object_kind, object_id, actor_id, action) values ('contract', p_id, app_uid(), 'upload');
    return jsonb_build_object('ok', true);
  end if;
  select c.person_id, jsonb_build_object('filename', x.filename, 'mime', x.mime, 'sealed', x.sealed) into w, d from person_contract c join person_contract_doc x on x.contract_id = c.id where c.id = p_id and c.voided_at is null;
  if w is null then select f.person_id, jsonb_build_object('filename', f.filename, 'mime', f.mime, 'sealed', f.sealed) into w, d from hr_contract_file f where f.id = p_id; end if;
  if w is null or not pay_sees(w) then raise exception '没有这份合同文件' using errcode = '42501'; end if;
  insert into hr_event(object_kind, object_id, actor_id, action) values ('contract', p_id, app_uid(), 'download');
  return d;
end $$;
-- 合同和工资：只有中心负责人、财务岗、本人
create or replace function person_private(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p person; y record; ed boolean := has_perm('salary.manage');
begin
  if p_id is null then select * into p from person where user_id = app_uid(); else select * into p from person where id = p_id; end if;
  if p.id is null or not pay_sees(p.id) then return jsonb_build_object('scope', 'none', 'note', '合同和工资只有中心负责人、财务岗和本人看得到'); end if;
  select * into y from pay_of(p.id);
  return jsonb_build_object('scope', case when has_perm('salary.read') then 'all' else 'self' end, 'edit', ed, 'way', y.way, 'base', y.base, 'hint', case when has_perm('salary.read') then pay_hint(p.id) end,
    'contracts', coalesce((select jsonb_agg(z.j order by z.d desc nulls last, z.j ->> 'id') from (
      select c.start_on as d, jsonb_build_object('id', c.id, 'party', c.party, 'kind', c.kind, 'no', c.no, 'start_on', c.start_on, 'end_on', c.end_on, 'file', x.filename, 'edit', ed) as j from person_contract c left join person_contract_doc x on x.contract_id = c.id where c.person_id = p.id and c.voided_at is null
      union all select (r.data ->> 'start_on')::date, jsonb_build_object('id', f.id, 'party', null, 'kind', '入职合同', 'no', null, 'start_on', r.data ->> 'start_on', 'end_on', r.data ->> 'end_on', 'file', f.filename, 'edit', false)
        from hr_contract_file f left join lateral (select h.data from hr_record h where h.person_id = f.person_id and h.kind = 'contract' and h.data ->> 'reference' = 'encrypted-contract:' || f.id limit 1) r on true where f.person_id = p.id) z), '[]'));
end $$;
-- 聘期里原来带的合同编号，只给看得到合同的人
do $$ declare f text; begin foreach f in array array['person_spans()','person_spans_of(uuid)'] loop
  perform pg_temp.fn_sub(f, $x$case when t.contract_no is not null then '合同 '$x$, $x$case when t.contract_no is not null and pay_sees(t.person_id) then '合同 '$x$);
  perform pg_temp.fn_sub(f, $x$'contract_no', t.contract_no, 'start_on'$x$, $x$'contract_no', case when t.contract_no is not null and pay_sees(t.person_id) then t.contract_no end, 'start_on'$x$);
end loop; end $$;

do $$ declare r text; x text; begin
  foreach x in array array['person_education','person_pay','person_contract','person_contract_doc'] loop
    execute format('alter table %I enable row level security', x); execute format('revoke all on %I from public', x);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on %I from %I', x, r); end if; end loop;
    if x <> 'person_contract_doc' then execute format('drop trigger if exists audit on %I', x); execute format('create trigger audit after insert or update or delete on %I for each row execute function trg_audit()', x); end if;
  end loop; end $$;

-- ---------- 六、名单、个人页、登记、改 ----------
select pg_temp.fn_sub('people_list(jsonb)', $x$'mentor', s.mentor, 'campus', og.campus$x$, $x$'mentor', s.mentor, 'co_mentor', s.co_mentor, 'major', s.major, 'enroll_year', s.enroll_year, 'grad_on', s.grad_on, 'campus', og.campus$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$b.rank is distinct from 'director' and b.away_since$x$, $x$b.rank is distinct from 'director' and not rank_admin(b.rank) and b.away_since$x$);
select pg_temp.fn_sub('person_card(uuid)', $x$'now', (select to_jsonb(z) from$x$, $x$'now', (select to_jsonb(z) || person_school_more(p.id, app_today()) from$x$);
select pg_temp.fn_sub('person_card(uuid)', $x$p.rank is distinct from 'director' and p.away_since is null and person_units$x$, $x$p.rank is distinct from 'director' and not rank_admin(p.rank) and p.away_since is null and person_units$x$);
select pg_temp.fn_sub('person_card(uuid)', $x$    'unassigned', p.status$x$, $x$    'degree', degree_label(person_degree(p.id)), 'education', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'school', e.school, 'dept', e.dept, 'major', e.major, 'degree', e.degree, 'degree_label', degree_label(e.degree), 'enroll_year', e.enroll_year, 'grad_on', e.grad_on) order by e.grad_on desc nulls last, e.created_at desc) from person_education e where e.person_id = p.id and e.voided_at is null), '[]'),
    'unassigned', p.status$x$);
select pg_temp.fn_sub('person_register(jsonb)', $x$'role','mentor','mode'$x$, $x$'role','mentor','co_mentor','major','enroll_year','grad_on','mode'$x$);
select pg_temp.fn_sub('person_register(jsonb)', $x$  s := coalesce(f ->> 'status', 'active');$x$, $x$  f := mentor_split(f); f := f || jsonb_strip_nulls(school_extra(f, false));
  s := coalesce(f ->> 'status', 'active');$x$);
select pg_temp.fn_sub('person_register(jsonb)', $x$'role', f ->> 'role', 'mentor', f ->> 'mentor');$x$, $x$'role', f ->> 'role', 'mentor', f ->> 'mentor') || school_extra(f, false);$x$);

select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$"mentor":"导师","mode"$x$, $x$"mentor":"导师","co_mentor":"小导师","major":"专业","enroll_year":"入学年份","grad_on":"预计毕业","mode"$x$);
select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$  if p_part = 'record' then$x$, $x$  if p_part = 'pay' then
    select y.way into b from pay_of(p_person) y; c := p_to ->> 'way';
    if b = c and exists (select 1 from person_pay where person_id = p_person and note is null) then return false; end if;
    if p_was ? 'way' and b <> c and coalesce(p_was ->> 'way', 'undecided') <> b then raise exception '发放办法刚被别人改成「%」，没有保存。请关掉重新打开，看过再改', pay_way_label(b); end if;
    perform person_pay_set(array[p_person], c); return true;
  end if;
  if p_part = 'record' then$x$);
select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$    if k = 'visiting' then a :=$x$, $x$    if k = 'grad_on' then a := coalesce(ym_day(a)::text, ''); c := coalesce(ym_day(c)::text, ''); end if;
    if k = 'visiting' then a :=$x$);
select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$when 'visiting' then case b when 'true' then '是' else '否' end else$x$, $x$when 'visiting' then case b when 'true' then '是' else '否' end when 'contract_no' then '别的编号' else$x$);
select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$  end if;
  m := coalesce(cur, '{}') || ch;$x$, $x$    if p_part = 'school' and ch ? 'role' then cur := cur - 'major' - 'enroll_year' - 'grad_on'; end if;   -- 换了身份，是另一段学业
  end if;
  m := coalesce(cur, '{}') || ch;$x$);
select pg_temp.fn_sub('person_edit_one(uuid,text,jsonb,jsonb,boolean,date,text)', $x$perform person_school_set(p_person, st, m ->> 'org', m ->> 'dept', m ->> 'role', m ->> 'mentor');$x$,
  $x$perform person_school_put(p_person, st, (select jsonb_object_agg(z, m -> z) from unnest(array['org','dept','role','mentor','co_mentor','major','enroll_year','grad_on']) z));$x$);
select pg_temp.fn_sub('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)', $x$perform need_perm('people.manage');$x$, $x$perform need_perm(case when p_part = 'pay' then 'salary.manage' else 'people.manage' end);$x$);
select pg_temp.fn_sub('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)', $x$array['org','dept','role','mentor'] when 'mode'$x$, $x$array['org','dept','role','mentor','co_mentor','major','enroll_year','grad_on'] when 'pay' then array['way'] when 'mode'$x$);
select pg_temp.fn_sub('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)', 'report 汇报给谁、record 档案', 'report 汇报给谁、pay 发放办法、record 档案');
select pg_temp.fn_sub('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)', $x$elsif k in ('unit','from','to') then$x$, $x$elsif k = 'grad_on' then perform ym_day(p_to ->> k); elsif k = 'enroll_year' then perform year_int(p_to ->> k); elsif k in ('unit','from','to') then$x$);
select pg_temp.fn_sub('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)', '日期写成 YYYY-MM-DD，研究单元写编号', '日期写成 YYYY-MM-DD，年月写成 YYYY-MM，年份写成 YYYY，研究单元写编号');

select pg_temp.fn_sub('people_actions(text,uuid)', $x$rank 级别、units 研究单元、report 汇报给谁只有中心负责人能改'$x$, $x$rank 级别、units 研究单元、report 汇报给谁只有中心负责人能改；pay 发放办法要维护工资的权限'$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$school：org、dept、role、mentor；mode$x$, $x$school：org、dept、role、mentor、co_mentor 小导师、major 专业、enroll_year 入学年份（写 YYYY）、grad_on 预计毕业（写 YYYY-MM；后三样在读的才有；不知道就不填，不要从加入日期推）；mode$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$roster、visiting、contract_no、end_on；record$x$, $x$roster、visiting、end_on；pay：way（base 基本工资、ra RA 算法、none 不发、undecided 未定）；record$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$'intern、assistant、researcher、rising_star、pi、director，不能$x$, $x$'研究：intern、assistant、researcher、rising_star、pi、director；行政：admin_10 十级到 admin_6 六级。基本工资跟着级别走。不能$x$);
-- 放在「认定级别」前面：前面几条连着的写法是 0726 重跑时认的，不拆开
select pg_temp.fn_sub('people_actions(text,uuid)', $x$      || people_act('set_rank', '认定级别'$x$, $x$      || people_act('person_education_save', '记教育经历', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(people_arg('p_id', 'uuid', false, '改已有的一段填它的编号（person_card 的 education），新记的不填'), idp, people_arg('p_fields', 'jsonb', true, '只记已经毕业的：school 学校、dept 院系、major 专业、degree 学位（associate 大专、bachelor 本科、master 硕士、phd 博士，必填）、enroll_year 入学年份（写 YYYY）、grad_on 毕业年月（写 YYYY-MM）')))
      || people_act('person_contract_save', '登记合同', has_perm('salary.manage'), '需要维护工资的权限（salary.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(people_arg('p_id', 'uuid', false, '改已有的一份填它的编号，新登记的不填'), idp, people_arg('p_fields', 'jsonb', true, 'party 签约单位、kind 类型（劳动合同、劳务合同、聘用合同、实习协议、其他）、no 编号、start_on、end_on；文件只能在网页上传')))
      || people_act('set_rank', '认定级别'$x$);

-- ---------- 七、搬旧数据，只在第一次跑 ----------
do $$ declare n1 int := 0; n2 int; n3 int; n4 int; begin
  if current_setting('app.m0753', true) <> 'first' then return; end if;
  -- 「某某（小导师：某某）」拆开
  alter table person_school disable trigger span_guard;
  update person_school s set mentor = x.f ->> 'mentor', co_mentor = x.f ->> 'co_mentor' from (select id, mentor_split(jsonb_build_object('mentor', mentor)) as f from person_school) x where x.id = s.id and x.f ->> 'co_mentor' is not null;
  get diagnostics n1 = row_count;
  alter table person_school enable trigger span_guard;
  perform set_config('app.span_sync', '1', true);
  update person set mentor = mentor_split(jsonb_build_object('mentor', mentor)) ->> 'mentor' where mentor_split(jsonb_build_object('mentor', mentor)) ->> 'co_mentor' is not null;
  perform set_config('app.span_sync', '', true);
  -- 原来定过的：有基本工资的是「基本工资」，0 元的（研究 00）是「不发」；和级别对不上的，级别不动，记一句给编工资表的人看。停用的不算
  insert into person_pay(person_id, way, note, note_rank)
    select p.id, case when not g.active then 'undecided' when g.base = 0 then 'none' else 'base' end,
      case when g.active and g.base > 0 and grade_rank(g.track, g.grade) is distinct from p.rank then format('原来按「%s」发，现在的级别是 %s，请核对', pay_grade_label(g), rank_label(p.rank)) end,
      case when g.active and g.base > 0 and grade_rank(g.track, g.grade) is distinct from p.rank then p.rank end
    from person p join pay_grade g on g.id = p.pay_grade_id;
  get diagnostics n2 = row_count;
  select count(*) into n3 from person_pay where note is not null;
  update pay_grade set active = false, updated_at = now() where track = 'research' and btrim(grade) = '00' and base = 0 and active;
  -- 聘期里带的合同编号，一个编号一份合同
  insert into person_contract(person_id, no, start_on, end_on)
    select person_id, contract_no, min(start_on), case when bool_or(end_on is null) then null else max(end_on) end from person_term where voided_at is null and contract_no is not null group by person_id, contract_no;
  get diagnostics n4 = row_count;
  raise notice '0753：拆开小导师 % 段；发放办法 % 人，其中和级别对不上 % 人；合同编号搬出 % 份', n1, n2, n3, n4;
end $$;

insert into rbac_fn (fn, perm) values ('person_education_save', 'people.manage'), ('person_education_remove', 'people.manage'), ('person_pay_set', 'salary.manage'), ('pay_rule_set', 'salary.manage'), ('person_contract_save', 'salary.manage'), ('person_contract_remove', 'salary.manage') on conflict do nothing;
do $$ declare r text; f text; begin
  foreach f in array array['person_school_put(uuid,date,jsonb)','person_school_more(uuid,date)','person_degree(uuid)','trg_person_graduated()'] loop
    execute 'revoke all on function ' || f || ' from public';
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop; end $$;
select expose('person_education_save(uuid,uuid,jsonb)', 'person_education_remove(uuid,text)', 'person_pay_set(uuid[],text)', 'pay_rule_set(text)', 'person_contract_save(uuid,uuid,jsonb)', 'person_contract_remove(uuid,text)', 'person_contract_doc_io(uuid,jsonb)', 'person_private(uuid)',
  'pay_of(uuid)', 'pay_hint(uuid)', 'pay_sees(uuid)');   -- 后三个在视图里用到
