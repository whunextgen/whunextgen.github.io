-- 本人稿件并入研究单元（0304）：课题与研究单元布局整理第 7 步（12-08 定）。
--   本人稿件（snapshot.person_id 不为空、挂在课题之下的阶段稿）不再单独设一项：每份并入一个普通研究单元，此后阶段稿只由研究单元交。
--
--   一、搬迁（对应关系由中心负责人定）：
--         3fee0b5c…（P-10 开题稿）→ P-10-01；f4af58d7…（P-10 综述）→ P-10-04；
--         0dfd6d39…（P-11 开题稿）→ P-11-01（申请中）；10a1af87…（P-11 开题稿）→ P-11-03（申请中）。
--       阶段稿的 id 不变，作者（snapshot_author）、报告申请（snapshot_pitch）、PDF（snapshot_pdf）、审阅意见、里程碑都按 snapshot_id 关联，跟着走；
--       只改 snapshot.project_id（改为研究单元）、person_id（置空）、seq（排在该单元已有阶段稿之后）。title（开题稿、综述）留着，作这一份的说明。
--       质疑（query）按「课题 + 本人」挂的，一并改到研究单元、person_id 置空；由这些质疑记的名义币（nominal_entry）的 project_id 一并改。
--       幂等：只改 person_id 不为空、id 在这 4 个里的行；每条恰好改 0 行（已搬过、或库里没有）或 1 行；要搬的找不到研究单元、或单元不在原课题之下，报错中止。
--       搬完还有本人稿件或本人质疑的（不在这 4 条里），报错中止，不加约束。
--   二、同一期两份阶段稿：P-10-01、P-10-04 在 2026-11-23 那一期已有研究单元自己的阶段稿（第 1 次），并入的一份记为第 2 次。
--       「每个研究单元每期一份」的唯一约束改为只管 title 为空的（以后交的阶段稿都不带 title），并入的这几份不受限；第几次（seq）仍在研究单元内唯一。
--   三、约束：snapshot.person_id、query.person_id 一律为空（列保留，视图里的列不动）。
--   四、写入路径：save_personal_snapshot、aldine_personal_meta、save_aldine_personal_snapshot 保留签名，一调用即报「本人稿件已并入研究单元，请用研究单元编号」；
--       apply_new、apply_new_aldine 给课题（p_topic）的同样报错；snapshot_upload_meta / snapshot_upload_save 给课题的同样报错。
--       apply_info 不再列本人稿件可以挂的课题（topics 恒为空数组，键保留给旧页面）。
--       提交、撤回、报告申请、质疑入队、讨论结束的提醒与报错里去掉「本人稿件」的说法和分支。
--   五、统计规则不改：申请中的研究单元（P-11-01、P-11-03）收了阶段稿，研究目录等只算进行中的，照旧。

-- ---------- 一、搬迁 ----------
drop index if exists snapshot_period_once;
drop index if exists snapshot_seq_once;

do $$
declare m record; s snapshot; u project; n int; qs uuid[];
begin
  for m in select * from (values
      ('3fee0b5c-4858-4a14-9ec0-7b60f8f45193'::uuid, 'P-10-01'),
      ('f4af58d7-de64-43a8-b7e4-fd052a56e4b9'::uuid, 'P-10-04'),
      ('0dfd6d39-811e-47c1-a29f-6dc626f097f4'::uuid, 'P-11-01'),
      ('10a1af87-ab2b-426c-ab30-914b1fb1adfb'::uuid, 'P-11-03')) v(sid, code)
  loop
    select * into s from snapshot where id = m.sid and person_id is not null for update;
    if not found then continue; end if;                       -- 已经搬过，或这个库里没有这份
    select * into u from project where code = m.code;
    if not found or u.layer <> 'paper' then raise exception '0304：找不到研究单元 %，未搬迁', m.code; end if;
    if u.parent_id is distinct from s.project_id then raise exception '0304：研究单元 % 不在阶段稿 % 所挂的课题之下，未搬迁', m.code, m.sid; end if;
    -- 质疑：这个人在这个课题之下记的
    with x as (update query q set project_id = u.id, person_id = null where q.project_id = s.project_id and q.person_id = s.person_id returning q.id)
    select coalesce(array_agg(id), '{}') into qs from x;
    update nominal_entry set project_id = u.id where query_id = any(qs) and project_id = s.project_id;
    -- 阶段稿：排在研究单元已有阶段稿之后
    update snapshot x set project_id = u.id, person_id = null,
      seq = coalesce((select max(y.seq) from snapshot y where y.project_id = u.id and y.person_id is null), 0) + 1
    where x.id = m.sid and x.person_id is not null;
    get diagnostics n = row_count;
    if n <> 1 then raise exception '0304：阶段稿 % 应改 1 行，实际 % 行', m.sid, n; end if;
    raise notice '0304：阶段稿 % 并入 %，质疑 % 条', m.sid, m.code, coalesce(array_length(qs, 1), 0);
  end loop;
  if exists (select 1 from snapshot where person_id is not null) then raise exception '0304：还有未对应研究单元的本人稿件，未加约束'; end if;
  if exists (select 1 from query where person_id is not null) then raise exception '0304：还有挂在本人名下的质疑，未加约束'; end if;
