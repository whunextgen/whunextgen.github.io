-- 0330 离开只走一条路、离开时一次撤干净、登录可撤销（联动计划第 0 阶段 0-1、0-2、0-3）
--   一、登录版本号：app_user.session_version。停用、改角色时加一；接口层把版本号签进会话，每次请求核对「在岗且版本一致」，
--       版本对不上的旧会话、旧访问令牌立即失效。session_ok() 供接口层每个请求查一次。
--   二、人员离开统一由 person_leave(人员, 日期, 原因, 途径) 办理：档案改状态、离职登记、学期考核退组、联席会议退组决定、名册导入
--       都改为调用它。状态从别处直接改成「已离开」的，触发器照样写 person.left 事件（途径记 direct），不会漏。
--   三、person.left 的处理函数（event_rule 登记）：停账号；撤访问令牌、角色授权、中心负责人委托的飞书授权；
--       集群账号、发给个人的 API key 和资产、研究单元的 key 列为待收回（leave_action），Aldine 项目共享和登录列为待撤（等 Aldine 接口）。
--   四、账号停用（不论是不是离开）同样撤令牌和授权；重新启用不恢复，须重新授予。重新在岗写 person.returned 事件并告知人事。

-- ---------- 一、登录版本号 ----------
alter table app_user add column if not exists session_version int not null default 1;
alter table api_token add column if not exists user_version int;
update api_token t set user_version = u.session_version from app_user u where u.id = t.user_id and t.user_version is null;

create or replace function trg_app_user_version() returns trigger language plpgsql as $$
begin
  if (old.active and not new.active) or new.role is distinct from old.role then
    new.session_version := old.session_version + 1;
  end if;
  return new;
end $$;
drop trigger if exists app_user_version on app_user;
create trigger app_user_version before update of active, role on app_user for each row execute function trg_app_user_version();

-- 接口层每个请求查一次：账号在岗，且会话里的版本号与账号一致（没带版本号的旧会话按 1 算）
create or replace function session_ok(p_uid uuid, p_ver int) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select u.active and u.session_version = coalesce(p_ver, 1) from app_user u where u.id = p_uid), false)
$$;

