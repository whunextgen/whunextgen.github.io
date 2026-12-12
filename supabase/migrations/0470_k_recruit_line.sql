-- 0470 招聘一条线（第二轮 k 线）：人才库、招聘候选人、面试申请三处状态同步；按邮箱查重并关联；婉拒和未通过经招聘邮箱发结果信；
-- 面试排期把时间和会议链接发给候选人；回退通知原面试官并同步人才状态；关闭面试同步人才和候选人；发信失败进经办人待办并私信；
-- 二面通过自动转候选人和加入申请；面试官参与记事件（计不计名义币由币线订阅）。
--   一、发信队列 hr_invitation 加 purpose（invite 邀约 / result 结果通知 / schedule 面试时间），结果信不挂邀约模板，可只挂人才或候选人
--   二、参数：三种信的模板（path_param，留空即不发），二面通过自动转加入申请的开关
--   三、k_recruit_close：一处关闭——面试申请关闭、人才改为未通过、候选人改为不录用（只改还没有结论的）
--   四、各入口：hr_talent_action（婉拒、新建查重、按邮箱关联候选人）、save_candidate、set_candidate_status、hr_open_candidate_intake、
--       hr_close_interview、hr_finish_invitation、hr_take_invitation、hr_cancel_invitation、hr_resend_invitation、hr_credit_volunteer_interview
--   五、hr_event → object_event 的桥：回退、二面结论、宣布结果三处在 hr_action 里只写了 hr_event，这里转成事件
--   六、事件处理：发结果信、发面试时间信、发信失败待办、回退通知、二面通过自动转加入（异步）、加入申请不予接收 / 撤回同步候选人
--   七、hr_calendar_meeting：日程写好后回写会议链接并发事件（worker 调）

