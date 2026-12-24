-- 0728 进来、离开接上各段，约时间写两边当地时间（2026-12-23 定）
--   一、录用时可以填：来了以后线上还是线下、常驻城市、全职兼职（管招聘的人），编内非编、是不是访问（中心负责人）。都可以不填，不填就是空。
--       确认入职时从到岗日开第一段学校身份和参与方式，聘期、级别由 0726 的触发器开，这里只补录用时定的访问。申请里的学校只在它就是现在的单位时才写：
--       来读博士、硕士、做博后的，或入职前已经毕业的，申请里写的是原来的学校，单位留空等人事登记。
--   二、再次加入的人另开新段，旧段不动，入职日期须在上次离开之后。恢复在岗的，学校身份和参与方式按离开时那一段从当天起接着记。
--   三、离开当天各段（0726）、归属、岗位一起写止日。leave_check 逐样列出收了没有（学校身份、参与方式、级别、聘期、归属、岗位、报酬、账号、名下的东西），
--       名下的东西从各业务里现查，不另存；九样都收干净、交接也办完，离开记录才办结。报酬只写有没有在发的，不写金额，不改工资表。
--   四、1v1 和面试：各方所在城市的时区和北京不同的，页面和站内待办里写出当地时间。时区按时区库换算；城市没填的只写北京时间。不改飞书消息。
--   能重跑。
--   五、不新增待办和通知；已经办结的离开记录不重算。
-- 指南：已同步（「招聘」「办理离开」「面谈」各节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0728：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_done text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  if position(p_done in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0728：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;

-- ---------- 一、录用时填的 ----------
alter table candidate
  add column if not exists city text check (length(city) between 1 and 60),
  add column if not exists join_mode text check (join_mode in ('offline','online','both')),
  add column if not exists join_city text check (length(join_city) between 1 and 60),
  add column if not exists join_load text check (join_load in ('full','part')),
  add column if not exists join_roster text check (join_roster in ('on','off')),
  add column if not exists join_visiting boolean;
comment on column candidate.city is '申请人现在所在的城市，约面试时换算当地时间用；和来了以后的常驻城市（join_city）是两回事';

create or replace function candidate_fill(p_id uuid, p_fields jsonb) returns void language plpgsql security definer set search_path = public as $$
declare c candidate; k text; v text; f jsonb := coalesce(p_fields, '{}');
begin
  if app_role() is distinct from 'director' then perform need_perm('recruit.manage'); end if;
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这位申请人'; end if;
  if c.status in ('hired', 'reject', 'withdrawn') then raise exception '「%」已有结论，不能再填', c.name; end if;
  for k in select jsonb_object_keys(f) loop
    v := nullif(btrim(f ->> k), '');
    if k in ('join_roster', 'join_visiting') then
      if app_role() is distinct from 'director' then raise exception '编内非编、是不是访问由中心负责人录用时定' using errcode = '42501'; end if;
    elsif k not in ('city', 'join_mode', 'join_city', 'join_load') then raise exception '没有「%」这一项；可用：city、join_mode、join_city、join_load、join_roster、join_visiting', k;
    end if;
    if k in ('city', 'join_city') then
      v := nullif(regexp_replace(v, '市$', ''), '');
      if length(v) > 60 then raise exception '城市不超过 60 个字'; end if;
    elsif k = 'join_mode' and v not in ('offline', 'online', 'both') then raise exception '参与方式只能是 offline 线下、online 线上、both 两样都有';
    elsif k = 'join_load' and v not in ('full', 'part') then raise exception '投入只能是 full 全职、part 兼职';
    elsif k = 'join_roster' and v not in ('on', 'off') then raise exception '编内非编只能是 on 编内、off 非编';
    elsif k = 'join_visiting' and v not in ('true', 'false') then raise exception '是不是访问只能是 true 或 false';
    end if;
    f := f || jsonb_build_object(k, v);
  end loop;
  update candidate set city = case when f ? 'city' then f ->> 'city' else city end, join_mode = case when f ? 'join_mode' then f ->> 'join_mode' else join_mode end,
    join_city = case when f ? 'join_city' then f ->> 'join_city' else join_city end, join_load = case when f ? 'join_load' then f ->> 'join_load' else join_load end,
    join_roster = case when f ? 'join_roster' then f ->> 'join_roster' else join_roster end, join_visiting = case when f ? 'join_visiting' then (f ->> 'join_visiting')::boolean else join_visiting end,
    updated_at = now() where id = c.id;
end $$;
select expose('candidate_fill(uuid,jsonb)');
insert into rbac_fn (fn, perm) values ('candidate_fill', 'recruit.manage') on conflict do nothing;

-- 用词：Intern 到 Director 叫级别，老师、博士等叫学校身份；申请来做什么叫申请岗位
select pg_temp.fn_sub(p.oid::regprocedure::text, x.a, x.b) from (values ('cand_submit', '请选择加入类别', '请选择申请岗位'), ('save_candidate', '申请类别不对', '申请岗位不对')) x(f, a, b) join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace;

-- ---------- 二、入职 ----------
-- 申请里写的学校是不是入职时所在的单位；不是、或已经毕业的返回空
create or replace function candidate_org(c candidate, p_day date) returns text language plpgsql stable set search_path = public as $$
declare m text[] := regexp_match(coalesce(c.grad_time, ''), '(20\d\d)(?:\D{1,3}(\d{1,2}))?'); mo int;
begin
  if c.join_kind in ('phd', 'postdoc', 'master') then return null; end if;
  if m is not null then
    mo := case when m[2]::int between 1 and 12 then m[2]::int else 12 end;
    if (make_date(m[1]::int, mo, 1) + interval '1 month')::date <= p_day then return null; end if;
  end if;
  return left(nullif(btrim(coalesce(c.origin, c.profile ->> 'school', '')), ''), 300);
end $$;

-- 内部：入职时开第一段学校身份和参与方式。待入职期间人事已经登记过的那一样不再动
create or replace function onboard_spans(p_person uuid, p_day date, p_back boolean) returns void language plpgsql security definer set search_path = public as $$
declare p person; c candidate; o text; r text; old_ text; vis boolean;
begin
  select * into p from person where id = p_person;
  select * into c from candidate where id = p.candidate_id;
  if not exists (select 1 from person_school where person_id = p.id and voided_at is null and (end_on is null or end_on >= p_day)) then
    r := case when c.join_kind in ('phd', 'postdoc', 'master') then c.join_kind end;
    -- 待入职期间本人或人事改过学校的，以改过的为准；没改过的看申请
    select org into old_ from person_school where person_id = p.id and voided_at is null order by start_on desc nulls last limit 1;
    o := nullif(btrim(coalesce(p.school, '')), '');
    if o is not distinct from left(btrim(c.origin), 300) or p_back and (old_ is null or o is not distinct from old_) then o := candidate_org(c, p_day); end if;
    if num_nonnulls(o, r) > 0 then perform person_school_set(p.id, p_day, o, null, r, case when not p_back then p.mentor end); end if;
  end if;
  if not exists (select 1 from person_mode where person_id = p.id and voided_at is null and (end_on is null or end_on >= p_day)) then
    if num_nonnulls(c.join_mode, c.join_city, c.join_load) > 0 then perform person_mode_set(p.id, p_day, c.join_mode, c.join_city, c.join_load);
    elsif not p_back and p.work_mode is not null then perform person_mode_set(p.id, p_day, p.work_mode); end if;
  end if;
  vis := coalesce(c.join_visiting, c.join_kind = 'visitor', false);
  if vis is distinct from coalesce((select visiting from person_at(p.id, p_day)), false) then
    perform person_term_set(p.id, p_day, null, null, vis, (select t.contract_no from person_term t where t.person_id = p.id and t.voided_at is null and t.start_on = p_day));
  end if;
end $$;

select pg_temp.fn_sub('confirm_onboard(uuid,date,boolean)', 'p_offroll boolean DEFAULT false', 'p_offroll boolean DEFAULT NULL::boolean');
select pg_temp.fn_sub('confirm_onboard(uuid,date,boolean)', '  update person set joined_on = d where id = p.id;', '  if back then
    select max(x.e) into prior_left from (select max(end_on) as e from person_school where person_id = p.id and voided_at is null union all select max(end_on) from person_mode where person_id = p.id and voided_at is null
      union all select max(end_on) from person_term where person_id = p.id and voided_at is null union all select max(end_on) from person_rank where person_id = p.id and voided_at is null) x;
    if d <= prior_left then raise exception ''入职日期须在上次离开（%）之后'', to_char(prior_left, ''YYYY-MM-DD''); end if;
  end if;
  -- 编内非编以中心负责人录用时定的为准，没定的用这里填的
  p_offroll := coalesce((select x.join_roster = ''off'' from candidate x where x.id = p.candidate_id), p_offroll);
  update person set joined_on = d where id = p.id;');
select pg_temp.fn_sub('confirm_onboard(uuid,date,boolean)', '  perform emit_event(''person'', p.id, ''joined''', '  perform onboard_spans(p.id, d, back);
  perform emit_event(''person'', p.id, ''joined''');

-- 恢复在岗：学校身份、参与方式从当天起接着离开时那一段记
create or replace function restore_spans(p_person uuid, p_left date) returns void language plpgsql security definer set search_path = public as $$
declare s person_school; m person_mode;
begin
  select * into s from person_school where person_id = p_person and voided_at is null order by start_on desc nulls last limit 1;
  if s.end_on = p_left then perform person_school_set(p_person, app_today(), s.org, s.dept, s.role, s.mentor); end if;
  select * into m from person_mode where person_id = p_person and voided_at is null order by start_on desc nulls last limit 1;
  if m.end_on = p_left then perform person_mode_set(p_person, app_today(), m.mode, m.city, m.load); end if;
end $$;
select pg_temp.fn_sub('restore_person(uuid,text,boolean)', '''restore'', r);', '''restore'', r);
  perform restore_spans(p.id, p.left_on);');

-- ---------- 三、离开 ----------
-- 岗位的止日记离开日（撤销时间照旧记办理那一刻）；助理岗一起结束；停用的账号不再带财务的基本角色
create or replace function leave_posts(p_person uuid, p_day date) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := (select user_id from person where id = p_person);
begin
  if u is null then return; end if;
  update rbac_grant set to_date = greatest(from_date, p_day) where user_id = u and (to_date is null or to_date > p_day) and (revoked_at is null or revoked_at >= now());
  update assist_post set ended_at = now(), ended_by = app_uid(), end_note = coalesce(end_note, '已离开中心') where user_id = u and ended_at is null;
  update app_user set role = 'member', updated_at = now() where id = u and role = 'finance';
end $$;
select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '  perform set_config(''app.leave_ctx'', '''', true); perform status_ctx(null);', '  perform set_config(''app.leave_ctx'', '''', true); perform status_ctx(null);
  perform leave_posts(p_person, d);');

-- 内部：九样东西收了没有。state：now 还在岗；done 收干净了；open 没收干净；none 没有这一样。不含金额
-- 内部：现在办得了这一件的人（不算要离开的本人和中心负责人），一个都没有就是空串。p_ops：发放、收回资源另有一道只许财务岗的参数（res_ops_gate）
create or replace function leave_who(p_perm text, p_not uuid, p_ops boolean default false) returns text language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(u.name, '、' order by u.name), '') from app_user u
  where u.active and u.id is distinct from p_not and u.role <> 'director' and user_perm(u.id, p_perm)
    and (not p_ops or e_param('resource_ops_roles', 'perm') is distinct from 'finance_only' or u.role = 'finance') $$;

create or replace function leave_state(p_person uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p person; gone boolean; l date; out jsonb := '[]'; r record; o jsonb; n text; u app_user; x record; has_ boolean;
begin
  select * into p from person where id = p_person;
  if not found then return out; end if;
  gone := p.status = 'left'; l := coalesce(p.left_on, app_today());
  select * into u from app_user where id = p.user_id;

  -- 一、学校身份、参与方式、级别、聘期
  for r in select * from (values (1, 'school', '学校身份'), (2, 'mode', '参与方式'), (3, 'rank', '级别'), (4, 'term', '聘期')) v(i, k, label) order by i loop
    select z.* into x from (
      select s.start_on, s.end_on, concat_ws(' · ', s.org, s.dept, school_role_label(s.role)) as t from person_school s where r.k = 'school' and s.person_id = p.id and s.voided_at is null
      union all select m.start_on, m.end_on, concat_ws(' · ', case m.mode when 'offline' then '线下' when 'online' then '线上' when 'both' then '线上和线下' end, case m.load when 'full' then '全职' when 'part' then '兼职' end, m.city) from person_mode m where r.k = 'mode' and m.person_id = p.id and m.voided_at is null
      union all select k.start_on, k.end_on, rank_label(k.rank) from person_rank k where r.k = 'rank' and k.person_id = p.id and k.voided_at is null
      union all select t.start_on, t.end_on, concat_ws(' · ', case t.roster when 'on' then '编内' when 'off' then '非编' end, case when t.visiting then '访问' end) from person_term t where r.k = 'term' and t.person_id = p.id and t.voided_at is null
    ) z order by z.start_on desc nulls last limit 1;
    has_ := found;
    out := out || jsonb_build_object('key', r.k, 'label', r.label, 'state', case when not has_ then 'none' when not gone then 'now' when x.end_on is null or x.end_on > l then 'open' else 'done' end,
      'text', nullif(x.t, ''), 'end_on', case when has_ then x.end_on end, 'items', '[]'::jsonb);
  end loop;

  -- 二、归属
  select coalesce(jsonb_agg(jsonb_build_object('title', j.name, 'href', '#/project/' || j.id) order by j.name), '[]') into o from project_member m join project j on j.id = m.project_id where m.person_id = p.id and m.left_on is null;
  select string_agg(distinct j.name, '、') into n from project_member m join project j on j.id = m.project_id where gone and m.person_id = p.id and m.left_on = l;
  out := out || jsonb_build_object('key', 'unit', 'label', '归属', 'state', case when o <> '[]' then case when gone then 'open' else 'now' end when n is not null then 'done' else 'none' end, 'text', case when o = '[]' then n end, 'end_on', case when gone and o = '[]' and n is not null then l end, 'items', o);

  -- 三、岗位
  select coalesce(jsonb_agg(jsonb_build_object('title', z.t) order by z.t), '[]') into o from (
    select distinct coalesce(b.name, '—') || coalesce('（' || j.name || '）', '') as t from rbac_grant g join rbac_role b on b.id = g.role_id left join project j on j.id = g.project_id where g.user_id = p.user_id and g.revoked_at is null and (g.to_date is null or g.to_date > case when gone then l else app_today() - 1 end)
    union select '财务' where u.role = 'finance'
    union select '助理岗' from assist_post a where a.user_id = p.user_id and a.ended_at is null) z;
  select string_agg(distinct b.name, '、') into n from rbac_grant g join rbac_role b on b.id = g.role_id where gone and g.user_id = p.user_id and g.to_date = l and g.revoked_at is not null;
  out := out || jsonb_build_object('key', 'post', 'label', '岗位', 'state', case when o <> '[]' then case when gone then 'open' else 'now' end when n is not null then 'done' else 'none' end, 'text', case when o = '[]' then n end, 'end_on', case when gone and o = '[]' and n is not null then l end, 'items', o);

  -- 四、报酬：离开当月照发，没确认完的都算还在发；已确认的工资表不动，只写明
  select coalesce(jsonb_agg(jsonb_build_object('title', z.t, 'by', leave_who('salary.manage', p.user_id)) order by z.t), '[]') into o from (
    select distinct to_char(s.month, 'YYYY-MM') || ' 的工资表还没有确认' as t from salary_line s join salary_month m on m.month = s.month where gone and s.person_id = p.id and m.status <> 'confirmed'
    union select to_char(e.month, 'YYYY-MM') || ' 有劳务待确认' from labor_entry e where gone and e.person_id = p.id and e.status = 'pending'
    union select to_char(a.month, 'YYYY-MM') || ' 的劳务还没有进发放表' from staff_assignment a where gone and a.person_id = p.id and a.sheet_id is null and a.month >= date_trunc('month', l)::date) z;
  select string_agg(distinct to_char(s.month, 'YYYY-MM'), '、' order by to_char(s.month, 'YYYY-MM')) into n from salary_line s join salary_month m on m.month = s.month where gone and s.person_id = p.id and m.status = 'confirmed' and s.month > l;
  has_ := exists (select 1 from salary_line s where s.person_id = p.id) or exists (select 1 from labor_entry e where e.person_id = p.id and e.status <> 'returned') or exists (select 1 from staff_assignment a where a.person_id = p.id);
  out := out || jsonb_build_object('key', 'pay', 'label', '报酬', 'state', case when not has_ then 'none' when not gone then 'now' when o <> '[]' then 'open' else 'done' end,
    'text', case when not has_ then null when not gone then '发过报酬，离开当月照发，之后不再列入' when n is not null then '已确认的 ' || n || ' 工资表里有离开以后的月份，工资表不改，由财务核对' when o = '[]' then '没有在发的' end, 'end_on', null, 'items', o);

  -- 五、账号和额度
  if gone then
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('title', z.t, 'kind', z.k, 'id', z.id, 'can', z.c, 'by', z.b)) order by z.k nulls last, z.t), '[]') into o from (
      select '登录账号还没有停用' as t, null::text as k, null::uuid as id, null::boolean as c, leave_who('people.manage', p.user_id) as b where u.active
      union all select format('%s 个访问令牌还没有撤销', count(*)), null, null, null, leave_who('user.manage', p.user_id) from api_token a where a.user_id = p.user_id and a.revoked_at is null and a.expires_at > now() having count(*) > 0
      union all select a.title, 'action', a.id, has_perm(leave_action_perm(a.kind)), leave_who(leave_action_perm(a.kind), p.user_id) from leave_action a where a.person_id = p.id and a.status = 'pending' and a.kind <> 'asset'
      union all select '作废他发给智能体的 Aldine 令牌', 'aldine', a.id, aldine_manual_can(a), leave_who(a.perm, p.user_id) from aldine_manual a where a.person_id = p.id and a.kind = 'token' and a.status = 'pending'
      union all select distinct '移出研究单元的 Aldine 项目', null, null::uuid, null::boolean, null::text from aldine_op a where a.user_id = p.user_id and a.kind = 'share_remove' and a.status in ('pending', 'failed')
      union all select distinct '撤销 Aldine 的授权', null, null::uuid, null::boolean, null::text from aldine_revoke a where a.user_id = p.user_id
      union all select format('停用集群账号 %s', a.username), null, null, null, null from cluster_close a where a.user_id = p.user_id and a.status <> 'done' and not exists (select 1 from leave_action y where y.person_id = p.id and y.kind = 'cluster_account' and y.status = 'pending')
      union all select format('GitHub 账号 %s 还没有停用', a.login), null, null, null, leave_who('people.manage', p.user_id) from github_account a where a.user_id = p.user_id and a.active
      union all select format('把 %s 移出 GitHub 组织', a.login), null, null, null, leave_who('people.manage', p.user_id) from gh_org_todo a where a.user_id = p.user_id and a.kind = 'remove' and a.done_at is null
      union all select format('接口额度「%s」还没有收回', s.name), null, null, null, leave_who('resource.grant', p.user_id, true) from resource_allocation a join resource s on s.id = a.resource_id where a.user_id = p.user_id and s.kind = 'api' and a.returned_on is null) z;
    n := null;
  else
    o := '[]';
    select concat_ws('、', case when p.user_id is not null then '飞书' end, (select 'GitHub' from github_account a where a.user_id = p.user_id and a.active), (select 'Aldine' from aldine_connection a where a.user_id = p.user_id limit 1),
      (select '集群' from cluster_account a where a.user_id = p.user_id and a.status <> 'bad'), (select '接口额度' from resource_allocation a join resource s on s.id = a.resource_id where a.user_id = p.user_id and s.kind = 'api' and a.returned_on is null limit 1)) into n;
  end if;
  out := out || jsonb_build_object('key', 'account', 'label', '账号', 'state', case when p.user_id is null then 'none' when not gone then 'now' when o <> '[]' then 'open' else 'done' end,
    'text', case when p.user_id is null then '没有登录过' when gone and o = '[]' then '账号已停用，授权和额度已收回' else nullif(n, '') end, 'end_on', null, 'items', o);

  -- 六、名下的东西：从各业务里现查。劳务写在报酬里
  -- 有交接单的带上那一项的编号和接手人，页面上在这一行里办；交接办完了但名字还没改过来的，仍然列着
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('title', z.t, 'href', z.h, 'kind', z.k, 'id', z.id, 'can', z.c, 'by', z.b, 'who', w.name, 'who_id', z.who)) order by z.g, z.t), '[]') into o from (
    select 1 as g, '设备「' || s.name || '」' || coalesce('（' || a.asset_no || '）', '') || '没有归还' as t, '#/resource/stock'::text as h, null::text as k, null::uuid as id, null::boolean as c, null::uuid as who, leave_who('resource.grant', p.user_id, true) as b
      from resource_allocation a join resource s on s.id = a.resource_id where a.user_id = p.user_id and s.kind = 'asset' and a.returned_on is null
    union all select 1, a.title, null, 'action', a.id, has_perm(leave_action_perm(a.kind)), null, leave_who(leave_action_perm(a.kind), p.user_id) from leave_action a where a.person_id = p.id and a.status = 'pending' and a.kind = 'asset' and not exists (select 1 from resource_allocation y where y.id = a.ref_id and y.returned_on is null)
    union all select 2, '备用金「' || left(c.purpose, 60) || '」没有结清', '#/requests', null, null, null, null, leave_who(case when c.status = 'pending' then 'petty.approve' else 'petty.settle' end, p.user_id) from petty_cash c where c.requested_by = p.user_id and c.status in ('pending', 'approved')
    union all select 3, v.title, v.link, case when h.id is not null then 'handover' end, h.id, case when h.id is not null then h.assignee_id is not distinct from app_uid() end, h.assignee_id, null from v_owned_by v
      left join lateral (select h.id, h.assignee_id from hr_handover h join hr_exit e on e.id = h.exit_id where e.person_id = p.id and e.state in ('pending', 'approved') and not h.done and h.obj_kind = v.obj_kind and h.obj_key = v.obj_key limit 1) h on true
      where v.person_id = p.id and v.obj_kind <> 'staff_assignment'
        and not (v.obj_kind = 'task' and exists (select 1 from hr_work_item w join hr_onboarding b on b.id = w.object_id where w.object_kind = 'onboarding' and b.person_id = p.id and w.task_id = v.obj_id))
    union all select 4, case when h.obj_kind = 'staff_assignment' then '劳务排布' else h.title end, null, 'handover', h.id, h.assignee_id is not distinct from app_uid(), h.assignee_id, null from hr_handover h join hr_exit e on e.id = h.exit_id
      where e.person_id = p.id and e.state in ('pending', 'approved') and not h.done and not exists (select 1 from v_owned_by v where v.person_id = p.id and v.obj_kind = h.obj_kind and v.obj_key = h.obj_key and v.obj_kind <> 'staff_assignment')) z left join app_user w on w.id = z.who;
  out := out || jsonb_build_object('key', 'own', 'label', '名下的东西', 'state', case when o = '[]' then case when gone then 'done' else 'none' end when gone then 'open' else 'now' end, 'text', case when o = '[]' then '名下没有东西了' end, 'end_on', null, 'items', o);
  return out;
