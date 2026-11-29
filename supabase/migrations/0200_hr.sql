-- Additive HR workflows. No changes to existing roles, person write paths or login.
create table hr_application (
 id uuid primary key default gen_random_uuid(), candidate_name text not null check(length(btrim(candidate_name)) between 1 and 100),
 email text, kind text not null check(kind in ('phd','ra','ri','master','intern')), direction text, material_ref text,
 owner_id uuid not null references app_user, second_manager_id uuid not null references app_user, approver_id uuid not null references app_user,
 judge1_id uuid not null references app_user, judge2_id uuid not null references app_user, check(judge1_id<>judge2_id),
 state text not null default 'new', revision int not null default 0, duration int not null default 30 check(duration between 10 and 180),
 slots jsonb not null default '[]', first_slots jsonb not null default '[]', second_slots jsonb not null default '[]',
 confirmed_start timestamptz, confirmed_end timestamptz, second_on date, second_result text,
 person_id uuid references person, joined_on date, pause_invite boolean not null default false, created_at timestamptz not null default now()
);
create table hr_score(id uuid primary key default gen_random_uuid(),application_id uuid not null references hr_application,judge_id uuid not null references app_user,overall numeric not null check(overall between 1 and 5),bonus numeric not null default 0 check(bonus between 0 and 5),dimensions jsonb not null,reason text not null check(length(btrim(reason))>0),created_at timestamptz not null default now(),unique(application_id,judge_id));
create table hr_record(id uuid primary key default gen_random_uuid(),person_id uuid not null references person,kind text not null check(kind in ('contract','attendance','dual','project','assessment')),data jsonb not null,state text not null default 'recorded',revision int not null default 0,created_at timestamptz not null default now());
create table hr_exit(id uuid primary key default gen_random_uuid(),person_id uuid not null references person,owner_id uuid not null references app_user,approver_id uuid not null references app_user,kind text not null check(kind in ('voluntary','dismissal')),effective_on date not null,public_note text not null,internal_note text,state text not null default 'draft',revision int not null default 0,created_at timestamptz not null default now());
create table hr_handover(id uuid primary key default gen_random_uuid(),exit_id uuid not null references hr_exit,title text not null check(length(btrim(title))>0),assignee_id uuid not null references app_user,done boolean not null default false,note text);
create table hr_approval(id uuid primary key default gen_random_uuid(),object_kind text not null,object_id uuid not null,stage text not null,approver_id uuid not null references app_user,requested_by uuid not null references app_user,state text not null default 'pending',revision int not null default 0,snapshot jsonb not null,note text,created_at timestamptz not null default now(),decided_at timestamptz);
create unique index hr_one_pending on hr_approval(object_kind,object_id,stage) where state='pending';
create table hr_work_item(id uuid primary key default gen_random_uuid(),text text not null,assignee_id uuid not null references app_user,object_kind text not null,object_id uuid not null,state text not null default 'open',created_at timestamptz not null default now());
create table hr_event(id uuid primary key default gen_random_uuid(),object_kind text not null,object_id uuid not null,actor_id uuid not null references app_user,action text not null,note text,created_at timestamptz not null default now());
create table hr_reminder(id uuid primary key default gen_random_uuid(),record_id uuid not null references hr_record,person_id uuid not null references person,kind text not null,due_on date not null,state text not null default 'pending',note text,unique(record_id,kind));
create table hr_template(id uuid primary key default gen_random_uuid(),name text not null,kind text not null,body text not null,revision int not null default 0);
select seal('hr_application','hr_score','hr_record','hr_exit','hr_handover','hr_approval','hr_work_item','hr_event','hr_reminder','hr_template');

create function hr_teacher(p_id uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from person p join app_user u on u.id=p.user_id where u.id=p_id and u.active and p.kind='teacher' and p.status in ('active','offroll'))
$$;
create function hr_app_visible(a hr_application) returns boolean language sql stable security definer set search_path=public as $$
 select app_role() is not null and (has_perm('people.manage') or app_uid() in (a.judge1_id,a.judge2_id,a.second_manager_id) or exists(select 1 from hr_approval x where x.object_kind='application' and x.object_id=a.id and x.approver_id=app_uid()))
