-- 0645 主线任务逾期的后果按学期计（中心负责人 2026-12-17 定；培养路径第二十四条）
--   一、学期沿用学期考核的口径（0116 council_term：9 月至次年 1 月为秋季学期，2 月至 8 月为春季学期，按北京时间的日期），
--       新学期从零计。逾期按人按学期合计，中心负责人布置的主线任务和正则下达的职责（0646）都算，逾期（overdue）和
--       逾期未完成（missed）都算；岗位职责（助理岗、秘书岗）不算身份，只走免去岗位的议题。
--   二、本学期第一次逾期：与中心负责人面谈一次（0615 的预约，在中心负责人每周可预约时段里排最早的空闲时段），不下调。
--       第二次逾期：身份下调一级，不经联席会议表决；Intern 不再下调，改为办理离开（离开登记送中心负责人审批）。
--       同一学期已下调或已转办理离开的，此后再逾期只面谈，不再下调。
--   三、下调与 set_rank / promote 同一处记：rank_change 一条，依据写「本学期第二次逾期（「A」「B」），按培养路径第二十四条下调一级」，
--       认定人为空即正则按规则办理；改 person.rank，写 person.rank_changed 事件（核对工资职级、网站人员条目照旧联动）。
--       已登记的成果、名义币、实际币和属性一律不动。
--   四、Intern 的离开：走 0591 的离开登记（via = record，送老师审批），批准后由 person_leave 办理；此人已有办理中的离开登记的不另建。
--       审批人为布置人（中心负责人），不是老师时找一位是老师的中心负责人；都没有的，私信维护人员的人在「人员档案」办理。
--   五、总开关 dtask_down_on 默认关。挂在条目记为逾期时写的事件（director_task_item.overdue）上，只看那一刻开关是否打开：
--       打开之前已经逾期的条目不追溯，也不计入次数。每条逾期至多计一次（dtask_late 以条目为主键），记下第几次、怎么办的。
--       计入的逾期不再另由 0615 按条目排面谈（第一次和第三次起由本规则排；第二次办下调）。
--   六、不计：长期不在岗标记的成员、Director、布置人本人。
--   七、长期不在岗标记（person.away_since，中心负责人在人员档案上设、撤，页面标「长期请假」）：标着的人不下达新的条目，
--       已有条目逾期时不计次数、不排面谈。
--   八、研究单元对 Intern 开放（中心负责人 2026-12-17 定，「所有 Intern 都开放」；培养路径第八条：本人的主线稿件不受此限）：
--       unit_apply_min_rank（0374）改为 intern，Intern 与 Assistant 一样可以提出、负责研究单元，同时负责的不超过两个；
--       每日卡片「研究单元申请」一行按同一参数给。
--   九、私信本人和中心负责人（notify_user_link），时间按北京时间。办理出错不影响逾期的登记，私信中心负责人手工办理。
-- 指南：已同步（web/src/guide.tsx「主线任务」一条；docs/manual 的 member、director 两册）

-- ---------- 七、长期不在岗标记 ----------
alter table person add column if not exists away_since date;
create or replace function dtask_away(p_user uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from person where user_id = p_user and status in ('active', 'offroll') and away_since is not null) $$;
revoke execute on function dtask_away(uuid) from public;

