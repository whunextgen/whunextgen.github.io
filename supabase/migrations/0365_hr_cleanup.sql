-- 0365 人这条线（b）之六：人事清理
--   一、人员档案的写入路（save_person_record、名册导入、加入建档、set_user_kind、merge_user、link_person 等）统一经过一个校验函数
--       person_validate（写入前触发器）：姓名、类别、状态、编号不重、在册同名、日期先后、离开日期。只校验这次改到的字段，
--       不因历史数据拦住无关的修改。离开相关的写入路（学期考核退组、联席退组、离开办理）归 t0 线，这里只是同一处校验也管到它们。
--   二、两种个人链接的哈希统一为 sha256（与个人信息链接、访问令牌同一种）：新建的收集表链接存 sha256；查找时 sha256 与旧的 md5
--       都认，已经发出去的链接照常能用。
--   三、离开登记可以撤销（hr_action('exit', 编号, 'cancel', {note})）；hr_exit.state 加取值约束。
--   四、新人满期未进研究单元的提醒（join_tick）：天数为参数 hr_join_no_unit_days（默认 28），私信文字按天数生成。
--   五、hr_action 包装拆平两层：v7（自动带上老师和二面负责人）并进 v8；before_hr_initial（双选未开放）并进 before_candidate_handoff。

-- ---------- 一、人员档案统一校验 ----------
create or replace function person_validate()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare ins boolean := tg_op = 'INSERT';
begin
  if ins or new.name is distinct from old.name then
    new.name := btrim(coalesce(new.name, ''));
    if new.name = '' then raise exception '请填写姓名'; end if;
    if length(new.name) > 40 then raise exception '姓名不得超过 40 个字'; end if;
  end if;
  if (ins or new.kind is distinct from old.kind) and new.kind is not null
     and new.kind not in ('teacher','postdoc','phd','master','ra','ri','visitor','external') then
    raise exception '类别仅限教师、博士后、博士、硕士、研究助理、研究实习生、访问学生或外部人员';
  end if;
  if (ins or new.status is distinct from old.status) and new.status not in ('pending','active','offroll','left','ignored') then
    raise exception '状态仅限待确认、在岗、非编、已离开或已忽略';
  end if;
  if (ins or new.no is distinct from old.no) and new.no is not null then
    new.no := nullif(btrim(new.no), '');
    if length(new.no) > 20 then raise exception '编号不得超过 20 个字符'; end if;
    if new.no is not null and exists (select 1 from person where no = new.no and id is distinct from new.id) then raise exception '编号「%」已被占用', new.no; end if;
  end if;
  -- 在册（在岗、非编）的人不得同名；待确认、已离开、已忽略的不拦（新面孔登录时按姓名提示核对）
  if (ins or new.name is distinct from old.name or new.status is distinct from old.status) and new.status in ('active','offroll')
     and exists (select 1 from person where name = new.name and id is distinct from new.id and status in ('active','offroll')) then
    raise exception '已有名为「%」的在册人员，同名请加备注区分', new.name;
  end if;
  if new.status = 'left' and new.left_on is null then new.left_on := app_today(); end if;
  if (ins or new.joined_on is distinct from old.joined_on or new.left_on is distinct from old.left_on)
     and new.joined_on is not null and new.left_on is not null and new.left_on < new.joined_on then
    raise exception '离开日期不得早于加入日期';
  end if;
  return new;
end $$;
drop trigger if exists aa_person_validate on person;
create trigger aa_person_validate before insert or update on person for each row execute function person_validate();

-- ---------- 二、链接哈希 ----------
create or replace function hr_token_hash(p_token text)
returns text language sql immutable as $$ select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') $$;

-- ---------- 三、离开登记撤销 ----------
alter table hr_exit drop constraint if exists hr_exit_state_check;
alter table hr_exit add constraint hr_exit_state_check check (state in ('draft','pending','approved','rejected','completed','cancelled')) not valid;
alter table hr_exit add column if not exists cancelled_at timestamptz;
alter table hr_exit add column if not exists cancel_note text check (cancel_note is null or length(cancel_note) <= 500);