$$;
create function hr_check_slots(p_slots jsonb,p_parent jsonb,p_duration int) returns void language plpgsql as $$
declare s jsonb; b timestamptz; e timestamptz;
begin
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots)=0 or jsonb_array_length(p_slots)>100 then raise exception '时段必须为1至100项'; end if;
 for s in select value from jsonb_array_elements(p_slots) loop
  b:=(s->>'start')::timestamptz;e:=(s->>'end')::timestamptz;
  if b is null or e is null or e-b<make_interval(mins=>p_duration) or b<now() then raise exception '时段已过期或时长不足'; end if;
  if p_parent is null then
   if (b at time zone 'Asia/Shanghai')::date<app_today() or (e at time zone 'Asia/Shanghai')::date>app_today()+9 then raise exception '时段超出十天收集范围';end if;
  elsif not exists(select 1 from jsonb_array_elements(p_parent) t where (t->>'start')::timestamptz<=b and (t->>'end')::timestamptz>=e) then raise exception '时段超出上游范围';end if;
 end loop;
end $$;
create function hr_task(p_who uuid,p_kind text,p_id uuid,p_text text) returns void language plpgsql as $$
begin
 if not exists(select 1 from app_user where id=p_who and active) then raise exception '处理人已停用或不存在';end if;
 insert into hr_work_item(text,assignee_id,object_kind,object_id) values(p_text,p_who,p_kind,p_id);
end $$;

