-- 0725 人员在中心的各段（2026-12-23 定）
--   一、四张表各记一样东西，每段带起止日期（两头都含）：person_school 学校身份、person_mode 参与方式、person_term 聘期、person_rank 级别。
--       start_on 空是「起始日不详」，排在最前；end_on 空是到现在。同一人同一样东西的有效段不重叠，由排除约束保证。字段空就是没填，不猜、不默认。
--   二、不能直接改表：换一段用 person_school_set / person_mode_set / person_term_set，记错了用 person_span_fix（原来的留着，写明原因），离开用 person_spans_close。
--       级别只由现有的认定动作改。
--   三、查当时：person_at(人, 日期) 给别的函数用，不作权限判断，不对外；对外读 api.person_now（今天）和 api.person_span（各段经过），可见范围同人员名单。不含报酬。
--   四、校内校外由单位算出（campus_of），本校的写法放在参数 home_org；时区由城市得出，对照表放在参数 city_tz。
--   五、归属仍在 project_member，岗位仍在 rbac_grant，这里只读出来。
--   旧数据迁入在 0726。能重跑。
-- 指南：已同步（「人员」一节，随页面那条线）

-- ---------- 一、参数 ----------
insert into path_param (key, value) values
  ('home_org', '["武汉大学","武大","Wuhan University","WHU"]'),
  ('city_tz', '{"北京":"Asia/Shanghai","上海":"Asia/Shanghai","天津":"Asia/Shanghai","重庆":"Asia/Shanghai","武汉":"Asia/Shanghai","宜昌":"Asia/Shanghai","襄阳":"Asia/Shanghai","荆州":"Asia/Shanghai","广州":"Asia/Shanghai","深圳":"Asia/Shanghai","珠海":"Asia/Shanghai","东莞":"Asia/Shanghai","佛山":"Asia/Shanghai","杭州":"Asia/Shanghai","宁波":"Asia/Shanghai","南京":"Asia/Shanghai","苏州":"Asia/Shanghai","无锡":"Asia/Shanghai","常州":"Asia/Shanghai","合肥":"Asia/Shanghai","长沙":"Asia/Shanghai","南昌":"Asia/Shanghai","郑州":"Asia/Shanghai","济南":"Asia/Shanghai","青岛":"Asia/Shanghai","西安":"Asia/Shanghai","兰州":"Asia/Shanghai","成都":"Asia/Shanghai","绵阳":"Asia/Shanghai","贵阳":"Asia/Shanghai","昆明":"Asia/Shanghai","南宁":"Asia/Shanghai","桂林":"Asia/Shanghai","福州":"Asia/Shanghai","厦门":"Asia/Shanghai","海口":"Asia/Shanghai","三亚":"Asia/Shanghai","沈阳":"Asia/Shanghai","大连":"Asia/Shanghai","长春":"Asia/Shanghai","哈尔滨":"Asia/Shanghai","石家庄":"Asia/Shanghai","保定":"Asia/Shanghai","太原":"Asia/Shanghai","呼和浩特":"Asia/Shanghai","乌鲁木齐":"Asia/Shanghai","拉萨":"Asia/Shanghai","西宁":"Asia/Shanghai","银川":"Asia/Shanghai","香港":"Asia/Hong_Kong","澳门":"Asia/Macau","台北":"Asia/Taipei","新加坡":"Asia/Singapore","吉隆坡":"Asia/Kuala_Lumpur","曼谷":"Asia/Bangkok","东京":"Asia/Tokyo","大阪":"Asia/Tokyo","京都":"Asia/Tokyo","首尔":"Asia/Seoul","迪拜":"Asia/Dubai","阿布扎比":"Asia/Dubai","伦敦":"Europe/London","曼彻斯特":"Europe/London","爱丁堡":"Europe/London","牛津":"Europe/London","剑桥":"Europe/London","谢菲尔德":"Europe/London","格拉斯哥":"Europe/London","都柏林":"Europe/Dublin","巴黎":"Europe/Paris","柏林":"Europe/Berlin","慕尼黑":"Europe/Berlin","苏黎世":"Europe/Zurich","洛桑":"Europe/Zurich","日内瓦":"Europe/Zurich","阿姆斯特丹":"Europe/Amsterdam","布鲁塞尔":"Europe/Brussels","哥本哈根":"Europe/Copenhagen","斯德哥尔摩":"Europe/Stockholm","赫尔辛基":"Europe/Helsinki","维也纳":"Europe/Vienna","罗马":"Europe/Rome","米兰":"Europe/Rome","马德里":"Europe/Madrid","巴塞罗那":"Europe/Madrid","莫斯科":"Europe/Moscow","纽约":"America/New_York","波士顿":"America/New_York","费城":"America/New_York","华盛顿":"America/New_York","匹兹堡":"America/New_York","亚特兰大":"America/New_York","多伦多":"America/Toronto","蒙特利尔":"America/Toronto","芝加哥":"America/Chicago","休斯敦":"America/Chicago","奥斯汀":"America/Chicago","丹佛":"America/Denver","西雅图":"America/Los_Angeles","旧金山":"America/Los_Angeles","洛杉矶":"America/Los_Angeles","圣地亚哥":"America/Los_Angeles","温哥华":"America/Vancouver","悉尼":"Australia/Sydney","堪培拉":"Australia/Sydney","墨尔本":"Australia/Melbourne","布里斯班":"Australia/Brisbane","珀斯":"Australia/Perth","奥克兰":"Pacific/Auckland"}')