create or replace function hr_cancel_exit(p_id uuid, p_revision integer, p_note text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare x hr_exit; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is null then raise exception '请先登录'; end if;
  select * into x from hr_exit where id = p_id for update;
  if x.id is null or x.revision is distinct from p_revision then raise exception '离职记录不存在或版本冲突'; end if;
  if not (has_perm('hr.manage') or x.owner_id = app_uid()) then raise exception '由离开登记的经办人或人事撤销' using errcode = '42501'; end if;
  if x.state not in ('draft','pending','approved','rejected') then raise exception '已生效或已撤销的离开登记不能撤销'; end if;
  if n is null then raise exception '请写明撤销原因'; end if;
  update hr_approval set state = 'cancelled', note = left('离开登记已撤销：' || n, 500), revision = revision + 1, decided_at = now()
   where object_kind = 'exit' and object_id = p_id and state = 'pending';
  update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = p_id and state = 'open';
  update hr_exit set state = 'cancelled', revision = revision + 1, cancelled_at = now(), cancel_note = left(n, 500) where id = p_id;
  insert into hr_event (object_kind, object_id, actor_id, action, note) values ('exit', p_id, app_uid(), 'cancel', n);
  perform notify_user(x.approver_id, format('离开登记已撤销：%s。原因：%s', (select name from person where id = x.person_id), n));
  perform notify_user(x.owner_id, format('离开登记已撤销：%s。原因：%s', (select name from person where id = x.person_id), n));
  perform emit_event('exit', p_id, 'cancelled', x.state, 'cancelled', jsonb_build_object('person_id', x.person_id, 'note', n));
  return p_id;
end $$;

-- ---------- 四、新人满期未进研究单元 ----------
insert into path_param (key, value) values ('hr_join_no_unit_days', '28'::jsonb) on conflict (key) do nothing;

-- 天数的说法：14 天的整倍数说「N 期」，否则说「N 天」
create or replace function hr_days_label(p_days int)
returns text language sql immutable as $$
  select case when p_days > 0 and p_days % 14 = 0 and p_days / 14 <= 10
              then (array['一','两','三','四','五','六','七','八','九','十'])[p_days / 14] || '期'
              else p_days || ' 天' end
$$;

create or replace function join_tick()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare p record; r record; k int := 0; who uuid; d int; lbl text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  begin d := (hr_param('hr_join_no_unit_days', '28'::jsonb) #>> '{}')::int; exception when others then d := 28; end;
  d := coalesce(d, 28); lbl := hr_days_label(d);
  for p in select x.* from person x join app_user u on u.id = x.user_id
           where u.active and x.status in ('active','offroll') and x.rank = 'intern' and x.joined_on is not null and x.joined_on <= app_today() - d
             and not exists (select 1 from project q where q.layer = 'paper' and q.active and q.owner_id = x.user_id)
             and not exists (select 1 from project_member m join project q on q.id = m.project_id where m.user_id = x.user_id and m.left_on is null and q.layer = 'paper' and q.active) loop
    insert into join_notice (person_id, kind) values (p.id, 'no_unit') on conflict do nothing;
    if not found then continue; end if;
    k := k + 1;
    for who in select id from app_user where active and user_perm(id, 'people.manage') loop
      perform notify_sys(who, format('%s 加入已满%s（%s 加入）仍未进入任何研究单元。按成长路径第三节，请办理离开，或确认其已在研究单元中工作', p.name, lbl, p.joined_on));
    end loop;
    perform notify_sys(p.user_id, format('你加入中心已满%s，仍未进入任何研究单元。按成长路径，去回应某个研究单元的一条质疑、经负责人同意即可进入；未进入的将办理离开', lbl));
  end loop;
  for r in select t.* from term_review t where t.conclusion = 'improve' and t.status = 'done' and t.goals_met is null and t.goals_due <= app_today() loop
    insert into term_notice values (r.id, 'goals_due') on conflict do nothing;
    if not found then continue; end if;
    k := k + 1;
    perform notify_sys(x.user_id, format('改进目标到期：%s 的 %s 学期考核改进目标今天到期，请在「加入与考核」页记录是否达成', (select name from app_user where id = r.user_id), r.term))
    from term_reviewer x where x.review_id = r.id;
  end loop;
  return k;
end $$;

-- ---------- 二、五：重定义（全文） ----------
CREATE OR REPLACE FUNCTION public.hr_public_form_before_intent(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c hr_collection;a hr_application;begin
 if length(p_token)<>64 then raise exception '链接失效';end if;
 select * into c from hr_collection where token_hash in (hr_token_hash(p_token),md5(p_token)) and not revoked and submitted_at is null and expires_at>now();
 if c.id is null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id;
 if a.state not in('new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending') then raise exception '当前阶段已关闭收集';end if;
 return jsonb_build_object('start_on',a.collection_on,'days',10,'duration',a.duration,'timezone','Asia/Shanghai','directions',(select jsonb_agg(jsonb_build_object('code',code,'name',name) order by sort) from hr_direction));
end $function$;

CREATE OR REPLACE FUNCTION public.hr_public_submit(p_token text, p_slots jsonb, p_note text, p_direction text, p_intent text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare collection hr_collection;
begin
 perform hr_public_form(p_token);
 select * into collection from hr_collection where token_hash in (hr_token_hash(p_token),md5(p_token)) for update;
 if collection.id is null or collection.revoked or collection.submitted_at is not null then
  raise exception '链接失效或已提交';
 end if;
 if (select intent_trial from hr_recruit_settings where id) then
  if p_intent is null or p_intent not in ('learn','lead') then raise exception '请选择进组后的目标'; end if;
  update hr_application set interview_intent=p_intent
  where id=collection.application_id;
 end if;
 perform hr_public_submit(p_token,p_slots,p_note,p_direction);
end $function$;

CREATE OR REPLACE FUNCTION public.hr_public_submit(p_token text, p_slots jsonb, p_note text, p_direction text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare aid uuid;tid uuid;begin
 select c.application_id,a.talent_id into aid,tid from hr_collection c join hr_application a on a.id=c.application_id where c.token_hash in (hr_token_hash(p_token),md5(p_token));
 perform hr_public_submit_before_talent(p_token,p_slots,p_note,p_direction);
 if tid is not null then update hr_talent set state='recruiting',revision=revision+1,updated_at=now() where id=tid;end if;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_public_submit_before_talent(p_token text, p_slots jsonb, p_note text, p_direction text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c hr_collection;a hr_application;d hr_direction;prior text:=current_setting('app.uid',true);b timestamptz;e timestamptz;s jsonb;ready boolean;pair uuid[];begin
 perform hr_public_form(p_token);
 select * into c from hr_collection where token_hash in (hr_token_hash(p_token),md5(p_token)) for update;
 if c.revoked or c.submitted_at is not null then raise exception '链接失效或已提交';end if;
 select * into a from hr_application where id=c.application_id for update;
 if (select intent_trial from hr_recruit_settings where id) and a.interview_intent is null then
  raise exception '请选择进组后的目标';
 end if;
 select * into d from hr_direction where code=p_direction;
 if d.code is null then raise exception '请选择一个面试方向';end if;
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots)=0 or jsonb_array_length(p_slots)>400 or length(coalesce(p_note,''))>1000 then raise exception '请选择时段，备注不超过1000字';end if;
 for s in select value from jsonb_array_elements(p_slots) loop
 b:=(s->>'start')::timestamptz;e:=(s->>'end')::timestamptz;
 if b is null or e is null or b<now() or e-b<make_interval(mins=>a.duration) or (b at time zone 'Asia/Shanghai')::date<a.collection_on or (e at time zone 'Asia/Shanghai')::date>a.collection_on+9 then raise exception '时段超出收集窗口、已过期或不足面试时长';end if;
 end loop;
 if a.interview_intent is null then
  pair:=hr_balanced_pair(d.code,a.interview_intent,a.id);
  ready:=cardinality(pair)=2;
 else
  ready:=false;
 end if;
 update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
 update hr_application set direction_code=d.code,direction=d.name,judge1_id=case when ready then pair[1] else judge1_id end,judge2_id=case when ready then pair[2] else judge2_id end,slots=p_slots,first_slots='[]',second_slots='[]',confirmed_start=null,confirmed_end=null,candidate_note=p_note,state=case when ready then 'judge1' else 'direction_pending' end,revision=revision+1,score_reminded=false where id=a.id;
 perform set_config('app.uid',a.owner_id::text,true);
 if ready then insert into hr_interview_assignment(application_id,user_id,position) values(a.id,pair[1],1),(a.id,pair[2],2);perform hr_task(pair[1],'application',a.id,'博士一按方向选择可用时段');
 else perform hr_task(a.owner_id,'application',a.id,'配置面试官并分派');end if;
 insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,a.owner_id,'candidate_form','候选人通过专用收集链接提交时段与方向：'||d.name);
 perform set_config('app.uid',coalesce(prior,''),true);
 update hr_collection set submitted_at=now() where id=c.id;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_resend_invitation(p_id uuid, p_confirmed boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   and token_hash in (hr_token_hash(substring(original.body from '/#/hr-form/([a-f0-9]{64})')),md5(substring(original.body from '/#/hr-form/([a-f0-9]{64})')))
   and not revoked and submitted_at is null and expires_at>now()) then
   raise exception '原选时链接已失效，请使用有效链接重新安排邀约';
 end if;
 insert into hr_invitation(application_id,template_id,template_revision,recipient,subject,body,created_by,attachment_ids,resend_of)
 values(application.id,original.template_id,original.template_revision,original.recipient,original.subject,original.body,app_uid(),original.attachment_ids,original.id)
 returning id into new_id;
 return new_id;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_create_collection(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application; tok text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 perform need_perm('hr.manage');select * into a from hr_application where id=p_id for update;
 if a.id is null or a.pause_invite or a.state not in ('new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending') then raise exception '当前申请不能发起收集，博士暂停须先解除';end if;
 update hr_collection set revoked=true where application_id=p_id;
 update hr_application set collection_on=app_today(),revision=revision+1 where id=p_id;
 insert into hr_collection(application_id,token_hash,expires_at) values(p_id,hr_token_hash(tok),((app_today()+10)::timestamp at time zone 'Asia/Shanghai'));
 return jsonb_build_object('token',tok,'expires_on',app_today()+9);
end $function$;

CREATE OR REPLACE FUNCTION public.hr_action_before_candidate_handoff(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ap hr_approval;a hr_application;rid uuid;begin
 if p_kind='approval' and p_action='decide' then
  select * into ap from hr_approval where id=p_id for update;
  if ap.object_kind='application' and ap.stage='first' and p_payload->>'decision'='approved' and app_uid() is distinct from ap.approver_id and has_perm('hr.manage') then
   if ap.state<>'pending' or ap.revision is distinct from p_revision then raise exception '审批版本已变化或已处理';end if;
   select * into a from hr_application where id=ap.object_id for update;
   if a.state<>'first_approval' or (select count(distinct judge_id) from hr_score where application_id=a.id and judge_id in(a.judge1_id,a.judge2_id))<>2 then raise exception '须收齐两位博士评价后方可通过一面';end if;
   if app_uid() in(a.judge1_id,a.judge2_id) then raise exception '不能审批本人参与评分的面试';end if;
   update hr_approval set state='approved',revision=revision+1,note=p_payload->>'note',decided_at=now(),decided_by=app_uid() where id=p_id;
   update hr_application set state='second',revision=revision+1 where id=a.id;
   update hr_work_item set state='done' where object_kind='application' and object_id=a.id and state='open';
   perform hr_task(a.second_manager_id,'application',a.id,'安排二面时间');
   perform hr_task(a.owner_id,'application',a.id,'准备二面');
   insert into hr_event(object_kind,object_id,actor_id,action,note) values('application',a.id,app_uid(),'first_approved_by_hr',p_payload->>'note');
   return p_id;
  end if;
 end if;
 if p_kind='application' and p_action='second_finish' then
  select * into a from hr_application where id=p_id for update;
  if a.approver_id=app_uid() and hr_teacher(app_uid()) then
   if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新';end if;
   if a.state<>'second' or a.second_start is null or a.second_finished_at is not null then raise exception '需先排期，当前不能确认二面结束';end if;
   update hr_application set second_finished_at=now(),second_finished_by=app_uid(),revision=revision+1 where id=p_id;
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(a.approver_id,'application',p_id,'二面结果');perform hr_task(a.second_manager_id,'application',p_id,'二面结果');
   insert into hr_event(object_kind,object_id,actor_id,action) values('application',p_id,app_uid(),'second_finish');return p_id;
  end if;
 end if;
 if p_kind='record' and (p_payload->>'kind'='dual' or exists(select 1 from hr_record where id=p_id and kind='dual')) then raise exception '双选模块暂未开放，后续将在独立专栏启用';end if;
 rid:=hr_action_v9(p_kind,p_id,p_action,p_payload,p_revision);
 if p_kind='approval' and p_action='decide' then update hr_approval set decided_by=app_uid() where id=p_id and state<>'pending';end if;
 return rid;end $function$;

CREATE OR REPLACE FUNCTION public.hr_action_v8(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare rid uuid;d jsonb:=coalesce(p_payload,'{}');s hr_recruit_settings;begin
 select * into s from hr_recruit_settings;
 if p_kind='application' and p_action='create' and s.teacher_id is not null then
  d:=d||jsonb_build_object('approver_id',s.teacher_id,'second_manager_id',s.coordinator_id);
 end if;
 rid:=hr_action_v6(p_kind,p_id,p_action,d,p_revision);
 if p_kind='application' and p_action='second_schedule' then update hr_application set second_meeting_note=left(p_payload->>'note',1000),second_note_result=null where id=p_id;
 elsif p_kind='application' and p_action='rollback' then update hr_application set second_meeting_note=null where id=p_id;end if;
 return rid;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_action(p_kind text, p_id uuid, p_action text, p_payload jsonb, p_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application; replacement uuid; position_ int; term_ text; intent text;
begin
 if p_kind='exit' and p_action='cancel' then return hr_cancel_exit(p_id,p_revision,p_payload->>'note'); end if;
 if p_kind='application' and p_action in ('collect','replace_interviewer','refuse_interview','request_replacement','recuse_interview','insufficient_interviewers') then
  select * into a from hr_application where id=p_id for update;
  if not found or not hr_app_visible(a) or a.revision is distinct from p_revision then
   raise exception '无权办理或版本已变化，请刷新';
  end if;
  if p_action='collect' and p_payload ? 'direction' and (select intent_trial from hr_recruit_settings where id) then
   perform need_perm('people.manage');
   intent:=p_payload->>'intent';
   if intent is null or intent not in ('lead','learn') then raise exception '请补录进组目标'; end if;
   update hr_application set interview_intent=intent where id=p_id;
  elsif p_action='replace_interviewer' then
   perform need_perm('people.manage');
   if a.state<>'replacement_pending' then raise exception '没有待处理的更换申请'; end if;
   replacement:=(p_payload->>'judge_id')::uuid;
   if replacement is null or replacement in (a.judge1_id,a.judge2_id) or not exists(
    select 1 from hr_interviewer_rank(a.direction_code,a.interview_intent) where user_id=replacement
   ) or exists(select 1 from hr_interview_refusal where application_id=p_id and user_id=replacement) then
    raise exception '请选择另一位符合方向资格的面试官';
   end if;
   position_:=case a.replacement_stage when 'judge1' then 1 else 2 end;
   update hr_application set judge1_id=case when position_=1 then replacement else judge1_id end,
    judge2_id=case when position_=2 then replacement else judge2_id end,
    first_slots=case when position_=1 then '[]'::jsonb else first_slots end,
    second_slots='[]',state=a.replacement_stage,replacement_stage=null,revision=revision+1 where id=p_id;
   insert into hr_interview_assignment(application_id,user_id,position) values(p_id,replacement,position_);
   update hr_work_item set state='done' where object_kind='application' and object_id=p_id and state='open';
   perform hr_task(replacement,'application',p_id,case position_ when 1 then '第一位面试官选择可用时段' else '第二位面试官选择交集时段' end);
   insert into hr_event(object_kind,object_id,actor_id,action,note)
   values('application',p_id,app_uid(),p_action,p_payload::text);
   return p_id;
  elsif p_action in ('refuse_interview','recuse_interview','request_replacement') and a.interview_intent is not null then
   if a.interview_intent is null or not coalesce(
    (a.state='judge1' and a.judge1_id=app_uid()) or (a.state='judge2' and a.judge2_id=app_uid()),false
   ) then raise exception '仅当前获指派的面试官可使用拒绝卡'; end if;
   if p_action='refuse_interview' then
    term_:=council_term(app_today());
    perform pg_advisory_xact_lock(hashtext('hr_interview_refusal'),hashtext(app_uid()::text));
    if (select count(*) from hr_interview_refusal where user_id=app_uid() and term=term_)>=3 then
     raise exception '本学期三张拒绝卡均已用完';
    end if;
   end if;
   insert into hr_interview_refusal(application_id,user_id,term,reason)
   values(p_id,app_uid(),term_,case p_action when 'refuse_interview' then 'card' when 'recuse_interview' then 'conflict' else 'no_time' end);
   perform hr_action_before_intent(p_kind,p_id,'request_replacement',p_payload,p_revision);
   if p_action<>'request_replacement' then
    insert into hr_event(object_kind,object_id,actor_id,action)
    values('application',p_id,app_uid(),p_action);
   end if;
   return p_id;
  elsif p_action='insufficient_interviewers' then
   if a.interview_intent is null or a.state not in ('direction_pending','replacement_pending') then
    raise exception '当前申请不可因面试官不足办结';
   end if;
   if a.state='replacement_pending' and exists(select 1 from hr_interviewer_rank(a.direction_code,a.interview_intent) r
    where r.user_id is distinct from a.judge1_id and r.user_id is distinct from a.judge2_id
    and not exists(select 1 from hr_interview_refusal x where x.application_id=p_id and x.user_id=r.user_id)) then
    raise exception '仍有合资格的替补面试官，请先处理改派';
   end if;
   if a.state='direction_pending' and cardinality(hr_balanced_pair(a.direction_code,a.interview_intent,a.id))=2 then
    raise exception '仍可凑齐两位合资格的面试官，请先指派';
   end if;
   perform hr_close_interview(p_id,p_revision,'无法凑齐两位合资格面试官，简历拒绝');
   update hr_talent set state='declined',revision=revision+1,updated_at=now() where id=a.talent_id;
   insert into hr_event(object_kind,object_id,actor_id,action)
   values('application',p_id,app_uid(),p_action);
   return p_id;
  end if;
 end if;
 return hr_action_before_intent(p_kind,p_id,p_action,p_payload,p_revision);
end $function$;

drop function if exists hr_action_v7(text, uuid, text, jsonb, integer);
drop function if exists hr_action_before_hr_initial(text, uuid, text, jsonb, integer);
