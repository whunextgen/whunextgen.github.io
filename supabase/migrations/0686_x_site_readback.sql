-- 联动修补 x 线（补）：中心网站手工改动的回读核对（议题 269）
--   一、正则提 PR 之后，网站上仍可能有人在 CMS 里或直接改 main（人员条目、论文条目）。这里每天（site_scan_hours，默认 6 小时）
--       读一次网站仓库 main 上 content/people 和 content/publications 下的条目，与人员档案、成果对照。
--   二、对不上的进待办：人员条目的进人事岗，论文条目的进研究单元负责人（找不到成果的进中心负责人）。字段差多少写在 api.site_drift
--       的 diffs 里，两边显示的值都记下；在正则里改档案/成果，或在网站上改条目，下一轮读回后自动消掉，也可以点「已核对」不
--       再提（内容再变才重新提）。
--   三、不是正则提的改动（CMS 直接提交 main、或合并了别的分支）：读 main 上最近的提交，按提交说明认正则的（正则网站改动第 N 号、
--       组内宣传第 N 号、合并 site/…-N 与 news/promotion-N 的 PR），机器人的不报，其余的在协助群通报一次。
--       只看动过 content/ 的提交。
--   四、读网站由 Worker 定时做（siteReadSync）：取 main 的目录树，只读改过的文件（按 sha），解析 yml 顶层键后交给
--       site_scan_save；第一次读只记基线，不通报以前的提交。
--   五、第一次对照时已有的差别多半是历史遗留，合成一条待办（每人一条，写明几项），之后新出现的才逐条进待办。
--   六、网站上有、正则里没对应上的，页面上可以一键「对上」（site_drift_link）。
-- 指南：已同步（docs/manual/hr.md、docs/manual/unit-owner.md、web/src/guide.tsx 补了回读核对与网站待核对）

insert into path_param (key, value) values
  ('site_scan_hours', '6'),
  ('site_direct_keep_days', '180')
on conflict (key) do nothing;

-- ---------- 一、读回的状态与文件 ----------
create table if not exists site_scan (
  id    int primary key default 1 check (id = 1),
  sha   text check (sha is null or sha ~ '^[0-9a-f]{40}$'),
  files int not null default 0,
  drift int not null default 0,
  at    timestamptz,
  error text
);
select seal('site_scan');

create table if not exists site_file (
  path    text primary key,
  kind    text not null check (kind in ('person', 'paper')),
  slug    text not null,
  sha     text not null check (sha ~ '^[0-9a-f]{40}$'),
  fields  jsonb not null default '{}'::jsonb,
  seen_at timestamptz not null default now(),
  gone_at timestamptz
);
select seal('site_file');

-- 定时任务取件：这一轮该不该读，以及正则已知各文件的 sha（worker 只取变了的文件）
create or replace function site_scan_due() returns table (due boolean, sha text, known jsonb)
language plpgsql security definer set search_path = public as $$
declare h int := coalesce((c_param('site_scan_hours', '6') #>> '{}')::int, 6); s site_scan;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into s from site_scan where id = 1;
  due := s.at is null or s.at < now() - make_interval(hours => greatest(h, 1));
  sha := s.sha;
  known := coalesce((select jsonb_agg(jsonb_build_object('path', f.path, 'sha', f.sha) order by f.path)
                       from site_file f where f.gone_at is null), '[]'::jsonb);
  return next;
end $$;

-- ---------- 二、对照 ----------
-- 人员条目与档案的差别：只比英文名、中文名、类别、离开年月；照片、排序不报
create or replace function site_person_diffs(p person, f jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'name', case when btrim(coalesce(f->>'name', '')) is distinct from btrim(coalesce(p.name_en, ''))
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'name'), ''), '（未填）'), '正则', coalesce(nullif(btrim(p.name_en), ''), '（未填）')) end,
    'nameZh', case when btrim(coalesce(f->>'nameZh', '')) is distinct from btrim(coalesce(p.name, ''))
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'nameZh'), ''), '（未填）'), '正则', coalesce(nullif(btrim(p.name), ''), '（未填）')) end,
    -- 网站的类别有两种：中心身份（site_rank_category 里的几种）和学籍、专项（PhD、Academic Master、Visiting Scholars 等）。
    -- 只比前一种；档案没有身份、或身份没有对应类别的也不比，否则全是误报
    'category', case when (select value ? p.rank and exists (select 1 from jsonb_each_text(value) v where v.value = btrim(coalesce(f->>'category', '')))
                             from path_param where key = 'site_rank_category')
                      and btrim(coalesce(f->>'category', '')) is distinct from site_category(p.rank)
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'category'), ''), '（未填）'), '正则', site_category(p.rank)) end,
    'leftAt', case
      when p.status = 'left' and p.left_on is not null
           and btrim(coalesce(f->>'leftAt', '')) is distinct from to_char(p.left_on, 'YYYY-MM')
        then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'leftAt'), ''), '（未填）'), '正则', to_char(p.left_on, 'YYYY-MM'))
      when p.status <> 'left' and btrim(coalesce(f->>'leftAt', '')) <> ''
        then jsonb_build_object('网站', btrim(f->>'leftAt'), '正则', '（在岗，没有离开年月）') end
  ))
