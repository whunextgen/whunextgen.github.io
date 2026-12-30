-- 0787 报告过的稿子还能改；投了稿的不误记未按期；研究单元申请可以带附件（成员反馈，2026-12-29）
--   一、报告过以后照样能交修改稿，下一场用新稿。阶段稿仍是每个研究单元每期一份，编号、次数、各项统计都不变。
--       已报告那一场当时的稿子留在 pitch_draft（链接、说明、提交人、有改动的成员、Aldine 版本、PDF），在报告以后第一次改稿时存下；
--       那一场的稿子、报告人、记质疑和发币都从这里读，之后再改也不动它。
--       正在开的会上用着的稿不能换：会收口以后（最晚次日零点）才能改。会上还翻不了（PDF 没导出成）的，可以原链接再保存一次重新导出。
--       发币：阶段稿每期一次、每份报告一次，换了人交修改稿也不重发。
--   二、未按期只看投没投：截止日当天之前投出、且是为这一次目标投的，不记。为这一次目标投的，指设定目标以后投的，或截止日前 30 天以内投的；
--       再早的旧稿不算。30 个名义币的条件不变（设定目标以后登记的才有），补设目标不会补发。以前误记的按同一规则撤掉，删除留在改动记录里。
--   三、研究单元申请可以带附件：PDF、PNG、JPG，每个不超过 20MB，至多 5 个，选填。看得到这份申请的人能看。
--       文件放在正则应用自己的文件夹里，不放「正则会议材料」（那里全员大群能翻）。退回重交时附件还在，可以增删。
--   函数以现行定义为底，只替换写明的几处，找不到原文就报错。可以重复执行。
-- 指南：已同步（web/src/guide.tsx、docs/manual/member.md、intern.md、unit-owner.md、director.md）

