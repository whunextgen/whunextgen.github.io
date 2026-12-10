-- 0360 人这条线（b）之一：候选人一步转成加入申请；加入后自动启动入职、给拟加入的研究单元负责人建任务、
--       排队 Aldine 邀请与网站人员条目、记 person.joined；入职完成记事件并通知；资料保管人缺位时有兜底；经办人停用时改派。
--   一、参数（path_param，hr_ 开头）读取：hr_param(键, 默认值)。
--   二、默认经办人 hr_default_handler：设了 hr_default_handler 且在岗有权限的用它；否则取手上未办事项最少的人事岗。
--   三、hr_task 遇到停用或空的经办人，改派给默认经办人（不再报「处理人已停用或不存在」把流程卡住）；入职经办人随之改。
--   四、资料保管人：设了且账号在用的，只有他能看合同与资料；没设或已停用的，人事岗都能办（入职不再停在合同节点）。
--   五、加入申请加「拟加入的研究单元」unit_id；set_admission_unit 由推荐人或人事在办结前填写或改。
--   六、admission_person 建档后：发起入职（有招录申请的由原经办人办，并把招录申请办结）；拟加入的研究单元负责人收到任务
--       「开始试做或加入名单」，此人进名单或开始试做时任务自动办结；排队 Aldine 邀请和网站人员条目（person_ext_request，
--       由 Aldine 线、网站线取走）；记 person.joined。
--   七、候选人一步转加入申请：hr_admit_candidate（招录二面通过后由经办人一次办完：关联或新建招聘候选人、提交加入申请、
--       填拟加入的研究单元）。人才库和招聘候选人只按编号对应，不再按邮箱对。
--   八、面试是否必经（待定 4-8）：hr_interview_required，默认 true（现行：进了人事招录的候选人须二面通过后才能推荐加入）。

-- ---------- 一、参数 ----------
create or replace function hr_param(p_key text, p_default jsonb default null)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value from path_param where key = p_key and value is not null and value <> 'null'::jsonb), p_default)
$$;

insert into path_param (key, value) values
  ('hr_interview_required', 'true'::jsonb)
on conflict (key) do nothing;