create function hr_action(p_kind text,p_id uuid,p_action text,p_payload jsonb,p_revision int) returns uuid
language plpgsql security definer set search_path=public as $$
declare a hr_application; x hr_exit; r hr_record; ap hr_approval; h hr_handover; t hr_template; rid uuid:=p_id; uid uuid:=app_uid(); mgr boolean:=has_perm('people.manage'); d jsonb:=coalesce(p_payload,'{}'); next_state text; who uuid; n numeric; item jsonb; person_ person; ds date; de date; decision text;
begin
 if app_role() is null then raise exception '请先登录' using errcode='42501'; end if;
 if jsonb_typeof(d)<>'object' or length(d::text)>100000 then raise exception '无效或过大的请求';end if;
 if p_kind='application' then
  if p_action='create' then
   perform need_perm('people.manage');
   if not hr_teacher((d->>'approver_id')::uuid) or (d->>'approver_id')::uuid=uid then raise exception '请选择有效老师，且不能自批'; end if;
   insert into hr_application(candidate_name,email,kind,direction,material_ref,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,duration,pause_invite)
   values(d->>'candidate_name',d->>'email',d->>'kind',d->>'direction',d->>'material_ref',uid,(d->>'second_manager_id')::uuid,(d->>'approver_id')::uuid,(d->>'judge1_id')::uuid,(d->>'judge2_id')::uuid,coalesce((d->>'duration')::int,30),d->>'kind'='phd') returning id into rid;
   if exists(select 1 from hr_application z where z.id=rid and (not exists(select 1 from app_user where id=z.judge1_id and active) or not exists(select 1 from app_user where id=z.judge2_id and active) or not exists(select 1 from app_user where id=z.second_manager_id and active))) then raise exception '处理人不存在或停用';end if;
  else
   select * into a from hr_application where id=p_id for update;
   if a.id is null or not hr_app_visible(a) then raise exception '无权办理此申请' using errcode='42501';end if;
   if a.revision<>p_revision then raise exception '版本已变化，请刷新';end if;
   next_state:=a.state;
   if p_action='resume' then
    if not mgr or a.state not in ('new','collecting') then raise exception '当前状态或权限不允许解除暂停';end if;
    update hr_application set pause_invite=false where id=p_id;
   elsif p_action='update' then
    if not mgr or a.state not in ('new','collecting') then raise exception '当前状态或权限不允许修改';end if;
    update hr_application set candidate_name=coalesce(d->>'candidate_name',candidate_name),email=coalesce(d->>'email',email),direction=coalesce(d->>'direction',direction),material_ref=coalesce(d->>'material_ref',material_ref) where id=p_id;
   elsif p_action='invite' then
    if not mgr or a.pause_invite or a.state not in ('new','collecting') then raise exception '当前状态、权限或暂停规则不允许邀约';end if;
    if not exists(select 1 from hr_template where id=(d->>'template_id')::uuid) or length(btrim(coalesce(d->>'note','')))=0 then raise exception '请选择模板并登记人工发送依据';end if;
    d:=d||jsonb_build_object('template_snapshot',(select to_jsonb(v) from hr_template v where id=(d->>'template_id')::uuid));next_state:='collecting';
   elsif p_action='collect' then
    if not mgr or a.pause_invite or a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled') then raise exception '当前状态、权限或暂停规则不允许收集';end if;
    perform hr_check_slots(d->'slots',null,a.duration);
    update hr_application set slots=d->'slots',first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null where id=p_id;
    update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
    perform hr_task(a.judge1_id,'application',p_id,'博士一选择可用时段');next_state:='judge1';
   elsif p_action in ('first_slots','second_slots') then
    if p_action='first_slots' and (a.state<>'judge1' or uid<>a.judge1_id) or p_action='second_slots' and (a.state<>'judge2' or uid<>a.judge2_id) then raise exception '选时阶段或指定人不符合顺序';end if;
    perform hr_check_slots(d->'slots',case when p_action='first_slots' then a.slots else a.first_slots end,a.duration);
    if p_action='first_slots' then update hr_application set first_slots=d->'slots' where id=p_id;next_state:='judge2';perform hr_task(a.judge2_id,'application',p_id,'博士二选择交集时段');
    else update hr_application set second_slots=d->'slots' where id=p_id;next_state:='hr_confirm';perform hr_task(a.owner_id,'application',p_id,'人事确认最终面试时间');end if;
    update hr_work_item set state='done' where object_kind='application' and object_id=p_id and assignee_id=uid;
   elsif p_action='confirm' then
    if not mgr or a.state<>'hr_confirm' then raise exception '当前状态或权限不允许确认';end if;
    perform hr_check_slots(jsonb_build_array(d),a.second_slots,a.duration);
    if exists(select 1 from hr_application z where z.id<>p_id and z.confirmed_start is not null and z.state not in ('rejected','completed') and array[z.judge1_id,z.judge2_id]&&array[a.judge1_id,a.judge2_id] and tstzrange(z.confirmed_start,z.confirmed_end,'[)')&&tstzrange((d->>'start')::timestamptz,(d->>'end')::timestamptz,'[)')) then raise exception '评委已确认场次冲突';end if;
    update hr_application set confirmed_start=(d->>'start')::timestamptz,confirmed_end=(d->>'end')::timestamptz where id=p_id;next_state:='scheduled';
   elsif p_action='held' then
    if not mgr or a.state<>'scheduled' then raise exception '当前状态或权限不允许登记面试';end if;
    next_state:='scoring';perform hr_task(a.judge1_id,'application',p_id,'提交初面评价');perform hr_task(a.judge2_id,'application',p_id,'提交初面评价');
   elsif p_action in ('submit_first','submit_acceptance') then
    if not mgr or p_action='submit_first' and a.state<>'scoring' or p_action='submit_acceptance' and a.state<>'acceptance_ready' then raise exception '当前状态或权限不允许送审';end if;
    if p_action='submit_first' and (select count(*) from hr_score where application_id=p_id)<>2 then raise exception '两位评委评价尚未收齐';end if;
    if not hr_teacher(a.approver_id) or a.approver_id=uid then raise exception '老师身份无效或不得自批';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('application',p_id,case when p_action='submit_first' then 'first' else 'acceptance' end,a.approver_id,uid,jsonb_build_object('application',to_jsonb(a),'scores',(select jsonb_agg(to_jsonb(s)) from hr_score s where application_id=p_id)));
    next_state:=case when p_action='submit_first' then 'first_approval' else 'acceptance_approval' end;perform hr_task(a.approver_id,'application',p_id,'老师审批面试材料');
   elsif p_action='second' then
    if uid<>a.second_manager_id or a.state<>'second' then raise exception '仅指定二面负责人可以在当前状态填写';end if;
    if d->>'result' is null or d->>'result' not in ('pass','fail') or nullif(d->>'second_on','') is null or nullif(btrim(d->>'note'),'') is null then raise exception '请填写二面日期、结论及理由';end if;
    update hr_application set second_on=(d->>'second_on')::date,second_result=d->>'result' where id=p_id;next_state:=case when d->>'result'='pass' then 'acceptance_ready' else 'rejected' end;
   elsif p_action='onboard' then
    if not mgr or a.state<>'onboarding' then raise exception '尚未获得老师最终接收批准';end if;
    select * into person_ from person where id=(d->>'person_id')::uuid;
    if person_.id is null or person_.status not in ('active','offroll') or person_.joined_on is distinct from (d->>'joined_on')::date then raise exception '请先在原人员档案建立并核对加入日期';end if;
    update hr_application set person_id=person_.id,joined_on=person_.joined_on where id=p_id;next_state:='completed';
   else raise exception '不支持的申请操作';end if;
   update hr_application set state=next_state,revision=revision+1 where id=p_id;
  end if;
 elsif p_kind='score' and p_action='submit' then
  select * into a from hr_application where id=(d->>'application_id')::uuid for update;
  if a.id is null or uid not in (a.judge1_id,a.judge2_id) then raise exception '仅指定评委本人可以评分';end if;
  if a.state<>'scoring' then raise exception '当前状态不能评分';end if;
  if d->'dimensions' is null or jsonb_typeof(d->'dimensions')<>'object' or (select count(*) from jsonb_each(d->'dimensions'))<>4 then raise exception '请填写四项维度';end if;
  for item in select value from jsonb_each(d->'dimensions') loop if jsonb_typeof(item)<>'number' or (item::text)::numeric not between 1 and 5 then raise exception '维度必须为1至5分';end if;end loop;
  insert into hr_score(application_id,judge_id,overall,bonus,dimensions,reason) values(a.id,uid,(d->>'overall')::numeric,coalesce((d->>'bonus')::numeric,0),d->'dimensions',d->>'reason') returning id into rid;
  update hr_work_item set state='done' where object_kind='application' and object_id=a.id and assignee_id=uid;
 elsif p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id for update;
  if ap.id is null or uid<>ap.approver_id or not hr_teacher(uid) or uid=ap.requested_by then raise exception '仅指定老师可审批，禁止自批';end if;
  if ap.revision<>p_revision or ap.state<>'pending' then raise exception '审批版本已变化或已处理';end if;
  decision:=d->>'decision';if decision is null or decision not in ('approved','rejected','returned') then raise exception '无效审批决定';end if;
  if decision<>'approved' and nullif(btrim(d->>'note'),'') is null then raise exception '拒绝或退回必须填写理由';end if;
  if ap.object_kind='application' then
   select * into a from hr_application where id=ap.object_id for update;
   if a.state<>(case when ap.stage='first' then 'first_approval' else 'acceptance_approval' end) then raise exception '业务状态已变化';end if;
   next_state:=case when decision='rejected' then 'rejected' when decision='returned' then case when ap.stage='first' then 'scoring' else 'acceptance_ready' end when ap.stage='first' then 'second' else 'onboarding' end;
   update hr_application set state=next_state,revision=revision+1 where id=a.id;
   if decision='approved' and ap.stage='first' then perform hr_task(a.owner_id,'application',a.id,'协同二面办理');perform hr_task(a.second_manager_id,'application',a.id,'安排二面并登记结论');end if;
  elsif ap.object_kind='exit' then
   select * into x from hr_exit where id=ap.object_id for update;
   if x.state<>'pending' or exists(select 1 from person where id=x.person_id and user_id=uid) then raise exception '状态不允许或不得审批本人离职';end if;
   update hr_exit set state=case decision when 'approved' then 'approved' when 'rejected' then 'rejected' else 'draft' end,revision=revision+1 where id=x.id;
  elsif ap.object_kind='assessment' then
   select * into r from hr_record where id=ap.object_id for update;
   if r.state<>'pending' or exists(select 1 from person where id=r.person_id and user_id=uid) then raise exception '状态不允许或不得自批';end if;
   update hr_record set state=decision,revision=revision+1 where id=r.id;
  else raise exception '不支持的审批对象';end if;
  update hr_approval set state=decision,note=d->>'note',decided_at=now(),revision=revision+1 where id=p_id;
  update hr_work_item set state='done' where object_kind=ap.object_kind and object_id=ap.object_id and assignee_id=uid;
 elsif p_kind='record' then
  if p_action='create' then
   who:=(d->>'person_id')::uuid;
   if not mgr and not (d->>'kind'='dual' and exists(select 1 from person where id=who and user_id=uid)) then raise exception '无权维护人员记录';end if;
   insert into hr_record(person_id,kind,data) values(who,d->>'kind',d->'data') returning * into r;rid:=r.id;
  else
   select * into r from hr_record where id=p_id for update;
   if r.id is null or r.revision<>p_revision then raise exception '记录不存在或版本冲突';end if;
   if p_action='update' then
    if not mgr or r.state='pending' then raise exception '权限不足或已送审不可修改';end if;
    update hr_record set data=d->'data',revision=revision+1 where id=p_id returning * into r;
   elsif p_action='dual_confirm' then
    if r.kind<>'dual' or (r.data->>'mentor_id')::uuid<>uid or r.state<>'recorded' then raise exception '仅指定博士可确认待办双选';end if;
    if d->>'decision' is null or d->>'decision' not in ('accepted','rejected') then raise exception '无效双选决定';end if;
    update hr_record set state=d->>'decision',revision=revision+1 where id=p_id;
   elsif p_action='submit_assessment' then
    if not mgr or r.kind<>'assessment' or r.state='pending' then raise exception '无权限或状态不允许送审';end if;
    who:=(r.data->>'approver_id')::uuid;
    if not hr_teacher(who) or who=uid or exists(select 1 from person where id=r.person_id and user_id=who) then raise exception '请选择非本人有效老师';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('assessment',p_id,'assessment',who,uid,to_jsonb(r));
    update hr_record set state='pending',revision=revision+1 where id=p_id;perform hr_task(who,'assessment',p_id,'审批人员考核');
   else raise exception '不支持的记录操作';end if;
  end if;
  if p_action in ('create','update') then
   if r.kind='contract' then
    ds:=(r.data->>'start_on')::date;de:=(r.data->>'end_on')::date;
    if ds is null or de is null or de<=ds then raise exception '合同起止日期无效';end if;
    select * into person_ from person where id=r.person_id;
    if not exists(select 1 from hr_reminder z where z.person_id=r.person_id and z.kind='join_month' and z.record_id<>r.id) then
    insert into hr_reminder(record_id,person_id,kind,due_on) values(r.id,r.person_id,'join_month',(coalesce(person_.joined_on,ds)+interval '1 month')::date) on conflict(record_id,kind) do update set due_on=excluded.due_on where hr_reminder.state='pending';
    end if;
    insert into hr_reminder(record_id,person_id,kind,due_on) values(r.id,r.person_id,'end_month',(de-interval '1 month')::date) on conflict(record_id,kind) do update set due_on=excluded.due_on where hr_reminder.state='pending';
   elsif r.kind='attendance' then
    if r.data->>'status' is null or r.data->>'status' not in ('present','leave','absent','unknown') or nullif(r.data->>'meeting','') is null or nullif(r.data->>'date','') is null then raise exception '请填写会议日期及出席状态';end if;
   elsif r.kind='dual' then
    who:=(r.data->>'mentor_id')::uuid;
    if not exists(select 1 from person p join app_user u on u.id=p.user_id where u.id=who and u.active and p.kind='phd') then raise exception '请选择有效博士';end if;
    if exists(select 1 from hr_record z where z.id<>r.id and z.person_id=r.person_id and z.kind='dual' and z.state in ('recorded','accepted')) then raise exception '已有单一双选意向，请先核对';end if;
    perform hr_task(who,'record',r.id,'确认课题双选意向');
   elsif r.kind='project' then
    if not exists(select 1 from project where id=(r.data->>'project_id')::uuid) then raise exception '请选择原系统项目';end if;
   elsif r.kind='assessment' then
    if nullif(r.data->>'period','') is null or nullif(r.data->>'criteria','') is null then raise exception '考核须填写周期和标准';end if;
   end if;
  end if;
 elsif p_kind='exit' then
  if p_action='create' then
   select * into person_ from person where id=(d->>'person_id')::uuid;
   if person_.id is null or not mgr and (d->>'kind'<>'voluntary' or person_.user_id is distinct from uid) then raise exception '无权发起离职';end if;
   who:=(d->>'approver_id')::uuid;
   if not hr_teacher(who) or who=uid or who=person_.user_id then raise exception '请选择非本人有效老师';end if;
   insert into hr_exit(person_id,owner_id,approver_id,kind,effective_on,public_note,internal_note) values(person_.id,uid,who,d->>'kind',(d->>'effective_on')::date,d->>'public_note',case when mgr then d->>'internal_note' end) returning id into rid;
  else
   select * into x from hr_exit where id=p_id for update;
   if x.id is null or x.revision<>p_revision then raise exception '离职记录不存在或版本冲突';end if;
   if p_action='submit' then
    if x.state<>'draft' or not mgr and x.owner_id<>uid then raise exception '状态或权限不允许送审';end if;
    if not hr_teacher(x.approver_id) or uid=x.approver_id then raise exception '老师无效或不得自批';end if;
    insert into hr_approval(object_kind,object_id,stage,approver_id,requested_by,snapshot) values('exit',p_id,'exit',x.approver_id,uid,to_jsonb(x));
    update hr_exit set state='pending',revision=revision+1 where id=p_id;perform hr_task(x.approver_id,'exit',p_id,'老师审批离职登记');
   elsif p_action='verify' then
    perform need_perm('people.manage');
    if x.state<>'approved' or x.effective_on>app_today() then raise exception '未批准或未到生效日期';end if;
    if not exists(select 1 from hr_handover where exit_id=p_id) or exists(select 1 from hr_handover where exit_id=p_id and not done) then raise exception '交接尚未完成';end if;
    if not exists(select 1 from person p left join app_user u on u.id=p.user_id where p.id=x.person_id and p.status='left' and p.left_on=x.effective_on and (p.user_id is null or not u.active)) then raise exception '原档案状态、日期或账号停用尚未核验';end if;
    update hr_exit set state='completed',revision=revision+1 where id=p_id;update hr_reminder set state='cancelled' where person_id=x.person_id and state='pending';
   else raise exception '不支持的离职操作';end if;
  end if;
 elsif p_kind='handover' then
  if p_action='create' then
   perform need_perm('people.manage');
   select * into x from hr_exit where id=(d->>'exit_id')::uuid for update;
   if x.state<>'approved' then raise exception '老师批准后才能登记交接';end if;
   insert into hr_handover(exit_id,title,assignee_id) values(x.id,d->>'title',(d->>'assignee_id')::uuid) returning id into rid;
   perform hr_task((d->>'assignee_id')::uuid,'exit',x.id,'完成离职交接');
  elsif p_action='complete' then
   select * into h from hr_handover where id=p_id for update;
   if h.id is null or h.assignee_id<>uid or h.done then raise exception '仅指定交接人可完成未办事项';end if;
   update hr_handover set done=true,note=d->>'note' where id=p_id;
  else raise exception '不支持的交接操作';end if;
 elsif p_kind='reminder' and p_action='acknowledge' then
  perform need_perm('people.manage');
  update hr_reminder set state='acknowledged',note=d->>'note' where id=p_id and state='pending';if not found then raise exception '提醒已处理或不存在';end if;
 elsif p_kind='template' and p_action='save' then
  perform need_perm('people.manage');
  if nullif(btrim(d->>'name'),'') is null or nullif(btrim(d->>'body'),'') is null then raise exception '模板名称和正文必填';end if;
  if p_id is null then insert into hr_template(name,kind,body) values(d->>'name',d->>'kind',d->>'body') returning id into rid;
  else update hr_template set name=d->>'name',kind=d->>'kind',body=d->>'body',revision=revision+1 where id=p_id and revision=p_revision;if not found then raise exception '模板版本冲突';end if;end if;
 else raise exception '不支持的业务操作';end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values(p_kind,rid,uid,p_action,d::text);
 return rid;