create or replace function pg_temp.fn_sub(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    if position(p_pairs[i][2] in d) > 0 then continue; end if;
    if position(p_pairs[i][1] in d) = 0 then raise exception '% 里找不到原文：%', p_fn, p_pairs[i][1]; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

-- ---------- 一、报告过的稿子 ----------
create table if not exists pitch_draft (
  pitch_id       uuid primary key references snapshot_pitch(id) on delete cascade,
  link           text not null,
  note           text,
  submitted_by   uuid not null references app_user(id),
  submitted_at   timestamptz not null,
  authors        uuid[] not null default '{}',
  aldine_project text,
  aldine_commit  text,
  pdf_token      text,          -- 当时没有存下 PDF 的为空
  pdf_source     text,
  kept_at        timestamptz not null default now()
);
create index if not exists pitch_draft_pdf on pitch_draft (pdf_token);
select seal('pitch_draft');
comment on table pitch_draft is '一份报告当时用的稿子：报告以后阶段稿又改了才有（0787）；没有的，阶段稿现在这一份就是当时的';

-- 一份报告的作者：有留存的按当时的，没有的按阶段稿现在的（以前按本人稿件交的，就是本人）
create or replace view pitch_author as
  select x.id as pitch_id, coalesce(s.person_id, a.user_id) as user_id from snapshot_pitch x join snapshot s on s.id = x.snapshot_id
    left join snapshot_author a on a.snapshot_id = s.id and s.person_id is null
  where coalesce(s.person_id, a.user_id) is not null and not exists (select 1 from pitch_draft d where d.pitch_id = x.id)
  union all
  select d.pitch_id, u from pitch_draft d cross join lateral unnest(d.authors) u;
revoke all on pitch_author from public;

-- 正在开的研讨会上用着这份稿：在这场的议程里（讨论过的也算），会还没收口
create or replace function snapshot_in_meeting(p_snapshot uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from snapshot_pitch x join attend_event e on e.kind = 'seminar' and e.seminar = x.seminar
    where x.snapshot_id = p_snapshot and x.status in ('accepted', 'closed') and e.started_at is not null and e.ended_at is null and e.held_on >= app_today() - 1
      and x.id in (select meeting_pitch_ids(e.id))) $$;
select expose('snapshot_in_meeting(uuid)');

-- 改稿以前：把报告过、还没留存的各场当时的稿子存下。返回这份阶段稿报告过没有
create or replace function pitch_draft_keep(p_snapshot uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin
  insert into pitch_draft (pitch_id, link, note, submitted_by, submitted_at, authors, aldine_project, aldine_commit, pdf_token, pdf_source)
  select x.id, s.link, s.note, s.submitted_by, s.submitted_at, coalesce((select array_agg(a.user_id order by a.user_id) from snapshot_author a where a.snapshot_id = s.id), '{}'),
         s.aldine_project, s.aldine_commit, case when j.status = 'done' then j.file_token end, j.source
  from snapshot_pitch x join snapshot s on s.id = x.snapshot_id left join snapshot_pdf j on j.snapshot_id = s.id
  where s.id = p_snapshot and (x.status = 'closed' or (x.status = 'accepted' and exists (select 1 from attend_event e where e.id = x.meeting_id and e.ended_at is not null)))
  on conflict (pitch_id) do nothing;
  return exists (select 1 from pitch_draft d join snapshot_pitch x on x.id = d.pitch_id where x.snapshot_id = p_snapshot);
end $$;
revoke all on function pitch_draft_keep(uuid) from public;

-- 报告当时的 PDF 还要用：换下来的文件里有它的，不挪走；这一份报告不再留存的，才挪
create or replace function pitch_draft_uses(p_token text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pitch_draft where pdf_token = p_token) $$;
revoke all on function pitch_draft_uses(text) from public;
create or replace function trg_pdf_retire_kept() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pitch_draft_uses(new.file_token) then return null; end if;
  return new;
end $$;
create or replace trigger pdf_retire_kept before insert on snapshot_pdf_retire for each row execute function trg_pdf_retire_kept();
create or replace function trg_pitch_draft_gone() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.pdf_token is not null and not exists (select 1 from snapshot_pdf j where j.file_token = old.pdf_token) then
    insert into snapshot_pdf_retire (file_token) values (old.pdf_token) on conflict do nothing;
  end if;
  return null;
end $$;
create or replace trigger pitch_draft_gone after delete on pitch_draft for each row execute function trg_pitch_draft_gone();
select pg_temp.fn_sub('save_aldine_snapshot(uuid, text, text, text, bigint, text, uuid[])', array[['case when o is distinct from p_file then o end', 'case when o is distinct from p_file and not pitch_draft_uses(o) then o end']]);
select pg_temp.fn_sub('aldine_snapshot_pdf(uuid, text, text, text)', array[['case when o is distinct from p_file then o end', 'case when o is distinct from p_file and not pitch_draft_uses(o) then o end']]);
select pg_temp.fn_sub('snapshot_pdf_save(uuid, text, text, text, text, text, text, boolean)', array[['case when p_file is not null and old is distinct from p_file then old end', 'case when p_file is not null and old is distinct from p_file and not pitch_draft_uses(old) then old end']]);
select pg_temp.fn_sub('drive_retired_take()', array[['and not exists (select 1 from pitch_material m where m.file_token = d.file_token)',
  E'and not exists (select 1 from pitch_material m where m.file_token = d.file_token)\n      and not pitch_draft_uses(d.file_token)']]);

-- 交阶段稿：报告过的不再锁住，先留存当时的稿子；正在开的会上用着的不能换。其余同 0296
create or replace function save_snapshot(p_project uuid, p_link text, p_note text default null, p_authors uuid[] default null, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $function$
declare p project; per date := token_period(app_today()); s snapshot; a uuid; lk text := btrim(coalesce(p_link, '')); nt text := nullif(btrim(coalesce(p_note, '')), ''); told boolean := false;
begin
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '阶段稿只由已成立的研究单元提交'; end if;
  if not (p.owner_id = app_uid() or is_on_project(p_project)) then raise exception '只有研究单元的负责人和名单里的人可以提交阶段稿' using errcode = '42501'; end if;
  if lk !~ '^https?://' then raise exception '请填写稿件的链接'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  foreach a in array coalesce(p_authors, array[app_uid()]) loop
    if not (is_on_project(p_project, a) or p.owner_id = a) then raise exception '有改动的人须在研究单元的名单里'; end if;
  end loop;
  select * into s from snapshot where project_id = p_project and period_start = per for update;
  if found then
    if snapshot_in_meeting(s.id) and (s.link <> lk or exists (select 1 from snapshot_pdf j where j.snapshot_id = s.id and j.status = 'done')) then raise exception '这份阶段稿正在研讨会上用，会后再改（最晚次日零点以后）'; end if;
    told := pitch_draft_keep(s.id);
    update snapshot set link = lk, note = nt, submitted_by = app_uid(), submitted_at = now(), aldine_project = null, aldine_commit = null where id = s.id;
    delete from snapshot_author where snapshot_id = s.id;
  else
    insert into snapshot (project_id, period_start, seq, link, note, submitted_by)
    values (p_project, per, coalesce((select max(seq) from snapshot where project_id = p_project), 0) + 1, lk, nt, app_uid()) returning * into s;
  end if;
  insert into snapshot_author (snapshot_id, user_id) select s.id, x from unnest(coalesce(p_authors, array[app_uid()])) x on conflict do nothing;
  if told then
    -- 报告过的那一份里有改动的成员，这一期仍算有改动
    insert into snapshot_author (snapshot_id, user_id) select distinct s.id, u from pitch_draft d join snapshot_pitch x on x.id = d.pitch_id cross join lateral unnest(d.authors) u where x.snapshot_id = s.id on conflict do nothing;
    -- 飞书文档链接没换、内容改了：重新导出，下一场翻的才是新稿
    if feishu_exportable(lk) then
      update snapshot_pdf set status = 'queued', ticket = null, doc_token = null, doc_type = null, tries = 0, error = null, perm_denied = false, updated_at = now() where snapshot_id = s.id and status <> 'queued';
    end if;
  end if;
  perform snapshot_pdf_attach(s.id, p_pdf);
  return s.id;
end $function$;
select pg_temp.fn_sub('aldine_snapshot_meta(uuid)', array[['if found and exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status = ''closed'') then raise exception ''本期阶段稿已在研讨会上讨论完毕，不能再改''; end if;',
  'if found and snapshot_in_meeting(s.id) then raise exception ''这份阶段稿正在研讨会上用，会后再改（最晚次日零点以后）''; end if;']]);

-- 办结的报告挂到另一场：在那一场用现在的稿子
select pg_temp.fn_sub('pitch_to_meeting(uuid, uuid, text)', array[['  update snapshot_pitch set status = ''accepted'', closed_by = null',
  E'  if x.meeting_id is distinct from e.id then delete from pitch_draft where pitch_id = x.id; end if;\n  update snapshot_pitch set status = ''accepted'', closed_by = null']]);

-- 稿子的 PDF：编号可以是阶段稿，也可以是一份报告（取报告当时的）
create or replace function snapshot_pdf_file(p_snapshot uuid) returns text language plpgsql security definer set search_path = public as $$
declare d pitch_draft;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into d from pitch_draft where pitch_id = p_snapshot;
  if found then return d.pdf_token; end if;
  return (select file_token from snapshot_pdf where snapshot_id = coalesce((select x.snapshot_id from snapshot_pitch x where x.id = p_snapshot), p_snapshot) and status = 'done');
end $$;

-- 报告人、记质疑、徽章：按报告当时的作者
select pg_temp.fn_sub('meeting_agenda(uuid)', array[['from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id)', 'from pitch_author a join app_user u on u.id = a.user_id where a.pitch_id = x.id)'],
  ['''snapshot_id'', s.id, ''unit_code''', '''snapshot_id'', s.id, ''version_at'', coalesce((select d.submitted_at from pitch_draft d where d.pitch_id = x.id), s.submitted_at), ''unit_code''']]);
select pg_temp.fn_sub('transcript_extract_todo()', array[['from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id)', 'from pitch_author a join app_user u on u.id = a.user_id where a.pitch_id = x.id)']]);
select pg_temp.fn_sub('transcript_drafts_save(uuid, jsonb, text)', array[['from snapshot_pitch x join snapshot_author a on a.snapshot_id = x.snapshot_id where x.id = pid and a.user_id = who)', 'from pitch_author a where a.pitch_id = pid and a.user_id = who)']]);
select pg_temp.fn_sub('badge_events(uuid)', array[[E'from snapshot_pitch x join snapshot s on s.id = x.snapshot_id left join snapshot_author a on a.snapshot_id = s.id and s.person_id is null\n    where x.status = ''closed'' and coalesce(s.person_id, a.user_id) = p_user)',
  E'from snapshot_pitch x join pitch_author a on a.pitch_id = x.id\n    where x.status = ''closed'' and a.user_id = p_user)']]);
select pg_temp.fn_sub('seminar_reporter(uuid)', array[['select distinct coalesce(s.person_id, a.user_id)', 'select distinct a.user_id'],
  ['from snapshot_pitch x join snapshot s on s.id = x.snapshot_id left join snapshot_author a on a.snapshot_id = s.id and s.person_id is null', 'from snapshot_pitch x join pitch_author a on a.pitch_id = x.id'],
  ['and coalesce(s.person_id, a.user_id) is not null', 'and a.user_id is not null']]);

-- 发币：报告的币给当时提交稿子的人；同一份报告、同一期阶段稿已经发过的，换了人交修改稿不再发；连续交稿也认报告过的那一份
select pg_temp.fn_sub('coin_task_tick()', array[
  ['perform coin_task_give(s.submitted_by, p.format, p.id::text,', 'perform coin_task_give(coalesce(d.submitted_by, s.submitted_by), p.format, p.id::text,'],
  ['from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = ''closed'' and not p.backfilled and p.format is not null and p.closed_at >= since;',
   E'from snapshot_pitch p join snapshot s on s.id = p.snapshot_id and not exists (select 1 from coin_task_award w where w.code in (''oral'', ''poster'') and w.source_key = p.id::text)\n    left join pitch_draft d on d.pitch_id = p.id where p.status = ''closed'' and not p.backfilled and p.format is not null and p.closed_at >= since;'],
  ['coin_rule_amt(''snapshot'', 10)) from snapshot s where s.submitted_at >= since;',
   E'coin_rule_amt(''snapshot'', 10)) from snapshot s where s.submitted_at >= since\n    and not exists (select 1 from coin_task_award w where w.code = ''snapshot'' and w.source_key = s.project_id || '':'' || s.period_start);'],
  ['idx from snapshot where submitted_at >= since group by 1 loop',
   E'idx from (select submitted_by, period_start from snapshot where submitted_at >= since\n             union select d.submitted_by, s.period_start from pitch_draft d join snapshot_pitch p on p.id = d.pitch_id join snapshot s on s.id = p.snapshot_id where d.submitted_at >= since) z group by 1 loop']]);

-- 视图末尾加列：正在会上用、PDF 已经能翻（不能改稿）；一份报告当时的稿子（阶段稿后来又改了才有），链接也按当时的
create or replace view api.snapshot as
select s.id, s.project_id, p.code as project_code, p.name as project_name, p.owner_id, (select name from app_user where id = p.owner_id) as owner_name,
  s.period_start, s.seq, s.link, s.note, (select name from app_user where id = s.submitted_by) as submitted_by_name, s.submitted_at,
  (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'name', u.name) order by u.name), '[]'::jsonb) from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id) as authors,
  (s.period_start = token_period(app_today()) and case when s.person_id is not null then s.person_id = app_uid() else p.owner_id = app_uid() or is_on_project(p.id) end) as can_edit,
  s.person_id, (select name from app_user where id = s.person_id) as person_name, s.title, s.aldine_project, s.aldine_commit,
  case when s.period_start = token_period(app_today()) then snapshot_in_meeting(s.id) and exists (select 1 from snapshot_pdf j where j.snapshot_id = s.id and j.status = 'done') else false end as in_meeting
