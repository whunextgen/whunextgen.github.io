-- 0726 人员各段：旧数据迁入、跟着状态和级别走、统一查询（2026-12-23 定）
--   一、级别和聘期由触发器跟着 person 走：在岗时开一段，认定级别、标非编时换一段，离开时各段写止日，恢复在岗时重开。级别谁能定不变。
--   二、旧的写法（登记档案、名册导入、个人资料表、账号上的类别）改到 person 的旧列时，折进对应的一段；旧列只作兼容。
--   三、旧数据迁入：类别是老师、博后、博士、硕士的转成学校身份；研究助理、研究实习生、外部人员不带学校身份，待补；访问学生记在聘期上；级别按认定经过还原，对不上现在的只记现在这一级。
--       加入日期空着的，起始日记为不详，不猜。不发消息、不建待办、不提醒财务。
--   四、查询：people_list 可按学校身份、校内外、参与方式、投入、编内非编组合筛选；person_card 带现在的各项和名下设备；person_day 按日期查一个人；people_actions 列出换段和更正。
--   五、登记人员用 person_register，一次写齐档案和各段。
--   能重跑：已经有段的人不再迁。
-- 指南：已同步（「人员」一节，随页面那条线）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0726：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、旧数据迁入 ----------
create or replace function person_spans_backfill() returns jsonb language plpgsql security definer set search_path = public as $$
declare p person; r record; prev text; st date; seen boolean; fine boolean; e date; n jsonb := '{}'; c int; role_ text; ns int := 0; nm int := 0; nt int := 0; nr int := 0; nx int := 0;
begin
  perform set_config('app.span_ctx', '1', true);
  for p in select * from person where status in ('active','offroll','left') order by created_at loop
    e := case when p.status = 'left' then coalesce(p.left_on, app_today()) end;
    st := case when p.joined_on <= coalesce(e, app_today()) then p.joined_on end;
    role_ := case when p.kind in ('teacher','postdoc','phd','master') then p.kind end;
    if num_nonnulls(role_, nullif(btrim(p.school), ''), nullif(btrim(p.mentor), '')) > 0 and not exists (select 1 from person_school where person_id = p.id) then
      -- 类别中途改过的，不知道这个身份从哪天起，记为不详
      insert into person_school (person_id, org, role, mentor, start_on, end_on) values (p.id, left(nullif(btrim(p.school), ''), 300), role_, left(nullif(btrim(p.mentor), ''), 300),
        case when not exists (select 1 from object_event v where v.obj_kind = 'person' and v.obj_id = p.id and v.event = 'kind_changed') then st end, e);
      ns := ns + 1;
    end if;
    if p.work_mode is not null and not exists (select 1 from person_mode where person_id = p.id) then insert into person_mode (person_id, mode, end_on) values (p.id, p.work_mode, e); nm := nm + 1; end if;
    if (p.status <> 'left' or p.kind = 'visitor') and not exists (select 1 from person_term where person_id = p.id) then
      insert into person_term (person_id, roster, visiting, start_on, end_on) values (p.id, case p.status when 'active' then 'on' when 'offroll' then 'off' end, case when p.kind = 'visitor' then true end, st, e); nt := nt + 1;
    end if;
    if p.rank is not null and not exists (select 1 from person_rank where person_id = p.id) then
      -- 认定经过首尾接得上、最后一条就是现在的级别，才逐段还原；否则只记现在这一级
      prev := null; fine := true; seen := false;
      for r in select from_rank, to_rank from rank_change where person_id = p.id and from_rank is distinct from to_rank order by decided_at, id loop
        if seen and r.from_rank is distinct from prev then fine := false; end if;
        prev := r.to_rank; seen := true;
      end loop;
      if not seen or not fine or prev <> p.rank or exists (select 1 from rank_change where person_id = p.id and from_rank is distinct from to_rank and (decided_at at time zone 'Asia/Shanghai')::date > coalesce(e, app_today())) then
        if seen then nx := nx + 1; st := null; end if;
        insert into person_rank (person_id, rank, start_on, end_on) values (p.id, p.rank, st, e);
      else
        -- 同一天认定几次的，只留当天最后一次
        for r in select z.rank, z.d, lead(z.d) over (order by z.d nulls first) as nxt from (
            select (array_agg(from_rank order by decided_at, id))[1] as rank, null::date as d from rank_change where person_id = p.id and from_rank is distinct from to_rank
            union all select (array_agg(to_rank order by decided_at desc, id desc))[1], (decided_at at time zone 'Asia/Shanghai')::date from rank_change where person_id = p.id and from_rank is distinct from to_rank group by 2) z where z.rank is not null order by z.d nulls first loop
          insert into person_rank (person_id, rank, start_on, end_on) values (p.id, r.rank, case when r.d is null and st < r.nxt then st else r.d end, coalesce(r.nxt - 1, e));
        end loop;
      end if;
      nr := nr + 1;
    end if;
  end loop;
  perform set_config('app.span_ctx', '', true);
  return jsonb_build_object('school', ns, 'mode', nm, 'term', nt, 'rank', nr, 'rank_history_unclear', nx);
