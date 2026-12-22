-- 0672 中心负责人给一个人单独下达主线任务、新建可单独下达的任务（#407），网页和 MCP 都能办
-- 新的完成条件 manual：不按身份类别批量下达，只由中心负责人逐个下达，由中心负责人确认完成（沿用 0646 的确认，到期没确认的不记逾期）。
-- 能单独下达的：manual、一次性的任务，以及没有开关的职责（个别下达的那几种）。按期任务、有开关的职责、助理岗任务由正则按规则下达，不单独下达。
-- 指南：已同步（web/src/guide.tsx「主线任务」；docs/manual/director.md 五之一、member.md 七之一）
alter table director_task_item add column if not exists note text;
alter table director_task_item add column if not exists assigned_by uuid references app_user(id);

create or replace function dtask_recur(p_cond text) returns text language sql immutable as $$
  select case when p_cond = 'thesis_unit' then 'once' when p_cond = 'thesis_biweekly' then 'period' when p_cond like 'duty\_%' then 'duty'
              when p_cond = 'assist_github' then 'post' when p_cond = 'manual' then 'assign' end
$$;
create or replace function dtask_cond_label(p_cond text) returns text language sql immutable as $$
  select case p_cond when 'thesis_unit' then '本人负责的一个申请中或进行中的研究单元标记为毕业论文研究单元'
                     when 'thesis_biweekly' then '毕业论文研究单元本期的双周表在登记日当天登记'
                     when 'assist_github' then '本人的 GitHub 账号已登记并经确认'
                     when 'manual' then '由中心负责人确认完成' end
$$;

-- 完成条件是 manual 的，一定由人确认；从 manual 改成正则判定的，去掉人工确认
create or replace function trg_dtask_manual() returns trigger language plpgsql set search_path = public as $$
begin
  if new.cond = 'manual' then new.manual := true;
  elsif tg_op = 'UPDATE' and old.cond = 'manual' then new.manual := false; end if;
  return new;
end $$;
revoke all on function trg_dtask_manual() from public;
drop trigger if exists dtask_manual on director_task;
create trigger dtask_manual before insert or update on director_task for each row execute function trg_dtask_manual();

do $$
declare r record; d text; n text;
begin
  for r in select * from (values
    ('dtask_item_done(uuid)', $a$  if t.code is null or t.code not like 'duty\_%' then$a$, $b$  if t.manual then return i.confirmed_at; end if;
  if t.code is null or t.code not like 'duty\_%' then$b$),
    -- 挂了研究单元、课题的：停用后不再要求
    ('dtask_item_valid(uuid)', $a$  if t.code is null or t.code not like 'duty\_%' then$a$, $b$  if t.cond = 'manual' then
    return exists (select 1 from app_user where id = i.user_id and active) and (i.project_id is null or exists (select 1 from project p where p.id = i.project_id and p.active));
  end if;
  if t.code is null or t.code not like 'duty\_%' then$b$),
    -- 逾期处理选「不处理」的：只标未完成，不计学期次数、不面谈、不下调
    ('dtask_late_take(uuid)', $a$  if tk.assigner_id is not null and tk.assigner_id = it.user_id then return null; end if;$a$,
     $b$  if tk.assigner_id is not null and tk.assigner_id = it.user_id then return null; end if;
  if tk.cond = 'manual' and tk.overdue = 'none' then return null; end if;$b$),
    ('director_task_save(uuid, text, text, text, text, text, date, text, text, boolean)', $a$  if cardinality(ks) = 0 then raise$a$, $b$  if cardinality(ks) = 0 and p_cond is distinct from 'manual' then raise$b$)
  ) as t(fn, a, b) loop
    d := pg_get_functiondef(('public.' || r.fn)::regprocedure);
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $$;

