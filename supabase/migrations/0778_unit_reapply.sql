-- 0778 研究单元申请：退回的可以改了重新提交，在岗成员都可以申请（中心负责人 2026-12-29 定：
--   「研究单元退回允许重新交，现在任何人都可以交研究单元」）
-- 一、退回的申请由申请人改名称、说明、成员、所挂课题后重新提交，仍是同一条申请；换了课题的编号随新课题重编。可以退回、重交多次。
--     以前按联席会议表决退回的同样能重交。正在等决定的照旧能改内容，所挂课题等退回后才能改。
-- 二、退回原因留在 center_decision（status = 'returned'）。那里没有的（联席会议时期退回的），重新提交时补一条。
-- 三、申请不看级别：path_param.unit_apply_min_rank 停用。账号停用、已离开、待入职的不能申请。
-- 四、Intern、Assistant 同时负责不超过两个：只数已成立的和正在等决定的，退回的不数，毕业论文研究单元照旧不数；重交按同一口径查，不数自己。
-- 五、同一人的申请排队办，同样的内容连点两次只算一次。
-- 可以重跑；不依赖 0777。
-- 指南：已同步（web/src/guide.tsx；docs/manual/unit-owner.md、topic-owner.md、member.md、director.md）
delete from path_param where key = 'unit_apply_min_rank';

-- 名下占名额的普通研究单元：已成立的和正在等决定的
create or replace function public.unit_owner_load(p_user uuid, p_except uuid default null) returns int
language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from project where owner_id = p_user and layer = 'paper' and active and not thesis
    and not (proposed and return_note is not null) and id is distinct from p_except $$;
revoke all on function public.unit_owner_load(uuid, uuid) from public;

