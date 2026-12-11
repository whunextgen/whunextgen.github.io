-- #224 Gmail 同步后续：已存在的邮件不再被改写线程与附件；附件权限与建同步令牌口径一致。
-- 1) 重复邮件：hr_ingest_gmail_page 只为新导入的邮件写 thread_key、存附件。
--    同步令牌泄露时，已存在的 message_key 不再能改 thread_key 或追加附件。
create or replace function hr_ingest_gmail_page(p_mailbox text,p_expected jsonb,p_page jsonb) returns int language plpgsql security definer set search_path=public as $$
declare prior jsonb;m jsonb;a jsonb;rid uuid;count_ int:=0;new_ boolean;begin
 perform need_perm('hr.manage');
 if nullif(p_mailbox,'') is null or length(p_mailbox)>200 or coalesce(p_page->'cursor'->>'history_id','') !~ '^[0-9]+$' or jsonb_typeof(p_page->'messages') is distinct from 'array' then raise exception '无效Gmail批次';end if;
 insert into hr_gmail_cursor(mailbox) values(p_mailbox) on conflict do nothing;
 select position into prior from hr_gmail_cursor where mailbox=p_mailbox for update;
 if prior is distinct from p_expected then raise exception 'Gmail同步进度变化，请刷新';end if;
 for m in select value from jsonb_array_elements(p_page->'messages') loop
  rid:=hr_import_mail(m->>'key',m->>'sender',m->>'subject',m->>'body');new_:=rid is not null;
  if rid is null then select id into rid from hr_mail where message_key=m->>'key';else count_:=count_+1;end if;
  if rid is null then raise exception 'Gmail同步重复邮件无法定位，请核对';end if;
  -- 已存在的邮件一律不改：线程键、收件时间、附件都只在首次导入时写入。
  if new_ then
   if nullif(m->>'thread_key','') is not null then update hr_mail set thread_key=m->>'thread_key' where id=rid;end if;
   if m->>'received_at' is not null then update hr_mail set received_at=(m->>'received_at')::timestamptz where id=rid;end if;
   for a in select value from jsonb_array_elements(coalesce(m->'attachments','[]')) loop perform hr_store_attachment(a||jsonb_build_object('mail_id',rid));end loop;
  end if;
  if jsonb_array_length(coalesce(m->'attachment_issues','[]'))>0 then perform hr_mail_note(rid,(m->'attachment_issues')::text);end if;
 end loop;
 update hr_gmail_cursor set position=p_page->'cursor',updated_at=now() where mailbox=p_mailbox;return count_;
end $$;

-- 2) 附件权限：建同步令牌只要 hr.manage，读写附件原先只要 people.manage；改为两者任一即可。
--    函数体沿用 0230 原有校验，只替换权限判据，避免重复维护校验逻辑。
alter function hr_store_attachment(jsonb) rename to hr_store_attachment_perm_people;
alter function hr_read_attachment(uuid) rename to hr_read_attachment_perm_people;
revoke all on function hr_store_attachment_perm_people(jsonb),hr_read_attachment_perm_people(uuid) from public,app_api;
create function hr_mail_material_perm() returns void language plpgsql stable set search_path=public as $$
begin
 if not (has_perm('hr.manage') or has_perm('people.manage')) then raise exception '需要人事或人员档案权限';end if;
end $$;
select seal('hr_mail_material_perm()');
create function hr_store_attachment(p_data jsonb) returns uuid language plpgsql security definer set search_path=public as $$
begin
 perform hr_mail_material_perm();
 return hr_store_attachment_perm_people(p_data);
end $$;
create function hr_read_attachment(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
 perform hr_mail_material_perm();
 return hr_read_attachment_perm_people(p_id);
end $$;
select expose('hr_store_attachment(jsonb)','hr_read_attachment(uuid)');