end $$;
select person_spans_backfill();

-- ---------- 二、跟着状态和级别走 ----------
-- 内部：开一段。没有记录过的从加入日起（不详就空着）；以前有过、已经止住的，从加入日或今天起；正开着的不动
create or replace function person_span_open(p_part text, p_person uuid, p_joined date, p_body jsonb) returns void language plpgsql security definer set search_path = public as $$
declare c int; le date; op boolean; st date;
begin
  if jsonb_strip_nulls(p_body) = '{}'::jsonb then return; end if;
  execute format('select count(*)::int, max(end_on), bool_or(end_on is null) from %I where person_id = $1 and voided_at is null', 'person_' || p_part) into c, le, op using p_person;
  if coalesce(op, false) then return; end if;
  st := case when c = 0 then least(p_joined, app_today()) when p_joined > le and p_joined <= app_today() then p_joined else person_span_day(p_part, p_person) end;
  if c = 0 and p_joined is null then st := null; end if;
  perform person_span_put(p_part, p_person, st, null, p_body);
end $$;

-- 内部：加入日期改了，从原加入日起的那几段跟着改。原来不详的直接补上；原来有日期的留下旧的一行
create or replace function person_span_joined(p_person uuid, p_old date, p_new date) returns void language plpgsql security definer set search_path = public as $$
declare t text; j jsonb;
begin
  if p_new is null or p_new > app_today() then return; end if;
  perform set_config('app.span_ctx', '1', true);
  foreach t in array array['person_school','person_term','person_rank'] loop
    execute format('select to_jsonb(x) from %I x where person_id = $1 and voided_at is null order by start_on nulls first limit 1', t) into j using p_person;
    continue when j is null or (j ->> 'start_on')::date is distinct from p_old or (j ->> 'end_on')::date < p_new;
    if p_old is null then execute format('update %I set start_on = $2 where id = $1', t) using (j ->> 'id')::uuid, p_new;
    else
      execute format('update %I set voided_at = now(), void_note = $2 where id = $1', t) using (j ->> 'id')::uuid, '加入日期更正';
      execute format('insert into %1$I select * from jsonb_populate_record(null::%1$I, $1)', t) using j || jsonb_build_object('id', gen_random_uuid(), 'start_on', p_new, 'replaces', j ->> 'id', 'created_by', app_uid(), 'created_at', now());
    end if;
  end loop;
  perform set_config('app.span_ctx', '', true);
end $$;