-- ---------- 一、发信队列 ----------
alter table hr_invitation add column if not exists purpose text not null default 'invite';
alter table hr_invitation add column if not exists talent_id uuid references hr_talent;
alter table hr_invitation add column if not exists candidate_id uuid references candidate;
alter table hr_invitation add column if not exists ref text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hr_invitation_purpose_check') then
    alter table hr_invitation add constraint hr_invitation_purpose_check check (purpose in ('invite','result','schedule'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hr_invitation_invite_needs_app') then
    alter table hr_invitation add constraint hr_invitation_invite_needs_app
      check (purpose <> 'invite' or (application_id is not null and template_id is not null));
  end if;
end $$;
alter table hr_invitation alter column application_id drop not null;
alter table hr_invitation alter column template_id drop not null;
create index if not exists hr_invitation_ref on hr_invitation (purpose, ref);

create or replace view api.hr_invitation as select * from hr_invitation where has_perm('people.manage');
grant select on api.hr_invitation to app_api;

alter table hr_application add column if not exists first_meeting_url text;
alter table hr_application add column if not exists second_meeting_url text;

-- ---------- 二、参数 ----------
insert into path_param (key, value) values
  -- 正文空着就不发；draft 是建议正文，中心负责人同意后再填进 body
  ('hr_mail_tpl_decline', jsonb_build_object('subject', '申请结果通知',
    'body', '', 'draft', E'{{姓名}}您好：\n\n感谢你对中心的关注和申请。经综合评估，这次暂时没有合适的安排。你的资料会保留在中心人才库中，以后有合适的机会会再联系你。\n\n祝好！')),
  ('hr_mail_tpl_fail', jsonb_build_object('subject', '面试结果通知',
    'body', '', 'draft', E'{{姓名}}您好：\n\n感谢你参加中心的面试。经综合评估，这次没有通过。你的资料会保留在中心人才库中，以后有合适的机会会再联系你。\n\n祝好！')),
  ('hr_mail_tpl_schedule', jsonb_build_object('subject', '{{轮次}}时间确认',
    'body', '', 'draft', E'{{姓名}}您好：\n\n你的{{轮次}}时间已确定：{{时间}}（北京时间）。\n视频会议：{{会议链接}}\n\n如需调整，请直接回复本邮件。')),
  ('hr_auto_admit_on_pass', 'true'::jsonb)
on conflict (key) do nothing;

-- 排一封信：模板取参数，留空不发；同一收件人、同一用途、同一 ref 已排或已发的不重复
create or replace function k_queue_mail(p_purpose text, p_tpl text, p_email text, p_name text, p_app uuid, p_talent uuid, p_cand uuid, p_ref text, p_vars jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare tpl jsonb := hr_param(p_tpl); em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); subj text; body text; k text; who uuid; id_ uuid;
begin
  if tpl is null or jsonb_typeof(tpl) <> 'object' or nullif(btrim(coalesce(tpl->>'body', '')), '') is null then return null; end if;
  if em is null or em !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;
  if exists (select 1 from hr_invitation where purpose = p_purpose and ref is not distinct from p_ref
             and lower(btrim(recipient)) = em and state in ('queued','sending','sent')) then return null; end if;
  who := coalesce(app_uid(), hr_mail_owner());
  if who is null then return null; end if;
  subj := coalesce(nullif(btrim(coalesce(tpl->>'subject', '')), ''), '中心通知');
  body := tpl->>'body';
  subj := replace(subj, '{{姓名}}', coalesce(p_name, '')); body := replace(body, '{{姓名}}', coalesce(p_name, ''));
  for k in select jsonb_object_keys(coalesce(p_vars, '{}'::jsonb)) loop
    subj := replace(subj, '{{' || k || '}}', coalesce(p_vars->>k, ''));
    body := replace(body, '{{' || k || '}}', coalesce(p_vars->>k, ''));
  end loop;
  insert into hr_invitation (application_id, template_id, template_revision, recipient, subject, body, created_by, purpose, talent_id, candidate_id, ref)
  values (p_app, null, 0, btrim(p_email), left(subj, 200), body, who, p_purpose, p_talent, p_cand, p_ref)
  returning id into id_;
  return id_;
end $$;

-- ---------- 三、一处关闭 ----------
-- 面试申请关闭（不查权限和版本，由调用方查）：撤链接、取消待发邀约、退回审批、办结待办、记人事事件和对象事件
create or replace function k_close_application(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application;
begin
  select * into a from hr_application where id = p_id for update;
  if not found or a.closed_at is not null or a.state in ('rejected','completed') then return; end if;
  update hr_application set state = 'rejected', closed_at = now(), closed_by = coalesce(app_uid(), a.owner_id), revision = revision + 1 where id = p_id;
  update hr_collection set revoked = true where application_id = p_id and not revoked;
  update hr_invitation set state = 'cancelled', note = '人事关闭面试流程' where application_id = p_id and purpose = 'invite' and state = 'queued';
  update hr_approval set state = 'returned', note = '人事关闭面试流程', revision = revision + 1
  where object_kind = 'application' and object_id = p_id and state = 'pending';
  update hr_work_item set state = 'done' where state = 'open' and
    (object_kind = 'application' and object_id = p_id or object_kind = 'talent' and object_id = a.talent_id);
  insert into hr_event (object_kind, object_id, actor_id, action, note)
  values ('application', p_id, coalesce(app_uid(), a.owner_id), 'close_interview', nullif(left(btrim(coalesce(p_note, '')), 1000), ''));
  perform emit_event('hr_application', p_id, 'closed', a.state, 'rejected',
    jsonb_build_object('note', nullif(left(btrim(coalesce(p_note, '')), 300), ''), 'talent_id', a.talent_id, 'candidate_id', a.candidate_id));
end $$;

-- 人才、候选人、面试申请三处一起收口。p_cand_status 只改还没有结论（待处理、待定）的候选人；传空则不改候选人
create or replace function k_recruit_close(p_talent uuid, p_app uuid, p_cand uuid, p_cand_status text, p_note text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t hr_talent; a uuid := p_app; c uuid := p_cand; n text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if p_talent is not null then select * into t from hr_talent where id = p_talent for update; end if;
  if t.id is null and c is not null then select * into t from hr_talent where candidate_id = c for update; end if;
  if t.id is null and a is not null then select * into t from hr_talent where id = (select talent_id from hr_application where id = a) for update; end if;
  a := coalesce(a, t.application_id);
  c := coalesce(c, t.candidate_id, (select candidate_id from hr_application where id = a));
  if a is null and c is not null then
    select id into a from hr_application where candidate_id = c and closed_at is null and state not in ('rejected','completed') order by created_at desc limit 1;
  end if;
  if a is not null then perform k_close_application(a, coalesce(n, '人才与候选人同步关闭')); end if;
  if t.id is not null and t.state <> 'declined' then
    update hr_talent set state = 'declined', revision = revision + 1, updated_at = now() where id = t.id;
    update hr_work_item set state = 'done' where object_kind = 'talent' and object_id = t.id and state = 'open';
  end if;
  if c is not null and p_cand_status is not null then
    update candidate set status = p_cand_status, decision_note = coalesce(n, decision_note), decided_by = coalesce(app_uid(), decided_by),
      decided_at = now(), updated_at = now()
    where id = c and status in ('new','hold');
  end if;
end $$;

-- 人才按邮箱关联招聘候选人：同一邮箱只有一位候选人、且这位还没关联别的人才时才关联
create or replace function k_talent_link_candidate(p_talent uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t hr_talent; ids uuid[];
begin
  select * into t from hr_talent where id = p_talent;
  if t.id is null or t.candidate_id is not null or nullif(btrim(coalesce(t.email, '')), '') is null then return t.candidate_id; end if;
  select array_agg(id) into ids from candidate where lower(btrim(email)) = lower(btrim(t.email));
  if cardinality(ids) = 1 and not exists (select 1 from hr_talent where candidate_id = ids[1]) then
    update hr_talent set candidate_id = ids[1] where id = t.id;
    update hr_application set candidate_id = ids[1] where id = t.application_id and candidate_id is null;
    return ids[1];
  end if;
  return null;
end $$;

-- 发信失败的待办：同一对象没有别的失败信时办结
create or replace function k_close_fail_todo(m hr_invitation)
returns void language plpgsql security definer set search_path to 'public' as $$
declare tid uuid := coalesce(m.talent_id, (select talent_id from hr_application where id = m.application_id));
begin
  if exists (select 1 from hr_invitation x where x.state = 'failed' and x.id <> m.id
             and (x.talent_id = tid or x.application_id = m.application_id or x.candidate_id = m.candidate_id)) then return; end if;
  update hr_work_item set state = 'done' where state = 'open' and text = '邮件未确认送达，请核对发件箱后重发或取消'
    and ((object_kind = 'talent' and object_id = tid) or (object_kind = 'application' and object_id = m.application_id)
         or (object_kind = 'candidate' and object_id = m.candidate_id));
end $$;

-- ---------- 四、各入口 ----------
create or replace function hr_talent_action(p_action text, p_id uuid, p_data jsonb, p_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare rid uuid;c text;previous_category text;k text:=nullif(p_data->>'kind','');d jsonb:=p_data;em text:=nullif(lower(btrim(coalesce(p_data->>'email',''))),'');dup hr_talent;begin
 perform need_perm('hr.manage');
 if p_action='extract' then select id into rid from hr_talent where mail_id=(p_data->>'mail_id')::uuid;if rid is not null then return rid;end if;end if;
 -- 手建人才按邮箱查重（从邮件抽取的不拦：同一人可能多次来信）
 if p_action='create' and em is not null then
  perform pg_advisory_xact_lock(hashtext('hr_email:'||em));
  select * into dup from hr_talent where lower(btrim(email))=em order by created_at limit 1;
  if dup.id is not null then raise exception '人才库里已有使用此邮箱的记录（%），请在原记录上办理', coalesce(dup.name,'未填姓名');end if;
 end if;
 if p_action='save' then select category into previous_category from hr_talent where id=p_id;end if;
 if p_action in('create','extract','save') then
 c:=coalesce(nullif(p_data->>'category',''),previous_category,case k when 'master' then 'master_recommendation' when 'intern' then 'ri' when 'ri' then 'ri' when 'ra' then 'ra' when 'phd' then 'phd' else 'other' end);
 if c not in('master_recommendation','ra','phd','ri','international','other') then raise exception '申请分类无效';end if;
 if k is null then k:=case c when 'master_recommendation' then 'master' when 'ra' then 'ra' when 'phd' then 'phd' when 'ri' then 'ri' end;d:=d||jsonb_build_object('kind',k);end if;
 end if;
 rid:=hr_talent_action_before_daily(p_action,p_id,d,p_revision);
 if c is not null then update hr_talent set category=c,source=case when p_action='extract' and (p_data->>'provider') in ('deepseek','tokrouter') then 'api' else source end where id=rid;end if;
 if p_action in('create','extract') then perform k_talent_link_candidate(rid);end if;
 if p_action='decline' then
  -- 婉拒：同步候选人和面试申请，记事件（结果信由事件处理排进招聘邮箱）
  perform k_recruit_close(rid,null,null,'reject',coalesce(nullif(btrim(coalesce(p_data->>'note','')),''),'人事筛选未通过'));
  perform emit_event('hr_talent',rid,'declined','screening','declined',jsonb_build_object('note',nullif(left(btrim(coalesce(p_data->>'note','')),300),'')));
 end if;
 return rid;end $function$;

create or replace function hr_open_candidate_intake(p_candidate uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c candidate; kind_ text; id_ uuid; ids uuid[]; t hr_talent;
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
 -- 按邮箱查重：人才库里已有同一邮箱的，直接关联，不另建
 if nullif(btrim(coalesce(c.email,'')),'') is not null then
  perform pg_advisory_xact_lock(hashtext('hr_email:'||lower(btrim(c.email))));
  select array_agg(id) into ids from hr_talent where lower(btrim(email))=lower(btrim(c.email));
  if cardinality(ids)>1 then raise exception '人才库里有多条使用此邮箱的记录，请先在人才库核对'; end if;
  if cardinality(ids)=1 then
   select * into t from hr_talent where id=ids[1] for update;
   if t.candidate_id is not null and t.candidate_id<>c.id then raise exception '此邮箱在人才库里已对应另一位招聘候选人，请先核对'; end if;
   update hr_talent set candidate_id=c.id,revision=revision+1,updated_at=now() where id=t.id;
   update hr_application set candidate_id=c.id,revision=revision+1 where id=t.application_id and candidate_id is null;
   perform emit_event('hr_talent',t.id,'linked',null,t.state,jsonb_build_object('candidate_id',c.id,'by','email'));
   return t.id;
  end if;
 end if;
 id_:=hr_talent_action('create',null,jsonb_build_object('name',c.name,'email',c.email,
  'kind',kind_,'profile',jsonb_build_object('school',c.origin,'resume_link',c.resume_link,'summary',c.pubs)),0);
 update hr_talent set candidate_id=c.id where id=id_;
 perform emit_event('hr_talent',id_,'linked',null,'screening',jsonb_build_object('candidate_id',c.id,'by','intake'));
 return id_;
end $function$;

create or replace function save_candidate(p_id uuid, p_name text, p_email text, p_phone text, p_edu text, p_grad_time text, p_origin text, p_direction text, p_pubs text, p_apply_kind text, p_source text, p_track text, p_email_text text, p_resume_link text, p_entered_on date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid; t text := nullif(btrim(coalesce(p_resume_link, '')), ''); em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); dup candidate; ids uuid[];
begin
  perform need_perm('recruit.manage');
  if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception '请填写姓名'; end if;
  if not apply_kind_ok(coalesce(p_apply_kind, '其他')) then raise exception '申请类别不对'; end if;
  if t is not null and t !~ '^https?://' then raise exception '简历链接须以 http:// 或 https:// 开头'; end if;
  -- 按邮箱查重（不分大小写、去首尾空格）
  if em is not null then
    perform pg_advisory_xact_lock(hashtext('hr_email:' || em));
    select * into dup from candidate where lower(btrim(email)) = em and id is distinct from p_id order by seq limit 1;
    if dup.id is not null then raise exception '此邮箱已有候选人「%」（编号 %），请在原记录上修改', dup.name, dup.seq; end if;
  end if;
  if p_id is null then
    insert into candidate (name, email, phone, edu, grad_time, origin, direction, pubs, apply_kind, source, track, email_text, resume_link, entered_on, created_by)
    values (btrim(p_name), nullif(btrim(coalesce(p_email, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), nullif(p_edu, ''), nullif(btrim(coalesce(p_grad_time, '')), ''),
      nullif(btrim(coalesce(p_origin, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''), nullif(btrim(coalesce(p_pubs, '')), ''), coalesce(nullif(p_apply_kind, ''), '其他'),
      nullif(btrim(coalesce(p_source, '')), ''), nullif(p_track, ''), nullif(btrim(coalesce(p_email_text, '')), ''), t, coalesce(p_entered_on, app_today()), app_uid())
    returning id into v;
  else
    update candidate set name = btrim(p_name), email = nullif(btrim(coalesce(p_email, '')), ''), phone = nullif(btrim(coalesce(p_phone, '')), ''), edu = nullif(p_edu, ''),
      grad_time = nullif(btrim(coalesce(p_grad_time, '')), ''), origin = nullif(btrim(coalesce(p_origin, '')), ''), direction = nullif(btrim(coalesce(p_direction, '')), ''),
      pubs = nullif(btrim(coalesce(p_pubs, '')), ''), apply_kind = coalesce(nullif(p_apply_kind, ''), '其他'), source = nullif(btrim(coalesce(p_source, '')), ''),
      track = nullif(p_track, ''), email_text = nullif(btrim(coalesce(p_email_text, '')), ''), resume_link = t, entered_on = coalesce(p_entered_on, entered_on), updated_at = now()
    where id = p_id returning id into v;
    if v is null then raise exception '没有这位候选人'; end if;
  end if;
  -- 关联人才库：同一邮箱只有一条还没关联的人才记录时关联
  if em is not null and not exists (select 1 from hr_talent where candidate_id = v) then
    select array_agg(id) into ids from hr_talent where lower(btrim(email)) = em and candidate_id is null;
    if cardinality(ids) = 1 then
      update hr_talent set candidate_id = v, revision = revision + 1, updated_at = now() where id = ids[1];
      update hr_application set candidate_id = v where talent_id = ids[1] and candidate_id is null;
    end if;
  end if;
  perform emit_event('candidate', v, case when p_id is null then 'created' else 'updated' end, null, (select status from candidate where id = v),
    jsonb_build_object('talent_id', (select id from hr_talent where candidate_id = v)));
  return v;
end $function$;

create or replace function set_candidate_status(p_id uuid, p_status text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c candidate; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = p_id for update;
  if not found then raise exception '没有这位候选人'; end if;
  if c.status = 'offer' then raise exception '已推荐加入，结论不能再改'; end if;
  if p_status not in ('new','hold','reject','withdrawn') then raise exception '状态不对'; end if;
  if p_status in ('reject','withdrawn') and n is null then raise exception '请写明原因'; end if;
  update candidate set status = p_status, decision_note = case when p_status = 'new' then decision_note else n end,
    decided_by = case when p_status = 'new' then decided_by else app_uid() end, decided_at = case when p_status = 'new' then decided_at else now() end, updated_at = now()
  where id = p_id;
  -- 人才库和面试申请同步
  if p_status in ('reject','withdrawn') then
    perform k_recruit_close(null, null, p_id, null, case p_status when 'reject' then '招聘不录用：' else '候选人放弃：' end || n);
  elsif p_status = 'hold' then
    update hr_application set pause_invite = true, revision = revision + 1
    where candidate_id = p_id and closed_at is null and state in ('new','collecting') and not pause_invite;
  elsif p_status = 'new' and c.status = 'hold' then
    update hr_application set pause_invite = false, revision = revision + 1
    where candidate_id = p_id and closed_at is null and state in ('new','collecting') and pause_invite;
  end if;
  perform emit_event('candidate', p_id, 'status_changed', c.status, p_status, jsonb_build_object('note', left(n, 300)));
end $function$;

create or replace function hr_close_interview(p_id uuid, p_revision integer, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application;
begin
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id for update;
 if not found or a.revision is distinct from p_revision or a.state in ('rejected','completed') then
  raise exception '流程已结束或版本变化，请刷新';
 end if;
 perform k_close_application(p_id, p_note);
 -- 人才改为未通过，候选人（还没有结论的）改为不录用
 perform k_recruit_close(a.talent_id, p_id, a.candidate_id, 'reject', coalesce('面试已关闭：'||nullif(btrim(coalesce(p_note,'')),''), '面试已关闭'));
end $function$;

create or replace function hr_take_invitation()
 RETURNS SETOF hr_invitation
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 perform need_perm('hr.manage');
 update hr_work_item w set state='done' where w.text='发送并核对邀约邮件' and w.state='open' and exists(select 1 from hr_invitation m join hr_application a on a.id=m.application_id where m.application_id=w.object_id and m.purpose='invite' and m.state='queued' and (a.pause_invite or a.state not in('new','collecting')));
 update hr_invitation m set state='cancelled',note='申请已进入下游阶段或暂停邀约，自动取消待发邮件' from hr_application a where a.id=m.application_id and m.purpose='invite' and m.state='queued' and (a.pause_invite or a.state not in('new','collecting'));
 return query update hr_invitation set state='sending' where id=(select id from hr_invitation where state='queued' order by created_at for update skip locked limit 1) returning *;
end $function$;

create or replace function hr_finish_invitation(p_id uuid, p_ok boolean, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m hr_invitation;tid uuid;begin
 perform need_perm('hr.manage');select * into m from hr_invitation where id=p_id for update;
 if m.id is null then raise exception '发信记录不存在';end if;
 if m.purpose<>'invite' then
  if m.state is distinct from 'sending' or p_ok is null then raise exception '发送状态无效';end if;
  update hr_invitation set state=case when p_ok then 'sent' else 'failed' end,note=left(p_note,1000),sent_at=case when p_ok then now() end where id=p_id;
 else
  select talent_id into tid from hr_application where id=m.application_id;
  if tid is null then perform hr_finish_invitation_before_talent(p_id,p_ok,p_note);
  else
   if m.state is distinct from 'sending' or p_ok is null then raise exception '发送状态无效';end if;
   update hr_invitation set state=case when p_ok then 'sent' else 'failed' end,note=left(p_note,1000),sent_at=case when p_ok then now() end where id=p_id;
   if p_ok then update hr_talent set state=case when state='invitation_queued' then 'awaiting_slots' else state end,revision=revision+1 where id=tid;update hr_work_item set state='done' where object_kind='talent' and object_id=tid and text='发送并核对人才邀约' and state='open';end if;
  end if;
  -- 失败：原来的「发送并核对」待办办结，换成核对失败的待办（由事件处理派给经办人）
  if not p_ok then
   update hr_work_item set state='done' where state='open' and text in('发送并核对人才邀约','发送并核对邀约邮件')
    and ((object_kind='talent' and object_id=tid) or (object_kind='application' and object_id=m.application_id));
  end if;
 end if;
 perform emit_event('hr_invitation',p_id,case when p_ok then 'sent' else 'failed' end,'sending',case when p_ok then 'sent' else 'failed' end,
  jsonb_build_object('purpose',m.purpose,'application_id',m.application_id,'talent_id',coalesce(m.talent_id,tid),'candidate_id',m.candidate_id,'note',left(p_note,300)));
end $function$;

create or replace function hr_cancel_invitation(p_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m hr_invitation;begin
 perform need_perm('hr.manage');
 update hr_invitation set state='cancelled',note=left(p_note,1000) where id=p_id and state in('queued','failed') returning * into m;
 if m.id is null then raise exception '仅未发送或失败记录可以取消；发送中请先核对邮件服务';end if;
 if m.application_id is not null then
  update hr_work_item set state='done' where object_kind='application' and object_id=m.application_id and text='发送并核对邀约邮件' and state='open';
 end if;
 perform k_close_fail_todo(m);
 perform emit_event('hr_invitation',p_id,'cancelled',null,'cancelled',jsonb_build_object('purpose',m.purpose,'note',left(p_note,300)));
end $function$;

create or replace function hr_resend_invitation(p_id uuid, p_confirmed boolean)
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
 if original.purpose<>'invite' then
  -- 结果信、面试时间信：只重发失败的
  if original.state<>'failed' then raise exception '只有未确认送达的邮件可以重发'; end if;
  if exists(select 1 from hr_invitation where resend_of=p_id or (purpose=original.purpose and ref is not distinct from original.ref
            and lower(btrim(recipient))=lower(btrim(original.recipient)) and state in ('queued','sending','sent'))) then
   raise exception '已有重发记录或待发送邮件，请刷新';
  end if;
  insert into hr_invitation(application_id,template_id,template_revision,recipient,subject,body,created_by,attachment_ids,resend_of,purpose,talent_id,candidate_id,ref)
  values(original.application_id,null,0,original.recipient,original.subject,original.body,app_uid(),original.attachment_ids,original.id,original.purpose,original.talent_id,original.candidate_id,original.ref)
  returning id into new_id;
  perform k_close_fail_todo(original);
  return new_id;
 end if;
 select * into application from hr_application where id=original.application_id for update;
 if original.state not in ('sent','failed') or application.pause_invite
    or application.state not in ('new','collecting') then
   raise exception '当前阶段不能重发邀约';
 end if;
 if exists(select 1 from hr_invitation where resend_of=p_id or
   (application_id=application.id and purpose='invite' and state in ('queued','sending'))) then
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
 if original.state='failed' then perform k_close_fail_todo(original); end if;
 return new_id;
end $function$;

-- 二面通过转加入申请：转之前按邮箱和姓名对上已登记的招聘候选人（只对没有结论、没关联别的人才的那一位），不另建；同邮箱不同名的不对上
create or replace function hr_admit_candidate(p_id uuid, p_revision integer, p_kind text DEFAULT NULL::text, p_intro text DEFAULT NULL::text, p_unit uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application; c candidate; cid uuid; k text; aid uuid; intro text; ids uuid[];
begin
 perform need_perm('hr.manage');
 select * into a from hr_application where id=p_id for update;
 if not found or a.owner_id is distinct from app_uid() then raise exception '由这份招录申请的经办人办理' using errcode = '42501'; end if;
 if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新'; end if;
 if a.state<>'onboarding' or a.second_result is distinct from 'pass' or a.closed_at is not null then raise exception '二面通过后才能转加入申请'; end if;
 if a.candidate_id is null and not exists(select 1 from hr_talent where id=a.talent_id and candidate_id is not null)
    and nullif(btrim(coalesce(a.email,'')),'') is not null then
  perform pg_advisory_xact_lock(hashtext('hr_email:'||lower(btrim(a.email))));
  select array_agg(x.id) into ids from candidate x where lower(btrim(x.email))=lower(btrim(a.email)) and btrim(x.name)=btrim(a.candidate_name) and x.status in ('new','hold')
   and not exists(select 1 from hr_talent t where t.candidate_id=x.id);
  if cardinality(ids)=1 then
   update hr_application set candidate_id=ids[1] where id=a.id;
   update hr_talent set candidate_id=ids[1] where id=a.talent_id and candidate_id is null;
  end if;
 end if;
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
end $function$;

-- 面试官参与：初面评价提交即记一条事件（志愿面试官的 awarded_at 照旧）；计不计名义币由币线订阅这条事件
create or replace function hr_credit_volunteer_interview()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hr_application;
begin
 select * into a from hr_application where id=new.application_id;
 if a.id is not null and new.judge_id in (a.judge1_id,a.judge2_id) and a.interview_intent is not null
  and a.confirmed_end<=now() and a.closed_at is null then
  update hr_interview_volunteer set awarded_at=now() where application_id=new.application_id
   and user_id=new.judge_id and awarded_at is null;
 end if;
 if tg_op='INSERT' and a.id is not null and new.judge_id in (a.judge1_id,a.judge2_id) then
  perform emit_event('hr_application',new.application_id,'interviewer_participated',null,a.state,
   jsonb_build_object('user_id',new.judge_id,'round','first','score_id',new.id,
     'volunteer',exists(select 1 from hr_interview_volunteer where application_id=new.application_id and user_id=new.judge_id)));
 end if;
 return new;
end $function$;

-- ---------- 五、hr_event → object_event ----------
create or replace function trg_k_hr_event_bridge()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare a hr_application;
begin
  if new.object_kind <> 'application' or new.action not in ('rollback','second_conclusion','announce_result') then return null; end if;
  select * into a from hr_application where id = new.object_id;
  if a.id is null then return null; end if;
  if new.action = 'rollback' then
    perform emit_event('hr_application', a.id, 'rolled_back', null, a.state, jsonb_build_object('note', left(new.note, 300)));
  elsif new.action = 'second_conclusion' then
    perform emit_event('hr_application', a.id, case when a.second_result = 'pass' then 'second_passed' else 'second_failed' end, 'second', a.state, '{}'::jsonb);
  else
    perform emit_event('hr_application', a.id, 'result_announced', 'result_pending', a.state, '{}'::jsonb);
  end if;
  return null;
end $$;
drop trigger if exists zz_k_hr_event_bridge on hr_event;
create trigger zz_k_hr_event_bridge after insert on hr_event for each row execute function trg_k_hr_event_bridge();

-- ---------- 六、事件处理 ----------
-- 婉拒：发结果信
create or replace function k_on_talent_declined(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t hr_talent;
begin
  select * into t from hr_talent where id = e.obj_id;
  if t.id is null then return; end if;
  perform k_queue_mail('result', 'hr_mail_tpl_decline', t.email, t.name, t.application_id, t.id, t.candidate_id, 'decline:' || t.id::text);
end $$;

-- 招聘不录用：发结果信（人才库那边已婉拒并发过的，按收件人不重复）
create or replace function k_on_candidate_status(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c candidate; t hr_talent;
begin
  if e.to_state <> 'reject' then return; end if;
  select * into c from candidate where id = e.obj_id;
  select * into t from hr_talent where candidate_id = c.id;
  if t.id is not null and exists (select 1 from hr_invitation where purpose = 'result' and talent_id = t.id and state in ('queued','sending','sent')) then return; end if;
  perform k_queue_mail('result', 'hr_mail_tpl_decline', c.email, c.name, t.application_id, t.id, c.id, 'decline:' || coalesce(t.id, c.id)::text);
end $$;

-- 二面未通过、人事通知结果：同步人才和候选人，发结果信
create or replace function k_on_result_announced(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application;
begin
  select * into a from hr_application where id = e.obj_id;
  if a.id is null or a.second_result is distinct from 'fail' then return; end if;
  perform k_recruit_close(a.talent_id, a.id, a.candidate_id, 'reject', '二面未通过');
  perform k_queue_mail('result', 'hr_mail_tpl_fail', a.email, a.candidate_name, a.id, a.talent_id, a.candidate_id, 'fail:' || a.id::text);
end $$;

-- 面试时间定了（日程写好后）：把时间和会议链接发给候选人；同一轮同一时间只发一次
create or replace function k_on_interview_scheduled(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; r text := e.data->>'round'; b timestamptz; f timestamptz; url text;
begin
  select * into a from hr_application where id = e.obj_id;
  if a.id is null or a.closed_at is not null or a.state = 'rejected' then return; end if;
  b := case r when 'first' then a.confirmed_start else a.second_start end;
  f := case r when 'first' then a.confirmed_end else a.second_end end;
  url := case r when 'first' then a.first_meeting_url else a.second_meeting_url end;
  if b is null or f is null then return; end if;
  perform k_queue_mail('schedule', 'hr_mail_tpl_schedule', a.email, a.candidate_name, a.id, a.talent_id, a.candidate_id,
    r || ':' || extract(epoch from b)::bigint::text,
    jsonb_build_object('轮次', case r when 'first' then '初面' else '二面' end,
      '时间', to_char(b at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') || '–' || to_char(f at time zone 'Asia/Shanghai', 'HH24:MI'),
      '会议链接', coalesce(url, '会议链接稍后另行告知')));
end $$;

-- 发信未确认送达：经办人待办（派待办即私信）；原来的「发送并核对」待办已在 hr_finish_invitation 里办结
create or replace function k_on_invitation_failed(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare m hr_invitation; tid uuid := (e.data->>'talent_id')::uuid; who uuid; kind_ text; oid uuid;
begin
  select * into m from hr_invitation where id = e.obj_id;
  if m.id is null then return; end if;
  if tid is not null then kind_ := 'talent'; oid := tid; select owner_id into who from hr_talent where id = tid;
  elsif m.application_id is not null then kind_ := 'application'; oid := m.application_id; select owner_id into who from hr_application where id = oid;
  elsif m.candidate_id is not null then kind_ := 'candidate'; oid := m.candidate_id; who := hr_mail_owner();
  else return; end if;
  perform hr_task(who, kind_, oid, '邮件未确认送达，请核对发件箱后重发或取消');
  -- 派待办的私信不发给本人；发信进程常以经办人身份运行，这里补一条，保证经办人知道
  who := coalesce(who, hr_default_handler());
  if who is not null and who = app_uid() then
    perform notice_send(who, jsonb_build_object('text', format('邮件未确认送达：发给 %s 的「%s」。请在「招录」页核对发件箱后重发或取消。', m.recipient, m.subject)), false);
  end if;
end $$;

-- 回退：私信原面试官（及已进二面的老师、二面负责人），人才状态随节点
create or replace function k_on_application_rolled_back(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; who uuid; label text; second boolean;
begin
  select * into a from hr_application where id = e.obj_id;
  if a.id is null then return; end if;
  label := case a.state when 'collecting' then '重新收集候选人时间' when 'judge1' then '第一位面试官选时段' when 'judge2' then '第二位面试官选时段'
    when 'hr_confirm' then '人事确认面试时间' when 'scoring' then '初面评价' when 'second' then '二面' else a.state end;
  second := exists (select 1 from hr_approval where object_kind = 'application' and object_id = a.id and stage = 'first');
  for who in select distinct x from unnest(array[a.judge1_id, a.judge2_id] || case when second then array[a.approver_id, a.second_manager_id] else '{}'::uuid[] end) x
             where x is not null and x is distinct from e.actor loop
    if exists (select 1 from app_user where id = who and active) then
      perform notify_user(who, format('「%s」的招录申请已由人事回退到「%s」，之前派给你的相关事项已撤回；需要你再办时会重新派给你。', a.candidate_name, label));
    end if;
  end loop;
  update hr_talent set state = case when a.state in ('new','collecting') then 'awaiting_slots' else 'recruiting' end, revision = revision + 1, updated_at = now()
  where id = a.talent_id and state <> 'declined' and state is distinct from (case when a.state in ('new','collecting') then 'awaiting_slots' else 'recruiting' end);
end $$;

-- 二面通过：以经办人名义自动转招聘候选人和加入申请（异步；办不成就私信经办人，待办「二面通过，办理入职」留着手动办）
create or replace function k_on_second_passed(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a hr_application; prior text := coalesce(current_setting('app.uid', true), ''); prior_cache text := coalesce(current_setting('app.role_cache', true), ''); msg text;
begin
  if not coalesce((hr_param('hr_auto_admit_on_pass', 'true'::jsonb))::text::boolean, true) then return; end if;
  select * into a from hr_application where id = e.obj_id;
  if a.id is null or a.state <> 'onboarding' or a.second_result is distinct from 'pass' or a.closed_at is not null then return; end if;
  if exists (select 1 from candidate c join admission j on j.id = c.admission_id where c.id = a.candidate_id and j.status in ('pending','voting','recommended','admitted')) then return; end if;
  if not exists (select 1 from app_user where id = a.owner_id and active) then return; end if;
  perform set_config('app.uid', a.owner_id::text, true);
  perform set_config('app.role_cache', '', true);
  begin
    perform hr_admit_candidate(a.id, a.revision, null, null, null);
  exception when others then msg := sqlerrm;
  end;
  perform set_config('app.uid', prior, true);
  perform set_config('app.role_cache', prior_cache, true);
  if msg is not null then
    perform notify_user(a.owner_id, format('「%s」二面通过，自动转加入申请没有办成：%s。请在「招录」页手动转加入申请。', a.candidate_name, left(msg, 200)));
  end if;
end $$;

-- 加入申请不予建档 / 不予接收：候选人改为不录用，面试申请和人才同步关闭；撤回：候选人改回待定
create or replace function k_on_admission_ended(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c candidate;
begin
  for c in select * from candidate where admission_id = e.obj_id and status = 'offer' loop
    if e.event = 'declined' then
      update candidate set status = 'reject', decision_note = left('加入申请未通过' || coalesce('：' || nullif(btrim(coalesce(e.data->>'note', '')), ''), ''), 500),
        decided_at = now(), updated_at = now() where id = c.id;
      perform k_recruit_close(null, null, c.id, null, '加入申请未通过');
    else
      update candidate set status = 'hold', decision_note = '加入申请已撤回', decided_at = now(), updated_at = now() where id = c.id;
    end if;
  end loop;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('hr_talent', 'declined', 'k_on_talent_declined', '人才婉拒：经招聘邮箱发结果信'),
  ('candidate', 'status_changed', 'k_on_candidate_status', '候选人不录用：经招聘邮箱发结果信'),
  ('hr_application', 'result_announced', 'k_on_result_announced', '二面未通过并通知：同步人才和候选人，发结果信'),
  ('hr_application', 'interview_scheduled', 'k_on_interview_scheduled', '面试日程写好：把时间和会议链接发给候选人'),
  ('hr_application', 'rolled_back', 'k_on_application_rolled_back', '面试回退：私信原面试官，人才状态随节点'),
  ('hr_invitation', 'failed', 'k_on_invitation_failed', '发信未确认送达：经办人待办并私信'),
  ('admission', 'declined', 'k_on_admission_ended', '加入申请不予接收：候选人不录用，人才和面试申请同步关闭'),
  ('admission', 'withdrawn', 'k_on_admission_ended', '加入申请撤回：候选人改回待定')
on conflict do nothing;
insert into event_rule (obj_kind, event, handler, note, mode) values
  ('hr_application', 'second_passed', 'k_on_second_passed', '二面通过：以经办人名义自动转招聘候选人和加入申请', 'async')
on conflict do nothing;

-- ---------- 七、日程写好后回写会议链接（worker 调） ----------
create or replace function hr_calendar_meeting(p_job bigint, p_url text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare j hr_calendar_job; a hr_application; u text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into j from hr_calendar_job where id = p_job;
  if not found or j.act <> 'upsert' then return; end if;
  if u is not null and (u !~ '^https://' or length(u) > 500) then u := null; end if;
  select * into a from hr_application where id = j.application_id;
  if a.id is null or a.closed_at is not null or a.state = 'rejected' then return; end if;
  if u is not null then
    if j.round = 'first' then update hr_application set first_meeting_url = u where id = a.id and first_meeting_url is distinct from u;
    else update hr_application set second_meeting_url = u where id = a.id and second_meeting_url is distinct from u; end if;
  end if;
  perform emit_event('hr_application', a.id, 'interview_scheduled', null, a.state,
    jsonb_build_object('round', j.round, 'job_id', j.id, 'meeting_url', u));
end $$;
grant execute on function hr_calendar_meeting(bigint, text) to app_api;

-- 内部函数只由业务函数和事件分发调用，不直接对外
revoke execute on function k_queue_mail(text, text, text, text, uuid, uuid, uuid, text, jsonb) from public;
revoke execute on function k_close_application(uuid, text) from public;
revoke execute on function k_recruit_close(uuid, uuid, uuid, text, text) from public;
revoke execute on function k_talent_link_candidate(uuid) from public;
revoke execute on function k_close_fail_todo(hr_invitation) from public;