create or replace function public.propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare n text := btrim(coalesce(p_name, '')); r text := nullif(btrim(coalesce(p_note, '')), ''); par project; old project; dup project;
  c text; i int; uid uuid; ids uuid[] := '{}'; had uuid[]; back boolean := false; moved boolean := false; rk text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if exists (select 1 from person where user_id = app_uid()) and not exists (select 1 from person where user_id = app_uid() and status in ('active', 'offroll')) then
    raise exception '研究单元由在岗成员申请，已离开或还没有入职的不能申请' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('unit_apply:' || app_uid()));   -- 同一人的申请一份一份办，连点两次不会各过各的检查
  if p_id is not null then
    perform 1 from center_decision where kind = 'unit' and ref_id = p_id and status = 'open' for update;   -- 与 decide_center 同一顺序上锁，边改边决定不互相锁死
    select * into old from project where id = p_id for update;
    if not found or old.layer <> 'paper' or not old.proposed or old.applied_at is null then raise exception '该研究单元不是待决定的申请'; end if;
    if old.owner_id is distinct from app_uid() then raise exception '仅申请人可修改申请' using errcode = '42501'; end if;
    if not old.active then raise exception '这份申请已停用，请重新申请'; end if;
    back := old.return_note is not null;
    moved := old.parent_id is distinct from p_parent;
    if moved and not back then raise exception '申请正在等中心负责人决定，所挂课题不能改；退回后可以改，或撤回后重新申请'; end if;
  end if;
  -- 名额：新申请和退回后重交时查；正在等决定的已经算过
  if (p_id is null or back) and not coalesce(old.thesis, false) and app_role() is distinct from 'director' and coalesce(current_setting('app.thesis_apply', true), '') <> 'on' then
    select rank into rk from person where user_id = app_uid() and status in ('active', 'offroll') order by updated_at desc nulls last limit 1;
    if rk in ('intern', 'assistant') and unit_owner_load(app_uid(), p_id) >= 2 then
      raise exception '% 同时负责的研究单元不超过两个（已成立的和等决定的都算，退回的不算）', rank_label(rk);
    end if;
  end if;
  if n = '' then raise exception '请填写研究单元名称'; end if;
  if length(n) > 60 then raise exception '研究单元名称不得超过 60 个字'; end if;
  if r is null then raise exception '请填写说明：研究内容，以及拟使用的经费和资源'; end if;
  if length(r) > 1000 then raise exception '说明不得超过 1000 个字'; end if;
  p_meeting_on := null; p_minutes_on := null;
  select * into par from project where id = p_parent;
  if not found or par.layer <> 'big' then raise exception '所挂课题不存在'; end if;
  if par.kind = 'public' and not par.hosts_units then raise exception '中心公共开支之下不设研究单元'; end if;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用，研究单元须挂在已立项的课题之下'; end if;
  if nullif(btrim(coalesce(p_members, '')), '') is not null then
    begin
      ids := string_to_array(replace(p_members, ' ', ''), ',')::uuid[];
    exception when others then raise exception '成员名单格式有误'; end;
  end if;
  ids := array(select distinct x from unnest(ids) x where x <> app_uid() order by x);
  if exists (select 1 from unnest(ids) x where not exists (select 1 from app_user u where u.id = x and u.active)) then raise exception '拟加入的成员中有人不存在或已停用'; end if;
  if p_id is not null and not back and old.name = n and old.apply_note = r then
    -- 内容和正在等决定的这一份一样：重复提交，不再办一次（硕士毕业论文研究单元自动加的课题负责人不算不同）
    had := array(select m.user_id from project_member m where m.project_id = p_id and m.left_on is null and m.user_id is not null);
    if ids <@ had and not exists (select 1 from unnest(had) x where x <> all (ids) and not (old.thesis and x is not distinct from par.owner_id)) then return p_id; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('project_code:' || par.code));   -- 重名和编号在同一把锁里查
  select * into dup from project where parent_id = p_parent and name = n and active and id is distinct from p_id limit 1;
  if found then
    if dup.owner_id = app_uid() and dup.proposed and dup.return_note is not null then raise exception '本人已有同名的申请「%」被退回，请在那一份上改好重新提交', n; end if;
    raise exception '该课题下已有同名研究单元「%」', n;
  end if;
  perform unit_name_assert(n, coalesce(old.thesis, false));   -- 命名规矩（0654）：按该申请是否已标记毕业论文研究单元来查
  if p_id is null or moved then
    select coalesce(max(substring(code from '-(\d+)$')::int), 0) + 1 into i from project where parent_id = p_parent and code ~ ('^' || regexp_replace(par.code, '([^A-Za-z0-9])', '\\\1', 'g') || '-\d+$');
    loop
      c := par.code || '-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from project where code = c);
      i := i + 1;
    end loop;
  end if;
  if p_id is null then
    insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, apply_note, meeting_on, minutes_on, applied_at, parent_ok_at)
    values (c, n, case when par.hosts_units then 'project' else par.kind end, app_uid(), true, 'paper', p_parent, true, r, p_meeting_on, p_minutes_on, now(), now()) returning id into uid;
  else
    uid := p_id;
    -- 退回原因留底：center_decision 里没有这一次的（联席会议时期退回的），补一条
    if back and not exists (select 1 from center_decision where kind = 'unit' and ref_id = uid and status = 'returned' and decided_at is not distinct from old.checked_at) then
      insert into center_decision (kind, ref_id, title, body, proposer_id, status, note, decided_by, decided_at, created_at)
      values ('unit', uid, left(format('成立研究单元「%s」', old.name), 120), coalesce(old.apply_note, ''), old.owner_id, 'returned', left(old.return_note, 500), old.checked_by, coalesce(old.checked_at, old.applied_at), old.applied_at);
    end if;
    if moved then
      -- 换课题：编号按新课题重编，集群的 QoS 名是按编号自动取的也跟着重取
      update project set parent_id = p_parent, code = c, kind = case when par.hosts_units then 'project' else par.kind end,
        cluster_qos = case when cluster_qos = cluster_qos_name(old.code) then null else cluster_qos end where id = uid;
    end if;
    update project set name = n, apply_note = r, meeting_on = p_meeting_on, minutes_on = p_minutes_on, applied_at = now(), return_note = null, checked_by = null, checked_at = null, parent_ok_by = null, parent_ok_at = now() where id = uid;
    delete from project_member where project_id = uid;
  end if;
  insert into project_member (project_id, user_id, joined_on, added_by) select uid, x, app_today(), app_uid() from unnest(ids) x;
  perform emit_event('unit', uid, case when p_id is null then 'applied' else 'reapplied' end, case when back then 'returned' end, 'applying',
    jsonb_build_object('topic', p_parent) || case when moved then jsonb_build_object('from_topic', old.parent_id, 'from_code', old.code, 'code', c) else '{}'::jsonb end);
  perform unit_motion_sync(uid);
  return uid;
