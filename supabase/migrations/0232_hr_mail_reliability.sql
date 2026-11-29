-- Keep structured source fields; never infer a university from a narrative using SQL.
create function hr_normalize_talent() returns trigger language plpgsql set search_path=public as $$
declare edu jsonb;school text;begin
 edu:=new.profile->'education';
 if jsonb_typeof(edu)='array' then
  select value into edu from jsonb_array_elements(edu) where jsonb_typeof(value)='object' order by coalesce((value->>'current')='true',false) desc limit 1;
 end if;
 school:=coalesce(nullif(btrim(new.profile->>'school'),''),nullif(btrim(new.profile->>'university'),''),nullif(btrim(new.profile->>'institution'),''),case when jsonb_typeof(edu)='object' then coalesce(edu->>'school',edu->>'university',edu->>'institution') end);
 if school is not null then new.profile:=new.profile||jsonb_build_object('school',left(school,300));end if;
 return new;end $$;
create trigger hr_normalize_talent before insert or update of profile on hr_talent for each row execute function hr_normalize_talent();
update hr_talent set profile=profile;

create table hr_mail_cursor(mailbox text primary key,uidvalidity text not null,last_uid bigint not null default 0,updated_at timestamptz not null default now(),check(last_uid>=0));
select seal('hr_mail_cursor');
create function hr_mail_checkpoint(p_mailbox text) returns jsonb language plpgsql security definer set search_path=public as $$
begin perform need_perm('hr.manage');return coalesce((select jsonb_build_object('uidvalidity',uidvalidity,'last_uid',last_uid) from hr_mail_cursor where mailbox=p_mailbox),'{}'::jsonb);end $$;
create function hr_ingest_mail_batch(p_data jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare cursor_ hr_mail_cursor;rid uuid;item jsonb;box text:=p_data->>'mailbox';validity text:=p_data->>'uidvalidity';uid_ bigint:=(p_data->>'uid')::bigint;expected bigint:=coalesce((p_data->>'expected_uid')::bigint,0);begin
 perform need_perm('hr.manage');
 if nullif(box,'') is null or length(box)>200 or validity !~ '^[0-9]+$' or uid_ is null or uid_<=0 then raise exception '无效邮件同步游标';end if;
 insert into hr_mail_cursor(mailbox,uidvalidity) values(box,validity) on conflict do nothing;
 select * into cursor_ from hr_mail_cursor where mailbox=box for update;
 if cursor_.uidvalidity<>validity then raise exception '邮箱UIDVALIDITY变化，需要管理员核对后重建同步进度';end if;
 if cursor_.last_uid>=uid_ then return null;end if;
 if cursor_.last_uid<>expected then raise exception '邮件同步进度变化，请重新获取批次';end if;
 rid:=hr_import_mail(p_data->'mail'->>'key',p_data->'mail'->>'sender',p_data->'mail'->>'subject',p_data->'mail'->>'body');
 if rid is null then select id into rid from hr_mail where message_key=p_data->'mail'->>'key';end if;
 for item in select value from jsonb_array_elements(coalesce(p_data->'mail'->'attachments','[]')) loop perform hr_store_attachment(item||jsonb_build_object('mail_id',rid));end loop;
 if jsonb_array_length(coalesce(p_data->'mail'->'attachment_issues','[]'))>0 then perform hr_mail_note(rid,(p_data->'mail'->'attachment_issues')::text);end if;
 update hr_mail_cursor set last_uid=uid_,updated_at=now() where mailbox=box;
 return rid;end $$;
select expose('hr_mail_checkpoint(text)','hr_ingest_mail_batch(jsonb)');

-- An interrupted SMTP call cannot safely be retried. Human reconciliation is explicit.
alter table hr_invitation add column sending_started_at timestamptz;
create function hr_invitation_claimed() returns trigger language plpgsql as $$
begin if new.state='sending' and old.state<>'sending' then new.sending_started_at:=now();end if;return new;end $$;
create trigger hr_invitation_claimed before update on hr_invitation for each row execute function hr_invitation_claimed();
create function hr_reconcile_invitation(p_id uuid,p_delivered boolean) returns void language plpgsql security definer set search_path=public as $$
declare m hr_invitation;begin perform need_perm('hr.manage');select * into m from hr_invitation where id=p_id for update;
 if m.id is null or m.state<>'sending' or coalesce(m.sending_started_at,m.created_at)>now()-interval '30 minutes' then raise exception '仅可核对超过30分钟未结束的发送记录';end if;
 if p_delivered is null then raise exception '请先核对发件箱投递记录';end if;
 perform hr_finish_invitation(p_id,p_delivered,'人事核对发件箱后确认状态；未自动重发');end $$;
select expose('hr_reconcile_invitation(uuid,boolean)');
-- Append metadata without changing existing column order.
create or replace view api.hr_invitation as select * from hr_invitation where has_perm('hr.manage');
alter table api_token drop constraint api_token_scope_check;
alter table api_token add constraint api_token_scope_check check(scope in('full','talent_ingest','mail_sync'));
create function create_hr_mail_token(p_name text,p_hash text,p_tail text,p_days int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin perform need_perm('hr.manage');rid:=create_api_token(p_name,p_hash,p_tail,true,p_days);update api_token set scope='mail_sync' where id=rid;return rid;end $$;
select expose('create_hr_mail_token(text,text,text,integer)');
create or replace view api.api_token as
 select t.id,t.user_id,u.name user_name,t.name,t.tail,t.can_write,t.created_at,t.expires_at,t.last_used_at,t.calls,t.revoked_at,
 (t.user_id=app_uid()) mine,(t.revoked_at is null and t.expires_at>now()) live,t.scope
 from api_token t join app_user u on u.id=t.user_id where app_role() is not null and (t.user_id=app_uid() or has_perm('user.manage'));
-- Mail delivery credentials belong to a deterministic host process, never the extraction model.
alter table api_token drop constraint api_token_scope_check;
alter table api_token add constraint api_token_scope_check check(scope in('full','talent_ingest','mail_sync','mail_delivery'));
create function create_hr_delivery_token(p_name text,p_hash text,p_tail text,p_days int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;begin perform need_perm('hr.manage');rid:=create_api_token(p_name,p_hash,p_tail,true,p_days);update api_token set scope='mail_delivery' where id=rid;return rid;end $$;
select expose('create_hr_delivery_token(text,text,text,integer)');
