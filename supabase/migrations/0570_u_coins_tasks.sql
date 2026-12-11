-- 联动修补第三轮 u 线（一）：代币、任务与助理轮转
--   1. 反馈议题在 GitHub 上以完成关闭：正则里已选定的关闭方式照旧（已修复、已采纳、不处理、重复），没有选的才记为已修复；
--      采纳币只由 feedback.closed 事件（z_feedback_closed_award）发，不再在这里直接发，只有已修复、已采纳才发。
--   2. 议题重新打开：最近一次完成作废，不论过了几天；已发的轮转币（issue_ontime / issue_late）收回，私信本人。
--      收回经 coin_task_revoke，按发放记录取回、记一笔调整，事件 coin_task_award.revoked 由 u_on_award_revoked 私信。
--   3. 议题成为任务：轮转议题（assist_item）建一项「GitHub 议题」类任务，办理人是指派的助理；
--      在 GitHub 上合并 PR 或以完成关闭即办结（视同验收），改派、不处理、作废即撤销。任务状态只随议题变，正则里不能手动办结或撤销。
--      计时与发币仍按轮转规则（assist_award_tick），任务本身不另记币。待办仍由 todo_src_f_github 列，任务待办不重复列。
--   4. 议题指派：webhook 写 gh_issue 的 opened / assigned / reopened 事件后，u_on_gh_issue_assigned 私信助理开始计时、截止时间。
--   5. 办结只一条路：finish_task 和财务人事会议交办事项（finmeet_item_update）都经 task_do_finish。
--   6. 集群管理员按成员编号绑定账号后，写 cluster_account.bound 事件，u_on_cluster_bound 私信本人。

-- ---------- 2. 收回已发的任务名义币 ----------
create or replace function coin_task_revoke(p_user uuid, p_codes text[], p_key text, p_why text) returns numeric
language plpgsql security definer set search_path to 'public' as $$
declare w coin_task_award; want numeric; got numeric := 0; take numeric; r record;
begin
  select * into w from coin_task_award where user_id = p_user and code = any(p_codes) and source_key = p_key for update;
  if not found then return 0; end if;
  want := coalesce(w.amount, 0);
  if want > 0 then
    for r in select id, remain from coin_ledger where user_id = p_user and remain > 0 and kind <> 'mint' and (expires_on is null or expires_on >= app_today())
             order by (kind = 'task') desc, expires_on nulls last, created_at for update loop
      take := least(r.remain, want - got);
      update coin_ledger set remain = remain - take where id = r.id;
      got := got + take;
      exit when got >= want;
    end loop;
    if got > 0 then
      insert into coin_ledger (user_id, kind, amount, note) values (p_user, 'adjust', -got, left(format('收回：%s（%s）', w.note, p_why), 200));
    end if;
  end if;
  -- 发放记录删掉，之后重新办完的照规则再发；收回记在名义币流水和事件里
  delete from coin_task_award where id = w.id;
  perform emit_event('coin_task_award', w.id, 'revoked', 'awarded', 'revoked',
    jsonb_build_object('user_id', p_user, 'code', w.code, 'key', p_key, 'amount', want, 'taken', got, 'why', p_why, 'note', w.note));
  return got;
end $$;
revoke all on function coin_task_revoke(uuid, text[], text, text) from public;