-- 中心负责人设、撤；设时记当天（北京时间）
create or replace function set_person_away(p_person uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare pr person;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人标记' using errcode = '42501'; end if;
  select * into pr from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if pr.status not in ('active', 'offroll') then raise exception '只能标记在岗或非编的人员'; end if;
  update person set away_since = case when coalesce(p_on, false) then coalesce(pr.away_since, app_today()) end, updated_at = now() where id = p_person;
end $$;
select expose('set_person_away(uuid, boolean)');

-- ---------- 一、学期 ----------
create or replace function dtask_term(p_at timestamptz) returns text language sql stable as
$$ select council_term((coalesce(p_at, app_now()) at time zone 'Asia/Shanghai')::date) $$;
create or replace function dtask_term_label(p_term text) returns text language sql immutable as
$$ select left(p_term, 4) || ' 年' || case right(p_term, 1) when '秋' then '秋季学期' else '春季学期' end $$;
create or replace function cn_ord(p_n int) returns text language sql immutable as
$$ select case when p_n between 1 and 10 then (array['一','二','三','四','五','六','七','八','九','十'])[p_n] else p_n::text end $$;

-- 岗位职责（0646 的秘书岗等）不算身份
alter table director_task add column if not exists post text check (post in ('assist', 'secretary'));

insert into path_param (key, value) values ('dtask_down_on', 'false') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('dtask_down_on', '任务', '主线任务逾期按学期计（总开关）', 'bool', null, null, false, 'false',
   '打开后，主线任务和职责记为逾期的按人按学期计：第一次与中心负责人面谈，第二次身份下调一级（Intern 改为办理离开），同一学期已下调的此后只面谈；只对打开之后逾期的条目办理，不追溯', 35)
on conflict (key) do nothing;
update rule_param_def set label = '主线任务逾期按学期计（总开关）',
  note = '打开后，主线任务和职责记为逾期的按人按学期计：第一次与中心负责人面谈，第二次身份下调一级（Intern 改为办理离开），同一学期已下调的此后只面谈；只对打开之后逾期的条目办理，不追溯'
where key = 'dtask_down_on';

-- ---------- 五、每条逾期的计数和办理 ----------
create table if not exists dtask_late (
  item_id        uuid primary key references director_task_item(id),
  user_id        uuid not null references app_user(id),
  person_id      uuid not null references person(id),
  term           text not null,
  seq            int,                       -- 本学期第几次（岗位职责另计）
  action         text not null check (action in ('meet', 'down', 'leave', 'post')),
  from_rank      text,
  to_rank        text,
  rank_change_id uuid references rank_change(id),
  hr_exit_id     uuid references hr_exit(id),
  motion_id      uuid references motion(id),
  created_at     timestamptz not null default now()
);
create index if not exists dtask_late_user_term on dtask_late (user_id, term);
select seal('dtask_late');
drop trigger if exists audit on dtask_late;
create trigger audit after insert or update or delete on dtask_late for each row execute function trg_audit();

-- 岗位职责逾期满几次提出免去岗位的议题（每学期至多一次）
insert into path_param (key, value) values ('duty_post_removal_count', '2') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('duty_post_removal_count', '任务', '岗位职责逾期几次提出免去岗位', 'number', 1, 10, true, '2', '秘书岗的职责同一学期逾期满这么多次，正则向联席会议提出免去岗位的议题（不改身份）', 36)
on conflict (key) do nothing;
do $$ declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'motion_ref_kind_check';
  if d is not null and d not like '%post_removal%' then
    execute 'alter table motion drop constraint motion_ref_kind_check';
    execute 'alter table motion add constraint motion_ref_kind_check ' || replace(d, '''assist_removal''::text', '''assist_removal''::text, ''post_removal''::text');
  end if;
end $$;

-- 低一级；Intern 返回空
create or replace function rank_below(p_rank text) returns text language sql immutable as $$
  select (array['intern','assistant','researcher','rising_star','pi','director'])[rank_ord(p_rank) - 1]
$$;

-- 一条逾期：计次数、按次数办理。返回 meet / down / leave / post，不计的返回空
create or replace function dtask_late_take(p_item uuid) returns text language plpgsql security definer set search_path = public as $$
declare it director_task_item; tk director_task; pr person; tm text; k int; titles text; done_down boolean; nr text; rid uuid; xid uuid; ap uuid; own uuid;
  basis text; at_ text; heads uuid[]; h uuid; nm text; act text; mid uuid; boss uuid; lim int := greatest(1, d_param_num('duty_post_removal_count', 2)::int);
begin
  if not d_param_bool('dtask_down_on', false) then return null; end if;
  select * into it from director_task_item where id = p_item;
  if not found or it.status not in ('overdue', 'missed') then return null; end if;
  if exists (select 1 from dtask_late where item_id = p_item) then return null; end if;
  select * into tk from director_task where id = it.task_id;
  if tk.assigner_id is not null and tk.assigner_id = it.user_id then return null; end if;
  select * into pr from person where user_id = it.user_id and status in ('active', 'offroll') order by updated_at desc nulls last limit 1 for update;
  if not found or pr.rank = 'director' or pr.away_since is not null then return null; end if;
  tm := dtask_term(it.overdue_at);
  nm := coalesce(pr.name, (select name from app_user where id = it.user_id));
  at_ := to_char(coalesce(it.overdue_at, app_now()) at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI');
  select id into boss from app_user where active and role = 'director' and id <> it.user_id order by created_at limit 1;
  heads := case when tk.assigner_id is not null then array[tk.assigner_id] when boss is not null then array[boss] else '{}'::uuid[] end;

  -- 岗位职责：不算身份；同一学期满 duty_post_removal_count 次，提出免去岗位的议题
  if tk.post is not null then
    k := 1 + (select count(*) from dtask_late l join director_task_item i on i.id = l.item_id join director_task t on t.id = i.task_id
              where l.user_id = it.user_id and l.term = tm and l.action = 'post' and t.post = tk.post);
    if k >= lim and boss is not null and not exists (select 1 from motion where ref_kind = 'post_removal' and ref_id = it.user_id and ref_code = tm || ':' || tk.post) then
      select string_agg('「' || t.title || '」' || to_char(i.overdue_at at time zone 'Asia/Shanghai', 'MM-DD'), '、' order by i.overdue_at) into titles
      from director_task_item i join director_task t on t.id = i.task_id
      where t.post = tk.post and (i.id = p_item or i.id in (select l.item_id from dtask_late l where l.user_id = it.user_id and l.term = tm and l.action = 'post'));
      mid := motion_auto('post_removal', it.user_id, null, 'personnel', format('建议免去 %s 的%s', nm, case tk.post when 'secretary' then '秘书岗' else '助理岗' end),
        format(E'%s 担任%s，%s本学期（%s）岗位职责逾期 %s 次：%s。\n依据联席会议第 16 号决议，岗位职责逾期由正则提出免去岗位的议题，不改变身份。不记名表决，过半数同意通过；本人回避表决，可以到会申辩。表决通过、否决期满后，由中心负责人决定。',
          nm, case tk.post when 'secretary' then '秘书岗' else '助理岗' end, '', dtask_term_label(tm), k, titles),
        boss, array[it.user_id], tm || ':' || tk.post);
    end if;
    insert into dtask_late (item_id, user_id, person_id, term, seq, action, motion_id) values (p_item, it.user_id, pr.id, tm, k, 'post', mid);
    perform notify_user_link(it.user_id, format('岗位职责逾期通知：您的岗位职责「%s」已于 %s（北京时间）逾期，为本学期第%s次。岗位职责不计入身份；同一学期逾期满 %s 次的，正则向联席会议提出免去岗位的议题%s。',
      tk.title, at_, cn_ord(k), lim, case when mid is not null then '，本次已提出' else '' end), '#/tasks/main', '查看');
    return 'post';
  end if;

  k := 1 + (select count(*) from dtask_late where user_id = it.user_id and term = tm and action <> 'post');
  done_down := exists (select 1 from dtask_late where user_id = it.user_id and term = tm and action in ('down', 'leave'));
  if k < 2 or done_down then
    -- 第一次；或本学期已下调、已转办理离开：只面谈
    insert into dtask_late (item_id, user_id, person_id, term, seq, action) values (p_item, it.user_id, pr.id, tm, k, 'meet');
    if tk.assigner_id is null and boss is not null then update director_task set assigner_id = boss where id = tk.id; end if;
    perform dmeet_book(p_item);
    perform notify_user_link(it.user_id, format('主线任务逾期通知：您的%s「%s」已于 %s（北京时间）逾期，为本学期（%s）第%s次逾期。按培养路径第二十四条，安排与中心负责人面谈一次，时间另行通知。%s',
      case when tk.code like 'duty\_%' then '职责' else '主线任务' end, tk.title, at_, dtask_term_label(tm), cn_ord(k),
      case when done_down then '本学期已下调过一次，此后逾期只安排面谈。' else '本学期再逾期一次，身份将下调一级。' end), '#/tasks/main', '查看主线任务');
    return 'meet';
  end if;

  -- 第二次：下调一级或办理离开
  select string_agg('「' || t.title || '」', '、' order by i.overdue_at) into titles
  from director_task_item i join director_task t on t.id = i.task_id
  where i.id = p_item or i.id in (select l.item_id from dtask_late l where l.user_id = it.user_id and l.term = tm and l.action <> 'post');
  if pr.rank <> 'intern' then
    nr := rank_below(pr.rank);
    basis := left(format('本学期第%s次逾期（%s），按培养路径第二十四条下调一级', cn_ord(k), titles), 300);
    insert into rank_change (person_id, from_rank, to_rank, basis, decided_by) values (pr.id, pr.rank, nr, basis, null) returning id into rid;
    update person set rank = nr, updated_at = now() where id = pr.id;
    perform emit_event('person', pr.id, 'rank_changed', pr.rank, nr, jsonb_build_object('rank_change_id', rid, 'basis', basis, 'dtask_item', p_item));
    insert into dtask_late (item_id, user_id, person_id, term, seq, action, from_rank, to_rank, rank_change_id) values (p_item, it.user_id, pr.id, tm, k, 'down', pr.rank, nr, rid);
    perform notify_user_link(it.user_id, format('身份调整通知：您的「%s」已于 %s（北京时间）逾期，为本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，您的身份由 %s 下调一级为 %s，即日生效。已登记的成果、名义币、实际币和属性均不受影响。本学期此后再逾期只安排面谈。',
      tk.title, at_, dtask_term_label(tm), cn_ord(k), titles, rank_label(pr.rank), rank_label(nr)), '#/tasks/main', '查看主线任务');
    foreach h in array heads loop
      perform notify_user_link(h, format('身份调整通知：%s 本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，其身份已由 %s 下调一级为 %s，已记入身份变化。',
        nm, dtask_term_label(tm), cn_ord(k), titles, rank_label(pr.rank), rank_label(nr)), '#/tasks/main', '查看主线任务');
    end loop;
    return 'down';
  end if;

  -- Intern：办理离开，走人员档案改为已离开的离开登记（0591），送老师审批
  select id into xid from hr_exit where person_id = pr.id and state in ('draft', 'pending', 'approved') order by created_at desc limit 1;
  if xid is null then
    select u into ap from unnest(heads) u where hr_teacher(u) and u <> it.user_id limit 1;
    if ap is null then
      select id into ap from app_user where active and role = 'director' and id <> it.user_id and hr_teacher(id) order by created_at limit 1;
    end if;
    if ap is not null then
      select u.id into own from app_user u where u.active and u.id <> ap and u.id <> it.user_id and user_perm(u.id, 'people.manage')
        order by (u.id = hr_default_handler('people.manage')) desc, u.created_at, u.id limit 1;
      own := coalesce(own, ap);
      insert into hr_exit (person_id, owner_id, approver_id, kind, effective_on, public_note, state, via)
      values (pr.id, own, ap, 'other', app_today(), left(format('本学期第%s次逾期（%s），按培养路径第二十四条办理离开', cn_ord(k), titles), 300), 'pending', 'record')
      returning id into xid;
      insert into hr_approval (object_kind, object_id, stage, approver_id, requested_by, snapshot)
      select 'exit', xid, 'exit', ap, own, to_jsonb(x) from hr_exit x where x.id = xid;
      perform hr_task(ap, 'exit', xid, '老师审批离职登记');
      perform emit_event('hr_exit', xid, 'submitted', null, 'pending', jsonb_build_object('person_id', pr.id, 'via', 'record', 'dtask_item', p_item));
      perform notify_user_link(own, format('离开登记通知：%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，Intern 不再下调身份，改为办理离开；离开登记已由正则送审批，批准后办理离开、指定交接事项的接手人。',
        nm, dtask_term_label(tm), cn_ord(k), titles), '#/hr/exit?case=' || xid, '查看离开登记');
    else
      perform notify_perm('people.manage', format('离开办理通知：%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，Intern 不再下调身份，改为办理离开。正则未找到可审批的老师，请在「人员档案」办理离开。',
        nm, dtask_term_label(tm), cn_ord(k), titles));
    end if;
  end if;
  insert into dtask_late (item_id, user_id, person_id, term, seq, action, from_rank, hr_exit_id) values (p_item, it.user_id, pr.id, tm, k, 'leave', 'intern', xid);
  perform notify_user_link(it.user_id, format('离开办理通知：您的「%s」已于 %s（北京时间）逾期，为本学期（%s）第%s次逾期（%s）。您的身份为 Intern（RI），按培养路径第二十四条不再下调，改为办理离开。离开登记经审批后办理；已登记的成果、属性照旧保留。',
    tk.title, at_, dtask_term_label(tm), cn_ord(k), titles), '#/tasks/main', '查看主线任务');
  foreach h in array heads loop
    perform notify_user_link(h, format('离开办理通知：%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，Intern 不再下调身份，改为办理离开%s。',
      nm, dtask_term_label(tm), cn_ord(k), titles, case when xid is null then '，正则未找到可审批的老师，已请维护人员的人在「人员档案」办理'
                              when exists (select 1 from hr_exit where id = xid and approver_id = h and state = 'pending') then '，离开登记已送您审批（「人事 › 离职登记」）'
                              else '，离开登记已在办理' end),
      case when xid is null then '#/tasks/main' else '#/hr/exit?case=' || xid end, '查看');
  end loop;
  return 'leave';
end $$;
revoke execute on function dtask_late_take(uuid) from public;

-- 条目记为逾期时（director_task_tick 写的 director_task_item.overdue 事件）办理。出错不影响逾期的登记，私信中心负责人手工办理
create or replace function dtask_late_on_overdue(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare tl text; who uuid; msg text;
begin
  if e.to_state not in ('overdue', 'missed') or e.obj_id is null or not d_param_bool('dtask_down_on', false) then return; end if;
  begin
    perform dtask_late_take(e.obj_id);
  exception when others then
    msg := sqlerrm;
    select t.title into tl from director_task_item i join director_task t on t.id = i.task_id where i.id = e.obj_id;
    for who in select id from app_user where active and role = 'director' loop
      perform notify_user_link(who, format('「%s」有条目逾期，按培养路径第二十四条的办理未能自动完成（%s）。请在「成长主线」手工办理。', coalesce(tl, '—'), left(msg, 200)), '#/tasks/main', '查看主线任务');
    end loop;
  end;
end $$;
revoke execute on function dtask_late_on_overdue(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('director_task_item', 'overdue', 'dtask_late_on_overdue', '主线任务、职责逾期：按学期计次，第一次面谈、第二次下调一级（Intern 办理离开）；岗位职责满次数提出免去岗位（0645，开关 dtask_down_on）')
on conflict (obj_kind, event, handler) do nothing;

-- 本学期计入的次数（不含岗位职责）
create or replace function dtask_term_count(p_user uuid) returns int language sql stable security definer set search_path = public as
$$ select count(*)::int from dtask_late where user_id = p_user and term = dtask_term(app_now()) and action <> 'post' $$;
revoke execute on function dtask_term_count(uuid) from public;
grant execute on function dtask_term_count(uuid) to app_api;

-- 页面：本人本学期的次数（本人、中心负责人看得到）
create or replace view api.dtask_term as
  select u.id as user_id, dtask_term(app_now()) as term, dtask_term_label(dtask_term(app_now())) as term_label,
         dtask_term_count(u.id) as n,
         exists (select 1 from dtask_late l where l.user_id = u.id and l.term = dtask_term(app_now()) and l.action in ('down', 'leave')) as downed,
         d_param_bool('dtask_down_on', false) as on
  from app_user u
  where app_uid() is not null and u.active and (u.id = app_uid() or app_role() = 'director');
grant select on api.dtask_term to app_api;
create or replace view api.person as
  select p.id, p.name, p.no, p.kind, p.status, p.joined_on, p.left_on, p.edu, p.school, p.direction, p.mentor, p.note,
         p.user_id, u.name as account_name, u.active as account_active, (p.feishu_union_id is not null) as has_feishu,
         exists (select 1 from staff_assignment s where s.person_id = p.id) as has_pay, p.updated_at,
         p.ignore_note, p.ignored_at, (select name from app_user where id = p.ignored_by) as ignored_by_name,
         (select coalesce(jsonb_agg(jsonb_build_object('id', pj.id, 'code', pj.code, 'name', pj.name, 'layer', pj.layer, 'joined_on', m.joined_on) order by pj.code), '[]'::jsonb)
            from project_member m join project pj on pj.id = m.project_id where m.person_id = p.id and m.left_on is null) as units,
         (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'project_id', pj.id, 'code', pj.code, 'name', pj.name, 'end_on', t.end_on) order by t.end_on), '[]'::jsonb)
            from trial t join project pj on pj.id = t.project_id where t.person_id = p.id and t.status = 'running') as trials,
         (select coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.seq), '[]'::jsonb)
            from seminar_organizer o join seminar s on s.code = o.seminar where o.person_id = p.id) as organizes,
         p.away_since, case when p.user_id is not null then dtask_term_count(p.user_id) end as term_late
  from person p left join app_user u on u.id = p.user_id
  where has_perm('read.people');
