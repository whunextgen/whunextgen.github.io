-- 406：中心负责人不经表决直接通过议案；网页、MCP、REST 共用 RPC 白名单
-- 保留 0122 的研究单元「通过即成立」副作用：direct_pass 时 motion_apply 仍按成立处理，不再等待助理确认
alter table motion add column if not exists direct_pass boolean not null default false;

do $$
declare d text := pg_get_functiondef('public.motion_apply(uuid, text)'::regprocedure); n text := d;
begin
  n := replace(n, E'      if m.threshold = ''abs_majority'' and u.parent_ok_at is not null then',
                  E'      if (m.threshold = ''abs_majority'' or coalesce(m.direct_pass, false)) and u.parent_ok_at is not null then');
  n := replace(n, E'perform notify_group(format(''研究单元成立：研究单元「%s」经联席会议在线表决通过（赞成 %s 人，共 %s 人），挂在课题「%s」之下，负责人 %s'',
          u.name, m.yes, m.total,',
E'perform notify_group(format(''研究单元成立：研究单元「%s」%s，挂在课题「%s」之下，负责人 %s'',
          u.name, case when coalesce(m.direct_pass, false) then ''经中心负责人直接通过'' else format(''经联席会议在线表决通过（赞成 %s 人，共 %s 人）'', m.yes, m.total) end,');
  n := replace(n, E'perform council_notify(u.owner_id, format(''研究单元「%s」经联席会议在线表决通过，已成立。本人为负责人，可管理成员名单'', u.name));',
E'perform council_notify(u.owner_id, format(''研究单元「%s」%s，已成立。本人为负责人，可管理成员名单'', u.name, case when coalesce(m.direct_pass, false) then ''经中心负责人直接通过'' else ''经联席会议在线表决通过'' end));');
  if n = d or position('coalesce(m.direct_pass, false)' in n) = 0 then raise exception '落回函数没有改上'; end if;
  execute n;
end $$;

create or replace function motion_director_pass(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare m motion; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  if n is not null and length(n) > 1800 then raise exception '说明不超过 1800 字'; end if;
  select * into m from motion where id = p_id for update;
  if not found or m.mtype <> 'main' or m.status not in ('proposed','seconded','voting','passed') then
    raise exception '只能直接通过待办理的主议案';
  end if;
  update motion set threshold = 'majority', status = 'effective', decided_at = now(), effective_at = now(),
    meeting_id = null, vote_until = null, veto_until = null, direct_pass = true,
    note = coalesce(n, note), decided_note = coalesce(n, decided_note)
  where id = p_id
  returning * into m;
  insert into motion_progress (motion_id, state, progress, plan, by_id, at)
  values (p_id, 'done', case when n is null then '中心负责人不经表决直接通过' else format('中心负责人不经表决直接通过：%s', n) end,
    null, app_uid(), app_now());
  perform motion_apply(p_id, 'effective');
end $$;
revoke execute on function motion_director_pass(uuid, text) from public;
select expose('motion_director_pass(uuid, text)');

do $$
declare d text := pg_get_viewdef('api.council_motion'::regclass, true); n text;
begin
  n := regexp_replace(rtrim(d, '; \n'),
    E'(\\s+FROM motion m\\s+WHERE)',
    E', app_role() = ''director''::text AND m.mtype = ''main''::text AND m.status = ANY (ARRAY[''proposed''::text, ''seconded''::text, ''voting''::text, ''passed''::text]) AS can_director_pass\\1',
    'i');
  if n = rtrim(d, '; \n') then raise exception '议题视图没有改上'; end if;
  execute 'create or replace view api.council_motion as ' || n;
end $$;
