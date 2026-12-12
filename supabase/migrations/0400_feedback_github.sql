-- f 线（反馈与开发）一：反馈转议题失败有人知道、能重提；议题删除或转移同步回来；PR 只认关联关键字；
-- GitHub 账号按数字编号认人；网站新闻 PR 的合并经 webhook 回来；反馈分工的页面与函数用同一权限点。
-- 每处状态变化写 object_event（obj_kind：feedback、feedback_route、gh_issue、github_account）。

-- ---------- 公用：通知一个人（有办事人时以办事人身份，定时任务里以正则身份） ----------
create or replace function f_tell(p_user uuid, p_text text, p_url text default null, p_btn text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  if app_uid() is null then perform notify_sys_link(p_user, p_text, p_url, p_btn);
  else perform notify_user_link(p_user, p_text, p_url, p_btn); end if;
end $$;
revoke all on function f_tell(uuid, text, text, text) from public;

-- 持有某权限点的在用账号（基础角色 + 有效的全中心授权），供待办和通知找人
create or replace function f_perm_holders(p_perm text) returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from app_user a join rbac_role r on r.code = a.role join rbac_role_perm rp on rp.role_id = r.id
  where a.active and rp.perm = p_perm
  union
  select a.id from app_user a join rbac_grant g on g.user_id = a.id join rbac_role_perm rp on rp.role_id = g.role_id
  where a.active and rp.perm = p_perm and g.revoked_at is null and g.project_id is null and g.card_id is null
    and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today())
$$;
revoke all on function f_perm_holders(text) from public;

-- ---------- 一、反馈分工：页面和函数都看 feedback.route ----------
insert into rbac_perm (code, name, grp, scope, sort) values
  ('feedback.route', '调整反馈分工，重提转议题失败的反馈', '规则与系统', 'global', 75)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm) select r.id, 'feedback.route' from rbac_role r where r.code = 'director' on conflict do nothing;

create or replace function set_feedback_route(p_page text, p_owner uuid)
returns void language plpgsql security definer set search_path = public as $$
declare old uuid;
begin
  perform need_perm('feedback.route');
  if p_owner is not null and not exists (select 1 from app_user where id = p_owner and active) then raise exception '负责人须是在用的账号'; end if;
  select owner_id into old from feedback_route where page = p_page for update;
  if not found then raise exception '没有这个页面'; end if;
  update feedback_route set owner_id = p_owner, updated_by = app_uid(), updated_at = now() where page = p_page;
  if old is distinct from p_owner then
    perform emit_event('feedback_route', null, 'owner_changed', old::text, p_owner::text, jsonb_build_object('page', p_page));
  end if;
end $$;

create or replace view api.feedback_route as
  select r.page, r.label, r.owner_id, u.name as owner_name, r.sort, b.name as updated_by_name, r.updated_at,
         has_perm('feedback.route') as can_edit
  from feedback_route r left join app_user u on u.id = r.owner_id left join app_user b on b.id = r.updated_by
  where app_role() is not null;
grant select on api.feedback_route to app_api;

-- ---------- 二、反馈转议题：满 10 次放弃时通知负责人和中心负责人，排着的回复不再挂着；可重提 ----------
alter table feedback add column if not exists issue_gave_up_at timestamptz;
alter table feedback add column if not exists issue_retry_by uuid references app_user(id);
-- 上线前已经停下的，补记停下的时间（不补发通知）
update feedback set issue_gave_up_at = coalesce(tried_at, now()) where issue_number is null and tries >= 10 and issue_gave_up_at is null;

-- 回复挂在没建成的议题上时记的原因；重提成功后按这个原因把回复放回队列
create or replace function feedback_no_issue_note() returns text language sql immutable as $$ select '议题没有建成，回复没有发出'::text $$;

