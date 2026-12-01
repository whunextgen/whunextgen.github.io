-- 0275 平行投稿合作报备（况紫嫣 2026-12-01）
--   原在飞书审批里的「平行投稿合作报备」并到正则：在正则提交和受理，不再走飞书审批。
--   依据：章程第四十三条，中心学生、研究助理及研究实习生有平行投稿或其他合作的，须报备；
--         第五十五条，秘书岗受理外部作者申请及平行投稿、其他合作的报备并登记。
--   字段照搬飞书表单：项目名称、合作单位、是否使用中心资源产出、通讯归属情况、完整作者列表（以上必填），
--         项目文档（选填，飞书云文档链接）、项目文件（选填；正则不存文件，改填文件链接，可填多个）。
--         通讯归属的选项只写在 parallel_report_corr_options() 一处，以后改选项只改这个函数。
--   提交：任何在用的成员都可以提交（submit_parallel_report），提交时私信所有能受理的人。
--   修改、撤回：受理前（待受理、已退回）本人可改（update_parallel_report）、可撤回（withdraw_parallel_report）；受理后不能改。
--         被退回的改完即重新提交，回到待受理，并再私信所有能受理的人。
--   受理：有 budget.evaluate 权限的科研助理和中心负责人受理登记（accept_parallel_report），
--         或退回并写明原因要求补充（return_parallel_report）；结果私信提交人。
--   可见范围：本人、受理人和中心负责人；其他人看不到。
--   通知一律用 notify_user（本人不给自己发）。

