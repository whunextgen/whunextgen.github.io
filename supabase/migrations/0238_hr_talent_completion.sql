-- Library completion is reversible and never changes an ongoing recruitment workflow.
alter table hr_talent add column completed_at timestamptz,add column completed_by uuid references app_user;
create function hr_complete_talent(p_id uuid,p_completed boolean,p_revision int) returns void language plpgsql security definer set search_path=public as $$
declare t hr_talent;begin
 perform need_perm('hr.manage');
 if p_completed is null then raise exception '请选择完成状态';end if;
 select * into t from hr_talent where id=p_id for update;
 if t.id is null or t.revision is distinct from p_revision then raise exception '人才不存在或版本变化，请刷新';end if;
 if p_completed=(t.completed_at is not null) then return;end if;
 update hr_talent set completed_at=case when p_completed then now() end,completed_by=case when p_completed then app_uid() end,revision=revision+1,updated_at=now() where id=p_id;
 if t.state='screening' then
  if p_completed then update hr_work_item set state='done' where object_kind='talent' and object_id=p_id and text='筛选新人才资料' and state='open';
  else perform hr_task(t.owner_id,'talent',p_id,'筛选新人才资料');end if;
 end if;
end $$;
select expose('hr_complete_talent(uuid,boolean,integer)');
create or replace view api.hr_talent as select t.id,t.mail_id,t.name,t.email,t.kind,t.source,t.profile,t.recommendation,t.reason,t.evidence,t.model,t.state,t.owner_id,t.application_id,t.revision,t.created_at,t.updated_at,m.subject,m.body mail_body,m.sender,t.category,t.completed_at,t.completed_by from hr_talent t left join hr_mail m on m.id=t.mail_id where has_perm('hr.manage');
