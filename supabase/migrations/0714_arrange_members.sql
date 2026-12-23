-- 0714 试做和双选取消，成员去哪个研究单元由中心负责人安排（中心负责人 2026-12-23 定）
--   一、试做：开始、交进展、反馈、结论、换指导人、申诉一律拒绝；每日检查、待办、提醒撤掉。
--   二、双选：表达意向、撤回、不接收、在招募开关、一键提醒一律拒绝；待办撤掉。
--   三、成员名单：加入和移出只有中心负责人能办，库内校验；加入时的校验和移出时的后续处理不变。
--       新增 arrange_members（一次把几个人加进一个研究单元）、move_member（从一个研究单元调到另一个），要么全成要么全不成。
--       不变的：立项申请自带的初始名单随同意生效；标记毕业论文研究单元时自动加入课题负责人；人员离开中心时自动移出。
--       改了的：质疑小队加人不再同时加进研究单元名单；新成员加入中心后「安排到研究单元」的任务改派给中心负责人。
--   四、执行时：进行中的试做记「试做取消」，不改身份、不动名单；开着的意向关闭；未决的试做申诉撤下；都不发消息、不发币。
--   五、试做、意向的旧记录只读保留。
-- 指南：已同步（双选、试做两节删去，加了「安排」一节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0714：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0714：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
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
  if cardinality(parts) - cardinality(keep) <> cardinality(p_marks) then raise exception '0714：% 要去掉 % 段，实际 % 段', p_view, cardinality(p_marks), cardinality(parts) - cardinality(keep); end if;
  execute format('create or replace view %s as %s', p_view, array_to_string(keep, E'\nUNION ALL\n'));
end $$;

-- 停办：签名不变，一律拒绝
create or replace function pg_temp.fn_stop(p_fn text, p_msg text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure);
begin
  execute left(d, position('AS $function$' in d) - 1) || format('AS $function$ begin raise exception %L; end $function$', p_msg);
end $$;

-- ---------- 一、试做停办 ----------
select pg_temp.fn_stop(f, '试做已取消，成员由中心负责人安排') from unnest(array[
  'start_trial(uuid,uuid,uuid,date,text,text,date,boolean)', 'submit_trial(uuid,text,text,text)', 'trial_feedback(uuid,text)',
  'conclude_trial(uuid,text,text,date,text,uuid)', 'set_trial_mentor(uuid,uuid)', 'appeal_trial(uuid,text)']) f;
select pg_temp.fn_sub('cron_sql_steps()', ' ''trial_tick'',', '');
delete from cron_slot where name = 'trial_tick';
drop function trial_tick();
alter table trial drop constraint trial_conclusion_check;
alter table trial add constraint trial_conclusion_check check (conclusion in ('continue', 'extend', 'adjust', 'end', 'left', 'unit_end', 'cancelled'));
select pg_temp.fn_sub('trial_label(text)', 'when ''unit_end'' then', 'when ''cancelled'' then ''试做取消'' when ''unit_end'' then');
select pg_temp.view_sub('api.trial', 't.user_id = app_uid() AND t.conclusion = ''end''::text', 'false AND t.conclusion = ''end''::text');
-- 取消的试做不算指导人备案，不发币；以前办完还没结的照发
select pg_temp.fn_sub('coin_task_tick('||(select oidvectortypes(proargtypes) from pg_proc where proname = 'coin_task_tick')||')', 't.concluded_at >= since;', 't.concluded_at >= since and t.conclusion is distinct from ''cancelled'';');
update coin_task_rule set label = label || '（已取消，不再发）', sort = sort + 100 where code in ('interest', 'trial_start', 'trial_file');

-- ---------- 二、双选停办 ----------
select pg_temp.fn_stop(f, '双选已取消，成员由中心负责人安排') from unnest(array[
  'express_interest(uuid,text,text)', 'withdraw_interest(uuid)', 'decline_interest(uuid,text)', 'set_unit_recruiting(uuid,boolean)',
  'preview_selection_reminders()', 'send_selection_reminders()']) f;
drop function selection_reminder_targets();
delete from event_rule where handler = 'r_on_recruiting_closed';
drop function r_on_recruiting_closed(object_event);
delete from rbac_fn where perm = 'selection.remind';
delete from rbac_role_perm where perm = 'selection.remind';
delete from rbac_perm where code = 'selection.remind';