from snapshot s join project p on p.id = s.project_id where app_role() is not null;

create or replace view api.snapshot_pitch as
select x.id, x.snapshot_id, s.project_id, p.code as project_code, p.name as project_name, s.seq, s.period_start, coalesce(d.link, s.link) as link, x.seminar, sm.name as seminar_name, x.status, x.note,
  (select name from app_user where id = x.decided_by) as decided_by_name, x.decided_at, x.closed_at, is_organizer(x.seminar) as can_run,
  (select count(*)::int from query q where q.pitch_id = x.id and q.status <> 'again') as new_queries,
  (select count(*)::int from query q where q.pitch_id = x.id and q.status = 'again') as again_queries,
  (select count(*)::int from query q where q.resolved_pitch = x.id) as resolved,
  s.person_id, (select name from app_user where id = s.person_id) as person_name, s.title, x.format, x.minutes, x.card_round,
  (select count(*)::int from query_draft k where k.pitch_id = x.id and k.status = 'pending' and is_organizer(x.seminar)) as pending_drafts,
  (select count(distinct k.author_id)::int from query_draft k where k.pitch_id = x.id and k.source = 'card') as card_authors,
  x.target_period, coalesce(x.target_period, s.period_start) as meet_period,
  coalesce((select e.held_on from attend_event e where e.id = x.meeting_id), (select m.held_on from meeting_session m where m.id = x.session_id)) as session_on,
  case when d.pitch_id is not null then jsonb_build_object('link', d.link, 'note', d.note, 'submitted_at', d.submitted_at, 'submitted_by_name', (select name from app_user where id = d.submitted_by),
    'authors', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by u.name), '[]'::jsonb) from app_user u where u.id = any (d.authors)),
    'aldine_project', d.aldine_project, 'aldine_commit', d.aldine_commit, 'pdf', d.pdf_token is not null, 'pdf_source', d.pdf_source) end as kept
