-- HR tasks now use the existing task/outbox chain; no global task.assign grant.
alter table hr_work_item add column task_id uuid unique references task;
alter table hr_application add column collection_on date,add column candidate_note text,add column first_note text,add column second_note text,add column score_reminded boolean not null default false;
create table hr_collection(id uuid primary key default gen_random_uuid(),application_id uuid not null references hr_application,token_hash text not null unique,expires_at timestamptz not null,revoked boolean not null default false,submitted_at timestamptz,created_at timestamptz not null default now());
select seal('hr_collection');
create function hr_sync_task() returns trigger language plpgsql security definer set search_path=public as $$
declare creator uuid; tid uuid; path text; prior_uid text:=current_setting('app.uid',true);
begin
 if tg_op='INSERT' then
  creator:=app_uid();
  if creator is null then
   if new.object_kind='application' then select owner_id into creator from hr_application where id=new.object_id;
   elsif new.object_kind='exit' then select owner_id into creator from hr_exit where id=new.object_id;
   end if;
  end if;
  if creator is null then raise exception '缺少业务任务发起人';end if;
  path:=case new.object_kind when 'application' then '/hr/recruit' when 'exit' then '/hr/exit' else '/hr/people' end;
  insert into task(title,detail,assignee,created_by) values('人事 · '||new.text,'请在业务办理页完成操作，系统将自动办结此任务。'||E'\n'||'#'||path||'?case='||new.object_id::text,new.assignee_id,creator) returning id into tid;
  new.task_id:=tid;
  if app_uid() is null then perform set_config('app.uid',creator::text,true);end if;
  perform notify_user(new.assignee_id,'待办：人事 · '||new.text||'。请打开任务管理 #/tasks/'||tid::text);
  perform set_config('app.uid',coalesce(prior_uid,''),true);
 elsif new.state is distinct from old.state then
  update task set status=case when new.state='done' then 'done' else 'open' end,closed_at=case when new.state='done' then now() end,closed_by=case when new.state='done' then app_uid() end,close_note=case when new.state='done' then '对应人事业务已处理' end where id=new.task_id;
 end if;
 return new;
end $$;
create trigger hr_task_sync before insert or update of state on hr_work_item for each row execute function hr_sync_task();
-- Backfill local/previous workflow tasks into the common task list.
do $$ declare w hr_work_item;creator uuid;tid uuid;begin
 for w in select * from hr_work_item where task_id is null loop
  select owner_id into creator from hr_application where id=w.object_id;
  if creator is null then select owner_id into creator from hr_exit where id=w.object_id;end if;
  creator:=coalesce(creator,w.assignee_id);
  insert into task(title,detail,assignee,created_by,status,closed_at) values('人事 · '||w.text,'请到人事专栏办理。',w.assignee_id,creator,case when w.state='done' then 'done' else 'open' end,case when w.state='done' then now() end) returning id into tid;
  update hr_work_item set task_id=tid where id=w.id;
 end loop;
end $$;
-- Generic completion cannot substitute for a teacher decision or workflow action.
create function hr_guard_task() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from hr_work_item where task_id=old.id) and (new.status is distinct from old.status or new.assignee is distinct from old.assignee or new.title is distinct from old.title or new.detail is distinct from old.detail) and pg_trigger_depth()<2 then raise exception '请在对应人事业务页办理审批或待办，不能直接修改业务任务';end if;
 return new;
end $$;
create trigger hr_task_guard before update on task for each row execute function hr_guard_task();

