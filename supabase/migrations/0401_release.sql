-- f 线二：上线记录与更新说明。发布流程（脚本 scripts/release-record.mjs，或带 release.manage 的人经 MCP / 页面）
-- 每次上线登记一条版本：版本号、代号、提交、这次带上的已合并 PR；更新说明是单独的对象，待发 → 已发 / 不发。
-- 事件：release.deployed，release_note.sent / skipped。待发的更新说明进有 release.manage 的人的待办。

insert into rbac_perm (code, name, grp, scope, sort) values
  ('release.manage', '登记正则上线的版本，发更新说明', '规则与系统', 'global', 76)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm) select r.id, 'release.manage' from rbac_role r where r.code = 'director' on conflict do nothing;

create table if not exists release (
  id          uuid primary key default gen_random_uuid(),
  version     text not null unique check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$'),
  codename    text check (codename is null or length(codename) <= 20),
  commit_sha  text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{7,40}$'),
  prs         int[] not null default '{}',
  summary     text check (summary is null or length(summary) <= 2000),
  deployed_at timestamptz not null default now(),
  deployed_by uuid references app_user(id),
  created_at  timestamptz not null default now()
);
create table if not exists release_note (
  id          uuid primary key default gen_random_uuid(),
  release_id  uuid not null unique references release(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'sent', 'skipped')),
  target      text not null check (target in ('assist', 'group')),
  body        text check (body is null or length(body) <= 8000),
  outbox_id   bigint,
  note        text check (note is null or length(note) <= 300),
  by_id       uuid references app_user(id),
  done_at     timestamptz,
  created_at  timestamptz not null default now()
);
select seal('release', 'release_note');
do $$ declare t text; begin
  foreach t in array array['release', 'release_note'] loop
    execute format('drop trigger if exists audit on %I', t);
    execute format('create trigger audit after insert or update or delete on %I for each row execute function trg_audit()', t);
  end loop;
end $$;

-- 版本号比大小用
create or replace function release_key(v text) returns int[] language sql immutable as $$
  select array[split_part(v, '.', 1)::int, split_part(v, '.', 2)::int, split_part(v, '.', 3)::int]
$$;

-- 登记一次上线。同一版本再登记只更新提交和说明（重复部署不另记）。p_prs 为空时取上一版本上线以来合并到中台分支的 PR。
-- 修订版（第三位不为 0）的更新说明发协助群，次版本及以上发全员群
create or replace function release_record(p_version text, p_codename text default null, p_sha text default null, p_prs int[] default null, p_summary text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v text := btrim(coalesce(p_version, '')); r release; prev release; rid uuid; v_prs int[];
begin
  if app_uid() is not null then perform need_perm('release.manage'); end if;
  v := regexp_replace(v, '^(zhengze-)?v', '');
  if v !~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$' then raise exception '版本号写成 主.次.修订，如 1.18.34'; end if;
  if p_sha is not null and lower(btrim(p_sha)) !~ '^[0-9a-f]{7,40}$' then raise exception '提交编号不对'; end if;
  if p_summary is not null and length(p_summary) > 2000 then raise exception '说明不超过 2000 字'; end if;
  select * into r from release where version = v for update;
  if found then
    update release set commit_sha = coalesce(lower(btrim(p_sha)), release.commit_sha), codename = coalesce(nullif(btrim(p_codename), ''), release.codename),
      summary = coalesce(p_summary, release.summary), prs = coalesce(p_prs, release.prs) where id = r.id;
    return r.id;
  end if;
  select * into prev from release order by deployed_at desc limit 1;
  v_prs := coalesce(p_prs, (select coalesce(array_agg(number order by number), '{}') from gh_pr
                          where merged_at is not null and merged_at <= now() and (prev.id is null or merged_at > prev.deployed_at)));
  insert into release (version, codename, commit_sha, prs, summary, deployed_by)
  values (v, nullif(btrim(p_codename), ''), lower(btrim(p_sha)), v_prs, p_summary, app_uid()) returning id into rid;
  insert into release_note (release_id, target) values (rid, case when split_part(v, '.', 3) = '0' then 'group' else 'assist' end);
  perform emit_event('release', rid, 'deployed', null, 'deployed', jsonb_build_object('version', v, 'prs', to_jsonb(v_prs)));
  return rid;
end $$;
select expose('release_record(text, text, text, int[], text)');

-- 发更新说明：写进通知队列，由正则发到协助群或全员群；一份只发一次
create or replace function release_note_send(p_version text, p_body text, p_target text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r release; n release_note; b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); tg text; oid bigint;
begin
  if app_uid() is not null then perform need_perm('release.manage'); end if;
  select * into r from release where version = regexp_replace(btrim(coalesce(p_version, '')), '^(zhengze-)?v', '');
  if not found then raise exception '没有登记这个版本'; end if;
  select * into n from release_note where release_id = r.id for update;
  if n.status <> 'pending' then raise exception '这一版的更新说明已%', case n.status when 'sent' then '发出' else '定为不发' end; end if;
  if b = '' then raise exception '请写更新说明'; end if;
  if length(b) > 8000 then raise exception '更新说明不超过 8000 字'; end if;
  tg := coalesce(nullif(p_target, ''), n.target);
  if tg not in ('assist', 'group') then raise exception '只能发协助群或全员群'; end if;
  insert into feishu_outbox (target, payload)
  values (tg, jsonb_build_object('text', format('正则更新说明：v%s%s（%s）', r.version, coalesce('「' || r.codename || '」', ''),
            to_char(r.deployed_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD')) || E'\n' || b,
          'kind', 'post', 'plain', true, 'by', '正则', 'url', '#/feedback/releases', 'btn', '查看版本',
          'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')))
  returning id into oid;
  update release_note set status = 'sent', target = tg, body = b, outbox_id = oid, by_id = app_uid(), done_at = now() where id = n.id;
  perform emit_event('release_note', n.id, 'sent', 'pending', 'sent', jsonb_build_object('version', r.version, 'target', tg));
end $$;
select expose('release_note_send(text, text, text)');

-- 不发更新说明（只修了成员看不到的问题）：写明原因
create or replace function release_note_skip(p_version text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r release; n release_note; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is not null then perform need_perm('release.manage'); end if;
  select * into r from release where version = regexp_replace(btrim(coalesce(p_version, '')), '^(zhengze-)?v', '');
  if not found then raise exception '没有登记这个版本'; end if;
  select * into n from release_note where release_id = r.id for update;
  if n.status <> 'pending' then raise exception '这一版的更新说明已办过'; end if;
  if nt is null or length(nt) > 300 then raise exception '请写明不发的原因，不超过 300 字'; end if;
  update release_note set status = 'skipped', note = nt, by_id = app_uid(), done_at = now() where id = n.id;
  perform emit_event('release_note', n.id, 'skipped', 'pending', 'skipped', jsonb_build_object('version', r.version, 'note', nt));
end $$;
select expose('release_note_skip(text, text)');

create or replace view api.release as
  select r.id, r.version, r.codename, r.commit_sha, r.prs, r.summary, r.deployed_at, u.name as deployed_by_name,
         n.status as note_status, n.target as note_target, n.body as note_body, n.note as note_skip_reason, n.done_at as note_at,
         (select coalesce(jsonb_agg(jsonb_build_object('number', g.number, 'title', g.title, 'url', g.url) order by g.number), '[]') from gh_pr g where g.number = any(r.prs)) as pr_list,
         has_perm('release.manage') as can_manage
  from release r join release_note n on n.release_id = r.id left join app_user u on u.id = r.deployed_by
  where app_role() is not null;
grant select on api.release to app_api;