from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id join seminar sm on sm.code = x.seminar left join pitch_draft d on d.pitch_id = x.id
where app_role() is not null;

-- ---------- 二、投了稿的不记未按期 ----------
-- 投出那天：有投稿日的按投稿日，没有的按登记那天（北京时间）
create or replace function unit_due_met(p_unit uuid, p_due date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from submission s join project p on p.id = s.project_id
    cross join lateral (select coalesce(s.submitted_on, (s.imported_at at time zone 'Asia/Shanghai')::date) as day) z
    where s.project_id = p_unit and s.relation = 'self' and z.day <= p_due
      and (z.day > p_due - 30 or (p.target_due = p_due and z.day >= (p.target_set_at at time zone 'Asia/Shanghai')::date))) $$;
select expose('unit_due_met(uuid, date)');
comment on function unit_due_met(uuid, date) is '截止日当天之前投出、且是为这一次目标投的（设定目标以后投的，或截止日前 30 天以内投的）：不记未按期（0787）。与发币无关';

select pg_temp.fn_sub('unit_task_sweep(uuid)', array[[E'if unit_ontime_sub(r.id) is null and r.target_due < app_today() then',
  E'if unit_due_met(r.id, r.target_due) then\n        delete from unit_task_miss where project_id = r.id and code = ''ontime'' and ref = r.target_due::text;   -- 后来补登了投稿的，撤掉\n      elsif unit_ontime_sub(r.id) is null and r.target_due < app_today() then']]);

