create table hr_invitation(id uuid primary key default gen_random_uuid(),application_id uuid not null references hr_application,template_id uuid not null references hr_template,template_revision int not null,recipient text not null,subject text not null,body text not null,state text not null default 'queued' check(state in('queued','sending','sent','failed','cancelled')),note text,created_by uuid not null references app_user,created_at timestamptz not null default now(),sent_at timestamptz);
create unique index hr_invitation_pending on hr_invitation(application_id) where state in ('queued','sending');
select seal('hr_invitation');
create function hr_queue_invitation(p_application uuid,p_template uuid,p_note text) returns uuid language plpgsql security definer set search_path=public as $$
declare a hr_application;t hr_template;rid uuid;begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_application for update;select * into t from hr_template where id=p_template;
 if a.id is null or t.id is null or a.pause_invite or a.state not in('new','collecting') then raise exception '当前申请状态或模板不允许邀约';end if;
 if a.email is null or a.email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then raise exception '请核对候选人邮箱';end if;
 if exists(select 1 from hr_invitation where application_id=a.id and state in('queued','sending','failed')) then raise exception '已有发送或失败待核对记录，请先核对并取消原记录';end if;
 insert into hr_invitation(application_id,template_id,template_revision,recipient,subject,body,created_by) values(a.id,t.id,t.revision,a.email,'科研面试邀约',replace(t.body,'{{姓名}}',a.candidate_name)||E'\n'||coalesce(p_note,''),app_uid()) returning id into rid;
 perform hr_task(app_uid(),'application',a.id,'发送并核对邀约邮件');return rid;
end $$;
create function hr_take_invitation() returns setof hr_invitation language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('people.manage');
 update hr_work_item w set state='done' where w.text='发送并核对邀约邮件' and w.state='open' and exists(select 1 from hr_invitation m join hr_application a on a.id=m.application_id where m.application_id=w.object_id and m.state='queued' and (a.pause_invite or a.state not in('new','collecting')));
 update hr_invitation m set state='cancelled',note='申请已进入下游阶段或暂停邀约，自动取消待发邮件' from hr_application a where a.id=m.application_id and m.state='queued' and (a.pause_invite or a.state not in('new','collecting'));
 return query update hr_invitation set state='sending' where id=(select id from hr_invitation where state='queued' order by created_at for update skip locked limit 1) returning *;
end $$;
create function hr_finish_invitation(p_id uuid,p_ok boolean,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare m hr_invitation;a hr_application;begin
 perform need_perm('people.manage');select * into m from hr_invitation where id=p_id for update;
 if m.id is null or m.state<>'sending' or p_ok is null then raise exception '发信记录状态无效';end if;
 update hr_invitation set state=case when p_ok then 'sent' else 'failed' end,note=left(p_note,1000),sent_at=case when p_ok then now() end where id=p_id;
 if p_ok then
 select * into a from hr_application where id=m.application_id;
 if a.state in('new','collecting') and not a.pause_invite then perform hr_action('application',a.id,'invite',jsonb_build_object('template_id',m.template_id,'note','邮件服务已接受发送；'||coalesce(p_note,'')),a.revision);end if;
 update hr_work_item set state='done' where object_kind='application' and object_id=m.application_id and text='发送并核对邀约邮件' and state='open';
 end if;
end $$;
create function hr_cancel_invitation(p_id uuid,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare aid uuid;begin
 perform need_perm('people.manage');update hr_invitation set state='cancelled',note=left(p_note,1000) where id=p_id and state in('queued','failed') returning application_id into aid;
 if aid is null then raise exception '仅未发送或失败记录可以取消；发送中请先核对邮件服务';end if;
 update hr_work_item set state='done' where object_kind='application' and object_id=aid and text='发送并核对邀约邮件' and state='open';
end $$;
create view api.hr_invitation as select * from hr_invitation where has_perm('people.manage');
grant select on api.hr_invitation to app_api;
select expose('hr_queue_invitation(uuid,uuid,text)','hr_take_invitation()','hr_finish_invitation(uuid,boolean,text)','hr_cancel_invitation(uuid,text)');