on conflict (key) do nothing;

-- 单位是不是本校：中文写法出现即算（两三个字的简称要在开头），英文写法须是整词且后面不接 of（Wuhan University of …是别的学校）；空返回 null
create or replace function campus_of(p_org text) returns text language plpgsql stable security definer set search_path = public as $$
declare o text := lower(regexp_replace(btrim(coalesce(p_org, '')), '\s+', ' ', 'g')); a text; e text;
begin
  if o = '' then return null; end if;
  for a in select lower(btrim(x)) from jsonb_array_elements_text(coalesce((select value from path_param where key = 'home_org' and jsonb_typeof(value) = 'array'), '["武汉大学"]')) x where btrim(x) <> '' loop
    if a ~ '^[a-z0-9 .&-]+$' then
      e := regexp_replace(a, '([.&-])', '\\\1', 'g');
      if o ~ ('(^|[^a-z])' || e || '($|[^a-z])') and o !~ ('(^|[^a-z])' || e || ' of( |$)') then return 'in'; end if;
    elsif (length(a) >= 4 and position(a in o) > 0) or left(o, length(a)) = a then return 'in';
    end if;
  end loop;
  return 'out';
end $$;

create or replace function city_tz(p_city text) returns text language sql stable security definer set search_path = public as $$
  select value ->> regexp_replace(btrim(p_city), '市$', '') from path_param where key = 'city_tz' and jsonb_typeof(value) = 'object' $$;

create or replace function school_role_label(p text) returns text language sql immutable as $$
  select case p when 'teacher' then '老师' when 'postdoc' then '博后' when 'phd' then '博士' when 'master' then '硕士' when 'undergrad' then '本科' when 'staff' then '在职' end $$;

-- ---------- 二、表 ----------
-- 一段在平面上占一条竖线：横坐标是人，纵坐标是起止两天。两条相交即重叠。（不依赖 btree_gist）
create or replace function person_span_box(p_person uuid, p_start date, p_end date) returns box language sql immutable parallel safe as $$
  select box(point(hashtextextended(p_person::text, 0)::float8, coalesce(p_start - date '1900-01-01', -1000000)::float8),
             point(hashtextextended(p_person::text, 0)::float8, coalesce(p_end - date '1900-01-01', 1000000)::float8)) $$;

create table if not exists person_school (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  org text check (length(org) between 1 and 300), dept text check (length(dept) between 1 and 300), role text check (role in ('teacher','postdoc','phd','master','undergrad','staff')), mentor text check (length(mentor) between 1 and 300),
  start_on date, end_on date, voided_at timestamptz, void_note text, replaces uuid references person_school(id), created_by uuid references app_user(id), created_at timestamptz not null default now(),
  check (end_on >= start_on), check ((voided_at is null) = (void_note is null)), check (num_nonnulls(org, dept, role, mentor) > 0),
  constraint person_school_once exclude using gist (person_span_box(person_id, start_on, end_on) with &&) where (voided_at is null));
