-- 研讨会现场改为「会议幻灯」（中心负责人 2026-11-30：「默认计入吧，可以的，这样去实现下」；议题 #193、#194）。
--   一、质疑随时收、当场挑、默认记入：
--       会开着、快照接收讨论的，与会者随时写质疑卡；可以不指明理据体用（「不确定」），卡片自动带上讲到第几页。
--       组织者在「质疑」一页可改归类、合并重复的（留一条，记在最先提的人名下；被合并的人另记在卡片上，不另记质疑）、删掉；
--       没归类的由模型建议归类（有可用的模型时）。挑出来当场讨论的，标「已当场回应」或「会后回应」。
--       结束这份的讨论时，剩下的质疑卡（没删、没被合并的）一律记入，记在提出人名下，与原来记入草稿的规则相同；
--       「已当场回应」的另记在质疑上（answered_on_site），不影响下一期是否算回应。仍没有归类（自己没选、模型也没建议）的不自动记入，
--       留在待记入里，组织者归类后七天内仍可记入。会后从录音里找出的照旧由组织者逐条核对记入。
--       原来的「开一轮写卡」「轮流点名」不再用（接口保留）。
--   二、会议幻灯的位置：组织者翻到哪一页记在这场会上，与会者每两秒读一次（读的是一张很小的表），跟着翻。
--   三、报告材料：报告人（接收以后）和组织者（随时）可以给每份投稿传一份报告材料（PDF、PPT、PPTX，不超过 50MB），
--       存在私有的存储桶里，经接口层下载（短时有效的链接，只给登录的成员）。PDF 在页面里逐页显示；PPT 只提供下载。
--   四、快照的 PDF：交快照（或改链接）时排一条导出，定时任务以正则的身份把飞书文档导出成 PDF 存起来，会上没有报告材料时逐页显示它。
--       导不出来的（多半是没开放阅读）记下原因，快照页提示作者开放；不影响交快照。

-- ---------- 一、质疑卡 ----------
alter table query_draft alter column axis drop not null;
alter table query_draft drop constraint query_draft_status_check;
alter table query_draft add constraint query_draft_status_check check (status in ('pending','accepted','dropped','merged'));
alter table query_draft add column page int check (page is null or page between 1 and 5000),
  add column suggested_axis text check (suggested_axis is null or suggested_axis in ('li','ju','ti','yong')),
  add column merged_into uuid references query_draft(id),
  add column merged_authors uuid[] not null default '{}',
  add column responded text check (responded is null or responded in ('live','later')),
  add column picked_at timestamptz;
alter table query add column answered_on_site boolean not null default false;

-- 写质疑卡：可以不指明理据体用；带上页码
create function submit_query_card(p_pitch uuid, p_axis text, p_body text, p_page int default null) returns uuid language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; b text := btrim(coalesce(p_body, '')); ax text := nullif(btrim(coalesce(p_axis, '')), ''); v_id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch;
  if not found or x.status <> 'accepted' then raise exception '只能对正在讨论的快照提质疑'; end if;
  if ax is not null and axis_label(ax) is null then raise exception '理、据、体、用之外的归类不对'; end if;
  if b = '' or length(b) > 500 then raise exception '请写明质疑，不超过 500 个字'; end if;
  if p_page is not null and (p_page < 1 or p_page > 5000) then raise exception '页码不对'; end if;
  insert into query_draft (pitch_id, axis, body, author_id, page) values (p_pitch, ax, b, app_uid(), p_page) returning query_draft.id into v_id;
  return v_id;
end $$;

-- 组织者整理质疑卡：改归类、删、合并、标当场或会后回应
create function draft_for_organizer(p_id uuid) returns query_draft language plpgsql security definer set search_path = public as $$
declare d query_draft; x snapshot_pitch;
begin
  select * into d from query_draft where id = p_id for update;
  if not found then raise exception '质疑不存在'; end if;
  select * into x from snapshot_pitch where id = d.pitch_id;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者整理' using errcode = '42501'; end if;
  if d.status <> 'pending' then raise exception '这一条已处理'; end if;
  return d;
end $$;
revoke all on function draft_for_organizer(uuid) from public;

create function draft_set_axis(p_id uuid, p_axis text) returns void language plpgsql security definer set search_path = public as $$
declare d query_draft := draft_for_organizer(p_id); ax text := nullif(btrim(coalesce(p_axis, '')), '');
begin
  if ax is not null and axis_label(ax) is null then raise exception '理、据、体、用之外的归类不对'; end if;
  update query_draft set axis = ax where id = d.id;
end $$;