-- 待办
select pg_temp.view_drop('my_todo_all', array['FROM todo_src_c_interest', 'FROM todo_src_c_trial_conclude', 'FROM todo_src_c_trial_mentor', 'FROM todo_src_r_trial']);
drop view todo_src_c_interest; drop view todo_src_c_trial_conclude; drop view todo_src_c_trial_mentor; drop view todo_src_r_trial;
select pg_temp.view_drop('todo_src_t1_wait', array['''recruit_interest''::text']);
delete from todo_kind where kind in ('interest_open', 'recruit_interest', 'trial_member', 'trial_feedback', 'trial_conclude', 'trial_guide', 'trial_mentor');

-- ---------- 三、成员名单只由中心负责人安排 ----------
create function need_arranger() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '成员由中心负责人安排' using errcode = '42501'; end if;
end $$;
do $$ declare f text; begin
  foreach f in array array['add_project_member(uuid,uuid)', 'remove_project_member(uuid,uuid)'] loop
    perform pg_temp.fn_sub(f, '  if not (has_perm(''budget.project'', p_project) or has_perm(''budget.setup'')) then
    raise exception ''仅研究单元负责人、副手和财务岗可修改成员名单'' using errcode = ''42501'';
  end if;', '  perform need_arranger();');
  end loop;
end $$;

-- 能安排人的研究单元：进行中、已立项
create function arrange_target(p_unit uuid) returns project language plpgsql stable security definer set search_path = public as $$
declare p project;
begin
  select * into p from project where id = p_unit;
  if not found or p.layer <> 'paper' or p.kind = 'public' then raise exception '请选择研究单元'; end if;
  if p.proposed then raise exception '研究单元「%」还没有立项，立项后再安排', p.name; end if;
  if not p.active then raise exception '研究单元「%」已结束', p.name; end if;
  return p;
end $$;
create function arrange_members(p_unit uuid, p_people uuid[]) returns int language plpgsql security definer set search_path = public as $$
declare p project; x uuid; pr person; n int := 0;
begin
  perform need_arranger();
  p := arrange_target(p_unit);
  if coalesce(cardinality(p_people), 0) = 0 then raise exception '请选择人员'; end if;
  for x in select distinct roster_person(y) from unnest(p_people) y loop
    select * into pr from person where id = x;
    if pr.user_id is not null and pr.user_id = p.owner_id then raise exception '%是研究单元「%」的负责人，不用安排', pr.name, p.name; end if;
    if exists (select 1 from project_member where project_id = p.id and person_id = x and left_on is null) then raise exception '%已在研究单元「%」的名单里', pr.name, p.name; end if;
    perform roster_add(p.id, x, null);
    n := n + 1;
  end loop;
  return n;
end $$;
create function move_member(p_person uuid, p_from uuid, p_to uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_arranger();
  if p_from is not distinct from p_to then raise exception '请选另一个研究单元'; end if;
  perform arrange_target(p_to);
  perform remove_project_member(p_from, p_person);
  perform arrange_members(p_to, array[p_person]);
end $$;
select expose('arrange_members(uuid,uuid[])', 'move_member(uuid,uuid,uuid)');
revoke all on function need_arranger(), arrange_target(uuid) from public;

-- 页面用的按钮标记：名单只有中心负责人能改；收回接口额度的人不变，另列一栏
select pg_temp.view_sub('api.project', 'p.kind <> ''public''::text AND p.active AND (has_perm(''budget.project''::text, p.id) OR has_perm(''budget.setup''::text)) AS can_roster',
  'p.kind <> ''public''::text AND p.active AND app_role() = ''director''::text AS can_roster');
do $$ declare d text := pg_get_viewdef('api.project'::regclass, true); x text; begin
  x := regexp_replace(d, E'(    p\\.target_due)\n', E'\\1,\n    p.kind <> ''public''::text AND p.active AND (has_perm(''budget.project''::text, p.id) OR has_perm(''budget.setup''::text)) AS can_recall\n');
  if x = d then raise exception '0714：api.project 没改到'; end if;
  execute 'create or replace view api.project as ' || x;
end $$;

-- 质疑小队加人只进小队
do $$ declare d text := pg_get_functiondef('add_query_member(uuid,uuid)'::regprocedure); x text; begin
  x := replace(d, 'joins boolean := coalesce((c_param(''query_team_joins_roster'', ''true'') #>> ''{}'')::boolean, true)', 'joins boolean := false');
  if x = d then raise exception '0714：add_query_member 没改到'; end if;
  execute x;
end $$;
delete from path_param where key = 'query_team_joins_roster';

-- 新成员加入中心后的任务：派给中心负责人，进了任何一个研究单元的名单即办结
select pg_temp.fn_sub('admission_person(admission)', 'uname text;', 'uname text; dir uuid := (select id from app_user where active and role = ''director'' order by created_at limit 1);');
select pg_temp.fn_sub('admission_person(admission)', 'if u.owner_id is not null and exists (select 1 from app_user where id = u.owner_id and active) then', 'if dir is not null then');
select pg_temp.fn_sub('admission_person(admission)', '新成员 %s：开始试做或加入名单', '新成员 %s：安排到研究单元');
select pg_temp.fn_sub('admission_person(admission)', '请为其开始试做，或直接加入名单；本人首次用飞书登录正则后才能选到。此人进名单或开始试做后，这条任务自动办结。\n#/unit/%s', '请在「人员 › 安排」里定去哪个研究单元，也可以安排到别的研究单元；安排好后这条任务自动办结。\n#/arrange/%s');
select pg_temp.fn_sub('admission_person(admission)', 'admission_kind_label(a.kind), uname, u.id),
              u.owner_id, coalesce(app_uid(), u.owner_id))', 'admission_kind_label(a.kind), uname, pid),
              dir, coalesce(app_uid(), dir))');
select pg_temp.fn_sub('admission_person(admission)', 'perform notify_user_link(u.owner_id, format(''新成员 %s（%s）已加入中心，拟加入你负责的研究单元「%s」：请开始试做或加入名单''', 'perform notify_user_link(dir, format(''新成员 %s（%s）已加入中心，拟加入研究单元「%s」：请安排到研究单元''');
select pg_temp.fn_sub('admission_person(admission)', '''#/tasks/'' || tid, ''查看任务'');', '''#/tasks/'' || tid, ''查看任务'') where dir is distinct from app_uid();');
select pg_temp.fn_sub('admission_person(admission)', '拟加入的研究单元：负责人收到任务', '拟加入的研究单元：中心负责人收到任务');
drop trigger zz_b_admission_unit on trial;
create or replace function trg_b_admission_unit_done() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.person_id is null or not exists (select 1 from project where id = new.project_id and layer = 'paper') then return null; end if;
  update task t set status = 'done', closed_at = now(), closed_by = app_uid(), close_note = '已安排到研究单元'
    from admission a where a.person_id = new.person_id and t.id = a.unit_task_id and t.status = 'open';
  return null;
end $$;

-- 字样
select pg_temp.fn_sub('expense_owner('||(select oidvectortypes(proargtypes) from pg_proc where proname = 'expense_owner')||')', '请研究单元负责人先将本人加入名单', '请联系中心负责人安排');
select pg_temp.fn_sub('request_owner('||(select oidvectortypes(proargtypes) from pg_proc where proname = 'request_owner')||')', '请先由研究单元负责人将本人加入名单，或申请成立研究单元', '请联系中心负责人安排，或申请成立研究单元');
select pg_temp.fn_sub('request_owner('||(select oidvectortypes(proargtypes) from pg_proc where proname = 'request_owner')||')', '请研究单元负责人先将本人加入名单', '请联系中心负责人安排');
select pg_temp.fn_sub('set_unit_thesis(uuid,boolean)', '请在「名单与招募」中加入', '请联系中心负责人安排');
select pg_temp.fn_sub('end_unit(uuid)', '登记双周表、交阶段稿，也不再招募', '登记双周表、交阶段稿');
select pg_temp.fn_sub('c_unit_ended(object_event)', '撤销报告申请 %s 份、终止试做 %s 人、关闭意向 %s 条；', '撤销报告申请 %s 份；');
select pg_temp.fn_sub('c_unit_ended(object_event)', 'n_pitch, n_trial, n_int));', 'n_pitch));');

-- ---------- 四、「人员 › 安排」用的两张表，只有中心负责人读得到 ----------
create view api.arrange_unit as
select u.id, u.code, u.name, u.parent_id as topic_id, t.name as topic_name, o.name as owner_name,
  -- 负责人算一个人，不论在不在名单里
  project_member_count(u.id, false) + (u.owner_id is not null and not exists (select 1 from project_member m where m.project_id = u.id and m.user_id = u.owner_id and m.left_on is null))::int as members
from project u left join project t on t.id = u.parent_id left join app_user o on o.id = u.owner_id
where app_role() = 'director' and u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public';
-- 一人一行：在岗的人，教师和中心负责人本人不列。units 是所在的研究单元（负责的也算），topics 是经研究单元进入的、直接挂着的和所负责的课题
create view api.arrange_person as
select p.id, p.user_id, p.name, p.kind, p.rank, rank_label(p.rank) as rank_label, p.direction, p.school, p.joined_on, p.away_since,
  coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'code', u.code, 'name', u.name, 'topic', t.name, 'owner', coalesce(u.owner_id = p.user_id, false), 'member', m.id is not null,
      'joined_on', m.joined_on, 'holding', case when m.id is not null then member_holding(u.id, p.user_id) else 0 end) order by u.code)
    from project u left join project t on t.id = u.parent_id left join project_member m on m.project_id = u.id and m.person_id = p.id and m.left_on is null
    where u.layer = 'paper' and u.active and not u.proposed and u.kind <> 'public' and (m.id is not null or u.owner_id = p.user_id)), '[]') as units,
  coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'code', b.code, 'name', b.name, 'owner', coalesce(b.owner_id = p.user_id, false)) order by b.code)
    from project b where b.layer = 'big' and b.active and not b.proposed and b.kind <> 'public'
      and (b.owner_id = p.user_id or exists (select 1 from project_member m where m.project_id = b.id and m.person_id = p.id and m.left_on is null)
        -- 经研究单元进入的课题
        or exists (select 1 from project u left join project_member m on m.project_id = u.id and m.person_id = p.id and m.left_on is null
          where u.parent_id = b.id and u.layer = 'paper' and u.active and not u.proposed and (m.id is not null or u.owner_id = p.user_id)))), '[]') as topics,
  (select u.name from admission a join project u on u.id = a.unit_id where a.person_id = p.id order by a.created_at desc limit 1) as wish_unit
