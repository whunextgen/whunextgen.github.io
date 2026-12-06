-- 本人稿件和报告申请里的当场提交也能从 Aldine 交阶段稿（0294，接着 0293）。
--   做法与研究单元一致：浏览器用本人的 Aldine 登录编译 main、取 PDF，接口层存进云空间，这里记下阶段稿、Aldine 项目、版本号和 PDF。
--   本人稿件只有本人一个作者，不对应提交人。贴链接的办法照旧；改回贴链接的清掉 Aldine 项目和版本号。
--   当场提交（报告申请对话框）：阶段稿和报告申请在一个事务里，任何一步不成都不留下（同 0275 的 apply_new）。

-- ---------- 一、本人稿件贴链接：改回贴链接的，清掉 Aldine 项目和版本号（其余同 0272） ----------
create or replace function save_personal_snapshot(p_topic uuid, p_title text, p_link text, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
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
  return s.id;
end $$;

-- ---------- 二、本人稿件从 Aldine 提交 ----------
-- 上传之前：能不能交、文件怎么起名（本人姓名、哪一项成果、第几次）、放进哪一期的文件夹（与飞书导出的起名一致，0267）
create function aldine_personal_meta(p_topic uuid, p_title text) returns table (label text, title text, seq int, period_start date)
language plpgsql security definer set search_path = public as $$
declare p project; per date := token_period(app_today()); s snapshot; t text := btrim(coalesce(p_title, ''));
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_topic;
  if not found or p.layer = 'paper' or p.kind = 'public' or not p.active or p.proposed then raise exception '本人的稿件挂在一个已立项的课题之下'; end if;
  if t = '' or length(t) > 60 then raise exception '请写明是哪一项成果，如开题稿、综述、方案报告、立场论文，不超过 60 个字'; end if;
  select * into s from snapshot x where x.project_id = p_topic and x.person_id = app_uid() and x.period_start = per;
  if found and exists (select 1 from snapshot_pitch k where k.snapshot_id = s.id and k.status = 'closed') then raise exception '本期阶段稿已在研讨会上讨论完毕，不能再改'; end if;
  return query select (select u.name from app_user u where u.id = app_uid()), t,
    coalesce(s.seq, (select coalesce(max(x.seq), 0) + 1 from snapshot x where x.project_id = p_topic and x.person_id = app_uid())), per;
end $$;

-- 记下 Aldine 的阶段稿和它的 PDF（研究单元、本人稿件共用）；返回换下来的旧 PDF
create function aldine_snapshot_pdf(p_sid uuid, p_aldine text, p_commit text, p_file text) returns text
language plpgsql security definer set search_path = public as $$
declare o text; lk text := aldine_project_link(p_aldine);
begin
  update snapshot set aldine_project = p_aldine, aldine_commit = p_commit where snapshot.id = p_sid;
  select j.file_token into o from snapshot_pdf j where j.snapshot_id = p_sid;
  insert into snapshot_pdf (snapshot_id, link, status, file_token) values (p_sid, lk, 'done', p_file)
  on conflict (snapshot_id) do update set link = excluded.link, status = 'done', file_token = excluded.file_token, ticket = null, doc_token = null, doc_type = null,
    tries = 0, error = null, perm_denied = false, updated_at = now();
  return case when o is distinct from p_file then o end;
end $$;
revoke all on function aldine_snapshot_pdf(uuid, text, text, text) from public;

-- 与 0293 的 save_aldine_snapshot 一样校验 Aldine 项目、版本号、文件和大小
create function aldine_check(p_aldine text, p_commit text, p_file text, p_size bigint) returns void language plpgsql immutable as $$
begin
  if p_aldine is null or p_aldine !~ '^[a-z0-9]{4,20}$' then raise exception 'Aldine 项目编号不对'; end if;
  if p_commit is null or p_commit !~ '^[0-9a-f]{40}$' then raise exception 'Aldine 版本号不对'; end if;
  if p_file is null or p_file !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  if p_size is null or p_size <= 0 or p_size > 50 * 1024 * 1024 then raise exception '阶段稿的 PDF 不超过 50MB'; end if;
end $$;
revoke all on function aldine_check(text, text, text, bigint) from public;

create function save_aldine_personal_snapshot(p_topic uuid, p_title text, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform aldine_check(p_aldine, p_commit, p_file, p_size);
  sid := save_personal_snapshot(p_topic, p_title, aldine_project_link(p_aldine), p_note);
  return jsonb_build_object('id', sid, 'old', aldine_snapshot_pdf(sid, p_aldine, p_commit, p_file));
end $$;

-- ---------- 三、报告申请里当场从 Aldine 提交 ----------
-- 上传之前先拦：这一场还收不收、研究单元本期是不是已经交过（同 apply_new）
create function aldine_apply_check(p_session uuid, p_unit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare why text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from meeting_session where id = p_session and kind = 'seminar') then raise exception '这一场不存在'; end if;
  why := apply_closed(p_session);
  if why is not null then raise exception '%', why; end if;
  if p_unit is not null and exists (select 1 from snapshot where project_id = p_unit and person_id is null and period_start = token_period(app_today())) then
    raise exception '这个研究单元本期已经交了阶段稿，直接选它即可'; end if;
end $$;

-- 当场提交：阶段稿（研究单元或本人稿件）和报告申请一起办。返回 {id, old, pitch}
create function apply_new_aldine(p_session uuid, p_unit uuid, p_topic uuid, p_title text, p_aldine text, p_commit text, p_file text, p_size bigint, p_note text, p_authors uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if (p_unit is null) = (p_topic is null) then raise exception '请选研究单元，或本人稿件挂在哪个课题之下'; end if;
  perform aldine_apply_check(p_session, p_unit);
  r := case when p_unit is not null then save_aldine_snapshot(p_unit, p_aldine, p_commit, p_file, p_size, p_note, p_authors)
            else save_aldine_personal_snapshot(p_topic, p_title, p_aldine, p_commit, p_file, p_size, p_note) end;
  return r || jsonb_build_object('pitch', apply_submit(p_session, (r->>'id')::uuid));
end $$;

select expose('aldine_personal_meta(uuid, text)', 'save_aldine_personal_snapshot(uuid, text, text, text, text, bigint, text)',
  'aldine_apply_check(uuid, uuid)', 'apply_new_aldine(uuid, uuid, uuid, text, text, text, text, bigint, text, uuid[])');