create table if not exists person_mode (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  mode text check (mode in ('offline','online','both')), city text check (length(city) between 1 and 60), tz text, load text check (load in ('full','part')),
  start_on date, end_on date, voided_at timestamptz, void_note text, replaces uuid references person_mode(id), created_by uuid references app_user(id), created_at timestamptz not null default now(),
  check (end_on >= start_on), check ((voided_at is null) = (void_note is null)), check (num_nonnulls(mode, city, load) > 0),
  constraint person_mode_once exclude using gist (person_span_box(person_id, start_on, end_on) with &&) where (voided_at is null));
create table if not exists person_term (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  roster text check (roster in ('on','off')), visiting boolean, contract_no text check (length(contract_no) between 1 and 80),
  start_on date, end_on date, voided_at timestamptz, void_note text, replaces uuid references person_term(id), created_by uuid references app_user(id), created_at timestamptz not null default now(),
  check (end_on >= start_on), check ((voided_at is null) = (void_note is null)), check (num_nonnulls(roster, visiting, contract_no) > 0),
  constraint person_term_once exclude using gist (person_span_box(person_id, start_on, end_on) with &&) where (voided_at is null));
create table if not exists person_rank (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade,
  rank text not null check (rank in ('intern','assistant','researcher','rising_star','pi','director')),
  start_on date, end_on date, voided_at timestamptz, void_note text, replaces uuid references person_rank(id), created_by uuid references app_user(id), created_at timestamptz not null default now(),
  check (end_on >= start_on), check ((voided_at is null) = (void_note is null)),
  constraint person_rank_once exclude using gist (person_span_box(person_id, start_on, end_on) with &&) where (voided_at is null));

-- 参与方式多了「两样都有」，旧列跟着放开
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'person'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'work_mode' loop execute format('alter table person drop constraint %I', c); end loop;
end $$;
alter table person add constraint person_work_mode_check check (work_mode in ('online','offline','both'));

-- 只能经动作写：动作里置 app.span_ctx；内容和起日写下就不改，只能收止日、作废，或把「起始日不详」补上
create or replace function trg_person_span_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare k text[] := array['end_on','voided_at','void_note'];
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from person where id = old.person_id) then raise exception '各段经过不能删，记错了用「更正」'; end if;
    return old;
  end if;
  if coalesce(current_setting('app.span_ctx', true), '') <> '1' then raise exception '各段经过不能直接改，请用换一段或更正的动作'; end if;
  if tg_op = 'UPDATE' and old.start_on is null then k := k || 'start_on'::text; end if;
  if tg_op = 'UPDATE' and ((to_jsonb(new) - k) is distinct from (to_jsonb(old) - k) or old.voided_at is not null) then raise exception '已经记下的一段不改写，请用「更正」'; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['person_school','person_mode','person_term','person_rank'] loop
    execute format('drop trigger if exists span_guard on %I', t);
    execute format('create trigger span_guard before insert or update or delete on %I for each row execute function trg_person_span_guard()', t);
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after insert or update or delete on %I for each row execute function trg_audit()', t);
    execute format('create index if not exists %I on %I (person_id)', t || '_person', t);
  end loop;
end $$;