end $$;

create or replace function leave_check(p_person uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p person; sc text := people_scope(); s jsonb;
begin
  select * into p from person where id = p_person;
  if p.id is null or (sc <> 'all' and p.user_id is distinct from app_uid()) then return jsonb_build_object('scope', 'none', 'left', null, 'open', null, 'rows', '[]'::jsonb); end if;
  s := leave_state(p.id);
  return jsonb_build_object('scope', sc, 'left', p.status = 'left', 'open', (select count(*) from jsonb_array_elements(s) x where x ->> 'state' = 'open'), 'rows', s);
end $$;
select expose('leave_check(uuid)');

-- 九样都收干净、交接也办完，离开记录才办结
select pg_temp.fn_sub('leave_finish(uuid)', 'then return false; end if;', 'then return false; end if;
  if exists (select 1 from jsonb_array_elements(leave_state(x.person_id)) s where s ->> ''state'' = ''open'') then return false; end if;');
select pg_temp.fn_sub('leave_finish(uuid)', '''交接已全部办完''', '''九样都已收干净，交接已办完''');
select pg_temp.fn_sub('hr_exit_action(uuid,text,jsonb,integer)', '    raise exception ''交接还没有全部办完，或人还没有离开'';', '    if not exists (select 1 from person where id = x.person_id and status = ''left'') then raise exception ''人还没有离开，不能办结''; end if;
    raise exception ''交接或别的还没有收干净：%'', coalesce((select string_agg((s ->> ''label'') || coalesce(''（'' || (select string_agg(i ->> ''title'', ''、'') from jsonb_array_elements(s -> ''items'') i) || ''）'', ''''), ''；'') from jsonb_array_elements(leave_state(x.person_id)) s where s ->> ''state'' = ''open''), ''请刷新后再看'');');
-- 有没指定完的交接才派「指定接手人」；交接办完了，这条待办随之关掉，不等别的
select pg_temp.fn_sub('leave_run(uuid)', 'if not leave_finish(x.id) then perform', 'if not leave_finish(x.id) and exists (select 1 from hr_handover where exit_id = x.id and not done) then perform');
create or replace function trg_leave_finish() returns trigger language plpgsql security definer set search_path = public as $$ begin
  if not leave_finish(new.exit_id) and exists (select 1 from hr_exit e join person p on p.id = e.person_id where e.id = new.exit_id and e.state = 'approved' and p.status = 'left') and not exists (select 1 from hr_handover where exit_id = new.exit_id and not done) then
    update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = new.exit_id and state = 'open' and handover_id is null;
  end if;
  return null;
end $$;
-- 收回一项就看一次；别处办完的（工资表确认、设备归还、同步程序停用集群账号）由定时程序看
create or replace function trg_leave_action_finish() returns trigger language plpgsql security definer set search_path = public as $$ begin
  perform leave_finish(e.id) from hr_exit e where e.person_id = new.person_id and e.state = 'approved'; return null; end $$;
drop trigger if exists zz_leave_finish on leave_action;
create trigger zz_leave_finish after update of status on leave_action for each row when (old.status = 'pending' and new.status <> 'pending') execute function trg_leave_action_finish();
drop trigger if exists zz_leave_finish on aldine_manual;
create trigger zz_leave_finish after update of status on aldine_manual for each row when (old.status = 'pending' and new.status <> 'pending' and new.person_id is not null) execute function trg_leave_action_finish();
-- 人已离开、还没办结的，进度不只看交接
select pg_temp.fn_sub('person_card(uuid)', '交接没办完', '还没办结');
select pg_temp.fn_sub('leave_tick()', '  return n;', '  perform leave_finish(e.id) from hr_exit e join person p on p.id = e.person_id where e.state = ''approved'' and p.status = ''left'';
  return n;');

-- ---------- 四、两边当地时间 ----------
-- 一个账号那天所在的城市和时区；没填城市或城市查不到时区的返回空
create or replace function user_place(p_user uuid, p_day date) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', p.name, 'city', a.city, 'tz', a.tz) from person p cross join lateral person_at(p.id, coalesce(p_day, app_today())) a where p.user_id = p_user and a.tz is not null limit 1 $$;
-- 一场面试各方所在的城市：申请人、面试官；二面是老师和协调人
create or replace function hr_places(p_app uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'first', coalesce((select jsonb_agg(z.x) from (select case when city_tz(c.city) is not null then jsonb_build_object('name', a.candidate_name, 'city', c.city, 'tz', city_tz(c.city)) end as x
      union all select user_place(a.judge1_id, d.f) union all select user_place(a.judge2_id, d.f)) z where z.x is not null), '[]'),
    'second', coalesce((select jsonb_agg(z.x) from (select case when city_tz(c.city) is not null then jsonb_build_object('name', a.candidate_name, 'city', c.city, 'tz', city_tz(c.city)) end as x
      union all select user_place(a.approver_id, d.s) union all select user_place(a.second_manager_id, d.s) where a.second_manager_id is distinct from a.approver_id) z where z.x is not null), '[]'))
  from hr_application a left join candidate c on c.id = a.candidate_id
    cross join lateral (select (a.confirmed_start at time zone 'Asia/Shanghai')::date as f, (a.second_start at time zone 'Asia/Shanghai')::date as s) d where a.id = p_app $$;
-- 和北京钟点不同的当地时间，如「；伦敦 12-24 12:00」；都一样或没填的返回空字
create or replace function local_times(p_at timestamptz, p_users uuid[]) returns text language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(distinct format('；%s %s', z.p ->> 'city', to_char(p_at at time zone (z.p ->> 'tz'), 'MM-DD HH24:MI')), ''), '')
  from (select user_place(u, (p_at at time zone 'Asia/Shanghai')::date) as p from unnest(p_users) u) z
  where z.p is not null and (p_at at time zone (z.p ->> 'tz')) <> (p_at at time zone 'Asia/Shanghai') $$;

select pg_temp.view_sub('api.dmeet', 'host_place', E'm.held_on\n   FROM', E'm.held_on, user_place(m.host_id, (m.starts_at at time zone ''Asia/Shanghai'')::date) as host_place, user_place(m.guest_id, (m.starts_at at time zone ''Asia/Shanghai'')::date) as guest_place\n   FROM');
select pg_temp.view_sub('api.hr_application', 'hr_places', E'interview_intent\n   FROM', E'interview_intent, hr_places(id) as places\n   FROM');
select pg_temp.view_sub('api.hr_interview_calendar', 'hr_places', E'v.name AS coordinator\n   FROM', E'v.name AS coordinator, hr_places(a.id) -> slot.round as places\n   FROM');
select pg_temp.view_sub('todo_src_w_dmeet', '北京时间%s', '面谈：%s（北京时间）%s，', '面谈：%s（北京时间%s）%s，');
select pg_temp.view_sub('todo_src_w_dmeet', 'local_times', $x$'MM-DD HH24:MI'::text),$x$, $x$'MM-DD HH24:MI'::text), local_times(m.starts_at, array[m.host_id, m.guest_id]),$x$);

select pg_temp.fn_sub('candidate_card(uuid)', $x$'email', c.email, 'phone', c.phone,$x$, $x$'city', c.city, 'tz', city_tz(c.city), 'join_mode', c.join_mode, 'join_city', c.join_city, 'join_load', c.join_load, 'join_roster', c.join_roster, 'join_visiting', c.join_visiting, 'email', c.email, 'phone', c.phone,$x$);
select pg_temp.fn_sub('candidate_card(uuid)', $x$'first_at', h.confirmed_start,$x$, $x$'places', hr_places(h.id), 'first_at', h.confirmed_start,$x$);

-- 视图里用到的三个函数要让接口层执行，但不登记成对外的动作
select expose('user_place(uuid,date)', 'hr_places(uuid)', 'local_times(timestamptz,uuid[])');
do $$ declare f text; r text; begin
  foreach f in array array['candidate_org(candidate,date)','onboard_spans(uuid,date,boolean)','restore_spans(uuid,date)','leave_posts(uuid,date)','leave_who(text,uuid,boolean)','leave_state(uuid)','trg_leave_action_finish()'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon','authenticated','app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
