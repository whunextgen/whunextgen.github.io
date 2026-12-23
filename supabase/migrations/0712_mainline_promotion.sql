-- 0712 成长主线调整：平时要求按期判定，晋升凭成果，由中心负责人认定（中心负责人 2026-12-23 定）
--   一、主线条目只留晋升成果：Intern 综述一篇；Assistant 完整的研究论文一篇；Researcher 毕业论文一篇（立场论文为第一章，主体是会议和期刊论文合计三篇，篇数只作进度）；
--       Rising Star 两项：取得独立岗位（交聘任文件）；以中心名义申请或联合申请，并获批一个项目，国家级，或 100 万元以上的横向（横向以签订的合同为准）。两项都认定才升 PI。PI 不再设。旧条目标 retired_at 退役，不删；path_done 的完成记录一条不动，另列 api.path_history。身份都不变。
--   二、平时要求按期（两周）判定，path_routine：研讨会签到一次、讲座签到一次、提出至少一条质疑或提问；Assistant 另看负责的研究单元有一个「有推进」（沿用 unit_period_ok）。
--       这一期没有开过研讨会或讲座的，那一项不计。申请晋升时看最近 promote_periods 期（默认 3，已结束的期）；只用于申请，不下调身份、不停资源。
--   三、提问记录：研讨会的沿用 query.raised_by；讨论结束后 7 天内组织者仍可记入（同 0370 起录音整理的会后补记）。讲座的提问记在 lecture_question，
--       由主持（组织者、开签到的人）、中心负责人或秘书岗记入。
--   四、晋升申请交成果链接，中心负责人认定通过即改身份。小任务、两名考核人、联席表决不再走，相应的函数停用；以前的考核记录照看，
--       还没办结的旧申请不作废：中心负责人可以直接决定，本人也可以撤回。
--   五、不再要求 Intern 进入研究单元：满期未进单元的提醒、待办，连续两期阶段稿没有本人改动的提示都取消。
--   六、停用的职责：联席投票，秘书岗与联席有关的四项，以及依据已经不在的开题稿、RA 考核认定两项；在办的条目撤销，不记逾期。
--       毕业论文单元双周表从 2027-01-04 一期起不再下达。
-- 指南：已同步（成长主线、考核、签到、中心日常各节）

create function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0712：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0712：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;

-- ---------- 一、主线条目 ----------
alter table path_task add column if not exists retired_at date;
comment on column path_task.retired_at is '退役日期；退役的条目不再要求、不再认定，完成记录保留';
update path_task set retired_at = date '2026-12-23', seq = seq + 100 where retired_at is null and code not in ('ri-survey', 'ra-paper', 'rs-thesis');
update path_task set seq = 1, verify = 'director', edition = 54, detail = '上会讨论后交链接申请晋升，由中心负责人认定' where code = 'ri-survey';
update path_task set seq = 1, verify = 'director', edition = 54, title = '完整的研究论文一篇', detail = '理、据、体、用四问俱全。上会讨论后交链接申请晋升，由中心负责人认定。硕士研究生以此为学位论文' where code = 'ra-paper';
insert into path_task (code, rank, seq, title, detail, verify, ready, edition)
values ('rs-thesis', 'researcher', 1, '毕业论文一篇', '立场论文为第一章，主体是会议和期刊论文合计三篇。上会讨论后交链接申请晋升，由中心负责人认定', 'director', true, 54),
  ('st-position', 'rising_star', 1, '取得独立岗位', '交聘任文件的链接，由中心负责人认定', 'director', true, 54),
  ('st-grant', 'rising_star', 2, '以中心名义申请或联合申请，并获批一个项目', '国家级，交立项或批准文件；或 100 万元以上的横向，以签订的合同为准。由中心负责人认定', 'director', true, 54) on conflict (code) do nothing;