-- ---------- 三、查当时 ----------
-- 那一天是什么身份：一定有一行，没有的列为空。给别的函数用（工资、录用、离开），不判断权限，不对外。
-- 今天的编内非编以在岗状态为准；还没有任何级别记录的人，今天取档案上的级别
create or replace function person_at(p_person uuid, p_day date) returns table (org text, dept text, role text, mentor text, campus text, mode text, city text, tz text, load text, roster text, visiting boolean, rank text)
language sql stable security definer set search_path = public as $$
  select s.org, s.dept, s.role, s.mentor, campus_of(s.org), m.mode, m.city, m.tz, m.load,
    case when p_day = app_today() and p.status in ('active','offroll') then case p.status when 'offroll' then 'off' else 'on' end else t.roster end, t.visiting,
    coalesce(r.rank, case when p_day = app_today() and p.status in ('onboarding','active','offroll') then p.rank end)
  from (select 1) one left join person p on p.id = p_person
    left join person_school s on s.person_id = p.id and s.voided_at is null and coalesce(s.start_on <= p_day, true) and coalesce(s.end_on >= p_day, true)
    left join person_mode m on m.person_id = p.id and m.voided_at is null and coalesce(m.start_on <= p_day, true) and coalesce(m.end_on >= p_day, true)
    left join person_term t on t.person_id = p.id and t.voided_at is null and coalesce(t.start_on <= p_day, true) and coalesce(t.end_on >= p_day, true)
    left join person_rank r on r.person_id = p.id and r.voided_at is null and coalesce(r.start_on <= p_day, true) and coalesce(r.end_on >= p_day, true) $$;

create or replace function people_now() returns table (person_id uuid, org text, dept text, role text, mentor text, campus text, mode text, city text, tz text, load text, roster text, visiting boolean, rank text)
language sql stable security definer set search_path = public as $$
  select p.id, a.* from (select people_scope() as sc, app_uid() as me) x join person p on x.sc = 'all' or p.user_id = x.me cross join lateral person_at(p.id, app_today()) a where p.status <> 'ignored' $$;
create or replace view api.person_now as select * from people_now();

-- 各段经过。更正过的也在里面（voided；replaces 是它更正的那一段）；归属取自研究单元名单，岗位取自角色授权；报酬不在这里。fields 与 person_span_fix 的 p_fields 同名
create or replace function person_spans() returns table (id uuid, person_id uuid, part text, label text, detail text, start_on date, end_on date, voided boolean, void_note text, replaces uuid, fields jsonb)
language sql stable security definer set search_path = public as $$
  select z.* from (
    select s.id, s.person_id, 'school' as part, concat_ws(' · ', s.org, s.dept, school_role_label(s.role)) as label, case when s.mentor is not null then '导师：' || s.mentor end as detail, s.start_on, s.end_on, s.voided_at is not null as voided, s.void_note, s.replaces,
      jsonb_build_object('org', s.org, 'dept', s.dept, 'role', s.role, 'mentor', s.mentor, 'start_on', s.start_on, 'end_on', s.end_on) as fields from person_school s
    union all select m.id, m.person_id, 'mode', concat_ws(' · ', case m.mode when 'offline' then '线下' when 'online' then '线上' when 'both' then '线上和线下' end, case m.load when 'full' then '全职' when 'part' then '兼职' end, m.city), null, m.start_on, m.end_on, m.voided_at is not null, m.void_note, m.replaces,
      jsonb_build_object('mode', m.mode, 'city', m.city, 'load', m.load, 'start_on', m.start_on, 'end_on', m.end_on) from person_mode m
    union all select t.id, t.person_id, 'term', concat_ws(' · ', case t.roster when 'on' then '编内' when 'off' then '非编' end, case when t.visiting then '访问' end), case when t.contract_no is not null then '合同 ' || t.contract_no end, t.start_on, t.end_on, t.voided_at is not null, t.void_note, t.replaces,
      jsonb_build_object('roster', t.roster, 'visiting', t.visiting, 'contract_no', t.contract_no, 'start_on', t.start_on, 'end_on', t.end_on) from person_term t
    union all select r.id, r.person_id, 'rank', rank_label(r.rank), null, r.start_on, r.end_on, r.voided_at is not null, r.void_note, r.replaces, '{}' from person_rank r
    union all select j.id, j.person_id, 'unit', u.name, case when u.owner_id = o.user_id then '负责人' else '成员' end, j.joined_on, j.left_on, false, null, null, '{}' from project_member j join project u on u.id = j.project_id join person o on o.id = j.person_id where u.layer = 'paper' and u.kind <> 'public'
    union all select u.id, o.id, 'unit', u.name, '负责人', null, null, false, null, null, '{}' from project u join person o on o.user_id = u.owner_id where u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public'
      and not exists (select 1 from project_member j where j.project_id = u.id and j.person_id = o.id and j.left_on is null)
    union all select g.id, o.id, 'post', l.name, g.note, coalesce(g.from_date, (g.granted_at at time zone 'Asia/Shanghai')::date), least(g.to_date, (g.revoked_at at time zone 'Asia/Shanghai')::date), false, null, null, '{}' from rbac_grant g join rbac_role l on l.id = g.role_id join person o on o.user_id = g.user_id
      where l.code not in ('member','leader','project_owner','project_deputy','cluster','director') and g.project_id is null and g.card_id is null
  ) z join person p on p.id = z.person_id cross join (select people_scope() as sc, app_uid() as me) x
  where p.status <> 'ignored' and (x.sc = 'all' or p.user_id = x.me) and coalesce(z.end_on >= z.start_on, true) $$;   -- 还没生效就收回的授权不算一段
