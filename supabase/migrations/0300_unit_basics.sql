-- 研究单元的基本项（0300）：状态、在招募、主 Aldine 项目、代码仓库、目标会议
--   一、状态只有三个：申请中（applying）、进行中（active）、已结束（ended）。投稿、录用不是状态，以后做成里程碑。
--       状态不另存一份，由已有的两列算出（生成列）：
--         待批（proposed，研究单元申请那一套：提交 → 课题负责人同意 → 联席会议在线表决或助理核对 → 成立）为申请中；
--         停用（active = false）即已结束；其余为进行中。
--       所以批准成立的那一刻（confirm_unit、联席会议在线表决通过、特批，凡是把 proposed 改成 false 的）自动变为进行中；
--       结束研究单元就是停用它，联席会议决议停用（project_end）、财务岗在课题管理里取消「在用」，都同样记为已结束。
--       只有一套真相：要改状态就改 proposed / active，unit_status 不能直接写。课题（layer = 'big'）的 unit_status 为空。
--   二、在招募：进行中随时开关。打开时研究单元出现在双选「可以参与的研究」里，可以表达意向；关上就不收新的意向。
--       已经表达的意向、开试做期不受影响（负责人照常处理）。课题不设这个开关，照旧。
--       回填：原来凡是已成立、在用、不是公共课题的研究单元都能表达意向（express_interest、api.recruit 只看 active、not proposed），
--       所以现有研究单元一律记为在招募；申请中的也记为在招募，成立后即可表达意向，与原来一致。新申请的研究单元默认在招募。
--   三、主 Aldine 项目（编号，与 snapshot.aldine_project 同一格式）、代码仓库链接（只收 https://）、目标会议（短文本）。
--       主 Aldine 项目从该单元最近一份从 Aldine 交的阶段稿回填；网页「从 Aldine 选项目」和 MCP 的 aldine_snapshot 默认用它。
--   四、谁能改：基本项三项由负责人、名单里的人、中心负责人改；在招募和结束研究单元由负责人或中心负责人办；
--       结束后重新开始只由中心负责人办（纠正误操作）。
--   五、本期的统计和催交（双周表登记情况和首页待办、双周表飞书任务、群里的本期结果、停滞提醒、每日卡片、阶段稿 PDF 提醒、
--       双选提醒）原本就只看 active 且 not proposed 的研究单元，即进行中的；申请中、已结束的不催、不进本期分母，这里不用再改。

-- ---------- 列 ----------
alter table project
  add column unit_status text generated always as (
    case when layer = 'paper' then case when not active then 'ended' when proposed then 'applying' else 'active' end end) stored
    check (unit_status in ('applying', 'active', 'ended')),
  add column recruiting boolean,
  add column aldine_main text check (aldine_main ~ '^[a-z0-9]{4,20}$'),
  add column repo_url text check (repo_url ~ '^https://[^[:space:]]+$' and length(repo_url) <= 500),
  add column target_venue text check (btrim(target_venue) <> '' and length(target_venue) <= 100);

-- ---------- 回填 ----------
update project set recruiting = true where layer = 'paper';
update project p set aldine_main = s.aldine_project
  from (select distinct on (x.project_id) x.project_id, x.aldine_project from snapshot x
        where x.person_id is null and x.aldine_project is not null order by x.project_id, x.period_start desc, x.seq desc) s
  where s.project_id = p.id and p.layer = 'paper';

-- 新研究单元默认在招募；课题没有这几项（改成课题的清掉）
create function trg_unit_basics() returns trigger language plpgsql as $$
begin
  if new.layer = 'paper' then
    new.recruiting := coalesce(new.recruiting, true);
  else
    new.recruiting := null; new.aldine_main := null; new.repo_url := null; new.target_venue := null;
  end if;
  return new;
end $$;
create trigger unit_basics before insert or update of layer, recruiting, aldine_main, repo_url, target_venue on project
  for each row execute function trg_unit_basics();
alter table project add constraint project_unit_basics check (
  case when layer = 'paper' then recruiting is not null
       else recruiting is null and aldine_main is null and repo_url is null and target_venue is null end);

-- ---------- 谁能改 ----------
-- 基本项：负责人、名单里的人（含副手）、中心负责人
create function can_edit_unit_basics(p_unit uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from project p where p.id = p_unit and p.layer = 'paper'
    and (p.owner_id = app_uid() or is_on_project(p.id) or app_role() = 'director'))
