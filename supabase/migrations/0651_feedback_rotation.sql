-- 反馈改为轮转分派（中心负责人 2026-12-17「不分岗位，轮转修 issue」）
--   一、反馈不再按页面分给岗位。转成议题时（feedback_todo 取到这一条时）从轮转池里定负责人，存在反馈上（owner_id、owner_via、owner_at），
--       以后不变；回复权限、待办、协助群 @ 都读这个人。原来按页面分工的历史反馈不动（owner_via 记为 route）。
--   二、轮转池：助理岗名单上的人（assist_post，中心负责人在「中心 › 任务 › 轮转」维护，迁移时为空），账号在用、不是财务岗，
--       没有长期不在岗标记（0645 的 person.away_since），且 GitHub 账号已确认、在用（与助理轮转计时用的条件相同）。
--   三、选人：手上未完成的议题最少的（assist_item 未完成、未结束，加上已轮到他、GitHub 上还没记到指派的反馈）；
--       一样多的，最近一次指派最早的先；再一样的按账号编号。池里没人的，由中心负责人兜底，议题不指派。
--   四、议题正文的负责一行只写「轮转分派」，不写姓名；指派由 assignees 带人。GitHub 拒绝指派（422）、去掉指派建成的，
--       在反馈上记下原因（last_error），协助群通报里写明要手动指派。
--   五、feedback_todo 只给在用的 GitHub 账号。
--   六、反馈分工表（feedback_route）保留数据，不再用于定负责人：不再自动补新页面，中心负责人不再收到「页面没有在岗的负责人」的待办，
--       免去助理岗位不再动分工表。离开交接仍按原样列出分工表里的页面（数据还在，留待以后清理）。
--       「反馈」页的「分工」一栏改为「轮转」，列出轮转池和每人手上的议题数。
--   七、积压的反馈议题（GitHub 上建于 assist_backlog_before 之前、一直没指派的）：发版后统一指派给轮转，完成时限放宽为
--       assist_backlog_hours（默认 168 小时），照常计入轮转考评。assist_backlog_assign() 给出每条的轮转人选（按同一规则逐条选，
--       选过的立即计入，整批均匀摊开），并记在反馈上；GitHub 上的指派另行用接口办。只有中心负责人能调。
--   八、助理岗名单：加入名单的人还没有已确认的 GitHub 账号的，下达一条主线任务「登记 GitHub 账号，进入议题轮转」
--       （director_task，cond = assist_github，post = assist，即 0645 的岗位职责），自加入名单起 assist_github_hours（默认 48）小时截止，
--       账号确认即完成；长期不在岗标记的不下达。逾期不约面谈、不计入身份（0645 按岗位职责计），正则当即经现有的免去助理岗位议题
--       （assist_motion，reason = github）向联席会议提出，并通知中心负责人；账号确认或已移出名单的，表决开始前自动撤回。
--       已有免去助理岗位或免去岗位（post_removal）的议题在办的，不另提。这一条不受主线任务总开关限制。
--   九、移出名单即退出轮转：不再分新的议题；手上未完成的留给本人，由中心负责人「改派」（assist_reassign，正则在 GitHub 上改指派）。
--       联席会议决议免去、中心负责人同意的，同时移出名单；不再收回反馈分工。
-- 指南：已同步（反馈改为轮转分派；积压议题时限；助理岗名单与改派）

-- ---------- 参数 ----------
insert into path_param (key, value) values
  ('assist_backlog_before', to_jsonb('2026-12-16 00:00:00+00'::timestamptz)),
  ('assist_backlog_hours', to_jsonb(168))
on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('assist_backlog_before', '助理轮转', '积压议题界限', 'time', null, null, false, to_jsonb('2026-12-16 00:00:00+00'::timestamptz),
   '在 GitHub 上建于这个时间以前的议题按积压议题计时', 15),
  ('assist_backlog_hours', '助理轮转', '积压议题完成时限（小时）', 'number', 1, 2160, true, '168',
   '积压议题自指派起多少小时内完成；PR 等待审查期间暂停计时，照常计入考评', 16)
on conflict (key) do nothing;

create or replace function assist_backlog_before() returns timestamptz language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'assist_backlog_before'), '-infinity'::timestamptz) $$;

-- 一个议题的完成时限（小时）：积压议题按 assist_backlog_hours，其余按 assist_hours。
-- 议题的建成时间取 GitHub 推来的；没有的，按转成这个议题的反馈的提交时间
create or replace function assist_hours_for(p_issue int) returns numeric language sql stable security definer set search_path = public as $$
  select case when coalesce((select g.created_at from gh_issue g where g.number = p_issue),
                            (select min(f.created_at) from feedback f where f.issue_number = p_issue)) < assist_backlog_before()
              then assist_param('assist_backlog_hours', 168) else assist_param('assist_hours', 48) end
$$;

create or replace function assist_due(i assist_item, p_at timestamptz) returns timestamptz
language sql stable security definer set search_path = public as $$
  select i.started_at + make_interval(hours => assist_hours_for(i.issue)::int)
       + make_interval(secs => i.paused_sec + coalesce(extract(epoch from (coalesce(i.finished_at, p_at) - i.paused_since)), 0))
$$;

