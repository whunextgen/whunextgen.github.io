-- 0697 PR 悬赏（面向全体成员）、任务发币数额调整、两项新奖励（研究单元推进、写稿）
-- 一、数额：全部写在下面一处，要改只改这里；上线以后在 coin_task_rule 里改，函数和页面都读规则表。只影响以后发放：
--     coin_task_award 按（人、规则、来源）唯一，已发过的（含触到上限记 0 的）不补差、不重发；连续奖励按节点记键，改数额不另发。
-- 二、PR 悬赏：正则仓库的 PR 合并后待定档，定小、中、大后给作者发名义币；每个 PR 只发一次；不占每人每季上限，也不挤占别的奖励。
--     作者不能给自己的定档；定档人是中心负责人或这个 PR 的合并人，合并人就是作者的由中心负责人或有任务指派权限（task.assign）的人定。
--     作者没有已确认 GitHub 账号的不发、留在待定档，确认后补定。只算 pr_bounty_from（默认本迁移上线时刻）之后合并的，此前合并的一律不发。
-- 三、研究单元推进 unit_progress：一期结束满一天后结算，该期有 Aldine 提交且对得上人的成员平分；写稿 writing：一期里至少 3 天有本人提交。
--     都从 iter_coin_from（默认上线时所在的一期）起算，计入每人每季上限。
-- 上线：先迁移，再重新部署 worker（webhook 整理事件时多带 merged_at、merged_by，并认 nas-rewrite 上的 PR）；GitHub 一侧的 webhook 不用改。

-- 指南：已同步（pr-bounty、unit-basics、unit-progress 三条，数额读规则表）

-- ---------- 一、规则与数额（只改这一处） ----------
alter table coin_task_rule add column if not exists uncapped boolean not null default false;
comment on column coin_task_rule.uncapped is '不占每人每季做任务的总上限，也不计入已得';

insert into coin_task_rule (code, label, amount, sort, uncapped) values
  ('pr_small', 'PR 悬赏：小（正则的 PR 合并后定档，不占每季上限）', 0, 75, true),
  ('pr_mid',   'PR 悬赏：中（正则的 PR 合并后定档，不占每季上限）', 0, 76, true),
  ('pr_large', 'PR 悬赏：大（正则的 PR 合并后定档，不占每季上限）', 0, 77, true),
  ('unit_progress', '研究单元一期推进齐全：该期有本人 Aldine 提交的成员平分（一期结束后结算，每个研究单元每期一次）', 0, 22, false),
  ('writing', '写稿：一期里至少 3 天有本人的 Aldine 提交（每人每期一次）', 0, 23, false)
on conflict (code) do nothing;

update coin_task_rule r set amount = v.amount from (values
  -- PR 悬赏
  ('pr_small', 10), ('pr_mid', 30), ('pr_large', 80),
  -- 迭代与写稿
  ('unit_progress', 150), ('writing', 40), ('snapshot', 50), ('oral', 100), ('poster', 50),
  ('review_adopted', 30), ('submission', 50), ('unit_ontime', 200),
  -- 日常
  ('attend', 2), ('course_attend', 3), ('motion', 5), ('vote', 2), ('second', 2)
) v(code, amount) where r.code = v.code;
update coin_task_rule r set streak = v.streak::jsonb from (values
  ('s_snapshot', '{"3":60,"6":150}'), ('s_attend', '{"3":5,"6":15,"12":40}')
) v(code, streak) where r.code = v.code;

insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('pr_bounty_from', '起始日期', 'PR 悬赏起算', 'time', null, null, false, to_jsonb(now()),
   '这个时刻之后合并的 PR 才能定档发币，默认本功能上线时刻。12-23 已另行补发过此前的 PR，不要往前改', 58),
  ('iter_coin_from', '起始日期', '研究单元推进、写稿两项奖励起算', 'date', null, null, false, to_jsonb(token_period(app_today())),
   '这一期（含）以后的各期才发「研究单元一期推进齐全」和「写稿」两项名义币，默认上线时所在的一期', 59)