$$;

-- 论文条目与成果的差别：题目、出处、年份、链接（成果没有链接时按 DOI 折算）
create or replace function site_paper_diffs(a achievement, f jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'title', case when btrim(coalesce(f->>'title', '')) is distinct from btrim(a.title)
      then jsonb_build_object('网站', left(coalesce(nullif(btrim(f->>'title'), ''), '（未填）'), 120), '正则', left(a.title, 120)) end,
    'venue', case when btrim(coalesce(f->>'venue', '')) is distinct from btrim(coalesce(a.venue, ''))
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'venue'), ''), '（未填）'), '正则', coalesce(nullif(btrim(a.venue), ''), '（未填）')) end,
    'year', case when a.year is not null and btrim(coalesce(f->>'year', '')) is distinct from btrim(coalesce(a.year::text, ''))
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'year'), ''), '（未填）'), '正则', coalesce(a.year::text, '（未填）')) end,
    'link', case when btrim(coalesce(f->>'link', '')) is distinct from btrim(coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end, ''))
      then jsonb_build_object('网站', coalesce(nullif(btrim(f->>'link'), ''), '（未填）'),
                              '正则', coalesce(nullif(btrim(coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end)), ''), '（未填）')) end
  ))
$$;

create table if not exists site_drift (
  id       uuid primary key default gen_random_uuid(),
  kind     text not null check (kind in ('person_extra', 'person_unlinked', 'person_diff', 'person_missing',
                                         'paper_extra', 'paper_unlinked', 'paper_diff', 'paper_missing')),
  slug     text check (slug is null or length(slug) between 1 and 100),
  obj_kind text not null check (obj_kind in ('person', 'achievement')),
  obj_id   uuid,
  diffs    jsonb not null default '{}'::jsonb,
  sig      text not null,
  title    text not null,
  baseline boolean not null default false,   -- 第一次对照时就有的：待办合成一条
  found_at timestamptz not null default now(),
  state    text not null default 'open' check (state in ('open', 'done')),
  done_at  timestamptz,
  done_by  uuid references app_user(id),
  note     text
);
create unique index if not exists site_drift_open on site_drift (kind, coalesce(obj_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(slug, ''))
  where state = 'open';
create index if not exists site_drift_done_idx on site_drift (sig, done_at desc);
select seal('site_drift');

-- 这一轮算出来的（每轮重算，不在库里留整表）
create table if not exists site_drift_now (
  kind     text not null,
  slug     text,
  obj_kind text not null,
  obj_id   uuid,
  diffs    jsonb not null default '{}'::jsonb,
  sig      text not null,
  title    text not null
);
select seal('site_drift_now');

-- 重算待核对项：对上的一致了就关掉，新出现的开一条，核对过且内容没变的不再提。返回开着的条数
create or replace function site_drift_refresh(p_baseline boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare t int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  truncate site_drift_now;

  -- 人员：条目对得上，字段不一致
  insert into site_drift_now
  select 'person_diff', f.slug, 'person', p.id, x.d, md5(x.d::text),
         format('中心网站：%s 的人员条目与档案不一致（%s）', p.name,
           (select string_agg(case key when 'name' then '英文名' when 'nameZh' then '中文名'
                                       when 'category' then '类别' when 'leftAt' then '离开年月' else key end, '、' order by key)
              from jsonb_object_keys(x.d) key))
    from site_file f
    join person p on p.site_person_slug = f.slug
    cross join lateral (select site_person_diffs(p, f.fields) d) x
   where f.kind = 'person' and f.gone_at is null and x.d <> '{}'::jsonb
     -- 正则自己的网站 PR 还没合并的，等合并后再比
     and not exists (select 1 from site_change c where c.obj_kind = 'person' and c.obj_id = p.id and c.state in ('waiting', 'queued', 'pr_open'));

  -- 人员：网站上有条目，档案没填（按英文名或条目名对得上，提示填哪一条）
  insert into site_drift_now
  select 'person_unlinked', f.slug, 'person', p.id,
         jsonb_build_object('网站', f.slug, '正则', coalesce(nullif(btrim(p.name_en), ''), p.name)), md5(f.slug || ':' || p.id::text),
         format('中心网站：人员条目 %s 没有对应到人员档案（可能是 %s），在档案里填上这条', f.slug, p.name)
    from site_file f
    join lateral (select x.* from person x
                   where x.site_person_slug is null
                     and (site_slugify(x.name_en) = f.slug or lower(btrim(x.name_en)) = lower(btrim(coalesce(f.fields->>'name', ''))))
                   order by x.name limit 1) p on true
   where f.kind = 'person' and f.gone_at is null
     and not exists (select 1 from person q where q.site_person_slug = f.slug);

  -- 人员：网站上多了条目，正则里没有这个人
  insert into site_drift_now
  select 'person_extra', f.slug, 'person', null,
         jsonb_build_object('网站', coalesce(nullif(btrim(f.fields->>'nameZh'), ''), f.fields->>'name', f.slug)), md5(f.slug || ':' || coalesce(f.fields->>'nameZh', f.fields->>'name', '')),
         format('中心网站：网站上多了人员条目 %s（%s），正则里没有对应的人；是中心的人就在档案里填上这条',
                f.slug, coalesce(nullif(btrim(f.fields->>'nameZh'), ''), nullif(btrim(f.fields->>'name'), ''), '没写名字'))
    from site_file f
   where f.kind = 'person' and f.gone_at is null
     and not exists (select 1 from person q where q.site_person_slug = f.slug)
     and not exists (select 1 from person x where x.site_person_slug is null
                      and (site_slugify(x.name_en) = f.slug or lower(btrim(x.name_en)) = lower(btrim(coalesce(f.fields->>'name', '')))));

  -- 人员：档案填了条目，网站上找不到（正则正在提 PR 的不算）
  insert into site_drift_now
  select 'person_missing', p.site_person_slug, 'person', p.id,
         jsonb_build_object('网站', '（没有这个文件）', '正则', p.site_person_slug), md5('missing:' || p.id::text || ':' || p.site_person_slug),
         format('中心网站：%s 的网站人员条目 %s 在网站上找不到', p.name, p.site_person_slug)
    from person p
   where p.site_person_slug is not null and p.status in ('active', 'offroll', 'left')
     and not exists (select 1 from site_file f where f.slug = p.site_person_slug and f.kind = 'person' and f.gone_at is null)
     and not exists (select 1 from site_change c where c.obj_kind = 'person' and c.obj_id = p.id
                      and c.state in ('waiting', 'queued', 'pr_open'));

  -- 论文：条目对得上，字段不一致
  insert into site_drift_now
  select 'paper_diff', f.slug, 'achievement', a.id, x.d, md5(x.d::text),
         format('中心网站：《%s》的论文条目与成果不一致（%s）', left(a.title, 40),
           (select string_agg(case key when 'title' then '题目' when 'venue' then '出处'
                                       when 'year' then '年份' when 'link' then '链接' else key end, '、' order by key)
              from jsonb_object_keys(x.d) key))
    from site_file f
    join achievement a on a.site_paper_slug = f.slug
    cross join lateral (select site_paper_diffs(a, f.fields) d) x
   where f.kind = 'paper' and f.gone_at is null and a.withdrawn_at is null and x.d <> '{}'::jsonb
     -- 正则自己的网站 PR 还没合并的，等合并后再比
     and not exists (select 1 from site_change c where c.obj_kind = 'achievement' and c.obj_id = a.id and c.state in ('waiting', 'queued', 'pr_open'));

  -- 论文：网站上有条目，题目与某项成果一致，但成果没填条目
  insert into site_drift_now
  select 'paper_unlinked', f.slug, 'achievement', a.id,
         jsonb_build_object('网站', f.slug, '正则', left(a.title, 120)), md5(f.slug || ':' || a.id::text),
         format('中心网站：论文条目 %s 的题目与成果《%s》一致，在成果里填上这条', f.slug, left(a.title, 40))
    from site_file f
    join lateral (select x.* from achievement x
                   where x.site_paper_slug is null and x.withdrawn_at is null
                     and lower(btrim(x.title)) = lower(btrim(coalesce(f.fields->>'title', '')))
                   order by x.title limit 1) a on true
   where f.kind = 'paper' and f.gone_at is null
     and not exists (select 1 from achievement q where q.site_paper_slug = f.slug);

  -- 论文：网站上多了条目，正则里没有对应成果
  insert into site_drift_now
  select 'paper_extra', f.slug, 'achievement', null,
         jsonb_build_object('网站', left(coalesce(nullif(btrim(f.fields->>'title'), ''), f.slug), 120)),
         md5(f.slug || ':' || coalesce(f.fields->>'title', '')),
         format('中心网站：网站上多了论文条目 %s（%s），正则里没有对应成果；是中心的成果就在研究单元里登记，或点「已核对」',
                f.slug, left(coalesce(nullif(btrim(f.fields->>'title'), ''), '没写题目'), 60))
    from site_file f
   where f.kind = 'paper' and f.gone_at is null
     and not exists (select 1 from achievement a where a.site_paper_slug = f.slug)
     and not exists (select 1 from achievement a where a.site_paper_slug is null and a.withdrawn_at is null
                      and lower(btrim(a.title)) = lower(btrim(coalesce(f.fields->>'title', ''))));

  -- 论文：成果填了条目，网站上找不到（正则正在提 PR 的不算）
  insert into site_drift_now
  select 'paper_missing', a.site_paper_slug, 'achievement', a.id,
         jsonb_build_object('网站', '（没有这个文件）', '正则', a.site_paper_slug), md5('missing:' || a.id::text || ':' || a.site_paper_slug),
         format('中心网站：《%s》的网站论文条目 %s 在网站上找不到', left(a.title, 40), a.site_paper_slug)
    from achievement a
   where a.site_paper_slug is not null and a.withdrawn_at is null
     and not exists (select 1 from site_file f where f.slug = a.site_paper_slug and f.kind = 'paper' and f.gone_at is null)
     and not exists (select 1 from site_change c where c.obj_kind = 'achievement' and c.obj_id = a.id
                      and c.state in ('waiting', 'queued', 'pr_open'));

  -- 这一轮没有了的：关掉
  update site_drift d set state = 'done', done_at = now(),
    note = case when d.done_by is null then '两边已一致' else d.note end
   where d.state = 'open' and not exists (select 1 from site_drift_now x
     where x.kind = d.kind and x.obj_id is not distinct from d.obj_id and x.slug is not distinct from d.slug);

  -- 还开着、但差别变了的：换成现在的值
  update site_drift d set diffs = x.diffs, sig = x.sig, title = x.title, baseline = false, found_at = now()
    from site_drift_now x
   where d.state = 'open' and d.kind = x.kind and d.obj_id is not distinct from x.obj_id and d.slug is not distinct from x.slug and d.sig <> x.sig;

  -- 新出现的：核对过、内容又没变的，不再提
  insert into site_drift (kind, slug, obj_kind, obj_id, diffs, sig, title, baseline)
  select x.kind, x.slug, x.obj_kind, x.obj_id, x.diffs, x.sig, x.title, p_baseline
    from site_drift_now x
   where not exists (select 1 from site_drift d where d.state = 'open' and d.kind = x.kind
                       and d.obj_id is not distinct from x.obj_id and d.slug is not distinct from x.slug)
     and not exists (select 1 from site_drift d where d.state = 'done' and d.kind = x.kind and d.done_by is not null and d.sig = x.sig
                       and d.obj_id is not distinct from x.obj_id and d.slug is not distinct from x.slug);
  select count(*) into t from site_drift where state = 'open';
  return t;
end $$;

-- ---------- 三、直接改 main 的提交 ----------
create table if not exists site_direct (
  sha     text primary key check (sha ~ '^[0-9a-f]{40}$'),
  message text,
  author  text,
  at      timestamptz,
  url     text check (url is null or url ~ '^https://github\.com/'),
  told_at timestamptz
);
select seal('site_direct');

-- 记网站仓库 main 上最近的提交（worker 读 commits），返回这轮新通报的条数。
-- 正则自己的提交不记：说明里带「正则网站改动第 N 号」「组内宣传第 N 号」，或是合并 site/…-N、news/promotion-N 这两个分支的 PR。
-- 机器人的不记。第一次读只记基线，不通报以前的提交。
create or replace function site_commits_save(p_commits jsonb, p_baseline boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare c jsonb; keep int := coalesce((c_param('site_direct_keep_days', '180') #>> '{}')::int, 180);
        added int := 0; newno int := 0; msg text; au text; dt timestamptz; lines text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for c in select * from jsonb_array_elements(coalesce(p_commits, '[]'::jsonb)) loop
    if coalesce(c->>'sha', '') !~ '^[0-9a-f]{40}$' then continue; end if;
    msg := coalesce(c->>'message', '');
    au := lower(btrim(coalesce(c->>'author', '')));
    if msg ~ '（正则网站改动第 [0-9]{1,7} 号）' or msg ~ '^news: 组内宣传第 [0-9]{1,7} 号' then continue; end if;
    if msg ~* '^Merge pull request #[0-9]{1,7} from [^/ ]+/(site/[a-z0-9-]+-[0-9]{1,7}|news/promotion-[0-9]{1,7})' then continue; end if;
    if au ~ '\[bot\]$' or au in ('github-actions', 'dependabot', 'renovate') then continue; end if;
    if coalesce(c->>'date', '') !~ '^\d{4}-\d\d-\d\dT' then continue; end if;
    dt := (c->>'date')::timestamptz;
    -- 30 天以前的旧提交不再记：记录清理以后又读到，不能再通报一次
    if not p_baseline and dt < now() - interval '30 days' then continue; end if;
    insert into site_direct (sha, message, author, at, url, told_at)
    values (c->>'sha', left(split_part(replace(msg, E'\r\n', E'\n'), E'\n', 1), 200),
            left(nullif(btrim(coalesce(c->>'author', '')), ''), 80), dt,
            case when c->>'url' ~ '^https://github\.com/\S+$' then left(c->>'url', 300) end,
            case when p_baseline then now() end)
    on conflict (sha) do nothing;
    if found then added := added + 1; end if;
  end loop;
  delete from site_direct where told_at is not null and told_at < now() - make_interval(days => greatest(keep, 60));
  if p_baseline or added = 0 then return 0; end if;
  select count(*)::int into newno from site_direct where told_at is null;
  select string_agg(format('- %s %s（%s）', left(d.sha, 7), coalesce(nullif(d.message, ''), '没有说明'),
                           coalesce(d.author, '不知道是谁')), E'\n' order by d.at desc)
    into lines from (select * from site_direct where told_at is null order by at desc limit 10) d;
  insert into feishu_outbox (target, payload)
  values ('assist', jsonb_strip_nulls(jsonb_build_object(
    'text', format(E'中心网站有 %s 处不是正则提的改动（直接改 main 或合并了别的分支）：\n%s%s\n正则已读回人员、论文条目并与档案、成果对照，对不上的已进待办。',
                   newno, lines, case when newno > 10 then E'\n（只列最近的 10 处）' else '' end),
    'kind', 'post', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
    'url', (select url from site_direct where told_at is null and url is not null order by at desc limit 1))));
  update site_direct set told_at = now() where told_at is null;
  return newno;
end $$;

-- ---------- 四、Worker 读回后存入 ----------
-- p_paths：main 上 content/people、content/publications 下的全部文件；p_files：[{path, sha, fields}]（只放内容变了的）；
-- p_commits：[{sha, message, author, date, url}]。返回这轮新开或留下的待核对条数。
create or replace function site_scan_save(p_sha text, p_paths jsonb, p_files jsonb, p_commits jsonb default '[]'::jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare f jsonb; first boolean; sl text; kind text; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into site_scan (id) values (1) on conflict (id) do nothing;
  select at is null into first from site_scan where id = 1 for update;
  -- 网站上也删掉了的、又出现的
  update site_file f set gone_at = now()
   where f.gone_at is null
     and not exists (select 1 from jsonb_array_elements_text(coalesce(p_paths, '[]'::jsonb)) x where x.value = f.path);
  update site_file f set gone_at = null
   where f.gone_at is not null
     and exists (select 1 from jsonb_array_elements_text(coalesce(p_paths, '[]'::jsonb)) x where x.value = f.path);
  -- 内容变了的
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    if coalesce(f->>'path', '') !~ '^content/(people|publications)/[a-z0-9][a-z0-9-]{0,99}\.ya?ml$' then continue; end if;
    if coalesce(f->>'sha', '') !~ '^[0-9a-f]{40}$' then continue; end if;
    kind := case when f->>'path' like 'content/people/%' then 'person' else 'paper' end;
    sl := regexp_replace(split_part(f->>'path', '/', 3), '\.ya?ml$', '');
    insert into site_file (path, kind, slug, sha, fields, seen_at, gone_at)
    values (f->>'path', kind, sl, f->>'sha', coalesce(f->'fields', '{}'::jsonb), now(), null)
    on conflict (path) do update set kind = excluded.kind, slug = excluded.slug, sha = excluded.sha,
      fields = excluded.fields, seen_at = now(), gone_at = null;
  end loop;
  update site_scan set sha = case when coalesce(p_sha, '') ~ '^[0-9a-f]{40}$' then p_sha else sha end,
    at = now(), files = (select count(*)::int from site_file where gone_at is null), error = null, drift = 0
   where id = 1;
  perform site_commits_save(p_commits, first);
  n := site_drift_refresh(first);
  update site_scan set drift = n where id = 1;
  return n;
end $$;

-- 人事岗、研究单元负责人核对完点「已核对」：内容再变才重新提
create or replace function site_drift_done(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare d site_drift; prj uuid;
begin
  select * into d from site_drift where id = p_id and state = 'open' for update;
  if not found then raise exception '这一项已经核对过了'; end if;
  if d.obj_kind = 'person' then
    if not (app_role() = 'director' or has_perm('people.manage')) then
      raise exception '由人事岗或中心负责人核对' using errcode = '42501';
    end if;
  else
    prj := (select project_id from achievement where id = d.obj_id);
    if not (app_role() = 'director' or (prj is not null and exists (select 1 from project where id = prj and owner_id = app_uid()))) then
      raise exception '由研究单元负责人或中心负责人核对' using errcode = '42501';
    end if;
  end if;
  update site_drift set state = 'done', done_at = now(), done_by = app_uid(), note = left(coalesce(nullif(btrim(p_note), ''), '已核对'), 300)
   where id = p_id;
end $$;

-- 网站上有、正则里没对应上的（person_unlinked、paper_unlinked）：确认就是同一个，把条目名填进档案或成果
create or replace function site_drift_link(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d site_drift;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into d from site_drift where id = p_id and state = 'open' for update;
  if not found then raise exception '这一项已经核对过了'; end if;
  if d.kind not in ('person_unlinked', 'paper_unlinked') then raise exception '这一项不能直接对上，请改档案、成果或网站条目'; end if;
  if d.kind = 'person_unlinked' then
    if not (app_role() = 'director' or has_perm('people.manage')) then raise exception '由人事岗或中心负责人核对' using errcode = '42501'; end if;
    if exists (select 1 from person where site_person_slug = d.slug and id <> d.obj_id) then raise exception '这个网站人员条目已对应到别的档案'; end if;
    update person set site_person_slug = d.slug, updated_at = now() where id = d.obj_id and site_person_slug is null;
  else
    if not (app_role() = 'director' or exists (select 1 from achievement a join project p on p.id = a.project_id where a.id = d.obj_id and p.owner_id = app_uid())) then
      raise exception '由研究单元负责人或中心负责人核对' using errcode = '42501';
    end if;
    if exists (select 1 from achievement where site_paper_slug = d.slug and id <> d.obj_id) then raise exception '这个网站论文条目已对应到别的成果'; end if;
    update achievement set site_paper_slug = d.slug, updated_at = now() where id = d.obj_id and site_paper_slug is null;
  end if;
  if not found then raise exception '已经填过别的网站条目，请刷新后再看'; end if;
  update site_drift set state = 'done', done_at = now(), done_by = app_uid(), note = '已对上' where id = p_id;
end $$;

-- ---------- 五、待办与页面 ----------
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('site_person_check', '网站待核对', 'warn', '核对', 93, '中心网站人员条目待核对 {n} 项'),
  ('site_paper_check',  '网站待核对', 'warn', '核对', 94, '中心网站论文条目待核对 {n} 项')
on conflict (kind) do nothing;

create or replace view todo_src_x_site_read as
with d as (
  -- 人员条目：人事岗
  select u.id as user_id, 'site_person_check'::text as kind, x.obj_kind, x.obj_id, x.title, '#/people'::text as link, x.found_at, x.baseline
    from site_drift x join app_user u on u.active and user_perm(u.id, 'people.manage')
   where x.state = 'open' and x.obj_kind = 'person'
  union all
  -- 论文条目：研究单元负责人；找不到成果、或单元没有在岗负责人的，中心负责人
  select o.id, 'site_paper_check', x.obj_kind, x.obj_id, x.title, '#/outcome', x.found_at, x.baseline
    from site_drift x join achievement a on a.id = x.obj_id join project pr on pr.id = a.project_id join app_user o on o.id = pr.owner_id and o.active
   where x.state = 'open' and x.obj_kind = 'achievement'
  union all
  select u.id, 'site_paper_check', x.obj_kind, x.obj_id, x.title, '#/outcome', x.found_at, x.baseline
    from site_drift x join app_user u on u.active and u.role = 'director'
   where x.state = 'open' and x.obj_kind = 'achievement' and not exists (
     select 1 from achievement a join project pr on pr.id = a.project_id join app_user o on o.id = pr.owner_id and o.active where a.id = x.obj_id)
)
select user_id, kind, obj_kind, obj_id, title, link, found_at as since, null::date as due from d where not baseline
union all
select user_id, kind, obj_kind, null::uuid,
       format('中心网站：%s首次对照，有 %s 项和正则对不上，请逐项核对', case when kind = 'site_person_check' then '人员条目' else '论文条目' end, count(*)),
       link, min(found_at), null::date
  from d where baseline group by user_id, kind, obj_kind, link;

-- 人事岗看人员的，研究单元负责人看本单元的，中心负责人看全部
create or replace view api.site_drift as
  select d.id, d.kind, d.slug, d.obj_kind, d.obj_id, d.diffs, d.title, d.found_at, d.state, d.done_at, d.note,
         case when d.obj_kind = 'person' then (select name from person where id = d.obj_id)
              else (select left(title, 120) from achievement where id = d.obj_id) end as subject,
         case when d.obj_kind = 'achievement' then (select a.project_id from achievement a where a.id = d.obj_id) end as project_id
    from site_drift d
   where app_role() is not null and (
      (d.obj_kind = 'person' and (has_perm('people.manage') or app_role() = 'director'))
      or (d.obj_kind = 'achievement' and (app_role() = 'director'
            or exists (select 1 from achievement a join project p on p.id = a.project_id where a.id = d.obj_id and p.owner_id = app_uid()))))
     and (d.state = 'open' or d.done_at > now() - interval '30 days')
   order by (d.state = 'open') desc, d.found_at desc limit 500;
grant select on api.site_drift to app_api;

revoke all on function site_person_diffs(person, jsonb), site_paper_diffs(achievement, jsonb), site_drift_refresh(boolean) from public;
select expose('site_scan_due()', 'site_scan_save(text, jsonb, jsonb, jsonb)', 'site_commits_save(jsonb, boolean)', 'site_drift_done(uuid, text)', 'site_drift_link(uuid)');

-- 定时任务（0616）：worker 步骤要登记在每小时的步骤里才会被叫醒；没到 site_scan_hours 的那一轮只查一次 site_scan。
-- 在现有定义上加一项，不整段重写，免得盖掉别处加的步骤
do $$
declare d text := pg_get_functiondef('cron_hourly_worker()'::regprocedure);
begin
  if position('''siteReadSync''' in d) > 0 then return; end if;
  if position('''siteBranchSync'',' in d) = 0 then raise exception '0686：cron_hourly_worker 里找不到 siteBranchSync'; end if;
  execute replace(d, '''siteBranchSync'',', '''siteBranchSync'', ''siteReadSync'',');
end $$;

select rebuild_my_todo();
