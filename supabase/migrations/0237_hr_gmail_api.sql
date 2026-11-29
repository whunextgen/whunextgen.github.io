-- Gmail API history is distinct from IMAP UID/UIDVALIDITY; never reuse one cursor for the other.
create table hr_gmail_cursor(mailbox text primary key,position jsonb not null default '{}',updated_at timestamptz not null default now());
select seal('hr_gmail_cursor');
create function hr_gmail_checkpoint(p_mailbox text) returns jsonb language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');return coalesce((select position from hr_gmail_cursor where mailbox=p_mailbox),'{}');end $$;
create function hr_ingest_gmail_page(p_mailbox text,p_expected jsonb,p_page jsonb) returns int language plpgsql security definer set search_path=public as $$
declare prior jsonb;m jsonb;a jsonb;rid uuid;count_ int:=0;new_ boolean;begin
 perform need_perm('hr.manage');
 if nullif(p_mailbox,'') is null or length(p_mailbox)>200 or coalesce(p_page->'cursor'->>'history_id','') !~ '^[0-9]+$' or jsonb_typeof(p_page->'messages') is distinct from 'array' then raise exception '无效Gmail批次';end if;
 insert into hr_gmail_cursor(mailbox) values(p_mailbox) on conflict do nothing;
 select position into prior from hr_gmail_cursor where mailbox=p_mailbox for update;
 if prior is distinct from p_expected then raise exception 'Gmail同步进度变化，请刷新';end if;
 for m in select value from jsonb_array_elements(p_page->'messages') loop
  rid:=hr_import_mail(m->>'key',m->>'sender',m->>'subject',m->>'body');new_:=rid is not null;
  if rid is null then select id into rid from hr_mail where message_key=m->>'key';else count_:=count_+1;end if;
  if new_ and m->>'received_at' is not null then update hr_mail set received_at=(m->>'received_at')::timestamptz where id=rid;end if;
  for a in select value from jsonb_array_elements(coalesce(m->'attachments','[]')) loop perform hr_store_attachment(a||jsonb_build_object('mail_id',rid));end loop;
  if jsonb_array_length(coalesce(m->'attachment_issues','[]'))>0 then perform hr_mail_note(rid,(m->'attachment_issues')::text);end if;
 end loop;
 update hr_gmail_cursor set position=p_page->'cursor',updated_at=now() where mailbox=p_mailbox;return count_;
end $$;
select expose('hr_gmail_checkpoint(text)','hr_ingest_gmail_page(text,jsonb,jsonb)');
