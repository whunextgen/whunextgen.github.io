-- 助理轮转（中心负责人 2026-12-10）：
--   正则的改动由「助理」完成：负责某一块的成员，议题指派给他，用 coding agent 修好后向 finance-portal 分支提 PR。
--   按 PR 周转考评：每个指派的议题 48 小时（日历时间）内完成；PR 开着等审查时计时暂停，被要求修改后到下一次推送前照常计时。
--   做完得名义币；每天 9 点（北京时间）正则私信提醒；长期周转慢的自动向联席会议提出免去助理岗位的议题。
--   另外，成员的反馈被采纳（已修复、已采纳）也得名义币；提交反馈本身不再得币。
--
--   一、GitHub 账号与人：成员在「中心 › 任务 › 轮转」一栏「我的轮转」填自己的 GitHub 账号（人事的信息收集页不动），中心负责人或有 people.manage 的人确认；只认已确认的。
--       账号只有本人、中心负责人和 people.manage 看得到；不往 GitHub 写任何姓名。
--   二、议题和 PR：由现有的 GitHub webhook 收 issues、pull_request、pull_request_review 三类事件，按投递编号去重（github_delivery，
--       键写作 assist:<投递编号>，与协助群通报的键互不影响）。PR 按标题、正文里的 #N（Closes #N、Fixes #N）和分支名里的数字关联议题。
--   三、计时：从指派起 48 小时；改派的，原来的人不再计，新指派的人重新起算；议题以关联 PR 合并或关闭为「完成」结束，
--       关闭为「不处理」「重复」的不计。上线前已指派、未关闭的议题从上线时起算（path_param assist_review_from），上线前的一概不计。
--       重新打开的：完成不满 7 天的那次作废（不计、不发币），按当前指派重新起算。
--   四、每两周一期（token_period）：到期日落在这一期的议题里按期完成的比例；未完成且已过期的件数与最多逾期天数。
--   五、触发免去助理岗位的议题：最近一个结束、有到期议题的一期按期完成率低于 assist_rate_min（50%），或有议题逾期超过
--       assist_overdue_days（3 天）。每人同时只有一份未了结的；上一份提出后 28 天内不再提。表决开始前数据恢复的自动撤回。
--       人员类、不记名、过半数；本人回避表决、可以申辩。生效后由中心负责人决定，决定免去的收回其反馈分工并留记录。
--   六、名义币：按期完成 20，逾期完成 10（完成满 7 天没有重新打开才发，每人每个议题一次）；反馈被采纳 8，每人每季度最多 20 次。

-- ---------- 参数 ----------
insert into path_param (key, value) values
  ('assist_review_from', to_jsonb(now())),
  ('assist_hours', to_jsonb(48)),
  ('assist_overdue_days', to_jsonb(3)),
  ('assist_rate_min', to_jsonb(0.5)),
  ('assist_cooldown_days', to_jsonb(28))
on conflict (key) do nothing;

create function assist_from() returns timestamptz language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'assist_review_from'), 'infinity'::timestamptz) $$;
create function assist_param(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::numeric from path_param where key = p_key), p_default) $$;
create function assist_today() returns date language sql stable as $$ select (app_now() at time zone 'Asia/Shanghai')::date $$;

