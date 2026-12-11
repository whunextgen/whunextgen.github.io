-- 联动第二轮 h 线（二）：研究、考核、人事、系统设置这一侧「做了，但不告诉人」的格子
--   收回授权 → 本人；认领考核人 → 申请人，两人齐了 → 两名考核人；移出质疑队伍 → 本人；改成果作者 → 被加入或移出的作者；
--   撤回加入申请 → 人事岗；撤回研究单元申请 → 课题负责人；撤回平行投稿报备 → 受理人；撤回考核 → 考核人；
--   撤回立项申请 → 秘书岗；评定完成 → 逐个课题通知负责人；手工启用或停用课题 → 负责人和下属单元负责人；
--   记入质疑 → 单元负责人和提出人，再次提出 → 负责人和队员；主线自动认定 → 本人，本级全部完成 → 提示可申请考核；
--   确认入职材料 → 记 hr_event；新论文登记撤回 → 已发出的群卡片改为已撤回；报备挂的投稿点被删 → 提交人；
--   阶段稿文档读不到 → 提交人；反馈转议题连续失败 → 也告诉提交人

-- ---------- 收回授权 ----------
create or replace function revoke_grant(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare g rbac_grant; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('rbac.manage');
  select * into g from rbac_grant where id = p_id for update;
  if not found then raise exception '授权不存在'; end if;
  if g.revoked_at is not null then raise exception '该授权已收回'; end if;
  update rbac_grant set revoked_at = now(), revoked_by = app_uid() where id = p_id;
  insert into rbac_log (actor, action, user_id, summary) values (app_uid(), 'revoke', g.user_id,
    format('收回 %s 的「%s」%s', (select name from app_user where id = g.user_id), (select name from rbac_role where id = g.role_id), coalesce('。' || nt, '')));
  perform emit_event('rbac_grant', p_id, 'revoked', 'active', 'revoked', jsonb_build_object('user', g.user_id, 'role', g.role_id, 'note', nt));
end $$;

create or replace function h_on_grant_revoked(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform notify_user((e.data->>'user')::uuid, format('你的岗位授权「%s」已由%s收回%s。相应的页面和操作随之不可用',
    (select name from rbac_role where id = (e.data->>'role')::uuid), coalesce((select name from app_user where id = e.actor), '正则'),
    coalesce('。说明：' || (e.data->>'note'), '')));
end $$;

-- ---------- 认领考核人 ----------
create or replace function join_examiner(p_id uuid, p_no_conflict boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a assessment; u uuid; n int;
begin
  select * into a from assessment where id = p_id for update;
  if not found or a.kind <> 'ra' then raise exception '只有 RA 考核由 Researcher 担任考核人'; end if;
  if a.status <> 'applied' then raise exception '考核人已齐'; end if;
  if not user_rank_at_least(app_uid(), 'researcher') then raise exception '考核人由 Researcher 担任' using errcode = '42501'; end if;
  select user_id into u from person where id = a.person_id;
  if u = app_uid() then raise exception '不能考核本人'; end if;
  if not coalesce(p_no_conflict, false) then raise exception '与申请人有私人关系的，不担任考核人；请确认没有私人关系'; end if;
  if exists (select 1 from project_member m join project p on p.id = m.project_id where m.user_id = u and m.left_on is null and p.layer = 'paper' and p.owner_id = app_uid()) then
    raise exception '申请人所在研究单元的负责人不担任考核人'; end if;
  select count(*) into n from assessment_examiner where assessment_id = p_id;
  if n >= 2 then raise exception '考核人已齐'; end if;
  insert into assessment_examiner (assessment_id, user_id) values (p_id, app_uid());
  perform emit_event('assessment', p_id, 'examiner_joined', null, null, jsonb_build_object('user', app_uid(), 'count', n + 1));
exception when unique_violation then raise exception '已是考核人';
end $$;

-- ---------- 撤回考核 ----------
create or replace function withdraw_assessment(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a assessment; x uuid;
begin
  select * into a from assessment where id = p_id for update;
  if not found then raise exception '考核不存在'; end if;
  if not exists (select 1 from person where id = a.person_id and user_id = app_uid()) and app_role() is distinct from 'director' then raise exception '由申请人撤回' using errcode = '42501'; end if;
  if a.status not in ('applied','examining','recommended') then raise exception '这项考核已办结'; end if;
  if exists (select 1 from motion where ref_kind = 'assessment' and ref_id = p_id and status = 'voting') then raise exception '这项考核正在联席会议表决，表决结束前不能撤回'; end if;
  update assessment set status = 'withdrawn', decided_at = now() where id = p_id;
  for x in select id from motion where ref_kind = 'assessment' and ref_id = p_id and status in ('proposed','seconded') loop
    perform motion_withdraw(x, '考核申请已撤回');
  end loop;
  perform emit_event('assessment', p_id, 'withdrawn', a.status, 'withdrawn', '{}'::jsonb);
end $$;

create or replace function h_on_assessment(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a assessment; nm text; who uuid; u uuid; names text;
begin
  select * into a from assessment where id = e.obj_id;
  if not found then return; end if;
  select p.name, p.user_id into nm, who from person p where p.id = a.person_id;
  if e.event = 'examiner_joined' then
    perform notify_user(who, format('RA 考核：%s 认领为你的考核人（%s/2）%s', (select name from app_user where id = (e.data->>'user')::uuid), e.data->>'count',
      case when (e.data->>'count')::int >= 2 then '。两名考核人已齐，等他们布置小任务' else '' end));
    if (e.data->>'count')::int >= 2 then
      select string_agg(x.name, '、' order by ae.user_id) into names from assessment_examiner ae join app_user x on x.id = ae.user_id where ae.assessment_id = a.id;
      for u in select user_id from assessment_examiner where assessment_id = a.id loop
        perform notify_sys(u, format('RA 考核：%s 的两名考核人已齐（%s），请商量后由一人布置小任务', nm, names));
      end loop;
    end if;
  elsif e.event = 'withdrawn' then
    for u in select user_id from assessment_examiner where assessment_id = a.id loop
      perform notify_user(u, format('%s 撤回了%s申请，你不用再考核', nm, coalesce(assess_label(a.kind), '考核')));
    end loop;
  end if;
end $$;

-- ---------- 质疑：移出队伍、记入、再次提出 ----------
create or replace function remove_query_member(p_query uuid, p_user uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare q query; p project;
begin
  select * into q from query where id = p_query;
  if not found then raise exception '质疑不存在'; end if;
  select * into p from project where id = q.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director' or p_user = app_uid()) then raise exception '由研究单元的负责人办理' using errcode = '42501'; end if;
  if q.status <> 'open' then raise exception '这条质疑已回应，队伍不再变动'; end if;
  delete from query_member where query_id = p_query and user_id = p_user;
  if not found then raise exception '不在队里'; end if;
  perform emit_event('query', p_query, 'member_removed', null, null, jsonb_build_object('user', p_user));
end $$;

create or replace function h_on_query(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare q query; p project; t text; u uuid; who uuid;
begin
  select * into q from query where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  t := format('%s：%s', axis_label(q.axis), left(q.body, 60));
  if e.event = 'member_removed' then
    perform notify_user_link((e.data->>'user')::uuid, format('质疑小队：你已移出研究单元「%s」的质疑小队（%s），自下一期起不再参与这一条的分配', p.name, t), '#/unit/' || p.id);
  elsif e.event = 'created' and q.status = 'open' then
    for who in select distinct x from (values (p.owner_id), ((select user_id from person where id = q.person_id))) v(x) where x is not null loop
      perform notify_user_link(who, format('质疑：研究单元「%s」记入一条新质疑（%s）%s。请在下一期阶段稿里回应', p.name, t,
        coalesce('，提出人 ' || (select name from app_user where id = q.raised_by), '')), '#/unit/' || p.id);
    end loop;
    if q.raised_by is not null and q.raised_by is distinct from p.owner_id then
      perform notify_user_link(q.raised_by, format('质疑：你在研究单元「%s」提出的质疑已记入（%s），负责人回应后会告诉你', p.name, t), '#/unit/' || p.id);
    end if;
  elsif e.event = 'created' and q.status = 'again' then
    for who in select distinct x from (
        select p.owner_id x union all select user_id from person where id = q.person_id
        union all select m.user_id from query_member m where m.query_id = q.parent_id) s where x is not null loop
      perform notify_user_link(who, format('质疑：研究单元「%s」有一条质疑被再次提出（%s），之前的回应没有解决，请继续回应', p.name, t), '#/unit/' || p.id);
    end loop;
  end if;
end $$;

-- ---------- 改成果作者 ----------
create or replace function achievement_save(p_id uuid, p_title text, p_venue text, p_year integer, p_link text, p_doi text, p_authors uuid[], p_other text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a achievement; u uuid; i int := 0; v_doi text := nullif(btrim(coalesce(p_doi, '')), '');
        v_link text := nullif(btrim(coalesce(p_link, '')), ''); v_title text := nullif(btrim(coalesce(p_title, '')), '');
        before uuid[]; added uuid[]; removed uuid[];
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into a from achievement where id = p_id for update;
  if not found then raise exception '没有这项成果'; end if;
  if not can_fix_milestone(a.project_id) then raise exception '只有研究单元负责人、名单里的人、财务岗和中心负责人可以修改成果' using errcode = '42501'; end if;
  if v_title is null then raise exception '请填题目'; end if;
  if length(v_title) > 300 then raise exception '题目不超过 300 字'; end if;
  if p_year is not null and (p_year < 2000 or p_year > 2100) then raise exception '年份不对'; end if;
  if v_link is not null and (v_link !~* '^https?://\S+$' or length(v_link) > 500) then raise exception '链接须以 http:// 或 https:// 开头'; end if;
  if v_doi is not null then
    v_doi := substring(v_doi from '^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)?(10\.[0-9]{4,9}/\S+)$');
    if v_doi is null then raise exception 'DOI 写成 10. 开头的编号'; end if;
  end if;
  if length(p_other) > 1000 then raise exception '中心以外的作者不超过 1000 字'; end if;
  foreach u in array coalesce(p_authors, '{}') loop
    if not achievement_author_ok(a.project_id, u) then raise exception '作者只能从这个研究单元的负责人和名单里选'; end if;
  end loop;
  before := array(select user_id from achievement_author where achievement_id = a.id);
  update achievement set title = v_title, venue = nullif(btrim(coalesce(p_venue, '')), ''), year = p_year, link = v_link, doi = v_doi,
    other_authors = nullif(btrim(coalesce(p_other, '')), ''), updated_at = now() where id = a.id;
  delete from achievement_author where achievement_id = a.id;
  foreach u in array coalesce(p_authors, '{}') loop
    i := i + 1;
    insert into achievement_author (achievement_id, user_id, ord) values (a.id, u, i) on conflict do nothing;
  end loop;
  added := array(select x from unnest(coalesce(p_authors, '{}')) x where not x = any (before));
  removed := array(select x from unnest(before) x where not x = any (coalesce(p_authors, '{}')));
  if cardinality(added) + cardinality(removed) > 0 then
    perform emit_event('achievement', a.id, 'authors_changed', null, null, jsonb_build_object('added', to_jsonb(added), 'removed', to_jsonb(removed)));
  end if;
end $$;

create or replace function h_on_achievement_authors(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a achievement; p project; u text;
begin
  select * into a from achievement where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = a.project_id;
  for u in select jsonb_array_elements_text(coalesce(e.data->'added', '[]')) loop
    perform notify_user_link(u::uuid, format('成果「%s」（研究单元「%s」）把你加为作者', left(a.title, 80), p.name), '#/unit/' || p.id);
  end loop;
  for u in select jsonb_array_elements_text(coalesce(e.data->'removed', '[]')) loop
    perform notify_user_link(u::uuid, format('成果「%s」（研究单元「%s」）的作者里已没有你。如有出入请找研究单元负责人', left(a.title, 80), p.name), '#/unit/' || p.id);
  end loop;
end $$;

-- ---------- 撤回加入申请 ----------
create or replace function withdraw_admission(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a admission;
begin
  select * into a from admission where id = p_id for update;
  if not found or a.recommender <> app_uid() then raise exception '由推荐人撤回' using errcode = '42501'; end if;
  if a.status not in ('pending','voting') then raise exception '已办结的不能撤回'; end if;
  if a.status = 'voting' then perform motion_auto_withdraw('admission', a.id, a.year); end if;
  update admission set status = 'withdrawn', decided_at = now() where id = p_id;
  perform emit_event('admission', p_id, 'withdrawn', a.status, 'withdrawn', '{}'::jsonb);
end $$;

create or replace function h_on_admission_withdrawn(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a admission;
begin
  select * into a from admission where id = e.obj_id;
  if not found then return; end if;
  perform notify_perm('people.manage', format('加入申请已撤回：%s 撤回了推荐 %s（%s）加入中心的申请%s，不用再办',
    (select name from app_user where id = a.recommender), a.name, admission_kind_label(a.kind), case when e.from_state = 'voting' then '，联席议题随之撤下' else '' end));
end $$;

-- ---------- 撤回研究单元申请 ----------
create or replace function withdraw_unit(p_unit uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u project; t project;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
  if u.owner_id is distinct from app_uid() and not has_perm('budget.setup') then raise exception '仅申请人和财务岗可撤回申请' using errcode = '42501'; end if;
  select * into t from project where id = u.parent_id;
  delete from project_member where project_id = p_unit;
  delete from project where id = p_unit;
  perform motion_auto_withdraw('unit', p_unit, null);
  perform emit_event('unit', p_unit, 'withdrawn', 'applying', 'withdrawn',
    jsonb_build_object('name', u.name, 'owner', u.owner_id, 'topic', t.id, 'topic_name', t.name, 'topic_owner', t.owner_id));
end $$;

create or replace function h_on_unit_withdrawn(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if (e.data->>'topic_owner') is null then return; end if;
  perform notify_user_link((e.data->>'topic_owner')::uuid, format('研究单元申请已撤回：「%s」（%s 申请，挂在课题「%s」下）已由%s撤回',
    e.data->>'name', coalesce((select name from app_user where id = (e.data->>'owner')::uuid), '—'), e.data->>'topic_name',
    coalesce((select name from app_user where id = e.actor), '申请人')), '#/project/' || (e.data->>'topic'));
end $$;

-- ---------- 撤回平行投稿报备 ----------
create or replace function withdraw_parallel_report(p_seq integer) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p parallel_report;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from parallel_report where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个报备，或不是你提交的'; end if;
  if p.status not in ('pending', 'returned') then raise exception '%的报备不能撤回', parallel_report_status_label(p.status); end if;
  update parallel_report set status = 'withdrawn', updated_at = now() where id = p.id;
  perform emit_event('parallel_report', p.id, 'withdrawn', p.status, 'withdrawn', jsonb_build_object('seq', p.seq));
end $$;

-- 挂的投稿点被删（外键 on delete set null 会改这一行）：报备留着，告诉提交人
create or replace function trg_h_parallel_unlinked() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('parallel_report', new.id, 'milestone_unlinked', old.milestone_id::text, null, jsonb_build_object('seq', new.seq, 'milestone', old.milestone_id));
  return null;
end $$;
drop trigger if exists h_parallel_unlinked on parallel_report;
create trigger h_parallel_unlinked after update of milestone_id on parallel_report for each row
  when (old.milestone_id is not null and new.milestone_id is null) execute function trg_h_parallel_unlinked();

create or replace function h_on_parallel_report(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p parallel_report;
begin
  select * into p from parallel_report where id = e.obj_id;
  if not found then return; end if;
  if e.event = 'withdrawn' then
    perform parallel_report_tell_acceptors(format('平行投稿报备第 %s 号（%s，%s 提交）已由本人撤回，不用再受理', p.seq, p.project_name,
      (select name from app_user where id = p.user_id)));
  elsif e.event = 'milestone_unlinked' then
    perform notify_sys_link(p.user_id, format('你的平行投稿报备第 %s 号（%s）原来挂的投稿点已删除，报备本身还在。如有新的投稿点，请在报备里重新选上', p.seq, p.project_name),
      '#/parallel-report', '查看报备');
  end if;
end $$;

-- ---------- 撤回立项申请 ----------
create or replace function withdraw_proposal(p_year integer, p_project uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare k tier_pick; p project;
begin
  if not can_edit_project(p_project) then raise exception '仅申请人和财务岗可撤回立项申请' using errcode = '42501'; end if;
  perform lock_year(p_year);
  select * into p from project where id = p_project;
  select * into k from tier_pick where year = p_year and project_id = p_project for update;
  if not found or k.kind <> 'new' or not p.proposed then raise exception '该课题不是待立项的申请'; end if;
  if k.decided_tier_id is not null or k.rejected then raise exception '评定结果已录入，不得撤回'; end if;
  if exists (select 1 from project_budget b join project q on q.id = b.project_id where (q.id = p_project or q.parent_id = p_project) and b.status = 'submitted') then
    raise exception '已提交的预算请先撤回，再撤回立项申请';
  end if;
  delete from project_budget b using project q where q.id = b.project_id and (q.id = p_project or q.parent_id = p_project);
  delete from tier_pick where year = p_year and project_id = p_project;
  delete from project where parent_id = p_project;
  delete from project where id = p_project;
  perform emit_event('topic', p_project, 'proposal_withdrawn', 'proposed', 'withdrawn', jsonb_build_object('year', p_year, 'name', p.name, 'owner', p.owner_id));
end $$;

create or replace function h_on_proposal_withdrawn(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform notify_perm('budget.evaluate', format('立项申请已撤回：%s 年度新课题「%s」（%s）已由%s撤回，相应的评定和联席议题不用再办', e.data->>'year', e.data->>'name',
    coalesce((select name from app_user where id = (e.data->>'owner')::uuid), '—'), coalesce((select name from app_user where id = e.actor), '申请人')));
end $$;

-- ---------- 评定完成：逐个课题通知结果 ----------
create or replace function settle_tiers(p_year integer) returns void
language plpgsql security definer set search_path to 'public' as $$
declare y budget_year; n int; s numeric; tot numeric; r record;
begin
  perform need_perm('budget.approve');
  y := lock_year(p_year);
  if y.stage <> 'declare' then raise exception '% 年度预算已过评定阶段', p_year; end if;
  if y.plan_at is null then raise exception '% 年度预算方案尚未批准', p_year; end if;
  if not exists (select 1 from tier_pick where year = p_year) then raise exception '尚无课题申请档次'; end if;
  select count(*) into n from tier_pick where year = p_year and decided_tier_id is null and not rejected;
  if n > 0 then raise exception '尚有 % 个课题未评定', n; end if;
  select count(*) into n from project_budget b join project p on p.id = b.project_id join project g on g.id = coalesce(p.parent_id, p.id)
  where b.year = p_year and b.status = 'submitted' and g.kind <> 'public'
    and not exists (select 1 from tier_pick k where k.year = p_year and k.project_id = g.id)
    and not exists (select 1 from budget_module m where m.year = p_year and m.project_id = g.id);
  if n > 0 then raise exception '有 % 份已提交的预算所属课题没有申请档次，请先退回或补办申请', n; end if;
  update project_budget_line l set applied = l.q1 + l.q2 + l.q3 + l.q4, fixed = l.q1 + l.q2 + l.q3 + l.q4, adjust_note = null
  from project_budget b join project p on p.id = b.project_id join project g on g.id = coalesce(p.parent_id, p.id)
  where b.id = l.budget_id and b.year = p_year and b.status = 'submitted'
    and (g.kind = 'public' or exists (select 1 from budget_module m where m.year = p_year and m.project_id = g.id)
      or exists (select 1 from tier_pick k where k.year = p_year and k.project_id = g.id and k.decided_tier_id is not null));
  tot := plan_total(p_year);
  select coalesce(sum(l.fixed), 0) into s from project_budget_line l join project_budget b on b.id = l.budget_id where b.year = p_year and b.status = 'submitted';
  if s > tot then raise exception '各课题的明细合计 % 超过总预算 %，超出 %', s, tot, s - tot; end if;
  insert into project_cap (year, project_id, amount, set_by)
  select k.year, k.project_id, t.amount, app_uid() from tier_pick k join budget_tier t on t.id = k.decided_tier_id where k.year = p_year
  union all
  select m.year, m.project_id, m.amount, app_uid() from budget_module m where m.year = p_year and m.project_id is not null and m.amount > 0
  on conflict (year, project_id) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  update project p set proposed = false from tier_pick k
  where k.year = p_year and k.kind = 'new' and k.decided_tier_id is not null and (p.id = k.project_id or p.parent_id = k.project_id);
  update project p set active = false from tier_pick k where k.year = p_year and k.kind = 'new' and k.rejected and p.parent_id = k.project_id;
  update project p set active = false from tier_pick k where k.year = p_year and k.kind = 'new' and k.rejected and p.id = k.project_id;
  update budget_year set stage = 'fixed', fixed_total = tot, fixed_by = app_uid(), fixed_at = now() where year = p_year;
  for r in select k.project_id, k.kind, k.rejected, k.decide_note, t.name tier, t.amount from tier_pick k left join budget_tier t on t.id = k.decided_tier_id where k.year = p_year loop
    perform emit_event('topic', r.project_id, 'tier_settled', null, case when r.rejected then 'rejected' else 'decided' end,
      jsonb_build_object('year', p_year, 'kind', r.kind, 'tier', r.tier, 'amount', r.amount, 'note', r.decide_note));
  end loop;
end $$;

create or replace function h_on_tier_settled(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.owner_id is null then return; end if;
  if e.to_state = 'rejected' then
    perform notify_user_link(p.owner_id, format('%s 年度预算评定完成：课题「%s」%s%s', e.data->>'year', p.name,
      case when e.data->>'kind' = 'new' then '未获立项，课题和下属研究单元随之停用' else '本年度未获预算' end, coalesce('。说明：' || (e.data->>'note'), '')), '#/project/' || p.id, null);
  else
    perform notify_user_link(p.owner_id, format('%s 年度预算评定完成：课题「%s」%s评为「%s」，上限 %s 元。请按评定结果核对预算明细，等财务岗核算',
      e.data->>'year', p.name, case when e.data->>'kind' = 'new' then '获立项，' else '' end, e.data->>'tier', h_money((e.data->>'amount')::numeric)), '#/project/' || p.id, '查看明细');
  end if;
end $$;

-- ---------- 手工启用或停用课题 ----------
create or replace function h_on_topic_active(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; who uuid; w text := case when e.event = 'started' then '启用' else '停用' end;
begin
  select * into p from project where id = e.obj_id;
  if not found then return; end if;
  if p.owner_id is not null then
    perform notify_user_link(p.owner_id, format('课题「%s」已由%s%s', p.name, coalesce((select name from app_user where id = e.actor), '财务岗'), w), '#/project/' || p.id, null);
  end if;
  for who in select distinct owner_id from project where parent_id = p.id and layer = 'paper' and owner_id is not null and owner_id is distinct from p.owner_id
               and (e.event = 'started' or unit_status is distinct from 'ended') loop
    perform notify_user_link(who, format('你的研究单元所属课题「%s」已%s', p.name, w), '#/project/' || p.id, null);
  end loop;
end $$;

-- ---------- 主线：自动认定、本级全部完成 ----------
create or replace function trg_h_path_done() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('person', new.person_id, 'path_done', null, new.task_code,
    jsonb_build_object('task', new.task_code, 'auto', new.confirmed_by is null and new.note = '中台自动'));
  return null;
end $$;
drop trigger if exists h_path_done on path_done;
create trigger h_path_done after insert on path_done for each row execute function trg_h_path_done();

create or replace function h_on_path_done(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare pr person; t path_task; left_n int; k text;
begin
  select * into pr from person where id = e.obj_id;
  if not found or pr.user_id is null then return; end if;
  select * into t from path_task where code = e.data->>'task';
  -- 只管本人当前这一级的任务；更低一级的补记不打扰
  if t.rank is distinct from pr.rank or pr.status not in ('active', 'offroll') then return; end if;
  if (e.data->>'auto')::boolean then
    perform notify_sys(pr.user_id, format('主线任务已认定：「%s」按中台记录自动认定完成', t.title));
  end if;
  select count(*) into left_n from path_task x left join path_done d on d.person_id = pr.id and d.task_code = x.code
    left join lateral path_auto(pr.id, x.code) a on x.verify = 'auto'
    where x.rank = pr.rank and d.task_code is null and not (x.verify = 'auto' and coalesce(a.done, false));
  if left_n > 0 then return; end if;
  k := case pr.rank when 'intern' then 'ra' when 'assistant' then 'researcher' when 'researcher' then 'rising_star' when 'rising_star' then 'pi' end;
  if k is null or exists (select 1 from assessment where person_id = pr.id and kind = k and status in ('applied','examining','recommended')) then return; end if;
  perform notify_sys(pr.user_id, format('本级主线任务已全部完成，可以申请%s。申请当期的本期任务也要完成', coalesce(assess_label(k), '考核')));
end $$;

-- ---------- 确认入职材料：记 hr_event ----------
create or replace function hr_onboarding_confirm_materials(p_id uuid, p_agreement text, p_confidentiality text, p_personnel boolean, p_revision integer) returns void
language plpgsql security definer set search_path to 'public' as $$
declare o hr_onboarding;
begin
 perform need_perm('hr.manage'); select * into o from hr_onboarding where id=p_id for update;
 if o.id is null or o.owner_id<>app_uid() then raise exception '仅入职人事可确认材料'; end if;
 if o.revision is distinct from p_revision or o.stage<>'contract' then raise exception '入职节点已变化，请刷新'; end if;
 if p_agreement not in('pending','signed') or p_confidentiality not in('pending','signed') then raise exception '材料状态无效'; end if;
 update hr_onboarding set agreement_status=p_agreement,confidentiality_status=p_confidentiality,personnel_confirmed=coalesce(p_personnel,false),revision=revision+1 where id=p_id;
 insert into hr_event (object_kind, object_id, actor_id, action, note)
 values ('onboarding', p_id, app_uid(), 'materials_confirmed',
   jsonb_build_object('agreement', p_agreement, 'confidentiality', p_confidentiality, 'personnel', coalesce(p_personnel, false))::text);
 perform emit_event('onboarding', p_id, 'materials_confirmed', null, null,
   jsonb_build_object('agreement', p_agreement, 'confidentiality', p_confidentiality, 'personnel', coalesce(p_personnel, false)));
end $$;

-- ---------- 新论文登记撤回：已发出的群卡片改为已撤回 ----------
create or replace function paper_post_card(p paper_post) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare t text := '支持 · ' || coalesce(p.title, 'arXiv ' || p.hf_id);
        au text := coalesce(p.authors, (select name from app_user where id = p.user_id), '');
        go jsonb := jsonb_build_object('text', '去支持', 'url', paper_post_url(p.hf_id));
begin
  if length(t) > 40 then t := left(t, 39) || '…'; end if;
  if p.status = 'withdrawn' then
    return jsonb_build_object('title', t, 'tone', 'fyi', 'tag', '已撤回',
      'fields', jsonb_build_array(jsonb_build_array('作者', au), jsonb_build_array('结果', '登记人已撤回，不再记支持')));
  end if;
  if p.status = 'closed' then
    return jsonb_build_object('title', t, 'tone', 'fyi', 'tag', '已截止',
      'fields', jsonb_build_array(jsonb_build_array('作者', au), jsonb_build_array('一句话摘要', coalesce(p.summary, '')),
        jsonb_build_array('截止时间', bj_at(p.deadline)), jsonb_build_array('结果', format('已截止，共 %s 人支持', coalesce(p.closed_count, 0)))),
      'buttons', jsonb_build_array(go));
  end if;
  return jsonb_build_object('title', t, 'tone', 'todo', 'tag', '支持',
    'fields', jsonb_build_array(jsonb_build_array('作者', au), jsonb_build_array('一句话摘要', coalesce(p.summary, '')),
      jsonb_build_array('截止时间', bj_at(p.deadline))),
    'buttons', jsonb_build_array(jsonb_build_object('text', '我已支持', 'url', '#/paper-post/' || p.seq || '/support'), go));
end $$;

create or replace function paper_post_text(p paper_post) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when p.status = 'withdrawn' then
    concat_ws(E'\n', format('支持 · %s', coalesce(p.title, 'arXiv ' || p.hf_id)), '已撤回：登记人撤回了这篇论文，不再记支持')
  when p.status = 'closed' then
    concat_ws(E'\n', format('支持 · %s', coalesce(p.title, 'arXiv ' || p.hf_id)), format('已截止，共 %s 人支持', coalesce(p.closed_count, 0)),
      '去支持：' || paper_post_url(p.hf_id))
  else concat_ws(E'\n', format('支持 · %s', coalesce(p.title, 'arXiv ' || p.hf_id)),
    '作者：' || coalesce(p.authors, (select name from app_user where id = p.user_id)),
    '一句话摘要：' || p.summary,
    '截止时间：' || bj_at(p.deadline),
    '去支持：' || paper_post_url(p.hf_id),
    format('点「我已支持」记 %s 名义币，不用写内容；每人每篇一次，作者本人不计', trim_scale(p.amount)))
  end
$$;

create or replace function trg_h_paper_post_withdrawn() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('paper_post', new.id, 'withdrawn', old.status, 'withdrawn', jsonb_build_object('seq', new.seq, 'outbox', new.outbox_id));
  return null;
end $$;
drop trigger if exists h_paper_post_withdrawn on paper_post;
create trigger h_paper_post_withdrawn after update of status on paper_post for each row
  when (new.status = 'withdrawn' and old.status is distinct from 'withdrawn') execute function trg_h_paper_post_withdrawn();

create or replace function h_on_paper_post_withdrawn(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p paper_post;
begin
  select * into p from paper_post where id = e.obj_id;
  if not found then return; end if;
  perform paper_post_edit_card(p);   -- 已发出的改卡片；还在队列里的改内容；没发过的不动
end $$;

-- ---------- 阶段稿文档读不到：告诉提交人 ----------
create or replace function trg_h_snapshot_perm() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('snapshot', new.snapshot_id, 'pdf_perm_denied', null, null, jsonb_build_object('link', new.link));
  return null;
end $$;
drop trigger if exists h_snapshot_perm on snapshot_pdf;
create trigger h_snapshot_perm after update of perm_denied on snapshot_pdf for each row
  when (new.perm_denied and not coalesce(old.perm_denied, false)) execute function trg_h_snapshot_perm();

create or replace function h_on_snapshot_perm(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s snapshot; p project;
begin
  select * into s from snapshot where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = s.project_id;
  perform notify_sys_link(s.submitted_by, format('阶段稿（研究单元「%s」）的飞书文档正则读不到，导不出 PDF。请把文档的分享设为「组织内获得链接的人可阅读」，正则会自动重试', p.name),
    '#/snapshot/' || s.id, '查看阶段稿');
end $$;

-- ---------- 反馈转议题连续失败：也告诉提交人 ----------
create or replace function h_on_feedback_issue_failed(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare f feedback;
begin
  select * into f from feedback where id = e.obj_id;
  if not found then return; end if;
  perform notify_sys_link(f.user_id, format('你的第 %s 号反馈暂时没能转成 GitHub 议题，反馈本身已收下，分工负责人会重新提交。不用重复提交', f.seq), '#/feedback', '查看反馈');
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('rbac_grant', 'revoked', 'h_on_grant_revoked', 'h：收回授权通知本人'),
  ('assessment', 'examiner_joined', 'h_on_assessment', 'h：认领考核人通知申请人，两人齐了通知考核人布置'),
  ('assessment', 'withdrawn', 'h_on_assessment', 'h：撤回考核通知考核人'),
  ('query', 'member_removed', 'h_on_query', 'h：移出质疑队伍通知本人'),
  ('query', 'created', 'h_on_query', 'h：记入质疑通知单元负责人和提出人；再次提出通知负责人和队员'),
  ('achievement', 'authors_changed', 'h_on_achievement_authors', 'h：改成果作者通知被加入或移出的作者'),
  ('admission', 'withdrawn', 'h_on_admission_withdrawn', 'h：撤回加入申请告诉人事岗'),
  ('unit', 'withdrawn', 'h_on_unit_withdrawn', 'h：撤回研究单元申请通知课题负责人'),
  ('parallel_report', 'withdrawn', 'h_on_parallel_report', 'h：撤回平行投稿报备告诉受理人'),
  ('parallel_report', 'milestone_unlinked', 'h_on_parallel_report', 'h：报备挂的投稿点被删告诉提交人'),
  ('topic', 'proposal_withdrawn', 'h_on_proposal_withdrawn', 'h：撤回立项申请告诉秘书岗'),
  ('topic', 'tier_settled', 'h_on_tier_settled', 'h：评定完成逐个课题通知负责人'),
  ('topic', 'started', 'h_on_topic_active', 'h：手工启用课题通知负责人和下属单元负责人'),
  ('topic', 'stopped', 'h_on_topic_active', 'h：手工停用课题通知负责人和下属单元负责人'),

  ('paper_post', 'withdrawn', 'h_on_paper_post_withdrawn', 'h：撤回后已发出的群卡片改为已撤回'),
  ('snapshot', 'pdf_perm_denied', 'h_on_snapshot_perm', 'h：文档读不到告诉提交人'),
  ('feedback', 'issue_failed', 'h_on_feedback_issue_failed', 'h：转议题连续失败也告诉提交人')
on conflict (obj_kind, event, handler) do nothing;

-- 主线认定由每轮 path_latch 和多处触发器带出，通知放进异步队列，不拖慢原来的写入
insert into event_rule (obj_kind, event, handler, note, mode) values
  ('person', 'path_done', 'h_on_path_done', 'h：主线自动认定通知本人；本级全部完成提示可申请考核', 'async')
on conflict (obj_kind, event, handler) do nothing;
