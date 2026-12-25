-- 0751 多人同时改同一个人：后保存的不再悄悄盖掉先保存的
--   一、person_record_edit：改档案只传改了的几格，没传的不动；同一格在打开以后被别人改过的，拒绝并说明
--   二、person_span_set：换一段、补填之前先核对，现在这一段还是不是打开时看到的那一段
--   原来的 save_person_record、person_school_set、person_mode_set、person_term_set 照旧能用，权限不变（people.manage）
-- 可重跑
-- 指南：不涉及（办法不变，只多一道核对）

create or replace function person_record_edit(p_id uuid, p_to jsonb, p_was jsonb default '{}') returns uuid language plpgsql security definer set search_path = public as $$
declare o person; now_ jsonb; m jsonb; k text; a text; b text; c text;
  names constant jsonb := '{"name":"姓名","no":"编号","joined":"加入日期","left":"离开日期","edu":"学历","direction":"研究方向","note":"备注"}';
begin
  perform need_perm('people.manage');
  if jsonb_typeof(p_to) is distinct from 'object' or p_to = '{}'::jsonb then raise exception '没有改动'; end if;
  if jsonb_typeof(coalesce(p_was, '{}')) <> 'object' then raise exception '改之前的内容须是对象'; end if;
  select * into o from person where id = p_id for update;
  if not found then raise exception '人员档案不存在'; end if;
  now_ := jsonb_build_object('name', o.name, 'no', o.no, 'joined', o.joined_on, 'left', o.left_on, 'edu', o.edu, 'direction', o.direction, 'note', o.note);
  for k in select jsonb_object_keys(p_to) loop
    if not names ? k then raise exception '档案里没有「%」这一项；可用：name、no、joined、left、edu、direction、note。学校身份、参与方式、聘期各有自己的动作', k; end if;
    a := coalesce(btrim(p_was ->> k), ''); b := coalesce(btrim(now_ ->> k), ''); c := coalesce(btrim(p_to ->> k), '');
    if coalesce(p_was, '{}') ? k and a <> b and b <> c then
      raise exception '「%」刚被别人改成「%」，没有保存。请关掉重新打开，看过再改', names ->> k, coalesce(nullif(left(b, 60), ''), '空');
    end if;
  end loop;
  m := now_ || p_to;
  return save_person_record(p_id, m ->> 'no', m ->> 'name', o.kind, o.status, nullif(btrim(m ->> 'joined'), '')::date, nullif(btrim(m ->> 'left'), '')::date,
    m ->> 'edu', o.school, m ->> 'direction', o.mentor, m ->> 'note', null, o.work_mode);
end $$;

create or replace function person_span_set(p_part text, p_person uuid, p_seen uuid, p_start date, p_end date, p_fields jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare cur uuid; who text; d date := app_today();
begin
  perform need_perm('people.manage');
  if p_part not in ('school','mode','term') then raise exception '能换的是 school 学校身份、mode 参与方式、term 聘期'; end if;
  if jsonb_typeof(p_fields) is distinct from 'object' then raise exception '要填的内容须是对象'; end if;
  perform 1 from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  execute format('select x.id, u.name from %I x left join app_user u on u.id = x.created_by where x.person_id = $1 and x.voided_at is null and coalesce(x.start_on <= $2, true) and coalesce(x.end_on >= $2, true)', 'person_' || p_part)
    into cur, who using p_person, d;
  if cur is distinct from p_seen then
    raise exception '%刚被%改过，没有保存。请关掉重新打开，看过再改', case p_part when 'school' then '学校身份' when 'mode' then '参与方式' else '聘期' end, coalesce(who, '别人');
  end if;
  return case p_part
    when 'school' then person_school_set(p_person, p_start, p_fields ->> 'org', p_fields ->> 'dept', p_fields ->> 'role', p_fields ->> 'mentor')
    when 'mode' then person_mode_set(p_person, p_start, p_fields ->> 'mode', p_fields ->> 'city', p_fields ->> 'load')
    else person_term_set(p_person, p_start, p_end, p_fields ->> 'roster', (p_fields ->> 'visiting')::boolean, p_fields ->> 'contract_no') end;
end $$;
insert into rbac_fn (fn, perm) values ('person_record_edit', 'people.manage'), ('person_span_set', 'people.manage') on conflict do nothing;
select expose('person_record_edit(uuid,jsonb,jsonb)', 'person_span_set(text,uuid,uuid,date,date,jsonb)');