-- 论文篇数按成果登记自动数，只作毕业论文一项的进度，不代替认定
select pg_temp.fn_sub('path_auto(uuid,text)', '  elsif p_code = ''st-collab'' then', '  elsif p_code = ''rs-thesis'' then
    select count(*)::int into n from achievement a join achievement_author x on x.achievement_id = a.id and x.user_id = u where a.withdrawn_at is null;
    return query select n >= 3, format(''%s / 3'', least(n, 3));
  elsif p_code = ''st-collab'' then');
select pg_temp.fn_sub('path_latch(uuid)', 'and t.ready and', 'and t.ready and t.retired_at is null and');

create or replace view api.path_tracker as
select pr.id as person_id, pr.name as person_name, pr.user_id, coalesce(pr.user_id = app_uid(), false) as mine, pr.rank, rank_label(pr.rank) as rank_label,
  t.code, t.seq, t.title, t.detail, t.verify, path_verify_label(t.verify) as verify_label, t.edition,
  case when d.task_code is not null or (t.verify = 'auto' and a.done) then 'done' when t.verify = 'auto' and not t.ready then 'waiting' else 'open' end as status,
  case when t.ready then a.progress end as progress,
  d.done_on, d.note, (select name from app_user where id = d.confirmed_by) as confirmed_by_name,
  false as can_confirm                                                         -- 不再逐条确认，随晋升申请一并认定（0712）
from person pr join path_task t on t.rank = pr.rank and t.retired_at is null
left join path_done d on d.person_id = pr.id and d.task_code = t.code
left join lateral path_auto(pr.id, t.code) a on t.verify = 'auto' or t.code = 'rs-thesis'
where pr.status in ('active', 'offroll') and path_can_see(pr.id);

-- 退役条目以前的完成记录：只看，不改
create view api.path_history as
select d.person_id, pr.name as person_name, coalesce(pr.user_id = app_uid(), false) as mine, t.code, rank_label(t.rank) as rank_label, t.title, d.done_on, d.note,
  (select name from app_user where id = d.confirmed_by) as confirmed_by_name, t.retired_at
from path_done d join path_task t on t.code = d.task_code join person pr on pr.id = d.person_id
where t.retired_at is not null and path_can_see(d.person_id);

create or replace function confirm_path_task(p_person uuid, p_code text, p_done_on date default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception '主线成果不再逐条确认：本人交成果申请晋升，由中心负责人认定'; end $$;
create or replace function undo_path_task(p_person uuid, p_code text) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '主线的完成记录只保留、不再改动；身份认定有误的，由中心负责人在成长主线重新认定身份'; end $$;
create or replace function request_path_council(p_code text, p_link text default null, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
begin raise exception '主线任务不再经联席会议审核：交成果申请晋升，由中心负责人认定'; end $$;

create or replace function h_on_path_done(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare pr person; t path_task;
begin
  select * into pr from person where id = e.obj_id;
  if not found or pr.user_id is null then return; end if;
  select * into t from path_task where code = e.data->>'task';
  -- 只管本人当前这一级、没有退役的条目
  if t.retired_at is not null or t.rank is distinct from pr.rank or pr.status not in ('active', 'offroll') then return; end if;
  if (e.data->>'auto')::boolean then
    perform notify_sys(pr.user_id, format('主线成果已认定：「%s」按正则记录自动认定完成', t.title));
  end if;
end $$;

-- ---------- 二、讲座提问 ----------
create table lecture_question (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references attend_event(id) on delete cascade,
  user_id uuid not null references app_user(id),
  body text not null check (length(btrim(body)) between 1 and 500),
  recorded_by uuid not null references app_user(id),
  recorded_at timestamptz not null default now());
create index lecture_question_event on lecture_question (event_id);
create index lecture_question_user on lecture_question (user_id);
create trigger audit after insert or update or delete on lecture_question for each row execute function trg_audit();
select seal('lecture_question');

create function lecture_question_can(p_event uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from attend_event e where e.id = p_event and e.kind = 'lecture'
    and (app_role() = 'director' or has_perm('budget.evaluate') or e.recorded_by = app_uid() or app_uid() = any (coalesce(e.organizers, '{}'))))
$$;
create function add_lecture_question(p_event uuid, p_user uuid, p_body text) returns uuid language plpgsql security definer set search_path = public as $$
declare e attend_event; b text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  select * into e from attend_event where id = p_event;
  if not found or e.kind <> 'lecture' then raise exception '讲座不存在'; end if;
  if not lecture_question_can(p_event) then raise exception '讲座提问由主持、中心负责人或秘书岗记入' using errcode = '42501'; end if;
  if not exists (select 1 from app_user where id = p_user and active) then raise exception '请选择提问的人'; end if;
  if b = '' then raise exception '请写明问了什么'; end if;
  if length(b) > 500 then raise exception '提问不得超过 500 个字'; end if;
  insert into lecture_question (event_id, user_id, body, recorded_by) values (p_event, p_user, b, app_uid()) returning id into v_id;
  return v_id;
end $$;
create function remove_lecture_question(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare q lecture_question;
begin
  select * into q from lecture_question where id = p_id;
  if not found then raise exception '提问不存在'; end if;
  if not lecture_question_can(q.event_id) then raise exception '由讲座主持、中心负责人或秘书岗删除' using errcode = '42501'; end if;
  delete from lecture_question where id = p_id;
end $$;
create view api.lecture_question as
select q.id, q.event_id, e.held_on, e.title as event_title, q.user_id, (select name from app_user where id = q.user_id) as user_name, q.body,
  (select name from app_user where id = q.recorded_by) as recorded_by_name, q.recorded_at, lecture_question_can(q.event_id) as can_remove
from lecture_question q join attend_event e on e.id = q.event_id where app_role() is not null;
-- 可以记提问的讲座：近 12 周的
create view api.lecture_ask as
select e.id, e.held_on, e.title, lecture_question_can(e.id) as can_record, (select count(*)::int from lecture_question q where q.event_id = e.id) as questions
from attend_event e where app_role() is not null and e.kind = 'lecture' and e.held_on > app_today() - 84;

-- 研讨会的质疑：散会时讨论自动结束，组织者会后 7 天内仍可记入、可删
select pg_temp.fn_sub('add_query(uuid,text,text,uuid,uuid)', 'if x.status <> ''accepted'' then raise exception ''只有接收讨论、尚未结束的阶段稿可以记入质疑''; end if;',
  'if x.status <> ''accepted'' and not (x.status = ''closed'' and p_parent is null and x.closed_at > now() - interval ''7 days'') then raise exception ''只有接收讨论的阶段稿可以记入质疑；讨论结束后 7 天内可以补记''; end if;');
select pg_temp.fn_sub('remove_query(uuid)', 'if x.status <> ''accepted'' then raise exception ''讨论已结束，不能再删''; end if;',
  'if x.status <> ''accepted'' and not (x.status = ''closed'' and x.closed_at > now() - interval ''7 days'' and q.recorded_at > x.closed_at) then raise exception ''讨论已结束，不能再删''; end if;');
select pg_temp.view_sub('api.query', 'x.status = ''accepted''::text AS can_remove', '(x.status = ''accepted''::text OR x.status = ''closed''::text AND x.closed_at > (now() - ''7 days''::interval) AND q.recorded_at > x.closed_at) AS can_remove');

-- ---------- 三、平时要求 ----------
insert into path_param (key, value) values ('promote_periods', '3') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('promote_periods', '任务', '申请晋升看最近几期', 'number', 0, 12, true, '3', '申请晋升时，最近这么多期（已结束的）的平时要求须都做到；只用于申请，不下调身份、不停资源', 37)
on conflict (key) do nothing;
create function promote_periods() returns int language sql stable security definer set search_path = public as $$ select greatest(0, d_param_num('promote_periods', 3))::int $$;

-- 某人某一期的平时要求。空值：这一期没有开过这类会，或这一项对本人不适用，不计
create function path_routine(p_user uuid, p_period date) returns table (seminar_ok boolean, lecture_ok boolean, question_ok boolean, unit_ok boolean, done boolean)
language sql stable security definer set search_path = public as $$
  with ev as (select e.kind, bool_or(a.status = 'present') as went from attend_event e left join attend a on a.event_id = e.id and a.user_id = p_user
              where e.kind in ('seminar', 'lecture') and e.held_on between p_period and p_period + 13 group by e.kind),
  c as (select
    (select coalesce(went, false) from ev where kind = 'seminar') as s,
    (select coalesce(went, false) from ev where kind = 'lecture') as l,
    case when exists (select 1 from ev) then
      exists (select 1 from query q join snapshot_pitch x on x.id = q.pitch_id where q.raised_by = p_user and coalesce(x.target_period, q.period_start) = p_period)
      or exists (select 1 from lecture_question q join attend_event e on e.id = q.event_id where q.user_id = p_user and e.held_on between p_period and p_period + 13) end as q,
    case when user_rank(p_user) = 'assistant' then
      exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and not p.proposed and unit_period_ok(p.id, p_period)) end as u)
  select s, l, q, u, coalesce(s, true) and coalesce(l, true) and coalesce(q, true) and coalesce(u, true) from c
$$;

-- 申请晋升还差什么；空数组即可以申请
create function promote_missing(p_person uuid) returns text[] language plpgsql stable security definer set search_path = public as $$
declare pr person; r record; out_ text[] := '{}'; cur date := token_period(app_today());
begin
  select * into pr from person where id = p_person;
  if not found or pr.user_id is null then return array['人员档案尚未对应正则账号']; end if;
  for r in select d.p, c.* from (select cur - 14 * g as p from generate_series(1, promote_periods()) g) d cross join lateral path_routine(pr.user_id, d.p) c where not c.done order by d.p loop
    out_ := out_ || format('%s 一期：%s', to_char(r.p, 'YYYY-MM-DD'), concat_ws('、', case when r.seminar_ok is false then '研讨会' end, case when r.lecture_ok is false then '讲座' end,
      case when r.question_ok is false then '提问' end, case when r.unit_ok is false then '研究单元推进' end));
  end loop;
  for r in select t.title, a.progress from path_task t cross join lateral path_auto(pr.id, t.code) a
           where t.rank = pr.rank and t.retired_at is null and t.verify = 'auto' and not coalesce(a.done, false)
             and not exists (select 1 from path_done d where d.person_id = pr.id and d.task_code = t.code) order by t.seq loop
    out_ := out_ || format('%s：%s', r.title, r.progress);
  end loop;
  return out_;
end $$;

create view api.path_routine as
select pr.id as person_id, coalesce(pr.user_id = app_uid(), false) as mine, d.p as period_start, d.p + 13 as period_end, d.g = 0 as current, c.seminar_ok, c.lecture_ok, c.question_ok, c.unit_ok, c.done
from person pr cross join lateral (select token_period(app_today()) - 14 * g as p, g from generate_series(0, promote_periods()) g) d
cross join lateral path_routine(pr.user_id, d.p) c
where pr.status in ('active', 'offroll') and pr.user_id is not null and pr.rank in ('intern', 'assistant', 'researcher', 'rising_star') and path_can_see(pr.id);

-- ---------- 四、晋升申请 ----------
alter table assessment add column if not exists by_outcome boolean not null default false;
comment on column assessment.by_outcome is '按成果申请、由中心负责人认定的（0712 起）；false 为以前的考核';
create or replace function assess_label(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'ra' then 'Assistant 晋升' when 'researcher' then 'Researcher 晋升' when 'rising_star' then 'Rising Star 晋升' when 'pi' then 'PI 晋升' end
$$;
-- 晋升 PI 有两项，各交各的，都认定了才晋升；其余各级一项，task_code 为空
alter table assessment add column if not exists task_code text references path_task(code);
alter table assessment add column if not exists grant_type text check (grant_type in ('national', 'horizontal'));
alter table assessment add column if not exists grant_wan numeric check (grant_wan > 0);
alter table assessment add column if not exists grant_role text check (grant_role in ('lead', 'joint'));
comment on column assessment.grant_wan is '项目金额，万元；横向按合同额';
drop index assessment_open;
create unique index assessment_open on assessment (person_id, coalesce(task_code, '')) where status in ('applied', 'examining', 'recommended');
create function assess_label(p_kind text, p_task text) returns text language sql immutable as $$
  select case when p_task = 'st-position' then '独立岗位认定' else assess_label(p_kind) end
$$;

create view api.path_ready as
select pr.id as person_id, coalesce(pr.user_id = app_uid(), false) as mine, pr.rank, k.kind, assess_label(k.kind) as kind_label, promote_periods() as periods_need, m.missing,
  coalesce(pr.user_id = app_uid(), false) and m.missing = '{}' and o.id is null
    and not exists (select 1 from path_done d where d.person_id = pr.id and d.task_code = 'st-grant' and pr.rank = 'rising_star') as can_apply, o.id as open_id
from person pr
cross join lateral (select case pr.rank when 'intern' then 'ra' when 'assistant' then 'researcher' when 'researcher' then 'rising_star' when 'rising_star' then 'pi' end as kind) k
cross join lateral (select promote_missing(pr.id) as missing) m
left join lateral (select a.id from assessment a where a.person_id = pr.id and a.status in ('applied', 'examining', 'recommended') and a.task_code is distinct from 'st-position' limit 1) o on true
where pr.status in ('active', 'offroll') and k.kind is not null and path_can_see(pr.id);

create or replace function apply_assessment(p_kind text, p_link text default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr person; a uuid; lk text := nullif(btrim(coalesce(p_link, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); miss text[];
begin
  select * into pr from person where user_id = app_uid() and status in ('active', 'offroll') order by updated_at desc nulls last limit 1;
  if not found then raise exception '本人的人员档案尚未对应正则账号'; end if;
  if assess_label(p_kind) is null then raise exception '晋升的类别不对'; end if;
  if p_kind = 'pi' then raise exception '晋升 PI 有两项，分别提交：聘任文件，获批项目的文件'; end if;
  if pr.rank <> assess_from(p_kind) then raise exception '%由 % 申请', assess_label(p_kind), rank_label(assess_from(p_kind)); end if;
  miss := promote_missing(pr.id);
  if miss <> '{}' then raise exception '还不能申请，尚缺——%', array_to_string(miss, '；'); end if;
  if exists (select 1 from assessment where person_id = pr.id and kind = p_kind and status = 'failed' and period_start = token_period(app_today())) then
    raise exception '未通过的，可在下一期重新申请'; end if;
  if lk is null then raise exception '请附上%的链接', case p_kind when 'ra' then '综述' when 'researcher' then '研究论文' else '毕业论文' end; end if;
  if lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  insert into assessment (person_id, kind, period_start, link, note, by_outcome) values (pr.id, p_kind, token_period(app_today()), lk, nt, true) returning id into a;
  perform notify_directors(format('晋升申请：%s 申请 %s，成果已交，待认定', pr.name, assess_label(p_kind)));
  return a;
exception when unique_violation then raise exception '已有一项申请在办理中';
end $$;

-- Rising Star 的两项。独立岗位随时可交；获批的项目是晋升 PI 的申请，照看最近几期的平时要求。是不是以中心名义、是否获批，由中心负责人看材料认定
create function apply_star_item(p_task text, p_link text, p_note text, p_type text, p_wan numeric, p_role text) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr person; a uuid; lk text := nullif(btrim(coalesce(p_link, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); miss text[];
begin
  select * into pr from person where user_id = app_uid() and status in ('active', 'offroll') order by updated_at desc nulls last limit 1;
  if not found then raise exception '本人的人员档案尚未对应正则账号'; end if;
  if pr.rank <> 'rising_star' then raise exception '由 Rising Star 提交'; end if;
  if exists (select 1 from path_done where person_id = pr.id and task_code = p_task) then raise exception '这一项已经认定'; end if;
  if exists (select 1 from assessment where person_id = pr.id and task_code = p_task and status = 'failed' and period_start = token_period(app_today())) then
    raise exception '未通过的，可在下一期重新申请'; end if;
  if lk is null then raise exception '请附上%的链接', case when p_task = 'st-position' then '聘任文件' when p_type = 'horizontal' then '合同' else '立项或批准文件' end; end if;
  if lk !~ '^https?://' then raise exception '链接须以 http 开头'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  if p_task = 'st-grant' then
    if p_type is null or p_type not in ('national', 'horizontal') then raise exception '请选择项目类别：国家级或横向'; end if;
    if p_wan is null or p_wan <= 0 then raise exception '请填写项目金额（万元）'; end if;
    if p_role is null or p_role not in ('lead', 'joint') then raise exception '请选择牵头或联合'; end if;
    if p_type = 'horizontal' and p_wan < 100 then raise exception '不符合晋升条件：横向项目的合同额须在 100 万元以上，填写的是 % 万元', trim_scale(p_wan); end if;
    miss := promote_missing(pr.id);
    if miss <> '{}' then raise exception '还不能申请，尚缺——%', array_to_string(miss, '；'); end if;
  end if;
  insert into assessment (person_id, kind, period_start, link, note, by_outcome, task_code, grant_type, grant_wan, grant_role)
  values (pr.id, 'pi', token_period(app_today()), lk, nt, true, p_task, p_type, p_wan, p_role) returning id into a;
  perform notify_directors(format('晋升申请：%s 申请 %s，材料已交，待认定', pr.name, assess_label('pi', p_task)));
  return a;
exception when unique_violation then raise exception '这一项已有申请在办理中';
end $$;
create function apply_position(p_link text, p_note text default null) returns uuid language sql security definer set search_path = public as $$
  select apply_star_item('st-position', p_link, p_note, null, null, null) $$;
create function apply_grant(p_link text, p_type text, p_wan numeric, p_role text, p_note text default null) returns uuid language sql security definer set search_path = public as $$
  select apply_star_item('st-grant', p_link, p_note, p_type, p_wan, p_role) $$;

-- 旧的考核申请（by_outcome = false）没办结的，同样由中心负责人直接决定，不再等考核人和表决
create or replace function decide_assessment(p_id uuid, p_pass boolean, p_note text default null, p_mentor uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare a assessment; pr person; nt text := nullif(btrim(coalesce(p_note, '')), ''); m uuid; x uuid; what text; rest text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人认定' using errcode = '42501'; end if;
  if p_pass is null then raise exception '请选择是否通过'; end if;
  select * into a from assessment where id = p_id for update;
  if not found then raise exception '申请不存在'; end if;
  if a.status not in ('applied', 'examining', 'recommended') then raise exception '这项申请已办结'; end if;
  select * into pr from person where id = a.person_id for update;
  if p_pass and pr.rank <> assess_from(a.kind) then raise exception '%现为 %，不能办理 %', pr.name, rank_label(pr.rank), assess_label(a.kind); end if;
  for x in select id from motion where ref_kind = 'assessment' and ref_id = p_id and status in ('proposed', 'seconded') loop
    perform motion_withdraw(x, '晋升改由中心负责人认定');
  end loop;
  -- 晋升 PI 的两项：先记这一项；另一项还没认定的，身份不变
  if p_pass and a.task_code is not null then
    insert into path_done (person_id, task_code, done_on, note, confirmed_by)
    values (pr.id, a.task_code, app_today(), left('申请经中心负责人认定' || case when nt is null then '' else '：' || nt end, 300), app_uid()) on conflict do nothing;
    select string_agg(t.title, '、' order by t.seq) into rest from path_task t where t.rank = pr.rank and t.retired_at is null
      and not exists (select 1 from path_done d where d.person_id = pr.id and d.task_code = t.code);
    if rest is not null then
      update assessment set status = 'passed', decided_by = app_uid(), decided_at = now(), decision_note = nt where id = p_id;
      perform notify_user(pr.user_id, format('「%s」已认定。晋升 PI 还差：%s', (select title from path_task where code = a.task_code), rest));
      return;
    end if;
  end if;
  m := coalesce(p_mentor, case a.kind when 'ra' then first_mentor(pr.user_id) when 'researcher' then topic_mentor(pr.user_id) end);
  update assessment set status = case when p_pass then 'passed' else 'failed' end, decided_by = app_uid(), decided_at = now(), decision_note = nt,
    mentor_id = case when p_pass then m end where id = p_id;
  if p_pass then
    select string_agg(t.title, '、' order by t.seq) into what from path_task t where t.rank = pr.rank and t.retired_at is null;
    if a.by_outcome and a.task_code is null then
      insert into path_done (person_id, task_code, done_on, note, confirmed_by)
      select pr.id, t.code, app_today(), left('随晋升申请认定' || case when nt is null then '' else '：' || nt end, 300), app_uid()
      from path_task t where t.rank = pr.rank and t.retired_at is null and t.verify = 'director' on conflict do nothing;
    end if;
    perform promote(pr.id, assess_to(a.kind), case when a.by_outcome then format('%s，经中心负责人认定', what) else format('%s，由中心负责人决定', assess_label(a.kind)) end || case when nt is null then '' else '。' || nt end);
  else perform notify_user(pr.user_id, format('%s 未通过%s。可在下一期重新申请', assess_label(a.kind, a.task_code), case when nt is null then '' else '：' || nt end)); end if;
end $$;

create or replace function join_examiner(p_id uuid, p_no_conflict boolean) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '小任务和考核人已取消：晋升凭成果，由中心负责人认定'; end $$;
create or replace function set_small_task(p_id uuid, p_title text, p_detail text) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '小任务和考核人已取消：晋升凭成果，由中心负责人认定'; end $$;
create or replace function judge_small_task(p_id uuid, p_pass boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '小任务和考核人已取消：晋升凭成果，由中心负责人认定'; end $$;
create or replace function record_council_vote(p_id uuid, p_pass boolean, p_on date, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '晋升不再经联席会议表决，由中心负责人认定'; end $$;
create or replace function assessment_motion_sync(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin return; end $$;   -- 晋升申请不再列入联席会议
-- 正在表决的旧议题照常走完，但表决结果不再改动申请
create or replace function assessment_council_apply(p_id uuid, p_pass boolean, p_on date, p_note text) returns void language plpgsql security definer set search_path = public as $$
begin return; end $$;
-- 还没开始表决的旧议题（考核、主线任务审核）从议程撤下，不发消息；申请本身保留，由中心负责人决定
update motion set status = 'withdrawn', decided_at = now(), note = coalesce(note, '晋升改由中心负责人认定，不再经联席会议') where ref_kind in ('assessment', 'path') and status in ('proposed', 'seconded');

create or replace view api.assessment as
select a.id, a.person_id, pr.name as person_name, pr.user_id, coalesce(pr.user_id = app_uid(), false) as mine, a.kind, assess_label(a.kind, a.task_code) as kind_label, a.period_start, a.status, a.link, a.note,
  a.task_title, a.task_detail, a.task_due, a.council_on, a.council_note, (select name from app_user where id = a.mentor_id) as mentor_name, (select name from app_user where id = a.decided_by) as decided_by_name,
  a.decided_at, a.decision_note, a.applied_at,
  (select coalesce(jsonb_agg(jsonb_build_object('id', e.user_id, 'name', u.name, 'verdict', e.verdict, 'note', e.note) order by e.joined_at), '[]'::jsonb)
   from assessment_examiner e join app_user u on u.id = e.user_id where e.assessment_id = a.id) as examiners,
  exists (select 1 from assessment_examiner e where e.assessment_id = a.id and e.user_id = app_uid()) as examiner,
  false as can_join, false as can_vote,
  a.status in ('applied', 'examining', 'recommended') and app_role() = 'director' as can_decide,
  a.by_outcome,
  case when a.kind = 'rising_star' and a.by_outcome then (select x.progress from path_auto(a.person_id, 'rs-thesis') x) end as papers,   -- 论文篇数，供认定时参考
  a.task_code, a.grant_type, a.grant_wan, a.grant_role
from assessment a join person pr on pr.id = a.person_id
where app_role() is not null and (pr.user_id = app_uid() or path_can_see(pr.id) or user_rank_at_least(app_uid(), 'researcher') or has_perm('budget.evaluate'));

create or replace view todo_src_i_assess as
select d.id as user_id, 'i_assess_decide'::text as kind, 'assessment'::text as obj_kind, a.id as obj_id, format('晋升待认定：%s 申请 %s', p.name, assess_label(a.kind, a.task_code)) as title,
  '#/assessment/' || a.id as link, a.applied_at as since, null::date as due
from assessment a join person p on p.id = a.person_id join app_user d on d.active and d.role = 'director' and d.id is distinct from p.user_id
where a.status in ('applied', 'examining', 'recommended');
-- 小任务的到期提醒不再发
select pg_temp.fn_sub('i_tick()', 'where a.kind = ''ra'' and a.status = ''examining'' and', 'where false and a.kind = ''ra'' and a.status = ''examining'' and');

-- ---------- 五、不再要求进入研究单元 ----------
create or replace function join_tick() returns int language plpgsql security definer set search_path = public as $$
declare r record; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select t.* from term_review t where t.conclusion = 'improve' and t.status = 'done' and t.goals_met is null and t.goals_due <= app_today() loop
    insert into term_notice values (r.id, 'goals_due') on conflict do nothing;
    if not found then continue; end if;
    k := k + 1;
    perform notify_sys(x.user_id, format('改进目标到期：%s 的 %s 学期考核改进目标今天到期，请在「加入与考核」页记录是否达成', (select name from app_user where id = r.user_id), r.term))
    from term_reviewer x where x.review_id = r.id;
  end loop;
  return k;
end $$;
create or replace view todo_src_b_join_no_unit as
select null::uuid as user_id, null::text as kind, null::text as obj_kind, null::uuid as obj_id, null::text as title, null::text as link, null::timestamptz as since, null::date as due where false;
select pg_temp.view_sub('api.path_alert', '(pr.rank = ANY (ARRAY[''intern''::text, ''assistant''::text, ''researcher''::text]))', 'false');

-- ---------- 六、停用的职责 ----------
update director_task set active = false, updated_at = now()
where code in ('duty_vote', 'duty_sec_hold', 'duty_sec_minutes', 'duty_sec_progress', 'duty_sec_motion_move', 'duty_open', 'duty_ra_check') and active;
update director_task_item i set status = 'cancelled' from director_task t
where t.id = i.task_id and i.status = 'open' and t.code in ('duty_vote', 'duty_sec_hold', 'duty_sec_minutes', 'duty_sec_progress', 'duty_sec_motion_move', 'duty_open', 'duty_ra_check');
update rule_param_def set note = '已停用（2026-12-23 起），打开也不再下达'
where key in ('duty_vote_on', 'duty_sec_hold_on', 'duty_sec_minutes_on', 'duty_sec_progress_on', 'duty_sec_motion_move_on', 'duty_open_on', 'duty_ra_check_on');

alter table director_task add column if not exists ends_on date;
comment on column director_task.ends_on is '从这一天起不再下达；已下达的照常判定';
update director_task set ends_on = date '2027-01-04' where code = 'thesis_biweekly';
update director_task set detail = detail || '自 2027-01-04 一期起不再登记双周表，不再下达。' where code = 'thesis_biweekly' and detail not like '%不再登记双周表%';
select pg_temp.fn_sub('director_task_tick()', '(starts_on is null or starts_on <= app_today())', '(starts_on is null or starts_on <= app_today()) and (ends_on is null or ends_on > app_today())');

update director_task set detail = replace(detail, '周日讲座或训练课程上', '周日讲座上'), auto_src = replace(auto_src, '周日讲座、训练课程的报告人', '周日讲座的报告人') where code = 'duty_present';
update rule_param_def set note = replace(replace(note, '周日讲座、训练课程的报告人', '周日讲座的报告人'), '周日讲座或训练课程', '周日讲座') where key in ('duty_present_on', 'duty_present_min');

-- ---------- 权限 ----------
revoke all on lecture_question from public;
revoke all on function lecture_question_can(uuid), path_routine(uuid, date), promote_missing(uuid), promote_periods(), add_lecture_question(uuid, uuid, text), remove_lecture_question(uuid), assess_label(text, text), apply_star_item(text, text, text, text, numeric, text), apply_position(text, text), apply_grant(text, text, numeric, text, text) from public;
grant execute on function lecture_question_can(uuid), path_routine(uuid, date), promote_missing(uuid), promote_periods(), add_lecture_question(uuid, uuid, text), remove_lecture_question(uuid), assess_label(text, text), apply_position(text, text), apply_grant(text, text, numeric, text, text) to app_api;
grant select on api.path_history, api.path_routine, api.path_ready, api.lecture_question, api.lecture_ask to app_api;
