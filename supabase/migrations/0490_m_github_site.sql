-- 联动修补 m 线（第二轮）：GitHub 与中心网站
--   一、CI：workflow_run / check_run 回来的结果记在 gh_pr 上；失败（以及失败后恢复通过）经事件在协助群该 PR 的话题里通报。
--   二、webhook 是否健康：没设密钥、某类事件 30 天没收到，提醒中心负责人（同一件事一天或一周一次）；投递记录保留 90 天。
--   三、网站部署：网站仓库 main 上的部署工作流跑完，成功的把已合并的新闻标为已上线、告诉申请人；失败的在协助群通报，并告诉审批人。
--       合并时不再立刻私信申请人「已合并」，等上线；过了 site_live_wait_hours 小时还没收到部署结果的，照旧告诉申请人已合并。
--   四、合并后删掉正则开的网站分支（news/promotion-N、site/…-N）。
--   五、人员档案改名、换头像，已有网站条目的提 PR 同步；成果登了发表、或出处与链接有变，已有网站论文条目的提 PR 更新。
--   六、arXiv：按成果、成果等级和新论文登记里的 arXiv 编号每周读一次，新版本和撤稿告诉研究单元负责人和作者。
--   七、GitHub 组织：GitHub 账号确认后进人事岗待办「邀请进 GitHub 组织」，账号停用（离开）后进待办「移出 GitHub 组织」，办完点已办。
-- 数字都在 path_param 里，可改。

insert into path_param (key, value) values
  ('github_delivery_keep_days', '90'),
  ('github_event_quiet_days', '30'),
  ('github_expected_events', '["issues", "issue_comment", "pull_request", "pull_request_review", "workflow_run"]'),
  ('site_deploy_workflow', '"deploy.yml"'),
  ('site_live_wait_hours', '6'),
  ('arxiv_poll_days', '7')
on conflict (key) do nothing;

-- ---------- 一、CI ----------
alter table gh_pr add column if not exists id uuid not null default gen_random_uuid();
alter table gh_pr add column if not exists ci_state text check (ci_state is null or ci_state in ('pending', 'success', 'failure'));
alter table gh_pr add column if not exists ci_name text;
alter table gh_pr add column if not exists ci_url text check (ci_url is null or ci_url ~ '^https://github\.com/');
alter table gh_pr add column if not exists ci_sha text;
alter table gh_pr add column if not exists ci_at timestamptz;

-- p：{number, branch, state: pending|success|failure, name, url, sha}。按投递编号去重；只认正则已记下的 PR（按编号，没有编号的按开着的同名分支）
create or replace function github_ci_event(p_delivery text, p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare r gh_pr; st text := p->>'state'; sha text := case when p->>'sha' ~ '^[0-9a-f]{40}$' then p->>'sha' end;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_delivery, '') = '' or p is null or st not in ('pending', 'success', 'failure') then return false; end if;
  if p->>'number' ~ '^[0-9]{1,7}$' then
    select * into r from gh_pr where number = (p->>'number')::int for update;
  elsif coalesce(p->>'branch', '') <> '' then
    select * into r from gh_pr where branch = p->>'branch' and state = 'open' order by updated_at desc limit 1 for update;
  end if;
  if r.number is null then return false; end if;
  insert into github_delivery (id) values (left('ci:' || p_delivery || ':' || r.number, 80)) on conflict do nothing;
  if not found then return false; end if;
  update gh_pr set ci_state = st, ci_name = left(coalesce(p->>'name', ci_name), 120),
    ci_url = case when p->>'url' ~ '^https://github\.com/\S+$' then left(p->>'url', 300) else ci_url end,
    ci_sha = coalesce(sha, ci_sha), ci_at = now()
   where number = r.number;
  -- 同一次提交已报过失败的不再报；失败后转为通过的报一句恢复
  if st = 'failure' and (r.ci_state is distinct from 'failure' or r.ci_sha is distinct from coalesce(sha, r.ci_sha)) then
    perform emit_event('gh_pr', r.id, 'ci_failed', r.ci_state, 'failure', jsonb_strip_nulls(jsonb_build_object('number', r.number, 'title', r.title,
      'name', p->>'name', 'url', case when p->>'url' ~ '^https://github\.com/\S+$' then p->>'url' end, 'sha', sha)));
  elsif st = 'success' and r.ci_state = 'failure' then
    perform emit_event('gh_pr', r.id, 'ci_passed', 'failure', 'success', jsonb_strip_nulls(jsonb_build_object('number', r.number, 'title', r.title,
      'name', p->>'name', 'url', case when p->>'url' ~ '^https://github\.com/\S+$' then p->>'url' end, 'sha', sha)));
  end if;
  return true;