create function hr_create_collection(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare a hr_application; tok text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.pause_invite or a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled') then raise exception '当前申请不能发起收集，博士暂停须先解除';end if;
 update hr_collection set revoked=true where application_id=p_id;
 update hr_application set collection_on=app_today(),revision=revision+1 where id=p_id;
 insert into hr_collection(application_id,token_hash,expires_at) values(p_id,md5(tok),((app_today()+10)::timestamp at time zone 'Asia/Shanghai'));
 return jsonb_build_object('token',tok,'expires_on',app_today()+9);
end $$;
create function hr_revoke_collection(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform need_perm('people.manage');update hr_collection set revoked=true where application_id=p_id;end $$;
create function hr_public_form(p_token text) returns jsonb language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;
begin
 if length(p_token)<>64 then raise exception '链接失效';end if;
 select * into c from hr_collection where token_hash=md5(p_token) and not revoked and submitted_at is null and expires_at>now();
 if c.id is null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id;
 if a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled') then raise exception '当前阶段已关闭收集';end if;
 return jsonb_build_object('start_on',a.collection_on,'days',10,'duration',a.duration,'timezone','Asia/Shanghai');
end $$;
create function hr_public_submit(p_token text,p_slots jsonb,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare c hr_collection;a hr_application;prior text:=current_setting('app.uid',true);b timestamptz;e timestamptz;s jsonb;
begin
 perform hr_public_form(p_token);
 select * into c from hr_collection where token_hash=md5(p_token) for update;
 if c.revoked or c.submitted_at is not null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id for update;
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots)=0 or jsonb_array_length(p_slots)>400 or length(coalesce(p_note,''))>1000 then raise exception '请选择时段，备注不超过1000字';end if;
 for s in select value from jsonb_array_elements(p_slots) loop
  b:=(s->>'start')::timestamptz;e:=(s->>'end')::timestamptz;
  if b is null or e is null or b<now() or e-b<make_interval(mins=>a.duration) or (b at time zone 'Asia/Shanghai')::date<a.collection_on or (e at time zone 'Asia/Shanghai')::date>a.collection_on+9 then raise exception '时段超出收集窗口、已过期或不足面试时长';end if;
 end loop;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 update hr_application set slots=p_slots,first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null,candidate_note=p_note,state='judge1',revision=revision+1,score_reminded=false where id=a.id;
 perform set_config('app.uid',a.owner_id::text,true);
 perform hr_task(a.judge1_id,'application',a.id,'博士一选择可用时段');
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,a.owner_id,'candidate_form','候选人通过专用收集链接提交时段');
 perform set_config('app.uid',coalesce(prior,''),true);
 update hr_collection set submitted_at=now() where id=c.id;
end $$;

-- Extend the existing controlled action entry point, retaining original business functions.
alter function hr_action(text,uuid,text,jsonb,integer) rename to hr_action_v1;
revoke all on function hr_action_v1(text,uuid,text,jsonb,integer) from app_api,public;
create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid language plpgsql security definer set search_path=public as $$
declare a hr_application;ap hr_approval;rid uuid;d jsonb:=coalesce(p_payload,'{}');dim jsonb;who uuid;
begin
 if app_role() is null then raise exception '请先登录';end if;
 if p_kind='score' and p_action='submit' then
  select * into a from hr_application where id=(d->>'application_id')::uuid for update;
  if a.id is null or app_uid() not in (a.judge1_id,a.judge2_id) then raise exception '仅指定评委可以评价';end if;
  if a.state not in ('scheduled','scoring','first_approval') then raise exception '已进入二面或当前阶段不接受初面评价';end if;
  if d->'dimensions' is null or jsonb_typeof(d->'dimensions')<>'object' or (select count(*) from jsonb_each(d->'dimensions'))<>4 then raise exception '请填写四个维度';end if;
  for dim in select value from jsonb_each(d->'dimensions') loop if jsonb_typeof(dim)<>'number' or dim::text::numeric not between 1 and 5 then raise exception '维度须为1至5分';end if;end loop;
  if a.state='first_approval' then
   update hr_approval set state='returned',note='评价已更新，原材料失效，需重新送审',revision=revision+1 where object_id=a.id and object_kind='application' and state='pending';
   update hr_work_item set state='done' where object_kind='application' and object_id=a.id and assignee_id=a.approver_id and state='open';
  end if;
  insert into hr_score(application_id,judge_id,overall,bonus,dimensions,reason) values(a.id,app_uid(),(d->>'overall')::numeric,coalesce((d->>'bonus')::numeric,0),d->'dimensions',d->>'reason') on conflict(application_id,judge_id) do update set overall=excluded.overall,bonus=excluded.bonus,dimensions=excluded.dimensions,reason=excluded.reason,created_at=now() returning id into rid;
  update hr_application set state=case when state='first_approval' then 'scoring' else state end,revision=revision+1 where id=a.id;
  update hr_work_item set state='done' where object_kind='application' and object_id=a.id and assignee_id=app_uid() and text='提交初面评价' and state='open';
  if (select count(*) from hr_score where application_id=a.id)=2 and not exists(select 1 from hr_work_item where object_kind='application' and object_id=a.id and text='评价收齐，提交老师审批' and state='open') then perform hr_task(a.owner_id,'application',a.id,'评价收齐，提交老师审批');end if;
  insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,app_uid(),'score_submit',d::text);return rid;
 elsif p_kind='application' and p_action='urge_scores' then
  perform need_perm('people.manage');select * into a from hr_application where id=p_id for update;
  if a.state not in ('scheduled','scoring','first_approval') then raise exception '当前阶段不需要催评';end if;
  if exists(select 1 from hr_event where object_id=p_id and action='urge_scores' and created_at>now()-interval '1 hour') then raise exception '一小时内已催交，请稍后再试';end if;
  foreach who in array array[a.judge1_id,a.judge2_id] loop
   if not exists(select 1 from hr_score where application_id=p_id and judge_id=who) then
    if not exists(select 1 from hr_work_item where object_id=p_id and text='提交初面评价' and assignee_id=who and state='open') then perform hr_task(who,'application',p_id,'提交初面评价');
    else perform notify_user(who,'人事催交：请在任务管理完成初面评价');end if;
   end if;
  end loop;
  insert into hr_event(object_kind,object_id,actor_id,action) values('application',p_id,app_uid(),'urge_scores');return p_id;
 end if;
 if p_kind='application' and p_action='submit_first' then
  select * into a from hr_application where id=p_id for update;
  if a.state='scheduled' and a.confirmed_end<=now() then update hr_application set state='scoring' where id=p_id;end if;
 end if;
 rid:=hr_action_v1(p_kind,p_id,p_action,d,p_revision);
 if p_kind='application' then
  if p_action='first_slots' then update hr_application set first_note=left(d->>'note',1000) where id=p_id;
  elsif p_action='second_slots' then update hr_application set second_note=left(d->>'note',1000) where id=p_id;
  elsif p_action='confirm' then
   update hr_work_item set state='done' where object_id=p_id and object_kind='application' and state='open';
   update hr_application set score_reminded=false where id=p_id;
  elsif p_action='held' then update hr_application set score_reminded=true where id=p_id;
  elsif p_action in ('submit_first','second','submit_acceptance','onboard') then
   update hr_work_item set state='done' where object_id=p_id and object_kind='application' and assignee_id=app_uid() and state='open';
  end if;
 elsif p_kind='approval' then
  select * into ap from hr_approval where id=p_id;
  if ap.object_kind='application' and ap.state='approved' and ap.stage='acceptance' then select * into a from hr_application where id=ap.object_id;perform hr_task(a.owner_id,'application',a.id,'办理入职并核验原档案');
  elsif ap.object_kind='exit' and ap.state='approved' then perform hr_task((select owner_id from hr_exit where id=ap.object_id),'exit',ap.object_id,'组织离职交接与生效核验');end if;
 elsif p_kind='handover' and p_action='complete' then
  update hr_work_item set state='done' where object_kind='exit' and object_id=(select exit_id from hr_handover where id=p_id) and assignee_id=app_uid() and text='完成离职交接';
 elsif p_kind='exit' and p_action='verify' then update hr_work_item set state='done' where object_kind='exit' and object_id=p_id and state='open';
 end if;
 return rid;
