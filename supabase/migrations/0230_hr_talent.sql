-- Talent and mailbox are separate from employee personnel records.
create table hr_attachment(id uuid primary key default gen_random_uuid(),mail_id uuid references hr_mail,filename text not null,mime text not null,base64 text not null,bytes int not null,created_by uuid not null references app_user,created_at timestamptz not null default now());
create table hr_talent(id uuid primary key default gen_random_uuid(),mail_id uuid unique references hr_mail,name text,email text,kind text check(kind in('ra','ri','master','intern','phd')),source text not null default 'manual' check(source in('manual','agent','import')),profile jsonb not null default '{}',recommendation text check(recommendation in('interview','decline','uncertain')),reason text,evidence jsonb not null default '[]',model text,state text not null default 'screening' check(state in('screening','declined','invitation_queued','awaiting_slots','recruiting')),owner_id uuid not null references app_user,application_id uuid unique references hr_application,revision int not null default 0,created_at timestamptz not null default now(),updated_at timestamptz not null default now());
select seal('hr_attachment','hr_talent');
alter table hr_mail add column analysis_state text not null default 'pending' check(analysis_state in('pending','extracted','ignored')),add column analysis_note text;
alter table hr_template add column attachment_ids uuid[] not null default '{}';
alter table hr_invitation add column attachment_ids uuid[] not null default '{}';
alter table hr_application add column talent_id uuid references hr_talent;
create index hr_mail_pending on hr_mail(received_at) where analysis_state='pending';
create view api.hr_talent as select t.*,m.subject,m.body mail_body,m.sender from hr_talent t left join hr_mail m on m.id=t.mail_id where has_perm('people.manage');
create view api.hr_mail_attachment as select id,mail_id,filename,mime,bytes,created_at from hr_attachment where has_perm('people.manage');
create view api.hr_mail_pending as select m.* from hr_mail m where has_perm('people.manage') and m.analysis_state='pending';
create or replace view api.hr_mail as select * from hr_mail where has_perm('people.manage');
create or replace view api.hr_template as select * from hr_template where has_perm('people.manage');
create or replace view api.hr_invitation as select * from hr_invitation where has_perm('people.manage');
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a) and (a.talent_id is null or exists(select 1 from hr_talent t where t.id=a.talent_id and t.application_id=a.id and t.state='recruiting'));
grant select on api.hr_talent,api.hr_mail_attachment,api.hr_mail_pending to app_api;