-- 访问令牌：签发时记下持有人的版本号，持有人停用、离开或改角色后旧令牌失效
create or replace function create_api_token(p_name text, p_hash text, p_tail text, p_write boolean, p_days integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := app_uid(); r uuid;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception '请填写令牌的用途'; end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception '有效期须在 1 到 365 天之间'; end if;
  if (select count(*) from api_token where user_id = me and revoked_at is null and expires_at > now()) >= 5 then
    raise exception '每人最多同时持有 5 个有效令牌，请先停用不用的';
  end if;
  insert into api_token (user_id, name, hash, tail, can_write, expires_at, user_version)
    values (me, trim(p_name), p_hash, p_tail, coalesce(p_write, false), now() + make_interval(days => p_days),
            (select session_version from app_user where id = me)) returning id into r;
  return r;
end $$;

create or replace function api_token_login(p_hash text)
returns table(token_id uuid, user_id uuid, can_write boolean) language sql security definer set search_path = public as $$
  update api_token t set last_used_at = now(), calls = calls + 1
   where t.hash = p_hash and t.revoked_at is null and t.expires_at > now()
     and exists (select 1 from app_user u where u.id = t.user_id and u.active and u.session_version = coalesce(t.user_version, u.session_version))
  returning t.id, t.user_id, t.can_write
$$;

-- ---------- 二、撤销一个账号的全部访问 ----------
-- 访问令牌（含智能体和 MCP 用的）、角色授权、中心负责人委托给正则的飞书授权。幂等，返回各撤了几项
create or replace function user_access_revoke(p_user uuid, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nt int; ng int; nf int; nm text;
begin
  if p_user is null then return '{}'::jsonb; end if;
  select name into nm from app_user where id = p_user;
  update api_token set revoked_at = now(), revoked_by = app_uid() where user_id = p_user and revoked_at is null;
  get diagnostics nt = row_count;
  update rbac_grant set revoked_at = now(), revoked_by = app_uid() where user_id = p_user and revoked_at is null;
  get diagnostics ng = row_count;
  update feishu_user_grant set status = 'revoked', refresh_cipher = null, access_cipher = null, access_expires_at = null, refresh_expires_at = null,
    version = version + 1, last_error = left(coalesce(p_why, '授权人账号已停用'), 300)
  where user_id = p_user and status <> 'revoked';
  get diagnostics nf = row_count;
  if nt + ng + nf > 0 then
    insert into rbac_log (actor, action, user_id, summary) values (app_uid(), 'revoke_all', p_user,
      format('%s %s：撤销访问令牌 %s 个、角色授权 %s 项%s', coalesce(nm, '—'), coalesce(p_why, '账号停用'), nt, ng,
             case when nf > 0 then '、中心负责人委托的飞书授权' else '' end));
  end if;
  return jsonb_build_object('tokens', nt, 'grants', ng, 'feishu_grant', nf);
end $$;

-- 账号停用即撤；重新启用不恢复（撤掉的令牌和授权留着撤销记录，要用须重新签发、重新授予）
create or replace function trg_app_user_off() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.active and not new.active then perform user_access_revoke(new.id, '账号停用'); end if;
  return null;
end $$;
drop trigger if exists app_user_off on app_user;
create trigger app_user_off after update of active on app_user for each row execute function trg_app_user_off();

-- ---------- 三、离开后待办的收尾：收回资源、撤 Aldine ----------
create table if not exists leave_action (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references person,
  user_id    uuid references app_user,
  kind       text not null check (kind in ('aldine','cluster_account','api_key','asset','unit_key')),
  ref_id     uuid,
  title      text not null check (length(title) between 1 and 200),
  status     text not null default 'pending' check (status in ('pending','done','skipped')),
  created_at timestamptz not null default now(),
  done_by    uuid references app_user,
  done_at    timestamptz,
  note       text check (note is null or length(note) <= 300)
);
create unique index if not exists leave_action_once on leave_action (person_id, kind, coalesce(ref_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'pending';
create index if not exists leave_action_pending on leave_action (kind) where status = 'pending';
select seal('leave_action');

-- 谁来办：Aldine 由接口层自动办（接口没接上之前由管账号的人在 Aldine 里手动移除）；其余由分发和收回资源的人办
create or replace function leave_action_perm(p_kind text) returns text language sql immutable as $$
  select case when p_kind = 'aldine' then 'user.manage' else 'resource.grant' end
$$;

-- 办完或不必办：办的人登记一句
create or replace function leave_action_done(p_id uuid, p_done boolean default true, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a leave_action; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into a from leave_action where id = p_id for update;
  if not found then raise exception '没有这项收尾'; end if;
  if app_uid() is not null then perform need_perm(leave_action_perm(a.kind)); end if;
  if a.status <> 'pending' then return; end if;
  if nt is not null and length(nt) > 300 then raise exception '说明不得超过 300 个字'; end if;
  if not coalesce(p_done, true) and nt is null then raise exception '不必办的请写明原因'; end if;
  update leave_action set status = case when coalesce(p_done, true) then 'done' else 'skipped' end, done_by = app_uid(), done_at = now(), note = nt where id = p_id;
  perform emit_event('leave_action', p_id, case when coalesce(p_done, true) then 'done' else 'skipped' end, 'pending',
                     case when coalesce(p_done, true) then 'done' else 'skipped' end, jsonb_build_object('kind', a.kind, 'person_id', a.person_id));
end $$;

-- 接口层定时任务取待撤的 Aldine 共享和登录（只有系统身份能取）。TODO(track c)：Aldine 接口接上后，
-- 由 worker 按 user_id / 邮箱在 Aldine 里移出全部项目、结束登录，办完调 leave_action_done(id, true, 结果)
create or replace function leave_aldine_todo() returns table (id uuid, user_id uuid, email text, name text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select a.id, a.user_id, u.email, u.name, a.created_at from leave_action a left join app_user u on u.id = a.user_id
    where a.kind = 'aldine' and a.status = 'pending' order by a.created_at limit 20;
end $$;

-- ---------- 四、统一的离开办理 ----------
create or replace function person_leave(p_person uuid, p_date date default null, p_reason text default null, p_via text default 'record')
returns boolean language plpgsql security definer set search_path = public as $$
declare p person; d date; v text := coalesce(nullif(btrim(coalesce(p_via, '')), ''), 'record');
begin
  if app_uid() is not null and not has_perm('people.manage') and app_role() is distinct from 'director' then
    raise exception '当前角色无权办理离开（需要权限：维护人员）' using errcode = '42501';
  end if;
  if v not in ('record','hr_exit','term_review','council_removal','roster','direct') then raise exception '离开途径不对'; end if;
  select * into p from person where id = p_person for update;
  if not found then raise exception '人员档案不存在'; end if;
  if p.status = 'left' then return false; end if;
  if p.user_id is not null and p.user_id = app_uid() then raise exception '不得将本人登记为已离开'; end if;
  d := coalesce(p_date, app_today());
  if p.joined_on is not null and d < p.joined_on then raise exception '离开日期不得早于加入日期'; end if;
  perform set_config('app.leave_ctx', jsonb_build_object('via', v, 'reason', left(nullif(btrim(coalesce(p_reason, '')), ''), 300))::text, true);
  update person set status = 'left', left_on = d, updated_at = now() where id = p_person;
  perform set_config('app.leave_ctx', '', true);
  return true;
end $$;

-- 状态一变就写事件：改成已离开写 person.left（经 person_leave 的带途径和原因，别处直接改的记 direct），回到在岗写 person.returned
create or replace function trg_person_left_event() returns trigger language plpgsql security definer set search_path = public as $$
declare c jsonb := nullif(current_setting('app.leave_ctx', true), '')::jsonb;
begin
  if new.status = 'left' and old.status is distinct from 'left' then
    perform emit_event('person', new.id, 'left', old.status, 'left', jsonb_build_object('via', coalesce(c->>'via', 'direct'), 'reason', c->>'reason',
      'date', coalesce(new.left_on, app_today()), 'user_id', new.user_id, 'name', new.name));
  elsif old.status = 'left' and new.status in ('active','offroll') then
    perform emit_event('person', new.id, 'returned', 'left', new.status, jsonb_build_object('user_id', new.user_id, 'name', new.name));
  end if;
  return null;
end $$;
-- 触发器名排在 roster_person_sync、sync 之前：处理函数看到的名下对象（组织者、试做）还没被清掉
drop trigger if exists person_left_event on person;
create trigger person_left_event after update of status on person for each row execute function trg_person_left_event();

-- ---------- 五、person.left 的处理函数 ----------
-- 停账号、撤访问
create or replace function leave_h_access(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := (select user_id from person where id = e.obj_id);
begin
  if u is null then return; end if;
  update app_user set active = false, updated_at = now() where id = u and active;
  perform user_access_revoke(u, '已离开中心');
end $$;

-- 列出待收回的资源和待撤的 Aldine，告诉办的人
create or replace function leave_h_recall(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := (select user_id from person where id = e.obj_id); nm text := coalesce(e.data->>'name', (select name from person where id = e.obj_id)); n int := 0; r record;
begin
  if u is null then return; end if;
  insert into leave_action (person_id, user_id, kind, title) values (e.obj_id, u, 'aldine', format('在 Aldine 移出 %s 参与的全部项目并结束登录', nm))
  on conflict do nothing;
  for r in select a.username from cluster_account a where a.user_id = u and a.status <> 'bad' loop
    insert into leave_action (person_id, user_id, kind, title) values (e.obj_id, u, 'cluster_account', left(format('收回集群账号 %s', r.username), 200)) on conflict do nothing;
    n := n + 1;
  end loop;
  for r in select a.id, s.name, s.kind, a.asset_no from resource_allocation a join resource s on s.id = a.resource_id
           where a.user_id = u and a.returned_on is null loop
    insert into leave_action (person_id, user_id, kind, ref_id, title)
    values (e.obj_id, u, case when r.kind = 'api' then 'api_key' else 'asset' end, r.id,
            left(format('收回%s「%s」%s', case when r.kind = 'api' then ' API key' else '资产' end, r.name, coalesce('（' || r.asset_no || '）', '')), 200))
    on conflict do nothing;
    n := n + 1;
  end loop;
  for r in select p.id, p.name from project p where p.owner_id = u and p.layer = 'paper' and p.active
           and exists (select 1 from secret s where s.owner_kind = 'unit' and s.owner_id = p.id) loop
    insert into leave_action (person_id, user_id, kind, ref_id, title) values (e.obj_id, u, 'unit_key', r.id, left(format('研究单元「%s」的 API key：负责人已离开，核对后更换或收回', r.name), 200))
    on conflict do nothing;
    n := n + 1;
  end loop;
  if n > 0 then
    perform notify_perm('resource.grant', format('人员离开：%s 已离开中心，名下有 %s 项集群账号、API key 或资产待收回，见「我的事项」', nm, n));
  end if;
end $$;

-- 重新在岗：原来的授权和令牌已在离开时撤销，不自动恢复，告诉维护人员的人
create or replace function leave_h_returned(e object_event) returns void language plpgsql security definer set search_path = public as $$
declare nm text := coalesce(e.data->>'name', (select name from person where id = e.obj_id));
begin
  if (e.data->>'user_id') is null then return; end if;
  perform notify_perm('people.manage', format('重新在岗：%s 的档案已改回在岗，账号已重新启用。离开时撤销的角色授权、访问令牌不会恢复，需要的请重新授予', nm));
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'left', 'leave_h_access', '离开：停账号，撤访问令牌、角色授权、委托的飞书授权（0330）'),
  ('person', 'left', 'leave_h_recall', '离开：集群账号、API key、资产、研究单元 key 列为待收回，Aldine 列为待撤（0330）'),
  ('person', 'returned', 'leave_h_returned', '重新在岗：提醒原授权不恢复（0330）')
on conflict do nothing;

-- 待办：收尾事项给有权办的人
create or replace view todo_src_t0_leave_action as
  select u.id as user_id, ('leave_' || a.kind)::text as kind, 'leave_action'::text as obj_kind, a.id as obj_id, a.title,
         '#/hr/exit'::text as link, a.created_at as since, null::date as due
  from leave_action a join app_user u on u.active and user_perm(u.id, leave_action_perm(a.kind))
  where a.status = 'pending';

-- 页面和 MCP：收尾清单（有权办的人和维护人员的人看得到）
create or replace view api.leave_action as
  select a.id, a.person_id, p.name as person_name, a.kind, a.ref_id, a.title, a.status, a.created_at, a.done_at,
         (select name from app_user where id = a.done_by) as done_by_name, a.note,
         has_perm(leave_action_perm(a.kind)) as can_do
  from leave_action a join person p on p.id = a.person_id
  where app_role() is not null and (has_perm('people.manage') or has_perm(leave_action_perm(a.kind)));
grant select on api.leave_action to app_api;

-- ---------- 六、各条离开的路改为调用 person_leave ----------
-- 人员档案：改成已离开的经 person_leave（其余字段照常保存）
create or replace function save_person_record(p_id uuid, p_no text, p_name text, p_kind text, p_status text, p_joined date, p_left date, p_edu text, p_school text, p_direction text, p_mentor text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); no_ text := nullif(btrim(coalesce(p_no, '')), ''); k text := nullif(btrim(coalesce(p_kind, '')), '');
  s text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'active'); old person; pid uuid; nx int;
  t text[] := array[nullif(btrim(coalesce(p_edu, '')), ''), nullif(btrim(coalesce(p_school, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''),
                    nullif(btrim(coalesce(p_mentor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  perform need_perm('people.manage');
  if n = '' then raise exception '请填写姓名'; end if;
  if length(n) > 40 then raise exception '姓名不得超过 40 个字'; end if;
  if k is not null and k not in ('teacher','postdoc','phd','master','ra','ri','visitor','external') then
    raise exception '类别仅限教师、博士后、博士、硕士、研究助理、研究实习生、访问学生或外部人员';
  end if;
  if s not in ('active','offroll','left') then raise exception '状态仅限在岗、非编或已离开'; end if;
  if exists (select 1 from person where name = n and id is distinct from p_id) then raise exception '已有名为「%」的人员，同名请加备注区分', n; end if;
  if no_ is not null and length(no_) > 20 then raise exception '编号不得超过 20 个字符'; end if;
  if no_ is not null and exists (select 1 from person where no = no_ and id is distinct from p_id) then raise exception '编号「%」已被占用', no_; end if;
  if exists (select 1 from unnest(t) x where length(x) > 300) then raise exception '学历、学校、研究方向、导师和备注每项不得超过 300 个字'; end if;
  if p_joined is not null and p_left is not null and p_left < p_joined then raise exception '离开日期不得早于加入日期'; end if;
  if p_id is null then
    if no_ is null and k in ('ra','ri','master') then
      perform pg_advisory_xact_lock(hashtext('person_no'));
      select coalesce(max(substring(no from '-(\d+)$')::int), 0) + 1 into nx from person where no ~ '^[A-Za-z]+-\d+$';
      no_ := case k when 'ra' then 'RA' when 'ri' then 'RI' else 'Master' end || '-' || lpad(nx::text, 3, '0');
    end if;
    -- 新建即为已离开的是补录历史，没有账号、名下没有东西，不走离开办理
    insert into person (no, name, kind, status, joined_on, left_on, edu, school, direction, mentor, note)
    values (no_, n, k, s, p_joined, case when s = 'left' then coalesce(p_left, app_today()) end, t[1], t[2], t[3], t[4], t[5]) returning id into pid;
  else
    select * into old from person where id = p_id for update;
    if not found then raise exception '人员档案不存在'; end if;
    update person set no = no_, name = n, kind = k,
           status = case when s = 'left' and old.status <> 'left' then old.status else s end, joined_on = p_joined,
           left_on = case when s = 'left' and old.status = 'left' then coalesce(p_left, old.left_on, app_today()) when s = 'left' then old.left_on end,
           edu = t[1], school = t[2], direction = t[3], mentor = t[4], note = t[5], updated_at = now() where id = p_id;
    if s = 'left' and old.status <> 'left' then
      perform person_leave(p_id, coalesce(p_left, app_today()), '人员档案改为已离开', 'record');
    end if;
    pid := p_id;
  end if;
  return pid;
end $$;

-- 离职登记：交接办完、到生效日后办理离职
create or replace function hr_execute_person_exit(p_id uuid, p_revision integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare x hr_exit; p person;
begin
  perform need_perm('hr.manage'); perform need_perm('people.manage');
  select * into x from hr_exit where id = p_id for update;
  if x.id is null or x.revision is distinct from p_revision or x.state <> 'approved' or x.effective_on > app_today() then raise exception '须经批准、到生效日且版本一致'; end if;
  if not exists (select 1 from hr_handover where exit_id = x.id) or exists (select 1 from hr_handover where exit_id = x.id and not done) then raise exception '请先完成全部交接事项'; end if;
  select * into p from person where id = x.person_id for update;
  if exists (select 1 from project_member m where m.user_id = p.user_id and m.left_on is null and member_holding(m.project_id, p.user_id) > 0) then raise exception '项目接口额度尚未收回，请负责人先办理回收'; end if;
  update project_member set left_on = x.effective_on, removed_by = app_uid() where user_id = p.user_id and left_on is null;
  perform person_leave(p.id, x.effective_on, x.public_note, 'hr_exit');
  perform hr_action('exit', x.id, 'verify', '{}', x.revision);
  update hr_work_item set state = 'done' where object_kind = 'exit' and object_id = x.id and state = 'open';
  insert into hr_event (object_kind, object_id, actor_id, action) values ('exit', x.id, app_uid(), 'person_exit_applied');
  return x.id;
end $$;

-- 学期考核退组：中心负责人采纳
create or replace function decide_term_leave(p_id uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r term_review;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into r from term_review where id = p_id for update;
  if not found or r.status <> 'leave_pending' then raise exception '只能对已生效的退组建议作决定'; end if;
  update term_review set status = 'done', decided_at = now(), decided_note = format('中心负责人%s%s', case when p_accept then '同意退组' else '不予采纳' end, coalesce('：' || nullif(btrim(coalesce(p_note, '')), ''), '')) where id = p_id;
  perform emit_event('term_review', p_id, case when p_accept then 'leave_accepted' else 'leave_declined' end, 'leave_pending', 'done', jsonb_build_object('person_id', r.person_id));
  if p_accept then perform person_leave(r.person_id, app_today(), format('%s 学期考核退组', r.term), 'term_review'); end if;
  perform council_notify(r.user_id, format('中心负责人决定：%s 学期考核的退组建议%s%s', r.term, case when p_accept then '予以采纳，人员档案记为已离开' else '不予采纳' end,
    coalesce('。说明：' || nullif(btrim(coalesce(p_note, '')), ''), '')));
end $$;

-- 联席会议退组建议：中心负责人采纳
create or replace function decide_removal(p_id uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m motion; pr person;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into m from motion where id = p_id for update;
  if not found or m.ref_kind <> 'removal' or m.status <> 'effective' or m.director_decision is not null then raise exception '只能对已生效、尚未决定的退组建议作决定'; end if;
  select * into pr from person where id = m.ref_id for update;
  update motion set director_decision = case when p_accept then 'accepted' else 'declined' end, decided_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
  perform emit_event('motion', p_id, case when p_accept then 'removal_accepted' else 'removal_declined' end, null, null, jsonb_build_object('person_id', pr.id));
  if p_accept then
    perform person_leave(pr.id, app_today(), format('联席会议第 %s 号决议退组', m.seq), 'council_removal');
    perform council_notify(pr.user_id, format('中心负责人决定：根据联席会议第 %s 号决议，%s 退组%s', m.seq, pr.name, coalesce('。说明：' || nullif(btrim(coalesce(p_note, '')), ''), '')));
  else
    perform council_notify(pr.user_id, format('中心负责人决定：联席会议第 %s 号退组建议不予采纳%s', m.seq, coalesce('。说明：' || nullif(btrim(coalesce(p_note, '')), ''), '')));
  end if;
end $$;

-- 名册导入：名册里改成已离开的经 person_leave；新建的直接按名册状态建
create or replace function hr_roster_apply(p_source text, p_rows jsonb, p_revision text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare preview jsonb; entry jsonb; item jsonb; pid uuid; cnt int := 0; cur text; st text;
begin
  perform need_perm('hr.manage'); perform need_perm('people.manage');
  lock table person in share row exclusive mode; lock table hr_roster_identity in share row exclusive mode;
  preview := hr_roster_preview(p_source, p_rows);
  if preview->>'revision' is distinct from p_revision then raise exception '人员数据已变化，请重新预览核对'; end if;
  if (preview->>'blocked')::boolean then raise exception '存在待核对记录，不能导入'; end if;
  for entry in select value from jsonb_array_elements(preview->'entries') loop
    item := entry->'after'; pid := (entry->>'person_id')::uuid; st := item->>'status';
    if pid is null then insert into person (name, status) values (item->>'name', st) returning id into pid; end if;
    select status into cur from person where id = pid;
    update person set name = btrim(item->>'name'), kind = item->>'kind',
      status = case when st = 'left' and cur <> 'left' then cur else st end,
      school = case when item ? 'school' then nullif(item->>'school', '') else school end,
      edu = case when item ? 'edu' then nullif(item->>'edu', '') else edu end,
      direction = case when item ? 'direction' then nullif(item->>'direction', '') else direction end,
      joined_on = case when item ? 'joined_on' then nullif(item->>'joined_on', '')::date else joined_on end,
      left_on = case when st = 'left' and cur <> 'left' then left_on when item ? 'left_on' then nullif(item->>'left_on', '')::date else left_on end
    where id = pid;
    if st = 'left' and cur <> 'left' then
      perform person_leave(pid, case when item ? 'left_on' then nullif(item->>'left_on', '')::date end, format('名册导入（%s）', p_source), 'roster');
    end if;
    insert into hr_roster_identity (source, source_id, person_id) values (p_source, entry->>'source_id', pid) on conflict do nothing;
    cnt := cnt + 1;
  end loop;
  insert into hr_event (object_kind, object_id, actor_id, action, note) values ('roster', gen_random_uuid(), app_uid(), 'import', jsonb_build_object('source', p_source, 'count', cnt, 'revision', p_revision)::text);
  return jsonb_build_object('applied', cnt);
end $$;

-- 只在库里调用的：不开放给接口角色
revoke execute on function user_access_revoke(uuid, text) from public;
revoke execute on function leave_h_access(object_event) from public;
revoke execute on function leave_h_recall(object_event) from public;
revoke execute on function leave_h_returned(object_event) from public;

select rebuild_my_todo();