-- 内部：跟着别处的改动换段从哪天起：今天；最后一段的起始日比今天还晚的（改过登记日期），就从那天
create or replace function person_span_day(p_part text, p_person uuid) returns date language plpgsql stable security definer set search_path = public as $$
declare r date;
begin
  execute format('select greatest(app_today(), max(start_on)) from %I where person_id = $1 and voided_at is null', 'person_' || p_part) into r using p_person;
  return r;
end $$;

create or replace function trg_person_spans() returns trigger language plpgsql security definer set search_path = public as $$
declare d date := app_today(); inn boolean; s person_school; m person_mode; t person_term; b jsonb; role_ text; fill boolean; roster_ text := case new.status when 'offroll' then 'off' else 'on' end; ld date;
begin
  if coalesce(current_setting('app.span_sync', true), '') = '1' then return null; end if;
  role_ := case when new.kind in ('teacher','postdoc','phd','master') then new.kind end;
  if new.status = 'left' then
    if tg_op = 'INSERT' then   -- 补录早已离开的人
      b := jsonb_build_object('org', nullif(btrim(new.school), ''), 'role', role_, 'mentor', nullif(btrim(new.mentor), ''));
      if jsonb_strip_nulls(b) <> '{}'::jsonb then perform person_span_put('school', new.id, new.joined_on, null, b); end if;
    elsif old.status <> 'left' then perform person_spans_close(new.id, coalesce(new.left_on, d));
    elsif new.left_on is distinct from old.left_on and new.left_on is not null then   -- 离开日期更正
      perform person_spans_close(new.id, new.left_on);
      if new.left_on > old.left_on then
        perform set_config('app.span_ctx', '1', true);
        update person_school set end_on = new.left_on where person_id = new.id and voided_at is null and end_on = old.left_on;
        update person_mode set end_on = new.left_on where person_id = new.id and voided_at is null and end_on = old.left_on;
        update person_term set end_on = new.left_on where person_id = new.id and voided_at is null and end_on = old.left_on;
        update person_rank set end_on = new.left_on where person_id = new.id and voided_at is null and end_on = old.left_on;
        perform set_config('app.span_ctx', '', true);
      end if;
    end if;
    return null;
  end if;
  if new.status not in ('active','offroll') then return null; end if;
  if tg_op = 'INSERT' then inn := true; else inn := old.status not in ('active','offroll'); end if;
  if inn then
    perform person_span_open('rank', new.id, new.joined_on, jsonb_build_object('rank', new.rank));
    perform person_span_open('term', new.id, new.joined_on, jsonb_build_object('roster', roster_, 'visiting', case when new.kind = 'visitor' then true end));
    -- 待入职的由确认入职时写；恢复在岗的由恢复的动作定
    if tg_op = 'INSERT' or old.status in ('pending','ignored') then
      perform person_span_open('school', new.id, new.joined_on, jsonb_build_object('org', nullif(btrim(new.school), ''), 'role', role_, 'mentor', nullif(btrim(new.mentor), '')));
      perform person_span_open('mode', new.id, new.joined_on, jsonb_build_object('mode', new.work_mode));
    end if;
    return null;
  end if;

  if new.joined_on is distinct from old.joined_on then perform person_span_joined(new.id, old.joined_on, new.joined_on); end if;
  if new.rank is distinct from old.rank and new.rank is not null then
    if old.rank is not null and not exists (select 1 from person_rank where person_id = new.id and voided_at is null) then perform person_span_put('rank', new.id, case when new.joined_on < d then new.joined_on end, null, jsonb_build_object('rank', old.rank)); end if;
    perform person_span_put('rank', new.id, person_span_day('rank', new.id), null, jsonb_build_object('rank', new.rank));
  end if;
  select * into t from person_term x where x.person_id = new.id and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true);
  if new.status is distinct from old.status and t.roster is distinct from roster_ then
    perform person_span_put('term', new.id, person_span_day('term', new.id), null, jsonb_build_object('roster', roster_, 'visiting', t.visiting, 'contract_no', t.contract_no));
  end if;
  -- 旧列被别处改了：补空的并进这一段，换了值的从今天起另起一段
  if (new.kind, new.school, new.mentor) is distinct from (old.kind, old.school, old.mentor) then
    select * into s from person_school x where x.person_id = new.id and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true);
    if new.kind is not distinct from old.kind then role_ := s.role; end if;
    b := jsonb_build_object('org', case when new.school is distinct from old.school then nullif(btrim(new.school), '') else s.org end, 'dept', case when new.school is distinct from old.school and s.org is not null then null else s.dept end,
      'role', role_, 'mentor', case when new.mentor is distinct from old.mentor then nullif(btrim(new.mentor), '') else s.mentor end);
    fill := s.id is null or not ((s.org is not null and b ->> 'org' is distinct from s.org) or (s.role is not null and role_ is distinct from s.role) or (s.mentor is not null and b ->> 'mentor' is distinct from s.mentor));
    if jsonb_strip_nulls(b) <> '{}'::jsonb then
      if s.id is null then perform person_span_open('school', new.id, new.joined_on, b); else perform person_span_put('school', new.id, case when fill then s.start_on else person_span_day('school', new.id) end, null, b); end if;
    elsif s.id is not null then
      perform set_config('app.span_ctx', '1', true);
      if s.start_on < d or s.start_on is null then update person_school set end_on = d - 1 where id = s.id; else update person_school set voided_at = now(), void_note = '当天登记又清空' where id = s.id; end if;
      perform set_config('app.span_ctx', '', true);
    end if;
    if new.kind is distinct from old.kind and (new.kind = 'visitor') is distinct from coalesce(t.visiting, false) then
      perform person_span_put('term', new.id, case when t.id is null then least(new.joined_on, d) else person_span_day('term', new.id) end, null, jsonb_build_object('roster', roster_, 'visiting', case when new.kind = 'visitor' then true end, 'contract_no', t.contract_no));
    end if;
  end if;
  if new.work_mode is distinct from old.work_mode then
    select * into m from person_mode x where x.person_id = new.id and x.voided_at is null and coalesce(x.start_on <= d, true) and coalesce(x.end_on >= d, true);
    if m.id is null then perform person_span_open('mode', new.id, new.joined_on, jsonb_build_object('mode', new.work_mode));
    elsif num_nonnulls(new.work_mode, m.city, m.load) = 0 then
      perform set_config('app.span_ctx', '1', true);
      if m.start_on < d or m.start_on is null then update person_mode set end_on = d - 1 where id = m.id; else update person_mode set voided_at = now(), void_note = '当天登记又清空' where id = m.id; end if;
      perform set_config('app.span_ctx', '', true);
    else perform person_span_put('mode', new.id, case when m.mode is null then m.start_on else person_span_day('mode', new.id) end, null, jsonb_build_object('mode', new.work_mode, 'city', m.city, 'tz', m.tz, 'load', m.load)); end if;
  end if;
  return null;