-- ---------- 一、GitHub 账号 ----------
create table github_account (
  user_id      uuid primary key references app_user(id),
  login        text not null check (login ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  confirmed_at timestamptz,
  confirmed_by uuid references app_user(id),
  updated_at   timestamptz not null default now()
);
create unique index github_account_login on github_account (lower(login));
select seal('github_account');
create trigger audit after insert or update or delete on github_account for each row execute function trg_audit();

create function assist_manager() returns boolean language sql stable security definer set search_path = public as
$$ select app_role() = 'director' or has_perm('people.manage') $$;
create function assist_can_see(p_user uuid) returns boolean language sql stable security definer set search_path = public as
$$ select app_uid() is not null and (p_user = app_uid() or assist_manager()) $$;
-- 已确认的账号对应的人
create function assist_uid(p_login text) returns uuid language sql stable security definer set search_path = public as
$$ select user_id from github_account where lower(login) = lower(p_login) and confirmed_at is not null $$;

-- 本人填写或改自己的 GitHub 账号；改了的要重新确认。写空的即删除
create function set_github_login(p_login text) returns void language plpgsql security definer set search_path = public as $$
declare l text := btrim(regexp_replace(coalesce(p_login, ''), '^@', '')); old github_account; who uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into old from github_account where user_id = app_uid();
  if l = '' then delete from github_account where user_id = app_uid(); return; end if;
  if l !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$' then raise exception 'GitHub 账号只能是字母、数字和连字符，不超过 39 个字符'; end if;
  if exists (select 1 from github_account where lower(login) = lower(l) and user_id <> app_uid()) then raise exception '这个 GitHub 账号已经有人登记，请联系中心负责人核对'; end if;
  if found and lower(old.login) = lower(l) then return; end if;
  insert into github_account (user_id, login) values (app_uid(), l)
  on conflict (user_id) do update set login = excluded.login, confirmed_at = null, confirmed_by = null, updated_at = now();
  for who in select id from app_user where active and role = 'director' loop
    perform notify_user_link(who, format('GitHub 账号待确认：%s 登记了 GitHub 账号，请在任务「轮转」一栏确认', (select name from app_user where id = app_uid())), '#/tasks/rotation', '前往确认');
  end loop;
end $$;

-- 中心负责人或 people.manage 确认；不对的退回（删掉登记，本人重填）
create function confirm_github_login(p_user uuid, p_ok boolean) returns void language plpgsql security definer set search_path = public as $$
declare a github_account;
begin
  if not assist_manager() then raise exception '由中心负责人或有人员维护权限的人确认' using errcode = '42501'; end if;
  select * into a from github_account where user_id = p_user for update;
  if not found then raise exception '这个人还没有登记 GitHub 账号'; end if;
  if coalesce(p_ok, false) then
    update github_account set confirmed_at = now(), confirmed_by = app_uid(), updated_at = now() where user_id = p_user;
    perform notify_user_link(p_user, format('GitHub 账号已确认：%s。指派给这个账号的议题从此计入轮转', a.login), '#/tasks/rotation', '查看轮转');
  else
    delete from github_account where user_id = p_user;
    perform notify_user_link(p_user, format('GitHub 账号未确认：%s 与本人对不上，请在任务「轮转」一栏重新填写', a.login), '#/tasks/rotation', '前往填写');
  end if;
end $$;

create view api.github_account as
  select a.user_id, u.name, a.login, a.confirmed_at, (select name from app_user where id = a.confirmed_by) as confirmed_by_name, a.updated_at,
         (a.user_id = app_uid()) as mine
  from github_account a join app_user u on u.id = a.user_id
  where assist_can_see(a.user_id);
grant select on api.github_account to app_api;

-- ---------- 二、议题和 PR ----------
create table gh_issue (
  number      int primary key check (number > 0),
  title       text not null default '',
  url         text check (url is null or url ~ '^https://github\.com/'),
  state       text not null default 'open' check (state in ('open','closed')),
  state_reason text,
  closed_at   timestamptz,
  assignee    text,                       -- 小写的 GitHub 账号；只认第一位被指派的人
  created_at  timestamptz,
  updated_at  timestamptz not null default now()
);
create table gh_pr (
  number      int primary key check (number > 0),
  title       text not null default '',
  url         text check (url is null or url ~ '^https://github\.com/'),
  author      text,                       -- 小写
  branch      text,
  state       text not null default 'open' check (state in ('open','closed')),
  draft       boolean not null default false,
  changes     boolean not null default false,   -- 审查要求修改，还没有新的推送
  merged_at   timestamptz,
  issues      int[] not null default '{}',
  updated_at  timestamptz not null default now()
);
-- 一次计时：一个议题指派给一个人的一段。ended：dropped 改派或取消指派、excluded 关闭为不处理或重复、voided 完成后 7 天内重新打开
create table assist_item (
  id           uuid primary key default gen_random_uuid(),
  issue        int not null references gh_issue(number),
  login        text not null,
  started_at   timestamptz not null,
  paused_sec   numeric not null default 0,
  paused_since timestamptz,
  finished_at  timestamptz,
  finish_kind  text check (finish_kind in ('merged','completed')),
  ended        text check (ended in ('dropped','excluded','voided')),
  ended_at     timestamptz,
  created_at   timestamptz not null default now()
);
create unique index assist_item_live on assist_item (issue) where finished_at is null and ended is null;
create index assist_item_login on assist_item (lower(login));
select seal('gh_issue', 'gh_pr', 'assist_item');

-- PR 关联的议题：标题和正文里的 #N（Closes #N、Fixes #N 都在内），分支名里以 - _ / # 或 issue 隔开的数字
create function gh_links(p_text text, p_branch text) returns int[] language sql immutable as $$
  select coalesce(array_agg(distinct n order by n), '{}') from (
    select m[1]::int n from regexp_matches(coalesce(p_text, ''), '#([0-9]{1,7})\M', 'g') m
    union select m[1]::int from regexp_matches(coalesce(p_branch, ''), '(?:^|[-_/#]|issue|issues)([0-9]{1,7})(?=$|[-_/.])', 'gi') m
  ) z where n > 0
$$;

-- 到期时间：起算加 48 小时，再加暂停的时间（正在暂停的算到 p_at）
create function assist_due(i assist_item, p_at timestamptz) returns timestamptz language sql stable security definer set search_path = public as $$
  select i.started_at + make_interval(hours => assist_param('assist_hours', 48)::int)
       + make_interval(secs => i.paused_sec + coalesce(extract(epoch from (coalesce(i.finished_at, p_at) - i.paused_since)), 0))
$$;

-- 暂停与恢复：被指派的人提的、关联本议题、开着、不是草稿、没有待改的审查意见的 PR 存在时暂停
create function assist_pause_sync(p_issue int) returns void language plpgsql security definer set search_path = public as $$
declare i assist_item; p boolean;
begin
  select * into i from assist_item where issue = p_issue and finished_at is null and ended is null for update;
  if not found then return; end if;
  p := exists (select 1 from gh_pr r where r.state = 'open' and not r.draft and not r.changes and r.author = lower(i.login) and p_issue = any(r.issues));
  if p and i.paused_since is null then update assist_item set paused_since = app_now() where id = i.id;
  elsif not p and i.paused_since is not null then
    update assist_item set paused_sec = paused_sec + greatest(extract(epoch from app_now() - paused_since), 0), paused_since = null where id = i.id;
  end if;
end $$;

-- 指派：议题开着、有人被指派的，保证有一段计时属于这个人；换了人的，原来那段作废（不计），新的人从现在（不早于上线）起算
create function assist_assign_sync(p_issue int) returns void language plpgsql security definer set search_path = public as $$
declare g gh_issue; i assist_item;
begin
  select * into g from gh_issue where number = p_issue;
  if not found then return; end if;
  select * into i from assist_item where issue = p_issue and finished_at is null and ended is null for update;
  if found and (g.state <> 'open' or g.assignee is null or lower(i.login) <> g.assignee) then
    update assist_item set ended = 'dropped', ended_at = app_now(), paused_since = null where id = i.id;
    i := null;
  end if;
  if g.state = 'open' and g.assignee is not null and i.id is null and app_now() >= assist_from() then
    insert into assist_item (issue, login, started_at) values (p_issue, g.assignee, greatest(app_now(), assist_from()));
  end if;
  perform assist_pause_sync(p_issue);
end $$;

create function assist_finish(p_issue int, p_kind text) returns void language plpgsql security definer set search_path = public as $$
begin
  update assist_item set paused_sec = paused_sec + coalesce(greatest(extract(epoch from app_now() - paused_since), 0), 0), paused_since = null,
         finished_at = app_now(), finish_kind = p_kind
  where issue = p_issue and finished_at is null and ended is null;
end $$;

-- 反馈被采纳：记给提交人。已修复、已采纳的反馈，以及 GitHub 上以「完成」关闭的反馈议题
create function feedback_adopt_award(p_feedback uuid) returns numeric language plpgsql security definer set search_path = public as $$
declare f feedback;
begin
  select * into f from feedback where id = p_feedback;
  if not found then return 0; end if;
  return coin_task_give(f.user_id, 'feedback_adopted', f.id::text, 8, format('反馈第 %s 号被采纳', f.seq));
end $$;

-- 一条议题事件（Worker 已筛过仓库并整理好字段）。p: {kind:'issue', action, number, title, url, state, state_reason, assignee, created_at}
create function assist_issue_event(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; r text := nullif(p->>'state_reason', ''); i assist_item; f record;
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
    else
      perform assist_finish(n, 'completed');
      -- 反馈议题以「完成」关闭，记为已修复
      for f in select id from feedback where issue_number = n loop perform feedback_adopt_award(f.id); end loop;
    end if;
    return;
  end if;
  if a = 'reopened' then
    -- 完成不满 7 天就重新打开的：那次完成作废，不计、不发币
    update assist_item set ended = 'voided', ended_at = app_now()
    where issue = n and ended is null and finished_at is not null and finished_at > app_now() - interval '7 days';
    update gh_issue set closed_at = null where number = n;
  end if;
  perform assist_assign_sync(n);
end $$;

-- 一条 PR 事件。p: {kind:'pr'|'review', action, number, title, body, url, branch, author, draft, state, merged, review_state}
create function assist_pr_event(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; old int[]; links int[] := gh_links(coalesce(p->>'title', '') || E'\n' || coalesce(p->>'body', ''), p->>'branch');
  merged boolean := coalesce((p->>'merged')::boolean, false); x int; chg boolean;
begin
  select issues into old from gh_pr where number = n;
  chg := case when p->>'kind' = 'review' and p->>'review_state' = 'changes_requested' then true
              when a in ('synchronize', 'ready_for_review', 'opened', 'reopened') then false end;
  insert into gh_pr (number, title, url, author, branch, state, draft, changes, merged_at, issues, updated_at)
  values (n, left(coalesce(p->>'title', ''), 300), case when p->>'url' ~ '^https://github\.com/' then p->>'url' end, nullif(lower(p->>'author'), ''), left(p->>'branch', 200),
          case when p->>'state' = 'closed' then 'closed' else 'open' end, coalesce((p->>'draft')::boolean, false), coalesce(chg, false),
          case when merged then app_now() end, links, now())
  on conflict (number) do update set title = excluded.title, url = coalesce(excluded.url, gh_pr.url), author = coalesce(excluded.author, gh_pr.author), branch = excluded.branch,
    state = excluded.state, draft = excluded.draft, changes = coalesce(chg, gh_pr.changes), merged_at = coalesce(gh_pr.merged_at, excluded.merged_at), issues = excluded.issues, updated_at = now();
  if merged then
    foreach x in array links loop perform assist_finish(x, 'merged'); end loop;
  end if;
  foreach x in array (select coalesce(array_agg(distinct y), '{}') from unnest(coalesce(old, '{}') || links) y) loop
    perform assist_pause_sync(x);
  end loop;
end $$;

-- Worker 收到的 GitHub 事件：同一次投递只记一次。返回是否新记
create function assist_github_event(p_delivery text, p_event text, p jsonb) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_delivery, '') = '' or p is null or (p->>'number') !~ '^[0-9]{1,7}$' then return false; end if;
  insert into github_delivery (id) values (left('assist:' || p_delivery, 80)) on conflict do nothing;
  if not found then return false; end if;
  if p->>'kind' = 'issue' then perform assist_issue_event(p);
  elsif p->>'kind' in ('pr', 'review') then perform assist_pr_event(p);
  end if;
  return true;
end $$;

-- 上线时补齐：开着的议题和它们的指派、开着的 PR。issues: [{number,title,url,assignee,created_at}]，prs: [{number,title,body,url,branch,author,draft}]
create function assist_load(p_issues jsonb, p_prs jsonb) returns int language plpgsql security definer set search_path = public as $$
declare x jsonb; k int := 0;
begin
  for x in select * from jsonb_array_elements(coalesce(p_prs, '[]')) loop
    continue when (x->>'number') !~ '^[0-9]{1,7}$';
    perform assist_pr_event(x || jsonb_build_object('kind', 'pr', 'action', 'load', 'state', 'open'));
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p_issues, '[]')) loop
    continue when (x->>'number') !~ '^[0-9]{1,7}$';
    perform assist_issue_event(x || jsonb_build_object('kind', 'issue', 'action', 'load', 'state', 'open'));
    k := k + 1;
  end loop;
  return k;
