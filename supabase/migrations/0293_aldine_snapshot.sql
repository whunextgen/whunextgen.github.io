-- 阶段稿接入 Aldine（0293）：研究单元可以从 Aldine 选项目提交阶段稿。
--   浏览器用本人的 Aldine 登录编译 main、取 PDF，交给接口层存进正则的飞书云空间（与报告材料、阶段稿 PDF 同一套，0267）；
--   阶段稿记下 Aldine 项目、提交时 main 的版本号（HEAD 的提交号）和 PDF 的文件 token。之后再改稿不影响已提交的这一份。
--   链接记为 Aldine 里这个项目的地址（站内 /nas/aldine/p/<项目>），飞书文档的导出队列跳过它；贴链接的老办法照旧。
--   PDF 的可见范围沿用阶段稿：登录的成员都能看（0156、0267 的 snapshot_pdf_file）。

-- ---------- 一、阶段稿记下 Aldine 项目和版本号 ----------
alter table snapshot add column aldine_project text check (aldine_project is null or aldine_project ~ '^[a-z0-9]{4,20}$');
alter table snapshot add column aldine_commit text check (aldine_commit is null or aldine_commit ~ '^[0-9a-f]{40}$');
alter table snapshot add constraint snapshot_aldine_pair check ((aldine_project is null) = (aldine_commit is null));

-- Aldine 项目的地址（与接口层的 SITE 一致）；从链接认出 Aldine 项目
create function aldine_project_link(p_project text) returns text language sql immutable as $$
  select 'https://clain-finance.pages.dev/nas/aldine/p/' || p_project
$$;
create function aldine_link_project(p_link text) returns text language sql immutable as $$
  select substring(coalesce(p_link, '') from '/nas/aldine/p/([a-z0-9]{4,20})/?$')
$$;

-- ---------- 二、飞书文档导出：Aldine 的阶段稿不进队列，导出结果也不覆盖它的 PDF ----------
create or replace function trg_snapshot_pdf() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if aldine_link_project(new.link) is not null then return null; end if;   -- PDF 由提交时直接存入（save_aldine_snapshot）
  insert into snapshot_pdf (snapshot_id, link) values (new.id, new.link)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'queued', ticket = null, doc_token = null, doc_type = null, tries = 0, error = null, perm_denied = false, updated_at = now()
  where snapshot_pdf.link is distinct from excluded.link or snapshot_pdf.status = 'failed';
  return null;
end $$;
revoke all on function trg_snapshot_pdf() from public;

-- 导出途中改成了 Aldine 的：导出的结果不再写进去（行的链接已是 Aldine 项目）
create or replace function snapshot_pdf_save(p_id uuid, p_status text, p_ticket text, p_token text, p_type text, p_file text, p_error text, p_perm boolean) returns text
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_status not in ('running','done','retry','failed') then raise exception '结果不对'; end if;
  if p_file is not null and p_file !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  select file_token into old from snapshot_pdf where snapshot_id = p_id and aldine_link_project(link) is null;
  if not found then return null; end if;
  update snapshot_pdf set ticket = coalesce(left(p_ticket, 200), ticket), doc_token = coalesce(left(p_token, 200), doc_token), doc_type = coalesce(left(p_type, 20), doc_type),
    file_token = coalesce(p_file, file_token), error = left(p_error, 300), perm_denied = coalesce(p_perm, false), updated_at = now(),
    status = case when p_status = 'retry' then case when tries >= 10 then 'failed' else 'queued' end else p_status end
  where snapshot_id = p_id and aldine_link_project(link) is null;
  return case when p_file is not null and old is distinct from p_file then old end;
end $$;

-- ---------- 三、贴链接提交：改回贴链接的，清掉 Aldine 项目和版本号 ----------
create or replace function save_snapshot(p_project uuid, p_link text, p_note text default null, p_authors uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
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
  return s.id;
end $$;

-- ---------- 四、从 Aldine 提交 ----------
-- 上传之前：能不能交、文件怎么起名（研究单元名、第几次阶段稿）、放进哪一期的文件夹。不能交的在这里就拦下，免得白传
create function aldine_snapshot_meta(p_project uuid) returns table (label text, seq int, period_start date) language plpgsql security definer set search_path = public as $$
declare p project; per date := token_period(app_today()); s snapshot;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '阶段稿只由已成立的研究单元提交'; end if;
  if not (p.owner_id = app_uid() or is_on_project(p_project)) then raise exception '只有研究单元的负责人和名单里的人可以提交阶段稿' using errcode = '42501'; end if;
  select * into s from snapshot x where x.project_id = p_project and x.period_start = per;
  if found and exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
  return query select p.name, coalesce(s.seq, (select coalesce(max(x.seq), 0) + 1 from snapshot x where x.project_id = p_project)), per;
end $$;

-- 存：接口层已把 PDF 存进云空间（p_file 是飞书文件 token），这里记下阶段稿（同贴链接的校验）、Aldine 项目、版本号和 PDF。
-- 返回 {id, old}：old 是换下来的旧 PDF（接口层挪到「已替换」）
create function save_aldine_snapshot(p_project uuid, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text, p_authors uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sid uuid; o text; lk text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_aldine is null or p_aldine !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号不对'; end if;
  if p_commit is null or p_commit !~ '^[0-9a-f]{40}$' then raise exception 'Aldine 版本号不对'; end if;
  if p_file is null or p_file !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  if p_size is null or p_size <= 0 or p_size > 50 * 1024 * 1024 then raise exception '阶段稿的 PDF 不超过 50MB'; end if;
  lk := aldine_project_link(p_aldine);
  sid := save_snapshot(p_project, lk, p_note, p_authors);
  update snapshot set aldine_project = p_aldine, aldine_commit = p_commit where snapshot.id = sid;
  select j.file_token into o from snapshot_pdf j where j.snapshot_id = sid;
  insert into snapshot_pdf (snapshot_id, link, status, file_token) values (sid, lk, 'done', p_file)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'done', file_token = excluded.file_token, ticket = null, doc_token = null, doc_type = null,
    tries = 0, error = null, perm_denied = false, updated_at = now();
  return jsonb_build_object('id', sid, 'old', case when o is distinct from p_file then o end);
end $$;

select expose('aldine_snapshot_meta(uuid)', 'save_aldine_snapshot(uuid, text, text, text, bigint, text, uuid[])');

-- ---------- 五、视图：阶段稿带上 Aldine 项目和版本号（只在末尾加列） ----------
create or replace view api.snapshot as
  select s.id, s.project_id, p.code as project_code, p.name as project_name, p.owner_id, (select name from app_user where id = p.owner_id) as owner_name,
         s.period_start, s.seq, s.link, s.note, (select name from app_user where id = s.submitted_by) as submitted_by_name, s.submitted_at,
         (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'name', u.name) order by u.name), '[]') from snapshot_author a join app_user u on u.id = a.user_id where a.snapshot_id = s.id) as authors,
         (s.period_start = token_period(app_today()) and (case when s.person_id is not null then s.person_id = app_uid() else p.owner_id = app_uid() or is_on_project(p.id) end)) as can_edit,
         s.person_id, (select name from app_user where id = s.person_id) as person_name, s.title,
         s.aldine_project, s.aldine_commit
  from snapshot s join project p on p.id = s.project_id where app_role() is not null;
