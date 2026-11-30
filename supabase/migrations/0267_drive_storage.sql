-- 报告材料、快照 PDF 改存飞书云空间（0267，黄济民 2026-11-30「放飞书」）
-- 正则应用的云空间里建一个根文件夹「正则会议材料」，每期一个子文件夹；存下的是飞书的文件 token（不再是 Supabase Storage 的存放位置）。
-- 上传、下载、导出都由接口层用应用身份办；页面拿到的仍是短时有效、带签名的本站链接。
-- Supabase 上的 zhengze-files 桶留着不动。0266 上线时没有配存储，旧的存放位置不会有实际文件，这里清掉

-- ---------- 一、报告材料：存文件 token ----------
delete from pitch_material where path like 'material/%';
alter table pitch_material rename column path to file_token;
alter table pitch_material drop constraint pitch_material_path_check;
alter table pitch_material add constraint pitch_material_file_token_check check (file_token ~ '^[A-Za-z0-9_-]{8,100}$');

drop function material_save(uuid, text, text, text, bigint);
drop function material_path(uuid);
-- 存：返回换下来的旧文件（接口层挪到「已替换」）
create function material_save(p_pitch uuid, p_token text, p_name text, p_kind text, p_size bigint) returns text language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if not material_can_upload(p_pitch) then raise exception '报告材料由报告人（接收以后）或该研讨会的组织者上传' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  select file_token into old from pitch_material where pitch_id = p_pitch;
  insert into pitch_material (pitch_id, file_token, name, kind, size, uploaded_by) values (p_pitch, p_token, left(btrim(p_name), 200), p_kind, p_size, app_uid())
  on conflict (pitch_id) do update set file_token = excluded.file_token, name = excluded.name, kind = excluded.kind, size = excluded.size, uploaded_by = excluded.uploaded_by, uploaded_at = now();
  return case when old is distinct from p_token then old end;
end $$;
-- 取：登录的成员
create function material_file(p_pitch uuid) returns table (file_token text, name text, kind text) language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select m.file_token, m.name, m.kind from pitch_material m where m.pitch_id = p_pitch;
end $$;
-- 上传前：能不能传、放进哪一期的文件夹、文件怎么起名（研究单元或报告人、题目、第几次快照）
create function material_upload_meta(p_pitch uuid) returns table (can_upload boolean, label text, title text, seq int, period_start date) language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select material_can_upload(x.id), coalesce((select u.name from app_user u where u.id = s.person_id), p.name),
    case when s.person_id is not null then coalesce(s.title, '主线草稿') end, s.seq, s.period_start
  from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id where x.id = p_pitch;
end $$;

-- ---------- 二、快照 PDF：存文件 token ----------
update snapshot_pdf set path = null, status = 'queued', tries = 0, error = null where path is not null;
alter table snapshot_pdf rename column path to file_token;
alter table snapshot_pdf drop constraint snapshot_pdf_path_check;
alter table snapshot_pdf add constraint snapshot_pdf_file_token_check check (file_token is null or file_token ~ '^[A-Za-z0-9_-]{8,100}$');

drop function snapshot_pdf_todo();
drop function snapshot_pdf_save(uuid, text, text, text, text, text, text, boolean);
drop function snapshot_pdf_path(uuid);
-- 待办带上起名要的：研究单元或报告人、题目、第几次快照、哪一期
create function snapshot_pdf_todo() returns table (snapshot_id uuid, link text, status text, ticket text, doc_token text, doc_type text, label text, title text, seq int, period_start date)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query with t as (
    update snapshot_pdf j set tries = j.tries + 1, updated_at = now()
    where j.snapshot_id in (select k.snapshot_id from snapshot_pdf k where k.status in ('queued','running') order by k.updated_at limit 5 for update skip locked)
    returning j.snapshot_id, j.link, j.status, j.ticket, j.doc_token, j.doc_type)
  select t.snapshot_id, t.link, t.status, t.ticket, t.doc_token, t.doc_type, coalesce((select u.name from app_user u where u.id = s.person_id), p.name),
    case when s.person_id is not null then coalesce(s.title, '主线草稿') end, s.seq, s.period_start
  from t join snapshot s on s.id = t.snapshot_id join project p on p.id = s.project_id;
end $$;
-- 存结果：running 记下导出任务；done 记下文件 token（返回换下来的旧文件）；retry 下一轮再试（十次后失败）；failed 直接失败（没开放阅读的另标出来）
create function snapshot_pdf_save(p_id uuid, p_status text, p_ticket text, p_token text, p_type text, p_file text, p_error text, p_perm boolean) returns text
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_status not in ('running','done','retry','failed') then raise exception '结果不对'; end if;
  if p_file is not null and p_file !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  select file_token into old from snapshot_pdf where snapshot_id = p_id;
  update snapshot_pdf set ticket = coalesce(left(p_ticket, 200), ticket), doc_token = coalesce(left(p_token, 200), doc_token), doc_type = coalesce(left(p_type, 20), doc_type),
    file_token = coalesce(p_file, file_token), error = left(p_error, 300), perm_denied = coalesce(p_perm, false), updated_at = now(),
    status = case when p_status = 'retry' then case when tries >= 10 then 'failed' else 'queued' end else p_status end
  where snapshot_id = p_id;
  return case when p_file is not null and old is distinct from p_file then old end;
end $$;
create function snapshot_pdf_file(p_snapshot uuid) returns text language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return (select file_token from snapshot_pdf where snapshot_id = p_snapshot and status = 'done');
end $$;

-- ---------- 三、云空间的文件夹：记在 path_param（drive_root 根文件夹，drive_folder:<期> 每期，drive_replaced 已替换，drive_check 自检） ----------
create function drive_folder_get(p_key text) returns text language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return (select value ->> 'token' from path_param where key = p_key and p_key ~ '^drive_');
end $$;
-- 记下新建的文件夹；同时有人建了的，以先记下的为准（接口层删掉自己多建的）
create function drive_folder_claim(p_key text, p_token text) returns text language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_key !~ '^drive_(root|replaced|check|folder:\d{4}-\d{2}-\d{2})$' or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件夹不对'; end if;
  insert into path_param (key, value) values (p_key, jsonb_build_object('token', p_token, 'at', now())) on conflict (key) do nothing;
  return (select value ->> 'token' from path_param where key = p_key);
end $$;
-- 文件夹在飞书上被删了的：忘掉，下次重建
create function drive_folder_forget(p_key text, p_token text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from path_param where key = p_key and p_key ~ '^drive_' and value ->> 'token' = p_token;
end $$;

select expose('material_save(uuid, text, text, text, bigint)', 'material_file(uuid)', 'material_upload_meta(uuid)',
  'snapshot_pdf_todo()', 'snapshot_pdf_save(uuid, text, text, text, text, text, text, boolean)', 'snapshot_pdf_file(uuid)',
  'drive_folder_get(text)', 'drive_folder_claim(text, text)', 'drive_folder_forget(text, text)');