from person p
where app_role() = 'director' and p.status in ('active', 'offroll') and p.kind is distinct from 'teacher' and p.rank is distinct from 'director' and not exists (select 1 from app_user x where x.id = p.user_id and not x.active);
grant select on api.arrange_unit, api.arrange_person to app_api;

-- ---------- 五、转办：不发消息、不发币、不改身份、不动名单 ----------
insert into trial_log (trial_id, kind, conclusion, note) select id, 'conclude', 'cancelled', '试做取消，成员由中心负责人安排' from trial where status = 'running';
alter table trial disable trigger user; alter table trial enable trigger audit;
update trial set status = 'done', conclusion = 'cancelled', conclusion_note = '试做取消，成员由中心负责人安排', concluded_at = now() where status = 'running';
alter table trial enable trigger user;
alter table recruit_interest disable trigger user;
update recruit_interest set status = 'closed' where status = 'open';
alter table recruit_interest enable trigger user;
update center_decision set status = 'withdrawn', note = '试做已取消', decided_at = now() where kind = 'trial_appeal' and status = 'open';
-- 还开着的「新成员加入研究单元」任务改派给中心负责人；已经进了研究单元的就地办结
alter table task disable trigger user; alter table task enable trigger audit;
update task t set status = 'done', closed_at = now(), close_note = '已安排到研究单元' from admission a
where t.id = a.unit_task_id and t.status = 'open' and exists (select 1 from project_member m join project p on p.id = m.project_id and p.layer = 'paper' and p.active where m.person_id = a.person_id and m.left_on is null);
update task t set assignee = d.id, title = left(format('新成员 %s：安排到研究单元', a.name), 80),
  detail = format(E'%s（%s）已加入中心，拟加入研究单元「%s」。请在「人员 › 安排」里定去哪个研究单元，也可以安排到别的研究单元；安排好后这条任务自动办结。\n#/arrange/%s', a.name, admission_kind_label(a.kind), (select name from project where id = a.unit_id), a.person_id)
from admission a, (select id from app_user where active and role = 'director' order by created_at limit 1) d where t.id = a.unit_task_id and t.status = 'open';
alter table task enable trigger user;
