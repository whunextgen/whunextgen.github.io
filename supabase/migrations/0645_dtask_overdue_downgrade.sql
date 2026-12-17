-- 0645 主线任务逾期下调身份一级（中心负责人 2026-12-17 定；培养路径第二十四条）
--   一、成员的主线任务（0614 director_task_item）记为逾期（status = 'overdue'）的那一刻，本人身份下调一级，不经联席会议表决：
--       Director > PI > Rising Star > Researcher > Assistant > Intern。已登记的成果、名义币、实际币和属性一律不动。
--   二、Intern 不再下调，改为办理离开：走 0591 的离开登记（via = record，送老师审批），批准后由 person_leave 办理，
--       与人员档案改为已离开同一道审批、同一个函数；此人已有办理中的离开登记的不另建。审批人为布置人（中心负责人），
--       布置人不是老师时找一位是老师的中心负责人；都没有的，私信维护人员的人和中心负责人，请其在「人员档案」办理离开。
--   三、身份变动与 set_rank / promote 同一处记：rank_change 一条（依据写「主线任务「X」逾期，按培养路径第二十四条下调一级」，
--       认定人为空即正则按规则办理），改 person.rank，写 person.rank_changed 事件（核对工资职级、网站人员条目等照旧联动）。
--   四、每条逾期条目至多办一次（dtask_down 以条目为主键），记下由哪一条引起、从哪一级到哪一级或办理离开。
--   五、总开关 dtask_down_on 默认关。挂在条目记为逾期时写的事件（director_task_item.overdue）上，只看那一刻开关是否打开：
--       打开之前已经逾期的条目不追溯；逾期未完成（missed，不补登的按期任务）不在此列。0615 的逾期面谈照旧另排。
--   六、私信本人和布置人（notify_user_link），时间按北京时间。办理出错不影响逾期的登记，私信中心负责人手工办理。
--   七、长期不在岗标记（person.away_since，中心负责人在人员档案上设、撤）：标着的人不下达新的主线任务条目，
--       已有条目逾期时不下调身份、不排 0615 的面谈。撤掉标记后照常（撤之前已逾期的不追溯）。
--   八、毕业论文研究单元的两项（thesis_unit、thesis_biweekly）不下给 Intern（提出研究单元须 Assistant 及以上）；
--       在办的条目本人是 Intern 的视为不再成立、撤销；成为 Assistant 后任务仍在截止之前的另下一条。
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

insert into path_param (key, value) values ('dtask_down_on', 'false') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('dtask_down_on', '任务', '主线任务逾期下调身份（总开关）', 'bool', null, null, false, 'false',
   '打开后，主线任务记为逾期的，本人身份下调一级（Intern 改为办理离开，离开登记送审批），记入身份变化并私信本人和布置人；只对打开之后逾期的条目办理，不追溯', 35)
on conflict (key) do nothing;

create table if not exists dtask_down (
  item_id        uuid primary key references director_task_item(id),
  person_id      uuid not null references person(id),
  user_id        uuid not null references app_user(id),
  action         text not null check (action in ('down', 'leave')),
  from_rank      text not null,
  to_rank        text,
  rank_change_id uuid references rank_change(id),
  hr_exit_id     uuid references hr_exit(id),
  created_at     timestamptz not null default now()
);
create index if not exists dtask_down_person on dtask_down (person_id, created_at desc);
select seal('dtask_down');
drop trigger if exists audit on dtask_down;
create trigger audit after insert or update or delete on dtask_down for each row execute function trg_audit();

-- 低一级；Intern 返回空
create or replace function rank_below(p_rank text) returns text language sql immutable as $$
  select (array['intern','assistant','researcher','rising_star','pi','director'])[rank_ord(p_rank) - 1]
$$;

