alter table hr_template add constraint hr_template_id_kind_unique unique(id,kind);
create table hr_invitation_default(
 kind text primary key check(kind in ('ra','ri','master','intern','phd')),
 template_id uuid not null,
 foreign key(template_id,kind) references hr_template(id,kind)
);
select seal('hr_invitation_default');

insert into hr_invitation_default(kind,template_id)
select kind,id from hr_template where name in (
 'RA · 自主研究 · 30 分钟 · 中文','RI · 简版 · 20 分钟 · 中文',
 '专硕 · 简版 · 20 分钟 · 中文','本科科研实习 · 简版 · 20 分钟 · 中文',
 '博士 / 直博 · 论文研读 · 30 分钟 · 中文'
)
on conflict(kind) do nothing;

create view api.hr_invitation_default as
select kind,template_id from hr_invitation_default where has_perm('hr.manage');
grant select on api.hr_invitation_default to app_api;

create function hr_set_invitation_default(p_kind text,p_template uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
 perform need_perm('hr.manage');
 if not exists(select 1 from hr_template where id=p_template and kind=p_kind) then
  raise exception '请选择此岗位的邀约模板';
 end if;
 insert into hr_invitation_default(kind,template_id) values(p_kind,p_template)
 on conflict(kind) do update set template_id=excluded.template_id;
end $$;

create function hr_send_default_invitations(p_candidates jsonb,p_base_url text,p_manual boolean default false)
returns int language plpgsql security definer set search_path=public as $$
declare item record; talent hr_talent; template hr_template; queued int:=0;
begin
 perform need_perm('hr.manage');
 if jsonb_typeof(p_candidates) is distinct from 'array' then raise exception '请选择候选人'; end if;
 if jsonb_array_length(p_candidates) not between 1 and 50
   or (p_manual is true and jsonb_array_length(p_candidates)<>1) then
  raise exception '请选择符合本次办理范围的候选人';
 end if;
 for item in select * from jsonb_to_recordset(p_candidates)
   as r(id uuid,revision int,template_id uuid,template_revision int) order by id
 loop
  select * into talent from hr_talent where id=item.id for update;
  if not found or talent.revision is distinct from item.revision or talent.state<>'screening'
    or talent.completed_at is not null
    or (p_manual is not true and talent.recommendation is distinct from 'interview') then
   raise exception '候选人状态已变化，请刷新后重新确认';
  end if;
  select m.* into template from hr_invitation_default d join hr_template m on m.id=d.template_id
    where d.kind=talent.kind for share of d,m;
  if not found then raise exception '有候选人的岗位尚未配置默认邀约模板'; end if;
  if template.id is distinct from item.template_id or template.revision is distinct from item.template_revision then
   raise exception '默认模板已变化，请刷新后重新确认';
  end if;
  perform hr_talent_action('approve_invite',talent.id,
    jsonb_build_object('template_id',template.id,'base_url',p_base_url),talent.revision);
  queued:=queued+1;
 end loop;
 return queued;
end $$;
select expose('hr_set_invitation_default(text,uuid)','hr_send_default_invitations(jsonb,text,boolean)');