end $$;

-- ---------- 二、三、约束 ----------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'snapshot_no_person') then
    alter table snapshot add constraint snapshot_no_person check (person_id is null); end if;
  if not exists (select 1 from pg_constraint where conname = 'query_no_person') then
    alter table query add constraint query_no_person check (person_id is null); end if;
end $$;
create unique index if not exists snapshot_seq_once on snapshot (project_id, seq);
create unique index if not exists snapshot_period_once on snapshot (project_id, period_start) where title is null;

-- ---------- 四、写入路径 ----------
-- 旧的本人稿件入口：签名保留，调用即说明去处
create or replace function personal_gone() returns void language plpgsql as $$
begin
  raise exception '本人稿件已并入研究单元，请用研究单元编号';
end $$;
revoke all on function personal_gone() from public;

create or replace function save_personal_snapshot(p_topic uuid, p_title text, p_link text, p_note text default null, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  perform personal_gone();
  return null;
end $$;

create or replace function aldine_personal_meta(p_topic uuid, p_title text) returns table (label text, title text, seq int, period_start date)
language plpgsql security definer set search_path = public as $$
begin
  perform personal_gone();
end $$;

create or replace function save_aldine_personal_snapshot(p_topic uuid, p_title text, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform personal_gone();
  return null;
end $$;

-- 报告申请里当场提交：只收研究单元
create or replace function apply_new(p_session uuid, p_unit uuid, p_topic uuid, p_title text, p_link text, p_note text, p_authors uuid[], p_shared boolean, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare why text; sid uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_topic is not null then perform personal_gone(); end if;
  why := apply_closed(p_session);
  if why is not null then raise exception '%', why; end if;
  if not coalesce(p_shared, false) then raise exception '请先在飞书里把稿件的分享设为「组织内获得链接的人可阅读」，再勾选确认'; end if;
  if p_unit is null then raise exception '请选研究单元'; end if;
  if exists (select 1 from snapshot where project_id = p_unit and period_start = token_period(app_today())) then raise exception '这个研究单元本期已经交了阶段稿，直接选它即可'; end if;
  sid := save_snapshot(p_unit, p_link, p_note, p_authors, p_pdf);
  return apply_submit(p_session, sid);
end $$;

create or replace function apply_new_aldine(p_session uuid, p_unit uuid, p_topic uuid, p_title text, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text, p_authors uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if p_topic is not null then perform personal_gone(); end if;
  if p_unit is null then raise exception '请选研究单元'; end if;
  perform aldine_apply_check(p_session, p_unit);
  r := save_aldine_snapshot(p_unit, p_aldine, p_commit, p_file, p_size, p_note, p_authors);
  return r || jsonb_build_object('pitch', apply_submit(p_session, (r->>'id')::uuid));
end $$;

-- 上传 PDF：只收研究单元的（p_title 保留给旧调用，不再使用）
create or replace function snapshot_upload_meta(p_project uuid, p_title text default null) returns table (can_upload boolean, label text, title text, seq int, period_start date)
language plpgsql stable security definer set search_path = public as $$
declare p project; per date := token_period(app_today()); u uuid := app_uid();
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project;
  if not found then raise exception '研究单元不存在'; end if;
  if p.layer <> 'paper' then perform personal_gone(); end if;
  return query select (p.active and not p.proposed and (p.owner_id = u or is_on_project(p.id))), p.name, null::text,
    coalesce((select s.seq from snapshot s where s.project_id = p.id and s.period_start = per and s.title is null),
             coalesce((select max(s.seq) from snapshot s where s.project_id = p.id), 0) + 1), per;
end $$;

create or replace function snapshot_upload_save(p_project uuid, p_token text, p_name text, p_size bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not coalesce((select m.can_upload from snapshot_upload_meta(p_project) m), false) then
    raise exception '研究单元的阶段稿由负责人和名单里的人上传' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  if p_size is null or p_size <= 0 or p_size > 52428800 then raise exception 'PDF 不超过 50MB'; end if;
  insert into snapshot_upload (user_id, project_id, period_start, file_token, name, size)
  values (app_uid(), p_project, token_period(app_today()), p_token, coalesce(nullif(left(btrim(coalesce(p_name, '')), 200), ''), '稿件.pdf'), p_size) returning id into v;
  return v;
end $$;

-- ---------- 报告申请：只有研究单元的负责人和名单里的人 ----------
create or replace function apply_mine(p_user uuid, p_snapshot uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snapshot s join project p on p.id = s.project_id where s.id = p_snapshot
    and (p.owner_id = p_user or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = p_user and pm.left_on is null)))
$$;

create or replace function apply_eligible(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project p where p.layer = 'paper' and p.active and not p.proposed
                   and (p.owner_id = p_user or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = p_user and pm.left_on is null)))
$$;

create or replace function apply_info(p_seminar text, p_session uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sm seminar; m meeting_session; nx meeting_session; why text; per date := token_period(app_today()); u uuid := app_uid(); sp date;
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into sm from seminar where code = p_seminar;
  if not found then raise exception '研讨会不存在'; end if;
  if p_session is not null then
    select * into m from meeting_session where id = p_session and kind = 'seminar' and seminar = p_seminar;
    if not found then raise exception '这一场不是这个研讨会的'; end if;
  else
    select * into m from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and starts_at > app_now() order by (cfp_until > app_now()) desc, starts_at limit 1;
  end if;
  why := apply_closed(m.id);
  sp := coalesce(token_period(m.held_on), per);   -- 本场那一期；可以用这一期或上一期的阶段稿（0276：提前申请）
  if why is not null then
    select * into nx from meeting_session where kind = 'seminar' and seminar = p_seminar and status = 'scheduled' and cfp_until > app_now()
      and (m.id is null or (starts_at > m.starts_at and id <> m.id)) order by starts_at limit 1;
  end if;
  return jsonb_build_object(
    'seminar', jsonb_build_object('code', sm.code, 'name', sm.name),
    'session', case when m.id is not null then jsonb_build_object('id', m.id, 'starts_at', bj_at(m.starts_at), 'cfp_until', bj_at(m.cfp_until), 'period', to_char(sp, 'MM-DD')) end,
    'closed', why,
    'next', case when nx.id is not null then jsonb_build_object('id', nx.id, 'starts_at', bj_at(nx.starts_at), 'cfp_until', bj_at(nx.cfp_until), 'url', apply_url(nx.id)) end,
    -- 能拿来申请的阶段稿：本场那一期的，或上一期的（提前申请）；applied：已提交过这个研讨会的（状态）；early：这一场已用同一研究单元另一期的阶段稿申请过
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'unit',
        'period', case when s.period_start = per then '本期阶段稿' else '上一期阶段稿' end || '（' || to_char(s.period_start, 'MM-DD') || ' 起一期）',
        'early', exists (select 1 from snapshot_pitch x2 join snapshot s2 on s2.id = x2.snapshot_id where x2.seminar = p_seminar and s2.id <> s.id and s2.project_id = s.project_id
                          and coalesce(x2.target_period, s2.period_start) = sp),
        'label', p.name, 'seq', s.seq,
        'applied', (select x.status from snapshot_pitch x where x.snapshot_id = s.id and x.seminar = p_seminar)) order by s.period_start desc, p.code)
      from snapshot s join project p on p.id = s.project_id where s.period_start in (sp, sp - 14) and s.period_start <= per and apply_mine(u, s.id)), '[]'),
    -- 本期还没交阶段稿、本人可以替它交的研究单元（当场提交用），附名单
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'roster', (select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name) from app_user a
                   where a.id = p.owner_id or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = a.id and pm.left_on is null))) order by p.code)
      from project p where p.layer = 'paper' and p.active and not p.proposed
        and (p.owner_id = u or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = u and pm.left_on is null))
        and not exists (select 1 from snapshot s where s.project_id = p.id and s.period_start = per)), '[]'),
    -- 本人稿件已并入研究单元（0304）：不再列可挂的课题，键留给旧页面
    'topics', '[]'::jsonb);
