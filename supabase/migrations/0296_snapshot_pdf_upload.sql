-- 阶段稿不是飞书文档的（例如 Overleaf），作者上传本期的 PDF（0296）。
--   一、链接是可导出的飞书文档（新版文档、旧版文档、知识库页面，与接口层 parseFeishuDoc 同一判断）的，照旧由正则导出 PDF，流程不变；
--       不是的，提交或更新阶段稿时须带上本期上传的 PDF，没有不能提交。原链接照样保存，「打开稿件」仍跳转原链接。
--   二、上传：接口层收下 PDF（不超过 50MB，与报告材料一致），存进飞书云空间本期的文件夹（与导出的 PDF 同一处、同样起名），
--       先记一条待用的上传（snapshot_upload），交阶段稿时用上，记进 snapshot_pdf（source = 'upload'，状态直接为 done）。
--       之后现场幻灯、阶段稿页下载都取这份，权限与导出的一致（登录的成员）。本期已经上传过的，更新阶段稿时可以不再传；再传即替换。
--       换下来的文件、上传了一天还没用上的，排进 snapshot_pdf_retire，由定时任务挪到「已替换」。
--   三、每期提醒：阶段稿不是飞书文档的，作者到本期截止前约 24 小时（本期最早一场研讨会的报告截止，没有的按本期最后一天结束；与征稿提醒同一节奏）
--       还没有上传本期 PDF 的，私信提醒一次；已上传的不提醒。
--   四、与从 Aldine 提交（0293、0294）并存：Aldine 的阶段稿提交时已存下编出的 PDF，不用上传、也不提醒；
--       贴链接的 save_snapshot、save_personal_snapshot 照 0293、0294 改回贴链接时清掉 Aldine 项目和版本号；导出队列照旧跳过 Aldine 的。

-- ---------- 判断：可导出的飞书文档（与 worker 的 parseFeishuDoc 一致） ----------
create function feishu_exportable(p_link text) returns boolean language sql immutable as $$
  select coalesce(substring(coalesce(p_link, '') from '/(docx|docs|doc|wiki|sheets|base|mindnotes|file|slides)/[A-Za-z0-9]{8,}') in ('docx','docs','doc','wiki'), false)
$$;
grant execute on function feishu_exportable(text) to app_api;

-- ---------- 记录 ----------
alter table snapshot_pdf add column source text not null default 'export' check (source in ('export','upload')),
  add column uploaded_by uuid references app_user(id),
  add column uploaded_at timestamptz;

-- 待用的上传：传给哪个研究单元（本人稿件为课题）、哪一期；交阶段稿时用上（used_at）
create table snapshot_upload (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references app_user(id),
  project_id   uuid not null references project(id),
  period_start date not null,
  file_token   text not null check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  name         text not null check (length(name) between 1 and 200),
  size         bigint not null check (size > 0 and size <= 52428800),
  uploaded_at  timestamptz not null default now(),
  used_at      timestamptz
);
-- 换下来、待挪到「已替换」的文件
create table snapshot_pdf_retire (
  file_token text primary key check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  at         timestamptz not null default now()
);
-- 每期提醒记一笔，每人每期一次
create table snapshot_pdf_remind (
  user_id      uuid not null references app_user(id),
  period_start date not null,
  sent_at      timestamptz not null default now(),
  primary key (user_id, period_start)
);
select seal('snapshot_upload', 'snapshot_pdf_retire', 'snapshot_pdf_remind');

-- ---------- 上传 ----------
-- 上传前：能不能传、文件怎么起名（研究单元或本人、题目、第几次阶段稿）、放进哪一期的文件夹。规则与交阶段稿相同：
-- 研究单元的由负责人和名单里的人传；本人稿件挂在已立项的课题之下，本人传
create function snapshot_upload_meta(p_project uuid, p_title text default null) returns table (can_upload boolean, label text, title text, seq int, period_start date)
language plpgsql stable security definer set search_path = public as $$
declare p project; per date := token_period(app_today()); u uuid := app_uid();
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project;
  if not found then raise exception '研究单元或课题不存在'; end if;
  if p.layer = 'paper' then
    return query select (p.active and not p.proposed and (p.owner_id = u or is_on_project(p.id))), p.name, null::text,
      coalesce((select s.seq from snapshot s where s.project_id = p.id and s.period_start = per),
               coalesce((select max(s.seq) from snapshot s where s.project_id = p.id), 0) + 1), per;
  else
    return query select (p.kind <> 'public' and p.active and not p.proposed), (select a.name from app_user a where a.id = u), coalesce(nullif(btrim(coalesce(p_title, '')), ''), '稿件'),
      coalesce((select s.seq from snapshot s where s.project_id = p.id and s.person_id = u and s.period_start = per),
               coalesce((select max(s.seq) from snapshot s where s.project_id = p.id and s.person_id = u), 0) + 1), per;
  end if;
