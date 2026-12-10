-- f 线三：任务对象。状态 待领取 unclaimed / 办理中 open / 待验收 review / 退回 returned / 已办结 done / 已撤销 cancelled；
-- 领取和验收按任务类型可选（task_type）。任务的状态一变就写 object_event（obj_kind = task，由触发器写，所有建任务、改状态的路都算）。
-- 办理人离开（person.left）时在办的任务改派；助理离开或免岗时在手的 GitHub 议题移交、账号停用。
-- 任务发名义币（第 4 阶段 4-2 待定）：任务上记币数，参数 task_coin_enabled 默认关，关着不发。

-- ---------- 类型 ----------
create table if not exists task_type (
  code        text primary key check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
  label       text not null check (length(btrim(label)) between 1 and 20),
  need_claim  boolean not null default false,   -- 建好后先待领取，办理人领取后才算办理中
  need_accept boolean not null default false,   -- 办完先待验收，指派人验收后才算办结
  coin        numeric(10,2) not null default 0 check (coin >= 0),   -- 默认币数；参数 task_coin_enabled 打开后办结才发
  sort        int not null default 100,
  updated_by  uuid references app_user(id),
  updated_at  timestamptz not null default now()
);
select seal('task_type');
drop trigger if exists audit on task_type;
create trigger audit after insert or update or delete on task_type for each row execute function trg_audit();
insert into task_type (code, label, need_claim, need_accept, sort) values
  ('general', '一般任务', false, false, 10),
  ('dev', '开发任务', true, true, 20)
on conflict (code) do nothing;

alter table task add column if not exists type text not null default 'general' references task_type(code);
alter table task add column if not exists coin numeric(10,2) not null default 0 check (coin >= 0);
alter table task add column if not exists claimed_at timestamptz;
alter table task add column if not exists submitted_at timestamptz;
alter table task add column if not exists accepted_by uuid references app_user(id);
alter table task add column if not exists accepted_at timestamptz;
alter table task add column if not exists return_note text check (return_note is null or length(return_note) <= 300);
alter table task drop constraint if exists task_status_check;
alter table task add constraint task_status_check check (status in ('unclaimed', 'open', 'review', 'returned', 'done', 'cancelled'));
-- 待领取的可以不指定人（谁都能领）
alter table task alter column assignee drop not null;
alter table task drop constraint if exists task_assignee_check;
alter table task add constraint task_assignee_check check (assignee is not null or status in ('unclaimed', 'cancelled'));

insert into path_param (key, value) values ('task_coin_enabled', 'false'::jsonb) on conflict (key) do nothing;

create or replace function task_live(s text) returns boolean language sql immutable as $$ select s in ('unclaimed', 'open', 'review', 'returned') $$;
create or replace function task_status_label(s text) returns text language sql immutable as $$
  select case s when 'unclaimed' then '待领取' when 'open' then '办理中' when 'review' then '待验收' when 'returned' then '退回'
                when 'done' then '已办结' when 'cancelled' then '已撤销' end
$$;

-- ---------- 事件：触发器写，所有路都算 ----------
create or replace function trg_task_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev text;
begin
  if tg_op = 'INSERT' then
    perform emit_event('task', new.id, 'created', null, new.status,
      jsonb_strip_nulls(jsonb_build_object('assignee', new.assignee, 'created_by', new.created_by, 'type', new.type, 'session_id', new.session_id, 'due', new.due_date)));
    return null;
  end if;
  if new.status is distinct from old.status then
    ev := case
      when old.status = 'unclaimed' and new.status = 'open' then 'claimed'
      when new.status = 'review' then 'submitted'
      when new.status = 'done' and old.status = 'review' then 'accepted'
      when new.status = 'done' then 'finished'
      when new.status = 'returned' then 'returned'
      when new.status = 'cancelled' then 'cancelled'
      when new.status = 'open' and old.status in ('done', 'cancelled') then 'reopened'
      else 'state_changed' end;
    perform emit_event('task', new.id, ev, old.status, new.status,
      jsonb_strip_nulls(jsonb_build_object('assignee', new.assignee, 'created_by', new.created_by, 'note', coalesce(case when new.status = 'returned' then new.return_note end, new.close_note))));
  elsif new.assignee is distinct from old.assignee then
    perform emit_event('task', new.id, 'reassigned', new.status, new.status,
      jsonb_strip_nulls(jsonb_build_object('from', old.assignee, 'to', new.assignee)));
  end if;
  return null;