end $$;

create or replace function apply_submit(p_session uuid, p_snapshot uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare m meeting_session; why text; v uuid; s snapshot; p project; sp date; sm seminar;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into m from meeting_session where id = p_session and kind = 'seminar';
  if not found then raise exception '这一场不存在'; end if;
  why := apply_closed(m.id);
  if why is not null then raise exception '%', why; end if;
  if not apply_mine(app_uid(), p_snapshot) then raise exception '只有研究单元的负责人和名单里的人可以提交' using errcode = '42501'; end if;
  if exists (select 1 from snapshot_pitch where snapshot_id = p_snapshot and seminar = m.seminar) then raise exception '这份阶段稿已经提交过这个研讨会的报告申请'; end if;
  select * into s from snapshot where id = p_snapshot;
  select * into p from project where id = s.project_id;
  select * into sm from seminar where code = m.seminar;
  sp := token_period(m.held_on);
  -- 本场那一期的阶段稿，或上一期的（提前申请，0276）
  if s.period_start not in (sp, sp - 14) then raise exception '只能用本场那一期或上一期的阶段稿'; end if;
  -- 同一个研究单元这一场只申请一次：提前申请过的，新一期的阶段稿不再重复申请
  if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = m.seminar and s2.project_id = s.project_id
             and coalesce(x.target_period, s2.period_start) = sp) then
    raise exception '这一场已经用这份稿件的另一期阶段稿提交过报告申请'; end if;
  insert into snapshot_pitch (snapshot_id, seminar, target_period, session_id) values (s.id, m.seminar, case when s.period_start <> sp then sp end, m.id) returning id into v;
  perform notify_seminar(m.seminar, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为口头报告、海报',
    p.name, s.seq, sm.name,
    case when s.period_start <> sp then format('（%s 那一场，用上一期的阶段稿提前申请）', bj_at(m.starts_at)) else '' end));
  return v;