end $$;
-- 定时任务用：还没补齐的返回 true
create function assist_backfill_needed() returns boolean language sql stable security definer set search_path = public as
$$ select app_uid() is null and not exists (select 1 from path_param where key = 'assist_backfill_at') $$;
create function assist_backfill(p_issues jsonb, p_prs jsonb) returns int language plpgsql security definer set search_path = public as $$
declare k int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  k := assist_load(p_issues, p_prs);
  insert into path_param (key, value) values ('assist_backfill_at', to_jsonb(now())) on conflict (key) do update set value = excluded.value;
  return k;
end $$;
-- 没有 GitHub 令牌时的补齐：中心负责人导入一份清单（格式同上）
create function assist_import(p_issues jsonb, p_prs jsonb default '[]') returns int language plpgsql security definer set search_path = public as $$
declare k int;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人导入' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_issues, '[]')) <> 'array' or jsonb_typeof(coalesce(p_prs, '[]')) <> 'array' then raise exception '清单须是 JSON 数组'; end if;
  k := assist_load(p_issues, p_prs);
  insert into path_param (key, value) values ('assist_backfill_at', to_jsonb(now())) on conflict (key) do update set value = excluded.value;
  return k;
end $$;

-- ---------- 三、四、每段计时与每期按期完成率 ----------
create function assist_rows() returns table (id uuid, issue int, title text, url text, login text, user_id uuid, started_at timestamptz, due_at timestamptz,
  finished_at timestamptz, finish_kind text, paused boolean, on_time boolean, overdue_days numeric, hours_left numeric, period_start date)