create or replace view api.unit_task as
  with u as (
    select p.*, (p.owner_id = app_uid()) as is_owner, token_period(app_today()) as per from project p
    where app_uid() is not null and p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
      and (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null))
  )
  select u.id as project_id, u.is_owner, x.code, x.label, x.done, x.missed, x.due, x.coins, x.link, x.sort, u.target_venue, u.target_due
  from u cross join lateral (select u.target_due is not null and (unit_ontime_sub(u.id) is not null or unit_due_met(u.id, u.target_due)) as met) z cross join lateral (values
    ('aldine', '绑定 Aldine 项目', u.aldine_project_id is not null, false, null::date, coin_rule_amt('unit_aldine', 10), '#/unit/' || u.id, 1),
    ('target', '设定投稿目标', u.target_venue is not null and u.target_due is not null, false, null::date, coin_rule_amt('unit_target', 6), '#/unit/' || u.id, 2),
    ('ontime', '按期投稿', z.met, u.target_due is not null and u.target_due < app_today() and not z.met, u.target_due, coin_rule_amt('unit_ontime', 30), '#/unit/' || u.id || '/outcome', 4)
  ) x(code, label, done, missed, due, coins, link, sort)
  where x.code <> 'ontime' or u.target_due is not null;

create or replace view todo_src_u_unit_task as
with u as (
  select p.id, p.name, p.owner_id, p.aldine_project_id, p.target_venue, p.target_due, coalesce(p.checked_at, p.created_at) as since
  from project p join app_user au on au.id = p.owner_id and au.active
  where p.layer = 'paper' and p.active and not p.proposed and coalesce(p.unit_status, 'active') = 'active'
)
select u.owner_id as user_id, 'unit_task_aldine'::text as kind, 'unit'::text as obj_kind, u.id as obj_id,
       format('研究单元「%s」绑定 Aldine 项目：阶段稿、录用稿从这个项目交', u.name) as title, '#/unit/' || u.id as link, u.since, null::date as due