create or replace view api.person_span as select * from person_spans();

-- ---------- 四、动作 ----------
-- 提醒财务核对发放方式：只在学校身份原来有值、换成另一个值时提一条；从空补上、只改单位、改日期和导师都不提
-- 类别列只留作兼容：由学校身份和访问得出；本科、在职和没写身份的，原来是研究助理、研究实习生、外部人员的照旧，其余按级别
create or replace function person_kind_from(p_role text, p_visiting boolean, p_rank text, p_old text) returns text language sql immutable as $$
  select case when p_visiting then 'visitor' when p_role in ('teacher','postdoc','phd','master') then p_role when p_old in ('ra','ri','external') then p_old
    when p_role is null and p_old is null then null when p_rank is null or p_rank = 'intern' then 'ri' else 'ra' end $$;

-- 内部：档案上的旧列照当前一段写；没有当前段的不动
create or replace function person_spans_sync(p_person uuid) returns void language plpgsql security definer set search_path = public as $$
declare p person; s person_school; m person_mode; t person_term; d date := app_today(); k text; was text := coalesce(current_setting('app.span_sync', true), ''); hs boolean; hm boolean; ht boolean;
begin
  select * into p from person where id = p_person;
  if not found or p.status = 'left' then return; end if;
  select * into s from person_school x where x.person_id = p_person and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true); hs := found;
  select * into m from person_mode x where x.person_id = p_person and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true); hm := found;
  select * into t from person_term x where x.person_id = p_person and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true); ht := found;
  k := case when hs or coalesce(t.visiting, false) or (ht and p.kind = 'visitor') then person_kind_from(s.role, t.visiting, p.rank, p.kind) else p.kind end;
  if hs then p.school := coalesce(s.org, p.school); p.mentor := s.mentor; end if;
  if hm then p.work_mode := m.mode; end if;
  perform set_config('app.span_sync', '1', true);   -- 这是照各段写回，不再折进各段，也不算「类别变动」
  update person set school = p.school, mentor = p.mentor, work_mode = p.work_mode, kind = k, updated_at = now()
    where id = p_person and (school, mentor, work_mode, kind) is distinct from (p.school, p.mentor, p.work_mode, k);
  perform set_config('app.span_sync', was, true);
end $$;