-- ---------- 二、默认经办人 ----------
create or replace function hr_default_handler(p_perm text default 'hr.manage')
returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid;
begin
  begin v := (hr_param('hr_default_handler') #>> '{}')::uuid; exception when others then v := null; end;
  if v is not null and user_perm(v, p_perm) then return v; end if;
  return (select u.id from app_user u where u.active and user_perm(u.id, p_perm)
          order by (select count(*) from hr_work_item w where w.assignee_id = u.id and w.state = 'open'), u.created_at, u.id limit 1);
end $$;

-- ---------- 三、hr_task：停用的经办人改派 ----------
create or replace function hr_task(p_who uuid, p_kind text, p_id uuid, p_text text)
returns void language plpgsql as $$
declare w uuid := p_who;
begin
 if p_kind='application' and p_text in('参加二面','协同二面办理','登记二面结论','评价收齐，提交老师审批','安排二面并登记结论','办理入职并核验原档案','宣布二面结果') then return;end if;
 if p_kind='application' and p_text='二面结果' and not exists(select 1 from hr_application where id=p_id and state='second' and second_finished_at is not null) then return;end if;
 if w is null or not exists(select 1 from app_user where id=w and active) then
  w := hr_default_handler();
  if w is null then raise exception '处理人已停用或不存在，且没有可改派的人事岗';end if;
  if p_kind='onboarding' then
   update hr_onboarding o set owner_id=w where o.id=p_id and not exists(select 1 from app_user u where u.id=o.owner_id and u.active);
  end if;
 end if;
 if exists(select 1 from hr_work_item where object_kind=p_kind and object_id=p_id and assignee_id=w and text=p_text and state='open') then return;end if;
 insert into hr_work_item(text,assignee_id,object_kind,object_id) values(p_text,w,p_kind,p_id);
end $$;

-- ---------- 四、资料保管人兜底 ----------
create or replace function hr_material_access()
returns boolean language sql stable security definer set search_path to 'public' as $$
 select has_perm('hr.manage') and (
   exists(select 1 from hr_private_settings where id and custodian_id=app_uid())
   or not exists(select 1 from hr_private_settings s join app_user u on u.id=s.custodian_id where s.id and u.active))
$$;

-- ---------- 五、拟加入的研究单元 ----------
alter table admission add column if not exists unit_id uuid references project;
alter table admission add column if not exists unit_task_id uuid references task on delete set null;

create or replace function set_admission_unit(p_id uuid, p_unit uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a admission;
begin
  select * into a from admission where id = p_id for update;
  if not found then raise exception '没有这份加入申请'; end if;
  if not (a.recommender = app_uid() or has_perm('people.manage') or has_perm('hr.manage')) then raise exception '由推荐人或人事填写' using errcode = '42501'; end if;
  if a.status not in ('pending','voting','recommended') then raise exception '已办结的申请不能再改'; end if;
  if p_unit is not null and not exists (select 1 from project where id = p_unit and layer = 'paper' and active) then raise exception '请选择在办的研究单元'; end if;
  update admission set unit_id = p_unit where id = p_id;
end $$;

-- ---------- 六、外部系统待办（Aldine 邀请、网站人员条目） ----------
create table if not exists person_ext_request (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references person on delete cascade,
  system     text not null check (system in ('aldine','website')),
  action     text not null check (action in ('invite','add','update','remove')),
  state      text not null default 'pending' check (state in ('pending','done','failed','cancelled')),
  data       jsonb not null default '{}'::jsonb,
  note       text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create unique index if not exists person_ext_request_open on person_ext_request (person_id, system, action) where state = 'pending';
comment on table person_ext_request is '人员加入、身份变动后要在外部系统办的事（Aldine 邀请、网站人员条目）；由对应的同步程序取走并回写结果';

create or replace function person_ext_queue(p_person uuid, p_system text, p_action text, p_data jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into person_ext_request (person_id, system, action, data) values (p_person, p_system, p_action, coalesce(p_data, '{}'::jsonb))
  on conflict (person_id, system, action) where state = 'pending' do update set data = person_ext_request.data || excluded.data;
end $$;

-- 外部同步程序（服务身份）或人事回写结果
create or replace function person_ext_done(p_id uuid, p_ok boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null and not has_perm('people.manage') then raise exception '由同步程序或人事回写' using errcode = '42501'; end if;
  update person_ext_request set state = case when p_ok then 'done' else 'failed' end, done_at = now(), note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
  where id = p_id and state = 'pending';
  if not found then raise exception '这条外部待办不在待办状态'; end if;
end $$;

-- ---------- 六、建档 ----------
create or replace function admission_person(a admission)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare pid uuid; ap hr_application; owner uuid; oid uuid; u project; tid uuid; uname text;
begin
  insert into person (name, kind, status, joined_on, school, direction, rank, note)
  values (a.name, a.kind, 'active', app_today(), a.school, a.direction, 'intern', format('加入申请第 %s 号', a.seq))
  returning id into pid;
  -- 入职：有对应招录申请的由原经办人办；没有的由办理人（人事岗）或默认经办人办
  select h.* into ap from candidate c join hr_application h on h.candidate_id = c.id
   where c.admission_id = a.id and h.closed_at is null order by h.created_at desc limit 1;
  owner := case when ap.id is not null and exists (select 1 from app_user where id = ap.owner_id and active) then ap.owner_id
                when has_perm('hr.manage') then app_uid() else hr_default_handler() end;
  if owner is not null then
    insert into hr_onboarding (application_id, person_id, owner_id) values (ap.id, pid, owner) returning id into oid;
    perform hr_task(owner, 'onboarding', oid, '通知录用结果');
    if ap.id is not null then
      update hr_application set state = 'completed', person_id = pid, revision = revision + 1 where id = ap.id and state = 'onboarding';
      update hr_work_item set state = 'done' where object_kind = 'application' and object_id = ap.id and state = 'open';
      insert into hr_event (object_kind, object_id, actor_id, action, note) values ('application', ap.id, coalesce(app_uid(), owner), 'onboard', '加入申请建档后自动发起入职');
    end if;
  end if;
  -- 拟加入的研究单元：负责人收到任务
  if a.unit_id is not null then
    select * into u from project where id = a.unit_id;
    if u.owner_id is not null and exists (select 1 from app_user where id = u.owner_id and active) then
      uname := coalesce(u.name, u.code);
      insert into task (title, detail, assignee, created_by)
      values (left(format('新成员 %s：开始试做或加入名单', a.name), 80),
              format(E'%s（%s）已加入中心，拟加入研究单元「%s」。请为其开始试做，或直接加入名单；本人首次用飞书登录正则后才能选到。此人进名单或开始试做后，这条任务自动办结。\n#/unit/%s',
                     a.name, admission_kind_label(a.kind), uname, u.id),
              u.owner_id, coalesce(app_uid(), u.owner_id))
      returning id into tid;
      update admission set unit_task_id = tid where id = a.id;
      perform notify_user_link(u.owner_id, format('新成员 %s（%s）已加入中心，拟加入你负责的研究单元「%s」：请开始试做或加入名单', a.name, admission_kind_label(a.kind), uname),
                               '#/tasks/' || tid, '查看任务');
    end if;
  end if;
  -- 外部系统：Aldine 邀请、网站人员条目
  perform person_ext_queue(pid, 'aldine', 'invite', jsonb_strip_nulls(jsonb_build_object('unit_id', a.unit_id)));
  perform person_ext_queue(pid, 'website', 'add', jsonb_build_object('rank', 'intern', 'kind', a.kind));
  perform emit_event('person', pid, 'joined', null, 'active',
    jsonb_strip_nulls(jsonb_build_object('admission_id', a.id, 'kind', a.kind, 'unit_id', a.unit_id, 'onboarding_id', oid, 'application_id', ap.id, 'unit_task_id', tid)));
  return pid;
end $$;

-- 此人进了拟加入的研究单元的名单或开始试做：负责人的任务自动办结
create or replace function trg_b_admission_unit_done()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.person_id is null then return null; end if;
  update task t set status = 'done', closed_at = now(), closed_by = app_uid(), close_note = '已开始试做或加入名单'
    from admission a where a.person_id = new.person_id and a.unit_id = new.project_id and t.id = a.unit_task_id and t.status = 'open';
  return null;
end $$;
drop trigger if exists zz_b_admission_unit on project_member;
create trigger zz_b_admission_unit after insert or update of person_id on project_member for each row execute function trg_b_admission_unit_done();
drop trigger if exists zz_b_admission_unit on trial;
create trigger zz_b_admission_unit after insert or update of person_id on trial for each row execute function trg_b_admission_unit_done();

-- 人事确认建档 / 中心负责人决定：同原逻辑，加事件
create or replace function confirm_admission(p_id uuid, p_accept boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a admission; pid uuid;
begin
  if not has_perm('people.manage') then raise exception '由人事确认' using errcode = '42501'; end if;
  select * into a from admission where id = p_id for update;
  if not found or a.status <> 'pending' then raise exception '只能确认待确认的申请'; end if;
  if p_accept then
    pid := admission_person(a);
    update admission set status = 'admitted', person_id = pid, decided_by = app_uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
    perform notify_user(a.recommender, format('%s 已加入中心，身份为 Intern（RI）。本人用飞书登录正则后即可使用；加入后第一期内写出开题稿', a.name));
    perform emit_event('admission', a.id, 'admitted', a.status, 'admitted', jsonb_build_object('person_id', pid));
  else
    if btrim(coalesce(p_note, '')) = '' then raise exception '不予建档的请写明原因'; end if;
    update admission set status = 'declined', decided_by = app_uid(), decided_at = now(), decision_note = btrim(p_note) where id = p_id;
    perform notify_user(a.recommender, format('加入申请未建档：%s。原因：%s', a.name, btrim(p_note)));
    perform emit_event('admission', a.id, 'declined', a.status, 'declined', jsonb_build_object('note', btrim(p_note)));
  end if;
end $$;

create or replace function decide_admission(p_id uuid, p_accept boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a admission; pid uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into a from admission where id = p_id for update;
  if not found or a.status <> 'recommended' then raise exception '只能对联席会议已推荐的申请作决定'; end if;
  if p_accept then
    pid := admission_person(a);
    update admission set status = 'admitted', person_id = pid, decided_by = app_uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
    perform notify_user(a.recommender, format('中心负责人决定接收 %s 为%s，已建档，身份为 Intern（RI）；以后按成长路径认定', a.name, admission_kind_label(a.kind)));
    for pid in select id from app_user where active and user_perm(id, 'people.manage') loop
      perform notify_user(pid, format('新成员已建档：%s（%s），已自动发起入职办理；本人首次登录时请并入这条档案', a.name, admission_kind_label(a.kind)));
    end loop;
    perform emit_event('admission', a.id, 'admitted', a.status, 'admitted', '{}'::jsonb);
  else
    update admission set status = 'declined', decided_by = app_uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
    perform notify_user(a.recommender, format('中心负责人决定：%s 的接收申请不予采纳%s', a.name, coalesce('。说明：' || nullif(btrim(coalesce(p_note, '')), ''), '')));
    perform emit_event('admission', a.id, 'declined', a.status, 'declined', '{}'::jsonb);
  end if;
end $$;

-- ---------- 入职：开始与完成记事件；完成时通知 ----------
create or replace function trg_b_onboarding_event()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    perform emit_event('onboarding', new.id, 'started', null, new.stage, jsonb_build_object('person_id', new.person_id, 'owner_id', new.owner_id));
  elsif new.stage is distinct from old.stage then
    perform emit_event('onboarding', new.id, case when new.stage = 'completed' then 'completed' else 'advanced' end, old.stage, new.stage,
                       jsonb_build_object('person_id', new.person_id, 'owner_id', new.owner_id));
  end if;
  return null;
end $$;
drop trigger if exists zz_b_onboarding_event on hr_onboarding;
create trigger zz_b_onboarding_event after insert or update of stage on hr_onboarding for each row execute function trg_b_onboarding_event();

create or replace function b_on_onboarding_completed(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare o hr_onboarding; p person; a admission; uo uuid; un text;
begin
  select * into o from hr_onboarding where id = e.obj_id;
  if not found then return; end if;
  select * into p from person where id = o.person_id;
  select * into a from admission where person_id = o.person_id order by created_at desc limit 1;
  insert into hr_event (object_kind, object_id, actor_id, action) values ('onboarding', o.id, coalesce(app_uid(), o.owner_id), 'completed');
  if p.user_id is not null then
    perform notify_user(p.user_id, '入职办理已完成：资料与合同已留存。');
  end if;
  if a.unit_id is not null then
    select owner_id, coalesce(name, code) into uo, un from project where id = a.unit_id;
    perform notify_user(uo, format('%s 的入职办理已完成（拟加入研究单元「%s」）', p.name, un));
  end if;
  perform notify_user(o.owner_id, format('%s 的入职办理已完成', p.name));
end $$;
insert into event_rule (obj_kind, event, handler, note) values
  ('onboarding', 'completed', 'b_on_onboarding_completed', '入职完成：通知本人、拟加入研究单元负责人和经办人，记人事事件')
on conflict do nothing;

-- ---------- 七、候选人与人才库只按编号对应 ----------
create or replace function hr_handoff_candidate(p_id uuid, p_revision integer, p_resume_link text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; t hr_talent; c candidate; kind_ text; link_ text; cid uuid;
begin
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id and owner_id=app_uid() for update;
 if not found or a.revision is distinct from p_revision or a.state<>'onboarding'
    or a.second_result is distinct from 'pass' then raise exception '面试尚未通过或版本已变化'; end if;
 select * into t from hr_talent where id=a.talent_id;
 cid:=coalesce(a.candidate_id,t.candidate_id);
 if cid is null then
  if length(a.candidate_name)>40 then raise exception '招聘候选人的姓名须在 40 字以内'; end if;
  kind_:=case a.kind when 'phd' then '博士' when 'master' then '专硕' when 'ra' then '研究助理' else '研究实习' end;
  link_:=nullif(btrim(coalesce(p_resume_link,t.profile->>'resume_link')),'');
  if link_ is not null and (link_ !~ '^https?://' or length(link_)>1000) then raise exception '简历链接须为有效的 http 或 https 地址'; end if;
  insert into candidate(name,email,origin,apply_kind,source,track,resume_link,created_by)
  values(a.candidate_name,left(nullif(btrim(coalesce(a.email,'')),''),120),left(t.profile->>'school',120),kind_,
   '人事招录',case when a.direction in ('人文','金融','医疗','认知') then a.direction end,link_,app_uid())
  returning * into c;
  cid:=c.id;
 end if;
 update hr_application set candidate_id=cid,revision=revision+1 where id=a.id and candidate_id is distinct from cid;
 update hr_talent set candidate_id=cid,revision=revision+1 where id=a.talent_id and candidate_id is distinct from cid;
 return cid;
end $$;

create or replace function hr_open_candidate_intake(p_candidate uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare c candidate; kind_ text; id_ uuid;
begin
 perform need_perm('hr.manage');
 perform need_perm('recruit.manage');
 select * into c from candidate where id=p_candidate for update;
 if not found then raise exception '候选人不存在'; end if;
 select id into id_ from hr_talent where candidate_id=c.id;
 if found then return id_; end if;
 if c.status not in ('new','hold') then raise exception '该候选人已处理'; end if;
 kind_:=case c.apply_kind when '博士' then 'phd' when '直博' then 'phd'
   when '学硕' then 'master' when '专硕' then 'master' when '预推免' then 'master'
   when '研究助理' then 'ra' when '研究实习' then 'ri' end;
 if kind_ is null then raise exception '该申请类别请直接在招聘办理'; end if;
 -- 只按编号对应：不再按邮箱去对人才库里已有的记录
 id_:=hr_talent_action('create',null,jsonb_build_object('name',c.name,'email',c.email,
  'kind',kind_,'profile',jsonb_build_object('school',c.origin,'resume_link',c.resume_link,'summary',c.pubs)),0);
 update hr_talent set candidate_id=c.id where id=id_;
 return id_;
end $$;

-- 面试是否必经（待定 4-8）：参数 hr_interview_required，默认 true 保持现行
create or replace function offer_candidate(p_id uuid, p_kind text, p_intro text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
begin
 perform need_perm('recruit.manage');
 perform 1 from candidate where id=p_id for update;
 if coalesce((hr_param('hr_interview_required', 'true'::jsonb))::text::boolean, true)
   and (exists(select 1 from hr_talent where candidate_id=p_id)
     or exists(select 1 from hr_application where candidate_id=p_id))
   and not exists(select 1 from hr_application where candidate_id=p_id
     and state='onboarding' and second_result='pass' and closed_at is null) then
  raise exception '已进入人事招录，请在二面通过后推荐加入';
 end if;
 return offer_candidate_before_hr_handoff(p_id,p_kind,p_intro);
end $$;

-- 二面通过后一步转成加入申请：关联或新建招聘候选人（按编号）、提交加入申请、填拟加入的研究单元
create or replace function hr_admit_candidate(p_id uuid, p_revision integer, p_kind text default null, p_intro text default null, p_unit uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; c candidate; cid uuid; k text; aid uuid; intro text;
begin
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id for update;
 if not found or a.owner_id is distinct from app_uid() then raise exception '由这份招录申请的经办人办理' using errcode = '42501'; end if;
 if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新'; end if;
 if a.state<>'onboarding' or a.second_result is distinct from 'pass' or a.closed_at is not null then raise exception '二面通过后才能转加入申请'; end if;
 cid:=hr_handoff_candidate(p_id,p_revision,null);
 select * into c from candidate where id=cid for update;
 if c.admission_id is not null and exists(select 1 from admission where id=c.admission_id and status in ('pending','voting','recommended','admitted')) then
  if p_unit is not null then perform set_admission_unit(c.admission_id,p_unit); end if;
  return c.admission_id;
 end if;
 k:=coalesce(nullif(btrim(coalesce(p_kind,'')),''),case a.kind when 'intern' then 'ri' else a.kind end);
 if k not in ('phd','postdoc','ra','master','ri','visitor') then raise exception '请选择加入类别'; end if;
 intro:=coalesce(nullif(btrim(coalesce(p_intro,'')),''),
   format('招录申请二面通过。研究方向：%s。%s', coalesce(a.direction,'—'), coalesce('二面意见：'||nullif(btrim(coalesce(a.second_meeting_note,'')),''),'')));
 aid:=submit_admission(c.name,k,c.origin,coalesce(a.direction,c.direction),left(intro,2000),c.resume_link);
 if p_unit is not null then perform set_admission_unit(aid,p_unit); end if;
 update candidate set status='offer',admission_id=aid,decided_by=app_uid(),decided_at=now(),updated_at=now() where id=cid;
 update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
 insert into hr_event(object_kind,object_id,actor_id,action) values('application',p_id,app_uid(),'admission_submitted');
 perform emit_event('admission',aid,'submitted',null,(select status from admission where id=aid),jsonb_build_object('application_id',p_id,'candidate_id',cid));
 return aid;
end $$;

-- 「办理入职」：加入申请建档时已自动发起；已发起的直接返回那条入职办理
create or replace function hr_action_before_intent(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; person_ uuid; onboarding_ uuid;
begin
 if p_kind<>'application' or p_action<>'onboard' then
  return hr_action_before_candidate_handoff(p_kind,p_id,p_action,p_payload,p_revision);
 end if;
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id and owner_id=app_uid() for update;
 if found and a.state='completed' then
  select id into onboarding_ from hr_onboarding where application_id=a.id;
  if onboarding_ is not null then return onboarding_; end if;
 end if;
 if not found or a.revision is distinct from p_revision or a.state<>'onboarding'
    or a.second_result is distinct from 'pass' then raise exception '当前招聘节点不能办理入职'; end if;
 select j.person_id into person_ from candidate c join admission j on j.id=c.admission_id
 where c.id=a.candidate_id and j.status='admitted';
 if person_ is null then raise exception '请先转为加入申请；在加入与考核完成建档后，会自动发起入职'; end if;
 onboarding_:=hr_start_person_onboarding(person_);
 update hr_onboarding set application_id=a.id where id=onboarding_ and application_id is null;
 if not exists(select 1 from hr_onboarding where id=onboarding_ and application_id=a.id) then
  raise exception '该人员已有其他招录入职事项，请核对';
 end if;
 update hr_application set state='completed',person_id=person_,revision=revision+1 where id=a.id;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 insert into hr_event(object_kind,object_id,actor_id,action) values('application',a.id,app_uid(),'onboard');
 return onboarding_;
end $$;

-- 加入申请视图：末尾加拟加入的研究单元
create or replace view api.admission as
 SELECT id, seq, year, name, kind, admission_kind_label(kind) AS kind_label, admission_needs_vote(kind) AS needs_vote,
    school, direction, intro, link, recommender,
    (SELECT app_user.name FROM app_user WHERE app_user.id = a.recommender) AS recommender_name,
    status, person_id,
    (SELECT app_user.name FROM app_user WHERE app_user.id = a.decided_by) AS decided_by_name,
    decided_at, decision_note, created_at,
    (SELECT m.id FROM motion m WHERE m.ref_kind = 'admission'::text AND m.ref_id = a.id ORDER BY m.created_at DESC LIMIT 1) AS motion_id,
    (SELECT m.seq FROM motion m WHERE m.ref_kind = 'admission'::text AND m.ref_id = a.id ORDER BY m.created_at DESC LIMIT 1) AS motion_seq,
    ((recommender = app_uid()) AND (status = ANY (ARRAY['pending'::text, 'voting'::text])) AND (NOT (EXISTS (SELECT 1 FROM motion m
       WHERE m.ref_kind = 'admission'::text AND m.ref_id = a.id AND m.status = 'voting'::text)))) AS can_withdraw,
    ((status = 'pending'::text) AND has_perm('people.manage'::text)) AS can_confirm,
    ((status = 'recommended'::text) AND (app_role() = 'director'::text)) AS can_decide,
    unit_id,
    (SELECT coalesce(p.name, p.code) FROM project p WHERE p.id = a.unit_id) AS unit_name
   FROM admission a
  WHERE app_role() IS NOT NULL;
