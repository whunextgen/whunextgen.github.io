-- 0713 联席会议取消，原来要表决的事项由中心负责人直接同意或退回（中心负责人 2026-12-23 定）
--   一、center_decision：待中心负责人决定的事项。提交即登记，前置环节（所挂课题负责人同意、考核人签署等）未办完的先不列入待办。
--       同意后的结果与原来表决通过、决议生效后一致；退回须写理由，结果与原来表决未通过一致。权限在 decide_center 内校验，只有中心负责人能决定。
--       种类：unit 研究单元立项，tier 课题立项与延续，fixed_change 预算调整，period_report 预算期预算，project_end 终止与结项，trial_appeal 试做期申诉，
--       admission 名额内推荐，term_review 学期考核，removal 建议退组，assist_removal / post_removal 免去岗位，proposal 其他（只从旧议题转入，不再新提）。
--   二、议题、表决、附议、发言、列席代表、名单、会议排期都停用：函数一律拒绝，motion 和联席场次的新增由触发器拒绝。
--   三、停滞不再进会过问，只在研究单元页和本人待办里标明；应予终止的进中心负责人待办，决定前恢复的自动撤下。
--   四、执行时：未开的联席场次取消，没散会的就地散会；未结的议题按「联席会议取消」关闭，其中需要决定的转入 center_decision（编号沿用原议题），不自动通过，不发消息。
--   五、已有的议题、票、决议、执行汇报、纪要只读保留。
-- 指南：已同步（联席会议一节删去，各处改为中心负责人决定）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0713：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0713：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;
-- 去掉 union all 里含某段文字的分支
create or replace function pg_temp.view_drop(p_view text, p_marks text[]) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); parts text[]; keep text[] := '{}'; p text; k text; hit boolean;
begin
  parts := regexp_split_to_array(d, E'\n *UNION ALL\n');
  foreach p in array parts loop
    hit := false;
    foreach k in array p_marks loop if position(k in p) > 0 then hit := true; end if; end loop;
    if not hit then keep := keep || p; end if;
  end loop;
  if cardinality(parts) - cardinality(keep) <> cardinality(p_marks) then raise exception '0713：% 要去掉 % 段，实际 % 段', p_view, cardinality(p_marks), cardinality(parts) - cardinality(keep); end if;
  execute format('create or replace view %s as %s', p_view, array_to_string(keep, E'\nUNION ALL\n'));
end $$;

-- ---------- 一、待中心负责人决定的事项 ----------
create table center_decision (
  id uuid primary key default gen_random_uuid(),
  seq int generated always as identity,
  kind text not null check (kind in ('unit','tier','fixed_change','period_report','project_end','trial_appeal','admission','term_review','removal','assist_removal','post_removal','proposal')),
  ref_id uuid, ref_year int, ref_code text,
  title text not null, body text not null default '',
  proposer_id uuid references app_user(id),
  status text not null default 'open' check (status in ('open','approved','returned','withdrawn')),
  note text check (note is null or length(note) <= 500),
  decided_by uuid references app_user(id), decided_at timestamptz,
  from_motion uuid references motion(id),
  created_at timestamptz not null default now()
);
create unique index center_decision_open on center_decision (kind, ref_id, coalesce(ref_year, 0), coalesce(ref_code, '')) where status = 'open' and ref_id is not null;
create index center_decision_ref on center_decision (kind, ref_id);
comment on table center_decision is '待中心负责人决定的事项（0713，取代联席会议议题）；从议题转入的 id 与原议题相同';
alter table center_decision enable row level security;
revoke all on center_decision from public;
create trigger audit after insert or update or delete on center_decision for each row execute function trg_audit();