end $$;

-- 毕业论文研究单元每人一个：那一个是退回的，写明在它上面重新提交
create or replace function public.propose_thesis_unit(p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare uid uuid; other project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not is_thesis_student(app_uid()) then raise exception '毕业论文研究单元由在读硕士、博士研究生本人申请'; end if;
  select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper';
  if found then
    if other.proposed and other.return_note is not null then raise exception '本人的毕业论文研究单元「%」已退回，每人只能有一个，请在那一份上改好重新提交', other.name; end if;
    raise exception '本人已有毕业论文研究单元「%」，每人只能有一个', other.name;
  end if;
  perform unit_name_assert(btrim(coalesce(p_name, '')), true);   -- 命名规矩（0654）：毕业论文研究单元用论文题目命名
  perform set_config('app.thesis_apply', 'on', true);
  uid := propose_unit(null, p_parent, p_name, p_meeting_on, p_minutes_on, p_note, p_members);
  perform set_config('app.thesis_apply', '', true);
  update project set thesis_applied = true where id = uid;
  perform set_unit_thesis(uid, true);
  return uid;
end $$;

-- 标记、取消毕业论文研究单元：不再看级别；取消后会超过两个的照旧不行，按同一口径数
create or replace function public.set_unit_thesis(p_unit uuid, p_on boolean) returns text
language plpgsql security definer set search_path to 'public' as $$
declare p project; other project; added text; msg text := '';
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('unit_apply:' || app_uid()));
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' or p.parent_id is null then raise exception '研究单元不存在'; end if;
  if p.owner_id is distinct from app_uid() then raise exception '毕业论文研究单元由负责人本人标记' using errcode = '42501'; end if;
  if coalesce(p_on, true) then
    if not p.active then raise exception '研究单元已结束，不能标记为毕业论文研究单元'; end if;
    if not p.thesis then
      if exists (select 1 from unit_name_findings(p.name, true) f where f.code = 'thesis') then
        raise exception '毕业论文研究单元用论文题目命名：请先把「%」改成论文题目，再标记', p.name;
      end if;
      select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper' and id <> p.id;
      if found then raise exception '本人已将「%」标记为毕业论文研究单元，每人只标记一个；请先取消那一个的标记', other.name; end if;
      update project set thesis = true, thesis_at = app_now() where id = p.id;
    end if;
    added := thesis_add_senior(p.id);
    if added is not null then msg := format('已将所挂课题的负责人%s加入名单，作为默认合作者。', added); end if;
    if thesis_need_senior(p.id) then
      msg := msg || '按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后，请联系中心负责人安排。';
    end if;
    return coalesce(nullif(msg, ''), '已标记为本人的毕业论文研究单元。');
  end if;
  -- 退回的申请不占名额，取消标记时不查，重新提交时再查
  if p.thesis and p.active and not (p.proposed and p.return_note is not null) and app_role() is distinct from 'director'
     and exists (select 1 from person where user_id = app_uid() and status in ('active', 'offroll'))
     and user_rank(app_uid()) in ('intern', 'assistant') and unit_owner_load(app_uid(), p.id) >= 2 then
    raise exception '% 同时负责的研究单元不超过两个；本人已负责两个普通研究单元，取消标记后「%」会成为第三个。请先撤回或结束一个，或者结束这个研究单元', rank_label(user_rank(app_uid())), p.name;
  end if;
  update project set thesis = false, thesis_at = null where id = p.id;
  return '已取消毕业论文研究单元的标记。';
end $$;