end $$;

-- 上传后：接口层记下存进云空间的文件，返回编号，交阶段稿时带上
create function snapshot_upload_save(p_project uuid, p_token text, p_name text, p_size bigint) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not coalesce((select m.can_upload from snapshot_upload_meta(p_project) m), false) then
    raise exception '研究单元的阶段稿由负责人和名单里的人上传，本人稿件挂在已立项的课题之下' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  if p_size is null or p_size <= 0 or p_size > 52428800 then raise exception 'PDF 不超过 50MB'; end if;
  insert into snapshot_upload (user_id, project_id, period_start, file_token, name, size)
  values (app_uid(), p_project, token_period(app_today()), p_token, coalesce(nullif(left(btrim(coalesce(p_name, '')), 200), ''), '稿件.pdf'), p_size) returning id into v;
  return v;
end $$;

-- 交阶段稿时（保存以后）调用：不是飞书文档的须有本期的 PDF；带了上传的记进 snapshot_pdf，换下来的文件排去挪走
create function snapshot_pdf_attach(p_snapshot uuid, p_pdf uuid) returns void language plpgsql security definer set search_path = public as $$
declare s snapshot; u snapshot_upload; old text;
begin
  select * into s from snapshot where id = p_snapshot;
  -- 从 Aldine 交的：PDF 由 save_aldine_snapshot、aldine_snapshot_pdf 随后存入，不用上传
  if aldine_link_project(s.link) is not null then
    if p_pdf is not null then raise exception '从 Aldine 交的阶段稿已有编出的 PDF，不用上传'; end if;
    return;
  end if;
  if feishu_exportable(s.link) then
    if p_pdf is not null then raise exception '飞书文档由正则自动导出 PDF，不用上传'; end if;
    return;
  end if;
  if p_pdf is null then
    if exists (select 1 from snapshot_pdf j where j.snapshot_id = s.id and j.source = 'upload' and j.status = 'done') then return; end if;
    raise exception '稿件链接不是飞书文档，请上传本期的 PDF（Overleaf 的稿件：在 Overleaf 项目页点 Download PDF，下载后上传）';
  end if;
  select * into u from snapshot_upload where id = p_pdf for update;
  if not found or u.user_id is distinct from app_uid() then raise exception '上传的 PDF 不对，请重新上传'; end if;
  if u.used_at is not null then raise exception '这份 PDF 已经用过了，请重新上传'; end if;
  if u.project_id <> s.project_id or u.period_start <> s.period_start then raise exception '上传的 PDF 不是这份阶段稿本期的，请重新上传'; end if;
  select file_token into old from snapshot_pdf where snapshot_id = s.id;
  insert into snapshot_pdf (snapshot_id, link, status, file_token, source, uploaded_by, uploaded_at) values (s.id, s.link, 'done', u.file_token, 'upload', app_uid(), now())
  on conflict (snapshot_id) do update set link = excluded.link, status = 'done', file_token = excluded.file_token, source = 'upload', ticket = null, doc_token = null, doc_type = null,
    tries = 0, error = null, perm_denied = false, uploaded_by = excluded.uploaded_by, uploaded_at = excluded.uploaded_at, updated_at = now();
  update snapshot_upload set used_at = now() where id = u.id;
  if old is not null and old <> u.file_token then insert into snapshot_pdf_retire (file_token) values (old) on conflict do nothing; end if;
end $$;
revoke all on function snapshot_pdf_attach(uuid, uuid) from public;

-- 交快照、改链接时排导出：只排可导出的飞书文档；不是的不导出，上传的 PDF 跟着记下新链接（交阶段稿时另查有没有 PDF）。
-- 从上传的改回飞书文档的，重新排导出，导出成了换下上传的文件
create or replace function trg_snapshot_pdf() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Aldine 的阶段稿：PDF 由提交时直接存入（0293）；原是上传的，改记为不是上传的（换下的文件由 Aldine 那边返回 old 挪走）
  if aldine_link_project(new.link) is not null then
    update snapshot_pdf set source = 'export', uploaded_by = null, uploaded_at = null where snapshot_id = new.id and source = 'upload';
    return null;
  end if;
  if not feishu_exportable(new.link) then
    update snapshot_pdf set link = new.link where snapshot_id = new.id and source = 'upload';
    return null;
  end if;
  insert into snapshot_pdf (snapshot_id, link) values (new.id, new.link)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'queued', ticket = null, doc_token = null, doc_type = null, tries = 0, error = null, perm_denied = false,
    source = 'export', uploaded_by = null, uploaded_at = null, updated_at = now()
  where snapshot_pdf.link is distinct from excluded.link or snapshot_pdf.status = 'failed' or snapshot_pdf.source = 'upload';
  return null;