create or replace function trg_feedback_issue_state() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.issue_number is not null and old.issue_number is null then
    perform emit_event('feedback', new.id, 'issue_opened', 'pending', 'issued', jsonb_build_object('seq', new.seq, 'number', new.issue_number));
  elsif new.issue_number is null and new.tries >= 10 and (old.tries < 10 or old.issue_number is not null) then
    update feedback set issue_gave_up_at = now() where id = new.id;
    perform emit_event('feedback', new.id, 'issue_failed', case when old.issue_number is not null then 'issued' else 'pending' end, 'failed',
      jsonb_build_object('seq', new.seq, 'tries', new.tries, 'error', new.last_error, 'old_number', old.issue_number));
  end if;
  return null;
end $$;
drop trigger if exists feedback_issue_state on feedback;
create trigger feedback_issue_state after update of tries, issue_number on feedback for each row execute function trg_feedback_issue_state();

create or replace function trg_feedback_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('feedback', new.id, 'created', null, 'pending', jsonb_build_object('seq', new.seq, 'page', new.page));
  return null;
end $$;
drop trigger if exists feedback_created on feedback;
create trigger feedback_created after insert on feedback for each row execute function trg_feedback_created();

-- 转议题失败：告诉分工负责人和有 feedback.route 的人；挂着的回复记为未发出并告诉回复人
create or replace function f_on_feedback_issue_failed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback; u uuid; r record; txt text;
begin
  select * into f from feedback where id = e.obj_id;
  if not found then return; end if;
  txt := format('反馈转议题没有成功：第 %s 号反馈%s（原因：%s）。可在「反馈 › 分工」重新提交', f.seq,
    case when e.data->>'old_number' is not null then format('原来的议题 #%s 已不在本仓库', e.data->>'old_number') else format('试了 %s 次没能在 GitHub 建成议题', f.tries) end,
    coalesce(f.last_error, '未知'));
  for u in select x from (select feedback_owner_id(f.page) x union select * from f_perm_holders('feedback.route')) s where x is not null loop
    perform f_tell(u, txt, '#/feedback/routes', '去重新提交');
  end loop;
  for r in update feedback_reply set status = 'failed', last_error = feedback_no_issue_note(), tried_at = now()
           where feedback_id = f.id and status = 'queued' and comment_id is null returning author_id loop
    perform f_tell(r.author_id, format('反馈回复没有发出：第 %s 号反馈的议题没有建成，你的回复先不发。重新提交转议题成功后会自动补发', f.seq), '#/feedback', '查看反馈');
  end loop;
end $$;
revoke all on function f_on_feedback_issue_failed(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('feedback', 'issue_failed', 'f_on_feedback_issue_failed', '转议题失败：通知分工负责人和中心负责人，挂着的回复记为未发出')
on conflict do nothing;

-- 议题没建成时不收新回复
create or replace function trg_feedback_reply_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from feedback where id = new.feedback_id and issue_number is null and issue_gave_up_at is not null) then
    raise exception '这条反馈还没有转成 GitHub 议题，回复发不出去。请先在「反馈 › 分工」重新提交转议题';
  end if;
  return new;
end $$;
drop trigger if exists feedback_reply_guard on feedback_reply;
create trigger feedback_reply_guard before insert on feedback_reply for each row execute function trg_feedback_reply_guard();

