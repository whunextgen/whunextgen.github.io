-- 0752 人员：一处改、几个人一起改（2026-12-25）
--   people_edit：给一位或几位改一样（级别、学校身份、参与方式、聘期、研究单元、档案里的几格），逐个报告改成没有、没改成的写明原因。
--   只写要改的几格，没写的不动。该记成哪一种由这里判断：原来空着的，补进现在这一段；原来有内容的，默认从 p_on（不写是今天）起另记一段，
--   p_wrong 为真是「原来填错了」，更正现在这一段，原来的留着。办理仍走原来的动作，规矩和权限都不变：
--   person_span_put 一类（people.manage）、set_rank 和安排研究单元（中心负责人）。
--   people_list 可以按编号只取几个人（ids）。
--   汇报给谁（person_report）：先看有没有单独指定；再看级别规则（path_param 的 report_rule：哪几级统一汇报给哪一位，如 RA、RI 汇报给中心负责人）；
--   都没有的按研究单元算——成员汇报给单元负责人，单元负责人汇报给课题负责人。三样都只有中心负责人能定。
--   只说明关系，不带任何权限。unit_adjust：中心负责人换研究单元的负责人或所挂课题。
-- 可重跑
-- 指南：已同步（web/src/guide.tsx「人员：名单和一个人的页」「安排」：点格子就地改、几个人一起改、没填的）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0752：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- 只在前面加 ids，后面那一串原样不动：0726 重跑时靠它认出已经改过
select pg_temp.fn_sub('people_list(jsonb)', $x$('status','rank','kind','role'$x$, $x$('ids','status','rank','kind','role'$x$);
select pg_temp.fn_sub('people_list(jsonb)', $x$      and (f->>'rank' is null or m.rank = f->>'rank')$x$, $x$      and (f->'ids' is null or f->'ids' ? m.id::text)
      and (f->>'rank' is null or m.rank = f->>'rank')$x$);

create table if not exists person_report (
  id uuid primary key default gen_random_uuid(), person_id uuid not null references person(id) on delete cascade, to_id uuid not null references person(id) on delete cascade,
  start_on date not null default app_today(), end_on date, created_by uuid references app_user(id), created_at timestamptz not null default now(), check (person_id <> to_id));
create unique index if not exists person_report_now on person_report(person_id) where end_on is null;
create index if not exists person_report_to on person_report(to_id) where end_on is null;
alter table person_report enable row level security;
revoke all on person_report from public;
do $$ declare r text; begin foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on person_report from %I', r); end if; end loop; end $$;

-- 现在每人汇报给谁，整批算。指定的人离开了，回到按研究单元算。在几个单元里的，按最早进的那个；自己负责的单元往上找课题负责人
drop function if exists person_reports();
create function person_reports() returns table (person_id uuid, to_id uuid, to_name text, auto boolean, why text) language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with post as materialized (select p.id, p.name, p.user_id, p.rank from person p where p.status in ('active','offroll')),
  fixed as (select r.person_id, q.id as to_id, q.name from person_report r join post q on q.id = r.to_id where r.end_on is null),
  rule as (select q.id as to_id, q.name, array(select jsonb_array_elements_text(c.value -> 'ranks')) as ranks from path_param c join post q on q.id = (c.value ->> 'to')::uuid where c.key = 'report_rule'),
  unit as (select u.id, u.code, u.owner_id, t.owner_id as lead_id from project u left join project t on t.id = u.parent_id where u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public'),
  near as (
    select distinct on (z.pid) z.pid, z.to_id, z.name from (
      select m.person_id as pid, q.id as to_id, q.name, 0 as o, m.joined_on as d, u.code from project_member m join unit u on u.id = m.project_id join post q on q.user_id = u.owner_id where m.left_on is null and m.person_id is not null and q.id <> m.person_id
      union all select me.id, q.id, q.name, 1, null::date, u.code from unit u join post me on me.user_id = u.owner_id join post q on q.user_id = u.lead_id where q.id <> me.id) z
    order by z.pid, z.o desc, z.d nulls last, z.code)
  select p.id, coalesce(f.to_id, k.to_id, n.to_id), coalesce(f.name, k.name, n.name), f.to_id is null, case when f.to_id is not null then 'set' when k.to_id is not null then 'rank' else 'unit' end
    from post p left join fixed f on f.person_id = p.id left join rule k on p.rank = any(k.ranks) and k.to_id <> p.id left join near n on n.pid = p.id and p.rank is distinct from 'director'
   where coalesce(f.to_id, k.to_id, n.to_id) is not null;
end $$;
create or replace function people_report_fill(p_rows jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return (select coalesce(jsonb_agg(x.v || jsonb_build_object('report_to', case when r.to_id is not null then jsonb_build_object('id', r.to_id, 'name', r.to_name, 'auto', r.auto, 'why', r.why) end) order by x.n), '[]')
    from jsonb_array_elements(p_rows) with ordinality x(v, n) left join person_reports() r on r.person_id = (x.v ->> 'id')::uuid);
end $$;
create or replace function person_report_set(p_person uuid, p_to uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare o person; q person; had person_report; x uuid; i int := 0;
begin
  perform need_arranger();
  -- 两人互相指定时一个等一个，不会绕成圈
  perform pg_advisory_xact_lock(hashtext('person_report'));
  select * into o from person where id = p_person;
  if o.status not in ('active','offroll') then raise exception '在岗的人才能定汇报给谁'; end if;
  select * into had from person_report where person_id = p_person and end_on is null;
  if had.to_id is not distinct from p_to then return false; end if;
  if p_to is not null then
    if p_to = p_person then raise exception '不能汇报给自己'; end if;
    select * into q from person where id = p_to;
    if not found or q.status not in ('active','offroll') then raise exception '汇报给的人要在岗'; end if;
    x := p_to;
    loop
      select r.to_id into x from person_reports() r where r.person_id = x;
      exit when x is null or i > 50; i := i + 1;
      if x = p_person then raise exception '%现在（逐级）汇报给%，绕成圈了。先改%汇报给谁', q.name, o.name, q.name; end if;
    end loop;
  end if;
  if had.start_on = app_today() then delete from person_report where id = had.id;
  elsif had.id is not null then update person_report set end_on = app_today() - 1 where id = had.id; end if;
  if p_to is not null then insert into person_report(person_id, to_id, created_by) values (p_person, p_to, app_uid()); end if;
  return true;
end $$;
-- 哪几级统一汇报给哪一位；p_to 空是取消这条规则。单独指定过的人不受影响
create or replace function report_rule_set(p_to uuid, p_ranks text[] default array['intern','assistant']) returns int language plpgsql security definer set search_path = public as $$
declare q person; x uuid; i int := 0;
begin
  perform need_arranger();
  perform pg_advisory_xact_lock(hashtext('person_report'));
  if p_to is null then delete from path_param where key = 'report_rule'; return 0; end if;
  if coalesce(cardinality(p_ranks), 0) = 0 or not p_ranks <@ array['intern','assistant','researcher','rising_star','pi'] then raise exception '级别只能是 intern、assistant、researcher、rising_star、pi'; end if;
  select * into q from person where id = p_to;
  if not found or q.status not in ('active','offroll') then raise exception '汇报给的人要在岗'; end if;
  if q.rank = any(p_ranks) then raise exception '%自己也在这几级里', q.name; end if;
  insert into path_param(key, value) values ('report_rule', jsonb_build_object('to', p_to, 'ranks', to_jsonb(p_ranks))) on conflict (key) do update set value = excluded.value;
  x := p_to;
  loop
    select r.to_id into x from person_reports() r where r.person_id = x;
    exit when x is null; i := i + 1;
    if x = p_to or i > 50 then raise exception '%现在（逐级）汇报给这几级里的人，会绕成圈。先改%汇报给谁', q.name, q.name; end if;
  end loop;
  return (select count(*)::int from person_reports() r where r.why = 'rank');
end $$;
create or replace function unit_adjust(p_unit uuid, p_owner uuid default null, p_topic uuid default null) returns text language plpgsql security definer set search_path = public as $$
declare u project; t project; n person; o person;
begin
  perform need_arranger();
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.active or u.proposed or u.kind = 'public' then raise exception '没有这个进行中的研究单元'; end if;
  if (p_owner is null) = (p_topic is null) then raise exception '一次改一样：负责人或所挂课题'; end if;
  if p_topic is not null then
    select * into t from project where id = p_topic;
    if not found or t.layer <> 'big' or not t.active or t.kind = 'public' then raise exception '请选一个在用的课题'; end if;
    if t.id = u.parent_id then raise exception '本来就在这个课题下'; end if;
    perform save_project(u.id, u.code, u.name, u.kind, u.owner_id, u.active, t.id);
    return format('「%s」已改到课题「%s」', u.name, t.name);
  end if;
  select * into n from person where id = p_owner;
  if not found or n.status not in ('active','offroll') then raise exception '负责人要在岗'; end if;
  if n.user_id is null then raise exception '%还没有登录过正则，登录以后才能当负责人', n.name; end if;
  if n.user_id = u.owner_id then raise exception '本来就是%负责', n.name; end if;
  select * into o from person where user_id = u.owner_id;
  perform save_project(u.id, u.code, u.name, u.kind, n.user_id, u.active, u.parent_id);
  -- 原负责人留在名单里，要移出再单独移
  if o.status in ('active','offroll') and not exists (select 1 from project_member where project_id = u.id and person_id = o.id and left_on is null) then perform roster_add(u.id, o.id, null); end if;
  return format('「%s」改由%s负责', u.name, n.name);
end $$;
do $$ declare f text; r text; begin
  foreach f in array array['person_reports()','people_report_fill(jsonb)','person_report_set(uuid,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop; end $$;
select expose('unit_adjust(uuid,uuid,uuid)', 'report_rule_set(uuid,text[])');
select pg_temp.fn_sub('people_list(jsonb)', $x$  into tot, cnt, rows_;$x$, $x$  into tot, cnt, rows_;
  rows_ := people_report_fill(rows_);$x$);
-- 不插在 units 和 wish_unit 之间：0726 重跑时靠那一串认出已经改过
select pg_temp.fn_sub('person_card(uuid)', $x$    'unassigned', p.status$x$, $x$    'report_to', people_report_fill(jsonb_build_array(jsonb_build_object('id', p.id))) -> 0 -> 'report_to',
    'unassigned', p.status$x$);

-- 内部：改一个人的一样。返回真是改了，假是原来就是这样
create or replace function person_edit_one(p_person uuid, p_part text, p_to jsonb, p_was jsonb, p_wrong boolean, p_on date, p_note text) returns boolean language plpgsql security definer set search_path = public as $$
declare o person; cur jsonb; now_ jsonb; ch jsonb := '{}'; k text; a text; b text; c text; over_ boolean := false; d date := app_today(); s0 date; st date; e date; m jsonb; who text;
  names constant jsonb := '{"org":"单位","dept":"院系","role":"学校身份","mentor":"导师","mode":"线下还是线上","city":"常驻城市","load":"全职还是兼职","roster":"编内还是非编","visiting":"访问人员","contract_no":"合同编号","end_on":"聘期止日","rank":"级别"}';
begin
  select * into o from person where id = p_person for update;
  if not found then raise exception '没有这个人'; end if;
  if p_part = 'units' then
    if nullif(p_to ->> 'from', '') is null then perform arrange_members((p_to ->> 'unit')::uuid, array[p_person]);
    elsif nullif(p_to ->> 'unit', '') is null then perform remove_project_member((p_to ->> 'from')::uuid, p_person);
    else perform move_member(p_person, (p_to ->> 'from')::uuid, (p_to ->> 'unit')::uuid); end if;
    return true;
  end if;
  if p_part = 'report' then
    select r.to_id::text into b from person_reports() r where r.person_id = p_person;
    a := coalesce(p_was ->> 'to', ''); b := coalesce(b, '');
    if p_was ? 'to' and a <> b and b <> coalesce(p_to ->> 'to', '') then raise exception '汇报给谁刚被别人改过，没有保存。请关掉重新打开，看过再改'; end if;
    return person_report_set(p_person, nullif(p_to ->> 'to', '')::uuid);
  end if;
  if p_part = 'record' then
    now_ := jsonb_build_object('name', o.name, 'no', o.no, 'joined', o.joined_on, 'left', o.left_on, 'edu', o.edu, 'direction', o.direction, 'note', o.note);
    if not exists (select 1 from jsonb_object_keys(p_to) x where not now_ ? x or coalesce(btrim(now_ ->> x), '') <> coalesce(btrim(p_to ->> x), '')) then return false; end if;
    perform person_record_edit(p_person, p_to, p_was);
    return true;
  end if;
  if p_part = 'rank' then cur := jsonb_build_object('rank', o.rank);
  else
    execute format('select to_jsonb(x) from %I x where x.person_id = $1 and x.voided_at is null and coalesce(x.start_on <= $2, true) and coalesce(x.end_on >= $2, true)', 'person_' || p_part) into cur using p_person, d;
    if p_part = 'term' and o.status in ('active','offroll') then cur := coalesce(cur, '{}') || jsonb_build_object('roster', case o.status when 'offroll' then 'off' else 'on' end); end if;
  end if;
  for k in select jsonb_object_keys(p_to) loop
    if k = 'basis' and p_part = 'rank' then continue; end if;
    a := coalesce(btrim(p_was ->> k), ''); b := coalesce(btrim(cur ->> k), ''); c := coalesce(btrim(p_to ->> k), '');
    if k = 'city' then c := regexp_replace(c, '市$', ''); end if;
    if k = 'visiting' then a := coalesce(nullif(a, ''), 'false'); b := coalesce(nullif(b, ''), 'false'); c := coalesce(nullif(c, ''), 'false'); end if;
    if b = c then continue; end if;
    if p_was ? k and a <> b then
      who := case k when 'role' then school_role_label(b) when 'rank' then rank_label(b) when 'mode' then case b when 'offline' then '线下' when 'online' then '线上' when 'both' then '线上和线下' end when 'load' then case b when 'full' then '全职' when 'part' then '兼职' end
        when 'roster' then case b when 'on' then '编内' when 'off' then '非编' end when 'visiting' then case b when 'true' then '是' else '否' end else left(b, 60) end;
      raise exception '「%」刚被别人改成「%」，没有保存。请关掉重新打开，看过再改', names ->> k, coalesce(nullif(who, ''), '空');
    end if;
    ch := ch || jsonb_build_object(k, nullif(c, '')); over_ := over_ or b <> '';
  end loop;
  if ch = '{}'::jsonb then return false; end if;
  if p_part = 'rank' then perform set_rank(p_person, p_to ->> 'rank', p_to ->> 'basis'); return true; end if;

  if cur ->> 'id' is not null and over_ and coalesce(p_wrong, false) then
    perform person_span_fix(p_part, (cur ->> 'id')::uuid, ch, coalesce(nullif(btrim(p_note), ''), '原来填错了'));
    return true;
  end if;
  s0 := (cur ->> 'start_on')::date;
  if cur ->> 'id' is null then   -- 现在没有这一段：第一次填，起始日可以不写；以前有过的，从今天起
    st := coalesce(p_on, case when exists (select 1 from person_school where p_part = 'school' and person_id = p_person and voided_at is null union all select 1 from person_mode where p_part = 'mode' and person_id = p_person and voided_at is null
      union all select 1 from person_term where p_part = 'term' and person_id = p_person and voided_at is null) then d end);
  elsif not over_ then st := s0;   -- 只是补上空着的几格，起止日不变
  else
    st := coalesce(p_on, d);
    if st < s0 then raise exception '现在这一段从 % 起，变的日期要在这之后；原来填错了的，选「原来填错了」', to_char(s0, 'YYYY-MM-DD'); end if;
    if p_part = 'term' then cur := cur - 'contract_no' - 'end_on'; end if;   -- 新的聘期不带旧的合同编号和止日
  end if;
  m := coalesce(cur, '{}') || ch; e := (m ->> 'end_on')::date;
  case p_part
    when 'school' then perform person_school_set(p_person, st, m ->> 'org', m ->> 'dept', m ->> 'role', m ->> 'mentor');
    when 'mode' then perform person_mode_set(p_person, st, m ->> 'mode', m ->> 'city', m ->> 'load');
    else perform person_term_set(p_person, st, e, m ->> 'roster', (m ->> 'visiting')::boolean, m ->> 'contract_no'); end case;
  return true;
end $$;

create or replace function people_edit(p_people uuid[], p_part text, p_to jsonb, p_was jsonb default '{}', p_wrong boolean default false, p_on date default null, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare x uuid; nm text; ok text[]; k text; n int := 0; same jsonb := '[]'; failed jsonb := '[]'; why text; l jsonb;
begin
  perform need_perm('people.manage');
  ok := case p_part when 'rank' then array['rank','basis'] when 'school' then array['org','dept','role','mentor'] when 'mode' then array['mode','city','load'] when 'term' then array['roster','visiting','contract_no','end_on']
    when 'units' then array['unit','from'] when 'report' then array['to'] when 'record' then array['name','no','joined','left','edu','direction','note'] end;
  if ok is null then raise exception '能改的是 rank 级别、school 学校身份和单位、mode 参与方式、term 聘期、units 研究单元、report 汇报给谁、record 档案'; end if;
  if coalesce(cardinality(p_people), 0) = 0 then raise exception '请选择人员'; end if;
  if cardinality(p_people) > 200 then raise exception '一次最多改 200 人'; end if;
  if jsonb_typeof(p_to) is distinct from 'object' or p_to = '{}'::jsonb then raise exception '没有改动'; end if;
  if jsonb_typeof(coalesce(p_was, '{}')) <> 'object' then raise exception '改之前的内容须是对象'; end if;
  for k in select jsonb_object_keys(p_to) loop
    if k <> all (ok) then raise exception '这一样里没有「%」；可用：%', k, array_to_string(ok, '、'); end if;
    if cardinality(p_people) > 1 and p_part = 'record' and k in ('name','no') then raise exception '姓名和编号只能一个人一个人改'; end if;
    begin
      if k in ('joined','left','end_on') then perform nullif(btrim(p_to ->> k), '')::date; elsif k = 'visiting' then perform (p_to ->> k)::boolean; elsif k in ('unit','from','to') then perform nullif(p_to ->> k, '')::uuid; end if;
    exception when others then raise exception '「%」的写法不对：日期写成 YYYY-MM-DD，研究单元写编号', k; end;
  end loop;
  if p_part = 'units' and coalesce(nullif(p_to ->> 'unit', ''), nullif(p_to ->> 'from', '')) is null then raise exception '请选择研究单元'; end if;
  if p_part = 'rank' and nullif(p_to ->> 'rank', '') is null then raise exception '请选择级别'; end if;
  -- 按编号排好再逐个锁，两边同时改同一批人时不会互相等住
  for x in select distinct y from unnest(p_people) y order by y loop
    select name into nm from person where id = x;
    begin
      if person_edit_one(x, p_part, p_to, coalesce(p_was -> x::text, '{}'), p_wrong, p_on, p_note) then n := n + 1; else same := same || jsonb_build_object('id', x, 'name', nm); end if;
    exception when raise_exception or insufficient_privilege then get stacked diagnostics why = message_text; failed := failed || jsonb_build_object('id', x, 'name', nm, 'why', why);
      when integrity_constraint_violation then failed := failed || jsonb_build_object('id', x, 'name', nm, 'why', '填的内容或日期和已有的记录对不上');
    end;
  end loop;
  l := people_list(jsonb_build_object('status', 'all', 'ids', to_jsonb(p_people), 'limit', 200));
  return jsonb_build_object('changed', n, 'same', same, 'failed', failed, 'rows', l -> 'rows', 'counts', l -> 'counts');
end $$;
revoke all on function person_edit_one(uuid, text, jsonb, jsonb, boolean, date, text) from public;
do $$ declare r text; begin foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function person_edit_one(uuid, text, jsonb, jsonb, boolean, date, text) from %I', r); end if; end loop; end $$;
insert into rbac_fn (fn, perm) values ('people_edit', 'people.manage') on conflict do nothing;
select expose('people_edit(uuid[],text,jsonb,jsonb,boolean,date,text)');

select pg_temp.fn_sub('people_actions(text,uuid)', $x$      || people_act('save_person_record', '修改资料',$x$, $x$      || people_act('people_edit', '改一样，可以几个人一起', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(people_arg('p_people', 'uuid[]', true, '人的编号，这个人是：' || p.id), people_arg('p_part', 'text', true, 'school 单位和学校身份、mode 参与方式、term 聘期、record 档案；rank 级别、units 研究单元、report 汇报给谁只有中心负责人能改'),
          people_arg('p_to', 'jsonb', true, '只写要改的几格，空是清掉。school：org、dept、role、mentor；mode：mode、city、load；term：roster、visiting、contract_no、end_on；record：name、no、joined、left、edu、direction、note；rank：rank、basis（依据，必填）；units：unit，另写 from 是从那里调过来，只写 from 是移出；report：to（人的编号，空是回到按规则算）'),
          people_arg('p_was', 'jsonb', false, '改之前看到的值，按人的编号写：{"编号":{"role":"master"}}；同一格已被别人改过的不改'), people_arg('p_wrong', 'boolean', false, '原来有内容的：假是从 on 那天起变了，另记一段；真是原来填错了，更正现在这一段'), people_arg('p_on', 'date', false, '从哪天起变的，不写是今天'), people_arg('p_note', 'text', false, '更正的原因，可以不写')))
      || people_act('save_person_record', '修改资料',$x$);