create function center_kind_label(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'unit' then '研究单元立项' when 'tier' then '课题立项与延续' when 'fixed_change' then '预算调整' when 'period_report' then '预算期预算'
    when 'project_end' then '终止与结项' when 'trial_appeal' then '试做期申诉' when 'admission' then '加入推荐' when 'term_review' then '学期考核'
    when 'removal' then '建议退组' when 'assist_removal' then '免去助理岗位' when 'post_removal' then '免去岗位' else '其他' end $$;

-- 前置环节办完没有：研究单元须所挂课题负责人已同意
create function center_ready(d center_decision) returns boolean language sql stable security definer set search_path = public as $$
  select d.status = 'open' and case d.kind when 'unit' then exists (select 1 from project p where p.id = d.ref_id and p.proposed and p.parent_ok_at is not null and p.return_note is null) else true end $$;

create function center_tell(d center_decision) returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if coalesce(current_setting('app.center_quiet', true), '') = 'on' or not center_ready(d) then return; end if;
  for u in select id from app_user where active and role = 'director' and id is distinct from app_uid() loop
    if app_uid() is null then perform notify_sys_link(u, format('待你决定：%s', d.title), '#/decide/' || d.id, '去决定');
    else perform notify_user_link(u, format('待你决定：%s', d.title), '#/decide/' || d.id, '去决定'); end if;
  end loop;
end $$;

-- 同一件事还没决定的只留一份，再提交时更新内容
create function center_submit(p_kind text, p_ref uuid, p_year int, p_title text, p_body text, p_proposer uuid, p_code text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare d center_decision;
begin
  update center_decision set title = left(p_title, 120), body = left(p_body, 12000)
  where kind = p_kind and ref_id = p_ref and ref_year is not distinct from p_year and ref_code is not distinct from p_code and status = 'open' returning * into d;
  if found then return d.id; end if;
  insert into center_decision (kind, ref_id, ref_year, ref_code, title, body, proposer_id) values (p_kind, p_ref, p_year, p_code, left(p_title, 120), left(p_body, 12000), p_proposer) returning * into d;
  perform center_tell(d);
  return d.id;
end $$;

create function center_close(p_kind text, p_ref uuid, p_year int, p_status text, p_note text default null, p_code text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update center_decision set status = p_status, note = left(nullif(btrim(coalesce(p_note, '')), ''), 500), decided_by = app_uid(), decided_at = now()
  where kind = p_kind and ref_id = p_ref and (p_year is null or ref_year is not distinct from p_year) and (p_code is null or ref_code = p_code) and status = 'open';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 二、各类事项的提交：由列入议程改为登记待决定 ----------
-- 研究单元立项
create or replace function unit_motion_sync(p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare u project; par project;
begin
  select * into u from project where id = p_unit;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null or u.return_note is not null then return; end if;
  select * into par from project where id = u.parent_id;
  perform center_submit('unit', p_unit, null, format('成立研究单元「%s」', u.name),
    format(E'所挂课题：%s（负责人 %s）\n申请人，拟任负责人：%s\n成员：%s\n\n%s', par.name, coalesce((select name from app_user where id = par.owner_id), '—'),
      coalesce((select name from app_user where id = u.owner_id), '—'),
      coalesce((select string_agg(a.name, '、' order by a.name) from project_member m join person a on a.id = m.person_id where m.project_id = p_unit and m.left_on is null), '无'),
      coalesce(u.apply_note, '')), u.owner_id);
end $$;
-- 所挂课题负责人同意后才列入中心负责人待办
create or replace function trg_unit_vote_open() returns trigger language plpgsql security definer set search_path = public as $$
declare d center_decision;
begin
  -- 特批等别的途径已成立、已停用的，待决定的那一项随之了结
  if old.proposed and not new.proposed and new.layer = 'paper' then perform center_close('unit', new.id, null, 'approved'); end if;
  if old.active and not new.active then perform center_close('project_end', new.id, null, 'withdrawn', '已停用'); end if;
  if new.layer = 'paper' and new.proposed and new.parent_ok_at is not null and old.parent_ok_at is null then
    select * into d from center_decision where kind = 'unit' and ref_id = new.id and status = 'open';
    if found then perform center_tell(d); end if;
  end if;
  return new;
end $$;
drop trigger unit_vote_open on project;
create trigger center_unit after update of parent_ok_at, applied_at, proposed, active on project for each row execute function trg_unit_vote_open();

-- 课题立项与延续
select pg_temp.fn_sub('tier_motion_sync(int,uuid)', 'perform motion_auto(''tier'', p_project, p_year, ''topic'',', 'perform center_submit(''tier'', p_project, p_year,');
select pg_temp.fn_sub('tier_motion_sync(int,uuid)', '\n\n表决通过、否决期满后，按申请的档次定档；联席会议认为应定其他档次的，可提修正案写明，由评定人按决议定档。', '\n\n同意即按申请的档次定档；要定其他档次的，在年度预算「评定」里选。');
select pg_temp.fn_sub('tier_motion_sync(int,uuid)', 'coalesce(k.picked_by, p.owner_id), coalesce(subj, ''{}''))', 'coalesce(k.picked_by, p.owner_id))');
create or replace function trg_tier_motion() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.special', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then perform center_close('tier', old.project_id, old.year, 'withdrawn', '申请已撤回'); return old; end if;
  if tg_op = 'UPDATE' and (new.decided_tier_id is not null or new.rejected) then return new; end if;
  perform tier_motion_sync(new.year, new.project_id);
  return new;
end $$;

-- 预算调整、预算期预算
select pg_temp.fn_sub('submit_fixed_change(uuid,numeric,text)', 'perform motion_auto(''fixed_change'', v_id, l.year, ''budget'',', 'perform center_submit(''fixed_change'', v_id, l.year,');
select pg_temp.fn_sub('submit_fixed_change(uuid,numeric,text)', '表决通过、否决期满后，由中心负责人按决议调整核定数；调增部分', '同意即调整核定数；调增部分');
select pg_temp.fn_sub('submit_fixed_change(uuid,numeric,text)', E'app_uid(), council_subjects_for(coalesce(p.parent_id, p.id)));', 'app_uid());');
select pg_temp.fn_sub('submit_period_report(int,int,uuid,text,text)', 'perform motion_auto(''period_report'', v_id, p_year, ''budget'',', 'perform center_submit(''period_report'', v_id, p_year,');
select pg_temp.fn_sub('submit_period_report(int,int,uuid,text,text)', '表决通过、否决期满后，记为这一期的复盘结论。', '同意即记为这一期的复盘结论。');
select pg_temp.fn_sub('submit_period_report(int,int,uuid,text,text)', 'app_uid(), council_subjects_for(p_project));', 'app_uid());');
select pg_temp.fn_sub('submit_period_report(int,int,uuid,text,text)', '这一期已经联席会议表决', '这一期中心负责人已同意，不能再改');

-- 终止与结项：负责人申请，Researcher 及以上或中心负责人提出
create or replace function propose_project_end(p_project uuid, p_kind text, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare p project; r text := btrim(coalesce(p_reason, '')); lbl text; own boolean;
begin
  select * into p from project where id = p_project;
  if not found or not p.active or p.proposed or p.kind = 'public' then raise exception '只有在用的研究单元和课题可以申请终止或结项'; end if;
  if p_kind not in ('end','close') then raise exception '请选择终止或结项'; end if;
  if r = '' or length(r) > 2000 then raise exception '请写明理由，不超过 2000 字'; end if;
  own := has_perm('budget.project', p_project) or p.owner_id = app_uid();
  if not (own or council_voter(app_uid()) or app_role() = 'director') then raise exception '由负责人申请，或由 Researcher 及以上成员提出' using errcode = '42501'; end if;
  if exists (select 1 from center_decision where kind = 'project_end' and ref_id = p_project and status = 'open' and (not own or ref_code <> p_kind)) then raise exception '已有一份在办理中'; end if;
  lbl := case when p.layer = 'paper' then '研究单元' else '课题' end;
  return center_submit('project_end', p_project, null, format('%s%s「%s」', case p_kind when 'end' then '终止' else '结项' end, lbl, p.name),
    format(E'%s（%s）\n负责人：%s\n提出人：%s\n\n理由：\n%s\n\n同意即停用%s', p.name, p.code, coalesce((select name from app_user where id = p.owner_id), '—'),
      (select name from app_user where id = app_uid()), r,
      case when p.layer = 'paper' then '研究单元；成员可以加入其他研究单元。' else '课题和下属研究单元；预算行和经费卡由财务收尾。' end), app_uid(), p_kind);
end $$;

-- 试做期申诉
select pg_temp.fn_sub('appeal_trial(uuid,text)', 'return motion_auto(''trial_appeal'', p_id, null, ''personnel'',', 'if exists (select 1 from center_decision where kind = ''trial_appeal'' and ref_id = p_id) then raise exception ''这一结论已经申诉过''; end if;
  return center_submit(''trial_appeal'', p_id, null,');
select pg_temp.fn_sub('appeal_trial(uuid,text)', '表决通过、否决期满后，恢复其成员资格。', '同意即恢复其成员资格。');
select pg_temp.fn_sub('appeal_trial(uuid,text)', 'app_uid(), array[t.user_id, t.mentor_id]);', 'app_uid());');

-- 名额内推荐
select pg_temp.fn_sub('submit_admission(text,text,text,text,text,text)', 'perform motion_auto(''admission'', a.id, y, ''personnel'',', 'perform center_submit(''admission'', a.id, y,');
select pg_temp.fn_sub('submit_admission(text,text,text,text,text,text)', '\n\n按章程第十八条，表决通过、否决期满后，由中心负责人决定。与申请人有私人关系的成员请申报回避。', '');
select pg_temp.fn_sub('submit_admission(text,text,text,text,text,text)', 'app_uid(), ''{}''::uuid[]);', 'app_uid());');

-- 学期考核
select pg_temp.fn_sub('term_review_route(uuid)', 'mid := motion_auto(''term_review'', p_id, null, ''assessment'',', 'perform center_submit(''term_review'', p_id, null,');
select pg_temp.fn_sub('term_review_route(uuid)', 'term_review_body(r), r.drafted_by, array[r.user_id]);
  if r.conclusion = ''leave'' then update motion set threshold = ''two_thirds'', ballot = ''secret'', category = ''removal'' where id = mid; end if;', 'term_review_body(r), r.drafted_by);');
select pg_temp.fn_sub('term_review_route(uuid)', 'declare r term_review; mid uuid; others int;', 'declare r term_review; others int;');
select pg_temp.fn_sub('term_review_route(uuid)', '%s 学期考核结论：%s。已报联席会议备案%s', '%s 学期考核结论：%s%s');
select pg_temp.fn_sub('term_review_route(uuid)', '%s 学期考核意见已列入联席会议议程：%s%s', '%s 学期考核意见已送中心负责人决定：%s%s');
select pg_temp.fn_sub('term_review_route(uuid)', '你可以在「加入与考核」页书面申辩一次，并可到会陈述', '你可以在「加入与考核」页书面申辩一次');
select pg_temp.fn_sub('term_review_body(term_review)', '建议退组的，须投票者三分之二同意、不记名；本人可书面申辩一次，并可到会陈述。决议生效后由中心负责人决定。', '本人可书面申辩一次。');
create or replace function defend_term_review(p_id uuid, p_text text) returns void language plpgsql security definer set search_path = public as $$
declare r term_review; d text := btrim(coalesce(p_text, ''));
begin
  select * into r from term_review where id = p_id for update;
  if not found or r.user_id <> app_uid() then raise exception '由本人申辩' using errcode = '42501'; end if;
  if r.status <> 'voting' then raise exception '意见送中心负责人之后、决定之前可以申辩'; end if;
  if r.defense is not null then raise exception '书面申辩只有一次'; end if;
  if d = '' or length(d) > 3000 then raise exception '申辩不超过 3000 字'; end if;
  update term_review set defense = d, defense_at = now() where id = p_id;
  update center_decision set body = left(body || E'\n\n本人书面申辩（' || to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || E'）：\n' || d, 12000)
  where kind = 'term_review' and ref_id = p_id and status = 'open';
end $$;
select pg_temp.fn_sub('draft_term_review(uuid,text,text,text,date)', '已列入议程或已办结，不能再改', '已送中心负责人或已办结，不能再改');
select pg_temp.fn_sub('open_term_review()', '由联席会议主持人发起', '由秘书岗或中心负责人发起');
select pg_temp.fn_sub('set_term_reviewers(uuid,uuid[],boolean)', '由联席会议主持人登记', '由秘书岗或中心负责人登记');

-- 建议退组
create or replace function propose_removal(p_person uuid, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare pr person; r text := btrim(coalesce(p_reason, ''));
begin
  if not (council_voter(app_uid()) or app_role() = 'director') then raise exception '由 Researcher 及以上成员提出' using errcode = '42501'; end if;
  select * into pr from person where id = p_person and status in ('active','offroll');
  if not found then raise exception '人员不存在或已离开'; end if;
  if pr.user_id = app_uid() then raise exception '不能提议本人退组'; end if;
  if r = '' or length(r) > 2000 then raise exception '请写明依据（考核结论、改进目标未达成等），不超过 2000 字'; end if;
  if exists (select 1 from center_decision where kind = 'removal' and ref_id = p_person and status = 'open') then raise exception '已有一份在办理中'; end if;
  return center_submit('removal', p_person, null, format('建议 %s 退组', pr.name), format(E'%s（%s）\n提出人：%s\n\n依据：\n%s\n\n同意即办理离开。', pr.name, rank_label(pr.rank), (select name from app_user where id = app_uid()), r), app_uid());
end $$;

-- 停滞与终止：停滞不进会、不要决定；应予终止的送中心负责人，决定前恢复的自动撤下
create or replace function stall_motions(p_unit uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare u project; par project;
begin
  if p_status is distinct from 'terminate' then return; end if;
  select * into u from project where id = p_unit;
  select * into par from project where id = u.parent_id;
  perform center_submit('project_end', p_unit, null, format('终止研究单元「%s」', u.name),
    format(E'研究单元「%s」（%s）连续几期没有达到「有推进」，已满规定期数，按规定应予终止。\n所挂课题：%s\n负责人：%s\n\n同意即停用研究单元；成员可以加入其他研究单元，或重新申请。决定前恢复的，这一项自动撤下。',
      u.name, u.code, coalesce(par.name, '—'), coalesce((select name from app_user where id = u.owner_id), '—')), coalesce(u.owner_id, par.owner_id), 'stall');
end $$;
create or replace function trg_stall_resume() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform center_close('project_end', new.project_id, null, 'withdrawn', '研究单元已恢复登记双周表', 'stall');
  return new;
end $$;
select pg_temp.fn_sub('unit_stall_tick()', '  perform unit_task_sweep(null);', '  -- 双周表 2027-01-04 期起取消，恢复不再只看登记：每天对一次
  for r in select d.ref_id as id from center_decision d where d.kind = ''project_end'' and d.ref_code = ''stall'' and d.status = ''open'' loop
    if unit_stall(r.id) = ''active'' then perform center_close(''project_end'', r.id, null, ''withdrawn'', ''研究单元已恢复有推进'', ''stall''); end if;
  end loop;
  perform unit_task_sweep(null);');
select pg_temp.fn_sub('unit_stall_tick()', '，已转为停滞，负责人须到联席会议说明''', '，已转为停滞，不带到下一期''');
select pg_temp.fn_sub('unit_stall_tick()', '这一期记为停滞，负责人须到联席会议说明。', '这一期记为停滞。');
select pg_temp.fn_sub('unit_stall_tick()', '按规定应予终止，由联席会议办理', '按规定应予终止，已送中心负责人决定');

-- 免去岗位：编号仍记在原来的 motion_id 列，现在指 center_decision
do $$ declare c record; begin
  for c in select conrelid::regclass::text t, conname from pg_constraint where contype = 'f' and confrelid = 'motion'::regclass and conrelid in ('assist_motion'::regclass, 'assist_revoke'::regclass, 'dtask_late'::regclass) loop
    execute format('alter table %s drop constraint %I', c.t, c.conname);
  end loop;
end $$;
comment on column assist_motion.motion_id is 'center_decision.id；0713 以前是 motion.id（转入时编号沿用）';
select pg_temp.fn_sub('assist_check_tick()', 'm motion; am', 'm center_decision; am');
select pg_temp.fn_sub('assist_check_tick()', 'join motion mm on mm.id = a.motion_id where mm.status in (''proposed'',''seconded'')', 'join center_decision mm on mm.id = a.motion_id where mm.status = ''open''');
select pg_temp.fn_sub('assist_check_tick()', 'from motion mm where mm.ref_kind = ''assist_removal'' and mm.ref_id = u.user_id and mm.status in (''proposed'',''seconded'',''voting'',''passed'')', 'from center_decision mm where mm.kind = ''assist_removal'' and mm.ref_id = u.user_id and mm.status = ''open''');
select pg_temp.fn_sub('assist_check_tick()', 'if m.status in (''proposed'',''seconded'') and (case', 'if (case');
select pg_temp.fn_sub('assist_check_tick()', 'perform motion_auto_withdraw(''assist_removal'', u.user_id, null);', 'perform center_close(''assist_removal'', u.user_id, null, ''withdrawn'');');
select pg_temp.fn_sub('assist_check_tick()', 'update motion set note', 'update center_decision set note');
select pg_temp.fn_sub('assist_check_tick()', 'v_id := motion_auto(''assist_removal'', u.user_id, null, ''personnel'',', 'v_id := center_submit(''assist_removal'', u.user_id, null,');
select pg_temp.fn_sub('assist_check_tick()', '由正则自动提出本议题。\n不记名表决，过半数同意通过；%s 回避表决，可以到会申辩。表决开始前数据恢复的，自动撤回。表决通过、否决期满后，由中心负责人决定；决定免去的，移出助理岗名单，不再参加议题轮转。', '由正则自动提出。决定前数据恢复的，自动撤回。同意即把 %s 移出助理岗名单，不再参加议题轮转。');
select pg_temp.fn_sub('assist_check_tick()', E'boss, array[u.user_id]);', 'boss);');
select pg_temp.fn_sub('assist_check_tick()', '联席会议议题：正则按轮转规则提出「建议免去 %s 的助理岗位」，你可以到会申辩；表决开始前数据恢复的自动撤回', '助理岗位：正则按轮转规则提出「建议免去 %s 的助理岗位」，由中心负责人决定；决定前数据恢复的自动撤回');
-- 暂停轮转（0667）时自动撤回的那一段：没决定的免岗改到决定里找。没有 0667 的库跳过
do $$ declare d text := pg_get_functiondef('assist_check_tick()'::regprocedure); begin
  if position('if assist_paused() then' in d) = 0 then return; end if;
  perform pg_temp.fn_sub('assist_check_tick()', 'from motion mm where mm.ref_kind = ''assist_removal'' and mm.status in (''proposed'', ''seconded'')', 'from center_decision mm where mm.kind = ''assist_removal'' and mm.status = ''open''');
  perform pg_temp.fn_sub('assist_check_tick()', 'perform motion_auto_withdraw(''assist_removal'', m.ref_id, null);', 'perform center_close(''assist_removal'', m.ref_id, null, ''withdrawn'');');
end $$;
select pg_temp.fn_sub('assist_github_tick()', 'if exists (select 1 from motion m where m.ref_kind in (''assist_removal'', ''post_removal'') and m.ref_id = it.user_id
               and (m.status in (''proposed'', ''seconded'', ''voting'', ''passed'') or (m.status = ''effective'' and m.director_decision is null))) then continue; end if;', 'if exists (select 1 from center_decision m where m.kind in (''assist_removal'', ''post_removal'') and m.ref_id = it.user_id and m.status = ''open'') then continue; end if;');
select pg_temp.fn_sub('assist_github_tick()', 'v_id := motion_auto(''assist_removal'', it.user_id, null, ''personnel'',', 'v_id := center_submit(''assist_removal'', it.user_id, null,');
select pg_temp.fn_sub('assist_github_tick()', '逾期的由正则自动提出本议题。这是岗位上的事，不计入身份。\n不记名表决，过半数同意通过；%s 回避表决，可以到会申辩。表决开始前账号已确认的，自动撤回。表决通过、否决期满后，由中心负责人决定；决定免去的，移出助理岗名单。', '逾期的由正则自动提出。这是岗位上的事，不计入身份。决定前账号已确认的，自动撤回。同意即把 %s 移出助理岗名单。');
select pg_temp.fn_sub('assist_github_tick()', 'boss, array[it.user_id]);', 'boss);');
select pg_temp.fn_sub('assist_github_tick()', '联席会议议题：你在助理岗名单上，GitHub 账号逾期没有登记确认，正则提出「建议免去 %s 的助理岗位」；表决开始前账号确认的自动撤回', '助理岗位：你在助理岗名单上，GitHub 账号逾期没有登记确认，正则提出「建议免去 %s 的助理岗位」，由中心负责人决定；决定前账号确认的自动撤回');
select pg_temp.fn_sub('assist_github_tick()', '正则已向联席会议提出免去助理岗位', '正则已提出免去助理岗位，待你决定');
select pg_temp.fn_sub('dtask_late_take(uuid)', 'ref_code = tm || '':'' || tk.post) then', 'ref_code = tm || '':'' || tk.post)
       and not exists (select 1 from center_decision where kind = ''post_removal'' and ref_id = it.user_id and ref_code = tm || '':'' || tk.post) then');
select pg_temp.fn_sub('dtask_late_take(uuid)', 'mid := motion_auto(''post_removal'', it.user_id, null, ''personnel'',', 'mid := center_submit(''post_removal'', it.user_id, null,');
select pg_temp.fn_sub('dtask_late_take(uuid)', '依据联席会议第 16 号决议，岗位职责逾期由正则提出免去岗位的议题，不改变身份。不记名表决，过半数同意通过；本人回避表决，可以到会申辩。表决通过、否决期满后，由中心负责人决定。', '岗位职责逾期满规定次数的，由正则提出免去岗位，不改变身份。秘书岗同意免去后，请在「权限」里收回角色。');
select pg_temp.fn_sub('dtask_late_take(uuid)', 'boss, array[it.user_id], tm || '':'' || tk.post);', 'boss, tm || '':'' || tk.post);');
select pg_temp.fn_sub('dtask_late_take(uuid)', '正则向联席会议提出免去岗位的议题%s。', '正则提请中心负责人免去岗位%s。');

-- 人已离开的，关于本人的事项撤下
create function center_person_left(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := (select user_id from person where id = e.obj_id); x record;
begin
  perform center_close('removal', e.obj_id, null, 'withdrawn', '已离开中心');
  if u is not null then perform center_close('assist_removal', u, null, 'withdrawn', '已离开中心'); perform center_close('post_removal', u, null, 'withdrawn', '已离开中心'); end if;
  for x in select id from trial where person_id = e.obj_id loop perform center_close('trial_appeal', x.id, null, 'withdrawn', '已离开中心'); end loop;
  for x in select id from term_review where person_id = e.obj_id and status in ('voting', 'leave_pending') loop perform center_close('term_review', x.id, null, 'withdrawn', '已离开中心'); end loop;
end $$;
insert into event_rule (obj_kind, event, handler, note) values ('person', 'left', 'center_person_left', '离开：关于本人、待中心负责人决定的事项撤下') on conflict do nothing;

-- ---------- 三、撤回 ----------
select pg_temp.fn_sub('withdraw_admission(uuid)', 'if a.status = ''voting'' then perform motion_auto_withdraw(''admission'', a.id, a.year); end if;', 'perform center_close(''admission'', a.id, null, ''withdrawn'', ''推荐人撤回'');');
select pg_temp.fn_sub('withdraw_fixed_change(uuid)', 'perform motion_auto_withdraw(''fixed_change'', p_id, c.year);', 'perform center_close(''fixed_change'', p_id, null, ''withdrawn'', ''申请人撤回'');');
select pg_temp.fn_sub('withdraw_unit(uuid)', 'perform motion_auto_withdraw(''unit'', p_unit, null);', 'perform center_close(''unit'', p_unit, null, ''withdrawn'', ''申请人撤回'');');
select pg_temp.fn_sub('h_on_admission_withdrawn(object_event)', '，联席议题随之撤下', '');
select pg_temp.fn_sub('h_on_proposal_withdrawn(object_event)', '相应的评定和联席议题不用再办', '不用再办');

-- ---------- 四、决定 ----------
-- 课题档次：由中心负责人定，不再由秘书岗录入会议结果
select pg_temp.fn_sub('decide_tier(int,uuid,uuid,text,date)', 'perform need_perm(''budget.evaluate'');', 'if app_role() is distinct from ''director'' then raise exception ''由中心负责人决定'' using errcode = ''42501''; end if;');
select pg_temp.fn_sub('decide_tier(int,uuid,uuid,text,date)', '  if p_on is null then raise exception ''请填写联席会议日期''; end if;
', '');
select pg_temp.fn_sub('decide_tier(int,uuid,uuid,text,date)', 'decide_note = null, meeting_on = null where year = p_year and project_id = p_project;', 'decide_note = null, meeting_on = null where year = p_year and project_id = p_project;
    perform tier_motion_sync(p_year, p_project);');
select pg_temp.fn_sub('decide_tier(int,uuid,uuid,text,date)', 'perform tier_motion_settle(p_year, p_project);', 'perform center_close(''tier'', p_project, p_year, ''approved'', coalesce(nullif(btrim(coalesce(p_note, '''')), ''''), format(''定为「%s」'', t.name)));');
select pg_temp.fn_sub('decide_tier(int,uuid,uuid,text,date)', '请退回该课题调整明细后再录入', '请退回该课题调整明细后再定');
create or replace function reject_tier(p_year int, p_project uuid, p_note text, p_on date default null) returns void language plpgsql security definer set search_path = public as $$
declare y budget_year; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  y := lock_year(p_year);
  if y.stage <> 'declare' then raise exception '% 年度预算已过评定阶段', p_year; end if;
  if not exists (select 1 from tier_pick where year = p_year and project_id = p_project) then raise exception '该课题尚未申请档次'; end if;
  if n is null then raise exception '请填写不予通过的原因'; end if;
  perform center_close('tier', p_project, p_year, 'returned', n);
  update tier_pick set rejected = true, decided_tier_id = null, decided_by = app_uid(), decided_at = now(), decide_note = n, meeting_on = null where year = p_year and project_id = p_project;
end $$;
drop function tier_motion_settle(int, uuid);
select pg_temp.fn_sub('special_tier(uuid,int,uuid,text)', 'for x in select id from motion where ref_kind = ''tier'' and ref_id = p_project and ref_year = p_year and status in (''proposed'',''seconded'') loop
    perform motion_withdraw(x, ''中心负责人特批'');
  end loop;', 'perform center_close(''tier'', p_project, p_year, ''approved'', ''中心负责人特批'');');
select pg_temp.fn_sub('special_tier(uuid,int,uuid,text)', '中心负责人特批，不经联席会议评定：', '中心负责人特批：');
select pg_temp.fn_sub('special_tier(uuid,int,uuid,text)', '不触发列入联席会议议程和「评定」通知', '不触发登记待决定和「评定」通知');
select pg_temp.fn_sub('special_notice(special_approval,text)', '特批是中心负责人的权限，不经联席会议、不受登记日限制，记录在正则「联席会议」页可查。', '特批不受登记日限制，记录在正则可查。');
select pg_temp.fn_sub('trg_notify_pick_decide()', '年度%s申请不予通过（%s 联席会议）。原因：%s'', p.name, new.year, kind, new.meeting_on,', '年度%s申请不予通过。原因：%s'', p.name, new.year, kind,');
select pg_temp.fn_sub('trg_notify_pick_decide()', '%s 元（%s 联席会议）%s。', '%s 元%s。');
select pg_temp.fn_sub('trg_notify_pick_decide()', '), new.meeting_on, coalesce(''。会议意见：''', '), coalesce(''。说明：''');
select pg_temp.fn_sub('trg_notify_pick_decide()', '待重新录入', '待重新决定');
-- 立项、延续申请由中心负责人决定，登记时已告知，不再通知评定人
drop trigger notify_new on tier_pick;

-- 研究单元：中心负责人同意即成立；不再有纪要、否决期、登记日
create or replace function confirm_unit(p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare u project; par project;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待决定的申请'; end if;
  if u.return_note is not null then raise exception '该申请已退回，待申请人修改后重新提交'; end if;
  if u.parent_ok_at is null then raise exception '所挂课题的负责人尚未同意，同意后方可决定'; end if;
  select * into par from project where id = u.parent_id;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用'; end if;
  update project set proposed = false, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform center_close('unit', p_unit, null, 'approved');
  perform notify_group(format('研究单元成立：研究单元「%s」已成立，挂在课题「%s」之下，负责人 %s', u.name, par.name, coalesce((select name from app_user where id = u.owner_id), '—')));
  perform notify_user_link(u.owner_id, format('研究单元「%s」已成立，挂在课题「%s」之下。本人为负责人，可管理成员名单', u.name, par.name), '#/unit/' || u.id);
  perform notify_user_link(m.user_id, format('你已加入研究单元「%s」的成员名单，可使用课题「%s」的预算提交支出申请、申领资源', u.name, par.name), '#/unit/' || u.id)
  from project_member m where m.project_id = p_unit and m.left_on is null;
  if par.owner_id is not null and par.owner_id is distinct from u.owner_id then
    perform notify_user_link(par.owner_id, format('课题「%s」之下新成立研究单元「%s」，负责人 %s', par.name, u.name, (select name from app_user where id = u.owner_id)), '#/unit/' || u.id);
  end if;
end $$;
create or replace function return_unit(p_unit uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare u project; n text := nullif(btrim(coalesce(p_note, '')), ''); boss boolean := coalesce(app_role() = 'director', false);
begin
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待决定的申请'; end if;
  if not (boss or has_perm('budget.project', u.parent_id)) then raise exception '由所挂课题的负责人或中心负责人退回' using errcode = '42501'; end if;
  if not boss and u.parent_ok_at is not null then raise exception '已同意并送中心负责人，由中心负责人决定'; end if;
  if not boss and not is_register_day() and not coalesce(u.thesis, false) then raise exception '研究单元申请只在每期第一天办理，下一个办理日为 %', to_char(next_register_day(), 'MM-DD'); end if;
  if n is null then raise exception '请填写退回原因'; end if;
  update project set parent_ok_by = null, parent_ok_at = null, return_note = n, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform center_close('unit', p_unit, null, 'returned', n);
  perform notify_user(u.owner_id, format('研究单元申请「%s」已退回：%s', u.name, n));
end $$;
select pg_temp.fn_sub('approve_unit(uuid)', '该研究单元不是待核对的申请', '该研究单元不是待决定的申请');
select pg_temp.fn_sub('approve_unit(uuid)', '待联席会议决议生效后由助理确认成立', '已送中心负责人决定');
select pg_temp.fn_sub('approve_unit(uuid)', '  perform notify_user(x.id, format(''研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，课题负责人已同意，%s'', (select name from app_user where id = u.owner_id), u.name, par.name, case when u.meeting_on is null then ''待联席会议表决'' else ''联席会议 '' || u.meeting_on || '' 通过'' end))
  from app_user x where x.active and x.id <> app_uid() and user_perm(x.id, ''budget.evaluate'');
', '');
-- 会议日期、纪要日期两个参数保留位置，不再使用
select pg_temp.fn_sub('propose_unit(uuid,uuid,text,date,date,text,text)', '  if (p_meeting_on is null) <> (p_minutes_on is null) then raise exception ''联席会议通过的日期和纪要发出的日期须一起填写；都不填的，提交后由正则列入联席会议议程''; end if;

  if p_minutes_on < p_meeting_on then raise exception ''纪要发出日期不得早于会议日期''; end if;', '  p_meeting_on := null; p_minutes_on := null;');
select pg_temp.fn_sub('propose_unit(uuid,uuid,text,date,date,text,text)', '  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception ''% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程'', p_meeting_on;
  end if;
', '');
select pg_temp.fn_sub('propose_unit(uuid,uuid,text,date,date,text,text)', '    perform notify_user(u.id, format(''研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，联席会议 %s 通过'', (select name from app_user where id = app_uid()), n, par.name, case when p_meeting_on is null then ''待联席会议表决'' else ''联席会议 '' || p_meeting_on || '' 通过'' end))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, ''budget.evaluate'');
', '');
select pg_temp.fn_sub('propose_unit(uuid,uuid,text,date,date,text,text)', '该研究单元不是待核对的申请', '该研究单元不是待决定的申请');
select pg_temp.fn_sub('withdraw_unit(uuid)', '该研究单元不是待核对的申请', '该研究单元不是待决定的申请');

-- 预算调整：同意即按原来的执行动作调整核定数
create or replace function execute_fixed_change(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare c fixed_change;
begin
  perform need_role('director');
  select * into c from fixed_change where id = p_id for update;
  if not found or c.status not in ('pending', 'approved') then raise exception '这份申请已办结'; end if;
  perform set_config('app.fixed_path', 'fixed_change', true);
  perform revise_fixed(c.line_id, c.amount_to, format('中心负责人同意调整：%s', left(c.reason, 200)));
  perform set_config('app.fixed_path', '', true);
  update fixed_change set status = 'done', done_by = app_uid(), done_at = now() where id = p_id;
  perform center_close('fixed_change', p_id, null, 'approved');
  perform notify_user(c.requested_by, format('预算调整已同意：核定数 %s 元 → %s 元', c.amount_from, c.amount_to));
end $$;
select pg_temp.fn_sub('revise_fixed(uuid,numeric,text)', '执行期调整核定数须经联席会议表决：请在预算行上提交调整申请，决议生效后在议题页按决议调整', '执行期调整核定数须先在预算行上提交调整申请，由中心负责人决定');
select pg_temp.fn_sub('revise_fixed(uuid,numeric,text)', '联席会议决议生效后由 execute_fixed_change 调这里', '中心负责人同意后由 execute_fixed_change 调这里');
select pg_temp.fn_sub('fixed_path_label(text)', '联席会议决议', '调整申请');

-- 加入：同意即建档
select pg_temp.fn_sub('decide_admission(uuid,boolean,text)', 'a.status <> ''recommended'' then raise exception ''只能对联席会议已推荐的申请作决定''; end if;', 'a.status not in (''voting'', ''recommended'') then raise exception ''只能对名额内、待决定的推荐作决定''; end if;
  if not coalesce(p_accept, false) and nullif(btrim(coalesce(p_note, '''')), '''') is null then raise exception ''请写明不接收的理由''; end if;
  perform center_close(''admission'', p_id, null, case when p_accept then ''approved'' else ''returned'' end, p_note);');

-- 学期考核
create function decide_term_review(p_id uuid, p_accept boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare r term_review; nt text := left(nullif(btrim(coalesce(p_note, '')), ''), 400); x uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into r from term_review where id = p_id for update;
  if not found or r.status not in ('voting', 'leave_pending') then raise exception '只能对考核人已签署的意见作决定'; end if;
  if not coalesce(p_accept, false) then
    if nt is null then raise exception '请写明退回的理由'; end if;
    perform center_close('term_review', p_id, null, 'returned', nt);
    update term_review set status = 'open', decided_note = '中心负责人退回：' || nt where id = p_id;
    update term_reviewer set signed_at = null where review_id = p_id;
    for x in select user_id from term_reviewer where review_id = p_id loop
      perform notify_user(x, format('学期考核：%s 的 %s 学期考核意见已由中心负责人退回，请重新出具意见。理由：%s', (select name from app_user where id = r.user_id), r.term, nt));
    end loop;
    return;
  end if;
  perform center_close('term_review', p_id, null, 'approved', nt);
  update term_review set status = 'done', decided_at = now(), decided_note = '中心负责人同意' || case when r.conclusion = 'leave' then '退组' else '' end || coalesce('：' || nt, '') where id = p_id;
  if r.conclusion = 'leave' then
    perform emit_event('term_review', p_id, 'leave_accepted', r.status, 'done', jsonb_build_object('person_id', r.person_id));
    perform person_leave(r.person_id, app_today(), format('%s 学期考核退组', r.term), 'term_review');
    perform notify_user(r.user_id, format('中心负责人决定：%s 学期考核的退组建议予以采纳，人员档案记为已离开%s', r.term, coalesce('。说明：' || nt, '')));
  else
    perform notify_user(r.user_id, format('学期考核：%s 学期考核结论已由中心负责人同意：%s', r.term, term_conclusion_label(r.conclusion)));
  end if;
end $$;
create or replace function decide_term_leave(p_id uuid, p_accept boolean, p_note text default null) returns void language sql security definer set search_path = public as $$ select decide_term_review(p_id, p_accept, p_note) $$;

-- 离开途径：退组改由中心负责人决定
select pg_temp.fn_sub('person_leave(uuid,date,text,text)', '''council_removal''', '''council_removal'',''director_removal''');
select pg_temp.fn_sub('leave_h_handover(object_event)', 'when ''council_removal'' then ''（联席会议退组）''', 'when ''council_removal'' then ''（联席会议退组）'' when ''director_removal'' then ''（中心负责人决定退组）''');

create function decide_center(p_id uuid, p_accept boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare d center_decision; nt text := nullif(btrim(coalesce(p_note, '')), ''); u project; r period_report; t trial; pr person; who uuid; n int := 0; what text; k tier_pick;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  if p_accept is null then raise exception '请选择同意或退回'; end if;
  if nt is null and not p_accept then raise exception '请写明退回的理由'; end if;
  if length(nt) > 400 then raise exception '理由不超过 400 字'; end if;
  select * into d from center_decision where id = p_id for update;
  if not found then raise exception '事项不存在'; end if;
  if d.status <> 'open' then raise exception '这一项已办结'; end if;

  if d.kind = 'unit' then
    if p_accept then perform confirm_unit(d.ref_id); else perform return_unit(d.ref_id, nt); end if;
  elsif d.kind = 'tier' then
    if p_accept then
      select * into k from tier_pick where year = d.ref_year and project_id = d.ref_id;
      perform decide_tier(d.ref_year, d.ref_id, k.tier_id, nt);
    elsif exists (select 1 from budget_year where year = d.ref_year and stage <> 'declare') then
      -- 已过评定阶段的不能再定档，只能退回；要定的走特批
      update tier_pick set rejected = true, decided_by = app_uid(), decided_at = now(), decide_note = nt where year = d.ref_year and project_id = d.ref_id and decided_tier_id is null;
    else perform reject_tier(d.ref_year, d.ref_id, nt); end if;
  elsif d.kind = 'fixed_change' then
    if p_accept then perform execute_fixed_change(d.ref_id);
    else
      update fixed_change set status = 'rejected', note = nt where id = d.ref_id and status in ('pending', 'approved') returning requested_by into who;
      perform notify_user(who, format('预算调整申请已退回：%s。理由：%s', d.title, nt));
    end if;
  elsif d.kind = 'admission' then perform decide_admission(d.ref_id, p_accept, nt);
  elsif d.kind = 'term_review' then perform decide_term_review(d.ref_id, p_accept, nt);
  elsif d.kind = 'period_report' then
    select * into r from period_report where id = d.ref_id for update;
    if p_accept then
      update period_report set status = 'approved' where id = r.id;
      insert into budget_review (year, quarter, project_id, note, reviewed_by)
      values (r.year, r.quarter, r.project_id, format(E'中心负责人同意。\n复盘：%s\n本期预算：%s', r.review, r.plan), app_uid())
      on conflict (year, quarter, project_id) do update set note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now();
    else perform notify_user(r.submitted_by, format('预算期预算已退回：%s，请修改后重新提交。理由：%s', d.title, nt)); end if;
  elsif d.kind = 'project_end' then
    select * into u from project where id = d.ref_id for update;
    if p_accept and u.active then
      what := case when d.ref_code = 'close' then '结项' else '终止' end;
      if u.layer = 'big' then
        update project set active = false where parent_id = u.id and layer = 'paper' and active;
        get diagnostics n = row_count;
      end if;
      update project set active = false where id = u.id;
      if u.layer = 'big' then
        perform notify_user(u.owner_id, format('课题「%s」%s，已停用%s', u.name, what, case when n > 0 then format('，下属 %s 个研究单元一并结束', n) else '' end));
        for who in select id from app_user where active and (user_perm(id, 'budget.setup') or user_perm(id, 'budget.review')) and role is distinct from 'director' loop
          perform notify_user(who, format('课题%s待收尾：课题「%s」已停用，请收尾预算行和经费卡', what, u.name));
        end loop;
      else
        perform notify_user(u.owner_id, format('研究单元「%s」已由中心负责人决定%s，已停用', u.name, what));
        perform notify_user(x.user_id, format('研究单元「%s」已停用；可以加入其他研究单元，或重新申请', u.name)) from project_member x where x.project_id = u.id and x.left_on is null and x.user_id is distinct from u.owner_id;
      end if;
    elsif not p_accept then perform notify_user(d.proposer_id, format('%s：中心负责人未同意。理由：%s', d.title, nt));
    end if;
  elsif d.kind = 'trial_appeal' then
    select * into t from trial where id = d.ref_id;
    if p_accept then
      insert into trial_log (trial_id, kind, note) values (t.id, 'appeal', '中心负责人同意申诉，恢复成员资格');
      select * into u from project where id = t.project_id;
      if u.active and person_on_duty(t.person_id) and not exists (select 1 from project_member x where x.project_id = t.project_id and x.person_id = t.person_id and x.left_on is null) then
        if u.layer = 'paper' then
          perform roster_add(t.project_id, t.person_id, '中心负责人同意申诉，恢复成员资格');
          perform notify_user(u.owner_id, format('申诉已同意：%s 在「%s」的成员资格已恢复，已回到名单', (select name from person where id = t.person_id), u.name));
        else
          perform notify_user(u.owner_id, format('申诉已同意：%s 在课题「%s」的成员资格恢复。课题不直接加人，请在课题下选一个研究单元把他加进名单', (select name from person where id = t.person_id), u.name));
        end if;
      end if;
    end if;
    perform notify_user(t.user_id, format('申诉结果：%s', case when p_accept then '中心负责人已同意，恢复成员资格' else '中心负责人未同意。理由：' || nt end));
  elsif d.kind = 'removal' then
    select * into pr from person where id = d.ref_id;
    if p_accept then perform person_leave(pr.id, app_today(), '中心负责人决定退组', 'director_removal'); end if;
    perform notify_user(pr.user_id, format('中心负责人决定：%s 的退组建议%s%s', pr.name, case when p_accept then '予以采纳，人员档案记为已离开' else '不予采纳' end, coalesce('。说明：' || nt, '')));
  elsif d.kind in ('assist_removal', 'post_removal') then
    if p_accept and (d.kind = 'assist_removal' or d.ref_code like '%:assist') then
      perform assist_post_end(d.ref_id, app_uid(), '中心负责人决定免去');
      insert into assist_revoke (motion_id, user_id, pages, by_id, note) values (d.id, d.ref_id, '{}', app_uid(), nt);
      perform assist_handover(d.ref_id, '免去助理岗位', app_uid());
    end if;
    perform notify_user(d.ref_id, format('中心负责人决定：%s%s', case when p_accept then case when d.kind = 'assist_removal' or d.ref_code like '%:assist' then '免去你的助理岗位，已移出助理岗名单，不再参加议题轮转' else '免去你的秘书岗' end
      else '免去岗位的建议不予采纳' end, coalesce('。说明：' || nt, '')));
  else
    perform notify_user(d.proposer_id, format('%s：中心负责人%s%s', d.title, case when p_accept then '已同意' else '未同意' end, coalesce('。说明：' || nt, '')));
  end if;
  -- 上面各函数自己关闭的，补上中心负责人写的说明；其余在这里关闭
  update center_decision set status = case when p_accept then 'approved' else 'returned' end, note = coalesce(nt, note), decided_by = app_uid(), decided_at = now() where id = d.id;
end $$;
drop function decide_removal(uuid, boolean, text);
drop function decide_assist_removal(uuid, boolean, text);

-- ---------- 五、给页面和待办读的 ----------
create view api.center_decision as
select d.id, d.seq, d.kind, center_kind_label(d.kind) as kind_label, d.ref_id, d.ref_year, d.ref_code, d.title, d.body, d.proposer_id,
  (select name from app_user where id = d.proposer_id) as proposer_name, d.status, d.note, (select name from app_user where id = d.decided_by) as decided_by_name, d.decided_at, d.created_at,
  d.from_motion, (select seq from motion where id = d.from_motion) as from_motion_seq, center_ready(d) as ready, coalesce(center_ready(d) and app_role() = 'director', false) as can_decide,
  case d.kind when 'unit' then '/research/apply/' || d.ref_id when 'tier' then '/budget-year/' || d.ref_year || '/03' when 'project_end' then (select case when p.layer = 'paper' then '/unit/' else '/topic/' end || p.id from project p where p.id = d.ref_id)
    when 'admission' then '/members' when 'term_review' then '/members' when 'trial_appeal' then '/members' when 'assist_removal' then '/tasks/rotation' when 'removal' then '/people'
    when 'period_report' then (select '/topic/' || x.project_id from period_report x where x.id = d.ref_id) when 'fixed_change' then (select '/topic/' || x.project_id from fixed_change x where x.id = d.ref_id) end as ref_link
from center_decision d where app_role() = 'director' or d.proposer_id = app_uid();
grant select on api.center_decision to app_api;
grant execute on function decide_center(uuid, boolean, text), decide_term_review(uuid, boolean, text) to app_api;
revoke all on function center_submit(text, uuid, int, text, text, uuid, text), center_close(text, uuid, int, text, text, text), center_tell(center_decision), center_person_left(object_event) from public;

-- 待办：中心负责人一行一项
create or replace view todo_src_d_director_decide as
select u.id as user_id, 'director_decide'::text as kind, 'center_decision'::text as obj_kind, d.id as obj_id, d.title, '#/decide/' || d.id as link, d.created_at as since, null::date as due
from center_decision d join app_user u on u.active and u.role = 'director' where center_ready(d);
select pg_temp.view_drop('my_todo_all', array['FROM todo_src_d_motion_second', 'FROM todo_src_d_motion_vote', 'FROM todo_src_b_admission_decide']);
drop view todo_src_d_motion_second; drop view todo_src_d_motion_vote; drop view todo_src_b_admission_decide;
select pg_temp.view_drop('todo_src_t1_daily', array['''motion_vote''::text', '''motion_second''::text']);
select pg_temp.view_drop('todo_src_t1_wait', array['决议已生效，待执行', '联席会议已推荐，待决定是否接收', '号议题「%s」已生效，待决定']);
select pg_temp.view_drop('todo_src_r_tier', array['''tier_decide''::text']);
select pg_temp.view_sub('todo_src_r_unit', '本期把三项做齐，或在联席会议说明', '已送中心负责人决定，决定前恢复的自动撤下');
select pg_temp.view_sub('todo_src_r_unit', '本期停滞：请到联席会议说明，下一期', '本期停滞，不带到下一期：下一期');
select pg_temp.view_sub('todo_src_s_term_goals', '#/council', '#/members');
do $$ declare d text := rtrim(pg_get_viewdef('todo_src_s_term_goals'::regclass, true), E'; \n'); x text; begin
  -- 已提出退组的不再提示；只提示中心负责人和秘书岗
  x := regexp_replace(d, E'FROM motion m\\s+WHERE m\\.ref_kind = ''removal''::text', 'FROM center_decision m WHERE m.kind = ''removal''::text');
  if x = d then raise exception '0713：todo_src_s_term_goals 没改到'; end if;
  execute 'create or replace view todo_src_s_term_goals as ' || x;
end $$;
select pg_temp.fn_sub('todo_t1_home(uuid)', '(case when u.proposed and u.return_note is null and u.parent_ok_at is not null and has_perm(''budget.evaluate'') then ''unit_check'' end),
', '');
select pg_temp.fn_sub('todo_t1_home(uuid)', '                      when ''unit_check'' then format(''研究单元申请「%s」，待按联席会议纪要核对'', u.name)
', '');
select pg_temp.fn_sub('todo_t1_home(uuid)', '按联席会议决定填写各研究单元核定数', '待填写各研究单元核定数');
select pg_temp.fn_sub('todo_t1_home(uuid)', '，转为停滞，负责人须到联席会议说明', '，转为停滞');
select pg_temp.fn_sub('todo_t1_home(uuid)', 'else ''，由联席会议优先过问'' end', 'else '''' end');
delete from todo_kind where kind in ('motion_vote', 'motion_second', 'tier_decide', 'unit_check', 'admission_decide', 'fixed_change');

select pg_temp.view_sub('api.path_alert', '，转为停滞，负责人须到联席会议说明', '，转为停滞');
select pg_temp.view_sub('api.path_alert', '，由联席会议过问', '');
select pg_temp.view_sub('api.hr_summary', '联席会议/人事', '人事');
select pg_temp.view_sub('api.admission', 'status = ''recommended''::text AND', 'status = ANY (ARRAY[''voting''::text, ''recommended''::text]) AND');
select pg_temp.view_sub('api.term_review', 't.status = ''leave_pending''::text', '(t.status = ANY (ARRAY[''voting''::text, ''leave_pending''::text]))');
do $$ declare d text := rtrim(pg_get_viewdef('api.trial'::regclass, true), E'; \n'); x text; begin
  x := regexp_replace(d, E'(t\\.concluded_at > \\(now\\(\\) - ''7 days''::interval\\))', E'\\1 AND NOT (EXISTS ( SELECT 1 FROM center_decision cd WHERE cd.kind = ''trial_appeal''::text AND cd.ref_id = t.id))');
  if x = d then raise exception '0713：api.trial 没改到'; end if;
  execute 'create or replace view api.trial as ' || x;
end $$;
do $$ declare d text := rtrim(pg_get_viewdef('api.assist_board'::regclass, true), E'; \n'); x text; begin
  x := regexp_replace(d, E'jsonb_build_object\\(''id'', m\\.id, ''seq'', m\\.seq, ''status'', m\\.status, ''director_decision'', m\\.director_decision\\)', E'jsonb_build_object(''id'', m.id, ''status'', m.status)');
  x := regexp_replace(x, E'FROM motion m\\s+WHERE m\\.ref_kind = ''assist_removal''::text', 'FROM center_decision m WHERE m.kind = ''assist_removal''::text');
  if x = d or position('FROM motion' in x) > 0 then raise exception '0713：api.assist_board 没改到'; end if;
  execute 'create or replace view api.assist_board as ' || x;
end $$;
select pg_temp.fn_sub('finmeet_auto_more(date)', 't.status = ''leave_pending''', 't.status in (''voting'', ''leave_pending'')');
select pg_temp.fn_sub('finmeet_auto_more(date)', 'm.status = ''recommended''', 'm.status in (''voting'', ''recommended'')');
select pg_temp.fn_sub('finmeet_hr_more(timestamptz,timestamptz)', 'count(*) filter (where status = ''leave_pending'')', 'count(*) filter (where status in (''voting'', ''leave_pending''))');
select pg_temp.fn_sub('finmeet_hr_more(timestamptz,timestamptz)', 'into t1, t2 from term_review where status in (''open'',''voting'',''leave_pending'');
  select count(*), count(*) filter (where status = ''recommended'') into s1, s2 from assessment where status in (''applied'',''examining'',''recommended'');
  select count(*), count(*) filter (where status = ''recommended'')', 'into t1, t2 from term_review where status in (''open'',''voting'',''leave_pending'');
  select count(*), count(*) filter (where status = ''recommended'') into s1, s2 from assessment where status in (''applied'',''examining'',''recommended'');
  select count(*), count(*) filter (where status in (''voting'', ''recommended''))');

-- ---------- 六、停用 ----------
-- 提出终止、建议退组、看试做期备案的资格只看身份，不再看名单
create or replace function council_voter(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active) and user_rank(p_user) in ('researcher','rising_star','pi') $$;
create or replace function council_roster_on() returns boolean language sql stable security definer set search_path = public as $$ select false $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig, p.proname, pg_get_function_arguments(p.oid) args, pg_get_function_result(p.oid) res from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in ('submit_motion','second_motion','cast_vote','open_vote','open_online_vote','close_vote','request_meeting','request_speech','mark_spoken',
             'cancel_speech','recuse_motion','veto_motion','withdraw_motion','vote_council_rep','council_member_add','council_member_remove','council_roster_enable','assign_motion_executor','report_motion_progress',
             'close_inquiry','set_council_chat','request_path_council','record_council_vote') loop
    execute format('create or replace function %I(%s) returns %s language plpgsql security definer set search_path = public as %L', f.proname, f.args, f.res,
      'begin raise exception ''联席会议已取消，有意见请在「反馈」里提；需要决定的事项由中心负责人决定''; end');
  end loop;
end $$;
create function trg_council_closed() returns trigger language plpgsql as $$
begin raise exception '联席会议已取消，不再新增议题和场次'; end $$;
create trigger council_closed before insert on motion for each row execute function trg_council_closed();
create trigger council_closed before insert on meeting_session for each row when (new.kind = 'council') execute function trg_council_closed();
create trigger council_closed before insert on attend_event for each row when (new.kind = 'council') execute function trg_council_closed();
create trigger council_closed before insert or update on meeting_series for each row when (new.kind = 'council' and new.active) execute function trg_council_closed();
-- 议题不再变动，触发的群消息、事件、定时都去掉；审计保留
drop trigger council_vote_chat on motion; drop trigger a_motion_event on motion; drop trigger due_motion on motion; drop trigger zz_c_motion_effective on motion;
drop trigger task_motion_progress on task;
drop function trg_council_vote_chat(); drop function trg_motion_event(); drop function trg_due_motion(); drop function trg_c_motion_effective(); drop function trg_task_motion_progress();
update event_rule set active = false where handler in ('d_motion_withdrawn_notify', 'd_motion_took_effect', 'h_on_motion_vote_opened', 'h_on_council_rep_voted', 's_council_on_rank');

-- 定时
select pg_temp.fn_sub('cron_hourly_sql()', '''council_tick'', ', '');
drop function council_tick(); drop function council_vote_daily(); drop function motion_close(uuid); drop function motion_apply(uuid, text); drop function council_notify_directors(text);
drop function motion_auto_withdraw(text, uuid, int); drop function motion_auto(text, uuid, int, text, text, text, uuid, uuid[], text); drop function unit_vote_open(uuid); drop function council_subjects_for(uuid); drop function council_held_on(date);
do $$ declare d text := pg_get_functiondef('h_tick()'::regprocedure); a int; b int; begin
  a := position('  -- 学期代表：当选人变了' in d); b := position('  return k;' in d);
  if a = 0 or b < a then raise exception '0713：h_tick 没改到'; end if;
  execute left(d, a - 1) || substr(d, b);
end $$;
select pg_temp.fn_sub('session_send_cfp(uuid)', '  if m.kind = ''council'' then perform stall_motions_sync(); end if;
', '');
select pg_temp.fn_sub('session_send_cfp(uuid)', '  -- 联席会议：同时提醒秘书岗填写决议执行进度（0317）
  if m.kind = ''council'' then perform council_progress_remind(m.id); end if;
', '');
select pg_temp.fn_sub('session_link_event(uuid,uuid)', '  -- 联席会议：已附议、待会上表决的议题挂到这场会上
  if m.kind = ''council'' then
    perform stall_motions_sync();
    perform council_attach(p_event);
  end if;
', '');
drop function stall_motions_sync(); drop function council_attach(uuid); drop function council_progress_remind(uuid);
select pg_temp.fn_sub('group_digest_tick()', '停滞的研究单元负责人须到联席会议说明；应予终止的由联席会议办理。', '停滞不带到下一期；应予终止的由中心负责人决定。');
select pg_temp.fn_sub('s_on_term_goals(object_event)', '按章程可以提议建议退组，已列入你的待办', '可以提出退组，由中心负责人决定，已列入你的待办');
do $$ declare d text := pg_get_functiondef('s_on_term_goals(object_event)'::regprocedure); a int; b int; begin
  a := position('  if twice then' in d); b := a + position('  end if;' in substr(d, a)) - 1 + length('  end if;');
  if a = 0 then raise exception '0713：s_on_term_goals 没改到'; end if;
  execute left(d, a - 1) || substr(d, b);
end $$;
select pg_temp.fn_sub('daily_card_json(uuid,date)', '(m.kind <> ''council'' or council_voter(p_user) or u.role = ''director'' or user_perm(p_user, ''budget.evaluate''))', 'm.kind <> ''council''');

-- 权限和字样
select pg_temp.fn_sub('can_run_meeting(text,text)', 'app_role() = ''director''', '(app_role() = ''director'' and p_kind <> ''council'')');
select pg_temp.fn_sub('can_run_meeting(text,text)', '      or (p_kind = ''council'' and has_perm(''budget.evaluate''))
', '');
select pg_temp.fn_sub('set_pool_cap(uuid,numeric)', 'has_perm(''budget.evaluate'') or has_perm(''budget.setup'')', 'app_role() = ''director'' or has_perm(''budget.setup'')');
select pg_temp.fn_sub('set_pool_cap(uuid,numeric)', '需要权限：录入联席会议的决定', '由中心负责人或财务岗设定');
select pg_temp.fn_sub('conclude_trial(uuid,text,text,date,text,uuid)', '可以在七日内向联席会议申诉', '可以在七日内申诉，由中心负责人决定');
select pg_temp.fn_sub('open_meeting(text,text,text)', '讲座和课程由人事岗、研讨会由组织者、联席会议由中心助理、财务人事会议', '讲座和课程由人事岗、研讨会由组织者、财务人事会议');
select pg_temp.fn_sub('schedule_session(text,text,date,text,int,date,text,text,text)', '讲座和课程由人事岗、联席会议由中心助理排期', '讲座和课程由人事岗排期');
select pg_temp.fn_sub('save_meeting_series(text,date,text,int,text,boolean)', '讲座由人事岗、联席会议由中心助理、财务人事会议', '讲座由人事岗、财务人事会议');
select pg_temp.fn_sub('save_meeting_series(text,date,text,int,text,boolean)', '按规则排期的只有周日讲座、联席会议和财务人事会议', '按规则排期的只有周日讲座和财务人事会议');
select pg_temp.fn_sub('save_calendar_title(text,text,text)', '''seminar'',''council'',''finance''', '''seminar'',''finance''');
select pg_temp.fn_sub('record_attendance('||(select oidvectortypes(proargtypes) from pg_proc where proname = 'record_attendance')||')', '''lecture'',''seminar'',''council''', '''lecture'',''seminar''');
select pg_temp.fn_sub('set_rank(uuid,text,text)', '例如考核结论或联席会议决议', '例如考核结论或中心负责人的决定');
select pg_temp.fn_sub('set_card_act_kinds(text[])', '''motion_vote'', ', '');
update path_param set value = value - 'motion_vote' where key = 'card_act_kinds';
update rbac_perm set name = '秘书事务：成果核对、学期考核、纪要' where code = 'budget.evaluate';
update rbac_role set note = '秘书岗：成果核对、学期考核、平行投稿报备和纪要' where code = 'assistant';
delete from rule_param_def where key in ('council_live_from', 'unit_vote_hours', 'motion_exec_days', 'council_roster_follows_rank', 'council_roster_on');
update rule_param_def set note = replace(note, '联席会议和财务人事会议', '财务人事会议') where key = 'session_notice_hours';
update rule_param_def set note = '连续几期不满足推进即算停滞，每一期单独判断；再连续两期的，送中心负责人决定是否终止' where key = 'stall_periods';
update rule_param_def set note = '秘书岗的职责同一学期逾期满这么多次，正则提请中心负责人免去岗位（不改身份）' where key = 'duty_post_removal_count';
update rule_param_def set note = replace(note, '联席会议、研讨会场次', '研讨会场次') where key = 'duty_ahead_days';
update coin_task_rule set label = replace(label, '（研讨会、讲座、联席会议）', '（研讨会、讲座）') where code = 'attend';
update coin_task_rule set label = label || '（联席会议已取消，不再发）', sort = sort + 100 where code in ('motion', 'second', 'vote', 'speech', 'duty_vote');
delete from calendar_title_map where kind = 'council';
delete from feedback_route where page = 'council';
update badge_tier set rule = rule || '（联席会议已取消，只保留已得的）' where code = 'council';

-- ---------- 七、转办：不发消息，不自动通过 ----------
select set_config('app.center_quiet', 'on', true);
alter table meeting_session disable trigger user; alter table meeting_session enable trigger audit;
update meeting_session set status = 'cancelled', updated_at = now(), note = left(concat_ws('；', nullif(note, ''), '联席会议取消'), 500) where kind = 'council' and status = 'scheduled';
-- 正在开、还没散会的联席会议就地散会：只记结束，不发散会小结
update meeting_session set status = 'done', updated_at = now() where kind = 'council' and status = 'open';
alter table meeting_session enable trigger user;
alter table attend_event disable trigger user;
update attend_event set ended_at = now(), code_until = now() where kind = 'council' and ended_at is null;
alter table attend_event enable trigger user;
update meeting_series set active = false where kind = 'council';
update council_member set removed_at = now(), remove_reason = '联席会议取消' where removed_at is null;
delete from calendar_job j using meeting_session s where s.id = j.session_id and s.kind = 'council' and j.status = 'queued';
delete from due_job where done_at is null and (kind = 'council_tick' or exists (select 1 from meeting_session s where s.kind = 'council' and s.status = 'cancelled' and ref like s.id || ':%'));

-- 需要决定的议题：未结的，和决议已生效、还等中心负责人办的
create temp table cm on commit drop as
select m.*, case m.status when 'passed' then '联席会议已表决通过，否决期未满。' when 'effective' then '联席会议已表决通过。' else '联席会议取消时尚未表决完。' end as tail,
  coalesce((select string_agg(format(E'\n\n修正案（第 %s 号）：%s\n%s', a.seq, a.title, a.body), '' order by a.seq) from motion a where a.parent_id = m.id and a.mtype = 'amend' and a.status in ('proposed','seconded','voting','passed')), '') as amend
from motion m where m.mtype in ('main', 'reconsider') and coalesce(m.ref_kind, 'proposal') not in ('assessment', 'path', 'unit_stall') and (
  m.status in ('proposed','seconded','voting','passed')
  or (m.status = 'effective' and m.director_decision is null and (m.ref_kind in ('removal','assist_removal')
      or (m.ref_kind = 'post_removal' and not exists (select 1 from motion z where z.ref_kind = 'post_removal' and z.ref_id = m.ref_id and z.created_at > m.created_at))
      or (m.ref_kind = 'fixed_change' and exists (select 1 from fixed_change c where c.id = m.ref_id and c.status = 'approved'))
      or (m.ref_kind = 'admission' and exists (select 1 from admission a where a.id = m.ref_id and a.status = 'recommended'))
      or (m.ref_kind = 'term_review' and exists (select 1 from term_review r where r.id = m.ref_id and r.status = 'leave_pending')))));
-- 同一件事有两份的（一份未结、一份已生效）只转最近的
insert into center_decision (id, kind, ref_id, ref_year, ref_code, title, body, proposer_id, from_motion, created_at)
select distinct on (coalesce(ref_kind, id::text), ref_id, ref_year, ref_code) id, coalesce(ref_kind, 'proposal'), ref_id, ref_year, ref_code, title,
  left(format(E'%s%s%s\n\n%s', body, coalesce(E'\n' || nullif(link, ''), ''), amend, tail), 12000), proposer_id, id, created_at
from cm order by coalesce(ref_kind, id::text), ref_id, ref_year, ref_code, created_at desc;
-- 转入以后对象已不在办的（申请已撤、人已离开等）不留在待办里
update center_decision d set status = 'withdrawn', note = '转入时对象已办结', decided_at = now() where status = 'open' and case kind
  when 'unit' then not exists (select 1 from project p where p.id = d.ref_id and p.proposed and p.applied_at is not null and p.return_note is null)
  when 'tier' then not exists (select 1 from tier_pick k where k.project_id = d.ref_id and k.year = d.ref_year and k.decided_tier_id is null and not coalesce(k.rejected, false))
  when 'project_end' then not exists (select 1 from project p where p.id = d.ref_id and p.active)
  when 'removal' then not exists (select 1 from person p where p.id = d.ref_id and p.status in ('active', 'offroll'))
  when 'fixed_change' then not exists (select 1 from fixed_change c where c.id = d.ref_id and c.status in ('pending', 'approved'))
  when 'period_report' then not exists (select 1 from period_report c where c.id = d.ref_id and c.status = 'pending')
  when 'admission' then not exists (select 1 from admission c where c.id = d.ref_id and c.status in ('voting', 'recommended'))
  when 'term_review' then not exists (select 1 from term_review c where c.id = d.ref_id and c.status in ('voting', 'leave_pending'))
  else false end;
update admission set status = 'voting' where status = 'recommended';
update term_review set status = 'voting' where status = 'leave_pending';
update fixed_change set status = 'pending' where status = 'approved';
update motion set status = 'withdrawn', decided_at = coalesce(decided_at, now()),
  note = left('联席会议取消' || case when id in (select from_motion from center_decision) then '，转中心负责人决定' else '' end || case when status = 'passed' then '（已表决通过，否决期未满）' else '' end || coalesce('；' || nullif(note, ''), ''), 500)
where status in ('proposed','seconded','voting','passed');
-- 没有议题、但申请还在办的（会外通过、决议已生效等确认的研究单元，评定中的课题）
select unit_motion_sync(p.id) from project p where p.layer = 'paper' and p.proposed and p.active and p.applied_at is not null and p.return_note is null;
select tier_motion_sync(k.year, k.project_id) from tier_pick k join budget_year y on y.year = k.year and y.stage = 'declare' where k.decided_tier_id is null and not coalesce(k.rejected, false);
select set_config('app.center_quiet', '', true);
