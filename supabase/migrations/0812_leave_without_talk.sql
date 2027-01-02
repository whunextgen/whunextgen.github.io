-- 0812 退组可以不谈 1v1：由中心负责人写明理由，同时同意（中心负责人 2027-01-02 定）
--   没谈过的不登记成谈过：理由另记一格 talk_waived，也作为这次决定的说明，本人和提出人看得到。
--   谈过的照旧登记；退回照旧不需要 1v1；学期考核结论为建议退组的一样办。上线不改已有的事项，不发消息。
-- 指南：已同步（「离开」「决定」两节）
alter table center_decision add column if not exists talk_waived text;

create or replace function need_center_talk(p_kind text, p_ref uuid) returns void language plpgsql stable security definer set search_path = public as $$
declare d center_decision;
begin
  select * into d from center_decision where kind = p_kind and ref_id = p_ref and status = 'open' order by seq desc limit 1;
  if not found or (center_talk_person(d) is not null and center_talk_on(d) is null and d.talk_waived is null) then
    raise exception '请先和本人谈一次 1v1，登记后才能同意退组；不谈的，用「不谈直接同意」写明理由';
  end if;
end $$;

create or replace function decide_without_talk(p_id uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare d center_decision; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into d from center_decision where id = p_id for update;
  if not found or d.status <> 'open' then raise exception '这一项不存在或已办结'; end if;
  if center_talk_person(d) is null then raise exception '这一项不需要 1v1，直接决定即可'; end if;
  if center_talk_on(d) is not null then raise exception '已经有一次 1v1 的记录，直接决定即可'; end if;
  if nt is null then raise exception '请写明不谈 1v1 的理由'; end if;
  if length(nt) > 400 then raise exception '理由不超过 400 字'; end if;
  update center_decision set talk_waived = nt where id = p_id;
  perform decide_center(p_id, true, nt);
end $$;
revoke all on function decide_without_talk(uuid, text) from public;
grant execute on function decide_without_talk(uuid, text) to app_api;

do $$ declare v text := rtrim(pg_get_viewdef('api.center_decision'::regclass, true), E'; \n'); x text; begin
  if position('talk_waived' in v) = 0 then
    x := replace(v, E'\n   FROM center_decision d\n', E',\n    case when app_role() = ''director'' then d.talk_waived end as talk_waived\n   FROM center_decision d\n');
    if x = v then raise exception '0812：api.center_decision 没改到'; end if;
    execute 'create or replace view api.center_decision as ' || x;
  end if;
end $$;

-- 一个人能办什么：多一项
do $$ declare f regprocedure; d text; x text; a text := '      || people_act(''decide_center'', ''决定离开'''; begin
  select p.oid into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc like '%people_act(''decide_center'', ''决定离开''%';
  d := pg_get_functiondef(f);
  if position('decide_without_talk' in d) = 0 then
    x := replace(d, a, $q$      || people_act('decide_without_talk', '不谈 1v1，直接同意离开', dr, '只有中心负责人能决定，智能体代办也一样', d.id is not null and center_talk_person(d) is not null and center_talk_on(d) is null, case when d.id is null then '没有待决定的离开' else '不需要 1v1，或已经谈过，用 decide_center' end, jsonb_build_array(people_arg('p_id', 'uuid', true, '决定的编号：' || coalesce(d.id::text, '—')), people_arg('p_note', 'text', true, '不谈的理由，本人和提出人看得到')))
$q$ || a);
    if x = d then raise exception '0812：people_actions 没改到'; end if;
    execute x;
  end if;
end $$;
update todo_kind set go = '办理' where kind = 'director_talk';