language sql stable security definer set search_path = public as $$
  select i.id, i.issue, g.title, g.url, i.login, a.user_id, i.started_at, d.due, i.finished_at, i.finish_kind, i.paused_since is not null,
         case when i.finished_at is not null then i.finished_at <= d.due end,
         case when i.finished_at is null and app_now() > d.due then round(extract(epoch from app_now() - d.due) / 86400, 2) else 0 end,
         case when i.finished_at is null and app_now() <= d.due then round(extract(epoch from d.due - app_now()) / 3600, 2) end,
         token_period((d.due at time zone 'Asia/Shanghai')::date)
  from assist_item i join gh_issue g on g.number = i.issue
  join github_account a on lower(a.login) = lower(i.login) and a.confirmed_at is not null
  cross join lateral (select assist_due(i, app_now()) as due) d
  where i.ended is null and i.started_at >= assist_from()
$$;

-- 每人每期：到期日落在这一期的件数、按期完成的件数。逾期未完成的算未按期
create function assist_periods() returns table (user_id uuid, period_start date, due_n int, ontime_n int, rate numeric, ended boolean)
language sql stable security definer set search_path = public as $$
  select r.user_id, r.period_start, count(*)::int, count(*) filter (where r.on_time)::int,
         round(count(*) filter (where r.on_time)::numeric / count(*), 4), r.period_start + 14 <= assist_today()
  from assist_rows() r
  where r.finished_at is not null or r.overdue_days > 0
  group by r.user_id, r.period_start