grant select on api.person to app_api;

-- 0615 的排面谈：标着长期不在岗的不排；已按学期计入的（dtask_late）由本规则办，不再另排
create or replace function dmeet_pending() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; r record;
begin
  if not d_param_bool('dmeet_on', false) then return 0; end if;
  for r in select i.id from director_task_item i join director_task t on t.id = i.task_id
           where i.status in ('overdue', 'missed') and t.overdue = 'meet' and i.overdue_at >= app_now() - make_interval(days => dmeet_window_days())
             and not dtask_away(i.user_id) and not exists (select 1 from dtask_late l where l.item_id = i.id)
             and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled') order by i.overdue_at loop
    if dmeet_book(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function dmeet_pending() from public;

create or replace view todo_src_w_dmeet as
  select u.uid as user_id, 'w_dmeet'::text as kind, 'dmeet'::text as obj_kind, m.id as obj_id,
         format('面谈：%s（北京时间）%s，主线任务「%s」逾期跟进', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
                case when u.uid = m.host_id then '与' || g.name else '与' || h.name end, coalesce(t.title, '—')) as title,
         '#/tasks/meet'::text as link, m.created_at as since, (m.starts_at at time zone 'Asia/Shanghai')::date as due
  from dmeet m join app_user h on h.id = m.host_id join app_user g on g.id = m.guest_id
  left join director_task_item i on i.id = m.item_id left join director_task t on t.id = i.task_id
  cross join lateral (values (m.host_id), (m.guest_id)) u(uid)
  where m.status = 'booked' and m.starts_at + make_interval(mins => m.minutes) > now()
  union all
  select t.assigner_id, 'w_dmeet_slot', 'director_task', t.id,
         format('主线任务「%s」有 %s 人逾期待安排面谈，没有空闲的可预约时段：请添加时段', t.title, count(*)), '#/tasks/meet', min(i.overdue_at), null::date
  from director_task_item i join director_task t on t.id = i.task_id
  where d_param_bool('dmeet_on', false) and i.status in ('overdue', 'missed') and t.overdue = 'meet' and t.assigner_id is not null
    and i.overdue_at >= now() - make_interval(days => dmeet_window_days())
    and not dtask_away(i.user_id) and not exists (select 1 from dtask_late l where l.item_id = i.id)
    and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled')
  group by t.assigner_id, t.id, t.title;
select rebuild_my_todo();

-- ---------- 八、研究单元对 Intern 开放 ----------
insert into path_param (key, value) values ('unit_apply_min_rank', '"intern"') on conflict (key) do update set value = excluded.value;

-- 0374 的 propose_unit：同时负责不超过两个的上限 Intern 与 Assistant 同样适用（其余不变）
create or replace function public.propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := btrim(coalesce(p_name, '')); r text := nullif(btrim(coalesce(p_note, '')), ''); par project; old project; c text; i int; uid uuid; ids uuid[] := '{}';
begin
  if app_role() is distinct from 'director' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then
    if p_id is null and not user_rank_at_least(app_uid(), coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')) then raise exception '研究单元由 % 及以上身份提出和负责', initcap(coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')); end if;
    if p_id is null and user_rank(app_uid()) in ('intern', 'assistant') and (select count(*) from project where owner_id = app_uid() and layer = 'paper' and active) >= 2 then raise exception '% 同时负责的研究单元不超过两个', rank_label(user_rank(app_uid())); end if;
  end if;
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if n = '' then raise exception '请填写研究单元名称'; end if;
  if length(n) > 60 then raise exception '研究单元名称不得超过 60 个字'; end if;
  if r is null then raise exception '请填写说明：研究内容，以及拟使用的经费和资源'; end if;
  if length(r) > 1000 then raise exception '说明不得超过 1000 个字'; end if;
  if (p_meeting_on is null) <> (p_minutes_on is null) then raise exception '联席会议通过的日期和纪要发出的日期须一起填写；都不填的，提交后由正则列入联席会议议程'; end if;
  
  if p_minutes_on < p_meeting_on then raise exception '纪要发出日期不得早于会议日期'; end if;
  select * into par from project where id = p_parent;
  if not found or par.layer <> 'big' then raise exception '所挂课题不存在'; end if;
  if par.kind = 'public' then raise exception '中心公共开支之下不设研究单元'; end if;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用，研究单元须挂在已立项的课题之下'; end if;
  if nullif(btrim(coalesce(p_members, '')), '') is not null then
    begin
      ids := string_to_array(replace(p_members, ' ', ''), ',')::uuid[];
    exception when others then raise exception '成员名单格式有误';
    end;
  end if;
  if exists (select 1 from unnest(ids) x where not exists (select 1 from app_user u where u.id = x and u.active)) then raise exception '拟加入的成员中有人不存在或已停用'; end if;
  if exists (select 1 from project where parent_id = p_parent and name = n and active and id is distinct from p_id) then raise exception '该课题下已有同名研究单元「%」', n; end if;
  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception '% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程', p_meeting_on;
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('project_code:' || par.code));
    select coalesce(max(substring(code from '-(\d+)$')::int), 0) + 1 into i from project where parent_id = p_parent and code ~ ('^' || regexp_replace(par.code, '([^A-Za-z0-9])', '\\\1', 'g') || '-\d+$');
    loop
      c := par.code || '-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from project where code = c);
      i := i + 1;
    end loop;
    insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, apply_note, meeting_on, minutes_on, applied_at)
    values (c, n, par.kind, app_uid(), true, 'paper', p_parent, true, r, p_meeting_on, p_minutes_on, now()) returning id into uid;
  else
    select * into old from project where id = p_id for update;
    if not found or old.layer <> 'paper' or not old.proposed or old.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
    if old.owner_id is distinct from app_uid() then raise exception '仅申请人可修改申请' using errcode = '42501'; end if;
    if old.parent_id <> p_parent then raise exception '所挂课题不得修改，请撤回后重新申请'; end if;
    update project set name = n, apply_note = r, meeting_on = p_meeting_on, minutes_on = p_minutes_on, applied_at = now(), return_note = null, checked_by = null, checked_at = null, parent_ok_by = null, parent_ok_at = null where id = p_id;
    delete from project_member where project_id = p_id;
    uid := p_id;
  end if;
  insert into project_member (project_id, user_id, joined_on, added_by)
  select uid, s.x, app_today(), app_uid() from (select distinct x from unnest(ids) x) s where s.x <> app_uid();
  if has_perm('budget.project', p_parent) then
    update project set parent_ok_by = app_uid(), parent_ok_at = now() where id = uid;
    perform notify_user(u.id, format('研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，联席会议 %s 通过', (select name from app_user where id = app_uid()), n, par.name, case when p_meeting_on is null then '待联席会议表决' else '联席会议 ' || p_meeting_on || ' 通过' end))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  else
    perform notify_user_act(jsonb_build_object('kind', 'unit_consent', 'unit', uid), par.owner_id, format('研究单元申请待同意：%s 申请在课题「%s」之下成立「%s」，使用该课题的预算。请在研究目录「研究单元申请」一栏同意或退回', (select name from app_user where id = app_uid()), par.name, n));
  end if;
  perform emit_event('unit', uid, case when p_id is null then 'applied' else 'reapplied' end, null, 'applying', jsonb_build_object('topic', p_parent));
  perform unit_motion_sync(uid);
  return uid;