-- 新建一项可以单独下达的任务；不批量下达（kinds 为空、没有截止时间）。manual = false 的须给正则能判定的完成条件（目前只有 thesis_unit）
create or replace function director_task_create(p_code text, p_title text, p_detail text default null, p_manual boolean default true, p_overdue text default 'meet', p_cond text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_code, '')); tt text := btrim(coalesce(p_title, '')); cd text := nullif(btrim(coalesce(p_cond, '')), ''); v uuid;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人布置' using errcode = '42501'; end if;
  if c !~ '^[a-z][a-z0-9_]{1,39}$' then raise exception '任务代码用小写字母、数字和下划线，字母开头，2 到 40 个字符'; end if;
  if c like 'duty\_%' then raise exception 'duty_ 开头的代码留给职责'; end if;
  if exists (select 1 from director_task where code = c) then raise exception '任务代码「%」已经有了', c; end if;
  if tt = '' or length(tt) > 60 then raise exception '请填写任务标题（不超过 60 个字）'; end if;
  if length(coalesce(p_detail, '')) > 2000 then raise exception '说明不超过 2000 个字'; end if;
  if coalesce(p_overdue, 'meet') not in ('meet', 'none') then raise exception '逾期处理只能是 meet（与布置人面谈，计入学期次数）或 none（不处理）'; end if;
  if coalesce(p_manual, true) then
    if cd is not null and cd <> 'manual' then raise exception '由人确认完成的，不用给完成条件'; end if;
    cd := 'manual';
  elsif cd is null or dtask_recur(cd) is distinct from 'once' then
    raise exception '由正则判定的，完成条件只能从一次性的几种里选（目前是 thesis_unit）；判定不了的请由中心负责人确认';
  end if;
  insert into director_task (code, title, detail, assigner_id, kinds, cond, overdue, active) values (c, tt, nullif(btrim(coalesce(p_detail, '')), ''), app_uid(), '{}', cd, coalesce(p_overdue, 'meet'), true)
  returning id into v;
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), 'INSERT', 'director_task', v, jsonb_build_object('op', 'create', 'code', c, 'title', tt, 'cond', cd, 'overdue', coalesce(p_overdue, 'meet')), nullif(current_setting('app.via', true), ''));
  return v;
end $$;