create function hr_store_attachment(p_data jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare b bytea;rid uuid;nm text:=p_data->>'filename';mt text:=p_data->>'mime';mid uuid:=(p_data->>'mail_id')::uuid;begin
 perform need_perm('people.manage');
 if length(coalesce(p_data->>'base64',''))>12000000 or nullif(btrim(nm),'') is null or length(nm)>180 or nm~E'[\\r\\n/\\\\]' then raise exception '附件名称或大小无效';end if;
 if mt not in('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','text/plain') then raise exception '仅接受PDF、DOCX、PNG、JPEG、TXT附件';end if;
 b:=decode(p_data->>'base64','base64');if b is null or octet_length(b)=0 or octet_length(b)>8388608 then raise exception '附件限8MB以内';end if;
 if mt='application/pdf' and substring(b from 1 for 5)<>convert_to('%PDF-','UTF8') or mt='image/png' and encode(substring(b from 1 for 8),'hex')<>'89504e470d0a1a0a' or mt='image/jpeg' and encode(substring(b from 1 for 2),'hex')<>'ffd8' or mt like 'application/vnd.%' and encode(substring(b from 1 for 2),'hex')<>'504b' then raise exception '附件内容与类型不匹配';end if;
 if mid is not null then select id into rid from hr_attachment where mail_id=mid and filename=nm and base64=p_data->>'base64';if rid is not null then return rid;end if;end if;
 insert into hr_attachment(mail_id,filename,mime,base64,bytes,created_by) values(mid,nm,mt,p_data->>'base64',octet_length(b),app_uid()) returning id into rid;return rid;
end $$;
create function hr_read_attachment(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin perform need_perm('people.manage');return(select jsonb_build_object('id',id,'filename',filename,'mime',mime,'base64',base64) from hr_attachment where id=p_id);end $$;
create function hr_save_invitation_template(p_id uuid,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;ids uuid[];begin
 perform need_perm('people.manage');select coalesce(array_agg(value::uuid),array[]::uuid[]) into ids from jsonb_array_elements_text(coalesce(p_data->'attachment_ids','[]'));
 if cardinality(ids)>5 or exists(select 1 from unnest(ids) as requested(id) where not exists(select 1 from hr_attachment a where a.id=requested.id and a.mail_id is null and a.mime in('image/png','image/jpeg'))) then raise exception '模板仅允许最多5个已上传的二维码图片附件';end if;
 rid:=hr_action('template',p_id,'save',p_data,p_revision);update hr_template set attachment_ids=ids where id=rid;return rid;
end $$;

create function hr_talent_action(p_action text,p_id uuid,p_data jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare t hr_talent;m hr_mail;a uuid;link jsonb;tmpl hr_template;rid uuid;v text;begin
 perform need_perm('people.manage');
 if p_action in('create','extract','save') and jsonb_typeof(coalesce(p_data->'profile','{}'::jsonb)) is distinct from 'object' then raise exception '资料摘要须为结构化对象';end if;
 if p_action in('create','extract') then
  if p_action='extract' then
   select * into m from hr_mail where id=(p_data->>'mail_id')::uuid for update;if m.id is null then raise exception '原邮件不存在';end if;
   select id into rid from hr_talent where mail_id=m.id;
   if rid is not null then return rid;end if;
   if m.analysis_state<>'pending' then raise exception '邮件已处理';end if;
   if coalesce(p_data->>'recommendation','') not in('interview','decline','uncertain') or nullif(btrim(p_data->>'reason'),'') is null or jsonb_typeof(p_data->'evidence') is distinct from 'array' or jsonb_array_length(p_data->'evidence')=0 or nullif(btrim(p_data->>'model'),'') is null then raise exception '智能体须提供建议、依据、证据数组和模型版本';end if;
  end if;
  insert into hr_talent(mail_id,name,email,kind,source,profile,recommendation,reason,evidence,model,owner_id) values(m.id,nullif(btrim(p_data->>'name'),''),nullif(btrim(p_data->>'email'),''),nullif(p_data->>'kind',''),case when p_action='extract' then 'agent' else 'manual' end,coalesce(p_data->'profile','{}'),p_data->>'recommendation',p_data->>'reason',coalesce(p_data->'evidence','[]'),p_data->>'model',coalesce(m.owner_id,app_uid())) returning id into rid;
  if m.id is not null then update hr_mail set analysis_state='extracted' where id=m.id;update hr_work_item set state='done' where object_kind='mail' and object_id=m.id and state='open';end if;
  perform hr_task(coalesce(m.owner_id,app_uid()),'talent',rid,'筛选新人才资料');return rid;
 end if;
 if p_action='ignore_mail' then
  select * into m from hr_mail where id=p_id for update;if m.id is null or m.analysis_state<>'pending' then raise exception '邮件不存在或已处理';end if;
  update hr_mail set analysis_state='ignored',analysis_note=left(p_data->>'note',1000) where id=p_id;
  update hr_work_item set state='done' where object_kind='mail' and object_id=p_id and state='open';return p_id;
 end if;
 select * into t from hr_talent where id=p_id for update;if t.id is null or t.revision is distinct from p_revision then raise exception '人才不存在或版本变化，请刷新';end if;
 if p_action='save' then
  if t.state<>'screening' then raise exception '已筛选资料请在对应流程办理';end if;
  update hr_talent set name=nullif(btrim(p_data->>'name'),''),email=nullif(btrim(p_data->>'email'),''),kind=nullif(p_data->>'kind',''),profile=coalesce(p_data->'profile',profile),revision=revision+1,updated_at=now() where id=t.id;return t.id;
 elsif p_action='decline' then
  if t.state<>'screening' then raise exception '当前不是待筛选状态';end if;
  update hr_talent set state='declined',revision=revision+1,updated_at=now() where id=t.id;update hr_work_item set state='done' where object_kind='talent' and object_id=t.id and state='open';return t.id;
 elsif p_action='cancel_invitation' then
  if t.state<>'invitation_queued' then raise exception '当前没有待核对邀约';end if;
  if exists(select 1 from hr_invitation where application_id=t.application_id and state='sending') then raise exception '发送中请先核对SMTP记录，不可直接取消';end if;
  update hr_invitation set state='cancelled',note='人事核对后取消；如重新发送需再次筛选确认' where application_id=t.application_id and state in('queued','failed');
  update hr_collection set revoked=true where application_id=t.application_id and not revoked;
  update hr_application set state='rejected' where id=t.application_id;
  update hr_work_item set state='done' where object_kind='talent' and object_id=t.id and state='open';
  update hr_talent set application_id=null,state='screening',revision=revision+1,updated_at=now() where id=t.id;
  perform hr_task(t.owner_id,'talent',t.id,'筛选新人才资料');return t.id;
 elsif p_action in('approve_invite','approve_offline') then
  if t.state<>'screening' or t.application_id is not null then raise exception '已筛选或已进入后续流程';end if;
  if nullif(btrim(t.name),'') is null or t.kind is null then raise exception '请补全候选人姓名和申请类别';end if;
  if t.email is null or t.email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then raise exception '请补全候选人邮箱';end if;
  if coalesce(p_data->>'base_url','') !~ '^https?://[^/]+$' then raise exception '请提供不含路径的中台访问地址';end if;
  if p_action='approve_invite' then
   select * into tmpl from hr_template where id=(p_data->>'template_id')::uuid;if tmpl.id is null or tmpl.kind<>t.kind then raise exception '请选择对应申请类别的邀约模板';end if;
  end if;
  a:=hr_action('application',null,'create',jsonb_build_object('candidate_name',t.name,'email',t.email,'kind',t.kind,'material_ref','人才库档案：'||t.id),0);
  update hr_application set talent_id=t.id,pause_invite=false,state='collecting' where id=a;
  link:=hr_create_collection(a);
  v:=(p_data->>'base_url')||'/#/hr-form/'||(link->>'token');
  if p_action='approve_invite' then
   insert into hr_invitation(application_id,template_id,template_revision,recipient,subject,body,created_by,attachment_ids) values(a,tmpl.id,tmpl.revision,t.email,'科研面试邀约',replace(replace(tmpl.body,'{{姓名}}',t.name),'{{时间收集链接}}',v)||case when position('{{时间收集链接}}' in tmpl.body)=0 then E'\n请选择未来十天的可用时间：'||v else '' end,app_uid(),tmpl.attachment_ids);
   perform hr_task(t.owner_id,'talent',t.id,'发送并核对人才邀约');
  end if;
  update hr_talent set state=case when p_action='approve_invite' then 'invitation_queued' else 'awaiting_slots' end,application_id=a,revision=revision+1,updated_at=now() where id=t.id;
  update hr_work_item set state='done' where object_kind='talent' and object_id=t.id and text='筛选新人才资料' and state='open';
  -- The capability URL is returned once; only the outgoing invitation snapshot persists it.
  insert into hr_event(object_kind,object_id,actor_id,action) values('talent',t.id,app_uid(),p_action);
  return t.id;
 end if;raise exception '未知人才操作';
end $$;
create function hr_talent_collection(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare t hr_talent;r jsonb;begin perform need_perm('people.manage');select * into t from hr_talent where id=p_id for update;
 if t.id is null or t.state<>'awaiting_slots' then raise exception '当前不能生成收集链接；已排队邮件请先核对';end if;
 r:=hr_create_collection(t.application_id);return r;
end $$;
-- Retain old recruitment entry points and rollback; only new talent-linked applications use this handoff.
alter function hr_finish_invitation(uuid,boolean,text) rename to hr_finish_invitation_before_talent;
revoke all on function hr_finish_invitation_before_talent(uuid,boolean,text) from public,app_api;
create function hr_finish_invitation(p_id uuid,p_ok boolean,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare m hr_invitation;tid uuid;begin
 perform need_perm('people.manage');select * into m from hr_invitation where id=p_id for update;select talent_id into tid from hr_application where id=m.application_id;
 if tid is null then perform hr_finish_invitation_before_talent(p_id,p_ok,p_note);return;end if;
 if m.state is distinct from 'sending' or p_ok is null then raise exception '发送状态无效';end if;
 update hr_invitation set state=case when p_ok then 'sent' else 'failed' end,note=left(p_note,1000),sent_at=case when p_ok then now() end where id=p_id;
 if p_ok then update hr_talent set state=case when state='invitation_queued' then 'awaiting_slots' else state end,revision=revision+1 where id=tid;update hr_work_item set state='done' where object_kind='talent' and object_id=tid and text='发送并核对人才邀约' and state='open';end if;
end $$;
alter function hr_public_submit(text,jsonb,text,text) rename to hr_public_submit_before_talent;
revoke all on function hr_public_submit_before_talent(text,jsonb,text,text) from public,app_api;
create function hr_public_submit(p_token text,p_slots jsonb,p_note text,p_direction text) returns void language plpgsql security definer set search_path=public as $$
declare aid uuid;tid uuid;begin
 select c.application_id,a.talent_id into aid,tid from hr_collection c join hr_application a on a.id=c.application_id where c.token_hash=md5(p_token);
 perform hr_public_submit_before_talent(p_token,p_slots,p_note,p_direction);
 if tid is not null then update hr_talent set state='recruiting',revision=revision+1,updated_at=now() where id=tid;end if;
end $$;
-- Relabel task links inside the originating trigger chain, respecting the task guard.
create function hr_talent_task_link() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.object_kind in('talent','mail') then update task set detail='请核对资料后办理。'||E'\n'||'#/hr/talent?case='||new.object_id::text||case when new.object_kind='mail' then '&tab=mail' else '' end where id=new.task_id;end if;return new;
end $$;
create trigger zz_hr_talent_task_link after insert on hr_work_item for each row execute function hr_talent_task_link();
select expose('hr_store_attachment(jsonb)','hr_read_attachment(uuid)','hr_save_invitation_template(uuid,jsonb,integer)','hr_talent_action(text,uuid,jsonb,integer)','hr_talent_collection(uuid)','hr_finish_invitation(uuid,boolean,text)','hr_public_submit(text,jsonb,text,text)');
create function hr_mail_note(p_id uuid,p_note text) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('people.manage');update hr_mail set analysis_note=left(p_note,4000) where id=p_id;end $$;
select expose('hr_mail_note(uuid,text)');
