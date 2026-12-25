-- 0752 人员：一处改、几个人一起改（2026-12-25）
--   people_edit：给一位或几位改一样（级别、学校身份、参与方式、聘期、研究单元、档案里的几格），逐个报告改成没有、没改成的写明原因。
--   只写要改的几格，没写的不动。该记成哪一种由这里判断：原来空着的，补进现在这一段；原来有内容的，默认从 p_on（不写是今天）起另记一段，
--   p_wrong 为真是「原来填错了」，更正现在这一段，原来的留着。办理仍走原来的动作，规矩和权限都不变：
--   person_span_put 一类（people.manage）、set_rank 和安排研究单元（中心负责人）。
--   people_list 可以按编号只取几个人（ids）。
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
    when 'units' then array['unit','from'] when 'record' then array['name','no','joined','left','edu','direction','note'] end;
  if ok is null then raise exception '能改的是 rank 级别、school 学校身份和单位、mode 参与方式、term 聘期、units 研究单元、record 档案'; end if;
  if coalesce(cardinality(p_people), 0) = 0 then raise exception '请选择人员'; end if;
  if cardinality(p_people) > 200 then raise exception '一次最多改 200 人'; end if;
  if jsonb_typeof(p_to) is distinct from 'object' or p_to = '{}'::jsonb then raise exception '没有改动'; end if;
  if jsonb_typeof(coalesce(p_was, '{}')) <> 'object' then raise exception '改之前的内容须是对象'; end if;
  for k in select jsonb_object_keys(p_to) loop
    if k <> all (ok) then raise exception '这一样里没有「%」；可用：%', k, array_to_string(ok, '、'); end if;
    if cardinality(p_people) > 1 and p_part = 'record' and k in ('name','no') then raise exception '姓名和编号只能一个人一个人改'; end if;
    begin
      if k in ('joined','left','end_on') then perform nullif(btrim(p_to ->> k), '')::date; elsif k = 'visiting' then perform (p_to ->> k)::boolean; elsif k in ('unit','from') then perform nullif(p_to ->> k, '')::uuid; end if;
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

select pg_temp.fn_sub('people_actions(text,uuid)', $x$      || people_act('save_person_record', '修改资料',$x$, $x$      || people_act('people_edit', '改一样，可以几个人一起', pm, '需要维护人员的权限（people.manage）', st not in ('pending','ignored'), lb || '，先确认在岗', jsonb_build_array(people_arg('p_people', 'uuid[]', true, '人的编号，这个人是：' || p.id), people_arg('p_part', 'text', true, 'school 单位和学校身份、mode 参与方式、term 聘期、record 档案；rank 级别、units 研究单元只有中心负责人能改'),
          people_arg('p_to', 'jsonb', true, '只写要改的几格，空是清掉。school：org、dept、role、mentor；mode：mode、city、load；term：roster、visiting、contract_no、end_on；record：name、no、joined、left、edu、direction、note；rank：rank、basis（依据，必填）；units：unit，另写 from 是从那里调过来，只写 from 是移出'),
          people_arg('p_was', 'jsonb', false, '改之前看到的值，按人的编号写：{"编号":{"role":"master"}}；同一格已被别人改过的不改'), people_arg('p_wrong', 'boolean', false, '原来有内容的：假是从 on 那天起变了，另记一段；真是原来填错了，更正现在这一段'), people_arg('p_on', 'date', false, '从哪天起变的，不写是今天'), people_arg('p_note', 'text', false, '更正的原因，可以不写')))
      || people_act('save_person_record', '修改资料',$x$);