create or replace function u_on_award_revoked(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare want numeric := coalesce((e.data->>'amount')::numeric, 0); got numeric := coalesce((e.data->>'taken')::numeric, 0);
begin
  if want <= 0 then return; end if;
  perform e_tell((e.data->>'user_id')::uuid, format('名义币收回 %s：%s，%s%s', trim_scale(got), e.data->>'note', e.data->>'why',
    case when got < want then format('（余额不足，少收 %s）', trim_scale(want - got)) else '' end), '#/token');
end $$;
revoke all on function u_on_award_revoked(object_event) from public;

-- ---------- 1、2. GitHub 议题事件 ----------
create or replace function assist_issue_event(p jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n int := (p->>'number')::int; a text := p->>'action'; r text := nullif(p->>'state_reason', ''); i assist_item; f record; uid uuid;
begin
  insert into gh_issue (number, title, url, state, state_reason, closed_at, assignee, created_at, updated_at)
  values (n, left(coalesce(p->>'title', ''), 300), case when p->>'url' ~ '^https://github\.com/' then p->>'url' end,
          case when p->>'state' = 'closed' then 'closed' else 'open' end, r,
          case when p->>'state' = 'closed' then app_now() end, nullif(lower(p->>'assignee'), ''), (p->>'created_at')::timestamptz, now())
  on conflict (number) do update set title = excluded.title, url = coalesce(excluded.url, gh_issue.url), state = excluded.state, state_reason = excluded.state_reason,
    closed_at = case when excluded.state = 'closed' then coalesce(gh_issue.closed_at, app_now()) end, assignee = excluded.assignee,
    created_at = coalesce(gh_issue.created_at, excluded.created_at), updated_at = now();
  if a = 'closed' then
    if r in ('not_planned', 'duplicate') then
      update assist_item set ended = 'excluded', ended_at = app_now(), paused_since = null where issue = n and finished_at is null and ended is null;
      for f in select id from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', case r when 'duplicate' then 'duplicate' else 'wontfix' end);
      end loop;
    else
      perform assist_finish(n, 'completed');
      -- 以完成关闭：正则里回复时选定的关闭方式照旧，没选的记为已修复。采纳币由 feedback.closed 事件按关闭方式发（只有已修复、已采纳发）
      for f in select id, close_kind from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', coalesce(f.close_kind, 'fixed'));
      end loop;
    end if;
    return;
  end if;
  if a = 'reopened' then
    -- 重新打开：最近一次完成作废（不论过了几天），已发的轮转币收回
    select * into i from assist_item where issue = n and ended is null and finished_at is not null order by finished_at desc limit 1 for update;
    if found then
      update assist_item set ended = 'voided', ended_at = app_now() where id = i.id;
      select user_id into uid from github_account where lower(login) = lower(i.login);
      if uid is not null then
        perform coin_task_revoke(uid, array['issue_ontime', 'issue_late'], 'issue:' || n, format('议题 #%s 重新打开，那次完成作废', n));
      end if;
    end if;
    update gh_issue set closed_at = null where number = n;
    for f in select id from feedback where issue_number = n loop
      perform feedback_set_status(f.id, 'open', null, 'reopened');
      perform feedback_adopt_revoke(f.id, '的议题重新打开');
    end loop;
  end if;
  perform assist_assign_sync(n);
end $$;

-- ---------- 3. 议题成为任务 ----------
insert into task_type (code, label, need_claim, need_accept, coin, sort) values ('gh_issue', 'GitHub 议题', false, false, 0, 30)
on conflict (code) do nothing;
alter table task add column if not exists assist_item_id uuid references assist_item(id);
create unique index if not exists task_assist_item on task (assist_item_id) where assist_item_id is not null;

create or replace function u_assist_task_sync(p_item uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i assist_item; g gh_issue; a github_account; t task; want text;
begin
  select * into i from assist_item where id = p_item;
  if not found then return; end if;
  want := case when i.ended is not null then 'cancelled' when i.finished_at is not null then 'done' else 'open' end;
  select * into t from task where assist_item_id = i.id for update;
  if t.id is null then
    if want <> 'open' or i.started_at < assist_from() then return; end if;
    select x.* into a from github_account x join app_user u on u.id = x.user_id and u.active
    where lower(x.login) = lower(i.login) and x.confirmed_at is not null and x.active;
    if not found then return; end if;
    select * into g from gh_issue where number = i.issue;
    insert into task (title, detail, assignee, created_by, type, assist_item_id)
    values (left(format('GitHub 议题 #%s %s', i.issue, coalesce(g.title, '')), 80),
            left(format(E'%s\n自指派起 %s 小时内完成，PR 等待审查期间计时暂停。在 GitHub 上合并 PR 或以完成关闭议题，这项任务随之办结；按期与否和名义币按助理轮转规则记，见「中心 › 任务 › 轮转」。',
                        coalesce(g.url, ''), assist_param('assist_hours', 48)), 2000),
            a.user_id, coalesce((select id from app_user where id = a.confirmed_by and active), a.user_id), 'gh_issue', i.id);
    return;
  end if;
  if t.status = want then return; end if;
  perform set_config('app.gh_task_sync', 'on', true);
  update task set status = want,
    closed_at = case when want in ('done', 'cancelled') then app_now() end,
    closed_by = null,
    accepted_at = case when want = 'done' then app_now() end,
    close_note = case want
      when 'done' then case i.finish_kind when 'merged' then 'GitHub 上 PR 已合并' else 'GitHub 上议题以完成关闭' end
      when 'cancelled' then case i.ended when 'voided' then '议题重新打开，那次完成作废' when 'excluded' then '议题以不处理或重复关闭' else '议题已改派或移交' end end
  where id = t.id;
  perform set_config('app.gh_task_sync', '', true);
end $$;
revoke all on function u_assist_task_sync(uuid) from public;

create or replace function u_trg_assist_item_task() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform u_assist_task_sync(new.id);
  return null;
end $$;
drop trigger if exists assist_item_task on assist_item;
create trigger assist_item_task after insert or update of finished_at, ended on assist_item for each row execute function u_trg_assist_item_task();

-- 账号确认（或改回在岗）后，手上开着的议题补建任务
create or replace function u_trg_github_account_task() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare x uuid;
begin
  if new.confirmed_at is null or not new.active then return null; end if;
  for x in select id from assist_item where lower(login) = lower(new.login) and finished_at is null and ended is null loop
    perform u_assist_task_sync(x);
  end loop;
  return null;
end $$;
drop trigger if exists github_account_task on github_account;
create trigger github_account_task after insert or update of confirmed_at, active, login on github_account for each row execute function u_trg_github_account_task();

-- 任务状态只随议题变
create or replace function u_trg_gh_task_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.type = 'gh_issue' and new.assist_item_id is null then raise exception '「GitHub 议题」类任务由正则随 GitHub 上的指派自动建，不能手动建'; end if;
    return new;
  end if;
  if old.type = 'gh_issue' and new.status is distinct from old.status and coalesce(current_setting('app.gh_task_sync', true), '') <> 'on' then
    raise exception '这项任务随 GitHub 议题办理：在 GitHub 上合并 PR 或以完成关闭议题后自动办结；改派或不处理的自动撤销';
  end if;
  return new;
end $$;
drop trigger if exists task_gh_guard on task;
create trigger task_gh_guard before insert or update of status on task for each row execute function u_trg_gh_task_guard();

-- 任务待办：GitHub 议题类不再列（todo_src_f_github 已列，逾期另有提醒）
create or replace view todo_src_f_task as
 SELECT t.assignee AS user_id,
        CASE t.status
            WHEN 'returned'::text THEN 'f_task_returned'::text
            WHEN 'unclaimed'::text THEN 'f_task_claim'::text
            ELSE 'f_task'::text
        END AS kind,
    'task'::text AS obj_kind,
    t.id AS obj_id,
    (
        CASE t.status
            WHEN 'returned'::text THEN '退回重办：'::text
            WHEN 'unclaimed'::text THEN '待领取：'::text
            ELSE '任务：'::text
        END || t.title) AS title,
    ('#/tasks/'::text || t.id) AS link,
    COALESCE(t.claimed_at, t.created_at) AS since,
    t.due_date AS due
   FROM task t
  WHERE ((t.assignee IS NOT NULL) AND (t.status = ANY (ARRAY['open'::text, 'returned'::text, 'unclaimed'::text])) AND t.type <> 'gh_issue' AND (NOT (EXISTS ( SELECT 1
           FROM hr_work_item w
          WHERE (w.task_id = t.id)))))
UNION ALL
 SELECT t.created_by AS user_id,
    'f_task_review'::text AS kind,
    'task'::text AS obj_kind,
    t.id AS obj_id,
    ('待验收：'::text || t.title) AS title,
    ('#/tasks/'::text || t.id) AS link,
    t.submitted_at AS since,
    t.due_date AS due
   FROM task t
  WHERE (t.status = 'review'::text);

-- ---------- 4. 议题指派：私信助理 ----------
create or replace function u_on_gh_issue_assigned(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare g gh_issue; i assist_item; uid uuid;
begin
  if coalesce(e.data->>'assignee', '') = '' then return; end if;
  select * into g from gh_issue where id = e.obj_id;
  if not found or g.state <> 'open' then return; end if;
  select x.user_id into uid from github_account x join app_user u on u.id = x.user_id and u.active
  where lower(x.login) = lower(e.data->>'assignee') and x.confirmed_at is not null and x.active;
  if uid is null then return; end if;
  select * into i from assist_item where issue = g.number and lower(login) = lower(e.data->>'assignee') and finished_at is null and ended is null;
  if not found then return; end if;
  perform e_tell(uid, format('GitHub 议题 #%s「%s」指派给你，开始计时：%s 前完成（PR 等待审查期间计时暂停）。合并 PR 或以完成关闭议题即办完',
    g.number, left(g.title, 60), bj_at(assist_due(i, app_now()))), '#/tasks/rotation');
end $$;
revoke all on function u_on_gh_issue_assigned(object_event) from public;

-- ---------- 5. 办结只一条路 ----------
create or replace function task_do_finish(p_id uuid, p_note text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare t task; left_n int; n text := nullif(btrim(coalesce(p_note, '')), ''); acc boolean; who text := (select name from app_user where id = app_uid());
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if t.status not in ('open', 'returned') then raise exception '该任务%', case t.status when 'unclaimed' then '还没有人领取' when 'review' then '已在待验收' else '已办结或已撤销' end; end if;
  select count(*) into left_n from task_step where task_id = p_id and not done;
  if left_n > 0 then raise exception '尚有 % 步未完成，全部完成后方可办结', left_n; end if;
  if length(n) > 300 then raise exception '说明不得超过 300 个字'; end if;
  acc := (select need_accept from task_type where code = t.type) and app_uid() is distinct from t.created_by;
  if acc then
    update task set status = 'review', submitted_at = now(), close_note = n where id = p_id;
    perform notify_user_link(t.created_by, format('%s 办完任务「%s」，请验收%s', who, t.title, case when n is null then '' else '：' || n end),
      '#/tasks/' || p_id, '去验收');
    return 'review';
  end if;
  if t.session_id is not null then
    update task set status = 'done', closed_by = app_uid(), closed_at = app_now(), close_note = n where id = p_id;
    if t.created_by is distinct from app_uid() then
      perform notify_user_link(t.created_by, format('交办事项已办结：%s 办结了「%s」%s', who, t.title, coalesce('：' || n, '')), '#/tasks/' || p_id, '查看交办事项');
    end if;
  else
    update task set status = 'done', closed_by = app_uid(), closed_at = now(), close_note = n where id = p_id;
    perform notify_user(t.created_by, format('%s 已办结任务「%s」%s', who, t.title, case when n is null then '' else '：' || n end));
  end if;
  return 'done';
end $$;
revoke all on function task_do_finish(uuid, text) from public;

create or replace function finish_task(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t task;
begin
  select * into t from task where id = p_id;
  if t.id is null then raise exception '任务不存在'; end if;
  if not (t.assignee = app_uid() or can_manage_task(t)) then raise exception '仅办理人和指派人可办结' using errcode = '42501'; end if;
  perform task_do_finish(p_id, p_note);
end $$;

create or replace function finmeet_item_update(p_task uuid, p_done boolean, p_note text DEFAULT NULL::text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t task; nt text := nullif(btrim(coalesce(p_note, '')), ''); who text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_task for update;
  if not found or t.session_id is null then raise exception '交办事项不存在'; end if;
  if not (t.assignee = app_uid() or finmeet_recorder()) then raise exception '由负责人更新' using errcode = '42501'; end if;
  if t.status = 'cancelled' then raise exception '已撤销的事项不再更新'; end if;
  if nt is not null and length(nt) > 300 then raise exception '进度不超过 300 字'; end if;
  who := (select name from app_user where id = app_uid());
  if coalesce(p_done, false) then
    -- 办结与「我的任务」里办结走同一条路（task_do_finish）；已办结的只改说明
    if t.status <> 'done' then perform task_do_finish(p_task, nt); end if;
    update task set close_note = coalesce(nt, close_note), progress = coalesce(nt, progress), progress_at = app_now() where id = p_task;
  else
    if nt is null then raise exception '请写明进度'; end if;
    if t.status = 'done' and not (finmeet_recorder() or can_manage_task(t)) then
      raise exception '已办结的事项由秘书岗、中心负责人或指派人改回办理中' using errcode = '42501';
    end if;
    update task set status = 'open', closed_by = null, closed_at = null, close_note = null, progress = nt, progress_at = app_now() where id = p_task;
    if t.status = 'done' then
      perform notify_user_link(t.created_by, format('交办事项改回办理中：%s 把「%s」改回办理中：%s', who, t.title, nt), '#/tasks/' || p_task, '查看交办事项');
      perform notify_user_link(t.assignee, format('交办事项改回办理中：「%s」：%s', t.title, nt), '#/tasks/' || p_task, '查看交办事项');
    end if;
  end if;
end $$;

-- ---------- 6. 集群账号按编号绑定后告知本人 ----------
create or replace function import_cluster_bindings(p_bindings jsonb, p_apply boolean DEFAULT false) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  row_data jsonb;
  member_id uuid;
  login_name text;
  members uuid[] := '{}';
  usernames text[] := '{}';
  row_no int := 0;
  changes int := 0;
  bu uuid[]; bn text[]; k int;
begin
  if not has_perm('cluster.sync') then
    raise exception '需要权限：cluster.sync' using errcode = '42501';
  end if;
  p_apply := coalesce(p_apply, false);
  if jsonb_typeof(p_bindings) is distinct from 'array' then raise exception '绑定清单须为数组'; end if;
  if jsonb_array_length(p_bindings) not between 1 and 500 then raise exception '每批须为 1 到 500 条绑定'; end if;

  -- 写入时让冲突检查与更新处于同一事务，按账号开通使用的顺序加锁。
  if p_apply then
    lock table cluster_request in share mode;
    lock table cluster_account in share row exclusive mode;
  end if;
  for row_data in select value from jsonb_array_elements(p_bindings) loop
    row_no := row_no + 1;
    if jsonb_typeof(row_data) is distinct from 'object'
       or jsonb_typeof(row_data->'user_id') is distinct from 'string'
       or coalesce(row_data->>'user_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or jsonb_typeof(row_data->'username') is distinct from 'string' then
      raise exception '第 % 条需要成员 ID 和集群用户名', row_no;
    end if;
    member_id := (row_data->>'user_id')::uuid;
    login_name := lower(btrim(row_data->>'username'));
    if login_name !~ '^[a-z_][a-z0-9_.-]{0,31}$' then raise exception '第 % 条集群用户名格式有误', row_no; end if;
    if member_id = any(members) or login_name = any(usernames) then raise exception '第 % 条的成员或用户名重复', row_no; end if;
    if not exists (select 1 from app_user where id = member_id and active) then
      raise exception '第 % 条成员不存在或已停用', row_no;
    end if;
    if exists (select 1 from cluster_account
        where status <> 'bad' and ((user_id = member_id and username <> login_name)
          or (user_id <> member_id and username = login_name)))
       or exists (select 1 from cluster_user_seen
         where username = login_name and owner_user is distinct from member_id and owner_user is not null) then
      raise exception '第 % 条与已有账号归属冲突', row_no;
    end if;
    if exists (select 1 from cluster_request where status = 'open' and (user_id = member_id or username = login_name)) then
      raise exception '第 % 条涉及待开通申请，请先处理该申请', row_no;
    end if;
    if not exists (select 1 from cluster_account where user_id = member_id and username = login_name and status = 'ok') then
      changes := changes + 1;
    end if;
    members := array_append(members, member_id);
    usernames := array_append(usernames, login_name);
  end loop;

  if p_apply then
    with up as (
      insert into cluster_account(user_id, username, source, status, checked_by, checked_at)
        select u, n, 'admin', 'ok', app_uid(), now() from unnest(members, usernames) as b(u, n)
      on conflict (user_id) do update set username = excluded.username, source = 'admin', status = 'ok',
        note = null, set_at = now(), checked_by = excluded.checked_by, checked_at = excluded.checked_at
      where cluster_account.status <> 'ok'
      returning user_id, username)
    select coalesce(array_agg(user_id), '{}'), coalesce(array_agg(username), '{}') into bu, bn from up;
    changes := coalesce(array_length(bu, 1), 0);
    for k in 1 .. changes loop
      perform emit_event('cluster_account', bu[k], 'bound', null, 'ok', jsonb_build_object('user_id', bu[k], 'username', bn[k], 'source', 'admin'));
    end loop;
  end if;
  return jsonb_build_object('checked', row_no, 'changes', changes, 'applied', p_apply);
end $$;

create or replace function u_on_cluster_bound(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform e_tell((e.data->>'user_id')::uuid, format('集群账号已绑定：集群用户名 %s 已与你的正则账号对上，所在研究单元的 GPU 卡时按这个账号生效', e.data->>'username'));
end $$;
revoke all on function u_on_cluster_bound(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('coin_task_award', 'revoked', 'u_on_award_revoked', 'u 线：轮转币收回告知本人'),
  ('gh_issue', 'opened', 'u_on_gh_issue_assigned', 'u 线：议题指派开始计时，私信助理'),
  ('gh_issue', 'assigned', 'u_on_gh_issue_assigned', 'u 线：议题指派开始计时，私信助理'),
  ('gh_issue', 'reopened', 'u_on_gh_issue_assigned', 'u 线：议题重新打开重新计时，私信助理'),
  ('cluster_account', 'bound', 'u_on_cluster_bound', 'u 线：管理员按编号绑定集群账号后告知本人')
on conflict (obj_kind, event, handler) do nothing;

-- 上线时开着的轮转议题补建任务（不私信）
do $$ declare x uuid; begin
  for x in select id from assist_item where finished_at is null and ended is null loop perform u_assist_task_sync(x); end loop;
end $$;

-- 每日卡片里的任务也不重复列 GitHub 议题类（议题另由 todo_src_f_github 列）
create or replace view todo_src_t1_daily as
 SELECT t.assignee AS user_id,
    'task'::text AS kind,
    'task'::text AS obj_kind,
    t.id AS obj_id,
    ((t.title ||
        CASE
            WHEN (( SELECT count(*) AS count
               FROM task_step s
              WHERE (s.task_id = t.id)) > 0) THEN format('，%s / %s 步'::text, ( SELECT count(*) AS count
               FROM task_step s
              WHERE ((s.task_id = t.id) AND s.done)), ( SELECT count(*) AS count
               FROM task_step s
              WHERE (s.task_id = t.id)))
            ELSE ''::text
        END) ||
        CASE
            WHEN (t.created_by <> t.assignee) THEN format(' · %s 指派'::text, ( SELECT app_user.name
               FROM app_user
              WHERE (app_user.id = t.created_by)))
            ELSE ''::text
        END) AS title,
    ('#/tasks/'::text || t.id) AS link,
    t.created_at AS since,
    t.due_date AS due
   FROM (task t
     JOIN app_user u ON (((u.id = t.assignee) AND u.active)))
  WHERE (t.status = 'open'::text) AND t.type <> 'gh_issue'
UNION ALL
 SELECT u.id AS user_id,
    'motion_vote'::text AS kind,
    'motion'::text AS obj_kind,
    m.id AS obj_id,
    format('第 %s 号议题「%s」会外表决中，待投票'::text, m.seq, m.title) AS title,
    ('#/motion/'::text || m.id) AS link,
    COALESCE(m.vote_open_at, m.created_at) AS since,
    ((m.vote_until AT TIME ZONE 'Asia/Shanghai'::text))::date AS due
   FROM (motion m
     JOIN app_user u ON (u.active))
  WHERE ((m.status = 'voting'::text) AND m.online AND motion_can_vote(m.id, u.id) AND (NOT (EXISTS ( SELECT 1
           FROM motion_vote v
          WHERE ((v.motion_id = m.id) AND (v.round = m.round) AND (v.user_id = u.id))))))
UNION ALL
 SELECT u.id AS user_id,
    'motion_second'::text AS kind,
    'motion'::text AS obj_kind,
    m.id AS obj_id,
    format('第 %s 号议题「%s」待附议'::text, m.seq, m.title) AS title,
    ('#/motion/'::text || m.id) AS link,
    m.created_at AS since,
    NULL::date AS due
   FROM (motion m
     JOIN app_user u ON (u.active))
  WHERE ((m.status = 'proposed'::text) AND (m.proposer_id <> u.id) AND council_voter(u.id) AND (NOT (u.id = ANY (m.subjects))))
UNION ALL
 SELECT o.user_id,
    'pitch_accept'::text AS kind,
    'snapshot_pitch'::text AS obj_kind,
    x.id AS obj_id,
    format('%s 的报告申请待决定接收'::text, COALESCE(( SELECT project.name
           FROM project
          WHERE (project.id = sn.project_id)), '研究单元'::text)) AS title,
    '#/iterate'::text AS link,
    sn.submitted_at AS since,
    NULL::date AS due
   FROM (((snapshot_pitch x
     JOIN snapshot sn ON ((sn.id = x.snapshot_id)))
     JOIN seminar_organizer o ON ((o.seminar = x.seminar)))
     JOIN app_user u ON (((u.id = o.user_id) AND u.active)))
  WHERE ((x.status = 'pending'::text) AND (COALESCE(x.target_period, sn.period_start) >= token_period(app_today())))
UNION ALL
 SELECT o.user_id,
    'query_draft'::text AS kind,
    'query_draft'::text AS obj_kind,
    d.id AS obj_id,
    format('质疑草稿待记入：%s'::text, "left"(d.body, 40)) AS title,
    '#/iterate'::text AS link,
    d.created_at AS since,
    NULL::date AS due
   FROM (((query_draft d
     JOIN snapshot_pitch x ON ((x.id = d.pitch_id)))
     JOIN seminar_organizer o ON ((o.seminar = x.seminar)))
     JOIN app_user u ON (((u.id = o.user_id) AND u.active)))
  WHERE (d.status = 'pending'::text)
UNION ALL
 SELECT t.user_id,
    'term_review'::text AS kind,
    'term_review'::text AS obj_kind,
    r.id AS obj_id,
    format('%s 学期考核：%s，待出具意见'::text, r.term, COALESCE(( SELECT person.name
           FROM person
          WHERE (person.id = r.person_id)), ''::text)) AS title,
    '#/members'::text AS link,
    r.created_at AS since,
    NULL::date AS due
   FROM ((term_reviewer t
     JOIN term_review r ON ((r.id = t.review_id)))
     JOIN app_user u ON (((u.id = t.user_id) AND u.active)))
  WHERE ((t.signed_at IS NULL) AND (r.status = 'open'::text));

select rebuild_my_todo();
