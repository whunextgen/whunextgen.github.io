-- 联席会议的表决权改按「联席会议名单」判断（章程第十四条：联席会议由全体博士研究生和博士后组成），不再按成长主线的身份判断。
--   名单由中心助理（budget.evaluate）或中心负责人添加、移出，每次变动记下谁、何时、原因；移出的保留历史，再加入另起一条。
--   有表决权的成员人数、现场的过半数、会外表决的有效票数、提案、附议、投票等原来要求有表决权的，都跟着 council_voter 改按名单。
--   名单里一个人都没有时，暂时沿用原来的身份规则（Researcher、Rising Star、PI），免得上线到录入之间无法开会；名单一旦有人，只按名单。
--   推选代表照旧：列席，有发言权、无表决权。迁移不写入任何人员，初始名单上线后在联席会议页录入。

create table council_member (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id),
  added_at      timestamptz not null default now(),
  added_by      uuid references app_user(id),
  add_reason    text not null check (length(btrim(add_reason)) between 1 and 200),
  removed_at    timestamptz,
  removed_by    uuid references app_user(id),
  remove_reason text check (remove_reason is null or length(btrim(remove_reason)) between 1 and 200),
  check ((removed_at is null) = (remove_reason is null))
);
create unique index council_member_current on council_member (user_id) where removed_at is null;
select seal('council_member');
create trigger audit after insert or update or delete on council_member for each row execute function trg_audit();

-- 名单是否已启用：有在册的人即按名单
create function council_roster_on() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from council_member where removed_at is null)
$$;

create or replace function council_voter(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active)
     and case when council_roster_on() then exists (select 1 from council_member c where c.user_id = p_user and c.removed_at is null)
              else user_rank(p_user) in ('researcher','rising_star','pi') end
$$;
create or replace function council_electorate() returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from app_user u where u.active and council_voter(u.id)
$$;

-- 会外表决的通知、计票时可以投票的人数、否决的通知、研究单元在线表决的总人数：原来按身份逐人找，改为按有表决权的成员找
do $$
declare f text; d text; n text;
begin
  foreach f in array array['open_online_vote(uuid, int)', 'motion_close(uuid)', 'veto_motion(uuid, text)', 'unit_vote_open(uuid)'] loop
    d := pg_get_functiondef(('public.' || f)::regprocedure);
    n := replace(d, 'user_rank(id) in (''researcher'',''rising_star'',''pi'')', 'council_voter(id)');
    if n = d then raise exception '%：没有找到按身份判断表决权的写法', f; end if;
    execute n;
  end loop;
end $$;

-- 提案资格：本学期还没推选出代表时 council_rep() 为空，原来的判断整体为空、不报错，名单外的人也能提案；空值按不是代表算
do $$
declare d text := pg_get_functiondef('public.submit_motion(text, text, text, text, uuid[], boolean, text, uuid, text, uuid, boolean)'::regprocedure); n text;
begin
  n := replace(d, 'if not (council_voter(app_uid()) or app_role() = ''director'' or council_rep() = app_uid()) then',
                  'if not (council_voter(app_uid()) or app_role() is not distinct from ''director'' or council_rep() is not distinct from app_uid()) then');
  if n = d then raise exception 'submit_motion：没有找到提案资格的判断'; end if;
  execute n;
end $$;

create function council_member_add(p_user uuid, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare r text := btrim(coalesce(p_reason, '')); v_id uuid;
begin
  if not council_chair() then raise exception '由中心助理或中心负责人调整联席会议名单' using errcode = '42501'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '请选择在用的中台账号'; end if;
  if r = '' or length(r) > 200 then raise exception '请写明加入的原因，不超过 200 字'; end if;
  if exists (select 1 from council_member where user_id = p_user and removed_at is null) then raise exception '已在联席会议名单里'; end if;
  insert into council_member (user_id, added_by, add_reason) values (p_user, app_uid(), r) returning id into v_id;
  return v_id;
end $$;

create function council_member_remove(p_user uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r text := btrim(coalesce(p_reason, ''));
begin
  if not council_chair() then raise exception '由中心助理或中心负责人调整联席会议名单' using errcode = '42501'; end if;
  if r = '' or length(r) > 200 then raise exception '请写明移出的原因，不超过 200 字'; end if;
  update council_member set removed_at = now(), removed_by = app_uid(), remove_reason = r where user_id = p_user and removed_at is null;
  if not found then raise exception '不在联席会议名单里'; end if;
end $$;

select expose('council_member_add(uuid, text)', 'council_member_remove(uuid, text)');

-- 名单与变动记录：所有人可见；在册的 removed_at 为空
create view api.council_roster as
  select c.id, c.user_id, u.name, rank_label(user_rank(c.user_id)) as rank_label, u.active,
         c.added_at, (select name from app_user where id = c.added_by) as added_by_name, c.add_reason,
         c.removed_at, (select name from app_user where id = c.removed_by) as removed_by_name, c.remove_reason
  from council_member c join app_user u on u.id = c.user_id where app_role() is not null;

-- 联席会议页：是否已按名单
create or replace view api.council_info as
  select council_term(app_today()) as term, council_electorate() as electorate, council_voter(app_uid()) as am_voter,
         (council_rep() = app_uid()) as am_rep, council_rep_eligible(app_uid()) as can_rep_vote, council_chair() as can_chair,
         (app_role() = 'director') as am_director, (select name from app_user where id = council_rep()) as rep_name,
         (select candidate_id from council_rep_vote where term = council_term(app_today()) and voter_id = app_uid()) as my_rep_vote,
         council_roster_on() as by_roster
  where app_role() is not null;

-- 现场：签到的人里没有表决权的记为列席，不计入出席的有表决权成员；名字和签到名单一样只给开会的人看
create or replace view api.council_meeting as
  select e.id, council_electorate() as electorate, council_present(e.id) as present_voters,
         (select count(*)::int from attend a where a.event_id = e.id and a.status = 'present' and not council_voter(a.user_id)) as observers,
         case when can_run_event(e.kind, e.seminar, e.recorded_by) then (select coalesce(jsonb_agg(u.name order by u.name), '[]') from attend a join app_user u on u.id = a.user_id
           where a.event_id = e.id and a.status = 'present' and not council_voter(a.user_id)) end as observer_names
  from attend_event e where app_role() is not null and e.kind = 'council';

grant select on api.council_roster, api.council_info, api.council_meeting to app_api;