end $$;
create function hr_process_due() returns void language plpgsql security definer set search_path=public as $$
declare a hr_application;who uuid;old_uid text:=current_setting('app.uid',true);
begin
 if app_uid() is not null then raise exception '仅服务身份可以执行定时提醒';end if;
 for a in select * from hr_application where state in ('scheduled','scoring','first_approval') and confirmed_end<=now() and not score_reminded for update skip locked loop
  perform set_config('app.uid',a.owner_id::text,true);
  foreach who in array array[a.judge1_id,a.judge2_id] loop
   if not exists(select 1 from hr_score where application_id=a.id and judge_id=who) and not exists(select 1 from hr_work_item where object_id=a.id and assignee_id=who and text='提交初面评价') then perform hr_task(who,'application',a.id,'提交初面评价');end if;
  end loop;
  update hr_application set score_reminded=true,state=case when state='scheduled' then 'scoring' else state end where id=a.id;
 end loop;
 perform set_config('app.uid',coalesce(old_uid,''),true);
end $$;
select expose('hr_action(text,uuid,text,jsonb,integer)','hr_create_collection(uuid)','hr_revoke_collection(uuid)','hr_public_form(text)','hr_public_submit(text,jsonb,text)','hr_process_due()');
revoke all on function hr_sync_task(),hr_guard_task() from public;
-- Expose new fields only through the existing object-checked view.
create or replace view api.hr_application as select a.* from hr_application a where hr_app_visible(a);