from u where u.aldine_project_id is null
union all
select u.owner_id, 'unit_task_target', 'unit', u.id,
       format('研究单元「%s」设定投稿目标：目标会议和投稿截止日', u.name), '#/unit/' || u.id, u.since, null::date
from u where u.target_venue is null or u.target_due is null
union all
select u.owner_id, 'unit_task_ontime', 'unit', u.id,
       format('研究单元「%s」按期投稿：%s，%s 前登记投稿', u.name, u.target_venue, to_char(u.target_due, 'YYYY-MM-DD')), '#/unit/' || u.id || '/outcome', u.since, u.target_due
from u where u.target_venue is not null and u.target_due is not null and u.target_due >= app_today() and unit_ontime_sub(u.id) is null and not unit_due_met(u.id, u.target_due);

-- 记一次、撤一次都留在改动记录里
create or replace trigger audit after insert or update or delete on unit_task_miss for each row execute function trg_audit();
delete from unit_task_miss where code = 'ontime' and case when ref ~ '^\d{4}-\d{2}-\d{2}$' then unit_due_met(project_id, ref::date) else false end;

-- ---------- 三、研究单元申请的附件 ----------
create table if not exists unit_apply_file (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid references project(id) on delete cascade,     -- 空的：传上来了，还没随申请提交
  user_id     uuid not null references app_user(id),
  file_token  text not null unique check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  name        text not null check (length(name) between 1 and 200),
  kind        text not null check (kind in ('pdf', 'png', 'jpg')),
  size        bigint not null check (size > 0 and size <= 20971520),
  uploaded_at timestamptz not null default now()
);
create index if not exists unit_apply_file_unit on unit_apply_file (unit_id);
create table if not exists unit_file_trash (file_token text primary key, at timestamptz not null default now());
select seal('unit_apply_file', 'unit_file_trash');

create or replace function trg_unit_file_gone() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into unit_file_trash (file_token) values (old.file_token) on conflict do nothing;
  return null;
end $$;
create or replace trigger unit_file_gone after delete on unit_apply_file for each row execute function trg_unit_file_gone();

-- 上传：接口层先问能不能传，存好以后记一条；提交申请时带上编号
create or replace function unit_file_can() returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return (select count(*) from unit_apply_file where user_id = app_uid() and unit_id is null and uploaded_at > now() - interval '1 day') < 20;
end $$;
create or replace function unit_file_save(p_token text, p_name text, p_kind text, p_size bigint) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not unit_file_can() then raise exception '传了太多还没提交的附件，请先提交申请，或明天再传'; end if;
  if coalesce(p_kind, '') not in ('pdf', 'png', 'jpg') then raise exception '附件只收 PDF、PNG、JPG'; end if;
  if p_size is null or p_size <= 0 or p_size > 20971520 then raise exception '附件每个不超过 20MB'; end if;
  insert into unit_apply_file (user_id, file_token, name, kind, size) values (app_uid(), p_token, coalesce(nullif(left(btrim(coalesce(p_name, '')), 200), ''), '附件.' || p_kind), p_kind, p_size) returning id into v;
  return v;
