alter table hr_invitation add column resend_of uuid unique references hr_invitation;
create or replace view api.hr_invitation as select * from hr_invitation where has_perm('people.manage');

create function hr_resend_invitation(p_id uuid,p_confirmed boolean) returns uuid
language plpgsql security definer set search_path=public as $$
declare original hr_invitation; application hr_application; new_id uuid;
begin
 perform need_perm('hr.manage');
 if p_confirmed is distinct from true then raise exception '请先确认重新发送'; end if;
 select * into original from hr_invitation where id=p_id;
 if original.id is null then raise exception '邀约不存在'; end if;
 select * into application from hr_application where id=original.application_id for update;
 if original.state not in ('sent','failed') or application.pause_invite
    or application.state not in ('new','collecting') then
   raise exception '当前阶段不能重发邀约';
 end if;
 if exists(select 1 from hr_invitation where resend_of=p_id or
   (application_id=application.id and state in ('queued','sending'))) then
   raise exception '已有重发记录或待发送邮件，请刷新';
 end if;
 if not exists(select 1 from hr_collection where application_id=application.id
   and token_hash=md5(substring(original.body from '/#/hr-form/([a-f0-9]{64})'))
   and not revoked and submitted_at is null and expires_at>now()) then
   raise exception '原选时链接已失效，请使用有效链接重新安排邀约';
 end if;
 insert into hr_invitation(application_id,template_id,template_revision,recipient,subject,body,created_by,attachment_ids,resend_of)
 values(application.id,original.template_id,original.template_revision,original.recipient,original.subject,original.body,app_uid(),original.attachment_ids,original.id)
 returning id into new_id;
 return new_id;
end $$;
select expose('hr_resend_invitation(uuid,boolean)');