end $$;

-- 协助群：回在该 PR 的话题里
create or replace function gh_on_ci(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb := e.data; head text := format('#%s %s', d->>'number', left(coalesce(d->>'title', ''), 120));
begin
  insert into feishu_outbox (target, payload)
  values ('assist', jsonb_strip_nulls(jsonb_build_object(
    'text', case when e.event = 'ci_failed'
      then format(E'CI 未通过：%s\n检查 %s%s', head, coalesce(d->>'name', '—'), case when d ? 'sha' then ' · 提交 ' || left(d->>'sha', 7) else '' end)
      else format(E'CI 已恢复通过：%s\n检查 %s', head, coalesce(d->>'name', '—')) end,
    'url', d->>'url', 'btn', '查看 CI', 'kind', 'post', 'thread', 'pr:' || (d->>'number'),
    'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
end $$;

-- ---------- 二、webhook 是否健康 ----------
create table if not exists gh_event_seen (
  event    text primary key check (length(event) between 1 and 60),
  first_at timestamptz not null default now(),
  last_at  timestamptz not null default now(),
  n        bigint not null default 1
);
create table if not exists gh_alert (
  key text primary key check (length(key) between 1 and 120),
  at  timestamptz not null default now()
);
select seal('gh_event_seen', 'gh_alert');

-- 签名有效的每一次投递都记一笔（含 ping），用来察觉哪类事件一直没来
create or replace function github_seen(p_event text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_event, '') !~ '^[a-z_]{1,60}$' then return; end if;
  insert into gh_event_seen (event) values (p_event)
  on conflict (event) do update set last_at = now(), n = gh_event_seen.n + 1;
end $$;

-- 提醒中心负责人；同一个键在 p_every 之内只提醒一次
create or replace function gh_alert(p_key text, p_text text, p_every interval default interval '1 day') returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into gh_alert (key, at) values (p_key, now())
  on conflict (key) do update set at = now() where gh_alert.at < now() - p_every + interval '10 minutes';
  if not found then return false; end if;
  perform notify_sys(u.id, p_text) from app_user u where u.role = 'director' and u.active;
  return true;
end $$;

-- 定时任务每小时调一次：p_secret 是 Worker 有没有设 GITHUB_WEBHOOK_SECRET
create or replace function github_health_tick(p_secret boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare keep int := coalesce((c_param('github_delivery_keep_days', '90') #>> '{}')::int, 90);
        quiet int := coalesce((c_param('github_event_quiet_days', '30') #>> '{}')::int, 30);
        ev text; gone int; quiets text[] := '{}'; since timestamptz;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  delete from github_delivery where at < now() - make_interval(days => greatest(keep, 7));
  get diagnostics gone = row_count;
  if not coalesce(p_secret, false) then
    perform gh_alert('secret_missing', '正则没有设置 GITHUB_WEBHOOK_SECRET，GitHub 的议题、PR、CI 结果和网站部署都收不到。请用 wrangler secret 设置，并在仓库的 webhook 里填同一个密钥。');
    return jsonb_build_object('deleted', gone, 'secret', false);
  end if;
  -- 从第一次看健康起算；满 quiet 天后才判断哪类事件一直没来
  insert into gh_event_seen (event, first_at, last_at, n) values ('*', now(), now(), 0) on conflict (event) do nothing;
  select first_at into since from gh_event_seen where event = '*';
  if since < now() - make_interval(days => quiet) then
    for ev in select jsonb_array_elements_text(c_param('github_expected_events', '[]')) loop
      if not exists (select 1 from gh_event_seen where event = ev and last_at >= now() - make_interval(days => quiet)) then
        quiets := quiets || ev;
        perform gh_alert('quiet:' || ev, format('GitHub webhook 已有 %s 天没有收到「%s」事件。请到仓库 Settings → Webhooks 核对是否勾选了这类事件；不需要的可在路径参数 github_expected_events 里去掉。', quiet, ev), interval '7 days');
      end if;
    end loop;
  end if;
  return jsonb_build_object('deleted', gone, 'secret', true, 'quiet', to_jsonb(quiets));
end $$;

-- ---------- 三、网站部署 ----------
alter table promotion add column if not exists site_merged_at timestamptz;
alter table promotion add column if not exists site_live_at timestamptz;
alter table promotion add column if not exists site_merge_dm_at timestamptz;
alter table promotion add column if not exists site_branch_gone_at timestamptz;
-- 以前合并的算已上线，不补发
update promotion set site_merged_at = coalesce(site_merged_at, (published #>> '{website,at}')::timestamptz, updated_at),
                     site_live_at = coalesce(site_live_at, (published #>> '{website,at}')::timestamptz, updated_at)
 where site_state = 'merged' and site_live_at is null;

create table if not exists site_deploy (
  id         uuid primary key default gen_random_uuid(),
  run_key    text not null unique check (length(run_key) between 1 and 80),
  ok         boolean not null,
  sha        text check (sha is null or sha ~ '^[0-9a-f]{40}$'),
  url        text check (url is null or url ~ '^https://github\.com/'),
  started_at timestamptz,
  news       int not null default 0,
  at         timestamptz not null default now()
);
select seal('site_deploy');

-- 网站仓库的部署工作流跑完（main 分支、工作流文件是 site_deploy_workflow）。返回标为已上线的新闻条数；不是网站部署的返回空
create or replace function site_deploy_hook(p_key text, p_ok boolean, p_sha text, p_url text, p_started timestamptz, p_branch text, p_path text)
returns int language plpgsql security definer set search_path = public as $$
declare wf text := coalesce(c_param('site_deploy_workflow', '"deploy.yml"') #>> '{}', ''); d site_deploy; p promotion; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_branch, '') <> 'main' or coalesce(p_key, '') = '' or p_ok is null then return null; end if;
  if wf <> '' and coalesce(p_path, '') <> wf and right(coalesce(p_path, ''), length(wf) + 1) <> '/' || wf then return null; end if;
  insert into site_deploy (run_key, ok, sha, url, started_at)
  values (left(p_key, 80), p_ok, case when p_sha ~ '^[0-9a-f]{40}$' then p_sha end, case when p_url ~ '^https://github\.com/\S+$' then left(p_url, 300) end, p_started)
  on conflict (run_key) do nothing returning * into d;
  if d.id is null then return 0; end if;
  if p_ok then
    for p in select * from promotion x where x.site_state = 'merged' and x.site_live_at is null
               and (p_started is null or coalesce(x.site_merged_at, x.updated_at) <= p_started) order by x.seq for update loop
      update promotion set site_live_at = now(), updated_at = now(),
        published = case when published ? 'website' then jsonb_set(published, '{website,live_at}', to_jsonb(now())) else published end
       where id = p.id;
      perform emit_event('promotion', p.id, 'site_live', 'merged', 'live', jsonb_build_object('seq', p.seq, 'deploy', d.id));
      k := k + 1;
    end loop;
    update site_deploy set news = k where id = d.id;
  else
    perform emit_event('site_deploy', d.id, 'failed', null, 'failed', jsonb_strip_nulls(jsonb_build_object('url', d.url, 'sha', d.sha,
      'pending', (select jsonb_agg(x.seq order by x.seq) from promotion x where x.site_state = 'merged' and x.site_live_at is null))));
  end if;
  return k;
end $$;

create or replace function site_on_news_live(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  select * into p from promotion where id = e.obj_id;
  if not found then return; end if;
  perform promotion_dm(p.user_id, format('你的组内宣传（第 %s 号）已在中心网站上线。', p.seq));
end $$;

create or replace function site_on_deploy_failed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare seqs text := (select string_agg(x, '、') from jsonb_array_elements_text(coalesce(e.data->'pending', '[]')) x);
begin
  insert into feishu_outbox (target, payload)
  values ('assist', jsonb_strip_nulls(jsonb_build_object(
    'text', format(E'中心网站部署失败%s。\n%s请网站维护人看 GitHub Actions 的日志，修好后重新部署。',
      case when e.data ? 'sha' then '（提交 ' || left(e.data->>'sha', 7) || '）' else '' end,
      case when seqs is not null then '已合并、等上线的组内宣传：第 ' || seqs || ' 号。' else '' end),
    'url', e.data->>'url', 'btn', '查看部署', 'kind', 'post', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
  if seqs is not null then
    perform promotion_tell_deciders(format('组内宣传第 %s 号已合并到网站，但网站部署失败，还没有上线。已在协助群通报，修好重新部署后正则会告诉申请人。', seqs));
  end if;
end $$;

-- 合并时不再立刻私信申请人：等网站上线（site_on_news_live）；过了等待时间还没收到部署结果的由 site_live_tick 告诉申请人已合并
create or replace function promotion_website_pr(p_id uuid, p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from promotion where id = p_id for update;
  if not found or p.site_state is distinct from 'pr_open' then return; end if;
  if p_state = 'merged' then
    update promotion set site_state = 'merged', site_error = null, site_merged_at = now(), updated_at = now(),
      published = published || jsonb_build_object('website', jsonb_build_object('at', now(), 'url', p.site_pr_url, 'pr', p.site_pr_number, 'auto', true))
    where id = p.id;
  elsif p_state = 'closed' then
    update promotion set site_state = 'closed', site_error = '网站 PR 没有合并就关闭了', updated_at = now() where id = p.id;
    perform promotion_tell_deciders(format('组内宣传第 %s 号的网站 PR 没有合并就关闭了（%s）。需要的话在「组内宣传」里重新提交，或人工发布后登记链接。', p.seq, p.site_pr_url));
  else
    update promotion set site_tried_at = now() where id = p.id;
  end if;
end $$;

create or replace function site_live_tick() returns int
language plpgsql security definer set search_path = public as $$
declare h int := coalesce((c_param('site_live_wait_hours', '6') #>> '{}')::int, 6); p promotion; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for p in select * from promotion where site_state = 'merged' and site_live_at is null and site_merge_dm_at is null
             and coalesce(site_merged_at, updated_at) < now() - make_interval(hours => h) for update loop
    update promotion set site_merge_dm_at = now() where id = p.id;
    perform promotion_dm(p.user_id, format('你的组内宣传（第 %s 号）已合并到网站，正则还没收到网站上线的结果；网站更新后即可看到。', p.seq));
    k := k + 1;
  end loop;
  return k;
end $$;

-- ---------- 四、合并后删分支 ----------
alter table site_change add column if not exists branch_gone_at timestamptz;

create or replace function site_branch_todo() returns table (kind text, id uuid, branch text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    (select 'promotion'::text, p.id, 'news/promotion-' || p.seq from promotion p
      where p.site_state = 'merged' and p.site_pr_number is not null and p.site_branch_gone_at is null order by p.updated_at limit 10)
    union all
    (select 'site_change'::text, c.id, 'site/' || replace(c.kind, '_', '-') || '-' || c.seq from site_change c
      where c.state = 'merged' and c.pr_number is not null and c.branch_gone_at is null order by c.updated_at limit 10);
end $$;

create or replace function site_branch_done(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_kind = 'promotion' then update promotion set site_branch_gone_at = now() where id = p_id;
  elsif p_kind = 'site_change' then update site_change set branch_gone_at = now() where id = p_id;
  end if;
end $$;

-- ---------- 五、改名、换头像；发表、出处与链接 ----------
alter table site_change drop constraint if exists site_change_kind_check;
alter table site_change add constraint site_change_kind_check
  check (kind in ('person_join', 'person_rank', 'person_leave', 'person_profile', 'paper_add', 'paper_update'));

create or replace function site_on_person(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform site_enqueue(case e.event when 'joined' then 'person_join' when 'rank_changed' then 'person_rank' when 'left' then 'person_leave'
                                    when 'profile_changed' then 'person_profile' end,
                       'person', e.obj_id, e.id)
  where e.event in ('joined', 'rank_changed', 'left', 'profile_changed') and e.obj_id is not null;
end $$;

create or replace function site_on_paper_update(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  if e.obj_id is null or not exists (select 1 from achievement where id = e.obj_id and site_paper_slug is not null and withdrawn_at is null) then return; end if;
  perform site_enqueue('paper_update', 'achievement', e.obj_id, e.id);
end $$;

-- 已对应网站条目的人员档案改了中文名、英文名或照片
create or replace function site_trg_person_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('person', new.id, 'profile_changed', null, null, jsonb_strip_nulls(jsonb_build_object(
    'name', case when old.name is distinct from new.name then true end,
    'name_en', case when old.name_en is distinct from new.name_en then true end,
    'avatar', case when old.avatar_url is distinct from new.avatar_url then true end)));
  return null;
end $$;
drop trigger if exists zz_site_person_profile on person;
create trigger zz_site_person_profile after update of name, name_en, avatar_url on person for each row
  when (old.site_person_slug is not null and new.site_person_slug is not null
        and (old.name is distinct from new.name or old.name_en is distinct from new.name_en or old.avatar_url is distinct from new.avatar_url))
  execute function site_trg_person_profile();

-- 已对应网站条目的成果登了发表，或出处、年份、链接、DOI 有变
create or replace function site_trg_paper_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('achievement', new.id, case when old.publish_id is null and new.publish_id is not null then 'published' else 'site_fields_changed' end,
    null, null, jsonb_build_object('venue', new.venue, 'link', new.link));
  return null;
end $$;
drop trigger if exists zz_site_paper_update on achievement;
create trigger zz_site_paper_update after update of publish_id, venue, year, link, doi on achievement for each row
  when (old.site_paper_slug is not null and new.site_paper_slug is not null and new.withdrawn_at is null
        and (old.publish_id is distinct from new.publish_id or old.venue is distinct from new.venue or old.year is distinct from new.year
             or old.link is distinct from new.link or old.doi is distinct from new.doi))
  execute function site_trg_paper_update();

-- 定时任务取件：op = create（新建文件）或 patch（改已有文件的几个键，值为 null 的键删掉）
create or replace function site_change_todo()
returns table (id uuid, seq int, kind text, path text, op text, slug text, fields jsonb, title text, summary text)
language plpgsql security definer set search_path = public as $$
declare c site_change; p person; a achievement; sl text; ptype text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for c in select * from site_change x where x.state = 'queued' and x.tries < 10
             and (x.tried_at is null or x.tried_at < now() - interval '10 minutes') order by x.created_at limit 5 loop
    id := c.id; seq := c.seq; kind := c.kind;
    if c.obj_kind = 'person' then
      select * into p from person x where x.id = c.obj_id;
      if not found then continue; end if;
      sl := coalesce(p.site_person_slug, site_slugify(p.name_en));
      if sl is null then continue; end if;
      slug := sl; path := 'content/people/' || sl || '.yml';
      if c.kind = 'person_join' and p.site_person_slug is null then
        op := 'create';
        fields := jsonb_build_object('id', 'zhengze-' || replace(p.id::text, '-', ''), 'name', btrim(p.name_en), 'nameZh', p.name,
          'category', site_category(p.rank), 'avatar', coalesce(p.avatar_url, 'https://placehold.co/400x400/FFFFFF/FFFFFF'), 'order', 9000);
        title := format('People: add %s', btrim(p.name_en));
        summary := format('%s 加入中心（%s），新增网站人员条目。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_join' then
        op := 'patch'; fields := jsonb_build_object('category', site_category(p.rank), 'leftAt', null);
        title := format('People: %s rejoins', coalesce(p.name_en, sl));
        summary := format('%s 重新加入中心（%s），去掉离开年月。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_rank' then
        op := 'patch'; fields := jsonb_build_object('category', site_category(p.rank));
        title := format('People: %s is now %s', coalesce(p.name_en, sl), site_category(p.rank));
        summary := format('%s 的身份改为 %s。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_profile' then
        if p.site_person_slug is null then continue; end if;
        op := 'patch';
        fields := jsonb_strip_nulls(jsonb_build_object('name', nullif(btrim(coalesce(p.name_en, '')), ''), 'nameZh', p.name, 'avatar', p.avatar_url));
        title := format('People: update %s', coalesce(p.name_en, sl));
        summary := format('%s 的人员档案改了姓名或照片，同步到网站人员条目。', p.name);
      else
        op := 'patch'; fields := jsonb_build_object('leftAt', to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
        title := format('People: %s left', coalesce(p.name_en, sl));
        summary := format('%s 于 %s 离开中心，标离开年月。', p.name, to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
      end if;
    else
      select * into a from achievement x where x.id = c.obj_id;
      if not found then continue; end if;
      ptype := case when a.publish_id is null and coalesce(a.venue, '') ~* 'arxiv|preprint' then 'Preprint' else 'Conference' end;
      if c.kind = 'paper_update' then
        if a.site_paper_slug is null then continue; end if;
        slug := a.site_paper_slug; path := 'content/publications/' || a.site_paper_slug || '.yml'; op := 'patch';
        fields := jsonb_strip_nulls(jsonb_build_object('venue', a.venue, 'year', a.year, 'type', ptype,
          'link', coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end)));
        title := format('Publications: update %s', left(a.title, 100));
        summary := format('成果《%s》%s，更新网站论文条目的出处、年份和链接（%s）。期刊论文请把 type 改为 Journal。', a.title,
          case when a.publish_id is not null then '已正式发表' else '的出处或链接有变' end, coalesce(a.venue, '出处未填'));
      else
        sl := coalesce(a.site_paper_slug, coalesce(a.year, extract(year from app_today())::int)::text || '-' || coalesce(site_slugify(a.title, 70), 'paper-' || c.seq));
        slug := sl; path := 'content/publications/' || sl || '.yml'; op := 'create';
        fields := jsonb_strip_nulls(jsonb_build_object('id', 'zhengze-' || replace(a.id::text, '-', ''), 'title', a.title, 'authors', site_paper_authors(a.id),
          'venue', a.venue, 'year', coalesce(a.year, extract(year from app_today())::int),
          'type', ptype,
          'link', coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end), 'tags', '[]'::jsonb, 'order', 0));
        title := format('Publications: %s', left(a.title, 100));
        summary := format('成果《%s》录用（%s），新增网站论文条目。作者顺序按正则的署名记录，合并前请核对；期刊论文请把 type 改为 Journal。', a.title, coalesce(a.venue, '出处未填'));
      end if;
    end if;
    return next;
  end loop;
end $$;

-- ---------- 六、arXiv ----------
create table if not exists arxiv_watch (
  arxiv_id       text primary key check (arxiv_id ~ '^[0-9]{4}\.[0-9]{4,5}$'),
  achievement_id uuid references achievement(id) on delete set null,
  project_id     uuid references project(id),
  user_id        uuid references app_user(id),     -- 只在新论文登记里出现、没有成果的：登记人
  version        int,
  withdrawn      boolean not null default false,
  title          text,
  checked_at     timestamptz,
  changed_at     timestamptz,
  created_at     timestamptz not null default now()
);
select seal('arxiv_watch');

-- 从成果链接、新论文登记、成果等级的链接收 arXiv 编号；成果等级上顺带记下 arxiv_id
create or replace function arxiv_watch_fill() returns int
language plpgsql security definer set search_path = public as $$
declare k int;
begin
  update outcome set arxiv_id = paper_post_parse(link) where arxiv_id is null and link is not null and paper_post_parse(link) is not null;
  insert into arxiv_watch (arxiv_id, achievement_id, project_id, user_id)
  select distinct on (s.aid) s.aid, s.ach, s.pid, s.uid from (
    select paper_post_parse(a.link) aid, a.id ach, a.project_id pid, null::uuid uid, 0 o from achievement a where a.withdrawn_at is null and a.link is not null
    union all
    select pp.hf_id, pp.achievement_id, a.project_id, pp.user_id, 1 from paper_post pp left join achievement a on a.id = pp.achievement_id
     where pp.status <> 'withdrawn'
    union all
    select o.arxiv_id, null, o.project_id, null, 2 from outcome o where o.arxiv_id is not null and not o.rejected
  ) s where s.aid is not null
  order by s.aid, (s.ach is null), s.o
  on conflict (arxiv_id) do update set achievement_id = coalesce(arxiv_watch.achievement_id, excluded.achievement_id),
    project_id = coalesce(arxiv_watch.project_id, excluded.project_id), user_id = coalesce(arxiv_watch.user_id, excluded.user_id)
  where arxiv_watch.achievement_id is null or arxiv_watch.project_id is null;
  get diagnostics k = row_count;
  return k;
end $$;

-- 该查的编号（上次查过超过 arxiv_poll_days 天的），每次最多 40 个
create or replace function arxiv_watch_due() returns table (arxiv_id text, version int)
language plpgsql security definer set search_path = public as $$
declare d int := coalesce((c_param('arxiv_poll_days', '7') #>> '{}')::int, 7);
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  perform arxiv_watch_fill();
  return query select w.arxiv_id, w.version from arxiv_watch w
    where w.checked_at is null or w.checked_at < now() - make_interval(days => greatest(d, 1))
    order by w.checked_at nulls first limit 40;
end $$;

-- p：[{id, found, version, withdrawn, title}]。第一次查只记下当时的版本；以后版本变大、或新显示撤稿的发事件
create or replace function arxiv_watch_save(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; w arxiv_watch; v int; wd boolean; k int := 0; ok text; oid uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for x in select * from jsonb_array_elements(coalesce(p, '[]')) loop
    select * into w from arxiv_watch where arxiv_id = x->>'id' for update;
    if not found then continue; end if;
    if coalesce((x->>'found')::boolean, false) is false or coalesce(x->>'version', '') !~ '^[0-9]{1,3}$' then
      update arxiv_watch set checked_at = now() where arxiv_id = w.arxiv_id; continue;
    end if;
    v := (x->>'version')::int; wd := coalesce((x->>'withdrawn')::boolean, false);
    update arxiv_watch set version = greatest(v, coalesce(version, 0)), withdrawn = withdrawn or wd, title = coalesce(left(nullif(x->>'title', ''), 300), title),
      checked_at = now(), changed_at = case when w.version is not null and (v > w.version or (wd and not w.withdrawn)) then now() else changed_at end
     where arxiv_id = w.arxiv_id;
    if w.version is null then continue; end if;
    ok := case when w.achievement_id is not null then 'achievement' when w.project_id is not null then 'unit' else 'arxiv' end;
    oid := coalesce(w.achievement_id, w.project_id);
    if wd and not w.withdrawn then
      perform emit_event(ok, oid, 'arxiv_withdrawn', w.version::text, v::text, jsonb_strip_nulls(jsonb_build_object('arxiv', w.arxiv_id, 'version', v,
        'title', coalesce(x->>'title', w.title), 'unit', w.project_id, 'user', w.user_id)));
      k := k + 1;
    elsif v > w.version then
      perform emit_event(ok, oid, 'arxiv_version', w.version::text, v::text, jsonb_strip_nulls(jsonb_build_object('arxiv', w.arxiv_id, 'version', v,
        'title', coalesce(x->>'title', w.title), 'unit', w.project_id, 'user', w.user_id)));
      k := k + 1;
    end if;
  end loop;
  return k;
end $$;

-- 告诉研究单元负责人、成果作者（没有成果的告诉新论文登记人）；撤稿另告诉中心负责人
create or replace function arxiv_on_change(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb := e.data; unit uuid := nullif(d->>'unit', '')::uuid; u uuid; txt text; lnk text;
begin
  lnk := case when unit is not null then '#/unit/' || unit || '/outcome' end;
  txt := case when e.event = 'arxiv_withdrawn'
    then format('arXiv %s 已显示撤稿（v%s）：%s。请核对研究单元的成果记录，需要时登记撤回。', d->>'arxiv', d->>'version', coalesce(d->>'title', '—'))
    else format('arXiv %s 有新版本 v%s：%s。题目、作者或出处有变的，请在研究单元的成果里更新。', d->>'arxiv', d->>'version', coalesce(d->>'title', '—')) end;
  for u in
    select x from (
      select owner_id x from project where id = unit
      union select aa.user_id from achievement_author aa where e.obj_kind = 'achievement' and aa.achievement_id = e.obj_id
      union select nullif(d->>'user', '')::uuid
      union select id from app_user where e.event = 'arxiv_withdrawn' and role = 'director' and active
    ) s where x is not null
  loop
    if lnk is not null then perform notify_sys_link(u, txt, lnk, '查看成果'); else perform notify_sys(u, txt); end if;
  end loop;
end $$;

-- ---------- 七、GitHub 组织 ----------
create table if not exists gh_org_todo (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references app_user(id),
  kind       text not null check (kind in ('invite', 'remove')),
  login      text not null,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid references app_user(id),
  note       text
);
create unique index if not exists gh_org_todo_open on gh_org_todo (user_id, kind) where done_at is null;
select seal('gh_org_todo');
create trigger audit after insert or update or delete on gh_org_todo for each row execute function trg_audit();

create or replace function gh_trg_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.confirmed_at is not null and new.active and (tg_op = 'INSERT' or old.confirmed_at is null or not old.active) then
    perform emit_event('github_account', new.user_id, 'confirmed', null, 'confirmed', jsonb_build_object('login', new.login));
  elsif tg_op = 'UPDATE' and old.active and not new.active then
    perform emit_event('github_account', new.user_id, 'deactivated', 'active', 'inactive', jsonb_build_object('login', new.login, 'confirmed', new.confirmed_at is not null));
  end if;
  return null;
end $$;
drop trigger if exists zz_gh_org on github_account;
create trigger zz_gh_org after insert or update of confirmed_at, active on github_account for each row execute function gh_trg_account();

create or replace function gh_org_on_account(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare l text := e.data->>'login';
begin
  if e.event = 'confirmed' then
    update gh_org_todo set done_at = now(), note = '账号又确认了，不用移出' where user_id = e.obj_id and kind = 'remove' and done_at is null;
    if not exists (select 1 from gh_org_todo where user_id = e.obj_id and kind = 'invite' and lower(login) = lower(l)
                     and (done_at is null or done_by is not null)
                     and not exists (select 1 from gh_org_todo r where r.user_id = e.obj_id and r.kind = 'remove' and r.done_by is not null and r.done_at > gh_org_todo.created_at)) then
      insert into gh_org_todo (user_id, kind, login) values (e.obj_id, 'invite', l) on conflict do nothing;
    end if;
  elsif e.event = 'deactivated' then
    update gh_org_todo set done_at = now(), note = '账号已停用，不再邀请' where user_id = e.obj_id and kind = 'invite' and done_at is null;
    if coalesce((e.data->>'confirmed')::boolean, false) then
      insert into gh_org_todo (user_id, kind, login) values (e.obj_id, 'remove', l) on conflict do nothing;
    end if;
  end if;
end $$;

-- 人事岗办完（在 GitHub 组织里发了邀请或移出）点已办
create or replace function gh_org_done(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app_role() = 'director' or has_perm('people.manage')) then raise exception '由人事岗或中心负责人登记' using errcode = '42501'; end if;
  update gh_org_todo set done_at = now(), done_by = app_uid() where id = p_id and done_at is null;
  if not found then raise exception '这一项已经办过了'; end if;
end $$;

create or replace view api.gh_org_todo as
  select t.id, t.user_id, u.name, t.kind, t.login, t.created_at, t.done_at, (select name from app_user where id = t.done_by) as done_by_name, t.note
    from gh_org_todo t join app_user u on u.id = t.user_id
   where (app_role() = 'director' or has_perm('people.manage')) and (t.done_at is null or t.done_at > now() - interval '30 days');
grant select on api.gh_org_todo to app_api;

create or replace view todo_src_m_gh_org as
  select h.id as user_id, ('gh_org_' || t.kind)::text as kind, 'github_account'::text as obj_kind, t.id as obj_id,
         case t.kind when 'invite' then format('邀请进 GitHub 组织：%s（GitHub 账号 %s）', u.name, t.login)
                     else format('移出 GitHub 组织：%s（GitHub 账号 %s）', u.name, t.login) end as title,
         '#/tasks/rotation'::text as link, t.created_at as since, null::date as due
    from gh_org_todo t join app_user u on u.id = t.user_id
    join app_user h on h.active and user_perm(h.id, 'people.manage')
   where t.done_at is null;

-- ---------- 订阅 ----------
insert into event_rule (obj_kind, event, handler, note) values
  ('gh_pr', 'ci_failed', 'gh_on_ci', '协助群：CI 未通过'),
  ('gh_pr', 'ci_passed', 'gh_on_ci', '协助群：CI 恢复通过'),
  ('promotion', 'site_live', 'site_on_news_live', '组内宣传：网站上线后告诉申请人'),
  ('site_deploy', 'failed', 'site_on_deploy_failed', '网站部署失败：协助群与审批人'),
  ('person', 'profile_changed', 'site_on_person', '中心网站：同步姓名和照片'),
  ('achievement', 'published', 'site_on_paper_update', '中心网站：发表后更新论文条目'),
  ('achievement', 'site_fields_changed', 'site_on_paper_update', '中心网站：出处或链接有变'),
  ('achievement', 'arxiv_version', 'arxiv_on_change', 'arXiv 新版本'),
  ('achievement', 'arxiv_withdrawn', 'arxiv_on_change', 'arXiv 撤稿'),
  ('unit', 'arxiv_version', 'arxiv_on_change', 'arXiv 新版本'),
  ('unit', 'arxiv_withdrawn', 'arxiv_on_change', 'arXiv 撤稿'),
  ('arxiv', 'arxiv_version', 'arxiv_on_change', 'arXiv 新版本'),
  ('arxiv', 'arxiv_withdrawn', 'arxiv_on_change', 'arXiv 撤稿'),
  ('github_account', 'confirmed', 'gh_org_on_account', '人事岗待办：邀请进 GitHub 组织'),
  ('github_account', 'deactivated', 'gh_org_on_account', '人事岗待办：移出 GitHub 组织')
on conflict do nothing;

revoke all on function gh_on_ci(object_event), gh_alert(text, text, interval), site_on_news_live(object_event), site_on_deploy_failed(object_event),
  site_on_paper_update(object_event), arxiv_on_change(object_event), gh_org_on_account(object_event), arxiv_watch_fill() from public;
select expose('github_ci_event(text, jsonb)', 'github_seen(text)', 'github_health_tick(boolean)', 'site_deploy_hook(text, boolean, text, text, timestamptz, text, text)',
  'site_live_tick()', 'site_branch_todo()', 'site_branch_done(text, uuid)', 'arxiv_watch_due()', 'arxiv_watch_save(jsonb)', 'gh_org_done(uuid)');

select rebuild_my_todo();