-- 退回：已经退回、还没重交的不再退一次；通知带到那一份申请
create or replace function public.return_unit(p_unit uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u project; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待决定的申请'; end if;
  if u.return_note is not null then raise exception '该申请已退回，待申请人修改后重新提交'; end if;
  if n is null then raise exception '请填写退回原因'; end if;
  update project set parent_ok_by = null, parent_ok_at = null, return_note = n, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform center_close('unit', p_unit, null, 'returned', n);
  perform notify_user_link(u.owner_id, format('研究单元申请「%s」已退回：%s', u.name, n), '#/research/apply/' || p_unit, '重新提交');
end $$;

-- 以前各次退回（现在这一次在 unit_apply.return_note）：申请人、中心负责人，和看得到这份申请的人能看；成立以后不向其他成员公开
create or replace function public.unit_apply_returns(p_unit uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', d.decided_at, 'by', (select name from app_user where id = d.decided_by), 'note', d.note) order by d.decided_at desc), '[]')
  from project p join center_decision d on d.kind = 'unit' and d.ref_id = p.id and d.status = 'returned'
  where p.id = p_unit and app_role() is not null and not (p.return_note is not null and d.decided_at is not distinct from p.checked_at)
    and (p.owner_id = app_uid() or app_role() = 'director' or has_perm('budget.evaluate') or has_perm('budget.setup') or can_manage_project(p.parent_id) or has_perm('budget.project', p.parent_id)) $$;
revoke all on function public.unit_apply_returns(uuid) from public;
grant execute on function public.unit_apply_returns(uuid) to app_api;

-- 送中心负责人决定的材料：重新提交的写明以前退回过几次、最近一次为什么
create or replace function public.unit_motion_sync(p_unit uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u project; par project; k int; last center_decision;
begin
  select * into u from project where id = p_unit;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null or u.return_note is not null then return; end if;
  select * into par from project where id = u.parent_id;
  select count(*) into k from center_decision where kind = 'unit' and ref_id = p_unit and status = 'returned';
  select * into last from center_decision where kind = 'unit' and ref_id = p_unit and status = 'returned' order by decided_at desc nulls last limit 1;
  perform center_submit('unit', p_unit, null, format('成立研究单元「%s」', u.name),
    format(E'所挂课题：%s（负责人 %s）\n申请人，拟任负责人：%s\n成员：%s\n\n%s', par.name, coalesce((select name from app_user where id = par.owner_id), '—'),
      coalesce((select name from app_user where id = u.owner_id), '—'),
      coalesce((select string_agg(a.name, '、' order by a.name) from project_member m join person a on a.id = m.person_id where m.project_id = p_unit and m.left_on is null), '无'),
      coalesce(u.apply_note, ''))
    || case when k > 0 then format(E'\n\n以前退回过 %s 次，最近一次（%s）：%s', k, to_char(last.decided_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD'), last.note) else '' end, u.owner_id);
end $$;

-- 视图末尾加：是不是毕业论文研究单元、现在的名字哪里不合命名规矩（只给申请人）、以前各次退回
create or replace view api.unit_apply as
select p.id, p.code, p.name, p.parent_id, pp.code as parent_code, pp.name as parent_name, p.owner_id, (select name from app_user where id = p.owner_id) as owner_name,
  p.apply_note, p.meeting_on, p.minutes_on, p.applied_at, p.return_note, (select name from app_user where id = p.checked_by) as checked_by_name, p.checked_at,
  p.proposed, add_workdays(p.minutes_on, 3) as veto_until,
  (select string_agg(u.name, '、' order by u.name) from project_member m join app_user u on u.id = m.user_id where m.project_id = p.id and m.left_on is null) as member_names,
  (select string_agg(m.user_id::text, ',') from project_member m where m.project_id = p.id and m.left_on is null) as member_ids,
  not (p.owner_id is distinct from app_uid()) as mine,
  p.parent_ok_at, (select name from app_user where id = p.parent_ok_by) as parent_ok_by_name, (select name from app_user where id = pp.owner_id) as parent_owner_name,
  (p.proposed and has_perm('budget.project', pp.id)) as can_ok,
  p.thesis,
  case when p.proposed and p.owner_id = app_uid() then unit_name_problems(p.name, p.thesis) else '{}'::text[] end as name_problems,
  unit_apply_returns(p.id) as returns
from project p join project pp on pp.id = p.parent_id
where p.applied_at is not null and p.layer = 'paper' and p.active and app_role() is not null
  and (not p.proposed or p.owner_id = app_uid() or has_perm('budget.evaluate') or has_perm('budget.setup') or can_manage_project(pp.id) or has_perm('budget.project', pp.id));