end $$;

create view api.hr_application as select a.* from hr_application a where hr_app_visible(a);
create view api.hr_score as select s.* from hr_score s where app_role() is not null and (s.judge_id=app_uid() or has_perm('people.manage') or exists(select 1 from hr_approval ap where ap.object_kind='application' and ap.object_id=s.application_id and ap.approver_id=app_uid()));
create view api.hr_approval as select id,object_kind,object_id,stage,approver_id,state,revision,note,created_at,decided_at,snapshot from hr_approval where app_role() is not null and (has_perm('people.manage') or approver_id=app_uid());
create view api.hr_people as select p.id,p.name,p.kind,p.status,p.joined_on,p.left_on,p.user_id,u.active account_active from person p left join app_user u on u.id=p.user_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid());
create view api.hr_record as select r.id,r.person_id,r.kind,case when has_perm('people.manage') or r.kind<>'assessment' or r.state='approved' then r.data else r.data-'conclusion'-'evidence' end data,r.state,r.revision,r.created_at from hr_record r join person p on p.id=r.person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid() or r.kind='dual' and r.data->>'mentor_id'=app_uid()::text or exists(select 1 from hr_approval ap where ap.object_id=r.id and ap.object_kind='assessment' and ap.approver_id=app_uid()));
create view api.hr_exit as select x.id,x.person_id,p.name person_name,x.owner_id,x.approver_id,x.kind,x.effective_on,x.public_note,case when has_perm('people.manage') or x.approver_id=app_uid() then x.internal_note end internal_note,x.state,x.revision,x.created_at from hr_exit x join person p on p.id=x.person_id where app_role() is not null and (has_perm('people.manage') or p.user_id=app_uid() or x.owner_id=app_uid() or exists(select 1 from hr_approval ap where ap.object_id=x.id and ap.object_kind='exit' and ap.approver_id=app_uid()));
create view api.hr_handover as select h.* from hr_handover h where app_role() is not null and (has_perm('people.manage') or h.assignee_id=app_uid());
create view api.hr_inbox as select * from hr_work_item where app_role() is not null and assignee_id=app_uid();
create view api.hr_event as select e.id,e.object_kind,e.object_id,u.name actor_name,e.action,e.note,e.created_at from hr_event e join app_user u on u.id=e.actor_id where has_perm('people.manage');
create view api.hr_reminder as select r.*,p.name person_name from hr_reminder r join person p on p.id=r.person_id where has_perm('people.manage');
create view api.hr_option as select u.id,u.name,p.kind,p.kind='teacher' teacher,u.active from app_user u join person p on p.user_id=u.id where app_role() is not null and u.active and (has_perm('people.manage') or p.kind in ('phd','teacher') or u.id=app_uid());
create view api.hr_template as select * from hr_template where has_perm('people.manage');
grant select on api.hr_application,api.hr_score,api.hr_approval,api.hr_people,api.hr_record,api.hr_exit,api.hr_handover,api.hr_inbox,api.hr_event,api.hr_reminder,api.hr_option,api.hr_template to app_api;
select expose('hr_action(text,uuid,text,jsonb,integer)');
revoke all on function hr_teacher(uuid),hr_app_visible(hr_application),hr_check_slots(jsonb,jsonb,integer),hr_task(uuid,text,uuid,text) from public;
grant execute on function hr_teacher(uuid),hr_app_visible(hr_application) to app_api;