-- 办理一条逾期条目。返回 down / leave，未办理返回空
create or replace function dtask_downgrade(p_item uuid) returns text language plpgsql security definer set search_path = public as $$
declare it director_task_item; tk director_task; pr person; nr text; rid uuid; xid uuid; ap uuid; own uuid; basis text; at_ text; heads uuid[]; h uuid; nm text;
begin
  if not d_param_bool('dtask_down_on', false) then return null; end if;
  select * into it from director_task_item where id = p_item;
  if not found or it.status <> 'overdue' then return null; end if;
  if exists (select 1 from dtask_down where item_id = p_item) then return null; end if;
  select * into tk from director_task where id = it.task_id;
  if tk.assigner_id is not null and tk.assigner_id = it.user_id then return null; end if;
  select * into pr from person where user_id = it.user_id and status in ('active', 'offroll') order by updated_at desc nulls last limit 1 for update;
  if not found or pr.rank = 'director' or pr.away_since is not null then return null; end if;
  nm := coalesce(pr.name, (select name from app_user where id = it.user_id));
  at_ := to_char(coalesce(it.overdue_at, app_now()) at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI');
  heads := case when tk.assigner_id is not null then array[tk.assigner_id]
                else array(select id from app_user where active and role = 'director' and id <> it.user_id order by created_at) end;

  if pr.rank <> 'intern' then
    -- 下调一级：与 set_rank / promote 同样记 rank_change、改档案、写事件
    nr := rank_below(pr.rank);
    basis := left(format('主线任务「%s」逾期，按培养路径第二十四条下调一级', tk.title), 300);
    insert into rank_change (person_id, from_rank, to_rank, basis, decided_by) values (pr.id, pr.rank, nr, basis, null) returning id into rid;
    update person set rank = nr, updated_at = now() where id = pr.id;
    perform emit_event('person', pr.id, 'rank_changed', pr.rank, nr, jsonb_build_object('rank_change_id', rid, 'basis', basis, 'dtask_item', p_item));
    insert into dtask_down (item_id, person_id, user_id, action, from_rank, to_rank, rank_change_id) values (p_item, pr.id, it.user_id, 'down', pr.rank, nr, rid);
    perform notify_user_link(it.user_id, format('身份调整通知：您的主线任务「%s」已于 %s（北京时间）逾期。按培养路径第二十四条，您的身份由 %s 下调一级为 %s，即日生效。已登记的成果、名义币、实际币和属性均不受影响。',
      tk.title, at_, rank_label(pr.rank), rank_label(nr)), '#/tasks/main', '查看主线任务');
    foreach h in array heads loop
      perform notify_user_link(h, format('身份调整通知：%s 的主线任务「%s」已于 %s（北京时间）逾期。按培养路径第二十四条，其身份已由 %s 下调一级为 %s，已记入身份变化。',
        nm, tk.title, at_, rank_label(pr.rank), rank_label(nr)), '#/tasks/main', '查看主线任务');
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
      values (pr.id, own, ap, 'other', app_today(), left(format('主线任务「%s」逾期，按培养路径第二十四条办理离开', tk.title), 300), 'pending', 'record')
      returning id into xid;
      insert into hr_approval (object_kind, object_id, stage, approver_id, requested_by, snapshot)
      select 'exit', xid, 'exit', ap, own, to_jsonb(x) from hr_exit x where x.id = xid;
      perform hr_task(ap, 'exit', xid, '老师审批离职登记');
      perform emit_event('hr_exit', xid, 'submitted', null, 'pending', jsonb_build_object('person_id', pr.id, 'via', 'record', 'dtask_item', p_item));
      perform notify_user_link(own, format('离开登记通知：%s（Intern）的主线任务「%s」已于 %s（北京时间）逾期。按培养路径第二十四条，Intern 不再下调身份，改为办理离开；离开登记已由正则送审批，批准后办理离开、指定交接事项的接手人。',
        nm, tk.title, at_), '#/hr/exit?case=' || xid, '查看离开登记');
    else
      perform notify_perm('people.manage', format('离开办理通知：%s（Intern）的主线任务「%s」已于 %s（北京时间）逾期。按培养路径第二十四条，Intern 不再下调身份，改为办理离开。正则未找到可审批的老师，请在「人员档案」办理离开。',
        nm, tk.title, at_));
    end if;
  end if;
  insert into dtask_down (item_id, person_id, user_id, action, from_rank, to_rank, hr_exit_id) values (p_item, pr.id, it.user_id, 'leave', 'intern', null, xid);
  perform notify_user_link(it.user_id, format('离开办理通知：您的主线任务「%s」已于 %s（北京时间）逾期。您的身份为 Intern（RI），按培养路径第二十四条不再下调，改为办理离开。离开登记经审批后办理；已登记的成果、属性照旧保留。',
    tk.title, at_), '#/tasks/main', '查看主线任务');
  foreach h in array heads loop
    perform notify_user_link(h, format('离开办理通知：%s（Intern）的主线任务「%s」已于 %s（北京时间）逾期。按培养路径第二十四条，Intern 不再下调身份，改为办理离开%s。',
      nm, tk.title, at_, case when xid is null then '，正则未找到可审批的老师，已请维护人员的人在「人员档案」办理'
                              when exists (select 1 from hr_exit where id = xid and approver_id = h and state = 'pending') then '，离开登记已送您审批（「人事 › 离职登记」）'
                              else '，离开登记已在办理' end),
      case when xid is null then '#/tasks/main' else '#/hr/exit?case=' || xid end, '查看');
  end loop;
  return 'leave';
end $$;
revoke execute on function dtask_downgrade(uuid) from public;

-- 条目记为逾期时（0614 director_task_tick 写的 director_task_item.overdue 事件）办理。出错不影响逾期的登记，私信中心负责人手工办理
create or replace function dtask_down_on_overdue(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare tl text; who uuid; msg text;
begin
  if e.to_state is distinct from 'overdue' or e.obj_id is null or not d_param_bool('dtask_down_on', false) then return; end if;
  begin
    perform dtask_downgrade(e.obj_id);
  exception when others then
    msg := sqlerrm;
    select t.title into tl from director_task_item i join director_task t on t.id = i.task_id where i.id = e.obj_id;
    for who in select id from app_user where active and role = 'director' loop
      perform notify_user_link(who, format('主线任务「%s」有条目逾期，按培养路径第二十四条下调身份未能自动办理（%s）。请在「成长主线」手工办理。', coalesce(tl, '—'), left(msg, 200)), '#/tasks/main', '查看主线任务');
    end loop;
  end;
end $$;
revoke execute on function dtask_down_on_overdue(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('director_task_item', 'overdue', 'dtask_down_on_overdue', '主线任务逾期：身份下调一级，Intern 办理离开（0645，开关 dtask_down_on）')
on conflict (obj_kind, event, handler) do nothing;

-- 页面：任务加开关一列，条目加办理结果三列（只在末尾加）
create or replace view api.director_task as
  select t.id, t.code, t.title, t.detail, t.assigner_id, a.name as assigner_name, t.kinds, t.cond, dtask_recur(t.cond) as recur, dtask_cond_label(t.cond) as cond_label,
         t.starts_on, t.due_at, t.coin_code, coin_rule_amt(t.coin_code, 0) as coins, t.overdue, t.active, d_param_bool('director_task_on', false) as switch_on,
         (select count(*)::int from director_task_item i where i.task_id = t.id) as n_items,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status = 'done') as n_done,
         (select count(*)::int from director_task_item i where i.task_id = t.id and i.status in ('overdue', 'missed')) as n_late,
         d_param_bool('dtask_down_on', false) as down_on
  from director_task t left join app_user a on a.id = t.assigner_id
  where app_uid() is not null and (t.active or app_role() = 'director');
create or replace view api.director_task_item as
  select i.id, i.task_id, t.title, t.cond, i.user_id, u.name as user_name, u.kind as user_kind, i.project_id, p.name as project_name, i.period_start, i.due_at,
         case when i.status in ('open', 'overdue') and dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start) is not null then 'done' else i.status end as status,
         coalesce(i.done_at, case when i.status in ('open', 'overdue') then dtask_done_at(t.cond, i.user_id, i.project_id, i.period_start) end) as done_at,
         i.overdue_at, i.coins, i.issued_at,
         dd.action as down_action, dd.from_rank as down_from, dd.to_rank as down_to
  from director_task_item i join director_task t on t.id = i.task_id join app_user u on u.id = i.user_id left join project p on p.id = i.project_id
  left join dtask_down dd on dd.item_id = i.id
  where app_uid() is not null and (i.user_id = app_uid() or app_role() = 'director');
grant select on api.director_task, api.director_task_item to app_api;

-- 人员档案页：末尾加 away_since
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
         p.away_since
  from person p left join app_user u on u.id = p.user_id
  where has_perm('read.people');
grant select on api.person to app_api;

-- 0615 的排面谈：标着长期不在岗的不排
create or replace function dmeet_pending() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; r record;
begin
  if not d_param_bool('dmeet_on', false) then return 0; end if;
  for r in select i.id from director_task_item i join director_task t on t.id = i.task_id
           where i.status in ('overdue', 'missed') and t.overdue = 'meet' and i.overdue_at >= app_now() - make_interval(days => dmeet_window_days())
             and not dtask_away(i.user_id)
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
    and not dtask_away(i.user_id)
    and not exists (select 1 from dmeet m where m.item_id = i.id and m.status <> 'cancelled')
  group by t.assigner_id, t.id, t.title;
select rebuild_my_todo();

-- ---------- 八、Intern 不下毕业论文研究单元的两项 ----------
-- 提出研究单元须 Assistant 及以上（propose_unit），Intern 做不了「建立毕业论文研究单元」，按期的双周表也随之不下。
-- 下达时跳过 Intern；在办（含已逾期）的条目，本人是 Intern 的视为不再成立，下一轮撤销（不算逾期，不排面谈、不下调）。
-- 此后成为 Assistant、任务仍在截止之前的，另下一条。本迁移不改任何已有条目
create or replace function dtask_rank_ok(p_cond text, p_user uuid) returns boolean language sql stable security definer set search_path = public as
$$ select p_cond not in ('thesis_unit', 'thesis_biweekly') or user_rank(p_user) <> 'intern' $$;
revoke execute on function dtask_rank_ok(text, uuid) from public;
create or replace function dtask_valid(p_cond text, p_user uuid, p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active)
     and (p_cond <> 'thesis_biweekly' or exists (select 1 from project p where p.id = p_project and p.thesis and p.active and p.owner_id = p_user))
     and dtask_rank_ok(p_cond, p_user)
$$;
revoke execute on function dtask_valid(text, uuid, uuid) from public;

-- 0615 的 director_task_tick：下达时跳过标着长期不在岗的和 Intern（毕业论文两项）；一次性任务以前的条目都撤销了的另下一条（其余不变）
create or replace function director_task_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; tk director_task; it record; cur date := token_period(app_today()); due timestamptz; done timestamptz; amt numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if not d_param_bool('director_task_on', false) then return 0; end if;
  -- 一、下达
  for tk in select * from director_task where active and (starts_on is null or starts_on <= app_today()) loop
    if dtask_recur(tk.cond) = 'once' then
      if tk.due_at is not null and tk.due_at > app_now() then
        -- 以前的条目都已撤销（如当时还是 Intern）、现在条件成立的，另下一条（键加序号），撤销的那条不动
        insert into director_task_item (task_id, key, user_id, due_at)
        select tk.id, case when x.k = 0 then u.id::text else u.id::text || ':' || (x.k + 1) end, u.id, tk.due_at
        from app_user u cross join lateral (select count(*)::int as k, count(*) filter (where i.status <> 'cancelled')::int as live
                                            from director_task_item i where i.task_id = tk.id and i.user_id = u.id) x
        where u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active') and not dtask_away(u.id)
          and x.live = 0 and dtask_rank_ok(tk.cond, u.id)
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    elsif dtask_recur(tk.cond) = 'period' and app_today() = cur then
      due := (cur + 1)::timestamp at time zone 'Asia/Shanghai';
      if app_now() < due then
        insert into director_task_item (task_id, key, user_id, project_id, period_start, due_at)
        select tk.id, p.id || ':' || cur, p.owner_id, p.id, cur, due from project p join app_user u on u.id = p.owner_id
        where p.layer = 'paper' and p.thesis and p.active and not p.proposed and biweekly_from(p.id) <= cur
          and u.active and u.kind = any(tk.kinds) and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active') and not dtask_away(u.id)
          and dtask_rank_ok(tk.cond, u.id)
        on conflict (task_id, key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    end if;
  end loop;
  -- 二、判定完成；不再成立的撤销；到期没做完的记逾期（记逾期的事件上挂着 0645 的下调身份）
  for it in select i.*, t.cond, t.coin_code, t.title from director_task_item i join director_task t on t.id = i.task_id where i.status in ('open', 'overdue') loop
    done := dtask_done_at(it.cond, it.user_id, it.project_id, it.period_start);
    if done is not null then
      amt := 0;
      if it.status = 'open' and done <= it.due_at and it.coin_code is not null then
        amt := coin_task_give(it.user_id, it.coin_code, 'dtask:' || it.id, coin_rule_amt(it.coin_code, 0), '主线任务：' || it.title);
      end if;
      update director_task_item set status = 'done', done_at = done, coins = amt where id = it.id;
      n := n + 1;
    elsif not dtask_valid(it.cond, it.user_id, it.project_id) then
      update director_task_item set status = 'cancelled' where id = it.id;
      n := n + 1;
    elsif it.status = 'open' and app_now() > it.due_at then
      update director_task_item set status = case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end, overdue_at = app_now() where id = it.id;
      perform emit_event('director_task_item', it.id, 'overdue', 'open', case when dtask_keep_late(it.cond) then 'overdue' else 'missed' end,
        jsonb_build_object('task', it.task_id, 'user_id', it.user_id, 'due', it.due_at));
      n := n + 1;
    end if;
  end loop;
  -- 三、逾期的排面谈（0615，开关 dmeet_on）
  n := n + dmeet_pending();
  return n;
end $$;
revoke execute on function director_task_tick() from public;