$$;

-- 一个人的当前情况：最多逾期天数、最近一个结束且有到期议题的一期
create function assist_state(p_user uuid) returns table (max_overdue numeric, last_period date, last_rate numeric)
language sql stable security definer set search_path = public as $$
  select (select coalesce(max(overdue_days), 0) from assist_rows() where user_id = p_user and finished_at is null),
         p.period_start, p.rate
  from (select 1) one
  left join lateral (select period_start, rate from assist_periods() x where x.user_id = p_user and x.ended and x.due_n > 0 order by period_start desc limit 1) p on true
$$;

create view api.assist_item as
  select r.id, r.issue, r.title, r.url, r.user_id, u.name, r.started_at, r.due_at, r.finished_at, r.finish_kind, r.paused, r.on_time,
         r.overdue_days, r.hours_left, r.period_start,
         case when r.finished_at is not null then case when r.on_time then 'ontime' else 'late' end
              when r.paused then 'paused' when r.overdue_days > 0 then 'overdue' else 'open' end as status
  from assist_rows() r join app_user u on u.id = r.user_id
  where assist_can_see(r.user_id);
grant select on api.assist_item to app_api;

create view api.assist_period as
  select p.user_id, u.name, p.period_start, p.period_start + 13 as period_end, p.due_n, p.ontime_n, p.rate, p.ended
  from assist_periods() p join app_user u on u.id = p.user_id
  where assist_can_see(p.user_id);
grant select on api.assist_period to app_api;

-- ---------- 五、免去助理岗位的议题 ----------
alter table motion drop constraint motion_ref_kind_check;
alter table motion add constraint motion_ref_kind_check check (ref_kind in ('assessment','unit','tier','path','fixed_change','period_report','unit_stall','project_end','removal','trial_appeal','admission','term_review','assist_removal'));

create table assist_motion (
  motion_id    uuid primary key references motion(id),
  user_id      uuid not null references app_user(id),
  period_start date,                 -- 依据的那一期（按完成率触发的）；同一期不再作为依据
  reason       text not null check (reason in ('rate','overdue')),
  created_at   timestamptz not null,
  withdrawn_at timestamptz
);
create table assist_revoke (
  id         uuid primary key default gen_random_uuid(),
  motion_id  uuid not null references motion(id),
  user_id    uuid not null references app_user(id),
  pages      text[] not null default '{}',
  by_id      uuid references app_user(id),
  note       text,
  created_at timestamptz not null default now()
);
select seal('assist_motion', 'assist_revoke');

