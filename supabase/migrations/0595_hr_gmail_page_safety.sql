-- 指南：已同步（人事使用指南的「人才筛选、入职与信息收集」一步，人事手册的 Gmail 授权与本机同步两节）
-- Gmail 同步分片：已有邮件不再被改写；大页可按体积拆成多次调用，最后一片才推进检查点。
-- hr_store_attachment 继续按 hr.manage 检查（0231 已统一人事函数的口径），这里写明以免被误读为 people.manage。
-- 邮件同步动作（Gmail 与本机 IMAP）统一只接受后台同步令牌，完整令牌一律拒绝；本文件重定义的函数仍是这一口径。
create or replace function hr_store_attachment(p_data jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare b bytea;rid uuid;nm text:=p_data->>'filename';mt text:=p_data->>'mime';mid uuid:=(p_data->>'mail_id')::uuid;begin
 perform need_perm('hr.manage');
 if length(coalesce(p_data->>'base64',''))>12000000 or nullif(btrim(nm),'') is null or length(nm)>180 or nm~E'[\\r\\n/\\\\]' then raise exception '附件名称或大小无效';end if;
 if mt not in('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','text/plain') then raise exception '仅接受PDF、DOCX、PNG、JPEG、TXT附件';end if;
 b:=decode(p_data->>'base64','base64');if b is null or octet_length(b)=0 or octet_length(b)>8388608 then raise exception '附件限8MB以内';end if;
 if mt='application/pdf' and substring(b from 1 for 5)<>convert_to('%PDF-','UTF8') or mt='image/png' and encode(substring(b from 1 for 8),'hex')<>'89504e470d0a1a0a' or mt='image/jpeg' and encode(substring(b from 1 for 2),'hex')<>'ffd8' or mt like 'application/vnd.%' and encode(substring(b from 1 for 2),'hex')<>'504b' then raise exception '附件内容与类型不匹配';end if;
 if mid is not null then select id into rid from hr_attachment where mail_id=mid and filename=nm and base64=p_data->>'base64';if rid is not null then return rid;end if;end if;
 insert into hr_attachment(mail_id,filename,mime,base64,bytes,created_by) values(mid,nm,mt,p_data->>'base64',octet_length(b),app_uid()) returning id into rid;return rid;
end $$;
select expose('hr_store_attachment(jsonb)');

-- 第四参数控制是否推进 Gmail 检查点：分片同步时前面的分片不推进，失败重跑也不会跳过后续分片。
drop function if exists hr_ingest_gmail_page(text,jsonb,jsonb);
create function hr_ingest_gmail_page(p_mailbox text,p_expected jsonb,p_page jsonb,p_advance boolean default true) returns int language plpgsql security definer set search_path=public as $$
declare prior jsonb;m jsonb;a jsonb;rid uuid;count_ int:=0;new_ boolean;begin
 perform need_perm('hr.manage');
 if nullif(p_mailbox,'') is null or length(p_mailbox)>200 or coalesce(p_page->'cursor'->>'history_id','') !~ '^[0-9]+$' or jsonb_typeof(p_page->'messages') is distinct from 'array' then raise exception '无效Gmail批次';end if;
 insert into hr_gmail_cursor(mailbox) values(p_mailbox) on conflict do nothing;
 select position into prior from hr_gmail_cursor where mailbox=p_mailbox for update;
 if prior is distinct from p_expected then raise exception 'Gmail同步进度变化，请刷新';end if;
 for m in select value from jsonb_array_elements(p_page->'messages') loop
  rid:=hr_import_mail(m->>'key',m->>'sender',m->>'subject',m->>'body');new_:=rid is not null;
  if rid is null then select id into rid from hr_mail where message_key=m->>'key';else count_:=count_+1;end if;
  if new_ then
   update hr_mail set thread_key=coalesce(nullif(m->>'thread_key',''),thread_key) where id=rid;
   if m->>'received_at' is not null then update hr_mail set received_at=(m->>'received_at')::timestamptz where id=rid;end if;
   for a in select value from jsonb_array_elements(coalesce(m->'attachments','[]')) loop perform hr_store_attachment(a||jsonb_build_object('mail_id',rid));end loop;
   if jsonb_array_length(coalesce(m->'attachment_issues','[]'))>0 then perform hr_mail_note(rid,(m->'attachment_issues')::text);end if;
  end if;
 end loop;
 if coalesce(p_advance,true) then update hr_gmail_cursor set position=p_page->'cursor',updated_at=now() where mailbox=p_mailbox;end if;
 return count_;
end $$;
select expose('hr_ingest_gmail_page(text,jsonb,jsonb,boolean)');