end $$;
drop trigger if exists zzz_spans on person;
create trigger zzz_spans after insert or update of status, rank, joined_on, left_on, kind, school, mentor, work_mode on person for each row execute function trg_person_spans();

-- 照各段写回旧列的那一下不算「类别变动」：要不要提醒财务由换段的动作判断，同一次变动最多一条
select pg_temp.fn_sub('trg_j_person_duty()', 'if new.kind is distinct from old.kind and old.kind is not null and', 'if coalesce(current_setting(''app.span_sync'', true), '''') <> ''1'' and new.kind is distinct from old.kind and old.kind is not null and');

-- ---------- 三、登记 ----------
create or replace function person_register(p_fields jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare f jsonb := '{}'; k text; pid uuid; kd text; st date; g jsonb; was text; s text;
  known text[] := array['name','no','status','joined_on','left_on','edu','direction','note','org','dept','role','mentor','mode','city','load','visiting','contract_no'];
begin
  perform need_perm('people.manage');
  if jsonb_typeof(p_fields) is distinct from 'object' then raise exception '登记的内容须是对象'; end if;
  for k in select jsonb_object_keys(p_fields) loop
    if k <> all (known) then raise exception '没有「%」这一项；可用：%', k, array_to_string(known, '、'); end if;
    if nullif(btrim(p_fields ->> k), '') is not null then f := f || jsonb_build_object(k, btrim(p_fields ->> k)); end if;
  end loop;
  if f ? 'role' and school_role_label(f ->> 'role') is null then raise exception '学校身份只能是 teacher 老师、postdoc 博后、phd 博士、master 硕士、undergrad 本科、staff 在职'; end if;
  if f ? 'mode' and f ->> 'mode' not in ('offline','online','both') then raise exception '参与方式只能是 offline 线下、online 线上、both 两样都有'; end if;
  if f ? 'load' and f ->> 'load' not in ('full','part') then raise exception '投入只能是 full 全职、part 兼职'; end if;
  s := coalesce(f ->> 'status', 'active'); st := (f ->> 'joined_on')::date;
  if st > app_today() then raise exception '加入日期不能在以后'; end if;
  kd := person_kind_from(f ->> 'role', (f ->> 'visiting')::boolean, 'intern', null);
  was := coalesce(current_setting('app.span_sync', true), '');
  perform set_config('app.span_sync', '1', true);
  pid := save_person_record(null, f ->> 'no', f ->> 'name', kd, s, st, (f ->> 'left_on')::date, f ->> 'edu', f ->> 'org', f ->> 'direction', f ->> 'mentor', f ->> 'note', null, null);
  perform set_config('app.span_sync', was, true);
  if s <> 'left' then perform person_span_put('rank', pid, st, null, jsonb_build_object('rank', (select rank from person where id = pid))); end if;
  g := jsonb_build_object('roster', case s when 'active' then 'on' when 'offroll' then 'off' end, 'visiting', nullif((f ->> 'visiting')::boolean, false), 'contract_no', f ->> 'contract_no');
  if jsonb_strip_nulls(g) <> '{}'::jsonb then perform person_span_put('term', pid, st, null, g); end if;
  g := jsonb_build_object('org', f ->> 'org', 'dept', f ->> 'dept', 'role', f ->> 'role', 'mentor', f ->> 'mentor');
  if jsonb_strip_nulls(g) <> '{}'::jsonb then perform person_span_put('school', pid, st, null, g); end if;
  k := nullif(regexp_replace(coalesce(f ->> 'city', ''), '市$', ''), '');
  g := jsonb_build_object('mode', f ->> 'mode', 'city', k, 'tz', city_tz(k), 'load', f ->> 'load');
  if num_nonnulls(f ->> 'mode', k, f ->> 'load') > 0 then perform person_span_put('mode', pid, st, null, g); end if;
  return pid;
end $$;
select pg_temp.fn_sub('save_person_record(uuid,text,text,text,text,date,date,text,text,text,text,text,uuid,text)', $x$wm not in ('online','offline') then raise exception '工作方式仅限线上或线下'$x$, $x$wm not in ('online','offline','both') then raise exception '参与方式仅限线上、线下或两样都有'$x$);

-- ---------- 四、查询 ----------
-- 在岗的人还缺哪几项。学生要有导师，常在线上的要有城市
create or replace function person_missing(p person, p_now jsonb) returns text[] language sql stable as $$
  select case when p.status not in ('active','offroll') or p.rank = 'director' then '{}'::text[] else array_remove(array[
    case when p_now ->> 'role' is null then '学校身份' end, case when p_now ->> 'org' is null then '单位' end,
    case when p_now ->> 'role' in ('postdoc','phd','master','undergrad') and p_now ->> 'mentor' is null then '导师' end, case when p.joined_on is null then '加入日期' end,
    case when p_now ->> 'mode' is null then '线上线下' end, case when p_now ->> 'mode' in ('online','both') and p_now ->> 'city' is null then '城市' end, case when p_now ->> 'load' is null then '全职兼职' end], null) end $$;

select pg_temp.fn_sub('people_list(jsonb)', $x$'status','rank','kind','unit','unassigned','q','limit','offset') then raise exception '没有「%」这个筛选项；可用：status、rank、kind、unit、unassigned、q、limit、offset'$x$,
  $x$'status','rank','kind','role','campus','mode','load','roster','unit','unassigned','missing','q','limit','offset') then raise exception '没有「%」这个筛选项；可用：status、rank、role、campus、mode、load、roster、unit、unassigned、missing、q、limit、offset'$x$);
select pg_temp.fn_sub('people_list(jsonb)', 'person_units(p.id, p.user_id) as units from person p left join app_user u on u.id = p.user_id', 'person_units(p.id, p.user_id) as units, a.now, case when has_perm(''people.manage'') then person_missing(p, a.now) end as missing from person p left join app_user u on u.id = p.user_id cross join lateral (select to_jsonb(z) as now from person_at(p.id, app_today()) z) a');
select pg_temp.fn_sub('people_list(jsonb)', $x$(f->>'kind' is null or m.kind = f->>'kind')$x$, $x$(f->>'kind' is null or m.kind = f->>'kind') and not exists (select 1 from unnest(array['role','campus','mode','load','roster']) z where f->>z is not null and m.now->>z is distinct from f->>z)
      and (coalesce((f->>'missing')::boolean, false) = false or cardinality(m.missing) > 0)$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$m.school, m.direction, m.note,$x$, $x$m.school, m.now->>'org', m.now->>'dept', m.now->>'city', m.direction, m.note,$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$(select coalesce(jsonb_agg(jsonb_build_object('id', h.id,$x$, $x$(select coalesce(jsonb_agg((h.now - 'rank' - 'tz') || jsonb_build_object('missing', h.missing, 'id', h.id,$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$'pending', count(*) filter (where status = 'pending')) from marked$x$, $x$'pending', count(*) filter (where status = 'pending'), 'missing', count(*) filter (where cardinality(missing) > 0)) from marked$x$);

select pg_temp.fn_sub('person_card(uuid)', $x$'units', person_units(p.id, p.user_id), 'wish_unit'$x$, $x$'now', (select to_jsonb(z) from person_at(p.id, app_today()) z), 'missing', case when mgr or mine then person_missing(p, (select to_jsonb(z) from person_at(p.id, app_today()) z)) end,
    'assets', case when mine or mgr or app_role() in ('finance','director') then coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'unit', r.unit, 'qty', a.quota, 'asset_no', a.asset_no, 'location', a.location, 'from_on', a.from_date) order by a.from_date, r.name) from resource_allocation a join resource r on r.id = a.resource_id where a.user_id = p.user_id and a.returned_on is null and r.kind = 'asset'), '[]') end,
    'units', person_units(p.id, p.user_id), 'wish_unit'$x$);

-- 按日期查一个人：那天的学校身份、参与方式、聘期、级别、归属、岗位。报酬不在这里
create or replace function person_day(p_person uuid, p_day date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p person; sc text := people_scope(); d date := coalesce(p_day, app_today());
begin
  if p_person is null then select * into p from person where user_id = app_uid(); else select * into p from person where id = p_person or user_id = p_person order by (id = p_person) desc limit 1; end if;
  if p.id is null or (sc <> 'all' and p.user_id is distinct from app_uid()) then return jsonb_build_object('scope', 'none', 'note', case when sc = 'all' then '没有这个人' else '你的账号只看得到本人；这不表示没有这个人' end); end if;
  return (select jsonb_build_object('scope', sc, 'person_id', p.id, 'name', p.name, 'day', d) || to_jsonb(z) || jsonb_build_object('rank_label', rank_label(z.rank), 'role_label', school_role_label(z.role)) from person_at(p.id, d) z)
    || (select jsonb_build_object('units', coalesce(jsonb_agg(jsonb_build_object('name', s.label, 'as', s.detail) order by s.label) filter (where s.part = 'unit'), '[]'), 'posts', coalesce(jsonb_agg(s.label order by s.label) filter (where s.part = 'post'), '[]'))
        from person_spans() s where s.person_id = p.id and s.part in ('unit','post') and coalesce(s.start_on <= d, true) and coalesce(s.end_on >= d, true));
end $$;

-- 负责人的经过取自研究单元换负责人的事件；从没换过的，看名单上的那一行
create or replace function person_unit_owned() returns table (id uuid, person_id uuid, name text, start_on date, end_on date) language sql stable security definer set search_path = public as $$
  with ev as (select v.obj_id as uid, v.id, (v.at at time zone 'Asia/Shanghai')::date as d, v.from_state as was, v.to_state as now_ from object_event v where v.obj_kind = 'unit' and v.event = 'owner_changed'),
  seg as (
    select e.uid, e.was as who, lag(e.d) over w as d1, e.d as d2 from ev e window w as (partition by e.uid order by e.id)
    union all select u.id, u.owner_id::text, (select max(e.d) from ev e where e.uid = u.id), null from project u where u.layer = 'paper' and u.owner_id is not null and u.active and not u.proposed)
  select s.uid, o.id, u.name, s.d1, s.d2 from seg s join project u on u.id = s.uid and u.layer = 'paper' and u.kind <> 'public' join person o on o.user_id::text = s.who $$;
revoke all on function person_unit_owned() from public;
select pg_temp.fn_sub('person_spans()', $x$case when u.owner_id = o.user_id then '负责人' else '成员' end, j.joined_on$x$, $x$case when u.owner_id = o.user_id and not exists (select 1 from object_event v where v.obj_kind = 'unit' and v.event = 'owner_changed' and v.obj_id = u.id) then '负责人' else '成员' end, j.joined_on$x$);
select pg_temp.fn_sub('person_spans()', $x$union all select u.id, o.id, 'unit', u.name, '负责人', null, null, false, null, null, '{}' from project u join person o on o.user_id = u.owner_id where u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public'
      and not exists (select 1 from project_member j where j.project_id = u.id and j.person_id = o.id and j.left_on is null)$x$,
  $x$union all select w.id, w.person_id, 'unit', w.name, '负责人', w.start_on, w.end_on, false, null, null, '{}' from person_unit_owned() w
      where w.start_on is not null or w.end_on is not null or not exists (select 1 from project_member j where j.project_id = w.id and j.person_id = w.person_id and j.left_on is null)$x$);

select pg_temp.fn_sub('people_actions(text,uuid)', $x$      || people_act('arrange_members', '安排到研究单元', dr,$x$, $x$      || people_act('person_school_set', '换学校身份', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(idp, people_arg('p_start', 'date', false, '从哪天起，不能在以后；和现在这一段的起始日相同是补充这一段；没传的项就是空，不沿用上一段'), people_arg('p_org', 'text', false, '所在单位：学校或公司'), people_arg('p_dept', 'text', false, '院系'), people_arg('p_role', 'text', false, 'teacher 老师、postdoc 博后、phd 博士、master 硕士、undergrad 本科、staff 在职'), people_arg('p_mentor', 'text', false, '导师')))
      || people_act('person_mode_set', '换参与方式', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(idp, people_arg('p_start', 'date', false, '从哪天起，规矩同上'), people_arg('p_mode', 'text', false, 'offline 线下、online 线上、both 两样都有'), people_arg('p_city', 'text', false, '常驻城市'), people_arg('p_load', 'text', false, 'full 全职、part 兼职')))
      || people_act('person_term_set', '换聘期', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(idp, people_arg('p_start', 'date', false, '从哪天起，规矩同上'), people_arg('p_end', 'date', false, '到哪天'), people_arg('p_roster', 'text', false, 'on 编内、off 非编'), people_arg('p_visiting', 'boolean', false, '是不是访问'), people_arg('p_contract_no', 'text', false, '合同编号')))
      || people_act('person_span_fix', '更正过去的记录', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(people_arg('p_part', 'text', true, 'school 学校身份、mode 参与方式、term 聘期、rank 级别（只有中心负责人）'), people_arg('p_id', 'uuid', true, '那一段的编号，读 person_span 视图'), people_arg('p_fields', 'jsonb', true, '只写要改的项，可改 start_on、end_on；{"remove":true} 是这一段本来就没有'), people_arg('p_note', 'text', true, '更正的原因')))
      || people_act('arrange_members', '安排到研究单元', dr,$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$'school:学校'$x$, $x$'school:学校，换学校用 person_school_set'$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$'kind:类别'$x$, $x$'kind:旧字段，照现值传，换学校身份用 person_school_set'$x$);
select pg_temp.fn_sub('people_actions(text,uuid)', $x$'work_mode:工作方式（online 或 offline）'$x$, $x$'work_mode:线上线下，照现值传，要换用 person_mode_set'$x$);

do $$ declare f text; r text; begin
  foreach f in array array['person_spans_backfill()','person_span_open(text,uuid,date,jsonb)','person_span_day(text,uuid)','person_span_joined(uuid,date,date)','trg_person_spans()','person_missing(person,jsonb)','person_unit_owned()'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
select expose('person_register(jsonb)', 'person_day(uuid,date)');
insert into rbac_fn (fn, perm) select f, 'people.manage' from unnest(array['person_register','person_school_set','person_mode_set','person_term_set','person_span_fix']) f on conflict do nothing;

-- ---------- 五、设置 › 规则参数 › 人员 ----------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'rule_param_def'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'bool' loop execute format('alter table rule_param_def drop constraint %I', c); end loop;
end $$;
alter table rule_param_def add constraint rule_param_def_kind_check check (kind in ('number','bool','time','date','list','map'));
insert into rule_param_def (key, grp, label, kind, integer, dflt, note, sort)
  select z.key, '人员', z.label, z.kind, false, p.value, z.note, z.sort from (values
    ('home_org', '本校的写法', 'list', '所在单位和其中一种写法对得上的算校内，填了别的算校外，没填的不算。一行一种写法', 200),
    ('city_tz', '城市和时区', 'map', '约 1v1 时按常驻城市写出当地时间；这里没有的城市只写北京时间。一行一个：城市，空格，时区', 201)) z(key, label, kind, note, sort) join path_param p on p.key = z.key
on conflict (key) do nothing;
select pg_temp.fn_sub('set_rule_param(text,jsonb)', $x$  elsif d.kind = 'bool' then$x$, $x$  elsif d.kind = 'list' then
    if jsonb_typeof(p_value) is distinct from 'array' or jsonb_array_length(p_value) = 0 or exists (select 1 from jsonb_array_elements(p_value) z where jsonb_typeof(z) <> 'string' or btrim(z #>> '{}') = '') then raise exception '「%」至少写一项', d.label; end if;
  elsif d.kind = 'map' then
    if jsonb_typeof(p_value) is distinct from 'object' or p_value = '{}'::jsonb then raise exception '「%」至少写一项', d.label; end if;
    if exists (select 1 from jsonb_each_text(p_value) z where z.value is null or not exists (select 1 from pg_timezone_names n where n.name = z.value)) then
      raise exception '没有「%」这个时区，写成 Asia/Shanghai 这样', (select z.value from jsonb_each_text(p_value) z where z.value is null or not exists (select 1 from pg_timezone_names n where n.name = z.value) limit 1); end if;
  elsif d.kind = 'bool' then$x$);