end $$;
revoke all on function trg_snapshot_pdf() from public;

-- 换下来的文件：定时任务取走挪到「已替换」；上传了一天还没用上的一并挪走
create function snapshot_pdf_retire_take() returns table (file_token text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into snapshot_pdf_retire (file_token) select u.file_token from snapshot_upload u where u.used_at is null and u.uploaded_at < now() - interval '1 day' on conflict do nothing;
  delete from snapshot_upload u where u.used_at is null and u.uploaded_at < now() - interval '1 day';
  return query with t as (
    delete from snapshot_pdf_retire r where r.file_token in (select k.file_token from snapshot_pdf_retire k order by k.at limit 20 for update skip locked) returning r.file_token)
  select t.file_token from t;
end $$;

-- 阶段稿页、现场幻灯看得出这份 PDF 是作者上传的（视图只在末尾加列）
create or replace view api.snapshot_pdf as
  select j.snapshot_id, j.status, j.error, j.perm_denied, (j.status = 'done') as ready, j.updated_at, j.source from snapshot_pdf j where app_role() is not null;

-- ---------- 交阶段稿：加上本期上传的 PDF（p_pdf），其余同 0293、0294（改回贴链接的清掉 Aldine 项目和版本号） ----------
drop function save_snapshot(uuid, text, text, uuid[]);
create function save_snapshot(p_project uuid, p_link text, p_note text default null, p_authors uuid[] default null, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $function$
declare p project; per date := token_period(app_today()); s snapshot; a uuid; lk text := btrim(coalesce(p_link, '')); nt text := nullif(btrim(coalesce(p_note, '')), '');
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
    if exists (select 1 from snapshot_pitch where snapshot_id = s.id and status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
    update snapshot set link = lk, note = nt, submitted_by = app_uid(), submitted_at = now(), aldine_project = null, aldine_commit = null where id = s.id;
    delete from snapshot_author where snapshot_id = s.id;
  else
    insert into snapshot (project_id, period_start, seq, link, note, submitted_by)
    values (p_project, per, coalesce((select max(seq) from snapshot where project_id = p_project), 0) + 1, lk, nt, app_uid()) returning * into s;
  end if;
  insert into snapshot_author (snapshot_id, user_id) select s.id, x from unnest(coalesce(p_authors, array[app_uid()])) x on conflict do nothing;
  perform snapshot_pdf_attach(s.id, p_pdf);
  return s.id;
end $function$;

drop function save_personal_snapshot(uuid, text, text, text);
create function save_personal_snapshot(p_topic uuid, p_title text, p_link text, p_note text default null, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $function$
declare p project; per date := token_period(app_today()); s snapshot; t text := btrim(coalesce(p_title, '')); lk text := btrim(coalesce(p_link, '')); nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_topic;
  if not found or p.layer = 'paper' or p.kind = 'public' or not p.active or p.proposed then raise exception '本人的稿件挂在一个已立项的课题之下'; end if;
  if t = '' or length(t) > 60 then raise exception '请写明是哪一项成果，如开题稿、综述、方案报告、立场论文，不超过 60 个字'; end if;
  if lk !~ '^https?://' then raise exception '请填写稿件的链接'; end if;
  if nt is not null and length(nt) > 500 then raise exception '说明不得超过 500 个字'; end if;
  select * into s from snapshot where project_id = p_topic and person_id = app_uid() and period_start = per for update;
  if found then
    if exists (select 1 from snapshot_pitch where snapshot_id = s.id and status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
    update snapshot set title = t, link = lk, note = nt, submitted_at = now(), aldine_project = null, aldine_commit = null where id = s.id;
  else
    insert into snapshot (project_id, person_id, title, period_start, seq, link, note, submitted_by)
    values (p_topic, app_uid(), t, per, coalesce((select max(seq) from snapshot where project_id = p_topic and person_id = app_uid()), 0) + 1, lk, nt, app_uid()) returning * into s;
    insert into snapshot_author (snapshot_id, user_id) values (s.id, app_uid());
    perform notify_user(p.owner_id, format('本人稿件：%s 在课题「%s」之下交了本人稿件「%s」的第 %s 次阶段稿，由课题负责人指导', (select name from app_user where id = app_uid()), p.name, t, s.seq));
  end if;
  perform snapshot_pdf_attach(s.id, p_pdf);
  return s.id;
end $function$;

drop function apply_new(uuid, uuid, uuid, text, text, text, uuid[], boolean);
create function apply_new(p_session uuid, p_unit uuid, p_topic uuid, p_title text, p_link text, p_note text, p_authors uuid[], p_shared boolean, p_pdf uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare why text; sid uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  why := apply_closed(p_session);
  if why is not null then raise exception '%', why; end if;
  if not coalesce(p_shared, false) then raise exception '请先在飞书里把稿件的分享设为「组织内获得链接的人可阅读」，再勾选确认'; end if;
  if (p_unit is null) = (p_topic is null) then raise exception '请选研究单元，或本人稿件挂在哪个课题之下'; end if;
  if p_unit is not null then
    if exists (select 1 from snapshot where project_id = p_unit and person_id is null and period_start = token_period(app_today())) then raise exception '这个研究单元本期已经交了阶段稿，直接选它即可'; end if;
    sid := save_snapshot(p_unit, p_link, p_note, p_authors, p_pdf);
  else
    sid := save_personal_snapshot(p_topic, p_title, p_link, p_note, p_pdf);
  end if;
  return apply_submit(p_session, sid);
end $$;

-- ---------- 每期提醒 ----------
-- 本期截止：本期最早一场还没截止的研讨会报告截止（已征稿）；没有的按本期最后一天结束（北京时间）
create function snapshot_pdf_due(p_period date) returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce((select min(m.cfp_until) from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
                     and m.cfp_until > app_now() and token_period(m.held_on) = p_period),
                  ((p_period + 14)::timestamp at time zone 'Asia/Shanghai'))
$$;
revoke all on function snapshot_pdf_due(date) from public;

-- 定时任务：截止前约 24 小时，阶段稿不是飞书文档、本期还没有上传 PDF 的作者，私信一次。
-- 看每份系列（研究单元的，某人在某课题下的本人稿件）本期或上一期最近的一份：不是飞书文档、也不是从 Aldine 交的，且本期还没有上传的 PDF（上一期的算本期没交）
create function snapshot_pdf_remind_tick() returns int language plpgsql security definer set search_path = public as $$
declare per date := token_period(app_today()); due timestamptz; r record; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  due := snapshot_pdf_due(per);
  if app_now() < due - interval '24 hours' or app_now() >= due then return 0; end if;
  for r in
    with last as (
      select distinct on (s.project_id, s.person_id) s.* from snapshot s where s.period_start >= per - 14 and s.period_start <= per
      order by s.project_id, s.person_id, s.period_start desc)
    select a.user_id, string_agg(distinct case when l.person_id is null then p.name else coalesce(l.title, '稿件') || ' · 课题 ' || p.name end, '、') as labels
    from last l join project p on p.id = l.project_id and p.active
    join (select sa.snapshot_id, sa.user_id from snapshot_author sa union select s2.id, s2.person_id from snapshot s2 where s2.person_id is not null) a on a.snapshot_id = l.id
    join app_user u on u.id = a.user_id and u.active
    where not feishu_exportable(l.link) and aldine_link_project(l.link) is null and l.aldine_project is null
      and not (l.period_start = per and exists (select 1 from snapshot_pdf j where j.snapshot_id = l.id and j.source = 'upload' and j.status = 'done'))
      and not exists (select 1 from snapshot_pdf_remind x where x.user_id = a.user_id and x.period_start = per)
    group by a.user_id
  loop
    insert into snapshot_pdf_remind (user_id, period_start) values (r.user_id, per) on conflict do nothing;
    if not found then continue; end if;
    perform notify_sys(r.user_id, format('阶段稿 PDF 提醒：你的阶段稿「%s」不是飞书文档，本期还没有上传 PDF。请在 %s（北京时间）前到正则「阶段稿与质疑」页提交或更新本期阶段稿，并上传本期的 PDF（Overleaf 的稿件：在 Overleaf 项目页点 Download PDF，下载后上传）。',
      r.labels, bj_at(due)));
    k := k + 1;
  end loop;
  return k;
end $$;

select expose('snapshot_upload_meta(uuid, text)', 'snapshot_upload_save(uuid, text, text, bigint)', 'snapshot_pdf_retire_take()', 'snapshot_pdf_remind_tick()',
  'save_snapshot(uuid, text, text, uuid[], uuid)', 'save_personal_snapshot(uuid, text, text, text, uuid)', 'apply_new(uuid, uuid, uuid, text, text, text, uuid[], boolean, uuid)');
