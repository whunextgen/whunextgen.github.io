-- 0679 申请成立研究单元可以附文件：开题 PDF、图（反馈 100104）
--   文件存在正则的飞书云空间，单独一个只有正则能进的文件夹（不放全员可读的「正则会议材料」），页面只拿到五分钟有效的本站签名链接，视图不给云空间的文件编号。
--   类型和大小：PDF 不超过 50MB，图片 PNG、JPG 不超过 20MB，一份申请至多 10 个。由数据库核对，页面只做提示。
--   谁能传：申请人，申请还没成立时（待同意、表决中、已退回都可以）。谁能删：申请人；表决中的只能加，不能删。
--   谁能看：与申请相同（api.unit_apply），另加要对它投票的联席会议有表决权成员；成立后随申请说明一起公开给中心成员。
--   删掉的、申请撤回的，由定时任务从云空间删掉（unit_file_drop_take），不挪到全员可读的「已替换」。
-- 指南：已同步（web/src/guide.tsx「研究单元」、docs/manual/member.md、unit-owner.md）
create table if not exists unit_apply_file (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references project(id) on delete cascade,
  file_token  text not null check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  name        text not null check (length(name) between 1 and 200),
  kind        text not null check (kind in ('pdf', 'png', 'jpg')),
  size        bigint not null check (size > 0),
  uploaded_by uuid not null references app_user(id),
  uploaded_at timestamptz not null default now()
);
create index if not exists unit_apply_file_project on unit_apply_file (project_id, uploaded_at);
create table if not exists unit_apply_file_drop (file_token text primary key, at timestamptz not null default now(), tries int not null default 0);
select seal('unit_apply_file', 'unit_apply_file_drop');
drop trigger if exists audit on unit_apply_file;
create trigger audit after insert or update or delete on unit_apply_file for each row execute function trg_audit();

create or replace function trg_unit_apply_file_retire() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into unit_apply_file_drop (file_token) values (old.file_token) on conflict do nothing;
  return null;
end $$;
drop trigger if exists retire on unit_apply_file;
create trigger retire after delete on unit_apply_file for each row execute function trg_unit_apply_file_retire();

create or replace function unit_apply_visible(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app_role() is not null and exists (select 1 from project p where p.id = p_unit and p.applied_at is not null and p.layer = 'paper' and p.active
    and (not p.proposed or p.owner_id = app_uid() or has_perm('budget.evaluate') or has_perm('budget.setup') or can_manage_project(p.parent_id) or has_perm('budget.project', p.parent_id)
         or council_voter(app_uid())))
$$;
create or replace function unit_apply_can_attach(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app_uid() is not null and exists (select 1 from project p where p.id = p_unit and p.layer = 'paper' and p.active and p.proposed and p.applied_at is not null and p.owner_id = app_uid())
$$;
create or replace function unit_apply_voting(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from motion where ref_kind = 'unit' and ref_id = p_unit and status = 'voting')
$$;
revoke all on function unit_apply_visible(uuid), unit_apply_can_attach(uuid), unit_apply_voting(uuid) from public;
grant execute on function unit_apply_visible(uuid), unit_apply_can_attach(uuid), unit_apply_voting(uuid) to app_api;

-- 传之前先问：不能传的不白传。返回起名用的单元编号
create or replace function unit_file_check(p_unit uuid, p_name text, p_kind text, p_size bigint) returns table (label text)
language plpgsql security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not unit_apply_can_attach(p_unit) then raise exception '附件由申请人在研究单元成立以前上传' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('pdf', 'png', 'jpg') then raise exception '附件只收 PDF、PNG、JPG'; end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception '文件没有名字'; end if;
  if p_size is null or p_size <= 0 then raise exception '文件是空的'; end if;
  if p_kind = 'pdf' and p_size > 50 * 1024 * 1024 then raise exception 'PDF 不超过 50MB'; end if;
  if p_kind <> 'pdf' and p_size > 20 * 1024 * 1024 then raise exception '图片不超过 20MB'; end if;
  if (select count(*) from unit_apply_file f where f.project_id = p_unit) >= 10 then raise exception '一份申请至多附 10 个文件，请先删掉不用的'; end if;
  return query select p.code from project p where p.id = p_unit;
end $$;
create or replace function unit_file_save(p_unit uuid, p_token text, p_name text, p_kind text, p_size bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform 1 from project where id = p_unit for update;
  perform unit_file_check(p_unit, p_name, p_kind, p_size);
  insert into unit_apply_file (project_id, file_token, name, kind, size, uploaded_by)
  values (p_unit, p_token, left(btrim(p_name), 200), p_kind, p_size, app_uid()) returning id into v;
  return v;
end $$;
create or replace function unit_file_get(p_id uuid) returns table (file_token text, name text, kind text)
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return query select f.file_token, f.name, f.kind from unit_apply_file f where f.id = p_id and unit_apply_visible(f.project_id);
end $$;
create or replace function unit_file_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f unit_apply_file;
begin
  select * into f from unit_apply_file where id = p_id for update;
  if not found or not unit_apply_visible(f.project_id) then raise exception '没有这个附件'; end if;
  if not unit_apply_can_attach(f.project_id) then raise exception '附件由申请人在研究单元成立以前删除' using errcode = '42501'; end if;
  if unit_apply_voting(f.project_id) then raise exception '这份申请正在联席会议表决，表决结束前附件只能加，不能删'; end if;
  delete from unit_apply_file where id = p_id;
end $$;
select expose('unit_file_check(uuid, text, text, bigint)', 'unit_file_save(uuid, text, text, text, bigint)', 'unit_file_get(uuid)', 'unit_file_delete(uuid)');

create or replace view api.unit_apply_file as
  select f.id, f.project_id, f.name, f.kind, f.size, (select u.name from app_user u where u.id = f.uploaded_by) as uploaded_by_name, f.uploaded_at,
         (unit_apply_can_attach(f.project_id) and not unit_apply_voting(f.project_id)) as can_delete
  from unit_apply_file f where unit_apply_visible(f.project_id);
grant select on api.unit_apply_file to app_api;

-- 存放：单独的文件夹 drive_apply，建在正则自己的云空间根目录下，不放进「正则会议材料」——那里全员大群可读，会让没成立的申请被所有人看到
do $d$
declare f text := pg_get_functiondef('public.drive_folder_claim(text, text)'::regprocedure); g text;
begin
  g := replace(f, '^drive_(root|', '^drive_(apply|root|');
  if g = f then raise exception '云空间文件夹的名单没有改上'; end if;
  execute g;
end $d$;
-- 删掉的文件：取一批（至多试 5 次），从云空间删掉后销账
create or replace function unit_file_drop_take() returns table (file_token text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query update unit_apply_file_drop d set tries = d.tries + 1
    where d.file_token in (select k.file_token from unit_apply_file_drop k where k.tries < 5 order by k.at limit 20 for update skip locked) returning d.file_token;
end $$;
create or replace function unit_file_drop_done(p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from unit_apply_file_drop where file_token = p_token;
end $$;
select expose('unit_file_drop_take()', 'unit_file_drop_done(text)');