create table parallel_report (
  id            uuid primary key default gen_random_uuid(),
  seq           int generated always as identity unique,
  user_id       uuid not null references app_user(id),
  project_name  text not null check (length(btrim(project_name)) between 1 and 200),
  partner       text not null check (length(btrim(partner)) between 1 and 200),
  uses_center   boolean not null,                       -- 是否使用中心资源产出
  corr          text not null,                          -- 通讯归属情况；可选项见 parallel_report_corr_options()，不在表上约束，改选项不影响旧记录
  authors       text not null check (length(btrim(authors)) between 1 and 2000),
  doc_url       text check (doc_url is null or length(doc_url) <= 500),
  file_urls     text[] not null default '{}',
  status        text not null default 'pending' check (status in ('pending','returned','accepted','withdrawn')),
  note          text,                                   -- 最近一次退回的原因
  decided_by    uuid references app_user(id),
  decided_at    timestamptz,
  submitted_at  timestamptz not null default now(),     -- 最近一次提交（含退回后重新提交）的时间
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on parallel_report (user_id, created_at);
create index on parallel_report (status);
select seal('parallel_report');
create trigger audit after insert or update or delete on parallel_report for each row execute function trg_audit();

-- ---------- 小工具 ----------
-- 通讯归属情况的选项：只在这里改
create function parallel_report_corr_options() returns text[] language sql immutable as $$
  select array['中心成员为通讯作者', '合作单位成员为通讯作者', '共同通讯']
$$;

create function parallel_report_status_label(p text) returns text language sql immutable as $$
  select case p when 'pending' then '待受理' when 'returned' then '已退回' when 'accepted' then '已受理'
                when 'withdrawn' then '已撤回' else p end
$$;

-- 能不能受理：有 budget.evaluate 权限的（科研助理），或中心负责人
create function parallel_report_can_accept() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(has_perm('budget.evaluate') or app_role() = 'director', false)
$$;

-- 项目文件链接：每行一个（也认空格、中文逗号、顿号、分号分隔），去重保序
create function parallel_report_links(p text) returns text[] language plpgsql immutable as $$
declare x text; r text[] := '{}';
begin
  foreach x in array regexp_split_to_array(btrim(coalesce(p, '')), '[[:space:]，、；;]+') loop
    continue when x = '';
    if x !~* '^https?://' then raise exception '项目文件链接须以 http:// 或 https:// 开头：%', left(x, 80); end if;
    if length(x) > 500 then raise exception '项目文件链接每个不超过 500 字'; end if;
    if not x = any(r) then r := r || x; end if;
  end loop;
  if cardinality(r) > 20 then raise exception '项目文件链接最多 20 个'; end if;
  return r;
end $$;

create function parallel_report_check(p_project text, p_partner text, p_uses_center boolean, p_corr text, p_authors text, p_doc text) returns void
language plpgsql immutable as $$
begin
  if p_project = '' then raise exception '请填项目名称'; end if;
  if length(p_project) > 200 then raise exception '项目名称不超过 200 字'; end if;
  if p_partner = '' then raise exception '请填合作单位'; end if;
  if length(p_partner) > 200 then raise exception '合作单位不超过 200 字'; end if;
  if p_uses_center is null then raise exception '请选择是否使用中心资源产出'; end if;
  if p_corr is null or not p_corr = any(parallel_report_corr_options()) then
    raise exception '请选择通讯归属情况：%', array_to_string(parallel_report_corr_options(), '、');
  end if;
  if p_authors = '' then raise exception '请填完整作者列表'; end if;
  if length(p_authors) > 2000 then raise exception '完整作者列表不超过 2000 字'; end if;
  if p_doc is not null and p_doc !~* '^https?://\S+$' then raise exception '项目文档链接须以 http:// 或 https:// 开头'; end if;
  if length(p_doc) > 500 then raise exception '项目文档链接不超过 500 字'; end if;
end $$;

-- 私信所有能受理的人（在用的、有 budget.evaluate 权限的和中心负责人）；notify_user 不给本人发
create function parallel_report_tell_acceptors(p_text text) returns void language plpgsql security definer set search_path = public as $$
declare u record;
begin
  for u in select id from app_user where active and (role = 'director' or user_perm(id, 'budget.evaluate')) order by created_at loop
    perform notify_user(u.id, p_text);
  end loop;
end $$;

-- ---------- 提交人 ----------
create function submit_parallel_report(p_project text, p_partner text, p_uses_center boolean, p_corr text, p_authors text,
                                       p_doc_url text default null, p_file_urls text default null) returns int
language plpgsql security definer set search_path = public as $$
declare pj text := btrim(coalesce(p_project, '')); pt text := btrim(coalesce(p_partner, '')); au text := btrim(coalesce(p_authors, ''));
        c text := btrim(p_corr); d text := nullif(btrim(coalesce(p_doc_url, '')), ''); p parallel_report;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform parallel_report_check(pj, pt, p_uses_center, c, au, d);
  insert into parallel_report (user_id, project_name, partner, uses_center, corr, authors, doc_url, file_urls)
  values (app_uid(), pj, pt, p_uses_center, c, au, d, parallel_report_links(p_file_urls))
  returning * into p;
  perform parallel_report_tell_acceptors(format('平行投稿报备待受理（第 %s 号）：%s 提交，项目「%s」，合作单位「%s」。请到正则「平行投稿报备」受理登记或退回。',
    p.seq, (select name from app_user where id = p.user_id), left(p.project_name, 80), left(p.partner, 80)));
  return p.seq;
end $$;

-- 受理前修改：待受理的直接改；已退回的改完即重新提交，回到待受理并私信受理人
create function update_parallel_report(p_seq int, p_project text, p_partner text, p_uses_center boolean, p_corr text, p_authors text,
                                       p_doc_url text default null, p_file_urls text default null) returns void
language plpgsql security definer set search_path = public as $$
declare pj text := btrim(coalesce(p_project, '')); pt text := btrim(coalesce(p_partner, '')); au text := btrim(coalesce(p_authors, ''));
        c text := btrim(p_corr); d text := nullif(btrim(coalesce(p_doc_url, '')), ''); p parallel_report; was text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from parallel_report where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个报备，或不是你提交的'; end if;
  if p.status not in ('pending', 'returned') then raise exception '%的报备不能再改', parallel_report_status_label(p.status); end if;
  perform parallel_report_check(pj, pt, p_uses_center, c, au, d);
  was := p.status;
  update parallel_report set project_name = pj, partner = pt, uses_center = p_uses_center, corr = c, authors = au, doc_url = d,
    file_urls = parallel_report_links(p_file_urls), status = 'pending',
    submitted_at = case when was = 'returned' then now() else submitted_at end, updated_at = now()
  where id = p.id returning * into p;
  if was = 'returned' then
    perform parallel_report_tell_acceptors(format('平行投稿报备第 %s 号已按退回意见修改，重新提交：%s，项目「%s」（上次退回原因：%s）。请到正则「平行投稿报备」受理登记或退回。',
      p.seq, (select name from app_user where id = p.user_id), left(p.project_name, 80), coalesce(left(p.note, 200), '—')));
  end if;
end $$;

create function withdraw_parallel_report(p_seq int) returns void
language plpgsql security definer set search_path = public as $$
declare p parallel_report;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from parallel_report where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个报备，或不是你提交的'; end if;
  if p.status not in ('pending', 'returned') then raise exception '%的报备不能撤回', parallel_report_status_label(p.status); end if;
  update parallel_report set status = 'withdrawn', updated_at = now() where id = p.id;
end $$;

-- ---------- 受理人 ----------
create function accept_parallel_report(p_seq int) returns void
language plpgsql security definer set search_path = public as $$
declare p parallel_report;
begin
  if not parallel_report_can_accept() then raise exception '平行投稿报备由科研助理或中心负责人受理' using errcode = '42501'; end if;
  select * into p from parallel_report where seq = p_seq for update;
  if not found then raise exception '没有这个报备'; end if;
  if p.status <> 'pending' then raise exception '这个报备不在待受理状态（现在是%）', parallel_report_status_label(p.status); end if;
  update parallel_report set status = 'accepted', decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p.id;
  perform notify_user(p.user_id, format('你的平行投稿报备（第 %s 号，项目「%s」）已受理登记。', p.seq, left(p.project_name, 80)));
end $$;

create function return_parallel_report(p_seq int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare p parallel_report; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not parallel_report_can_accept() then raise exception '平行投稿报备由科研助理或中心负责人受理' using errcode = '42501'; end if;
  if n is null then raise exception '退回时请写明原因和要补充的内容'; end if;
  if length(n) > 1000 then raise exception '退回原因不超过 1000 字'; end if;
  select * into p from parallel_report where seq = p_seq for update;
  if not found then raise exception '没有这个报备'; end if;
  if p.status <> 'pending' then raise exception '这个报备不在待受理状态（现在是%）', parallel_report_status_label(p.status); end if;
  update parallel_report set status = 'returned', note = n, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p.id;
  perform notify_user(p.user_id, format('你的平行投稿报备（第 %s 号，项目「%s」）被退回，需要补充：%s。请到正则「平行投稿报备」修改后重新提交。',
    p.seq, left(p.project_name, 80), n));
end $$;

-- ---------- 读 ----------
-- 本人看自己的；受理人和中心负责人看全部；其他人看不到
create view api.parallel_report as
  select r.id, r.seq, r.status, parallel_report_status_label(r.status) as status_label,
         r.project_name, r.partner, r.uses_center, r.corr, r.authors, r.doc_url, r.file_urls,
         r.note, r.submitted_at, r.created_at, r.updated_at, r.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (r.user_id = app_uid()) as mine,
         (r.user_id = app_uid() and r.status in ('pending', 'returned')) as can_edit,
         (r.status = 'pending' and parallel_report_can_accept()) as can_accept
  from parallel_report r join app_user u on u.id = r.user_id left join app_user d on d.id = r.decided_by
  where app_role() is not null and (r.user_id = app_uid() or parallel_report_can_accept());

-- 通讯归属情况的选项，给填报页用
create view api.parallel_report_option as
  select o.label, o.sort::int as sort
  from unnest(parallel_report_corr_options()) with ordinality as o(label, sort)
  where app_role() is not null;

grant select on api.parallel_report, api.parallel_report_option to app_api;

select expose('submit_parallel_report(text, text, boolean, text, text, text, text)',
              'update_parallel_report(int, text, text, boolean, text, text, text, text)',
              'withdraw_parallel_report(int)', 'accept_parallel_report(int)', 'return_parallel_report(int, text)');
revoke all on function parallel_report_tell_acceptors(text), parallel_report_check(text, text, boolean, text, text, text),
                       parallel_report_links(text) from public;
-- 视图里要调这几个小工具
grant execute on function parallel_report_corr_options(), parallel_report_status_label(text), parallel_report_can_accept() to app_api;