-- 内部：放进一段。p_part 是哪一样，p_body 是内容，返回这一段的编号
--   比最后一段晚：最后一段止于前一天。同一天起：补充或改正这一段的登记，原来那一行留着。
--   比第一段早：补录在前面，止于第一段的前一天。插在中间的不收，用更正
create or replace function person_span_put(p_part text, p_person uuid, p_start date, p_end date, p_body jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare p person; tb text := 'person_' || p_part; cols text; b jsonb := jsonb_strip_nulls(p_body); f jsonb; l jsonb; ls date; le date; fs date; nid uuid; e date := p_end; rep uuid; cut uuid; same boolean; nm text;
begin
  nm := case p_part when 'school' then '学校身份' when 'mode' then '参与方式' when 'term' then '聘期' else '级别' end;
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status in ('pending','ignored') then raise exception '「%」还没有确认在岗，先确认再登记%', p.name, nm; end if;
  if b = '{}'::jsonb then raise exception '%至少填一项', nm; end if;
  if e < p_start then raise exception '结束日期不能早于起始日期'; end if;
  if p.status = 'left' then
    if p_start > p.left_on then raise exception '% 已于 % 离开，这一段不能在离开之后', p.name, to_char(p.left_on, 'YYYY-MM-DD'); end if;
    e := least(e, p.left_on);
  end if;
  execute format('select to_jsonb(x) from %I x where person_id = $1 and voided_at is null order by start_on desc nulls last limit 1', tb) into l using p_person;
  execute format('select to_jsonb(x) from %I x where person_id = $1 and voided_at is null order by start_on nulls first limit 1', tb) into f using p_person;
  if p_start > app_today() and p_start is distinct from (l ->> 'start_on')::date then raise exception '起始日期不能在以后，到那天再登记'; end if;
  if l is not null then
    ls := (l ->> 'start_on')::date; le := (l ->> 'end_on')::date; fs := (f ->> 'start_on')::date;
    same := not exists (select 1 from jsonb_object_keys(p_body) k where l ->> k is distinct from p_body ->> k);
    if ls is not distinct from p_start then
      if same and (p_end is null or p_end is not distinct from le) then return (l ->> 'id')::uuid; end if;
      rep := (l ->> 'id')::uuid; e := coalesce(e, case when le is distinct from app_today() then le end);
    elsif p_start is null then raise exception '%从 % 起已有一段：改起始日期用更正，换一段请写从哪天起', nm, to_char(ls, 'YYYY-MM-DD');
    elsif ls is null or p_start > ls then
      if same and le is null and p_end is null then return (l ->> 'id')::uuid; end if;
      if le is null or le >= p_start then cut := (l ->> 'id')::uuid; end if;
    elsif fs is not null and p_start < fs then e := least(e, fs - 1);
    else raise exception '% 已经有%的记录，过去的一段记错了用更正', to_char(p_start, 'YYYY-MM-DD'), nm;
    end if;
  end if;
  perform set_config('app.span_ctx', '1', true);
  if rep is not null then execute format('update %I set voided_at = now(), void_note = $2 where id = $1', tb) using rep, '同一天起重新登记'; end if;
  if cut is not null then execute format('update %I set end_on = $2 where id = $1', tb) using cut, p_start - 1; end if;
  select string_agg(quote_ident(key), ', ') into cols from jsonb_object_keys(b) key;
  execute format('insert into %1$I (person_id, start_on, end_on, replaces, created_by, %2$s) select $1, $2, $3, $4, $5, %2$s from jsonb_populate_record(null::%1$I, $6) returning id', tb, cols) into nid using p_person, p_start, e, rep, app_uid(), b;
  perform set_config('app.span_ctx', '', true);
  perform person_spans_sync(p_person);
  return nid;
end $$;

create or replace function person_school_set(p_person uuid, p_start date, p_org text default null, p_dept text default null, p_role text default null, p_mentor text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare a record; b record; r uuid;
begin
  perform need_perm('people.manage');
  if nullif(btrim(p_role), '') is not null and school_role_label(btrim(p_role)) is null then raise exception '学校身份只能是 teacher 老师、postdoc 博后、phd 博士、master 硕士、undergrad 本科、staff 在职'; end if;
  select * into a from person_at(p_person, app_today());
  r := person_span_put('school', p_person, p_start, null, jsonb_build_object('org', nullif(btrim(p_org), ''), 'dept', nullif(btrim(p_dept), ''), 'role', nullif(btrim(p_role), ''), 'mentor', nullif(btrim(p_mentor), '')));
  select * into b from person_at(p_person, app_today());
  if a.role <> b.role then perform payroll_check_open(p_person, 'kind_changed', format('学校身份：%s → %s', school_role_label(a.role), school_role_label(b.role))); end if;
  return r;
end $$;

create or replace function person_mode_set(p_person uuid, p_start date, p_mode text default null, p_city text default null, p_load text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c text := nullif(regexp_replace(btrim(coalesce(p_city, '')), '市$', ''), '');
begin
  perform need_perm('people.manage');
  if nullif(btrim(p_mode), '') is not null and btrim(p_mode) not in ('offline','online','both') then raise exception '参与方式只能是 offline 线下、online 线上、both 两样都有'; end if;
  if nullif(btrim(p_load), '') is not null and btrim(p_load) not in ('full','part') then raise exception '投入只能是 full 全职、part 兼职'; end if;
  if num_nonnulls(nullif(btrim(p_mode), ''), c, nullif(btrim(p_load), '')) = 0 then raise exception '参与方式至少填一项'; end if;
  return person_span_put('mode', p_person, p_start, null, jsonb_build_object('mode', nullif(btrim(p_mode), ''), 'city', c, 'tz', city_tz(c), 'load', nullif(btrim(p_load), '')));
end $$;

-- 编内非编和在岗状态是一回事：这一段到今天还有效、又和现在的状态不同的，状态一起改
create or replace function person_term_set(p_person uuid, p_start date, p_end date default null, p_roster text default null, p_visiting boolean default null, p_contract_no text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare p person; ro text := nullif(btrim(p_roster), ''); r uuid; t person_term;
begin
  perform need_perm('people.manage');
  if ro is not null and ro not in ('on','off') then raise exception '编内非编只能是 on 编内、off 非编'; end if;
  select * into p from person where id = p_person;
  if ro is null and p.status in ('active','offroll') and (p_end is null or p_end >= app_today()) then ro := case p.status when 'offroll' then 'off' else 'on' end; end if;
  r := person_span_put('term', p_person, p_start, p_end, jsonb_build_object('roster', ro, 'visiting', nullif(p_visiting, false), 'contract_no', nullif(btrim(p_contract_no), '')));
  select * into t from person_term where id = r;
  if p.status in ('active','offroll') and (t.end_on is null or t.end_on >= app_today()) and t.roster is distinct from (case p.status when 'offroll' then 'off' else 'on' end) then
    perform person_move(p_person, case t.roster when 'off' then 'offroll' else 'active' end, 'offroll');
  end if;
  return r;
end $$;

-- 更正：原来那一段作废留着，另记一段，写明原因。p_fields 只写要改的项；{"remove":true} 是这一段本来就没有
create or replace function person_span_fix(p_part text, p_id uuid, p_fields jsonb, p_note text) returns uuid language plpgsql security definer set search_path = public as $$
declare tb text; ok text[]; o jsonb; b jsonb; nt text := nullif(btrim(coalesce(p_note, '')), ''); k text; nid uuid; pid uuid; cur boolean; rm boolean; p person; d1 date; d2 date; a record; z record;
begin
  perform need_perm('people.manage');
  ok := case p_part when 'school' then array['org','dept','role','mentor'] when 'mode' then array['mode','city','load'] when 'term' then array['roster','visiting','contract_no'] when 'rank' then array['rank'] end;
  if ok is null then raise exception '能更正的是 school 学校身份、mode 参与方式、term 聘期、rank 级别；归属和岗位在各自的地方改'; end if;
  if p_part = 'rank' and app_role() is distinct from 'director' then raise exception '级别由中心负责人更正' using errcode = '42501'; end if;
  if nt is null then raise exception '请写明更正的原因'; end if;
  if jsonb_typeof(p_fields) is distinct from 'object' or p_fields = '{}'::jsonb then raise exception '请写明要更正哪几项'; end if;
  for k in select jsonb_object_keys(p_fields) loop
    if k not in ('start_on','end_on','remove') and k <> all (ok) then raise exception '这一段没有「%」这一项；可用：%、start_on、end_on', k, array_to_string(ok, '、'); end if;
  end loop;
  tb := 'person_' || p_part; rm := coalesce((p_fields ->> 'remove')::boolean, false);
  execute format('select to_jsonb(x) from %I x where id = $1', tb) into o using p_id;
  if o is null then raise exception '没有这一段'; end if;
  if o ->> 'voided_at' is not null then raise exception '这一段已经更正过，请改更正后的那一段'; end if;
  pid := (o ->> 'person_id')::uuid; select * into p from person where id = pid for update;
  b := o || (p_fields - 'remove');
  for k in select unnest(ok) loop if jsonb_typeof(b -> k) = 'string' then b := jsonb_set(b, array[k], coalesce(to_jsonb(nullif(btrim(b ->> k), '')), 'null')); end if; end loop;
  begin d1 := nullif(b ->> 'start_on', '')::date; d2 := nullif(b ->> 'end_on', '')::date; exception when others then raise exception '日期写成 YYYY-MM-DD'; end;
  cur := coalesce((o ->> 'start_on')::date <= app_today(), true) and coalesce((o ->> 'end_on')::date >= app_today(), true) and p.status <> 'left';
  if p_part = 'rank' and cur and (rm or b ->> 'rank' is distinct from o ->> 'rank' or d2 is not null) then raise exception '现在的级别要改，请用认定级别的动作'; end if;
  if p_part = 'term' and cur and p.status in ('active','offroll') and not rm and b ->> 'roster' is distinct from o ->> 'roster' then raise exception '现在是编内还是非编，用标为非编的动作改'; end if;
  if not rm then
    if d1 > app_today() then raise exception '起始日期不能在以后'; end if;
    if d2 < d1 then raise exception '结束日期不能早于起始日期'; end if;
    if p.status = 'left' and (d2 is null or d2 > p.left_on) then raise exception '% 已于 % 离开，结束日期不能晚于这一天', p.name, to_char(p.left_on, 'YYYY-MM-DD'); end if;
    if p_part = 'mode' then b := b || jsonb_build_object('city', nullif(regexp_replace(coalesce(b ->> 'city', ''), '市$', ''), '')); b := b || jsonb_build_object('tz', city_tz(b ->> 'city')); end if;
    b := b || jsonb_build_object('id', gen_random_uuid(), 'start_on', d1, 'end_on', d2, 'voided_at', null, 'void_note', null, 'replaces', p_id, 'created_by', app_uid(), 'created_at', now());
  end if;
  select * into a from person_at(pid, app_today());
  perform set_config('app.span_ctx', '1', true);
  execute format('update %I set voided_at = now(), void_note = $2 where id = $1', tb) using p_id, left(nt, 300);
  if not rm then
    begin
      execute format('insert into %1$I select * from jsonb_populate_record(null::%1$I, $1) returning id', tb) into nid using b;
    exception when exclusion_violation then raise exception '和前后的一段日期重叠了，先更正相邻的那一段';
      when check_violation then raise exception '更正后的内容不对：取值不在范围内，或者一项都没有填';
    end;
  end if;
  perform set_config('app.span_ctx', '', true);
  perform person_spans_sync(pid);
  select * into z from person_at(pid, app_today());
  if p_part = 'school' and a.role <> z.role then perform payroll_check_open(pid, 'kind_changed', format('学校身份更正：%s → %s', school_role_label(a.role), school_role_label(z.role))); end if;
  return nid;
end $$;

-- 离开时一次写止日，只给别的函数调用。离开日以后才起的段作废；可以重复调
create or replace function person_spans_close(p_person uuid, p_day date) returns void language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p_day is null then raise exception '要写明止于哪天'; end if;
  perform set_config('app.span_ctx', '1', true);
  foreach t in array array['person_school','person_mode','person_term','person_rank'] loop
    execute format('update %I set voided_at = now(), void_note = $3 where person_id = $1 and voided_at is null and start_on > $2', t) using p_person, p_day, '离开日期早于这一段的起始日期';
    execute format('update %I set end_on = $2 where person_id = $1 and voided_at is null and (end_on is null or end_on > $2)', t) using p_person, p_day;
  end loop;
  perform set_config('app.span_ctx', '', true);
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['person_at(uuid,date)','person_spans_sync(uuid)','person_span_put(text,uuid,date,date,jsonb)','person_spans_close(uuid,date)','trg_person_span_guard()'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
select expose('campus_of(text)', 'city_tz(text)', 'people_now()', 'person_spans()',
  'person_school_set(uuid,date,text,text,text,text)', 'person_mode_set(uuid,date,text,text,text)', 'person_term_set(uuid,date,date,text,boolean,text)', 'person_span_fix(text,uuid,jsonb,text)');
grant select on api.person_now, api.person_span to app_api;
