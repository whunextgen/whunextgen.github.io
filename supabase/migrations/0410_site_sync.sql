-- 中心网站由正则提 PR（联动 x 线）：人员加入、身份变更、离开，成果录用 → 网站仓库 main 上的 PR
--   一、人员档案对应网站人员条目 person.site_person_slug（content/people/<slug>.yml），另记英文名 name_en；
--       成果对应网站论文条目 achievement.site_paper_slug（content/publications/<slug>.yml）。
--       说明：网站论文要题目、作者、出处、年份，这些在成果（achievement）上；outcome 表是成果等级，不带题目，所以条目编号记在 achievement 上。
--   二、事件 person.joined / rank_changed / left 与 outcome.accepted（也认 achievement.accepted）由各线发出；
--       这里的处理函数只往 site_change 排队（同一事务、确定性），由 Worker 的定时任务读 site_change_todo() 提 PR，
--       与组内宣传的新闻 PR 同一套：开 PR、记编号、查合并或关闭。
--   三、没有英文名或没有对应条目的排为 waiting，进人事岗待办；人事岗在人员档案里填好（set_person_site）即转为排队。
--   四、身份到网站类别的对应写在 path_param.site_rank_category，可改。

alter table person add column if not exists site_person_slug text;
alter table person add column if not exists name_en text;
alter table achievement add column if not exists site_paper_slug text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'person_site_person_slug_key') then
    alter table person add constraint person_site_person_slug_key unique (site_person_slug);
    alter table person add constraint person_site_person_slug_check check (site_person_slug is null or site_person_slug ~ '^[a-z0-9][a-z0-9-]{0,79}$');
    alter table person add constraint person_name_en_check check (name_en is null or (length(btrim(name_en)) between 1 and 80 and name_en ~ '^[A-Za-z][A-Za-z .''-]*$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'achievement_site_paper_slug_key') then
    alter table achievement add constraint achievement_site_paper_slug_key unique (site_paper_slug);
    alter table achievement add constraint achievement_site_paper_slug_check check (site_paper_slug is null or site_paper_slug ~ '^[a-z0-9][a-z0-9-]{0,99}$');
  end if;
end $$;

insert into path_param (key, value) values ('site_rank_category',
  '{"intern":"Intern","assistant":"RA","researcher":"Researcher","rising_star":"Rising Star","pi":"Teachers","director":"Teachers"}'::jsonb)
on conflict (key) do nothing;

create table if not exists site_change (
  id         uuid primary key default gen_random_uuid(),
  seq        int generated always as identity unique,
  kind       text not null check (kind in ('person_join', 'person_rank', 'person_leave', 'paper_add')),
  obj_kind   text not null check (obj_kind in ('person', 'achievement')),
  obj_id     uuid not null,
  event_id   bigint,
  state      text not null default 'queued' check (state in ('waiting', 'queued', 'pr_open', 'merged', 'closed', 'failed', 'skipped')),
  note       text,
  slug       text,
  pr_number  int,
  pr_url     text,
  error      text,
  tries      int not null default 0,
  tried_at   timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists site_change_one_pending on site_change (kind, obj_id) where state in ('waiting', 'queued');
create index if not exists site_change_state on site_change (state, created_at);
select seal('site_change');

create or replace function site_slugify(p text, p_max int default 80) returns text language sql immutable as $$
  select nullif(left(btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g'), '-'), p_max), '')
$$;

create or replace function site_category(p_rank text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> p_rank from path_param where key = 'site_rank_category'), 'Intern')
$$;

-- 排队（处理函数里调）：等英文名或等对应条目的排为 waiting
create or replace function site_enqueue(p_kind text, p_obj_kind text, p_obj uuid, p_event bigint) returns void
language plpgsql security definer set search_path = public as $$
declare p person; st text := 'queued'; nt text;
begin
  if p_obj_kind = 'person' then
    select * into p from person where id = p_obj;
    if not found then return; end if;
    if p_kind = 'person_join' and p.site_person_slug is null and site_slugify(p.name_en) is null then
      st := 'waiting'; nt := '人员档案没有英文名，网站条目用英文名建';
    elsif p_kind <> 'person_join' and p.site_person_slug is null then
      st := 'waiting'; nt := '人员档案还没有对应网站人员条目';
    end if;
  end if;
  insert into site_change (kind, obj_kind, obj_id, event_id, state, note)
  values (p_kind, p_obj_kind, p_obj, p_event, st, nt)
  on conflict (kind, obj_id) where state in ('waiting', 'queued') do nothing;
end $$;

create or replace function site_on_person(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform site_enqueue(case e.event when 'joined' then 'person_join' when 'rank_changed' then 'person_rank' when 'left' then 'person_leave' end,
                       'person', e.obj_id, e.id)
  where e.event in ('joined', 'rank_changed', 'left') and e.obj_id is not null;
end $$;

-- 录用：obj_id 是成果（achievement）的编号；已有网站条目的不再加
create or replace function site_on_accepted(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  if e.obj_id is null or not exists (select 1 from achievement where id = e.obj_id and site_paper_slug is null) then return; end if;
  perform site_enqueue('paper_add', 'achievement', e.obj_id, e.id);
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'joined', 'site_on_person', '中心网站：新增人员条目'),
  ('person', 'rank_changed', 'site_on_person', '中心网站：改人员类别'),
  ('person', 'left', 'site_on_person', '中心网站：标离开年月'),
  ('outcome', 'accepted', 'site_on_accepted', '中心网站：加论文条目'),
  ('achievement', 'accepted', 'site_on_accepted', '中心网站：加论文条目')
on conflict do nothing;

-- 论文作者：中心的人按署名顺序（有英文名用英文名），再接中心以外的作者
create or replace function site_paper_authors(p_ach uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(n order by k, o), '[]'::jsonb) from (
    select 0 k, aa.ord o, coalesce((select pe.name_en from person pe where pe.user_id = aa.user_id and pe.name_en is not null limit 1), u.name) n
      from achievement_author aa join app_user u on u.id = aa.user_id where aa.achievement_id = p_ach
    union all
    select 1, x.o, btrim(x.n) from achievement a, regexp_split_to_table(coalesce(a.other_authors, ''), '[,，、;；\n]+') with ordinality x(n, o)
     where a.id = p_ach and btrim(x.n) <> ''
  ) s
$$;

-- 定时任务取件：op = create（新建文件）或 patch（改已有文件的几个键，值为 null 的键删掉）
create or replace function site_change_todo()
returns table (id uuid, seq int, kind text, path text, op text, slug text, fields jsonb, title text, summary text)
language plpgsql security definer set search_path = public as $$
declare c site_change; p person; a achievement; sl text;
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
      else
        op := 'patch'; fields := jsonb_build_object('leftAt', to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
        title := format('People: %s left', coalesce(p.name_en, sl));
        summary := format('%s 于 %s 离开中心，标离开年月。', p.name, to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
      end if;
    else
      select * into a from achievement x where x.id = c.obj_id;
      if not found then continue; end if;
      sl := coalesce(a.site_paper_slug, coalesce(a.year, extract(year from app_today())::int)::text || '-' || coalesce(site_slugify(a.title, 70), 'paper-' || c.seq));
      slug := sl; path := 'content/publications/' || sl || '.yml'; op := 'create';
      fields := jsonb_strip_nulls(jsonb_build_object('id', 'zhengze-' || replace(a.id::text, '-', ''), 'title', a.title, 'authors', site_paper_authors(a.id),
        'venue', a.venue, 'year', coalesce(a.year, extract(year from app_today())::int),
        'type', case when a.venue ~* 'arxiv|preprint' then 'Preprint' else 'Conference' end,
        'link', coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end), 'tags', '[]'::jsonb, 'order', 0));
      title := format('Publications: %s', left(a.title, 100));
      summary := format('成果《%s》录用（%s），新增网站论文条目。作者顺序按正则的署名记录，合并前请核对；期刊论文请把 type 改为 Journal。', a.title, coalesce(a.venue, '出处未填'));
    end if;
    return next;
  end loop;
end $$;

create or replace function site_change_tell(c site_change, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if c.obj_kind = 'person' then perform notify_people_admin(p_text);
  else
    insert into feishu_outbox (target, payload, user_id)
    select coalesce(u.feishu_union_id, u.feishu_open_id), jsonb_build_object('text', p_text), u.id
      from achievement a join project pr on pr.id = a.project_id join app_user u on u.id = pr.owner_id
     where a.id = c.obj_id and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null;
  end if;
end $$;

create or replace function site_change_save(p_id uuid, p_pr_number int, p_pr_url text, p_error text, p_slug text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c site_change;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into c from site_change where id = p_id for update;
  if not found or c.state <> 'queued' then return; end if;
  if p_pr_number is not null then
    update site_change set state = 'pr_open', pr_number = p_pr_number, pr_url = left(p_pr_url, 300), slug = p_slug, error = null,
      tries = tries + 1, tried_at = now(), updated_at = now() where id = c.id returning * into c;
    perform site_change_tell(c, format('中心网站第 %s 号改动已提交 PR：%s 。合并后网站即更新。', c.seq, p_pr_url));
  else
    update site_change set tries = tries + 1, tried_at = now(), error = left(coalesce(p_error, '原因不明'), 300),
      state = case when tries + 1 >= 10 then 'failed' else 'queued' end, updated_at = now()
     where id = c.id returning * into c;
    if c.state = 'failed' then
      perform site_change_tell(c, format('中心网站第 %s 号改动提交 PR 连续失败（%s）。请人工改网站，或在人员档案、成果里核对后重新提交。', c.seq, c.error));
    end if;
  end if;
end $$;

-- 改完与原文件一样，不用提 PR
create or replace function site_change_skip(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update site_change set state = 'skipped', note = left(p_note, 300), tried_at = now(), updated_at = now() where id = p_id and state = 'queued';
end $$;

create or replace function site_change_open() returns table (id uuid, seq int, pr_number int)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select c.id, c.seq, c.pr_number from site_change c where c.state = 'pr_open' and c.pr_number is not null
    order by c.tried_at nulls first limit 20;
end $$;

create or replace function site_change_pr(p_id uuid, p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare c site_change;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into c from site_change where id = p_id for update;
  if not found or c.state <> 'pr_open' then return; end if;
  if p_state = 'merged' then
    update site_change set state = 'merged', updated_at = now() where id = c.id;
    if c.obj_kind = 'person' and c.slug is not null then
      update person set site_person_slug = c.slug, updated_at = now() where id = c.obj_id and site_person_slug is null
        and not exists (select 1 from person x where x.site_person_slug = c.slug);
    elsif c.slug is not null then
      update achievement set site_paper_slug = c.slug, updated_at = now() where id = c.obj_id and site_paper_slug is null
        and not exists (select 1 from achievement x where x.site_paper_slug = c.slug);
    end if;
    perform emit_event(c.obj_kind, c.obj_id, 'site_synced', null, 'merged', jsonb_build_object('site_change', c.seq, 'pr', c.pr_number));
  elsif p_state = 'closed' then
    update site_change set state = 'closed', error = '网站 PR 没有合并就关闭了', updated_at = now() where id = c.id;
    perform site_change_tell(c, format('中心网站第 %s 号改动的 PR 没有合并就关闭了（%s）。', c.seq, c.pr_url));
  else
    update site_change set tried_at = now() where id = c.id;
  end if;
end $$;

-- 人事岗填网站人员条目和英文名；等着的改动随之排队
create or replace function set_person_site(p_person uuid, p_slug text, p_name_en text) returns void
language plpgsql security definer set search_path = public as $$
declare sl text := nullif(lower(btrim(coalesce(p_slug, ''))), ''); ne text := nullif(btrim(coalesce(p_name_en, '')), '');
begin
  perform need_perm('people.manage');
  if not exists (select 1 from person where id = p_person) then raise exception '人员档案不存在'; end if;
  if sl is not null and sl !~ '^[a-z0-9][a-z0-9-]{0,79}$' then raise exception '网站人员条目是 content/people/ 下的文件名（不带 .yml），只用小写字母、数字和连字符'; end if;
  if ne is not null and ne !~ '^[A-Za-z][A-Za-z .''-]{0,79}$' then raise exception '英文名只用英文字母、空格、点、撇号和连字符，不超过 80 个字符'; end if;
  if sl is not null and exists (select 1 from person where site_person_slug = sl and id <> p_person) then raise exception '这个网站人员条目已对应到别的档案'; end if;
  update person set site_person_slug = sl, name_en = ne, updated_at = now() where id = p_person;
  update site_change set state = 'queued', note = null, updated_at = now()
   where obj_kind = 'person' and obj_id = p_person and state = 'waiting'
     and (sl is not null or (kind = 'person_join' and ne is not null));
end $$;

-- 待办：等英文名或条目对应的、连续失败的人员改动给人事岗；连续失败的论文给研究单元负责人
create or replace view todo_src_x_site as
  select u.id as user_id, 'site_person'::text as kind, 'person'::text as obj_kind, c.obj_id,
         format('中心网站：%s（%s）', p.name, case when c.state = 'waiting' then c.note else '提交 PR 失败' end) as title,
         '#/hr/people'::text as link, c.created_at as since, null::date as due
    from site_change c join person p on p.id = c.obj_id
    join app_user u on u.active and user_perm(u.id, 'people.manage')
   where c.obj_kind = 'person' and c.state in ('waiting', 'failed')
  union all
  select pr.owner_id, 'site_paper', 'achievement', c.obj_id, format('中心网站：《%s》提交 PR 失败', left(a.title, 40)),
         '#/unit/' || pr.id || '/outcome', c.created_at, null::date
    from site_change c join achievement a on a.id = c.obj_id join project pr on pr.id = a.project_id
   where c.obj_kind = 'achievement' and c.state = 'failed' and pr.owner_id is not null;

create or replace view api.site_change as
  select c.id, c.seq, c.kind, c.obj_kind, c.obj_id, c.state, c.note, c.slug, c.pr_number, c.pr_url, c.error, c.tries, c.created_at, c.updated_at,
         case when c.obj_kind = 'person' then (select name from person where id = c.obj_id) else (select title from achievement where id = c.obj_id) end as subject
    from site_change c
   where app_role() is not null and (has_perm('people.manage') or app_role() = 'director'
      or (c.obj_kind = 'achievement' and exists (select 1 from achievement a join project pr on pr.id = a.project_id where a.id = c.obj_id and pr.owner_id = app_uid())));
grant select on api.site_change to app_api;

create or replace view api.person_site as
  select p.id as person_id, p.name, p.name_en, p.site_person_slug, p.status, p.rank, site_category(p.rank) as site_category
    from person p where app_role() is not null and (has_perm('people.manage') or p.user_id = app_uid());
grant select on api.person_site to app_api;

revoke all on function site_enqueue(text, text, uuid, bigint), site_on_person(object_event), site_on_accepted(object_event),
  site_change_tell(site_change, text) from public;

select rebuild_my_todo();