end $$;
drop trigger if exists task_event on task;
create trigger task_event after insert or update of status, assignee on task for each row execute function trg_task_event();

-- 办结发币（参数打开且任务记了币数时）；同一任务只发一次（coin_task_give 按来源去重）
create or replace function f_on_task_done(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare t task;
begin
  if coalesce((select value from path_param where key = 'task_coin_enabled'), 'false'::jsonb) <> 'true'::jsonb then return; end if;
  select * into t from task where id = e.obj_id;
  if not found or t.coin <= 0 or t.assignee is null then return; end if;
  perform coin_task_give(t.assignee, 'task_done', 'task:' || t.id, t.coin, format('办结任务「%s」', left(t.title, 40)));
end $$;
revoke all on function f_on_task_done(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('task', 'finished', 'f_on_task_done', '办结发币（task_coin_enabled 打开时）'),
  ('task', 'accepted', 'f_on_task_done', '验收办结发币（task_coin_enabled 打开时）')
on conflict do nothing;

-- ---------- 建、领、办、验收、退回、撤销 ----------
create or replace function create_task(p_title text, p_assignee uuid, p_due date, p_card uuid, p_detail text, p_steps text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  return create_typed_task('general', p_title, coalesce(p_assignee, app_uid()), p_due, p_card, p_detail, p_steps, null);
end $$;

create or replace function create_typed_task(p_type text, p_title text, p_assignee uuid, p_due date, p_card uuid, p_detail text, p_steps text, p_coin numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid; ty task_type; ti text := btrim(coalesce(p_title, '')); st text; cn numeric;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into ty from task_type where code = coalesce(nullif(p_type, ''), 'general');
  if not found then raise exception '没有这种任务类型'; end if;
  if ti = '' then raise exception '请填写任务名称'; end if;
  if length(ti) > 80 then raise exception '名称不得超过 80 个字，详情请填入说明'; end if;
  if p_assignee is null and not ty.need_claim then raise exception '请选办理人'; end if;
  if p_assignee is distinct from app_uid() and not has_perm('task.assign') then raise exception '仅可为本人创建任务，指派他人须有任务指派权限' using errcode = '42501'; end if;
  if p_assignee is not null and not exists (select 1 from app_user where id = p_assignee and active) then raise exception '办理人不存在或已停用'; end if;
  if p_card is not null and not can_see_card(p_card) then raise exception '无权查看该经费卡，不得关联至任务' using errcode = '42501'; end if;
  cn := coalesce(p_coin, ty.coin);
  if cn < 0 or cn > 1000 then raise exception '币数在 0 到 1000 之间'; end if;
  if cn > 0 and not has_perm('task.assign') then raise exception '给任务记币须有任务指派权限' using errcode = '42501'; end if;
  st := case when ty.need_claim and p_assignee is distinct from app_uid() then 'unclaimed' else 'open' end;
  insert into task (title, detail, assignee, due_date, card_id, created_by, type, coin, status, claimed_at)
  values (ti, nullif(btrim(coalesce(p_detail, '')), ''), p_assignee, p_due, p_card, app_uid(), ty.code, cn, st, case when st = 'open' and ty.need_claim then now() end)
  returning id into tid;
  perform _task_steps(tid, p_steps);
  if p_assignee is not null then
    perform notify_user_link(p_assignee, format('%s 指派任务「%s」%s%s', (select name from app_user where id = app_uid()), ti,
      case when p_due is null then '' else '，' || to_char(p_due, 'YYYY-MM-DD') || ' 前办结' end,
      case when st = 'unclaimed' then '。请先在「任务」里领取' else '' end), '#/tasks/' || tid, case when st = 'unclaimed' then '去领取' else '查看任务' end);
  end if;
  return tid;
end $$;
select expose('create_typed_task(text, text, uuid, date, uuid, text, text, numeric)');

create or replace function claim_task(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t task;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if t.status <> 'unclaimed' then raise exception '该任务不在待领取'; end if;
  if t.assignee is not null and t.assignee <> app_uid() then raise exception '该任务指定了别人领取' using errcode = '42501'; end if;
  update task set assignee = app_uid(), status = 'open', claimed_at = now() where id = p_id;
  perform notify_user_link(t.created_by, format('%s 领取了任务「%s」', (select name from app_user where id = app_uid()), t.title), '#/tasks/' || p_id, '查看任务');
end $$;
select expose('claim_task(uuid)');

create or replace function edit_task(p_id uuid, p_title text, p_assignee uuid, p_due date, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare t task; ti text := btrim(coalesce(p_title, ''));
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not can_manage_task(t) then raise exception '仅指派人可修改' using errcode = '42501'; end if;
  if not task_live(t.status) then raise exception '已办结或已撤销的任务不得修改'; end if;
  if ti = '' then raise exception '请填写任务名称'; end if;
  if length(ti) > 80 then raise exception '名称不得超过 80 个字，详情请填入说明'; end if;
  if p_assignee is null and t.status <> 'unclaimed' then raise exception '办理人不存在或已停用'; end if;
  if p_assignee is not null and not exists (select 1 from app_user where id = p_assignee and active) then raise exception '办理人不存在或已停用'; end if;
  if p_assignee is distinct from app_uid() and p_assignee is distinct from t.assignee and not has_perm('task.assign') then raise exception '指派他人须有任务指派权限' using errcode = '42501'; end if;
  update task set title = ti, assignee = p_assignee, due_date = p_due, detail = nullif(btrim(coalesce(p_detail, '')), '') where id = p_id;
  if p_assignee is distinct from t.assignee then
    if p_assignee is not null then
      perform notify_user(p_assignee, format('任务「%s」已转由本人办理%s', ti, case when p_due is null then '' else '，' || to_char(p_due, 'YYYY-MM-DD') || ' 前办结' end));
    end if;
    if t.assignee is not null then perform notify_user(t.assignee, format('任务「%s」已转交他人办理，无需办理', ti)); end if;
  elsif p_due is distinct from t.due_date and t.assignee is not null then
    perform notify_user(t.assignee, format('任务「%s」的期限改为 %s', ti, coalesce(to_char(p_due, 'YYYY-MM-DD'), '不限期')));
  end if;
end $$;

-- 办理人办完：要验收的进待验收（指派人自己办的直接办结），不要验收的办结
create or replace function finish_task(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t task; left_n int; n text := nullif(btrim(coalesce(p_note, '')), ''); acc boolean;
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not (t.assignee = app_uid() or can_manage_task(t)) then raise exception '仅办理人和指派人可办结' using errcode = '42501'; end if;
  if t.status not in ('open', 'returned') then raise exception '该任务%', case t.status when 'unclaimed' then '还没有人领取' when 'review' then '已在待验收' else '已办结或已撤销' end; end if;
  select count(*) into left_n from task_step where task_id = p_id and not done;
  if left_n > 0 then raise exception '尚有 % 步未完成，全部完成后方可办结', left_n; end if;
  if length(n) > 300 then raise exception '说明不得超过 300 个字'; end if;
  acc := (select need_accept from task_type where code = t.type) and app_uid() is distinct from t.created_by;
  if acc then
    update task set status = 'review', submitted_at = now(), close_note = n where id = p_id;
    perform notify_user_link(t.created_by, format('%s 办完任务「%s」，请验收%s', (select name from app_user where id = app_uid()), t.title, case when n is null then '' else '：' || n end),
      '#/tasks/' || p_id, '去验收');
  else
    update task set status = 'done', closed_by = app_uid(), closed_at = now(), close_note = n where id = p_id;
    perform notify_user(t.created_by, format('%s 已办结任务「%s」%s', (select name from app_user where id = app_uid()), t.title, case when n is null then '' else '：' || n end));
  end if;
end $$;

-- 验收：通过即办结；不通过退回办理人，写明要改的
create or replace function accept_task(p_id uuid, p_ok boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t task; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not can_manage_task(t) then raise exception '由指派人验收' using errcode = '42501'; end if;
  if t.status <> 'review' then raise exception '该任务不在待验收'; end if;
  if length(n) > 300 then raise exception '说明不得超过 300 个字'; end if;
  if coalesce(p_ok, false) then
    update task set status = 'done', accepted_by = app_uid(), accepted_at = now(), closed_by = app_uid(), closed_at = now(), close_note = coalesce(n, close_note) where id = p_id;
    perform notify_user_link(t.assignee, format('任务「%s」已验收办结%s', t.title, case when n is null then '' else '：' || n end), '#/tasks/' || p_id, '查看任务');
  else
    if n is null then raise exception '请写明要改的地方'; end if;
    update task set status = 'returned', return_note = n where id = p_id;
    perform notify_user_link(t.assignee, format('任务「%s」验收未通过，退回重办：%s', t.title, n), '#/tasks/' || p_id, '查看任务');
  end if;
end $$;
select expose('accept_task(uuid, boolean, text)');

-- 退回重办：已办结、已撤销、待验收的都可以退回
create or replace function reopen_task(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t task; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not can_manage_task(t) then raise exception '仅指派人可退回重办' using errcode = '42501'; end if;
  if t.status in ('open', 'returned', 'unclaimed') then raise exception '该任务尚在办理中'; end if;
  if n is null then raise exception '请填写需重办的事项'; end if;
  if length(n) > 300 then raise exception '原因不得超过 300 个字'; end if;
  if t.assignee is null then raise exception '这项任务没有办理人，不能退回'; end if;
  update task set status = 'returned', return_note = n, closed_by = null, closed_at = null, close_note = null where id = p_id;
  perform notify_user(t.assignee, format('任务「%s」退回重办：%s', t.title, n));
end $$;

create or replace function cancel_task(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t task; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not can_manage_task(t) then raise exception '仅指派人可撤销' using errcode = '42501'; end if;
  if not task_live(t.status) then raise exception '该任务已办结或已撤销'; end if;
  if n is null then raise exception '请填写撤销原因'; end if;
  if length(n) > 300 then raise exception '原因不得超过 300 个字'; end if;
  update task set status = 'cancelled', closed_by = app_uid(), closed_at = now(), close_note = n where id = p_id;
  if t.assignee is not null then perform notify_user(t.assignee, format('任务「%s」已撤销，无需办理：%s', t.title, n)); end if;
end $$;

create or replace function tick_task_step(p_step uuid, p_done boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare s task_step; t task; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into s from task_step where id = p_step;
  if s.id is null then raise exception '该步骤不存在'; end if;
  select * into t from task where id = s.task_id for update;
  if not (t.assignee = app_uid() or can_manage_task(t)) then raise exception '仅办理人和指派人可勾选' using errcode = '42501'; end if;
  if t.status not in ('open', 'returned') then raise exception '已办结或已撤销的任务不得修改步骤'; end if;
  if length(n) > 300 then raise exception '备注不得超过 300 个字'; end if;
  update task_step set done = coalesce(p_done, done),
    done_by = case when coalesce(p_done, done) then coalesce(case when p_done is not null and p_done <> s.done then app_uid() end, done_by, app_uid()) end,
    done_at = case when coalesce(p_done, done) then coalesce(case when p_done is not null and p_done <> s.done then now() end, done_at, now()) end,
    note = case when p_note is null then note else n end
  where id = p_step;
end $$;

create or replace function add_task_steps(p_id uuid, p_steps text)
returns void language plpgsql security definer set search_path = public as $$
declare t task;
begin
  select * into t from task where id = p_id for update;
  if t.id is null then raise exception '任务不存在'; end if;
  if not (can_manage_task(t) or t.assignee = app_uid()) then raise exception '仅指派人和办理人可新增步骤' using errcode = '42501'; end if;
  if t.status not in ('open', 'returned', 'unclaimed') then raise exception '已办结或已撤销的任务不得新增步骤'; end if;
  if btrim(coalesce(p_steps, '')) = '' then raise exception '请填写新增步骤，每行一步'; end if;
  perform _task_steps(p_id, p_steps);
end $$;

-- 财务人事会议交办事项：办结要步骤全完成；改回办理中只有秘书岗、中心负责人或指派人能办；状态一变就告诉指派人
create or replace function finmeet_item_update(p_task uuid, p_done boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t task; nt text := nullif(btrim(coalesce(p_note, '')), ''); left_n int; who text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into t from task where id = p_task for update;
  if not found or t.session_id is null then raise exception '交办事项不存在'; end if;
  if not (t.assignee = app_uid() or finmeet_recorder()) then raise exception '由负责人更新' using errcode = '42501'; end if;
  if t.status = 'cancelled' then raise exception '已撤销的事项不再更新'; end if;
  if nt is not null and length(nt) > 300 then raise exception '进度不超过 300 字'; end if;
  who := (select name from app_user where id = app_uid());
  if coalesce(p_done, false) then
    if t.status <> 'done' then
      select count(*) into left_n from task_step where task_id = p_task and not done;
      if left_n > 0 then raise exception '尚有 % 步未完成，全部完成后方可办结', left_n; end if;
    end if;
    update task set status = 'done', closed_by = app_uid(), closed_at = coalesce(case when t.status = 'done' then t.closed_at end, app_now()),
      close_note = coalesce(nt, close_note), progress = coalesce(nt, progress), progress_at = app_now() where id = p_task;
    if t.status <> 'done' then
      perform notify_user_link(t.created_by, format('交办事项已办结：%s 办结了「%s」%s', who, t.title, coalesce('：' || nt, '')), '#/tasks/' || p_task, '查看交办事项');
    end if;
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

-- ---------- 助理移交：免岗或离开时，GitHub 账号停用，在手议题结束计时并建一项移交任务 ----------
create or replace function assist_handover(p_user uuid, p_reason text, p_to uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare a github_account; issues int[]; lines text; rcv uuid; tid uuid; nm text := (select name from app_user where id = p_user);
begin
  select * into a from github_account where user_id = p_user for update;
  if not found then return null; end if;
  select coalesce(array_agg(number order by number), '{}') into issues from gh_issue where state = 'open' and assignee = lower(a.login);
  update assist_item set ended = 'dropped', ended_at = app_now(), paused_since = null where lower(login) = lower(a.login) and finished_at is null and ended is null;
  if a.active then
    update github_account set active = false, inactive_at = now(), inactive_reason = left(p_reason, 60), updated_at = now() where user_id = p_user;
    perform emit_event('github_account', p_user, 'deactivated', 'active', 'inactive', jsonb_build_object('reason', p_reason, 'issues', to_jsonb(issues)));
  end if;
  if cardinality(issues) = 0 then return null; end if;
  rcv := coalesce((select id from app_user where id = p_to and active),
                  (select id from app_user where active and role = 'director' and id <> p_user order by created_at limit 1));
  if rcv is null then return null; end if;
  select string_agg(format('#%s %s %s', g.number, left(g.title, 60), coalesce(g.url, '')), E'\n' order by g.number) into lines from gh_issue g where g.number = any(issues);
  insert into task (title, detail, assignee, created_by, type)
  values (left(format('移交 GitHub 议题：%s 的 %s 个议题', coalesce(nm, '—'), cardinality(issues)), 80),
          left(format(E'%s（%s），以下议题在 GitHub 上仍指派给 %s，请改派给接手的人：\n%s', coalesce(nm, '—'), p_reason, a.login, lines), 2000),
          rcv, coalesce(app_uid(), rcv), 'general')
  returning id into tid;
  perform f_tell(rcv, format('移交 GitHub 议题：%s（%s）手上有 %s 个议题，请在 GitHub 上改派', coalesce(nm, '—'), p_reason, cardinality(issues)), '#/tasks/' || tid, '查看任务');
  return tid;
end $$;
revoke all on function assist_handover(uuid, text, uuid) from public;

create or replace function decide_assist_removal(p_id uuid, p_accept boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare m motion; pg text[]; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into m from motion where id = p_id for update;
  if not found or m.ref_kind <> 'assist_removal' or m.status <> 'effective' or m.director_decision is not null then raise exception '只能对已生效、尚未决定的免去助理岗位建议作决定'; end if;
  update motion set director_decision = case when p_accept then 'accepted' else 'declined' end, decided_note = nt where id = p_id;
  if p_accept then
    with r as (update feedback_route set owner_id = null, updated_by = app_uid(), updated_at = now() where owner_id = m.ref_id returning page)
    select coalesce(array_agg(page order by page), '{}') into pg from r;
    insert into assist_revoke (motion_id, user_id, pages, by_id, note) values (p_id, m.ref_id, pg, app_uid(), nt);
    perform assist_handover(m.ref_id, '免去助理岗位', app_uid());
    perform council_notify(m.ref_id, format('中心负责人决定：根据联席会议第 %s 号决议，免去你的助理岗位，反馈分工已收回%s', m.seq, coalesce('。说明：' || nt, '')));
  else
    perform council_notify(m.ref_id, format('中心负责人决定：联席会议第 %s 号免去助理岗位的建议不予采纳%s', m.seq, coalesce('。说明：' || nt, '')));
  end if;
end $$;

-- ---------- 离开：办理人的任务改派，助理的议题移交 ----------
-- person.left 的数据里可带 user_id、handover_to（接手人）。改派给接手人；没有的给指派人；指派人也不在的给中心负责人
create or replace function f_on_person_left(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid; rcv uuid; t task; nu uuid; nm text;
begin
  u := coalesce(case when e.data->>'user_id' ~ '^[0-9a-f-]{36}$' then (e.data->>'user_id')::uuid end,
                (select user_id from person where id = e.obj_id), (select id from app_user where id = e.obj_id));
  if u is null then return; end if;
  nm := (select name from app_user where id = u);
  rcv := case when e.data->>'handover_to' ~ '^[0-9a-f-]{36}$' then (select id from app_user where id = (e.data->>'handover_to')::uuid and active and id <> u) end;
  for t in select * from task x where x.assignee = u and task_live(x.status)
             and not exists (select 1 from hr_work_item w where w.task_id = x.id) for update loop
    nu := coalesce(rcv, (select id from app_user where id = t.created_by and active and id <> u),
                   (select id from app_user where active and role = 'director' and id <> u order by created_at limit 1));
    if nu is null then continue; end if;
    update task set assignee = nu, status = case when status = 'unclaimed' then 'open' else status end where id = t.id;
    perform f_tell(nu, format('任务改派：%s 已离开，任务「%s」转由你办理', coalesce(nm, '原办理人'), t.title), '#/tasks/' || t.id, '查看任务');
    if t.created_by <> nu then
      perform f_tell(t.created_by, format('任务改派：%s 已离开，你指派的任务「%s」已转给 %s', coalesce(nm, '原办理人'), t.title, (select name from app_user where id = nu)), '#/tasks/' || t.id, '查看任务');
    end if;
  end loop;
  perform assist_handover(u, '离开', rcv);
end $$;
revoke all on function f_on_person_left(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'f_on_person_left', '离开：任务改派给接手人或指派人；助理的 GitHub 议题移交、账号停用')
on conflict do nothing;

-- ---------- 按规则提出免去助理岗位：提议人是让这位助理进入轮转的人（确认其 GitHub 账号的人），不再固定取最早的中心负责人 ----------
create or replace function assist_check_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare u record; s record; m motion; am assist_motion; days numeric := assist_param('assist_overdue_days', 3); lo numeric := assist_param('assist_rate_min', 0.5);
  cool numeric := assist_param('assist_cooldown_days', 28); boss uuid; v_id uuid; why text; k int := 0; nm text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for u in select distinct r.user_id from assist_rows() r join app_user x on x.id = r.user_id where x.active
           union select a.user_id from assist_motion a join motion mm on mm.id = a.motion_id where mm.status in ('proposed','seconded') loop
    select * into s from assist_state(u.user_id);
    select mm.* into m from motion mm where mm.ref_kind = 'assist_removal' and mm.ref_id = u.user_id and mm.status in ('proposed','seconded','voting','passed') order by mm.created_at desc limit 1;
    if found then
      if m.status in ('proposed','seconded') and s.max_overdue <= days and (s.last_rate is null or s.last_rate >= lo) then
        perform motion_auto_withdraw('assist_removal', u.user_id, null);
        update motion set note = '数据已恢复（没有议题逾期超过规定天数，最近一期按期完成率达标），自动撤回' where id = m.id;
        update assist_motion set withdrawn_at = app_now() where motion_id = m.id;
      end if;
      continue;
    end if;
    select * into am from assist_motion where user_id = u.user_id order by created_at desc limit 1;
    if found and am.created_at > app_now() - make_interval(days => cool::int) then continue; end if;
    why := case when s.max_overdue > days then 'overdue'
                when s.last_period is not null and s.last_rate < lo and (am.motion_id is null or am.period_start is null or s.last_period > am.period_start) then 'rate' end;
    if why is null then continue; end if;
    boss := coalesce((select g.confirmed_by from github_account g join app_user x on x.id = g.confirmed_by and x.active where g.user_id = u.user_id and g.confirmed_by <> u.user_id),
                     (select id from app_user where active and role = 'director' and id <> u.user_id order by created_at limit 1));
    if boss is null then continue; end if;
    nm := (select name from app_user where id = u.user_id);
    v_id := motion_auto('assist_removal', u.user_id, null, 'personnel', format('建议免去 %s 的助理岗位', nm),
      format(E'%s 担任助理，指派的 GitHub 议题按期完成情况如下（每期两周，北京时间）：\n%s\n\n依据：%s。\n规则：每个议题自指派起 %s 小时内完成，PR 等待审查期间计时暂停；最近一个结束、有到期议题的一期按期完成率低于 %s%%，或有议题逾期超过 %s 天的，由正则自动提出本议题。\n不记名表决，过半数同意通过；%s 回避表决，可以到会申辩。表决开始前数据恢复的，自动撤回。表决通过、否决期满后，由中心负责人决定；决定免去的，收回其反馈分工。',
        nm, assist_evidence(u.user_id),
        case why when 'overdue' then format('有议题逾期超过 %s 天', days) else format('%s 一期按期完成率 %s%%，低于 %s%%', to_char(s.last_period, 'MM-DD'), round(s.last_rate * 100), round(lo * 100)) end,
        assist_param('assist_hours', 48), round(lo * 100), days, nm),
      boss, array[u.user_id]);
    insert into assist_motion (motion_id, user_id, period_start, reason, created_at)
    values (v_id, u.user_id, case when why = 'rate' then s.last_period else (select period_start from assist_motion where user_id = u.user_id order by created_at desc limit 1) end, why, app_now())
    on conflict (motion_id) do nothing;
    perform notify_sys_link(u.user_id, format('联席会议议题：正则按轮转规则提出「建议免去 %s 的助理岗位」，你可以到会申辩；表决开始前数据恢复的自动撤回', nm), '#/tasks/rotation', '查看轮转');
    k := k + 1;
  end loop;
  return k;
end $$;

-- ---------- 视图：任务加上类型、币数、领取与验收 ----------
create or replace view api.task as
  select id, title, detail, assignee as assignee_id, (select name from app_user where id = t.assignee) as assignee_name, due_date,
    case when can_see_card(card_id) then card_id end as card_id,
    case when can_see_card(card_id) then (select name from fund_card where id = t.card_id) end as card_name,
    status, created_by, (select name from app_user where id = t.created_by) as creator_name, created_at,
    (select name from app_user where id = t.closed_by) as closed_by_name, closed_at, close_note,
    (select count(*) from task_step s where s.task_id = t.id)::int as steps,
    (select count(*) from task_step s where s.task_id = t.id and s.done)::int as steps_done,
    assignee = app_uid() as mine, can_manage_task(t) as can_manage, session_id, progress, progress_at,
    type, (select label from task_type where code = t.type) as type_label, coin, claimed_at, submitted_at, accepted_at, return_note,
    status = 'unclaimed' and (assignee is null or assignee = app_uid()) as can_claim,
    status = 'review' and can_manage_task(t) as can_accept
  from task t
  where app_role() is not null and (
    (assignee = app_uid() and (status = 'open' or not exists (select 1 from hr_work_item w where w.task_id = t.id)))
    or created_by = app_uid() or has_perm('task.assign')
    or (status = 'unclaimed' and assignee is null));
grant select on api.task to app_api;

create or replace view api.task_type as
  select code, label, need_claim, need_accept, coin, sort from task_type where app_role() is not null;
grant select on api.task_type to app_api;

grant execute on function task_live(text), task_status_label(text) to app_api;