$$;
-- 在招募、结束：负责人、中心负责人
create function can_manage_unit(p_unit uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from project p where p.id = p_unit and p.layer = 'paper'
    and (p.owner_id = app_uid() or app_role() = 'director'))
$$;
grant execute on function can_edit_unit_basics(uuid), can_manage_unit(uuid) to app_api;

-- ---------- 改基本项：一次改一项，值为空即清掉 ----------
-- p_field：aldine_main（主 Aldine 项目编号）、repo_url（代码仓库链接）、target_venue（目标会议）
create function set_unit_basic(p_unit uuid, p_field text, p_value text) returns void language plpgsql security definer set search_path = public as $$
declare p project; v text := nullif(btrim(coalesce(p_value, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_edit_unit_basics(p_unit) then raise exception '研究单元的基本项由负责人、名单里的人和中心负责人修改' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，基本项不再修改'; end if;
  if p_field = 'aldine_main' then
    v := lower(v);
    if v is not null and v !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号是 4 到 20 位小写字母或数字，在 Aldine 项目地址 /p/ 后面'; end if;
    update project set aldine_main = v where id = p_unit;
  elsif p_field = 'repo_url' then
    if v is not null and (v !~ '^https://[^[:space:]]+$' or length(v) > 500) then raise exception '代码仓库链接须以 https:// 开头，不含空格，不超过 500 个字符'; end if;
    update project set repo_url = v where id = p_unit;
  elsif p_field = 'target_venue' then
    if v is not null and length(v) > 100 then raise exception '目标会议不超过 100 个字'; end if;
    update project set target_venue = v where id = p_unit;
  else
    raise exception '只能改主 Aldine 项目（aldine_main）、代码仓库（repo_url）、目标会议（target_venue）';
  end if;
end $$;

-- ---------- 在招募：进行中随时开关 ----------
create function set_unit_recruiting(p_unit uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare p project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '在招募由研究单元负责人或中心负责人开关' using errcode = '42501'; end if;
  if p.unit_status = 'ended' then raise exception '研究单元已结束，不再招募'; end if;
  if p_on is null then raise exception '请选择打开或关上'; end if;
  update project set recruiting = p_on where id = p_unit;
end $$;

-- ---------- 结束研究单元：即停用 ----------
create function end_unit(p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare p project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '结束研究单元由负责人或中心负责人办理' using errcode = '42501'; end if;
  if p.unit_status = 'applying' then raise exception '研究单元还在申请中，不用结束：申请人可以撤回申请'; end if;
  if p.unit_status = 'ended' then raise exception '研究单元已经结束'; end if;
  -- TODO（下一步）：结束时结算研究单元账上的名义币、收回研究单元的 API key 和算力额度。本步只改状态，这些照旧留在账上
  update project set active = false where id = p_unit;
  perform notify_user(p.owner_id, format('研究单元「%s」已结束（%s 办理）。已结束的研究单元不再登记双周表、交阶段稿，也不再招募', p.name, (select name from app_user where id = app_uid())))
    where p.owner_id is distinct from app_uid();
  perform notify_user(m.user_id, format('研究单元「%s」已结束，你仍可以加入其他研究单元，或申请成立新的研究单元', p.name))
    from project_member m where m.project_id = p_unit and m.left_on is null and m.user_id is distinct from app_uid() and m.user_id is distinct from p.owner_id;
end $$;

-- 结束后重新开始：只由中心负责人办（纠正误操作）
create function reopen_unit(p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare p project;
begin
  if app_role() is distinct from 'director' then raise exception '重新开始已结束的研究单元由中心负责人办理' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if p.unit_status <> 'ended' then raise exception '研究单元没有结束'; end if;
  if not exists (select 1 from project t where t.id = p.parent_id and t.active) then raise exception '所挂课题已停用，研究单元不能重新开始'; end if;
  update project set active = true where id = p_unit;
  perform notify_user(p.owner_id, format('研究单元「%s」已由中心负责人重新开始，恢复为进行中', p.name)) where p.owner_id is distinct from app_uid();
end $$;

select expose('set_unit_basic(uuid, text, text)', 'set_unit_recruiting(uuid, boolean)', 'end_unit(uuid)', 'reopen_unit(uuid)');

-- ---------- 双选：关上在招募的研究单元不收新的意向 ----------
create or replace function express_interest(p_project uuid, p_note text, p_link text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare p project; v_id uuid; lk text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '课题或研究单元不存在'; end if;
  if p.layer = 'paper' and not p.recruiting then raise exception '研究单元「%」现在不招募，不收新的意向；可以直接私聊负责人', p.name; end if;
  if exists (select 1 from project_member where project_id = p_project and user_id = app_uid() and left_on is null) or p.owner_id = app_uid() then raise exception '已在成员名单里'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明本人情况和兴趣'; end if;
  if lk is not null and lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  insert into recruit_interest (project_id, user_id, note, link) values (p_project, app_uid(), btrim(p_note), lk) returning recruit_interest.id into v_id;
  perform notify_user(p.owner_id, format('双选意向：%s 想参与「%s」：%s', (select name from app_user where id = app_uid()), p.name, left(btrim(p_note), 120)));
  return v_id;
exception when unique_violation then raise exception '已表达过意向，等负责人联系';
end $$;

-- 双选的目录：不在招募的研究单元只给负责人（管理意向、开试做期）和名单里的人看；末尾加 recruiting（课题恒为 true）
create or replace view api.recruit as
select p.id, p.code, p.name, p.layer, p.parent_id, (select name from project q where q.id = p.parent_id) as parent_name,
         p.owner_id, (select name from app_user where id = p.owner_id) as owner_name, (select scholar_url from app_user where id = p.owner_id) as owner_scholar_url,
         case when p.layer = 'paper' then p.apply_note else (select k.reason from tier_pick k where k.project_id = p.id order by k.year desc limit 1) end as intro,
         (select jsonb_build_object('id', s.id, 'seq', s.seq, 'link', s.link, 'period_start', s.period_start) from snapshot s where s.project_id = p.id and s.person_id is null order by s.seq desc limit 1) as snapshot,
         (select count(*)::int from query q where q.project_id = p.id and q.status = 'open' and q.parent_id is null) as open_queries,
         (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (select jsonb_build_object('id', q.id, 'axis', axis_label(q.axis), 'body', q.body, 'at', q.recorded_at) x
            from query q where q.project_id = p.id and q.status = 'open' and q.parent_id is null order by q.recorded_at desc limit 3) z) as queries,
         project_member_count(p.id) as members,
         has_perm('budget.project', p.id) as can_manage,
         (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null)) as am_member,
         exists (select 1 from recruit_interest i where i.project_id = p.id and i.user_id = app_uid() and i.status = 'open') as my_interest, project_member_count(p.id, false) as direct_members,
         (p.layer = 'big' or p.recruiting) as recruiting
  from project p
  where app_role() is not null and p.active and not p.proposed and p.kind <> 'public' and p.layer in ('big','paper')
    and (p.layer = 'big' or p.recruiting or has_perm('budget.project', p.id) or p.owner_id = app_uid()
         or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null));

-- ---------- 课题和研究单元的视图：带出基本项 ----------
-- 已结束的研究单元照旧只有财务岗看得到之外，负责人、名单里的人和中心负责人也看得到（看本单元的记录）
create or replace view api.project as
select p.id, p.code, p.name, p.kind, p.owner_id, u.name as owner_name, p.active,
         can_edit_project(p.id) as mine, p.labor_cap_ratio,
         p.layer, p.parent_id, pp.code as parent_code, pp.name as parent_name, pp.owner_id as parent_owner_id,
         can_see_project(p.id) as seen,
         is_on_project(p.id) as member,
         (p.kind <> 'public' and p.active and (has_perm('budget.project', p.id) or has_perm('budget.setup'))) as can_roster,
         project_member_count(p.id) as members,
         u.scholar_url as owner_scholar_url, project_member_count(p.id, false) as direct_members,
         p.unit_status, p.recruiting, p.aldine_main, p.repo_url, p.target_venue,
         (p.layer = 'paper' and can_edit_unit_basics(p.id)) as can_edit_basics,
         (p.layer = 'paper' and can_manage_unit(p.id)) as can_manage_unit
  from project p left join app_user u on u.id = p.owner_id left join project pp on pp.id = p.parent_id
  where app_role() is not null and (p.active or has_perm('budget.setup')
    or (p.layer = 'paper' and (p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))));