-- 指派议题时建的任务：写明这个议题的时限（积压议题不是 48 小时）
create or replace function u_assist_task_sync(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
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
                        coalesce(g.url, ''), assist_hours_for(i.issue)), 2000),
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


-- ---------- 八、助理岗名单 ----------
create table if not exists assist_post (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references app_user(id),
  from_on    date not null,
  added_by   uuid references app_user(id),
  added_at   timestamptz not null default now(),
  ended_at   timestamptz,
  ended_by   uuid references app_user(id),
  end_note   text
);
create unique index if not exists assist_post_live on assist_post (user_id) where ended_at is null;
select seal('assist_post');
drop trigger if exists audit on assist_post;
create trigger audit after insert or update or delete on assist_post for each row execute function trg_audit();

insert into path_param (key, value) values ('assist_github_hours', to_jsonb(48)) on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('assist_github_hours', '助理轮转', '登记 GitHub 账号时限（小时）', 'number', 1, 720, true, '48',
   '加入助理岗名单起多少小时内登记并确认 GitHub 账号；逾期的由正则提出免去助理岗位', 17)
on conflict (key) do nothing;

-- ---------- 一、负责人怎么来的 ----------
alter table feedback add column if not exists owner_via text;
alter table feedback add column if not exists owner_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'feedback_owner_via_check') then
    alter table feedback add constraint feedback_owner_via_check check (owner_via is null or owner_via in ('route', 'rotation', 'fallback'));
  end if;
end $$;
update feedback set owner_via = 'route' where owner_id is not null and owner_via is null;

-- 新反馈提交时不再按页面定负责人，也不再往分工表里补页面；转议题时再从轮转池里定
create or replace function trg_q_feedback_owner() returns trigger language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;

-- 一条反馈的负责人：定下的人账号在用就是他；没定、或已停用的，由中心负责人兜底（返回空）
create or replace function feedback_owner_of(p_feedback uuid) returns uuid language sql stable security definer set search_path = public as $$
  select u.id from feedback f join app_user u on u.id = f.owner_id and u.active where f.id = p_feedback
$$;

