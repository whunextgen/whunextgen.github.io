-- 0722 申请人的办理：送决定、录用、不录用、本人放弃（2026-12-23 定）
--   一、录用都由中心负责人决定，只走「首页 › 决定」（center_decision 的 admission）。不占名额的类别原来由人事确认建档，现在也送中心负责人；confirm_admission 停用。
--   二、同意录用：建一条「待入职」的人员档案（同一人已有档案的关联过去，不重复建），两边互记编号，发起入职清单。
--       到岗后由 confirm_onboard 确认入职，才算在岗；「加入中心」的后续（Aldine 邀请、网站条目、安排研究单元的任务）也挪到那时。
--   三、档案里有同名的已离开人员时，先核对是不是同一人（check_candidate_person），核对过才能录用。
--   四、旧的 offer_candidate、hr_admit_candidate、hr_handoff_candidate 照旧可用，最后都到 cand_submit。
--   五、加入申请的内容（api.admission）只给推荐人本人和管招聘的人看；原来全体成员都看得到。
-- 指南：已同步（「招聘」「加入中心」两节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0722：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0722：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;

-- ---------- 一、送决定 ----------
-- 内部：把一位申请人送中心负责人决定。权限由调用它的动作判断
create function cand_submit(p_id uuid, p_kind text, p_intro text, p_link text, p_unit uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate; y int := extract(year from app_today())::int; q int; i text := btrim(coalesce(p_intro, '')); l text := nullif(btrim(coalesce(p_link, '')), ''); was text; same text;
begin
  select * into c from candidate where id = p_id for update;
  if not found then raise exception '没有这位申请人'; end if;
  if p_kind is null or p_kind not in ('phd','postdoc','ra','master','ri','visitor') then raise exception '请选择加入类别'; end if;
  if i = '' or length(i) > 2000 then raise exception '请写明推荐理由：研究兴趣、已有工作、拟参与的课题或研究单元，不超过 2000 字'; end if;
  if l is not null and (l !~ '^https?://' or length(l) > 1000) then raise exception '材料链接须以 http:// 或 https:// 开头'; end if;
  if c.status = 'deciding' or exists (select 1 from candidate where name = c.name and id <> c.id and status = 'deciding') then raise exception '% 已有一份在办理中的加入申请', c.name; end if;
  if c.status not in ('new', 'interview') then raise exception '「%」现在是「%」，不能送决定', c.name, status_label('candidate', c.status); end if;
  if c.name = '未填姓名' then raise exception '请先补上申请人的姓名'; end if;
  if exists (select 1 from person where name = c.name and status in ('onboarding','active','offroll') and id is distinct from c.person_id) then raise exception '% 已在人员档案中', c.name; end if;
  if p_unit is not null and not exists (select 1 from project where id = p_unit and layer = 'paper' and active) then raise exception '请选择在办的研究单元'; end if;
  if admission_needs_vote(p_kind) then
    select quota into q from admission_quota where year = y and kind = p_kind;
    if q is null then raise exception '% 年度%名额尚未确定，请中心负责人先在「设置 › 招聘」确定名额', y, admission_kind_label(p_kind); end if;
    if admission_used(y, p_kind) >= q then raise exception '% 年度%名额已满（% 人）', y, admission_kind_label(p_kind), q; end if;
  end if;
  was := c.status;
  update candidate set join_at = now(), join_seq = nextval('candidate_join_seq'), join_year = y, join_kind = p_kind, join_intro = i, join_link = l, recommender_id = app_uid(), unit_id = p_unit where id = c.id returning * into c;
  perform cand_move(c.id, 'deciding', 'submit');
  if c.person_id is null and not c.person_checked and exists (select 1 from person where name = c.name and status = 'left') then same := '档案里有同名的已离开人员，请人事先核对是不是同一人'; end if;
  perform center_submit('admission', c.id, y, format('推荐接收 %s 为%s', c.name, admission_kind_label(p_kind)),
    format(E'推荐接收 %s 为%s%s\n学校：%s\n研究方向：%s\n推荐人：%s\n%s%s\n推荐理由：\n%s', c.name, admission_kind_label(p_kind),
      case when q is not null then format('（%s 年度名额 %s 人，含本人已用 %s 人）', y, q, admission_used(y, p_kind)) else '' end,
      coalesce(c.origin, '—'), coalesce(c.direction, '—'), (select name from app_user where id = app_uid()), coalesce('材料：' || c.join_link || E'\n', ''), coalesce(same || E'\n', ''), i), app_uid());
  return c.id;
end $$;

create or replace function admission_used(p_year int, p_kind text) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from candidate where join_year = p_year and join_kind = p_kind and status in ('deciding', 'hired') $$;

-- 在册成员推荐一位申请人（不经招聘登记的）
create or replace function submit_admission(p_name text, p_kind text, p_school text, p_direction text, p_intro text, p_link text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); cid uuid;
begin
  if app_uid() is null or not exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then raise exception '由在册成员推荐' using errcode = '42501'; end if;
  if n = '' or length(n) > 40 then raise exception '请填写姓名'; end if;
  if nullif(btrim(coalesce(p_link, '')), '') is not null and btrim(p_link) !~ '^https?://' then raise exception '材料链接须以 http:// 或 https:// 开头'; end if;
  insert into candidate (name, origin, direction, apply_kind, source, resume_link, created_by, status)
  values (n, left(nullif(btrim(coalesce(p_school, '')), ''), 120), left(nullif(btrim(coalesce(p_direction, '')), ''), 300), cand_apply_kind(p_kind), '成员推荐', nullif(btrim(coalesce(p_link, '')), ''), app_uid(), 'new') returning id into cid;
  return cand_submit(cid, p_kind, p_intro, p_link, null);
end $$;

-- 招聘里送中心负责人决定。进了面试的须二面通过（参数 hr_interview_required）
create function submit_candidate(p_id uuid, p_kind text, p_intro text, p_unit uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这位申请人'; end if;
  if c.status in ('hired', 'reject', 'withdrawn') then raise exception '这位申请人已有结论'; end if;
  if coalesce((hr_param('hr_interview_required', 'true'::jsonb))::text::boolean, true)
     and (c.intake_at is not null or exists (select 1 from hr_application where candidate_id = c.id))
     and not exists (select 1 from hr_application where candidate_id = c.id and state = 'onboarding' and second_result = 'pass' and closed_at is null) then
    raise exception '已进入筛选或面试，请在二面通过后送决定';
  end if;
  perform cand_submit(c.id, p_kind, p_intro, c.resume_link, p_unit);
  update hr_work_item w set state = 'done' from hr_application h where h.candidate_id = c.id and w.object_kind = 'application' and w.object_id = h.id and w.state = 'open' and h.state = 'onboarding';
  return c.id;
end $$;

create or replace function offer_candidate(p_id uuid, p_kind text, p_intro text) returns uuid language sql security definer set search_path = public as $$ select submit_candidate(p_id, p_kind, p_intro, null) $$;
drop function offer_candidate_before_hr_handoff(uuid, text, text);

create or replace function hr_handoff_candidate(p_id uuid, p_revision int, p_resume_link text) returns uuid language plpgsql security definer set search_path = public as $$
declare a hr_application; l text := nullif(btrim(coalesce(p_resume_link, '')), '');
begin
  perform need_perm('hr.manage');
  select * into a from hr_application where id = p_id and owner_id = app_uid() for update;
  if not found or a.revision is distinct from p_revision or a.state <> 'onboarding' or a.second_result is distinct from 'pass' then raise exception '面试尚未通过或版本已变化'; end if;
  if l is not null and (l !~ '^https?://' or length(l) > 1000) then raise exception '简历链接须为有效的 http 或 https 地址'; end if;
  update candidate c set resume_link = coalesce(l, c.resume_link, case when c.profile->>'resume_link' ~ '^https?://' then left(c.profile->>'resume_link', 1000) end) where c.id = a.candidate_id;
  return a.candidate_id;
end $$;

create or replace function hr_admit_candidate(p_id uuid, p_revision int, p_kind text default null, p_intro text default null, p_unit uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare a hr_application; c candidate; k text; intro text;
begin
  perform need_perm('hr.manage');
  select * into a from hr_application where id = p_id for update;
  if not found or a.owner_id is distinct from app_uid() then raise exception '由这场面试的经办人办理' using errcode = '42501'; end if;
  if a.revision is distinct from p_revision then raise exception '版本已变化，请刷新'; end if;
  if a.state <> 'onboarding' or a.second_result is distinct from 'pass' or a.closed_at is not null then raise exception '二面通过后才能送决定'; end if;
  perform hr_handoff_candidate(p_id, p_revision, null);
  select * into c from candidate where id = a.candidate_id for update;
  if c.status in ('deciding', 'hired') then
    if p_unit is not null then perform set_admission_unit(c.id, p_unit); end if;
    return c.id;
  end if;
  k := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), case a.kind when 'intern' then 'ri' else a.kind end);
  intro := coalesce(nullif(btrim(coalesce(p_intro, '')), ''), format('二面通过。研究方向：%s。%s', coalesce(a.direction, '—'), coalesce('二面意见：' || nullif(btrim(coalesce(a.second_meeting_note, '')), ''), '')));
  if c.direction is null then update candidate set direction = left(a.direction, 300) where id = c.id; end if;
  perform cand_submit(c.id, k, left(intro, 2000), c.resume_link, p_unit);
  update hr_work_item set state = 'done' where object_kind = 'application' and object_id = p_id and state = 'open';
  insert into hr_event (object_kind, object_id, actor_id, action) values ('application', p_id, app_uid(), 'admission_submitted');
  perform emit_event('admission', c.id, 'submitted', null, 'voting', jsonb_build_object('application_id', p_id, 'candidate_id', c.id));
  return c.id;
end $$;
select pg_temp.fn_sub('k_on_second_passed(object_event)', 'exists (select 1 from candidate c join admission j on j.id = c.admission_id where c.id = a.candidate_id and j.status in (''pending'',''voting'',''recommended'',''admitted''))', 'exists (select 1 from candidate c where c.id = a.candidate_id and c.status in (''deciding'', ''hired''))');
select pg_temp.fn_sub('k_on_second_passed(object_event)', '自动转加入申请没有办成：%s。请在「招录」页手动转加入申请。', '自动送中心负责人决定没有办成：%s。请在「招聘」里打开这位申请人，手动送决定。');
select pg_temp.fn_sub('hr_action_before_intent(text,uuid,text,jsonb,integer)', 'on j.id=c.admission_id', 'on j.id=c.id');
select pg_temp.fn_sub('hr_action_before_intent(text,uuid,text,jsonb,integer)', '请先转为加入申请；在加入与考核完成建档后，会自动发起入职', '请先送中心负责人决定；同意录用后会自动建档并发起入职');
select pg_temp.fn_sub(f, '请选择有效老师，且不能自批', '主持二面的老师还没有指定，或者就是经办人自己；请到「设置 › 招聘」指定') from unnest(array['hr_action_v1(text,uuid,text,jsonb,integer)', 'hr_action_v5(text,uuid,text,jsonb,integer)']) f;
-- 人才库建邀约时，面试挂回同一位申请人
select pg_temp.fn_sub('hr_talent_action_before_daily(text,uuid,jsonb,integer)', '  a:=hr_action(''application'',null,''create''', '  perform set_config(''app.cand'',t.id::text,true);
  a:=hr_action(''application'',null,''create''');
select pg_temp.fn_sub('hr_talent_action_before_daily(text,uuid,jsonb,integer)', '  update hr_application set talent_id=t.id,pause_invite=false', '  perform set_config(''app.cand'','''',true);
  update hr_application set talent_id=t.id,pause_invite=false');

-- 登记的申请人进筛选（按邮箱、按编号都是同一位，不再另建）
create or replace function hr_open_candidate_intake(p_candidate uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate; k text;
begin
  perform need_perm('hr.manage'); perform need_perm('recruit.manage');
  select * into c from candidate where id = cand_ref(p_candidate) for update;
  if not found then raise exception '申请人不存在'; end if;
  if c.intake_at is not null then return c.id; end if;
  if c.status <> 'new' then raise exception '该申请人已处理'; end if;
  k := case c.apply_kind when '博士' then 'phd' when '直博' then 'phd' when '学硕' then 'master' when '专硕' then 'master' when '预推免' then 'master' when '研究助理' then 'ra' when '研究实习' then 'ri' end;
  if k is null then raise exception '该申请类别不发面试邀约，请直接送中心负责人决定'; end if;
  update candidate set intake_at = now(), intake_kind = k, intake_source = 'manual', owner_id = coalesce(owner_id, app_uid()), updated_at = now(), revision = revision + 1,
    category = case k when 'master' then 'master_recommendation' else k end,
    profile = profile || jsonb_strip_nulls(jsonb_build_object('school', c.origin, 'resume_link', c.resume_link, 'summary', c.pubs)) where id = c.id;
  perform hr_task(coalesce(c.owner_id, app_uid()), 'talent', c.id, '筛选新人才资料');
  perform emit_event('hr_talent', c.id, 'linked', null, 'screening', jsonb_build_object('candidate_id', c.id, 'by', 'intake'));
  return c.id;
end $$;

-- ---------- 二、不录用、放弃、撤回、重新考虑 ----------
create or replace function k_recruit_close(p_talent uuid, p_app uuid, p_cand uuid, p_cand_status text, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := cand_ref(coalesce(p_cand, p_talent)); a uuid := p_app; n text := nullif(left(btrim(coalesce(p_note, '')), 500), ''); c candidate;
begin
  if cid is null and a is not null then select candidate_id into cid from hr_application where id = a; end if;
  if a is not null then perform k_close_application(a, coalesce(n, '随申请人关闭')); end if;
  for a in select id from hr_application where candidate_id = cid and closed_at is null and state not in ('rejected', 'completed') loop perform k_close_application(a, coalesce(n, '随申请人关闭')); end loop;
  select * into c from candidate where id = cid for update;
  if found and c.status in ('new', 'interview') then perform cand_move(cid, coalesce(p_cand_status, 'reject'), 'reject', n); end if;
  update hr_work_item set state = 'done' where object_kind = 'talent' and object_id = cid and state = 'open';
end $$;

create or replace function set_candidate_status(p_id uuid, p_status text, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c candidate; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这位申请人'; end if;
  if p_status = 'hold' then raise exception '「待定」已取消：还没定的留在「待处理」，说明写进备注'; end if;
  if p_status is null or p_status not in ('new','reject','withdrawn') then raise exception '只能改为待处理（new）、不录用（reject）或本人放弃（withdrawn）；面试由邀约产生，录用由中心负责人决定'; end if;
  if c.status = 'hired' then raise exception '已录用，结论不能再改；没有来入职的，在人员里登记'; end if;
  if p_status in ('reject','withdrawn') and n is null then raise exception '请写明原因'; end if;
  if c.status = p_status then return; end if;
  if c.status = 'deciding' then
    if p_status = 'reject' then raise exception '已送中心负责人决定，不录用由中心负责人定；要撤回请用 withdraw_admission'; end if;
    if p_status = 'new' then raise exception '已送中心负责人决定，要改请先撤回（withdraw_admission）'; end if;
    perform center_close('admission', c.id, null, 'withdrawn', '本人放弃：' || n);
  elsif c.status = 'interview' and p_status = 'new' then raise exception '面试还在办，请先取消邀约或关闭面试';
  end if;
  perform cand_move(c.id, p_status, case p_status when 'new' then 'reopen' else p_status end, n);
  if p_status in ('reject','withdrawn') then perform k_recruit_close(null, null, c.id, null, case p_status when 'reject' then '不录用：' else '本人放弃：' end || n); end if;
  perform emit_event('candidate', c.id, 'status_changed', c.status, p_status, jsonb_build_object('note', left(n, 300)));
end $$;

create or replace function withdraw_admission(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare c candidate; back text;
begin
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found or not (coalesce(c.recommender_id = app_uid(), false) or has_perm('recruit.manage')) then raise exception '由推荐人或管招聘的人撤回' using errcode = '42501'; end if;
  if c.status <> 'deciding' then raise exception '已办结的不能撤回'; end if;
  back := case when exists (select 1 from hr_application where candidate_id = c.id and closed_at is null and state not in ('rejected', 'completed')) then 'interview' else 'new' end;
  perform center_close('admission', c.id, null, 'withdrawn', '推荐撤回');
  perform cand_move(c.id, back, 'withdraw', '推荐撤回');
  perform emit_event('admission', c.id, 'withdrawn', 'voting', 'withdrawn', '{}'::jsonb);
end $$;
-- 撤回、不予接收由上面的函数当场同步，不再经事件绕一圈
delete from event_rule where handler = 'k_on_admission_ended';
drop function k_on_admission_ended(object_event);

create or replace function set_admission_unit(p_id uuid, p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare c candidate;
begin
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这份加入申请'; end if;
  if not (coalesce(c.recommender_id = app_uid(), false) or has_perm('people.manage') or has_perm('hr.manage')) then raise exception '由推荐人或人事填写' using errcode = '42501'; end if;
  if c.status <> 'deciding' then raise exception '已办结的申请不能再改'; end if;
  if p_unit is not null and not exists (select 1 from project where id = p_unit and layer = 'paper' and active) then raise exception '请选择在办的研究单元'; end if;
  update candidate set unit_id = p_unit where id = c.id;
end $$;

-- 面试回退：已经送决定的撤回来
select pg_temp.fn_sub('k_on_application_rolled_back(object_event)', '  update candidate_intake set state', '  if exists (select 1 from candidate where id = a.candidate_id and status = ''deciding'') then
    perform center_close(''admission'', a.candidate_id, null, ''withdrawn'', ''面试回退'');
    perform cand_move(a.candidate_id, ''interview'', ''withdraw'', ''面试回退'', ''hr_application'', a.id);
  end if;
  update candidate_intake set state');
-- 一面未通过：申请人记为不录用
create function trg_hr_first_rejected() returns trigger language plpgsql security definer set search_path = public as $$
declare a hr_application;
begin
  select * into a from hr_application where id = new.object_id;
  if a.id is not null then perform k_recruit_close(a.talent_id, a.id, a.candidate_id, 'reject', coalesce('一面未通过：' || nullif(btrim(coalesce(new.note, '')), ''), '一面未通过')); end if;
  return null;
end $$;
create trigger zz_first_rejected after update of state on hr_approval for each row when (old.state = 'pending' and new.state = 'rejected' and new.object_kind = 'application') execute function trg_hr_first_rejected();

-- ---------- 三、录用 ----------
-- 同名的已离开人员是不是同一人：是，写上哪一份档案；不是，记下核对过
create function check_candidate_person(p_id uuid, p_person uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare c candidate; p person;
begin
  perform need_perm('recruit.manage');
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这位申请人'; end if;
  if c.status = 'hired' then raise exception '已录用，不用再核对'; end if;
  if p_person is not null then
    select * into p from person where id = p_person;
    if not found or p.status not in ('left', 'pending') then raise exception '只能对应到已离开的人员或待确认的登录账号'; end if;
  end if;
  update candidate set person_id = p_person, person_checked = true, updated_at = now() where id = c.id;
end $$;

-- 内部：同意录用后建档。返回人员编号
create function hire_candidate(p_id uuid, p_decision uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c candidate; p person; pid uuid; ap hr_application; own uuid; oid uuid; rk text; ids uuid[];
begin
  if app_role() is distinct from 'director' then raise exception '录用由中心负责人决定' using errcode = '42501'; end if;
  select * into c from candidate where id = p_id for update;
  if c.status <> 'deciding' then raise exception '「%」现在是「%」，不能录用', c.name, status_label('candidate', c.status); end if;
  rk := coalesce(nullif(hr_param('join_rank_by_kind', '{}'::jsonb)->>c.join_kind, ''), 'intern');
  if rk not in ('intern','assistant','researcher','rising_star','pi') then rk := 'intern'; end if;
  if exists (select 1 from person where name = c.name and status in ('onboarding','active','offroll') and id is distinct from c.person_id) then raise exception '% 已在人员档案中', c.name; end if;
  pid := c.person_id;
  if pid is null then
    if not c.person_checked and exists (select 1 from person where name = c.name and status = 'left') then raise exception '档案里有同名的已离开人员「%」，请先在招聘里核对是不是同一人', c.name; end if;
    -- 本人先登录过、还没确认的账号：姓名唯一对上的就是他
    select array_agg(id) into ids from person where name = c.name and status = 'pending';
    if cardinality(ids) = 1 then pid := ids[1]; end if;
  end if;
  perform set_config('app.cand', '', true);
  if pid is null then
    perform status_ctx('hire', null, 'center_decision', p_decision);
    insert into person (name, kind, status, school, direction, rank, candidate_id, note) values (c.name, c.join_kind, 'onboarding', left(c.origin, 300), left(c.direction, 300), rk, c.id, format('加入申请第 %s 号', c.join_seq)) returning id into pid;
    perform status_ctx(null);
  else
    select * into p from person where id = pid for update;
    if p.status not in ('left', 'pending') then raise exception '「%」现在是「%」，不能再录用', p.name, status_label('person', p.status); end if;
    update person set kind = c.join_kind, candidate_id = c.id, school = coalesce(left(c.origin, 300), school), direction = coalesce(left(c.direction, 300), direction), rank = case when p.status = 'pending' then rk else coalesce(rank, rk) end where id = pid;
    perform person_move(pid, 'onboarding', 'hire', case when p.status = 'left' then '再次录用，沿用原档案' end, 'center_decision', p_decision);
  end if;
  update candidate set person_id = pid where id = c.id;
  perform cand_move(c.id, 'hired', 'hire', null, 'center_decision', p_decision);

  -- 入职清单：有面试的由原经办人办；没有的，送审的人自己管人事就由他办，否则由默认经办人办
  select h.* into ap from hr_application h where h.candidate_id = c.id and h.closed_at is null and h.state = 'onboarding' order by h.created_at desc limit 1;
  own := case when ap.id is not null and exists (select 1 from app_user where id = ap.owner_id and active) then ap.owner_id
    when exists (select 1 from app_user u where u.id = c.recommender_id and u.active and u.role is distinct from 'director') and user_perm(c.recommender_id, 'hr.manage') then c.recommender_id
    else coalesce(hr_default_handler(), app_uid()) end;
  insert into hr_onboarding (application_id, person_id, owner_id) values (ap.id, pid, own)
  on conflict (person_id) do update set application_id = excluded.application_id, owner_id = excluded.owner_id, stage = 'notification', completed_at = null, revision = hr_onboarding.revision + 1 returning id into oid;
  perform hr_task(own, 'onboarding', oid, '通知录用结果');
  if ap.id is not null then
    update hr_application set state = 'completed', person_id = pid, revision = revision + 1 where id = ap.id;
    update hr_work_item set state = 'done' where object_kind = 'application' and object_id = ap.id and state = 'open';
    insert into hr_event (object_kind, object_id, actor_id, action, note) values ('application', ap.id, coalesce(app_uid(), own), 'onboard', '同意录用后自动发起入职');
  end if;
  return pid;
end $$;
comment on function hire_candidate(uuid, uuid) is '内部：只由 decide_admission 调用';
drop function admission_person(admission);

create or replace function decide_admission(p_id uuid, p_accept boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c candidate; pid uuid; did uuid; nt text := nullif(btrim(coalesce(p_note, '')), ''); x uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found or c.status <> 'deciding' then raise exception '只能对待决定的申请人作决定'; end if;
  if not coalesce(p_accept, false) and nt is null then raise exception '请写明不接收的理由'; end if;
  select id into did from center_decision where kind = 'admission' and ref_id = c.id and status = 'open' order by seq desc limit 1;
  perform center_close('admission', c.id, null, case when p_accept then 'approved' else 'returned' end, p_note);
  if p_accept then
    pid := hire_candidate(c.id, did);
    if nt is not null then update candidate set decision_note = left(nt, 500) where id = c.id; end if;
    perform notify_user(c.recommender_id, format('中心负责人决定接收 %s 为%s，已建档，待入职', c.name, admission_kind_label(c.join_kind)));
    for x in select id from app_user where active and user_perm(id, 'hr.manage') loop
      perform notify_user(x, format('已录用 %s（%s），待入职：入职清单已发起，本人到岗后请在「人员」里确认入职', c.name, admission_kind_label(c.join_kind)));
    end loop;
    perform emit_event('admission', c.id, 'admitted', 'voting', 'admitted', jsonb_build_object('person_id', pid));
  else
    perform cand_move(c.id, 'reject', 'reject', nt, 'center_decision', did);
    perform k_recruit_close(null, null, c.id, null, '中心负责人未同意');
    perform notify_user(c.recommender_id, format('中心负责人决定：%s 的接收申请不予采纳。说明：%s', c.name, nt));
    perform emit_event('admission', c.id, 'declined', 'voting', 'declined', '{}'::jsonb);
  end if;
end $$;

create or replace function confirm_admission(p_id uuid, p_accept boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin raise exception '录用由中心负责人在「首页 › 决定」里定（decide_center），不再由人事确认'; end $$;

create or replace function trg_b_admission_unit_done() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.person_id is null or not exists (select 1 from project where id = new.project_id and layer = 'paper') then return null; end if;
  update task t set status = 'done', closed_at = now(), closed_by = app_uid(), close_note = '已安排到研究单元' from candidate c where c.person_id = new.person_id and t.id = c.unit_task_id and t.status = 'open';
  return null;
end $$;

-- ---------- 四、视图 ----------
create or replace view api.candidate as
select c.id, c.seq, c.name, c.email, c.phone, c.edu, c.grad_time, c.origin, c.direction, c.pubs, c.apply_kind, c.source, c.track, c.email_text, c.resume_link, c.resume_score, c.entered_on,
  c.status, c.decision_note, d.name as decided_by_name, c.decided_at, case when c.join_at is not null then c.id end as admission_id,
  case when c.join_at is not null then case c.status when 'deciding' then 'voting' when 'hired' then 'admitted' when 'reject' then 'declined' else 'withdrawn' end end as admission_status,
  c.legacy_note, c.legacy_from, c.updated_at, status_label('candidate', c.status) as status_label, c.intake_at, c.application_id, c.person_id, c.join_kind, c.revision
from candidate c left join app_user d on d.id = c.decided_by where has_perm('recruit.manage');

create or replace view api.admission as
select a.id, a.seq, a.year, a.name, a.kind, admission_kind_label(a.kind) as kind_label, admission_needs_vote(a.kind) as needs_vote, a.school, a.direction, a.intro, a.link, a.recommender,
  (select name from app_user where id = a.recommender) as recommender_name, a.status, a.person_id, (select name from app_user where id = a.decided_by) as decided_by_name, a.decided_at, a.decision_note, a.created_at,
  (select m.id from motion m where m.ref_kind = 'admission' and cand_ref(m.ref_id) = a.id order by m.created_at desc limit 1) as motion_id,
  (select m.seq from motion m where m.ref_kind = 'admission' and cand_ref(m.ref_id) = a.id order by m.created_at desc limit 1) as motion_seq,
  (a.recommender = app_uid() or has_perm('recruit.manage')) and a.status = 'voting' as can_withdraw,
  false as can_confirm, a.status = 'voting' and app_role() = 'director' as can_decide, a.unit_id, (select coalesce(p.name, p.code) from project p where p.id = a.unit_id) as unit_name
from candidate_join a where app_role() is not null and (a.recommender = app_uid() or has_perm('recruit.manage') or has_perm('hr.manage'));

select pg_temp.view_sub('api.center_decision', 'WHEN ''admission''::text THEN ''/members''::text', 'WHEN ''admission''::text THEN ''/recruit/''::text || ref_id');
select pg_temp.view_sub('api.center_decision', 'WHEN ''removal''::text THEN ''/people''::text', 'WHEN ''removal''::text THEN ''/people/''::text || ref_id');
create or replace view todo_src_b_admission_confirm as
  select null::uuid as user_id, 'admission_confirm'::text as kind, 'admission'::text as obj_kind, null::uuid as obj_id, null::text as title, null::text as link, null::timestamptz as since, null::date as due where false;
comment on view todo_src_b_admission_confirm is '停用：录用都由中心负责人决定，待办在「决定」里';

select expose('submit_candidate(uuid,text,text,uuid)', 'check_candidate_person(uuid,uuid)');
insert into rbac_fn (fn, perm) values ('submit_candidate', 'recruit.manage'), ('check_candidate_person', 'recruit.manage') on conflict do nothing;
select pg_temp.fn_sub('save_candidate(uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,date)', '  if p_id is null then
    insert into candidate', '  p_id := coalesce(cand_ref(p_id), p_id);
  if p_id is null then
    insert into candidate');