end $function$
;

-- 0342 的 daily_card_json：「研究单元申请」一行按 unit_apply_min_rank 给（其余不变）
create or replace function daily_card_json(p_user uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u app_user; per date := token_period(p_day); units uuid[]; sections jsonb := '[]'; items text[]; q query; qp project; s snapshot; sp project;
  daily_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'daily'); review_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'review_note');
  r record; n int; reg date; earned numeric; left_days int;
begin
  select * into u from app_user where id = p_user;
  if not found then return null; end if;
  select coalesce(array_agg(p.id), '{}') into units from project p where p.layer = 'paper' and p.active and not p.proposed
    and (p.owner_id = p_user or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p_user and m.left_on is null));
  -- 一、当日三项
  items := '{}';
  if cardinality(units) > 0 then
    items := items || format('修订稿件：%s（日常登记，记 %s 名义币）', case when exists (select 1 from daily_rev where user_id = p_user and day = p_day) then '已登记' else '还没登记' end, daily_amt);
  end if;
  select * into q from query where id = today_pick_query(p_user, p_day);
  if found then
    select * into qp from project where id = q.project_id;
    items := items || format('推进质疑：%s · %s「%s」：%s（回应后按队伍分 16 名义币）', qp.name, axis_label(q.axis), left(q.body, 30),
      case when exists (select 1 from daily_rev where user_id = p_user and day = p_day and query_id = q.id) then '今天已推进' else '今天还没推进' end);
  end if;
  select * into s from snapshot where id = today_pick_snapshot(p_user, p_day);
  if found then
    select * into sp from project where id = s.project_id;
    items := items || format('审阅阶段稿：%s 第 %s 次阶段稿：%s（写点评，记 %s 名义币）', sp.name, s.seq,
      case when exists (select 1 from review_note where author_id = p_user and day = p_day) then '已提交意见' else '还没提交意见' end, review_amt);
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '当日三项', 'items', to_jsonb(items))); end if;
  -- 二、今天的会：讲座、研讨会人人可去；联席会议给有表决权的、中心负责人和中心助理
  items := '{}';
  for r in select m.* from meeting_session m where m.held_on = p_day and m.status in ('scheduled','open')
             and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))
             and (m.kind <> 'finance' or finmeet_member(p_user))
           order by m.starts_at nulls last loop
    items := items || concat_ws(' · ', coalesce(to_char(r.starts_at at time zone 'Asia/Shanghai', 'HH24:MI'), '时间未定'), session_short(r.kind, r.seminar) || coalesce('：' || r.theme, ''),
      case when session_meet_url(r.id) is not null then '会议链接 ' || session_meet_url(r.id) end,
      case when r.zoom_id is not null then 'Zoom 会议号 ' || r.zoom_id || coalesce('，密码 ' || r.zoom_pwd, '') end);
  end loop;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '今天的会（签到在会上）', 'items', to_jsonb(items))); end if;
  -- 三、48 小时内截止的
  items := '{}';
  for r in select m.* from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' order by m.cfp_until loop
    items := items || format('%s的报告申请 %s 截止（北京时间）%s', session_name(r.kind, r.seminar), bj_at(r.cfp_until), case when apply_done(p_user, r.id) then '，本人已提交' else '' end);
  end loop;
  if cardinality(units) > 0 and per + 13 <= p_day + 1
     and exists (select 1 from unnest(units) x where not exists (select 1 from snapshot sn where sn.project_id = x and sn.period_start = per)) then
    items := items || format('本回合阶段稿 %s截止：所在研究单元还有没交的', bj_day(per + 13));
  end if;
  -- 登记日：每期第一天；今天起两天内（48 小时内开始）的
  reg := (select min(x) from generate_series(p_day, p_day + 2, interval '1 day') g(t), lateral (select g.t::date as x) y where token_period(x) = x);
  if reg is not null then
    if exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = reg)) then
      items := items || format('双周表登记日 %s：只在这一天登记，不补登', bj_day(reg));
    end if;
    if user_rank_at_least(p_user, coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')) then items := items || format('研究单元申请 %s：只在这一天办理', bj_day(reg)); end if;
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '48 小时内截止', 'items', to_jsonb(items))); end if;
  -- 四、待我办理：与首页同一来源（my_todo_all），按类计数（0342）
  items := todo_daily_items(p_user);
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '待我办理', 'items', to_jsonb(items))); end if;
  -- 五、一行账
  select coalesce(sum(a.amount), 0) into earned from coin_task_award a where a.user_id = p_user and (a.created_at at time zone 'Asia/Shanghai')::date = p_day - 1;
  left_days := per + 13 - p_day + 1;
  return jsonb_build_object('title', '今日 · ' || bj_day(p_day), 'tone', 'fyi', 'tag', '每日',
    'fields', jsonb_build_array(jsonb_build_array('昨天得名义币', trim_scale(earned)::text), jsonb_build_array('本回合还剩', left_days || ' 天')),
    'sections', sections,
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的待办', 'url', '#/', 'primary', true))
      -- 48 小时内截止、本人还没提交报告申请的那一场：直达提交（0275）
      || coalesce((select jsonb_agg(jsonb_build_object('text', '提交报告申请', 'url', apply_url(m.id))) from (
           select m.id from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' and apply_eligible(p_user) and not apply_done(p_user, m.id)
           order by m.cfp_until limit 1) m), '[]'::jsonb));
end $function$;
