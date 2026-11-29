
-- Link follow-ups to a unique existing applicant; retain the original message and attachments.
alter table hr_mail add column related_talent_id uuid references hr_talent on delete set null;
create function hr_mail_link_candidate(p_id uuid,p_email text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare m hr_mail; target uuid; matches int;
begin
 perform need_perm('hr.manage');
 select * into m from hr_mail where id=p_id and analysis_state='pending' for update;
 if not found then return null; end if;
 select count(*),(array_agg(t.id))[1] into matches,target
 from hr_talent t left join hr_mail root on root.id=t.mail_id
 where not coalesce(t.profile @> '{"test_only":true}',false)
 and ((m.thread_key is not null and m.thread_key not like 'subject:%' and
  (root.thread_key=m.thread_key or root.message_key=m.thread_key))
  or lower(t.email)=lower(coalesce(p_email,case when m.subject !~* '^(fwd?|转发)[[:space:]]*[:：]' then
   substring(m.sender from '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}') end)));
 if matches<>1 then return null; end if;
 update hr_mail set related_talent_id=target,analysis_state='extracted',extraction_error=null where id=p_id;
 update hr_work_item set state='done' where object_kind='mail' and object_id=p_id and state='open';
 return target;
end $$;
select expose('hr_mail_link_candidate(uuid,text)');
create or replace view api.hr_mail as
select m.id,m.message_key,m.sender,m.subject,m.body,m.received_at,m.application_id,m.owner_id,
 m.analysis_state,m.analysis_note,m.extraction_error,m.extraction_attempts,m.thread_key,m.in_reply_to,m.references_header,
 coalesce(case when m.thread_key not like 'subject:%' then m.thread_key end,m.message_key) conversation_key,
 exists(select 1 from hr_talent t where t.mail_id=m.id) has_talent,m.related_talent_id
from hr_mail m where has_perm('hr.manage');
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
  update hr_mail set thread_key=coalesce(nullif(m->>'thread_key',''),thread_key) where id=rid;
  if new_ and m->>'received_at' is not null then update hr_mail set received_at=(m->>'received_at')::timestamptz where id=rid;end if;
  for a in select value from jsonb_array_elements(coalesce(m->'attachments','[]')) loop perform hr_store_attachment(a||jsonb_build_object('mail_id',rid));end loop;
  if jsonb_array_length(coalesce(m->'attachment_issues','[]'))>0 then perform hr_mail_note(rid,(m->'attachment_issues')::text);end if;
 end loop;
 update hr_gmail_cursor set position=p_page->'cursor',updated_at=now() where mailbox=p_mailbox;return count_;
end $$;
create or replace view api.hr_onboarding as
select o.id,o.application_id,o.person_id,o.owner_id,o.stage,o.revision,o.created_at,o.completed_at,
 p.name,p.kind,p.user_id,o.agreement_status,o.confidentiality_status,o.personnel_confirmed
from hr_onboarding o join person p on p.id=o.person_id
where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());

alter function hr_private_contract(text,uuid,uuid,jsonb) rename to hr_private_contract_before_materials;
revoke all on function hr_private_contract_before_materials(text,uuid,uuid,jsonb) from public,app_api;
create function hr_private_contract(p_action text,p_person uuid,p_id uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
 if not hr_material_access() then raise exception '仅指定资料经办可操作合同'; end if;
 if p_action='upload' then
  perform 1 from hr_onboarding where id=p_id and owner_id=app_uid() and agreement_status='signed'
    and confidentiality_status='signed' and personnel_confirmed for update;
  if not found then raise exception '请先确认入职材料'; end if;
 end if;
 return hr_private_contract_before_materials(p_action,p_person,p_id,p_data);
end $$;
select expose('hr_private_contract(text,uuid,uuid,jsonb)');
