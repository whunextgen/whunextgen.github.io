alter table hr_talent add column screening_list text
 check(screening_list in ('passed','failed','review'));

create function hr_generate_screening_lists() returns void
language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('hr.manage');
 update hr_talent t set screening_list=case
   when t.state='declined' then 'failed'
   when t.state in ('invitation_queued','awaiting_slots','recruiting') then 'passed'
   when t.recommendation='interview' then 'passed'
   when t.recommendation='decline' then 'failed'
   else 'review' end
 where t.completed_at is null or t.screening_list is null;
end $$;

create function hr_complete_screening_list(p_candidates jsonb,p_list text) returns int
language plpgsql security definer set search_path=public as $$
declare item record; t hr_talent; done int:=0;
begin
 perform need_perm('hr.manage');
 if jsonb_typeof(p_candidates) is distinct from 'array' or jsonb_array_length(p_candidates) not between 1 and 50
   or p_list is null or p_list not in ('passed','failed','review') then
  raise exception '请选择同一名单中的 1 至 50 人';
 end if;

 for item in select * from jsonb_to_recordset(p_candidates) as r(id uuid,revision int) order by id loop
  select * into t from hr_talent where id=item.id for update;
  if not found or t.revision is distinct from item.revision or t.completed_at is not null
    or (case when t.state='declined' then 'failed'
      when t.state in ('invitation_queued','awaiting_slots','recruiting') then 'passed'
      else coalesce(t.screening_list,'review') end) is distinct from p_list then
   raise exception '名单已变化，请刷新后重新核对';
  end if;
  if p_list='failed' and t.state='screening' then
   perform hr_talent_action('decline',t.id,'{}'::jsonb,t.revision);
   t.revision:=t.revision+1;
  end if;
  perform hr_complete_talent(t.id,true,t.revision);
  done:=done+1;
 end loop;
 return done;
end $$;
select expose('hr_generate_screening_lists()','hr_complete_screening_list(jsonb,text)');

create or replace view api.hr_talent as
select t.id,t.mail_id,t.name,t.email,t.kind,t.source,t.profile,t.recommendation,t.reason,t.evidence,t.model,t.state,t.owner_id,t.application_id,t.revision,t.created_at,t.updated_at,m.subject,m.body mail_body,m.sender,t.category,t.completed_at,t.completed_by,
 a.revision application_revision,a.closed_at application_closed_at,t.screening_list
from hr_talent t left join hr_mail m on m.id=t.mail_id
left join hr_application a on a.id=t.application_id
where has_perm('hr.manage');