create function draft_delete(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare d query_draft := draft_for_organizer(p_id);
begin
  update query_draft set status = 'dropped' where id = d.id;
end $$;

create function draft_mark(p_id uuid, p_responded text) returns void language plpgsql security definer set search_path = public as $$
declare d query_draft := draft_for_organizer(p_id); r text := nullif(btrim(coalesce(p_responded, '')), '');
begin
  if r is not null and r not in ('live','later') then raise exception '只有当场回应、会后回应两种'; end if;
  update query_draft set responded = r, picked_at = coalesce(picked_at, now()) where id = d.id;
end $$;

-- 合并重复的：留 p_keep 这一条的文字，记在这几条里最先提的人名下；其余记为已合并，提的人记在留下的那条上（不另记质疑）
create function draft_merge(p_keep uuid, p_others uuid[]) returns void language plpgsql security definer set search_path = public as $$
declare k query_draft := draft_for_organizer(p_keep); o uuid; d query_draft; first_at timestamptz := k.created_at; first_by uuid := k.author_id; others uuid[] := '{}';
begin
  if coalesce(array_length(p_others, 1), 0) = 0 then raise exception '请选择要并进来的质疑'; end if;
  foreach o in array p_others loop
    if o = p_keep then continue; end if;
    d := draft_for_organizer(o);
    if d.pitch_id <> k.pitch_id then raise exception '只能合并同一份快照的质疑'; end if;
    if d.created_at < first_at and d.author_id is not null then first_at := d.created_at; first_by := d.author_id; end if;
    others := others || d.author_id;
    update query_draft set status = 'merged', merged_into = p_keep where id = o;
  end loop;
  others := array(select distinct x from unnest(others || k.author_id) x where x is not null and x is distinct from first_by);
  update query_draft set author_id = first_by, axis = coalesce(axis, (select d2.axis from query_draft d2 where d2.id = any(p_others) and d2.axis is not null limit 1)),
    merged_authors = array(select distinct x from unnest(merged_authors || others) x), created_at = least(created_at, first_at)
  where id = p_keep;
end $$;

-- 模型建议归类（定时任务）
create function drafts_to_suggest() returns table (id uuid, body text, label text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select d.id, d.body, coalesce((select u.name from app_user u where u.id = s.person_id) || ' · ' || s.title, p.name)
    from query_draft d join snapshot_pitch x on x.id = d.pitch_id join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
    where d.status = 'pending' and d.source = 'card' and d.axis is null and d.suggested_axis is null and x.status = 'accepted'
    order by d.created_at limit 30;
end $$;
create function draft_suggest(p_id uuid, p_axis text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if axis_label(p_axis) is null then return; end if;
  update query_draft set suggested_axis = p_axis where id = p_id and axis is null;
end $$;

-- 记入：会后七天内，质疑卡和录音里找到的都可以记入（质疑卡没归类的，用模型建议的归类）
create or replace function accept_query_draft(p_id uuid, p_accept boolean, p_raised_by uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare d query_draft; x snapshot_pitch; s snapshot; qid uuid; who uuid; ax text;
begin
  select * into d from query_draft where id = p_id for update;
  if not found then raise exception '质疑不存在'; end if;
  select * into x from snapshot_pitch where id = d.pitch_id;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者记入' using errcode = '42501'; end if;
  if d.status <> 'pending' then raise exception '这一条已处理'; end if;
  if not p_accept then update query_draft set status = 'dropped' where id = p_id; return; end if;
  who := coalesce(p_raised_by, d.author_id);
  ax := coalesce(d.axis, d.suggested_axis);
  if x.status = 'accepted' then
    qid := add_query(d.pitch_id, case when d.parent_id is null then ax end, d.body, who, d.parent_id);
  elsif x.status = 'closed' and d.parent_id is null and x.closed_at > now() - interval '7 days' then
    if ax is null then raise exception '请先指明针对理、据、体、用中的哪一问'; end if;
    select * into s from snapshot where id = x.snapshot_id;
    insert into query (project_id, person_id, pitch_id, period_start, axis, body, raised_by, status, recorded_by, answered_on_site)
    values (s.project_id, s.person_id, d.pitch_id, s.period_start, ax, d.body, who, 'open', app_uid(), coalesce(d.responded = 'live', false)) returning query.id into qid;
  else
    raise exception '这份快照的讨论已结束；会后补记须在结束后 7 天内';
  end if;
  update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
  update query_draft set status = 'accepted', query_id = qid where id = p_id;
end $$;

-- 结束这份的讨论：先把剩下的质疑卡记入（记在提出人名下）；没归类的留着。其余照旧（上期遗留的结算、通知）
create or replace function close_pitch(p_pitch uuid) returns integer language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; q record; n int := 0; k int; share numeric; m record; d query_draft; qid uuid; ax text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者结束讨论' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论的快照可以结束讨论'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  -- 默认记入：剩下的质疑卡（没删、没被合并的）
  for d in select * from query_draft where pitch_id = p_pitch and status = 'pending' and source = 'card' order by created_at for update loop
    ax := coalesce(d.axis, d.suggested_axis);
    if d.parent_id is null and ax is null then continue; end if;
    qid := add_query(p_pitch, case when d.parent_id is null then ax end, d.body, d.author_id, d.parent_id);
    update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
    update query_draft set status = 'accepted', query_id = qid where id = d.id;
  end loop;
  update snapshot_pitch set status = 'closed', closed_by = app_uid(), closed_at = now() where id = p_pitch;
  for q in select * from query where project_id = s.project_id and person_id is not distinct from s.person_id and status = 'open' and parent_id is null and period_start < s.period_start order by recorded_at loop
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
  perform notify_user(coalesce(s.person_id, p.owner_id), format('研讨会讨论结束：%s「%s」第 %s 次快照的讨论已结束，本期新记质疑 %s 条、再次提出 %s 条，已回应 %s 条', case when s.person_id is null then '研究单元' else '本人主线草稿 · 课题' end, p.name, s.seq,
    (select count(*) from query where pitch_id = p_pitch and status <> 'again'), (select count(*) from query where pitch_id = p_pitch and status = 'again'), n));
  return n;
end $$;

-- 质疑卡视图：在末尾加页码、建议归类、合并、当场回应等
create or replace view api.query_draft as
  select d.id, d.pitch_id, d.axis, axis_label(d.axis) as axis_label, d.body, d.parent_id, d.author_id,
         coalesce((select name from app_user where id = d.author_id), d.speaker) as author_name,
         d.status, d.created_at, (d.author_id = app_uid()) as mine, is_organizer(x.seminar) as can_accept, d.source, d.speaker, d.quote, d.event_id,
         d.page, d.suggested_axis, d.merged_into, (select coalesce(jsonb_agg(u.name), '[]') from app_user u where u.id = any(d.merged_authors)) as merged_names,
         d.responded, d.picked_at
  from query_draft d join snapshot_pitch x on x.id = d.pitch_id
  where app_role() is not null and (d.author_id = app_uid() or is_organizer(x.seminar));
-- 投屏只给「已收到几条」：每份快照的质疑卡条数（不含内容），所有登录的人看得到
create view api.pitch_card_count as
  select x.id as pitch_id, (select count(*)::int from query_draft d where d.pitch_id = x.id and d.source = 'card' and d.status in ('pending','accepted')) as cards
  from snapshot_pitch x where app_role() is not null and x.status in ('accepted','closed');

-- ---------- 二、会议幻灯的位置 ----------
create table meeting_deck (
  event_id   uuid primary key references attend_event(id) on delete cascade,
  pos        jsonb not null check (length(pos::text) <= 2000),
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);
select seal('meeting_deck');
create function deck_set(p_event uuid, p_pos jsonb) returns void language plpgsql security definer set search_path = public as $$
declare e attend_event;
begin
  select * into e from attend_event where id = p_event;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人翻页' using errcode = '42501'; end if;
  if p_pos is null or jsonb_typeof(p_pos) <> 'object' or length(p_pos::text) > 2000 then raise exception '位置不对'; end if;
  insert into meeting_deck (event_id, pos, updated_by) values (p_event, p_pos, app_uid())
  on conflict (event_id) do update set pos = excluded.pos, updated_by = excluded.updated_by, updated_at = now();
end $$;
create view api.meeting_deck as
  select d.event_id, d.pos, d.updated_at from meeting_deck d where app_role() is not null;

-- ---------- 三、报告材料 ----------
create table pitch_material (
  pitch_id    uuid primary key references snapshot_pitch(id),
  path        text not null check (path ~ '^material/[0-9a-f-]{36}/[A-Za-z0-9_-]{8,64}\.(pdf|ppt|pptx)$'),
  name        text not null check (length(name) between 1 and 200),
  kind        text not null check (kind in ('pdf','ppt','pptx')),
  size        bigint not null check (size > 0 and size <= 52428800),
  uploaded_by uuid not null references app_user(id),
  uploaded_at timestamptz not null default now()
);
select seal('pitch_material');
create trigger audit after insert or update or delete on pitch_material for each row execute function trg_audit();

-- 谁能传：该研讨会的组织者随时；报告人（快照的本人、有改动的成员、提交的人、研究单元负责人）在接收以后
create function material_can_upload(p_pitch uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (
    select 1 from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id
    where x.id = p_pitch and (is_organizer(x.seminar)
      or (x.status in ('accepted','closed') and (s.person_id = app_uid() or s.submitted_by = app_uid() or p.owner_id = app_uid()
          or exists (select 1 from snapshot_author a where a.snapshot_id = s.id and a.user_id = app_uid())))))
$$;
create function material_save(p_pitch uuid, p_path text, p_name text, p_kind text, p_size bigint) returns text language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if not material_can_upload(p_pitch) then raise exception '报告材料由报告人（接收以后）或该研讨会的组织者上传' using errcode = '42501'; end if;
  if p_path !~ ('^material/' || p_pitch::text || '/') then raise exception '存放位置不对'; end if;
  select path into old from pitch_material where pitch_id = p_pitch;
  insert into pitch_material (pitch_id, path, name, kind, size, uploaded_by) values (p_pitch, p_path, left(btrim(p_name), 200), p_kind, p_size, app_uid())
  on conflict (pitch_id) do update set path = excluded.path, name = excluded.name, kind = excluded.kind, size = excluded.size, uploaded_by = excluded.uploaded_by, uploaded_at = now();
  return old;
end $$;
-- 下载：登录的成员；给接口层存放位置
create function material_path(p_pitch uuid) returns table (path text, name text, kind text) language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select m.path, m.name, m.kind from pitch_material m where m.pitch_id = p_pitch;
end $$;
create view api.pitch_material as
  select x.id as pitch_id, m.name, m.kind, m.size, (select name from app_user where id = m.uploaded_by) as uploaded_by_name, m.uploaded_at, material_can_upload(x.id) as can_upload
  from snapshot_pitch x left join pitch_material m on m.pitch_id = x.id where app_role() is not null and x.status in ('accepted','closed');

-- ---------- 四、快照的 PDF ----------
create table snapshot_pdf (
  snapshot_id uuid primary key references snapshot(id) on delete cascade,
  link        text not null,
  status      text not null default 'queued' check (status in ('queued','running','done','failed')),
  ticket      text check (ticket is null or length(ticket) <= 200),
  doc_token   text check (doc_token is null or length(doc_token) <= 200),
  doc_type    text check (doc_type is null or length(doc_type) <= 20),
  path        text check (path is null or path ~ '^snapshot/[0-9a-f-]{36}\.pdf$'),
  pages       int,
  tries       int not null default 0,
  error       text check (error is null or length(error) <= 300),
  perm_denied boolean not null default false,
  updated_at  timestamptz not null default now()
);
select seal('snapshot_pdf');
-- 交快照、改链接时排一条导出；上次没导出来的（比如还没开放阅读），重新保存快照即重排
create function trg_snapshot_pdf() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into snapshot_pdf (snapshot_id, link) values (new.id, new.link)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'queued', ticket = null, doc_token = null, doc_type = null, tries = 0, error = null, perm_denied = false, updated_at = now()
  where snapshot_pdf.link is distinct from excluded.link or snapshot_pdf.status = 'failed';
  return null;
end $$;
create trigger snapshot_pdf after insert or update of link on snapshot for each row execute function trg_snapshot_pdf();
revoke all on function trg_snapshot_pdf() from public;

create function snapshot_pdf_todo() returns table (snapshot_id uuid, link text, status text, ticket text, doc_token text, doc_type text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query with t as (
    update snapshot_pdf j set tries = j.tries + 1, updated_at = now()
    where j.snapshot_id in (select k.snapshot_id from snapshot_pdf k where k.status in ('queued','running') order by k.updated_at limit 5 for update skip locked)
    returning j.snapshot_id, j.link, j.status, j.ticket, j.doc_token, j.doc_type)
  select * from t;
end $$;
-- 存结果：running 记下导出任务；done 记下存放位置；retry 下一轮再试（十次后失败）；failed 直接失败（没开放阅读的另标出来）
create function snapshot_pdf_save(p_id uuid, p_status text, p_ticket text, p_token text, p_type text, p_path text, p_error text, p_perm boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_status not in ('running','done','retry','failed') then raise exception '结果不对'; end if;
  update snapshot_pdf set ticket = coalesce(left(p_ticket, 200), ticket), doc_token = coalesce(left(p_token, 200), doc_token), doc_type = coalesce(left(p_type, 20), doc_type),
    path = coalesce(p_path, path), error = left(p_error, 300), perm_denied = coalesce(p_perm, false), updated_at = now(),
    status = case when p_status = 'retry' then case when tries >= 10 then 'failed' else 'queued' end else p_status end
  where snapshot_id = p_id;
end $$;
create function snapshot_pdf_path(p_snapshot uuid) returns text language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return (select path from snapshot_pdf where snapshot_id = p_snapshot and status = 'done');
end $$;
create view api.snapshot_pdf as
  select j.snapshot_id, j.status, j.error, j.perm_denied, (j.status = 'done') as ready, j.updated_at from snapshot_pdf j where app_role() is not null;

-- 现有的本期快照排上导出
insert into snapshot_pdf (snapshot_id, link) select s.id, s.link from snapshot s where s.period_start >= token_period(app_today()) - 14 on conflict do nothing;

-- 存储桶（Supabase Storage，私有）；测试库没有 storage 的跳过
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'storage' and c.relname = 'buckets') then
    execute $q$insert into storage.buckets (id, name, public) values ('zhengze-files', 'zhengze-files', false) on conflict (id) do nothing$q$;
  end if;
end $$;

-- 研讨会群里的现场卡片跟着幻灯走：正在讲的那一份取幻灯所在的那份；阶段按页（报告、质疑、结算）；不再列发言顺序（轮流点名已取消）
create or replace function session_live_state(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; e attend_event; cur uuid; act timestamptz; ph text; pres text; pos jsonb; k text;
begin
  select * into m from meeting_session where id = p_session;
  select * into e from attend_event where id = m.event_id;
  select d.pos into pos from meeting_deck d where d.event_id = e.id;
  k := split_part(coalesce(pos->>'key', ''), ':', 1);
  if k in ('title','prior','pages','queries','pick','settle') then
    select a.pitch_id into cur from session_agenda(p_session) a join snapshot_pitch x on x.id = a.pitch_id
    where a.pitch_id::text = split_part(pos->>'key', ':', 2) and x.status = 'accepted';
  end if;
  if cur is not null then
    ph := case when k in ('queries','pick') then '质疑' when k = 'settle' then '结算' else '报告' end;
  else
    select a.pitch_id, (select max(d.created_at) from query_draft d where d.pitch_id = x.id and d.source = 'card') into cur, act
    from session_agenda(p_session) a join snapshot_pitch x on x.id = a.pitch_id
    where x.status = 'accepted' order by 2 desc nulls last, a.ord limit 1;
    ph := '报告';
  end if;
  if cur is not null then
    select coalesce((select name from app_user where id = s.person_id), (select string_agg(u.name, '、' order by u.name) from snapshot_author sa join app_user u on u.id = sa.user_id where sa.snapshot_id = s.id))
      into pres from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id = cur;
  end if;
  return jsonb_build_object(
    'name', session_name(m.kind, m.seminar), 'theme', m.theme, 'started', bj_at(e.started_at), 'url', '#/live/' || e.id, 'ended', e.ended_at is not null,
    'present', (select count(*) from attend where event_id = e.id and status = 'present'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('label', a.label, 'fmt', a.fmt, 'done', a.status = 'closed', 'cur', a.pitch_id = cur) order by a.ord), '[]') from session_agenda(p_session) a),
    'done', (select count(*) from session_agenda(p_session) a where a.status = 'closed'),
    'total', (select count(*) from session_agenda(p_session)),
    'cur', case when cur is not null then jsonb_build_object('label', (select a.label from session_agenda(p_session) a where a.pitch_id = cur), 'phase', ph, 'presenter', pres,
      'queries', (select count(*) from query_draft d where d.pitch_id = cur and d.source = 'card' and d.status in ('pending','accepted'))) end,
    'queue', '[]'::jsonb,
    'queries', (select count(*) from query qq join session_agenda(p_session) a on a.pitch_id = qq.pitch_id),
    'drafts', (select count(*) from query_draft d join session_agenda(p_session) a on a.pitch_id = d.pitch_id where d.status = 'pending'));
end $$;

grant select on api.pitch_card_count, api.meeting_deck, api.pitch_material, api.snapshot_pdf to app_api;
select expose('submit_query_card(uuid, text, text, int)', 'draft_set_axis(uuid, text)', 'draft_delete(uuid)', 'draft_mark(uuid, text)', 'draft_merge(uuid, uuid[])',
  'drafts_to_suggest()', 'draft_suggest(uuid, text)', 'deck_set(uuid, jsonb)', 'material_save(uuid, text, text, text, bigint)', 'material_path(uuid)',
  'snapshot_pdf_todo()', 'snapshot_pdf_save(uuid, text, text, text, text, text, text, boolean)', 'snapshot_pdf_path(uuid)');