-- 议题正文：各期完成率、逾期未完成的议题
create function assist_evidence(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select format(E'%s\n\n逾期未完成的议题：\n%s',
    coalesce((select string_agg(format('%s 至 %s：到期 %s 项，按期完成 %s 项，按期完成率 %s%%%s', to_char(p.period_start, 'MM-DD'), to_char(p.period_start + 13, 'MM-DD'),
                p.due_n, p.ontime_n, round(p.rate * 100), case when p.ended then '' else '（本期未结束）' end), E'\n' order by p.period_start)
              from (select * from assist_periods() x where x.user_id = p_user order by period_start desc limit 4) p), '还没有到期的议题'),
    coalesce((select string_agg(format('#%s %s：已逾期 %s 天', r.issue, r.title, to_char(r.overdue_days, 'FM9990.0')), E'\n' order by r.overdue_days desc)
              from assist_rows() r where r.user_id = p_user and r.finished_at is null and r.overdue_days > 0), '无'))
$$;

create function assist_check_tick() returns int language plpgsql security definer set search_path = public as $$
declare u record; s record; m motion; am assist_motion; days numeric := assist_param('assist_overdue_days', 3); lo numeric := assist_param('assist_rate_min', 0.5);
  cool numeric := assist_param('assist_cooldown_days', 28); boss uuid; v_id uuid; why text; k int := 0; nm text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select id into boss from app_user where active and role = 'director' order by created_at limit 1;
  for u in select distinct r.user_id from assist_rows() r join app_user x on x.id = r.user_id where x.active
           union select a.user_id from assist_motion a join motion mm on mm.id = a.motion_id where mm.status in ('proposed','seconded') loop
    select * into s from assist_state(u.user_id);
    select mm.* into m from motion mm where mm.ref_kind = 'assist_removal' and mm.ref_id = u.user_id and mm.status in ('proposed','seconded','voting','passed') order by mm.created_at desc limit 1;
    if found then
      -- 表决开始前数据恢复的：自动撤回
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
    if why is null or boss is null then continue; end if;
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

-- 生效后中心负责人决定。同意的，收回本人的反馈分工并记下
create function decide_assist_removal(p_id uuid, p_accept boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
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
    perform council_notify(m.ref_id, format('中心负责人决定：根据联席会议第 %s 号决议，免去你的助理岗位，反馈分工已收回%s', m.seq, coalesce('。说明：' || nt, '')));
  else
    perform council_notify(m.ref_id, format('中心负责人决定：联席会议第 %s 号免去助理岗位的建议不予采纳%s', m.seq, coalesce('。说明：' || nt, '')));
  end if;
end $$;

do $$
declare d text := pg_get_functiondef('public.motion_apply(uuid, text)'::regprocedure); n text;
begin
  n := regexp_replace(d, E'  elsif m.ref_kind = ''removal'' then',
E'  elsif m.ref_kind = ''assist_removal'' then
    if p_result = ''effective'' then perform council_notify_directors(format(''免去助理岗位的建议待决定：%s 决议已生效，请在议题页决定'', motion_label(m))); end if;
  elsif m.ref_kind = ''removal'' then');
  if n = d then raise exception 'motion_apply 没有改上'; end if;
  execute n;
end $$;

-- 议题视图末尾加一列：中心负责人可以对这份免去助理岗位的建议作决定
do $$
declare d text := pg_get_viewdef('api.council_motion'::regclass, true);
begin
  execute 'create or replace view api.council_motion as ' || regexp_replace(rtrim(d, E'; \n'), '\s+FROM motion m\s+WHERE',
    E', m.ref_kind = ''assist_removal''::text AND m.status = ''effective''::text AND m.director_decision IS NULL AND app_role() = ''director''::text AS can_decide_assist FROM motion m WHERE', 'i');
end $$;

-- 一人一行的总览：当前未完成的、最多逾期、最近几期完成率、议题
create view api.assist_board as
  with who as (
    select user_id from github_account where confirmed_at is not null
    union select owner_id from feedback_route where owner_id is not null
    union select user_id from github_account),
  r as (select * from assist_rows())
  select u.id as user_id, u.name, a.login, a.confirmed_at,
         (select count(*)::int from r where r.user_id = u.id and r.finished_at is null) as open_n,
         (select count(*)::int from r where r.user_id = u.id and r.finished_at is null and r.overdue_days > 0) as overdue_n,
         (select coalesce(max(overdue_days), 0) from r where r.user_id = u.id and r.finished_at is null) as max_overdue_days,
         (select min(due_at) from r where r.user_id = u.id and r.finished_at is null and not r.paused) as next_due,
         (select coalesce(jsonb_agg(jsonb_build_object('period_start', p.period_start, 'due_n', p.due_n, 'ontime_n', p.ontime_n, 'rate', p.rate, 'ended', p.ended) order by p.period_start desc), '[]')
            from (select * from assist_periods() x where x.user_id = u.id order by x.period_start desc limit 4) p) as periods,
         (select coalesce(jsonb_agg(jsonb_build_object('number', g.number, 'title', g.title, 'url', g.url) order by g.number), '[]')
            from gh_pr g where a.confirmed_at is not null and g.author = lower(a.login) and g.state = 'open' and g.changes) as changes_prs,
         (select coalesce(array_agg(f.label order by f.sort), '{}') from feedback_route f where f.owner_id = u.id) as routes,
         (select jsonb_build_object('id', m.id, 'seq', m.seq, 'status', m.status, 'director_decision', m.director_decision) from motion m
            where m.ref_kind = 'assist_removal' and m.ref_id = u.id order by m.created_at desc limit 1) as motion
  from who join app_user u on u.id = who.user_id and u.active
  left join github_account a on a.user_id = u.id
  where assist_can_see(u.id);
grant select on api.assist_board to app_api;

-- ---------- 六、名义币 ----------
insert into coin_task_rule (code, label, amount, quarter_cap, sort) values
  ('issue_ontime',     '指派的议题按期完成（完成满 7 天未重新打开）', 20, null, 71),
  ('issue_late',       '指派的议题逾期完成（完成满 7 天未重新打开）', 10, null, 72),
  ('feedback_adopted', '反馈被采纳（已修复、已采纳）',               8, 20,   73)
on conflict (code) do nothing;
-- 提交反馈本身不再得币（原「反馈转成议题」一项停发）
update coin_task_rule set label = '反馈转成议题（2026-12-10 起不再发，改为反馈被采纳得币）' where code = 'feedback';
do $$
declare d text := pg_get_functiondef('public.coin_task_tick()'::regprocedure); n text;
begin
  n := regexp_replace(d, E'\\n[ ]*perform coin_task_give\\(f\\.user_id, ''feedback'', f\\.id::text, 6\\)[^\\n]*', '');
  if n = d then raise exception 'coin_task_tick 里找不到反馈转成议题一项'; end if;
  -- 正则按轮转规则自动提出的免去助理岗位议题：提案人只是挂名的中心负责人，不发「提案列入议程」的 20 名义币。
  -- 其他自动列入的议题（研究单元、课题档次等）提案人是申请人本人，照旧发
  d := n;
  n := replace(d, $x$from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and$x$,
                  $x$from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and m.ref_kind is distinct from 'assist_removal' and$x$);
  if n = d then raise exception 'coin_task_tick 里找不到提案列入议程一项'; end if;
  execute n;
end $$;

create function assist_award_tick() returns int language plpgsql security definer set search_path = public as $$
declare r record; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select x.* from assist_rows() x where x.finished_at is not null and x.finished_at <= app_now() - interval '7 days'
             and not exists (select 1 from coin_task_award w where w.user_id = x.user_id and w.code in ('issue_ontime','issue_late') and w.source_key = 'issue:' || x.issue) loop
    perform coin_task_give(r.user_id, case when r.on_time then 'issue_ontime' else 'issue_late' end, 'issue:' || r.issue,
      case when r.on_time then 20 else 10 end, format('议题 #%s %s', r.issue, case when r.on_time then '按期完成' else '逾期完成' end));
    k := k + 1;
  end loop;
  return k;
end $$;

-- ---------- 七、反馈关闭时选一种：已修复、已采纳、不需要改、重复 ----------
alter table feedback_reply add column close_kind text check (close_kind in ('fixed','adopted','wontfix','duplicate'));
drop function submit_feedback_reply(uuid, text, boolean);
create function submit_feedback_reply(p_feedback uuid, p_body text, p_close boolean default false, p_kind text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); r text; f feedback; i uuid; k text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback;
  if not found then raise exception '没有这条反馈'; end if;
  r := feedback_reply_role(p_feedback);
  if r is null then raise exception '只有这条反馈的负责人和中心负责人可以回复' using errcode = '42501'; end if;
  if b = '' then raise exception '请写下回复内容'; end if;
  if length(b) > 4000 then raise exception '回复不超过 4000 字'; end if;
  if k is not null and k not in ('fixed','adopted','wontfix','duplicate') then raise exception '关闭方式只能是已修复、已采纳、不需要改、重复'; end if;
  if k is not null and not coalesce(p_close, false) then raise exception '只有回复并关闭时选关闭方式'; end if;
  if coalesce(p_close, false) then k := coalesce(k, 'fixed'); end if;
  if exists (select 1 from feedback_reply where feedback_id = p_feedback and author_id = app_uid() and body = b and created_at > now() - interval '10 minutes')
    then raise exception '刚刚提交过同样的回复'; end if;
  if (select count(*) from feedback_reply where author_id = app_uid() and created_at > now() - interval '1 hour') >= 60
    then raise exception '一小时内回复太多了，请稍后再试'; end if;
  insert into feedback_reply (feedback_id, body, close, author_id, author_role, close_kind)
  values (p_feedback, b, coalesce(p_close, false), app_uid(), r, k) returning id into i;
  if k in ('fixed', 'adopted') then perform feedback_adopt_award(p_feedback); end if;
  return i;
end $$;
select expose('submit_feedback_reply(uuid, text, boolean, text)');

-- 定时任务关闭议题时用的 state_reason：不需要改记为 not_planned，重复记为 duplicate，其余 completed
create function feedback_close_reason(p_reply uuid) returns text language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return (select case close_kind when 'wontfix' then 'not_planned' when 'duplicate' then 'duplicate' else 'completed' end from feedback_reply where id = p_reply);
end $$;

-- ---------- 八、每天 9 点（北京时间）的提醒 ----------
create table assist_remind_sent (
  user_id uuid not null references app_user(id),
  day     date not null,
  kind    text not null check (kind in ('self','director')),
  outbox_id bigint,
  primary key (user_id, day, kind)
);
select seal('assist_remind_sent');

create function assist_line(p_issue int, p_title text, p_paused boolean, p_over numeric, p_left numeric) returns text language sql immutable as $$
  select format('#%s %s · %s', p_issue, left(p_title, 60),
    case when p_paused then '等待审查，计时暂停'
         when p_over > 0 then format('已逾期 %s 天', ceil(p_over)::int)
         else format('剩 %s 小时', greatest(ceil(coalesce(p_left, 0)), 1)::int) end)
$$;

create function assist_remind_card(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare items text[]; prs text[]; late int;
begin
  select coalesce(array_agg(assist_line(r.issue, r.title, r.paused, r.overdue_days, r.hours_left) order by r.overdue_days desc, r.due_at), '{}'), count(*) filter (where r.overdue_days > 0)
    into items, late from assist_rows() r where r.user_id = p_user and r.finished_at is null;
  select coalesce(array_agg(format('#%s %s', g.number, left(g.title, 60)) order by g.number), '{}') into prs
    from gh_pr g join github_account a on a.user_id = p_user and a.confirmed_at is not null and g.author = lower(a.login)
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

create function assist_remind_tick() returns int language plpgsql security definer set search_path = public as $$
declare u record; c jsonb; v bigint; k int := 0; lines text[]; d record;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' then return 0; end if;
  for u in select x.id, coalesce(x.feishu_union_id, x.feishu_open_id) as oid from app_user x
           where x.active and coalesce(x.feishu_union_id, x.feishu_open_id) is not null
             and exists (select 1 from github_account a where a.user_id = x.id and a.confirmed_at is not null)
             and not exists (select 1 from assist_remind_sent s where s.user_id = x.id and s.day = assist_today() and s.kind = 'self') loop
    c := assist_remind_card(u.id);
    continue when c is null;
    insert into feishu_outbox (target, payload, user_id)
    values (u.oid, jsonb_build_object('text', (c->>'title') || '：' || array_to_string(array(select jsonb_array_elements_text(c->'sections'->0->'items')), '；'),
                                      'card', c, 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), u.id)
    returning id into v;
    insert into assist_remind_sent (user_id, day, kind, outbox_id) values (u.id, assist_today(), 'self', v);
    k := k + 1;
  end loop;
  -- 中心负责人：有逾期的，一天一张汇总，按人列
  select coalesce(array_agg(format('%s：%s', x.name, x.items) order by x.name), '{}') into lines from (
    select au.name, string_agg(format('#%s %s（已逾期 %s 天）', r.issue, left(r.title, 40), ceil(r.overdue_days)::int), '；' order by r.overdue_days desc) items
    from assist_rows() r join app_user au on au.id = r.user_id
    where r.finished_at is null and r.overdue_days > 0 group by au.name) x;
  if cardinality(lines) > 0 then
    for d in select x.id, coalesce(x.feishu_union_id, x.feishu_open_id) as oid from app_user x
             where x.active and x.role = 'director' and coalesce(x.feishu_union_id, x.feishu_open_id) is not null
               and not exists (select 1 from assist_remind_sent s where s.user_id = x.id and s.day = assist_today() and s.kind = 'director') loop
      c := jsonb_build_object('title', '轮转：逾期议题汇总', 'tone', 'back', 'tag', '已逾期',
        'sections', jsonb_build_array(jsonb_build_object('title', '按人列', 'items', to_jsonb(lines))),
        'buttons', jsonb_build_array(jsonb_build_object('text', '查看轮转', 'url', '#/tasks/rotation', 'primary', true)));
      insert into feishu_outbox (target, payload, user_id)
      values (d.oid, jsonb_build_object('text', '轮转：逾期议题汇总：' || array_to_string(lines, '；'), 'card', c, 'by', '正则',
                                        'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), d.id)
      returning id into v;
      insert into assist_remind_sent (user_id, day, kind, outbox_id) values (d.id, assist_today(), 'director', v);
      k := k + 1;
    end loop;
  end if;
  return k;
end $$;

-- 定时任务一轮：发币、检查是否提出或撤回议题、提醒
create function assist_tick() returns int language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return assist_award_tick() + assist_check_tick() + assist_remind_tick();
end $$;

select expose('set_github_login(text)', 'confirm_github_login(uuid, boolean)', 'assist_github_event(text, text, jsonb)', 'assist_backfill_needed()',
  'assist_backfill(jsonb, jsonb)', 'assist_import(jsonb, jsonb)', 'decide_assist_removal(uuid, boolean, text)', 'feedback_close_reason(uuid)',
  'assist_tick()', 'assist_award_tick()', 'assist_check_tick()', 'assist_remind_tick()');
do $$ declare f text; begin
  foreach f in array array['assist_from()', 'assist_param(text, numeric)', 'assist_manager()', 'assist_can_see(uuid)', 'assist_uid(text)', 'assist_due(assist_item, timestamptz)',
    'assist_pause_sync(int)', 'assist_assign_sync(int)', 'assist_finish(int, text)', 'feedback_adopt_award(uuid)', 'assist_issue_event(jsonb)', 'assist_pr_event(jsonb)',
    'assist_load(jsonb, jsonb)', 'assist_rows()', 'assist_periods()', 'assist_state(uuid)', 'assist_evidence(uuid)', 'assist_remind_card(uuid)'] loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;
-- 视图里用到的函数要能被接口角色调用（视图以属主身份读表，函数照常检查调用者）
grant execute on function assist_from(), assist_param(text, numeric), assist_today(), assist_manager(), assist_can_see(uuid), assist_rows(), assist_periods(), assist_due(assist_item, timestamptz) to app_api;