end $$;

create or replace function pitch_snapshot(p_snapshot uuid, p_seminars text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; c text; n int := 0; sm seminar;
begin
  select * into s from snapshot where id = p_snapshot;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (p.owner_id = app_uid() or is_on_project(p.id)) then raise exception '只有研究单元的负责人和名单里的人可以提交' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能提交本期的阶段稿'; end if;
  if coalesce(array_length(p_seminars, 1), 0) = 0 then raise exception '请选择研讨会'; end if;
  foreach c in array p_seminars loop
    select * into sm from seminar where code = c;
    if not found then raise exception '研讨会不存在'; end if;
    -- 这个研究单元已用上一期的阶段稿提前申请了本期这个研讨会的：不重复（0276）
    if exists (select 1 from snapshot_pitch x join snapshot s2 on s2.id = x.snapshot_id where x.seminar = c and s2.id <> s.id and s2.project_id = s.project_id
               and x.target_period = s.period_start) then
      raise exception '「%」主题研讨会这一期已经用这份稿件上一期的阶段稿提前申请过', sm.name; end if;
    insert into snapshot_pitch (snapshot_id, seminar) values (s.id, c) on conflict do nothing;
    if found then
      n := n + 1;
      perform notify_seminar(c, format('阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请，请决定不接收，或接收为口头报告、海报', p.name, s.seq, sm.name));
    end if;
  end loop;
  return n;
end $$;

create or replace function withdraw_snapshot(p_snapshot uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s snapshot; p project; x record;
begin
  select * into s from snapshot where id = p_snapshot for update;
  if not found then raise exception '阶段稿不存在'; end if;
  select * into p from project where id = s.project_id;
  if not (p.owner_id = app_uid() or is_on_project(p.id)) then
    raise exception '只有研究单元的负责人和名单里的人可以撤回阶段稿' using errcode = '42501'; end if;
  if s.period_start <> token_period(app_today()) then raise exception '只能撤回本期的阶段稿'; end if;
  if exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status in ('accepted','closed')) then raise exception '已被研讨会接收的阶段稿不能撤回；可以修改阶段稿'; end if;
  if exists (select 1 from review_note r where r.snapshot_id = s.id) then raise exception '已有人审阅这份阶段稿，不能撤回；可以修改阶段稿'; end if;
  for x in select k.id, k.seminar, (select name from seminar where code = k.seminar) as sname from snapshot_pitch k where k.snapshot_id = s.id and k.status = 'pending' loop
    perform notify_user(o.user_id, format('报告申请已撤回：研究单元「%s」撤回了第 %s 次阶段稿，投到「%s」主题研讨会的报告申请一并撤回，不必再决定', p.name, s.seq, x.sname)) from seminar_organizer o where o.seminar = x.seminar;
  end loop;
  delete from pitch_material where pitch_id in (select k.id from snapshot_pitch k where k.snapshot_id = s.id);
  delete from snapshot_pitch where snapshot_id = s.id;
  delete from snapshot where id = s.id;
end $$;

create or replace function add_query_member(p_query uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q query; p project;
begin
  select * into q from query where id = p_query;
  if not found or q.parent_id is not null then raise exception '质疑不存在'; end if;
  select * into p from project where id = q.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '入队由研究单元的负责人加人' using errcode = '42501'; end if;
  if q.status <> 'open' then raise exception '这条质疑已回应'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '人员不存在'; end if;
  insert into query_member (query_id, user_id, from_period, added_by) values (p_query, p_user, token_period(app_today()) + 14, app_uid());
  if not found then raise exception '已在队里'; end if;
  if p.layer = 'paper' and p.active and p.kind <> 'public' and p.owner_id is distinct from p_user
     and not exists (select 1 from project_member where project_id = p.id and user_id = p_user and left_on is null) then
    insert into project_member (project_id, user_id, joined_on, added_by) values (p.id, p_user, app_today(), app_uid());
    perform notify_user_link(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），同时进入该研究单元的成员名单，自下一期起参与分配，可从该研究单元提交支出申请、申领资源', p.name, axis_label(q.axis), left(q.body, 60)), '#/project/' || p.id);
  else
    perform notify_user(p_user, format('质疑小队：你已加入研究单元「%s」的质疑小队（%s：%s），自下一期起参与分配', p.name, axis_label(q.axis), left(q.body, 60)));
  end if;
exception when unique_violation then raise exception '已在队里';
end $$;

create or replace function close_pitch(p_pitch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; q record; n int := 0; k int; share numeric; m record; d query_draft; qid uuid; ax text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者结束讨论' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论的阶段稿可以结束讨论'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  -- 默认记入：剩下的质疑（没删、没被合并的）
  for d in select * from query_draft where pitch_id = p_pitch and status = 'pending' and source = 'card' order by created_at for update loop
    ax := coalesce(d.axis, d.suggested_axis);
    if d.parent_id is null and ax is null then continue; end if;
    qid := add_query(p_pitch, case when d.parent_id is null then ax end, d.body, d.author_id, d.parent_id);
    update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
    update query_draft set status = 'accepted', query_id = qid where id = d.id;
  end loop;
  update snapshot_pitch set status = 'closed', closed_by = app_uid(), closed_at = now() where id = p_pitch;
  for q in select * from query where project_id = s.project_id and status = 'open' and parent_id is null and period_start < s.period_start order by recorded_at loop
    if exists (select 1 from query a where a.parent_id = q.id and a.period_start = s.period_start) then continue; end if;   -- 本期有人再次提出
    select count(*) into k from query_member where query_id = q.id and from_period <= s.period_start;
    if k = 0 then continue; end if;                                                                                         -- 还没有可参与分配的队员
    share := round(16.0 / k, 2);
    update query set status = 'resolved', resolved_period = s.period_start, resolved_pitch = p_pitch where id = q.id;
    for m in select user_id from query_member where query_id = q.id and from_period <= s.period_start loop
      insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) values (s.project_id, m.user_id, q.id, s.period_start, q.axis, share);
      perform notify_user(m.user_id, format('质疑已回应：研究单元「%s」的质疑（%s：%s）本期无人再提，记 %s 名义币，进入研究单元的池子', p.name, axis_label(q.axis), left(q.body, 60), share));
    end loop;
    n := n + 1;
  end loop;
  perform notify_user(p.owner_id, format('研讨会讨论结束：研究单元「%s」第 %s 次阶段稿的讨论已结束，本期新记质疑 %s 条、再次提出 %s 条，已回应 %s 条', p.name, s.seq,
    (select count(*) from query where pitch_id = p_pitch and status <> 'again'), (select count(*) from query where pitch_id = p_pitch and status = 'again'), n));
  return n;
end $$;
