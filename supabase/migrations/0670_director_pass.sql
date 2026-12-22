-- 0670 中心负责人不经表决直接通过议题（#406）；网页、MCP、REST 共用 RPC 白名单
-- 与此前手工改库的口径一致：threshold = 'majority'、status = 'effective'、decided_at / effective_at = now()、清空 meeting_id / vote_until，写说明，
-- 再调 motion_apply。研究单元因此进入「待助理确认成立」，不当即成立（「通过即成立」只属于在线表决过半的）。
-- 指南：已同步（web/src/guide.tsx 联席会议相关条目；docs/manual/director.md 二）
alter table motion add column if not exists direct_pass boolean not null default false;

create or replace function motion_director_pass(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare m motion; r text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人直接通过' using errcode = '42501'; end if;
  if length(r) > 1000 then raise exception '说明不超过 1000 字'; end if;
  select * into m from motion where id = p_id for update;
  if not found then raise exception '议题不存在'; end if;
  if m.mtype <> 'main' or m.status not in ('proposed', 'seconded', 'voting', 'passed') then
    raise exception '只能直接通过还没有结果或在否决期内的议题；修正案、复议、过问和程序动议不适用';
  end if;
  update motion set direct_pass = true, threshold = 'majority', status = 'effective', decided_at = now(), effective_at = now(),
    meeting_id = null, vote_until = null, veto_until = null,
    note = '中心负责人不经表决直接通过' || coalesce('：' || r, ''), decided_note = coalesce(r, decided_note)
  where id = p_id returning * into m;
  insert into motion_progress (motion_id, state, progress, plan, by_id, at)
  values (p_id, 'not_started', m.note, '按决议办理', app_uid(), app_now());
  perform motion_apply(p_id, 'effective');
  if m.proposer_id is distinct from app_uid() then
    perform council_notify(m.proposer_id, format('议题直接通过：%s 已由中心负责人不经表决直接通过，即时生效%s', motion_label(m), coalesce('。说明：' || left(r, 300), '')));
  end if;
end $$;
select expose('motion_director_pass(uuid, text)');

-- 通知、群里的结果和议程不写「表决通过」、不写票数
do $$
declare d text; n text; r record;
begin
  for r in select * from (values
    ('motion_apply(uuid, text)', $a$的申请经联席会议表决通过，决议已生效%s', u.name,$a$, $b$的申请%s，决议已生效%s', u.name, case when m.direct_pass then '由中心负责人直接通过' else '经联席会议表决通过' end,$b$),
    ('motion_apply(uuid, text)', $a$format('联席会议决议生效：研究单元「%s」的申请已通过%s', u.name,$a$, $b$format('%s：研究单元「%s」的申请已通过%s', case when m.direct_pass then '中心负责人直接通过' else '联席会议决议生效' end, u.name,$b$),
    ('trg_council_vote_chat()', $a$  if new.mtype <> 'main' then return new; end if;$a$, $b$  if new.mtype <> 'main' then return new; end if;
  -- 中心负责人直接通过：已在表决或否决期内的，告诉联席会议不用再投；其余不另发群消息
  if new.direct_pass and new.status = 'effective' then
    if old.status in ('voting', 'passed') then
      perform session_post(array['council'], format('联席会议议题：第 %s 号「%s」已由中心负责人直接通过，即时生效，不再表决', new.seq, new.title), '#/motion/' || new.id, '查看议题', null,
        jsonb_build_object('motion', new.id, 'kind', 'vote_result', 'status', new.status));
    end if;
    return new;
  end if;$b$),
    ('council_online(timestamptz)', $a$      else format('第 %s 号「%s」%s（同意$a$, $b$      when x.direct_pass and x.status = 'effective' then format('第 %s 号「%s」已生效。%s', x.seq, x.title, text_flat(x.note, 100))
      else format('第 %s 号「%s」%s（同意$b$)
  ) as t(fn, a, b) loop
    d := pg_get_functiondef(('public.' || r.fn)::regprocedure);
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
  -- 议题视图：末尾加 direct_pass、can_director_pass
  d := rtrim(pg_get_viewdef('api.council_motion'::regclass, true), E'; \n');
  n := regexp_replace(d, E'(\\s+FROM motion m\\s+WHERE)', E',\n    m.direct_pass,\n    app_role() = ''director'' AND m.mtype = ''main'' AND m.status = ANY (ARRAY[''proposed'', ''seconded'', ''voting'', ''passed'']) AS can_director_pass\\1');
  if n = d then raise exception '议题视图没有改上'; end if;
  execute 'create or replace view api.council_motion as ' || n;
end $$;
