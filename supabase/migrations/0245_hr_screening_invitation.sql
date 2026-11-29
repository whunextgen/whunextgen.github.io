-- Explicitly selected candidates and a reviewed template are queued in one transaction.
create function hr_queue_screened_invitations(p_candidates jsonb,p_template uuid,p_template_revision int,p_base_url text)
returns int language plpgsql security definer set search_path=public as $$
declare item record; t hr_talent; template hr_template; queued int:=0;
begin
 perform need_perm('hr.manage');
 if jsonb_typeof(p_candidates) is distinct from 'array' or jsonb_array_length(p_candidates) not between 1 and 50 then
  raise exception '请选择 1 至 50 位候选人';
 end if;
 select * into template from hr_template where id=p_template for share;
 if not found or template.revision is distinct from p_template_revision then raise exception '邀约模板已变更，请刷新后核对'; end if;
 if template.kind='phd' then raise exception '博士邀约须逐人办理'; end if;
 for item in select * from jsonb_to_recordset(p_candidates) as r(id uuid,revision int) order by id loop
  select * into t from hr_talent where id=item.id for update;
  if not found or t.revision is distinct from item.revision or t.state<>'screening'
    or t.completed_at is not null or t.kind is distinct from template.kind
    or t.recommendation is distinct from 'interview' then
   raise exception '候选人状态、筛选建议或岗位已变化，请刷新后重新核对';
  end if;
  perform hr_talent_action('approve_invite',t.id,jsonb_build_object('template_id',template.id,'base_url',p_base_url),t.revision);
  queued:=queued+1;
 end loop;
 return queued;
end $$;
select expose('hr_queue_screened_invitations(jsonb,uuid,integer,text)');

alter table hr_application add column closed_at timestamptz, add column closed_by uuid references app_user;
create or replace view api.hr_application as
select a.* from hr_application a where hr_app_visible(a) and
 (a.talent_id is null or exists(select 1 from hr_talent t where t.id=a.talent_id and t.application_id=a.id and t.state='recruiting'));

create function hr_close_interview(p_id uuid,p_revision int,p_note text) returns void
language plpgsql security definer set search_path=public as $$
declare a hr_application;
begin
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id for update;
 if not found or a.revision is distinct from p_revision or a.state in ('rejected','completed') then
  raise exception '流程已结束或版本变化，请刷新';
 end if;
 update hr_application set state='rejected',closed_at=now(),closed_by=app_uid(),revision=revision+1 where id=p_id;
 update hr_collection set revoked=true where application_id=p_id and not revoked;
 update hr_invitation set state='cancelled',note='人事关闭面试流程' where application_id=p_id and state='queued';
 update hr_approval set state='returned',note='人事关闭面试流程',revision=revision+1
 where object_kind='application' and object_id=p_id and state='pending';
 update hr_work_item set state='done' where state='open' and
  (object_kind='application' and object_id=p_id or object_kind='talent' and object_id=a.talent_id);
 update hr_talent set state='recruiting',revision=revision+1,updated_at=now()
 where application_id=p_id and state<>'recruiting';
 insert into hr_event(object_kind,object_id,actor_id,action,note)
 values('application',p_id,app_uid(),'close_interview',nullif(left(btrim(p_note),1000),''));
end $$;
select expose('hr_close_interview(uuid,integer,text)');

create function hr_keep_interview_closed() returns trigger language plpgsql set search_path=public as $$
begin
 if old.closed_at is not null and new.state<>'rejected' then raise exception '此面试流程已关闭'; end if;
 return new;
end $$;
create trigger hr_keep_interview_closed before update on hr_application
for each row execute function hr_keep_interview_closed();

create or replace view api.hr_talent as
select t.id,t.mail_id,t.name,t.email,t.kind,t.source,t.profile,t.recommendation,t.reason,t.evidence,t.model,t.state,t.owner_id,t.application_id,t.revision,t.created_at,t.updated_at,m.subject,m.body mail_body,m.sender,t.category,t.completed_at,t.completed_by,
 a.revision application_revision,a.closed_at application_closed_at
from hr_talent t left join hr_mail m on m.id=t.mail_id
left join hr_application a on a.id=t.application_id
where has_perm('hr.manage');