-- ---------- 二、轮转池 ----------
-- 手上的议题数：assist_item 未完成、未结束的，加上轮到他、还没在 GitHub 上记到指派的反馈（未关闭、没放弃转议题、议题上没有在计时的指派）。
-- 后一项让一批里先选中的人立即计入，不必等 GitHub 推回指派。最近一次指派：两者里最晚的
create or replace function feedback_pool()
returns table(user_id uuid, name text, login text, open_n int, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select u.id, u.name, a.login,
         ((select count(*) from assist_item i where lower(i.login) = lower(a.login) and i.finished_at is null and i.ended is null)
          + (select count(*) from feedback f
             where f.owner_via = 'rotation' and f.owner_id = u.id and f.status <> 'closed' and f.issue_gave_up_at is null
               and not exists (select 1 from assist_item i where i.issue = f.issue_number and i.finished_at is null and i.ended is null)))::int,
         greatest((select max(i.started_at) from assist_item i where lower(i.login) = lower(a.login)),
                  (select max(f.owner_at) from feedback f where f.owner_via = 'rotation' and f.owner_id = u.id))
  from app_user u
  join assist_post ap on ap.user_id = u.id and ap.ended_at is null
  join github_account a on a.user_id = u.id and a.confirmed_at is not null and a.active
  where u.active and u.role <> 'finance'
    and not exists (select 1 from person pr where pr.user_id = u.id and pr.status in ('active', 'offroll') and pr.away_since is not null)
$$;
revoke all on function feedback_pool() from public;
grant execute on function feedback_pool() to app_api;

-- 下一位：手上最少的；一样多的最近一次指派最早的（没指派过的最先）；再按账号编号
create or replace function feedback_next_owner() returns uuid language sql stable security definer set search_path = public as $$
  select p.user_id from feedback_pool() p order by p.open_n, p.last_at nulls first, p.user_id limit 1
$$;
revoke all on function feedback_next_owner() from public;

-- 给一条反馈定负责人（已按轮转或兜底定过的不再改）
create or replace function feedback_assign_rotation(p_feedback uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare f feedback; pick uuid;
begin
  perform pg_advisory_xact_lock(hashtext('feedback_rotation'));
  select * into f from feedback where id = p_feedback for update;
  if not found then return null; end if;
  if f.owner_via in ('rotation', 'fallback') then return f.owner_id; end if;
  pick := feedback_next_owner();
  update feedback set owner_id = pick, owner_via = case when pick is null then 'fallback' else 'rotation' end, owner_at = clock_timestamp()
  where id = p_feedback;
  return pick;
end $$;
revoke all on function feedback_assign_rotation(uuid) from public;

-- 「反馈 › 轮转」：轮转池里的人、手上的议题数、最近一次指派，第一位是下一位。不带 GitHub 账号
create or replace view api.feedback_rotation as
  select p.user_id, p.name, p.open_n, p.last_at,
         row_number() over (order by p.open_n, p.last_at nulls first, p.user_id)::int as rank
  from feedback_pool() p
  where app_uid() is not null;
grant select on api.feedback_rotation to app_api;

-- ---------- 三、转议题 ----------
drop function if exists feedback_todo();
create function feedback_todo()
returns table(id uuid, seq integer, body text, page text, page_title text, created_at timestamptz,
              owner_label text, owner_login text, submitter text, names text[])
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 这一轮要转的，按提交先后逐条定负责人（选过的立即计入下一条的人数）
  for r in select f.id from feedback f
           where f.issue_number is null and f.tries < 10 and (f.tried_at is null or f.tried_at < now() - interval '10 minutes')
             and f.owner_via is distinct from 'rotation' and f.owner_via is distinct from 'fallback'
           order by f.created_at limit 10 loop
    perform feedback_assign_rotation(r.id);
  end loop;
  return query
    select f.id, f.seq, f.body, f.page, f.page_title, f.created_at,
           case when o.oid is not null and f.owner_via = 'rotation' then '轮转分派' else '中心负责人' end,
           (select g.login from github_account g
             where g.user_id = o.oid and g.confirmed_at is not null and g.active),
           case u.role when 'director' then '中心负责人' when 'finance' then '财务岗'
                       when 'leader' then '负责人' else '成员' end,
           (select array_agg(distinct s.n) from (
              select btrim(x.name) as n from app_user x
              union
              select btrim(p.name) from person p
            ) s
            where s.n <> '' and length(s.n) >= 2
              and (strpos(f.body, s.n) > 0
                   or strpos(coalesce(f.page_title, ''), s.n) > 0
                   or strpos(coalesce(f.page, ''), s.n) > 0))
    from feedback f
    join app_user u on u.id = f.user_id
    cross join lateral (select feedback_owner_of(f.id) as oid) o
    where f.issue_number is null and f.tries < 10 and (f.tried_at is null or f.tried_at < now() - interval '10 minutes')
    order by f.created_at limit 10;
end $$;
revoke execute on function feedback_todo() from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function feedback_todo() from %I', r);
    end if;
  end loop;
end $$;
grant execute on function feedback_todo() to app_api;

-- 存转议题的结果。p_error 在建成时也可能有：GitHub 拒绝指派、去掉指派建成的，记在 last_error，协助群通报写明要手动指派。
-- 协助群里没人可 @ 时兜底 @ 中心负责人（不再按分工表的兜底人）
create or replace function feedback_issue_save(p_id uuid, p_number integer, p_url text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback; b text; q record; seqs int[]; nums int[]; oid text; txt text; u text; own uuid; fb uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feedback set issue_number = p_number, issue_url = p_url, tries = tries + 1, tried_at = now(), last_error = left(p_error, 300) where id = p_id returning * into f;
  if p_number is not null then
    if f.status = 'new' then perform feedback_set_status(f.id, 'open', null, 'issued'); end if;
    u := case when p_url ~ '^https://github\.com/' then p_url end;
    select id, payload into q from feishu_outbox where user_id = f.user_id and status = 'queued' and payload->>'merge' = 'feedback' order by id desc limit 1 for update;
    if found then
      select array_agg(x order by x) into seqs from (select jsonb_array_elements_text(q.payload->'seqs')::int x union select f.seq) s;
      select array_agg(x order by x) into nums from (select jsonb_array_elements_text(q.payload->'nums')::int x union select p_number) s;
    else
      seqs := array[f.seq]; nums := array[p_number];
    end if;
    txt := format('反馈已收到：你的第 %s 号反馈已转为议题 %s，处理进展可在「反馈」里查看',
      array_to_string(seqs, '、'), (select string_agg('#' || x, '、') from unnest(nums) x));
    if q.id is not null then
      update feishu_outbox set payload = payload || jsonb_strip_nulls(jsonb_build_object('text', txt, 'seqs', to_jsonb(seqs), 'nums', to_jsonb(nums), 'url', u, 'btn', case when u is not null then '查看议题' end)) where id = q.id;
    else
      select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = f.user_id and active;
      if oid is not null then
        insert into feishu_outbox (target, payload, user_id)
        values (oid, jsonb_strip_nulls(jsonb_build_object('text', txt, 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
          'merge', 'feedback', 'seqs', to_jsonb(seqs), 'nums', to_jsonb(nums), 'url', u, 'btn', case when u is not null then '查看议题' end)), f.user_id);
      end if;
    end if;
    b := replace(btrim(f.body), E'\r', '');
    own := feedback_owner_of(f.id);
    select x.id into fb from app_user x where x.active and x.role = 'director' order by x.created_at limit 1;
    insert into github_delivery (id) values ('feedback:' || f.seq) on conflict do nothing;
    if found then
      insert into feishu_outbox (target, payload) values ('assist', jsonb_strip_nulls(jsonb_build_object(
        'text', left(format(E'新反馈 #%s（第 %s 号）：%s\n提交人 %s · 页面 %s\n负责：%s，请在议题下回复「认领」并写预计完成时间%s',
          p_number, f.seq, case when length(b) > 300 then left(b, 300) || '……' else b end,
          coalesce((select name from app_user where id = f.user_id), '—'), coalesce(nullif(f.page_title, ''), f.page, '—'),
          coalesce((select name || '（轮转分派）' from app_user where id = own), '中心负责人（轮转池里没人，兜底）'),
          case when p_error is not null then E'\nGitHub 上没能指派（' || left(p_error, 120) || '），请手动指派' else '' end), 1500),
        'url', u, 'btn', '查看议题', 'kind', 'post', 'thread', 'issue:' || p_number, 'plain', true,
        'mention', case when own is not null then jsonb_build_array((select name from app_user where id = own)) end,
        'mention_users', case when own is not null then jsonb_build_array(mention_user_by_id(own)) end,
        'fallback', (select name from app_user where id = fb),
        'fallback_user', mention_user_by_id(fb),
        'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
    end if;
  end if;
end $$;

create or replace function f_on_feedback_issue_failed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback; u uuid; r record; txt text;
begin
  select * into f from feedback where id = e.obj_id;
  if not found then return; end if;
  txt := format('反馈转议题没有成功：第 %s 号反馈%s（原因：%s）。可在「反馈 › 轮转」重新提交', f.seq,
    case when e.data->>'old_number' is not null then format('原来的议题 #%s 已不在本仓库', e.data->>'old_number') else format('试了 %s 次没能在 GitHub 建成议题', f.tries) end,
    coalesce(f.last_error, '未知'));
  for u in select x from (select feedback_owner_of(f.id) x union select * from f_perm_holders('feedback.route')) s where x is not null loop
    perform f_tell(u, txt, '#/feedback/routes', '去重新提交');
  end loop;
  for r in update feedback_reply set status = 'failed', last_error = feedback_no_issue_note(), tried_at = now()
           where feedback_id = f.id and status = 'queued' and comment_id is null returning author_id loop
    perform f_tell(r.author_id, format('反馈回复没有发出：第 %s 号反馈的议题没有建成，你的回复先不发。重新提交转议题成功后会自动补发', f.seq), '#/feedback', '查看反馈');
  end loop;
end $$;

-- ---------- 七、积压议题 ----------
-- 中心负责人用：列出建于界限以前、还开着、没有指派的反馈议题，逐条按轮转定人并记在反馈上（已按轮转定过的照旧给原来的人）。
-- 返回议题号、反馈编号、标题、人选和他的 GitHub 账号；GitHub 上的指派另行办，办好后由 webhook 记进轮转计时
create or replace function assist_backlog_assign()
returns table(issue int, feedback_seq int, title text, url text, user_id uuid, name text, login text)
language plpgsql security definer set search_path = public as $$
declare r record; pick uuid;
begin
  if app_uid() is null or app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  for r in select f.id, f.issue_number from feedback f left join gh_issue g on g.number = f.issue_number
           where f.issue_number is not null and f.status <> 'closed'
             and coalesce(g.state, 'open') = 'open' and g.assignee is null
             and coalesce(g.created_at, f.created_at) < assist_backlog_before()
             and not exists (select 1 from assist_item i where i.issue = f.issue_number and i.finished_at is null and i.ended is null)
           order by f.issue_number loop
    if (select owner_via from feedback where id = r.id) is distinct from 'rotation' then
      update feedback set owner_via = null where id = r.id and owner_via = 'fallback';
      pick := feedback_assign_rotation(r.id);
    else
      pick := (select owner_id from feedback where id = r.id);
    end if;
    issue := r.issue_number;
    select f.seq, coalesce(g.title, left(f.body, 60)), coalesce(g.url, f.issue_url) into feedback_seq, title, url
      from feedback f left join gh_issue g on g.number = f.issue_number where f.id = r.id;
    user_id := pick;
    name := (select x.name from app_user x where x.id = pick);
    login := (select a.login from github_account a where a.user_id = pick and a.confirmed_at is not null and a.active);
    return next;
  end loop;
end $$;
revoke all on function assist_backlog_assign() from public;
grant execute on function assist_backlog_assign() to app_api;

-- ---------- 八（续）、助理岗名单的维护、登记 GitHub 账号的主线任务 ----------
insert into director_task (code, title, detail, assigner_id, kinds, cond, starts_on, due_at, coin_code, overdue, active, post)
select 'assist_github', '登记 GitHub 账号，进入议题轮转',
       '助理岗的主线任务：在「中心 › 任务 › 轮转」一栏「我的轮转」填写本人的 GitHub 账号，由中心负责人或有人员维护权限的人确认后即进入议题轮转。自加入助理岗名单起计时；逾期不约面谈、不计入身份，由正则向联席会议提出免去助理岗位。',
       (select id from app_user where role = 'director' and active order by created_at limit 1), '{}'::text[], 'assist_github', null, null, null, 'none', true, 'assist'
on conflict (code) do nothing;

create or replace function assist_github_task() returns uuid language sql stable security definer set search_path = public as
$$ select id from director_task where code = 'assist_github' $$;

-- 主线任务的完成条件加一种：岗位上的（post），不按对象下达，由助理岗名单下达；不受主线任务总开关限制。
-- 以下几个函数在 0614、0646 的基础上只加 assist_github 一种，其余照旧
create or replace function dtask_recur(p_cond text) returns text language sql immutable as $$
  select case when p_cond = 'thesis_unit' then 'once' when p_cond = 'thesis_biweekly' then 'period' when p_cond like 'duty\_%' then 'duty'
              when p_cond = 'assist_github' then 'post' end
$$;
create or replace function dtask_cond_label(p_cond text) returns text language sql immutable as $$
  select case p_cond when 'thesis_unit' then '本人负责的一个申请中或进行中的研究单元标记为毕业论文研究单元'
                     when 'thesis_biweekly' then '毕业论文研究单元本期的双周表在登记日当天登记'
                     when 'assist_github' then '本人的 GitHub 账号已登记并经确认' end
$$;
create or replace function dtask_done_at(p_cond text, p_user uuid, p_project uuid, p_period date) returns timestamptz language sql stable security definer set search_path = public as $$
  select case p_cond
    when 'thesis_unit' then (select min(coalesce(p.thesis_at, p.created_at)) from project p where p.owner_id = p_user and p.layer = 'paper' and p.thesis and p.active)
    when 'thesis_biweekly' then (select min(r.submitted_at) from biweekly_report r where r.project_id = p_project and r.period_start = p_period)
    when 'assist_github' then (select a.confirmed_at from github_account a where a.user_id = p_user and a.confirmed_at is not null and a.active)
  end
$$;
create or replace function dtask_valid(p_cond text, p_user uuid, p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active)
     and (p_cond <> 'thesis_biweekly' or exists (select 1 from project p where p.id = p_project and p.thesis and p.active and p.owner_id = p_user))
     and (p_cond <> 'assist_github' or exists (select 1 from assist_post ap where ap.user_id = p_user and ap.ended_at is null))
$$;
revoke execute on function dtask_valid(text, uuid, uuid) from public;
create or replace function dtask_keep_late(p_cond text) returns boolean language sql immutable as $$
  select p_cond in ('thesis_unit', 'duty_open', 'duty_unit_consent', 'duty_group', 'duty_ra_check', 'duty_topic_budget', 'duty_outcome', 'duty_funds', 'duty_pi_project',
                    'duty_sec_progress', 'duty_sec_minutes', 'duty_sec_finmeet', 'duty_sec_parallel', 'duty_sec_outcome', 'duty_sec_motion_move', 'assist_github')
$$;

-- 名单上还没有已确认账号的，下达一条（每次加入名单一条），自加入起计时
create or replace function assist_github_issue(p_user uuid) returns int language plpgsql security definer set search_path = public as $$
declare k int;
begin
  insert into director_task_item (task_id, key, user_id, due_at)
  select assist_github_task(), ap.id::text, ap.user_id, ap.added_at + make_interval(hours => assist_param('assist_github_hours', 48)::int)
  from assist_post ap join app_user u on u.id = ap.user_id and u.active
  where ap.ended_at is null and (p_user is null or ap.user_id = p_user) and assist_github_task() is not null
    and not exists (select 1 from github_account a where a.user_id = ap.user_id and a.confirmed_at is not null and a.active)
    and not exists (select 1 from person pr where pr.user_id = ap.user_id and pr.status in ('active', 'offroll') and pr.away_since is not null)
  on conflict (task_id, key) do nothing;
  get diagnostics k = row_count;
  return k;
end $$;
revoke all on function assist_github_issue(uuid) from public;

create or replace function assist_post_end(p_user uuid, p_by uuid, p_note text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  update assist_post set ended_at = now(), ended_by = p_by, end_note = left(nullif(btrim(coalesce(p_note, '')), ''), 200)
  where user_id = p_user and ended_at is null;
  if not found then return false; end if;
  update director_task_item set status = 'cancelled' where task_id = assist_github_task() and user_id = p_user and status in ('open', 'overdue');
  return true;
end $$;
revoke all on function assist_post_end(uuid, uuid, text) from public;

-- 中心负责人把人加进助理岗名单（自某日起）
create or replace function assist_post_add(p_user uuid, p_from date default null) returns void language plpgsql security definer set search_path = public as $$
declare u app_user; f date := coalesce(p_from, app_today()); has boolean;
begin
  if app_uid() is null or app_role() is distinct from 'director' then raise exception '助理岗名单由中心负责人维护' using errcode = '42501'; end if;
  select * into u from app_user where id = p_user;
  if not found or not u.active then raise exception '这个账号不存在或已停用'; end if;
  if exists (select 1 from assist_post where user_id = p_user and ended_at is null) then raise exception '%已在助理岗名单上', u.name; end if;
  insert into assist_post (user_id, from_on, added_by) values (p_user, f, app_uid());
  has := exists (select 1 from github_account a where a.user_id = p_user and a.confirmed_at is not null and a.active);
  perform assist_github_issue(p_user);
  perform notify_user_link(p_user, case when has
      then format('你已加入助理岗名单（%s 起）：GitHub 账号已确认，新的反馈议题按轮转指派给你', to_char(f, 'MM-DD'))
      else format('你已加入助理岗名单（%s 起）：请在 %s 小时内在「轮转」一栏登记 GitHub 账号，确认后进入议题轮转', to_char(f, 'MM-DD'), assist_param('assist_github_hours', 48)) end,
    '#/tasks/rotation', '查看轮转');
end $$;
select expose('assist_post_add(uuid, date)');

-- 中心负责人把人移出名单：不再分新的议题，手上未完成的留给本人，由中心负责人改派
create or replace function assist_post_remove(p_user uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null or app_role() is distinct from 'director' then raise exception '助理岗名单由中心负责人维护' using errcode = '42501'; end if;
  if not assist_post_end(p_user, app_uid(), p_note) then raise exception '不在助理岗名单上'; end if;
  perform notify_user_link(p_user, '你已移出助理岗名单：不再分新的反馈议题；手上还没完成的议题由中心负责人改派', '#/tasks/rotation', '查看轮转');
end $$;
select expose('assist_post_remove(uuid, text)');

-- 名单：人人看得到谁在助理岗；GitHub 账号只给状态，不给账号
create or replace view api.assist_post as
  select ap.id, ap.user_id, u.name, ap.from_on, ap.added_at,
         case when a.confirmed_at is not null and a.active then 'confirmed' when a.user_id is not null and a.active then 'pending' else 'none' end as github,
         (select count(*)::int from assist_item i where a.login is not null and lower(i.login) = lower(a.login) and i.finished_at is null and i.ended is null) as open_n,
         (select i.due_at from director_task_item i where i.task_id = assist_github_task() and i.key = ap.id::text) as github_due,
         (select i.status from director_task_item i where i.task_id = assist_github_task() and i.key = ap.id::text) as github_item
  from assist_post ap join app_user u on u.id = ap.user_id left join github_account a on a.user_id = ap.user_id
  where ap.ended_at is null and app_uid() is not null;
grant select on api.assist_post to app_api;

-- 逾期没登记的：经免去助理岗位的议题提出（同一人同时只有一份；上一份提出后冷却期内不再提），通知本人和中心负责人
create or replace function assist_github_tick() returns int language plpgsql security definer set search_path = public as $$
declare n int; it record; done timestamptz; boss uuid; v_id uuid; nm text; cool numeric := assist_param('assist_cooldown_days', 28); d uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  n := assist_github_issue(null);
  for it in select i.* from director_task_item i where i.task_id = assist_github_task() and i.status in ('open', 'overdue') loop
    done := dtask_done_at('assist_github', it.user_id, null, null);
    if done is not null then
      update director_task_item set status = 'done', done_at = done, coins = 0 where id = it.id; n := n + 1;
    elsif not dtask_valid('assist_github', it.user_id, null) then
      update director_task_item set status = 'cancelled' where id = it.id; n := n + 1;
    elsif it.status = 'open' and app_now() > it.due_at then
      update director_task_item set status = 'overdue', overdue_at = app_now() where id = it.id; n := n + 1;
      -- 与 director_task_tick 同一个事件：0645 按岗位职责计（不计身份）
      perform emit_event('director_task_item', it.id, 'overdue', 'open', 'overdue', jsonb_build_object('task', it.task_id, 'user_id', it.user_id, 'due', it.due_at));
    end if;
  end loop;
  for it in select i.* from director_task_item i where i.task_id = assist_github_task() and i.status = 'overdue' loop
    if exists (select 1 from motion m where m.ref_kind in ('assist_removal', 'post_removal') and m.ref_id = it.user_id
               and (m.status in ('proposed', 'seconded', 'voting', 'passed') or (m.status = 'effective' and m.director_decision is null))) then continue; end if;
    if exists (select 1 from assist_motion am where am.user_id = it.user_id and am.created_at > app_now() - make_interval(days => cool::int)) then continue; end if;
    boss := (select id from app_user where active and role = 'director' and id <> it.user_id order by created_at limit 1);
    if boss is null then continue; end if;
    nm := (select name from app_user where id = it.user_id);
    v_id := motion_auto('assist_removal', it.user_id, null, 'personnel', format('建议免去 %s 的助理岗位', nm),
      format(E'%s 于 %s 加入助理岗名单，助理岗的主线任务「登记 GitHub 账号，进入议题轮转」%s 截止，至今没有已确认的 GitHub 账号，无法参加议题轮转。\n规则：加入助理岗名单起 %s 小时内登记并确认 GitHub 账号；逾期的由正则自动提出本议题。这是岗位上的事，不计入身份。\n不记名表决，过半数同意通过；%s 回避表决，可以到会申辩。表决开始前账号已确认的，自动撤回。表决通过、否决期满后，由中心负责人决定；决定免去的，移出助理岗名单。',
        nm, (select to_char(ap.added_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') from assist_post ap where ap.id::text = it.key),
        to_char(it.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), assist_param('assist_github_hours', 48), nm),
      boss, array[it.user_id]);
    insert into assist_motion (motion_id, user_id, period_start, reason, created_at) values (v_id, it.user_id, null, 'github', app_now()) on conflict (motion_id) do nothing;
    perform notify_sys_link(it.user_id, format('联席会议议题：你在助理岗名单上，GitHub 账号逾期没有登记确认，正则提出「建议免去 %s 的助理岗位」；表决开始前账号确认的自动撤回', nm), '#/tasks/rotation', '去登记');
    for d in select id from app_user where active and role = 'director' and id <> it.user_id loop
      perform notify_sys_link(d, format('助理岗：%s 逾期没有登记 GitHub 账号，正则已向联席会议提出免去助理岗位', nm), '#/tasks/rotation', '查看轮转');
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function assist_github_tick() from public;

alter table assist_motion drop constraint if exists assist_motion_reason_check;
alter table assist_motion add constraint assist_motion_reason_check check (reason in ('rate', 'overdue', 'github'));

create or replace function assist_tick() returns int language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return assist_award_tick() + assist_check_tick() + assist_remind_tick() + assist_github_tick();
end $$;

-- 按周转提出的照旧；按账号提出的（github），账号已确认或已移出名单才自动撤回；正文里「收回反馈分工」改为「移出助理岗名单」
create or replace function assist_check_tick() returns integer language plpgsql security definer set search_path = public as $$
declare u record; s record; m motion; am assist_motion; days numeric := assist_param('assist_overdue_days', 3); lo numeric := assist_param('assist_rate_min', 0.5);
  cool numeric := assist_param('assist_cooldown_days', 28); boss uuid; v_id uuid; why text; k int := 0; nm text; mr text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for u in select distinct r.user_id from assist_rows() r join app_user x on x.id = r.user_id where x.active
           union select a.user_id from assist_motion a join motion mm on mm.id = a.motion_id where mm.status in ('proposed','seconded') loop
    select * into s from assist_state(u.user_id);
    select mm.* into m from motion mm where mm.ref_kind = 'assist_removal' and mm.ref_id = u.user_id and mm.status in ('proposed','seconded','voting','passed') order by mm.created_at desc limit 1;
    if found then
      mr := (select a.reason from assist_motion a where a.motion_id = m.id);
      if m.status in ('proposed','seconded') and (case when mr = 'github'
           then exists (select 1 from github_account g where g.user_id = u.user_id and g.confirmed_at is not null and g.active)
             or not exists (select 1 from assist_post ap where ap.user_id = u.user_id and ap.ended_at is null)
           else s.max_overdue <= days and (s.last_rate is null or s.last_rate >= lo) end) then
        perform motion_auto_withdraw('assist_removal', u.user_id, null);
        update motion set note = case when mr = 'github' then 'GitHub 账号已确认（或已移出助理岗名单），自动撤回'
                                      else '数据已恢复（没有议题逾期超过规定天数，最近一期按期完成率达标），自动撤回' end where id = m.id;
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
      format(E'%s 担任助理，指派的 GitHub 议题按期完成情况如下（每期两周，北京时间）：\n%s\n\n依据：%s。\n规则：每个议题自指派起 %s 小时内完成（积压议题 %s 小时），PR 等待审查期间计时暂停；最近一个结束、有到期议题的一期按期完成率低于 %s%%，或有议题逾期超过 %s 天的，由正则自动提出本议题。\n不记名表决，过半数同意通过；%s 回避表决，可以到会申辩。表决开始前数据恢复的，自动撤回。表决通过、否决期满后，由中心负责人决定；决定免去的，移出助理岗名单，不再参加议题轮转。',
        nm, assist_evidence(u.user_id),
        case why when 'overdue' then format('有议题逾期超过 %s 天', days) else format('%s 一期按期完成率 %s%%，低于 %s%%', to_char(s.last_period, 'MM-DD'), round(s.last_rate * 100), round(lo * 100)) end,
        assist_param('assist_hours', 48), assist_param('assist_backlog_hours', 168), round(lo * 100), days, nm),
      boss, array[u.user_id]);
    insert into assist_motion (motion_id, user_id, period_start, reason, created_at)
    values (v_id, u.user_id, case when why = 'rate' then s.last_period else (select period_start from assist_motion where user_id = u.user_id order by created_at desc limit 1) end, why, app_now())
    on conflict (motion_id) do nothing;
    perform notify_sys_link(u.user_id, format('联席会议议题：正则按轮转规则提出「建议免去 %s 的助理岗位」，你可以到会申辩；表决开始前数据恢复的自动撤回', nm), '#/tasks/rotation', '查看轮转');
    k := k + 1;
  end loop;
  return k;
end $$;

-- 中心负责人决定免去：移出助理岗名单、GitHub 账号停用并移交在手议题（照旧）；不再动反馈分工表，assist_revoke 照旧留一条记录
create or replace function decide_assist_removal(p_id uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m motion; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into m from motion where id = p_id for update;
  if not found or m.ref_kind <> 'assist_removal' or m.status <> 'effective' or m.director_decision is not null then raise exception '只能对已生效、尚未决定的免去助理岗位建议作决定'; end if;
  update motion set director_decision = case when p_accept then 'accepted' else 'declined' end, decided_note = nt where id = p_id;
  if p_accept then
    perform assist_post_end(m.ref_id, app_uid(), format('联席会议第 %s 号决议免去', m.seq));
    insert into assist_revoke (motion_id, user_id, pages, by_id, note) values (p_id, m.ref_id, '{}', app_uid(), nt);
    perform assist_handover(m.ref_id, '免去助理岗位', app_uid());
    perform council_notify(m.ref_id, format('中心负责人决定：根据联席会议第 %s 号决议，免去你的助理岗位，已移出助理岗名单，不再参加议题轮转%s', m.seq, coalesce('。说明：' || nt, '')));
  else
    perform council_notify(m.ref_id, format('中心负责人决定：联席会议第 %s 号免去助理岗位的建议不予采纳%s', m.seq, coalesce('。说明：' || nt, '')));
  end if;
end $$;

-- ---------- 九、改派 ----------
-- 中心负责人把一个还开着的议题改派给轮转池里的人：记下来由正则在 GitHub 上改指派（webhook 推回后原来的人结束计时、新的人起算），
-- 转成这个议题的反馈负责人随之改
create table if not exists assist_reassign (
  id         uuid primary key default gen_random_uuid(),
  issue      int not null,
  user_id    uuid not null references app_user(id),
  login      text not null,
  by_id      uuid references app_user(id),
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  tries      int not null default 0,
  tried_at   timestamptz,
  last_error text
);
select seal('assist_reassign');

create or replace function assist_reassign(p_issue int, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
declare l text;
begin
  if app_uid() is null or app_role() is distinct from 'director' then raise exception '由中心负责人改派' using errcode = '42501'; end if;
  if not exists (select 1 from gh_issue g where g.number = p_issue and g.state = 'open')
     and not exists (select 1 from feedback f where f.issue_number = p_issue and f.status <> 'closed') then raise exception '议题 #% 不存在或已关闭', p_issue; end if;
  select p.login into l from feedback_pool() p where p.user_id = p_user;
  if l is null then raise exception '只能改派给轮转池里的人（在助理岗名单上、GitHub 账号已确认）'; end if;
  update assist_reassign set done_at = now(), last_error = '被新的改派取代' where issue = p_issue and done_at is null;
  insert into assist_reassign (issue, user_id, login, by_id) values (p_issue, p_user, l, app_uid());
  update feedback set owner_id = p_user, owner_via = 'rotation', owner_at = clock_timestamp() where issue_number = p_issue;
  perform notify_user_link(p_user, format('议题改派：中心负责人把议题 #%s 改派给你，正则正在 GitHub 上改指派', p_issue), '#/tasks/rotation', '查看轮转');
end $$;
select expose('assist_reassign(integer, uuid)');

create or replace function assist_reassign_todo() returns table(id uuid, issue int, login text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select r.id, r.issue, r.login from assist_reassign r
    where r.done_at is null and r.tries < 8 and (r.tried_at is null or r.tried_at < now() - interval '10 minutes') order by r.created_at limit 20;
end $$;
revoke all on function assist_reassign_todo() from public;
grant execute on function assist_reassign_todo() to app_api;

create or replace function assist_reassign_save(p_id uuid, p_error text) returns void language plpgsql security definer set search_path = public as $$
declare r assist_reassign;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_error is null then
    update assist_reassign set done_at = now(), tries = tries + 1, tried_at = now(), last_error = null where id = p_id;
    return;
  end if;
  update assist_reassign set tries = tries + 1, tried_at = now(), last_error = left(p_error, 300) where id = p_id returning * into r;
  if r.tries >= 8 and r.by_id is not null then
    perform notify_user_link(r.by_id, format('议题改派没有成功：#%s 在 GitHub 上改指派试了 %s 次没成（%s），请在 GitHub 上手动改', r.issue, r.tries, r.last_error), '#/tasks/rotation', '查看轮转');
  end if;
end $$;
revoke all on function assist_reassign_save(uuid, text) from public;
grant execute on function assist_reassign_save(uuid, text) to app_api;

create or replace view api.assist_reassign as
  select r.id, r.issue, r.user_id, u.name, r.created_at, r.done_at, r.tries, r.last_error
  from assist_reassign r join app_user u on u.id = r.user_id
  where app_role() = 'director' and (r.done_at is null or r.done_at > now() - interval '7 days');
grant select on api.assist_reassign to app_api;

-- ---------- 六、分工表不再用于定负责人 ----------
-- 中心负责人的「缺负责人」待办：去掉反馈分工两条（页面没有在岗的负责人、免岗后收回的分工待改派），其余与之前相同
create or replace view todo_src_j_owner_gap as
 WITH d AS (
         SELECT app_user.id
           FROM app_user
          WHERE app_user.active AND app_user.role = 'director'::text
        )
 SELECT d.id AS user_id,
    'owner_gap'::text AS kind,
    'promotion_setting'::text AS obj_kind,
    NULL::uuid AS obj_id,
    '组内宣传没有在岗的审批人，请另指定（现由中心负责人代审）'::text AS title,
    '#/promotion'::text AS link,
    s.updated_at AS since,
    NULL::date AS due
   FROM promotion_setting s
     CROSS JOIN d
  WHERE NOT (EXISTS ( SELECT 1
           FROM app_user u
          WHERE u.id = s.approver_id AND u.active))
UNION ALL
 SELECT d.id AS user_id,
    'owner_gap'::text AS kind,
    'hr_private_settings'::text AS obj_kind,
    NULL::uuid AS obj_id,
    '人事资料保管人已停用，请另指定（现由人事岗都能看）'::text AS title,
    '#/hr/onboarding'::text AS link,
    NULL::timestamp with time zone AS since,
    NULL::date AS due
   FROM hr_private_settings s
     CROSS JOIN d
  WHERE s.id AND NOT (EXISTS ( SELECT 1
           FROM app_user u
          WHERE u.id = s.custodian_id AND u.active))
UNION ALL
 SELECT d.id AS user_id,
    'owner_gap'::text AS kind,
    'path_param'::text AS obj_kind,
    NULL::uuid AS obj_id,
    '中心日历视频会议的主持人账号已停用，请另指定，或改回由排期的人主持'::text AS title,
    '#/iterate'::text AS link,
    NULL::timestamp with time zone AS since,
    NULL::date AS due
   FROM path_param pp
     CROSS JOIN d
  WHERE pp.key = 'calendar_vc_owner'::text AND jsonb_typeof(pp.value) = 'string'::text AND NOT (EXISTS ( SELECT 1
           FROM app_user u
          WHERE u.id::text = (pp.value #>> '{}'::text[]) AND u.active));