-- 单独下达。p_person（人员档案编号）和 p_user（账号编号）给一个；p_task 收任务代码或编号。
-- 私信经发送队列，早 9 点发（已过今天 9 点的次日 9 点）；次日 9 点已过截止的，即刻发
create or replace function director_task_assign(p_task text, p_person uuid default null, p_user uuid default null, p_project uuid default null, p_due_at text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare tk director_task; uid uuid; nm text; pj project; due timestamptz; nt text := nullif(btrim(coalesce(p_note, '')), ''); v uuid; at_ timestamptz; a app_user;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人下达' using errcode = '42501'; end if;
  if not d_param_bool('director_task_on', false) then raise exception '主线任务下达（总开关）没有打开，先在「设置 › 规则参数」打开'; end if;
  select * into tk from director_task where code = btrim(coalesce(p_task, '')) or id::text = btrim(coalesce(p_task, ''));
  if not found then raise exception '没有代码为「%」的任务', coalesce(p_task, ''); end if;
  if not tk.active then raise exception '「%」没有启用', tk.title; end if;
  if not (dtask_recur(tk.cond) in ('once', 'assign') or (dtask_recur(tk.cond) = 'duty' and tk.on_key is null)) then
    raise exception '「%」由正则按规则下达，不单独下达', tk.title; end if;
  if (p_person is null) = (p_user is null) then raise exception '请指明下达给谁：人员档案编号或账号编号，给一个'; end if;
  select p.user_id, p.name into uid, nm from person p where (p.id = p_person or p.user_id = p_user) and p.status in ('active', 'offroll') order by p.updated_at desc limit 1;
  if nm is null then raise exception '人员档案里没有这位在岗成员'; end if;
  select * into a from app_user where id = uid and active;
  if a.id is null then raise exception '% 没有在用的账号，收不到任务', nm; end if;
  if dtask_away(uid) then raise exception '% 标了长期不在岗，不下达任务', nm; end if;
  if p_project is not null then
    select * into pj from project where id = p_project and active;
    if not found then raise exception '没有这个在办的研究单元或课题'; end if;
    if pj.owner_id is distinct from uid and not exists (select 1 from project_member m join person p on p.id = m.person_id where m.project_id = pj.id and p.user_id = uid and m.left_on is null) then
      raise exception '% 不在「%」里', nm, pj.name; end if;
  end if;
  due := bj_ts(p_due_at);
  if due is null then raise exception '请写截止时间（北京时间，如 2026-12-28 18:00）'; end if;
  if due <= app_now() then raise exception '截止时间须在现在之后'; end if;
  if length(nt) > 1000 then raise exception '说明不超过 1000 字'; end if;
  perform pg_advisory_xact_lock(hashtext('dtask_assign:' || tk.id || uid));
  if exists (select 1 from director_task_item i where i.task_id = tk.id and i.user_id = uid and i.project_id is not distinct from p_project and i.status in ('open', 'overdue')) then
    raise exception '% 已有一条没办完的「%」', nm, tk.title; end if;
  v := gen_random_uuid();
  insert into director_task_item (id, task_id, key, user_id, project_id, obj_id, due_at, note, assigned_by) values (v, tk.id, 'assign:' || v, uid, p_project, p_project, due, nt, app_uid());
  -- 对这个人不成立的（如改名任务没挂本人负责的研究单元），下一轮就会撤销，当场拦下
  if not dtask_item_valid(v) then raise exception '「%」对%不适用：研究单元按命名规矩改名的，须选本人负责的研究单元', tk.title, nm; end if;
  if not dtask_item_valid(v) then raise exception '「%」下达不成：须指明本人负责、在办的研究单元', tk.title; end if;
  if dtask_item_done(v) is not null then raise exception '% 已经完成「%」，不用下达', nm, tk.title; end if;
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), 'INSERT', 'director_task_item', v, jsonb_build_object('op', 'assign', 'code', tk.code, 'user_id', uid, 'project_id', p_project, 'due_at', due), nullif(current_setting('app.via', true), ''));
  if uid is distinct from app_uid() then
    at_ := notice_send_at(null);
    if at_ >= due then at_ := now(); end if;
    -- 没有飞书身份的走 notify_user_link 的老路：记成没送达，对方有了身份再补发
    if coalesce(a.feishu_union_id, a.feishu_open_id) is null then
      perform notify_user_link(uid, format('主线任务：中心负责人给你下达了「%s」，%s（北京时间）截止', tk.title, to_char(due at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), '#/tasks/main', '查看任务');
    else
      insert into feishu_outbox (target, user_id, next_at, requeued_at, payload)
      values (coalesce(a.feishu_union_id, a.feishu_open_id), uid, at_, at_, jsonb_build_object('text',
        format('主线任务：中心负责人给你下达了「%s」%s，%s（北京时间）截止%s', tk.title, case when pj.id is not null then format('（%s）', pj.name) else '' end,
          to_char(due at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), coalesce('。说明：' || nt, '')),
        'by', notice_by(), 'url', '#/tasks/main', 'btn', '查看任务', 'dtask_item', v, 'at', to_char(at_ at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')));
    end if;
  end if;
  return v;
end $$;

-- 撤销单独下达的一条（下错了人、写错了截止）；还没发出的私信一并取消
create or replace function director_task_unassign(p_item uuid) returns void language plpgsql security definer set search_path = public as $$
declare i director_task_item;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人撤销' using errcode = '42501'; end if;
  select * into i from director_task_item where id = p_item for update;
  if not found or i.assigned_by is null then raise exception '只能撤销单独下达的条目'; end if;
  if i.status <> 'open' then raise exception '这一条已办结或已逾期，不能撤销'; end if;
  update director_task_item set status = 'cancelled' where id = p_item;
  update feishu_outbox set status = 'cancelled', last_error = '任务已撤销，没有发出', next_at = null, updated_at = now() where status = 'queued' and payload->>'dtask_item' = p_item::text;
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), 'UPDATE', 'director_task_item', p_item, jsonb_build_object('op', 'unassign'), nullif(current_setting('app.via', true), ''));
end $$;

select expose('director_task_create(text, text, text, boolean, text, text)', 'director_task_assign(text, uuid, uuid, uuid, text, text)', 'director_task_unassign(uuid)');

-- 视图末尾补：条目的说明、是否单独下达、完成条件的说明；任务能不能单独下达
do $$
declare d text; n text;
begin
  d := rtrim(pg_get_viewdef('api.director_task_item'::regclass, true), E'; \n');
  n := regexp_replace(d, E'(\\s+FROM director_task_item i\\s)', E',\n    i.note,\n    i.assigned_by IS NOT NULL AS assigned,\n    t.detail\\1');
  if n = d then raise exception '任务条目视图没有改上'; end if;
  execute 'create or replace view api.director_task_item as ' || n;
  d := rtrim(pg_get_viewdef('api.director_task'::regclass, true), E'; \n');
  n := regexp_replace(d, E'(\\s+FROM director_task t\\s)', E',\n    app_role() = ''director'' AND t.active AND (dtask_recur(t.cond) = ANY (ARRAY[''once'', ''assign'']) OR dtask_recur(t.cond) = ''duty'' AND t.on_key IS NULL) AS can_assign\\1');
  if n = d then raise exception '任务视图没有改上'; end if;
  execute 'create or replace view api.director_task as ' || n;
end $$;