create or replace function retry_feedback_issue(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_id for update;
  if not found then raise exception '没有这条反馈'; end if;
  if not (has_perm('feedback.route') or feedback_owner_id(f.page) = app_uid()) then
    raise exception '由这条反馈的负责人或有反馈分工权限的人重新提交' using errcode = '42501';
  end if;
  if f.issue_number is not null then raise exception '这条反馈已经转成议题 #%', f.issue_number; end if;
  if f.issue_gave_up_at is null then raise exception '这条反馈还在自动重试，不用重新提交'; end if;
  update feedback set tries = 0, tried_at = null, last_error = null, issue_gave_up_at = null, issue_retry_by = app_uid() where id = p_id;
  update feedback_reply set status = 'queued', tries = 0, tried_at = null, last_error = null
  where feedback_id = p_id and status = 'failed' and comment_id is null and last_error = feedback_no_issue_note();
  perform emit_event('feedback', p_id, 'issue_retry', 'failed', 'pending', jsonb_build_object('seq', f.seq));
end $$;
select expose('retry_feedback_issue(uuid)');

create or replace view api.feedback_issue_failed as
  select f.id, f.seq, f.body, f.page, f.page_title, u.name as user_name, o.name as owner_name, f.tries, f.last_error, f.issue_gave_up_at as gave_up_at,
         (has_perm('feedback.route') or feedback_owner_id(f.page) = app_uid()) as can_retry
  from feedback f join app_user u on u.id = f.user_id left join app_user o on o.id = feedback_owner_id(f.page)
  where f.issue_number is null and f.issue_gave_up_at is not null
    and app_uid() is not null and (has_perm('feedback.route') or feedback_owner_id(f.page) = app_uid());
grant select on api.feedback_issue_failed to app_api;

-- 审计：反馈、回复、分工
do $$ declare t text; begin
  foreach t in array array['feedback', 'feedback_reply', 'feedback_route'] loop
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after insert or update or delete on %I for each row execute function trg_audit()', t);
  end loop;
end $$;

-- ---------- 三、GitHub 账号按数字编号认人；离开或免岗后停用 ----------
alter table github_account add column if not exists gh_id bigint;
alter table github_account add column if not exists active boolean not null default true;
alter table github_account add column if not exists inactive_at timestamptz;
alter table github_account add column if not exists inactive_reason text;
create unique index if not exists github_account_gh_id on github_account (gh_id) where gh_id is not null;
alter table gh_issue add column if not exists id uuid not null default gen_random_uuid();
alter table gh_issue add column if not exists assignee_id bigint;
alter table gh_pr add column if not exists author_id bigint;

-- GitHub 推来的（编号, 登录名）：第一次见到就把编号绑到同名的登记上；编号已绑、登录名变了的，登录名跟着改，
-- 轮转条目、议题、PR 上记的旧登录名一并改，计时不断
create or replace function gh_bind(p_id bigint, p_login text) returns void
language plpgsql security definer set search_path = public as $$
declare a github_account; l text := lower(nullif(btrim(coalesce(p_login, '')), '')); old text;
begin
  if p_id is null or p_id <= 0 or l is null or l !~ '^[a-z0-9][a-z0-9-]{0,38}$' then return; end if;
  select * into a from github_account where gh_id = p_id for update;
  if found then
    old := lower(a.login);
    if old = l then return; end if;
    if exists (select 1 from github_account where lower(login) = l and user_id <> a.user_id) then return; end if;
    update assist_item set login = l where lower(login) = old;
    update gh_issue set assignee = l where assignee = old;
    update gh_pr set author = l where author = old;
    update github_account set login = l, updated_at = now() where user_id = a.user_id;
    perform emit_event('github_account', a.user_id, 'renamed', old, l, jsonb_build_object('gh_id', p_id));
    return;
  end if;
  update github_account set gh_id = p_id, updated_at = now() where lower(login) = l and gh_id is null returning * into a;
  if found then perform emit_event('github_account', a.user_id, 'bound', null, l, jsonb_build_object('gh_id', p_id)); end if;
end $$;
revoke all on function gh_bind(bigint, text) from public;

create or replace function set_github_login(p_login text)
returns void language plpgsql security definer set search_path = public as $$
declare l text := btrim(regexp_replace(coalesce(p_login, ''), '^@', '')); old github_account; who uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into old from github_account where user_id = app_uid();
  if l = '' then
    delete from github_account where user_id = app_uid();
    if old.user_id is not null then perform emit_event('github_account', app_uid(), 'cleared', old.login, null); end if;
    return;
  end if;
  if l !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$' then raise exception 'GitHub 账号只能是字母、数字和连字符，不超过 39 个字符'; end if;
  if exists (select 1 from github_account where lower(login) = lower(l) and user_id <> app_uid()) then raise exception '这个 GitHub 账号已经有人登记，请联系中心负责人核对'; end if;
  if old.user_id is not null and lower(old.login) = lower(l) and old.active then return; end if;
  -- 换了登录名的，旧的数字编号不再算数，等 GitHub 推来新编号再绑
  insert into github_account (user_id, login) values (app_uid(), l)
  on conflict (user_id) do update set login = excluded.login, confirmed_at = null, confirmed_by = null, active = true, inactive_at = null, inactive_reason = null,
    gh_id = case when lower(github_account.login) = lower(excluded.login) then github_account.gh_id end, updated_at = now();
  perform emit_event('github_account', app_uid(), 'registered', old.login, l);
  for who in select id from app_user where active and role = 'director' loop
    perform notify_user_link(who, format('GitHub 账号待确认：%s 登记了 GitHub 账号，请在任务「轮转」一栏确认', (select name from app_user where id = app_uid())), '#/tasks/rotation', '前往确认');
  end loop;
end $$;

create or replace function confirm_github_login(p_user uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a github_account;
begin
  if not assist_manager() then raise exception '由中心负责人或有人员维护权限的人确认' using errcode = '42501'; end if;
  select * into a from github_account where user_id = p_user for update;
  if not found then raise exception '这个人还没有登记 GitHub 账号'; end if;
  if coalesce(p_ok, false) then
    update github_account set confirmed_at = now(), confirmed_by = app_uid(), active = true, inactive_at = null, inactive_reason = null, updated_at = now() where user_id = p_user;
    perform emit_event('github_account', p_user, 'confirmed', 'pending', 'confirmed', jsonb_build_object('login', a.login));
    perform notify_user_link(p_user, format('GitHub 账号已确认：%s。指派给这个账号的议题从此计入轮转', a.login), '#/tasks/rotation', '查看轮转');
  else
    delete from github_account where user_id = p_user;
    perform emit_event('github_account', p_user, 'rejected', 'pending', null, jsonb_build_object('login', a.login));
    perform notify_user_link(p_user, format('GitHub 账号未确认：%s 与本人对不上，请在任务「轮转」一栏重新填写', a.login), '#/tasks/rotation', '前往填写');
  end if;
end $$;

create or replace function assist_uid(p_login text) returns uuid language sql stable security definer set search_path = public as $$
  select user_id from github_account where lower(login) = lower(p_login) and confirmed_at is not null and active
$$;

-- 轮转只算在用的登记（停用的离开或免岗，不再计）
create or replace function assist_rows()
returns table(id uuid, issue integer, title text, url text, login text, user_id uuid, started_at timestamptz, due_at timestamptz, finished_at timestamptz,
              finish_kind text, paused boolean, on_time boolean, overdue_days numeric, hours_left numeric, period_start date)
language sql stable security definer set search_path = public as $$
  select i.id, i.issue, g.title, g.url, i.login, a.user_id, i.started_at, d.due, i.finished_at, i.finish_kind, i.paused_since is not null,
         case when i.finished_at is not null then i.finished_at <= d.due end,
         case when i.finished_at is null and app_now() > d.due then round(extract(epoch from app_now() - d.due) / 86400, 2) else 0 end,
         case when i.finished_at is null and app_now() <= d.due then round(extract(epoch from d.due - app_now()) / 3600, 2) end,
         token_period((d.due at time zone 'Asia/Shanghai')::date)
  from assist_item i join gh_issue g on g.number = i.issue
  join github_account a on lower(a.login) = lower(i.login) and a.confirmed_at is not null and a.active
  cross join lateral (select assist_due(i, app_now()) as due) d
  where i.ended is null and i.started_at >= assist_from()
$$;

create or replace function assist_remind_card(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare items text[]; prs text[]; late int;
begin
  select coalesce(array_agg(assist_line(r.issue, r.title, r.paused, r.overdue_days, r.hours_left) order by r.overdue_days desc, r.due_at), '{}'), count(*) filter (where r.overdue_days > 0)
    into items, late from assist_rows() r where r.user_id = p_user and r.finished_at is null;
  select coalesce(array_agg(format('#%s %s', g.number, left(g.title, 60)) order by g.number), '{}') into prs
    from gh_pr g join github_account a on a.user_id = p_user and a.confirmed_at is not null and a.active and g.author = lower(a.login)
    where g.state = 'open' and g.changes;
  if cardinality(items) = 0 and cardinality(prs) = 0 then return null; end if;
  return jsonb_build_object('title', case when late > 0 then '轮转提醒：有议题已逾期' else '轮转提醒' end,
    'tone', case when late > 0 then 'back' else 'remind' end, 'tag', case when late > 0 then '已逾期' else '提醒' end,
    'fields', jsonb_build_array(jsonb_build_array('未完成的议题', cardinality(items)::text), jsonb_build_array('已逾期', late::text)),
    'sections', jsonb_build_array(jsonb_build_object('title', '指派给你的议题', 'items', to_jsonb(items)),
                                  jsonb_build_object('title', '要求修改、等你推送的 PR', 'items', to_jsonb(prs))),
    'body', format('每个议题自指派起 %s 小时内完成；PR 等待审查时计时暂停，被要求修改后到下一次推送前照常计时。', assist_param('assist_hours', 48)),
    'buttons', jsonb_build_array(jsonb_build_object('text', '查看轮转', 'url', '#/tasks/rotation', 'primary', true)));
end $$;

create or replace view api.github_account as
  select a.user_id, u.name, a.login, a.confirmed_at, (select name from app_user where id = a.confirmed_by) as confirmed_by_name, a.updated_at,
         a.user_id = app_uid() as mine, a.gh_id, a.active, a.inactive_at, a.inactive_reason
  from github_account a join app_user u on u.id = a.user_id
  where assist_can_see(a.user_id);
grant select on api.github_account to app_api;

-- ---------- 四、PR 只认关联关键字：closes / fixes / resolves 记完成，refs 只用于暂停计时 ----------
create or replace function gh_links(p_text text, p_branch text) returns int[]
language sql immutable as $$
  select coalesce(array_agg(distinct n order by n), '{}') from (
    select m[1]::int n from regexp_matches(coalesce(p_text, ''),
      '(?:^|[^A-Za-z0-9_])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|references?)\s*:?\s+#([0-9]{1,7})\M', 'gi') m
  ) z where n > 0
$$;
create or replace function gh_closes(p_text text) returns int[]
language sql immutable as $$
  select coalesce(array_agg(distinct n order by n), '{}') from (
    select m[1]::int n from regexp_matches(coalesce(p_text, ''),
      '(?:^|[^A-Za-z0-9_])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#([0-9]{1,7})\M', 'gi') m
  ) z where n > 0
$$;

create or replace function assist_pr_event(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; old int[]; txt text := coalesce(p->>'title', '') || E'\n' || coalesce(p->>'body', '');
  links int[] := gh_links(txt, p->>'branch'); closes int[] := gh_closes(txt);
  merged boolean := coalesce((p->>'merged')::boolean, false); x int; chg boolean; was gh_pr;
begin
  select * into was from gh_pr where number = n;
  old := was.issues;
  chg := case when p->>'kind' = 'review' and p->>'review_state' = 'changes_requested' then true
              when a in ('synchronize', 'ready_for_review', 'opened', 'reopened') then false end;
  insert into gh_pr (number, title, url, author, author_id, branch, state, draft, changes, merged_at, issues, updated_at)
  values (n, left(coalesce(p->>'title', ''), 300), case when p->>'url' ~ '^https://github\.com/' then p->>'url' end, nullif(lower(p->>'author'), ''),
          case when p->>'author_id' ~ '^[0-9]{1,18}$' then (p->>'author_id')::bigint end, left(p->>'branch', 200),
          case when p->>'state' = 'closed' then 'closed' else 'open' end, coalesce((p->>'draft')::boolean, false), coalesce(chg, false),
          case when merged then app_now() end, links, now())
  on conflict (number) do update set title = excluded.title, url = coalesce(excluded.url, gh_pr.url), author = coalesce(excluded.author, gh_pr.author),
    author_id = coalesce(excluded.author_id, gh_pr.author_id), branch = excluded.branch,
    state = excluded.state, draft = excluded.draft, changes = coalesce(chg, gh_pr.changes), merged_at = coalesce(gh_pr.merged_at, excluded.merged_at), issues = excluded.issues, updated_at = now();
  if merged then
    foreach x in array closes loop perform assist_finish(x, 'merged'); end loop;
  end if;
  foreach x in array (select coalesce(array_agg(distinct y), '{}') from unnest(coalesce(old, '{}') || links) y) loop
    perform assist_pause_sync(x);
  end loop;
end $$;

-- ---------- 五、议题被删除或转到别的仓库：轮转计时结束；反馈议题记为转议题失败，进重提清单 ----------
create or replace function gh_issue_gone(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; g gh_issue; f feedback; nu text := case when p->>'new_url' ~ '^https://github\.com/' then p->>'new_url' end;
begin
  update gh_issue set state = 'closed', state_reason = a, closed_at = coalesce(closed_at, app_now()), updated_at = now() where number = n returning * into g;
  update assist_item set ended = 'excluded', ended_at = app_now(), paused_since = null where issue = n and finished_at is null and ended is null;
  if g.number is not null then
    perform emit_event('gh_issue', g.id, a, 'open', a, jsonb_build_object('number', n, 'new_url', nu));
  end if;
  for f in select * from feedback where issue_number = n loop
    update feedback set issue_number = null, issue_url = null, tries = greatest(tries + 1, 10), tried_at = now(),
      last_error = case when a = 'deleted' then format('议题 #%s 已在 GitHub 上删除', n) else format('议题 #%s 已转到别的仓库%s', n, coalesce('：' || nu, '')) end
    where id = f.id;
  end loop;
end $$;
revoke all on function gh_issue_gone(jsonb) from public;

create or replace function assist_github_event(p_delivery text, p_event text, p jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int; before gh_issue; after gh_issue;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_delivery, '') = '' or p is null or (p->>'number') !~ '^[0-9]{1,7}$' then return false; end if;
  insert into github_delivery (id) values (left('assist:' || p_delivery, 80)) on conflict do nothing;
  if not found then return false; end if;
  n := (p->>'number')::int;
  if p->>'kind' = 'issue' then
    if p->>'assignee_id' ~ '^[0-9]{1,18}$' then perform gh_bind((p->>'assignee_id')::bigint, p->>'assignee'); end if;
    if p->>'action' in ('deleted', 'transferred') then perform gh_issue_gone(p); return true; end if;
    select * into before from gh_issue where number = n;
    perform assist_issue_event(p);
    update gh_issue set assignee_id = case when p->>'assignee_id' ~ '^[0-9]{1,18}$' then (p->>'assignee_id')::bigint end where number = n returning * into after;
    if after.number is not null and (before.number is null or before.state is distinct from after.state or before.assignee is distinct from after.assignee) then
      perform emit_event('gh_issue', after.id,
        case when before.number is null then 'opened' when before.state is distinct from after.state then case when after.state = 'closed' then 'closed' else 'reopened' end else 'assigned' end,
        before.state, after.state, jsonb_build_object('number', n, 'assignee', after.assignee, 'reason', after.state_reason));
    end if;
  elsif p->>'kind' in ('pr', 'review') then
    if p->>'author_id' ~ '^[0-9]{1,18}$' then perform gh_bind((p->>'author_id')::bigint, p->>'author'); end if;
    perform assist_pr_event(p);
  end if;
  return true;
end $$;

-- ---------- 六、网站新闻 PR：合并或关闭经 webhook 回来（定时查询只作兜底） ----------
create or replace function promotion_website_hook(p_number int, p_branch text, p_merged boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from promotion where site_pr_number = p_number and site_state = 'pr_open'
    and coalesce(p_branch, '') = 'news/promotion-' || seq;
  if not found then return false; end if;
  perform promotion_website_pr(p.id, case when p_merged then 'merged' else 'closed' end);
  return true;
end $$;
select expose('promotion_website_hook(int, text, boolean)');