end $$;
-- 看：自己刚传的，和看得到这份申请的（api.unit_apply 同一口径）
create or replace function unit_file_get(p_id uuid) returns table (file_token text, name text, kind text) language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select f.file_token, f.name, f.kind from unit_apply_file f
    where f.id = p_id and ((f.unit_id is null and f.user_id = app_uid()) or exists (select 1 from api.unit_apply v where v.id = f.unit_id));
end $$;
-- 不要的文件，接口层取走删掉；传了一天还没随申请提交的一并删
create or replace function unit_file_trash_take() returns table (file_token text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from unit_apply_file f where f.unit_id is null and f.uploaded_at < now() - interval '1 day';
  return query with t as (
    delete from unit_file_trash r where r.file_token in (select k.file_token from unit_file_trash k order by k.at limit 20 for update skip locked) returning r.file_token)
  select t.file_token from t;
end $$;
select expose('unit_file_can()', 'unit_file_save(text, text, text, bigint)', 'unit_file_get(uuid)', 'unit_file_trash_take()');

-- 一份申请的附件就是这几个：不在里面的去掉。p_files 为编号，逗号隔开；'none' 为一个也不要；空着不动
create or replace function unit_files_set(p_unit uuid, p_files text) returns void language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if nullif(btrim(coalesce(p_files, '')), '') is null then return; end if;
  if not exists (select 1 from project where id = p_unit and owner_id = app_uid() and proposed) then raise exception '附件只能由申请人在决定以前增删' using errcode = '42501'; end if;
  if btrim(p_files) = 'none' then ids := '{}';
  else
    begin
      ids := array(select distinct x from unnest(string_to_array(replace(p_files, ' ', ''), ',')::uuid[]) x);
    exception when invalid_text_representation then raise exception '附件编号有误'; end;
  end if;
  if cardinality(ids) > 5 then raise exception '附件至多 5 个'; end if;
  if exists (select 1 from unnest(ids) i where not exists (select 1 from unit_apply_file f where f.id = i and (f.unit_id = p_unit or (f.unit_id is null and f.user_id = app_uid())))) then
    raise exception '附件已经失效，请重新上传'; end if;
  delete from unit_apply_file where unit_id = p_unit and id <> all (ids);
  update unit_apply_file set unit_id = p_unit where id = any (ids) and unit_id is null;
end $$;
revoke all on function unit_files_set(uuid, text) from public;

-- 申请、重交带附件：办法全在原来的函数里，这里只多带附件，一起成或一起不成
create or replace function propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text, p_files text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  v := propose_unit(p_id, p_parent, p_name, p_meeting_on, p_minutes_on, p_note, p_members);
  perform unit_files_set(v, p_files);
  return v;
end $$;
create or replace function propose_thesis_unit(p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text, p_files text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  v := propose_thesis_unit(p_parent, p_name, p_meeting_on, p_minutes_on, p_note, p_members);
  perform unit_files_set(v, p_files);
  return v;
end $$;
select expose('propose_unit(uuid, uuid, text, date, date, text, text, text)', 'propose_thesis_unit(uuid, text, date, date, text, text, text)');

-- 附件放在正则应用自己的文件夹（不在全员大群能翻的「正则会议材料」下面）
select pg_temp.fn_sub('drive_folder_claim(text, text)', array[['^drive_(root|replaced|check|', '^drive_(root|replaced|check|unit_apply|']]);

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
  unit_apply_returns(p.id) as returns,
  (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'kind', f.kind, 'size', f.size) order by f.uploaded_at, f.id), '[]'::jsonb) from unit_apply_file f where f.unit_id = p.id) as files
from project p join project pp on pp.id = p.parent_id
where p.applied_at is not null and p.layer = 'paper' and p.active and app_role() is not null
  and (not p.proposed or p.owner_id = app_uid() or has_perm('budget.evaluate') or has_perm('budget.setup') or can_manage_project(pp.id) or has_perm('budget.project', pp.id));