on conflict (key) do nothing;
insert into path_param (key, value) select key, dflt from rule_param_def where key in ('pr_bounty_from', 'iter_coin_from') on conflict (key) do nothing;

-- 每季上限：不占上限的规则既不受限，也不计入已得
do $$
declare d text; x text;
begin
  d := pg_get_functiondef('public.coin_task_give(uuid,text,text,numeric,text)'::regprocedure);
  x := replace(d, 'select coalesce(sum(amount), 0) into got from coin_task_award where user_id = p_user and q_start = q;',
    'select coalesce(sum(a.amount), 0) into got from coin_task_award a where a.user_id = p_user and a.q_start = q
    and not exists (select 1 from coin_task_rule u where u.code = a.code and u.uncapped);
  if r.uncapped then cap := null; end if;   -- 不占上限的（0697）：下面的比较都不成立，按原数发');
  if x = d then raise exception '0697：coin_task_give 找不到要改的地方'; end if;
  execute x;
end $$;

create or replace view api.coin_task_rule as
select r.code, r.label, r.amount, r.quarter_cap, r.streak, r.unit, r.sort, (select cap from coin_task_setting) as quarter_total_cap, r.uncapped
from coin_task_rule r where app_role() is not null;

create or replace view api.coin_task_award as
select a.id, a.user_id, u.name as user_name, a.code, r.label, a.amount, a.q_start, a.note, a.created_at, a.capped,
       x.pid as project_id, p.name as project_name, r.uncapped
from coin_task_award a join coin_task_rule r on r.code = a.code join app_user u on u.id = a.user_id
  cross join lateral (select case
    when a.source_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:' and a.code in ('biweekly', 'snapshot', 'unit_progress') then left(a.source_key, 36)::uuid
    when a.code = 'respond' then (select e.project_id from nominal_entry e where e.id::text = a.source_key) end as pid) x
  left join project p on p.id = x.pid
where app_role() is not null and (a.user_id = app_uid() or has_perm('read.finance') or has_perm('budget.approve'));

-- ---------- 二、PR 悬赏 ----------
alter table gh_pr add column if not exists merged_by text;
alter table gh_pr add column if not exists merged_by_id bigint;
alter table gh_pr add column if not exists tier text check (tier in ('small', 'mid', 'large', 'none'));   -- none：不计（如同步合并、发版 PR）
alter table gh_pr add column if not exists tier_by uuid references app_user(id);
alter table gh_pr add column if not exists tier_at timestamptz;
alter table gh_pr add column if not exists tier_note text check (length(tier_note) <= 200);
alter table gh_pr add column if not exists tier_to uuid references app_user(id);
alter table gh_pr add column if not exists tier_coin numeric;
alter table gh_pr add column if not exists bounty_off boolean not null default false;
comment on column gh_pr.bounty_off is '本功能上线前已经合并的 PR：永远不进悬赏，与起算时刻怎么改无关';
update gh_pr set bounty_off = true where merged_at is not null;

-- 合并时刻以 GitHub 给的为准；没有的（旧版 worker）只在合并那一刻的事件上记，之后改标题之类的事件不当作刚合并
do $$
declare d text; x text;
begin
  d := pg_get_functiondef('public.assist_pr_event(jsonb)'::regprocedure);
  x := replace(d, 'case when merged then app_now() end, links, now())',
    'case when merged then coalesce(nullif(p->>''merged_at'', '''')::timestamptz, case when a = ''closed'' then app_now() end) end, links, now())');
  if x = d then raise exception '0697：assist_pr_event 找不到要改的地方（合并时刻）'; end if;
  d := x;
  x := replace(d, '  if merged then
    foreach x in array closes', '  -- 合并人（0697）：PR 悬赏由他定档
  if merged and nullif(p->>''merged_by'', '''') is not null then
    update gh_pr set merged_by = lower(p->>''merged_by''), merged_by_id = case when p->>''merged_by_id'' ~ ''^[0-9]{1,18}$'' then (p->>''merged_by_id'')::bigint end where number = n;
  end if;
  if merged then
    foreach x in array closes');
  if x = d then raise exception '0697：assist_pr_event 找不到要改的地方（合并人）'; end if;
  execute x;
  d := pg_get_functiondef('public.gh_bind(bigint,text)'::regprocedure);
  x := replace(d, 'update gh_pr set author = l where author = old;', 'update gh_pr set author = l where author = old;
    update gh_pr set merged_by = l where merged_by = old;');
  if x = d then raise exception '0697：gh_bind 找不到要改的地方'; end if;
  execute x;
end $$;

-- 一个 GitHub 用户对应的成员：账号已确认、在用；数字编号两边都有的只认编号（登录名可能改过或被别人用了）
create or replace function gh_uid(p_login text, p_id bigint) returns uuid language sql stable security definer set search_path = public as $$
  select a.user_id from github_account a where a.confirmed_at is not null and a.active
    and case when a.gh_id is not null and p_id is not null then a.gh_id = p_id else lower(a.login) = lower(p_login) end
  limit 1
$$;
select expose('gh_uid(text, bigint)');   -- 视图 api.pr_bounty 要用

-- 能不能给这个 PR 定档（只看人，不看是否已定）
create or replace function pr_tier_can(p_pr int) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when app_uid() is null or not exists (select 1 from app_user where id = app_uid() and active) then false
      when z.author = app_uid() or z.mine then false                                    -- 作者本人（账号没确认的也算）
      when app_role() = 'director' then true
      when z.merger is not null and z.merger is distinct from z.author and lower(g.merged_by) is distinct from g.author then z.merger = app_uid()
      when lower(g.merged_by) = g.author or z.merger = z.author then has_perm('task.assign')
      else false end
    from gh_pr g cross join lateral (select gh_uid(g.author, g.author_id) as author, gh_uid(g.merged_by, g.merged_by_id) as merger,
      exists (select 1 from github_account a where a.user_id = app_uid() and (lower(a.login) = g.author or a.gh_id = g.author_id)) as mine) z
    where g.number = p_pr), false)
$$;
select expose('pr_tier_can(int)');   -- 视图 api.pr_bounty 要用

create or replace function pr_bounty_from() returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce((e_param('pr_bounty_from', null))::timestamptz, 'infinity'::timestamptz)
$$;
select expose('pr_bounty_from()');   -- 视图 api.pr_bounty 要用

-- 定档：小、中、大即发币，每个 PR 只定一次；「不计」不发币，之后可以改定
create or replace function pr_tier_set(p_pr int, p_tier text, p_note text default null) returns numeric language plpgsql security definer set search_path = public as $$
declare g gh_pr; who uuid; amt numeric; got numeric := 0; aid uuid; c text; lab text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_tier is null or p_tier not in ('small', 'mid', 'large', 'none') then raise exception '请选定小、中、大或不计'; end if;
  select * into g from gh_pr where number = p_pr for update;
  if not found or g.merged_at is null then raise exception '这个 PR 还没有合并'; end if;
  if not pr_tier_can(p_pr) then
    if gh_uid(g.author, g.author_id) = app_uid() or exists (select 1 from github_account a where a.user_id = app_uid() and (lower(a.login) = g.author or a.gh_id = g.author_id)) then
      raise exception '不能给自己的 PR 定档' using errcode = '42501'; end if;
    raise exception '由中心负责人或这个 PR 的合并人定档' using errcode = '42501';
  end if;
  if g.bounty_off or g.merged_at < pr_bounty_from() then raise exception '这个 PR 在悬赏起算之前合并，不发币'; end if;
  if g.tier in ('small', 'mid', 'large') then raise exception 'PR #% 已经定过档，每个 PR 只发一次', p_pr; end if;
  if p_tier = 'none' then
    update gh_pr set tier = 'none', tier_by = app_uid(), tier_at = now(), tier_note = left(nullif(btrim(coalesce(p_note, '')), ''), 200) where number = p_pr;
    return 0;
  end if;
  who := gh_uid(g.author, g.author_id);
  if who is null then raise exception 'PR #% 的作者还没有已确认的 GitHub 账号，先留在待定档，账号确认后再定', p_pr; end if;
  c := 'pr_' || p_tier; lab := case p_tier when 'small' then '小' when 'mid' then '中' else '大' end;
  amt := coin_rule_amt(c, null);
  if exists (select 1 from coin_task_award where source_key = 'pr:' || p_pr and code in ('pr_small', 'pr_mid', 'pr_large')) then raise exception 'PR #% 已经发过币', p_pr; end if;
  got := coin_task_give(who, c, 'pr:' || p_pr, amt, left(format('PR #%s 合并，定为%s档：%s', p_pr, lab, g.title), 200));
  if got <= 0 then raise exception '没有发出：作者不在册，或这一档的数额为 0'; end if;
  update gh_pr set tier = p_tier, tier_by = app_uid(), tier_at = now(), tier_note = left(nullif(btrim(coalesce(p_note, '')), ''), 200), tier_to = who, tier_coin = got where number = p_pr;
  select id into aid from coin_task_award where user_id = who and code = c and source_key = 'pr:' || p_pr;
  perform emit_event('coin_task_award', aid, 'awarded', null, null, jsonb_build_object('user_id', who, 'code', c, 'amount', got, 'pr', p_pr));
  return got;
end $$;
select expose('pr_tier_set(int,text,text)');

-- 悬赏的 PR：本人的、本人能定档的，中心负责人和有人员维护权限的人看全部。成员与 GitHub 账号的对应只给原来看得到的人
create or replace view api.pr_bounty as
select g.number, g.title, g.url, g.author, g.merged_at, g.merged_by,
       case when assist_can_see(x.author) then u.name end as author_name,
       x.author is not null as has_account, coalesce(x.author = app_uid(), false) as mine,
       case when g.tier is null or g.tier = 'none' then pr_tier_can(g.number) else false end as can_tier,
       g.tier, g.tier_coin as coin, g.tier_at, (select name from app_user where id = g.tier_by) as tier_by_name, g.tier_note as note
from gh_pr g
  cross join lateral (select coalesce(g.tier_to, gh_uid(g.author, g.author_id)) as author) x
  left join app_user u on u.id = x.author
where app_role() is not null and g.merged_at is not null and not g.bounty_off and g.merged_at >= pr_bounty_from()
  and (x.author = app_uid() or assist_manager() or pr_tier_can(g.number));
grant select on api.pr_bounty to app_api;

-- GitHub 账号人人可登记：确认后的话不只说轮转；轮转看板只列助理岗名单上的、负责反馈的和手上有过议题的，不因登记账号就进来
do $$
declare d text; x text;
begin
  d := pg_get_functiondef('public.confirm_github_login(uuid,boolean)'::regprocedure);
  x := replace(d, '指派给这个账号的议题从此计入轮转'', a.login), ''#/tasks/rotation'', ''查看轮转''', '本人合并的 PR 从此可以定档领悬赏，指派给这个账号的议题照常计时'', a.login), ''#/tasks'', ''查看悬赏''');
  x := replace(x, '请在任务「轮转」一栏重新填写'', a.login), ''#/tasks/rotation''', '请在「任务」一页的 PR 悬赏里重新填写'', a.login), ''#/tasks''');
  if x = d then raise exception '0697：confirm_github_login 找不到要改的地方'; end if;
  execute x;
  d := pg_get_viewdef('api.assist_board'::regclass, true);
  x := regexp_replace(d, 'UNION\s+SELECT github_account\.user_id\s+FROM github_account\s*\)', 'UNION
         SELECT assist_post.user_id FROM assist_post WHERE assist_post.ended_at IS NULL
        )');
  x := regexp_replace(x, 'WHERE github_account\.confirmed_at IS NOT NULL', 'WHERE EXISTS (SELECT 1 FROM assist_item i WHERE lower(i.login) = lower(github_account.login))');
  if x = d or x !~ 'assist_post' or x !~ 'assist_item i WHERE' then raise exception '0697：api.assist_board 找不到要改的地方'; end if;
  execute 'create or replace view api.assist_board as ' || x;
end $$;

-- ---------- 三、研究单元推进、写稿 ----------
-- 结算过的（研究单元、期）：之后有人认领署名、改名单都不再重分
create table if not exists unit_progress_coin (
  project_id   uuid not null references project(id) on delete cascade,
  period_start date not null,
  amount       numeric not null,
  users        uuid[] not null,
  paid_at      timestamptz not null default now(),
  primary key (project_id, period_start)
);
select seal('unit_progress_coin');

create or replace function iter_coin_from() returns date language sql stable security definer set search_path = public as $$
  select coalesce(token_period((e_param('iter_coin_from', null))::date), 'infinity'::date)
$$;
revoke execute on function iter_coin_from() from public;

-- 一期结束满一天再结（末日的 Aldine 提交每天读一次）；往回看两期，漏跑、补记的下次补上
create or replace function iter_coin_tick() returns int language plpgsql security definer set search_path = public as $$
declare cur date := token_period((app_now() at time zone 'Asia/Shanghai')::date); per date; x record; n int := 0; k int; amt numeric; u uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  foreach per in array array[cur - 28, cur - 14] loop
    continue when per < iter_coin_from() or app_now() < ((per + 15)::timestamp at time zone 'Asia/Shanghai');
    amt := coin_rule_amt('unit_progress', 0);
    continue when amt <= 0;
    for x in select p.id, p.name, array_agg(distinct s.user_id order by s.user_id) as users
             from aldine_commit_seen s join project p on p.id = s.unit_id and p.layer = 'paper' and not p.proposed
               join app_user a on a.id = s.user_id and a.active join person pe on pe.user_id = a.id and pe.status in ('active', 'offroll')
             where s.committed_at >= (per::timestamp at time zone 'Asia/Shanghai') and s.committed_at < ((per + 14)::timestamp at time zone 'Asia/Shanghai')
               and not exists (select 1 from unit_progress_coin c where c.project_id = p.id and c.period_start = per)
             group by p.id, p.name loop
      continue when not coalesce(unit_period_ok(x.id, per), false);
      insert into unit_progress_coin (project_id, period_start, amount, users) values (x.id, per, amt, x.users) on conflict do nothing;
      get diagnostics k = row_count;
      continue when k = 0;
      foreach u in array x.users loop
        n := n + (coin_task_give(u, 'unit_progress', x.id || ':' || per, trunc(amt / array_length(x.users, 1), 2),
                                 format('研究单元「%s」%s 一期推进齐全', x.name, to_char(per, 'MM-DD'))) > 0)::int;
      end loop;
    end loop;
  end loop;
  -- 写稿：满 3 个不同的日子当时就发
  for x in select s.user_id, token_period((s.committed_at at time zone 'Asia/Shanghai')::date) as per
           from aldine_commit_seen s
           where s.user_id is not null and s.committed_at >= (greatest(iter_coin_from(), cur - 28)::timestamp at time zone 'Asia/Shanghai')
             and s.committed_at < ((cur + 14)::timestamp at time zone 'Asia/Shanghai')
           group by 1, 2 having count(distinct (s.committed_at at time zone 'Asia/Shanghai')::date) >= 3 loop
    n := n + (coin_task_give(x.user_id, 'writing', x.per::text, coin_rule_amt('writing', 0), format('写稿：%s 一期至少 3 天有 Aldine 提交', to_char(x.per, 'MM-DD'))) > 0)::int;
  end loop;
  return n;
end $$;
revoke execute on function iter_coin_tick() from public;

do $$
declare d text; x text;
begin
  d := pg_get_functiondef('public.coin_task_tick()'::regprocedure);
  x := regexp_replace(d, '  return n;\s*end \$function\$', '  return n + iter_coin_tick();   -- 研究单元推进、写稿（0697）
end $function$');
  if x = d then raise exception '0697：coin_task_tick 找不到要改的地方'; end if;
  execute x;
end $$;
