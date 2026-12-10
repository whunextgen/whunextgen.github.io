-- 0383 联动修复 · 会议线（d）之四：飞书的日历、妙记、群、任务、知识库
--   一、日程改名按正则记下的日程编号改：读中心日历时记下每个场次的日程标题，改名时按标题对出场次、用场次的 cal_event_id 改，
--       不再在日历上按标题搜（calendar_rename_todo 给出编号）。中心日历只按编号找（worker 改，不再取搜索结果第一条）。
--   二、录音稿整理的范围待定（计划 4-10）：做成参数 transcript_kinds（会议类别的列表），默认照旧只整理研讨会。
--   三、全员群、协助群的编号从部署配置改为设置项（path_param notice_chat / assist_chat），中心负责人在「设置 · 飞书」里选；没设的照旧用部署配置。
--   四、正则所在的群：读到的群列表是全的时候，没读到的标为已离开，不再列出；在用的群（全员群、协助群、联席会议群、研讨会群）离开了的通知中心负责人。
--   五、群里 @ 人按飞书编号对：消息入队时把要 @ 的人（姓名）换成人员编号和飞书编号（mention_users），发送时按群成员的编号核对，不再按显示名对。
--   六、发到群里失败的消息可以重发（outbox_resend）。
--   七、双周表的飞书任务跟着负责人走：本期中途换负责人的，已建的任务改派给新负责人；建任务连续失败的，私信负责人去正则登记，不再静默记失败。
--   八、使用手册在知识库的节点编号放进设置（path_param manual_nodes），中心负责人可改；guide.tsx 不再写死。

insert into path_param (key, value) values
  ('transcript_kinds', '["seminar"]'::jsonb),   -- 计划 4-10 待定：散会后取逐字稿、找质疑的会议类别
  ('notice_chat', 'null'::jsonb),               -- 全员群；空着用部署配置 NOTICE_CHAT_ID
  ('assist_chat', 'null'::jsonb),               -- 协助群；空着用部署配置 ASSIST_CHAT_ID
  ('manual_nodes', jsonb_build_object(
     'home', 'H1vgwKjqMixhUZkSSSAc0y8unEf', 'member', 'AlSAwmqUYildutkpa93cX2Zknrc', 'intern', 'CsWTwjlQYiojBSkIWS0cvWrfnRb',
     'unit', 'Njc0w7MGdivRGrkgr7kcYFcTnuh', 'topic', 'KzY8wg8fpiChWekaK9KcPgmKnAc', 'finance', 'KCjBwkMImigpXNkjsYfcNnRUnQd',
     'resource', 'OyTPwdwu5iUp2TkuvB7cJ51BnEh', 'hr', 'PtuswXnNRibckwkHPricbv3Ynzg', 'assistant', 'NXoCw5w2wi7F52ko0SCc7bTGnHg',
     'director', 'JfEgwuv9Vi0fWukcVvAcZfwMnJc'))
on conflict (key) do nothing;

-- ---------- 一、日程改名按日程编号 ----------
create or replace function cal_norm(p text) returns text language sql immutable as $$
  select lower(regexp_replace(normalize(coalesce(p, ''), NFKC), '[[:space:] 　​]+', '', 'g'))
$$;

drop function if exists calendar_rename_todo();
create function calendar_rename_todo() returns table (id uuid, from_title text, to_title text, targets jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query with t as (update calendar_rename r set tries = r.tries + 1 where r.status = 'queued' returning r.id, r.from_title, r.to_title, r.created_at)
    select t.id, t.from_title, t.to_title,
      (select coalesce(jsonb_agg(distinct jsonb_build_object('event_id', g.event_id, 'kind', g.kind, 'summary', g.summary)), '[]'::jsonb)
       from (select case when m.cal_event_id ~ '_[0-9]{9,13}$' and not coalesce(m.cal_exception, false) then calendar_root_id(m.cal_event_id) else m.cal_event_id end as event_id,
                    case when m.cal_event_id ~ '_[0-9]{9,13}$' then case when coalesce(m.cal_exception, false) then '重复日程里单独改过的那一次' else '重复日程' end else '日程' end as kind,
                    m.cal_title as summary
             from meeting_session m
             where m.cal_event_id is not null and m.cal_title is not null and cal_norm(m.cal_title) = cal_norm(t.from_title) and m.status in ('scheduled','open')) g)
    from t order by t.created_at;
end $$;
select expose('calendar_rename_todo()');

-- 改成功的：场次上记的标题跟着改，下一次读日历前不会再被认作原标题
create or replace function calendar_rename_done(p_id uuid, p_results jsonb, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare bad boolean := jsonb_array_length(coalesce(p_results, '[]')) = 0
  or exists (select 1 from jsonb_array_elements(coalesce(p_results, '[]')) x where not coalesce((x->>'ok')::boolean, false));
  r calendar_rename;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update calendar_rename set results = coalesce(p_results, '[]'), note = left(p_note, 300),
    status = case when not bad then 'done' when tries >= 5 then 'failed' else 'queued' end,
    done_at = case when not bad or tries >= 5 then now() end
  where id = p_id and status = 'queued' returning * into r;
  if found then
    update meeting_session m set cal_title = r.to_title
    where m.cal_title is not null and cal_norm(m.cal_title) = cal_norm(r.from_title)
      and exists (select 1 from jsonb_array_elements(coalesce(p_results, '[]')) x where coalesce((x->>'ok')::boolean, false)
                  and (x->>'event_id' = m.cal_event_id or x->>'event_id' = calendar_root_id(m.cal_event_id)));
  end if;
end $$;

-- ---------- 二、录音稿整理的范围 ----------
create or replace function transcript_todo() returns table(event_id uuid, zoom_id text, minutes_link text) language plpgsql security definer set search_path = public as $$
declare kinds text[] := coalesce((select array_agg(x) from path_param p, jsonb_array_elements_text(case when jsonb_typeof(p.value) = 'array' then p.value else '[]' end) x where p.key = 'transcript_kinds'), array['seminar']);
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select e.id, e.zoom_id, e.minutes_link from attend_event e left join meeting_transcript t on t.event_id = e.id
  where e.kind = any(kinds) and e.ended_at is not null and e.ended_at > now() - interval '4 days' and e.ended_at < now() - interval '1 hour'
    and (e.zoom_id is not null or e.minutes_link ~ '/minutes/')
    and (t.event_id is null
      or (t.body is null and t.tries < 3 and t.tried_at < now() - interval '20 hours')
      -- 妙记没共享给正则：两天内每小时再试
      or (t.body is null and t.note like '%2091005%' and t.tries < 60 and t.tried_at < now() - interval '1 hour' and e.ended_at > now() - interval '2 days'))
  order by e.ended_at desc limit 10;
end $$;

create or replace function set_transcript_kinds(p_kinds text[]) returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  foreach k in array coalesce(p_kinds, '{}') loop
    if k not in ('seminar','lecture','council','finance','training') then raise exception '会议类别不对：%', k; end if;
  end loop;
  update path_param set value = to_jsonb(coalesce(p_kinds, '{}')) where key = 'transcript_kinds';
end $$;
select expose('set_transcript_kinds(text[])');

-- ---------- 三、四、群：编号放进设置；群列表下线 ----------
alter table feishu_chat add column if not exists gone_at timestamptz;

create or replace function group_chat_ids() returns table (notice_chat text, assist_chat text) language sql stable security definer set search_path = public as $$
  select (select value #>> '{}' from path_param where key = 'notice_chat'), (select value #>> '{}' from path_param where key = 'assist_chat')
$$;
revoke execute on function group_chat_ids() from public;
-- worker 发群消息时读（空着的用部署配置）
create or replace function group_chat_config() returns table (notice_chat text, assist_chat text) language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select * from group_chat_ids();
end $$;
select expose('group_chat_config()');

create or replace function set_group_chat(p_which text, p_chat text) returns void language plpgsql security definer set search_path = public as $$
declare c text := nullif(btrim(coalesce(p_chat, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人选定' using errcode = '42501'; end if;
  if p_which not in ('notice','assist') then raise exception '只有全员群、协助群在这里设'; end if;
  if c is not null and not exists (select 1 from feishu_chat where id = c and gone_at is null) then raise exception '正则不在这个群里，请先把正则加进群，一小时内出现在列表里'; end if;
  update path_param set value = to_jsonb(c) where key = p_which || '_chat';
end $$;
select expose('set_group_chat(text, text)');

create or replace function feishu_chat_save(p_items jsonb) returns integer language plpgsql security definer set search_path = public as $$
declare it jsonb; k int := 0; seen text[] := '{}'; r record; u uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'chat_id', '') !~ '^oc_[0-9a-z]{10,64}$' then continue; end if;
    insert into feishu_chat (id, name, seen_at, gone_at) values (it->>'chat_id', left(coalesce(it->>'name', ''), 200), now(), null)
    on conflict (id) do update set name = excluded.name, seen_at = excluded.seen_at, gone_at = null;
    seen := seen || (it->>'chat_id');
    k := k + 1;
  end loop;
  -- 读到的是全的（worker 读完所有页才调用）：没读到的群标为已离开；在用的群离开了，通知中心负责人
  if k > 0 then
    for r in update feishu_chat c set gone_at = now() where c.gone_at is null and not (c.id = any(seen)) returning c.id, c.name loop
      if r.id in (select x from group_chat_ids() g, lateral (values (g.notice_chat), (g.assist_chat)) v(x))
         or r.id = council_chat() or exists (select 1 from seminar where chat_id = r.id) then
        for u in select id from app_user where active and role = 'director' loop
          perform notify_sys_link(u, format('正则已不在群「%s」里：这个群在用（%s），消息发不进去了。请把正则加回群，或在设置里另选一个群。', coalesce(nullif(r.name, ''), '未命名的群'),
            concat_ws('、', case when r.id = (select notice_chat from group_chat_ids()) then '全员群' end, case when r.id = (select assist_chat from group_chat_ids()) then '协助群' end,
              case when r.id = council_chat() then '联席会议群' end, (select string_agg(name || '研讨会群', '、') from seminar where chat_id = r.id))), '#/admin', '去设置');
        end loop;
      end if;
    end loop;
  end if;
  return k;
end $$;

create or replace view api.feishu_chat as
 SELECT id, name, seen_at
   FROM feishu_chat c
  WHERE c.gone_at is null and ((app_role() = 'director'::text) OR (EXISTS ( SELECT 1 FROM seminar_organizer o WHERE (o.user_id = app_uid()))));

create or replace view api.group_chat_setting as
  select w.which, w.label, w.chat_id, c.name as chat_name, (c.id is not null and c.gone_at is not null) as gone
  from (select 'notice'::text as which, '全员群'::text as label, (select notice_chat from group_chat_ids()) as chat_id
        union all select 'assist', '协助群', (select assist_chat from group_chat_ids())) w
  left join feishu_chat c on c.id = w.chat_id
  where app_role() = 'director';
grant select on api.group_chat_setting to app_api;

-- ---------- 五、群里 @ 人：入队时换成人员编号和飞书编号 ----------
create or replace function mention_user_json(p_name text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then jsonb_build_object('id', min(u.id::text), 'name', p_name, 'open_id', min(u.feishu_open_id)) end
  from app_user u where u.active and u.name = p_name
$$;
revoke execute on function mention_user_json(text) from public;

create or replace function trg_outbox_mention() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(new.payload->'mention') = 'array' and not (new.payload ? 'mention_users') then
    new.payload := new.payload || jsonb_build_object('mention_users',
      (select coalesce(jsonb_agg(coalesce(mention_user_json(x), jsonb_build_object('name', x))), '[]'::jsonb) from jsonb_array_elements_text(new.payload->'mention') x));
  end if;
  if jsonb_typeof(new.payload->'fallback') = 'string' and not (new.payload ? 'fallback_user') then
    new.payload := new.payload || jsonb_strip_nulls(jsonb_build_object('fallback_user', mention_user_json(new.payload->>'fallback')));
  end if;
  return new;
end $$;
drop trigger if exists outbox_mention on feishu_outbox;
create trigger outbox_mention before insert on feishu_outbox for each row execute function trg_outbox_mention();

-- ---------- 六、群消息重发 ----------
create or replace function outbox_resend(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare o feishu_outbox;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not promotion_can_notice(app_uid()) then raise exception '群消息由中心负责人或审批人重发' using errcode = '42501'; end if;
  select * into o from feishu_outbox where id = p_id for update;
  if not found or not (o.target in ('group','assist') or o.target ~ '^oc_') then raise exception '只重发群里的消息'; end if;
  if o.status <> 'failed' then raise exception '只重发没发出去的消息'; end if;
  update feishu_outbox set status = 'queued', attempts = 0, last_error = '已重发：' || left(coalesce(o.last_error, ''), 280), updated_at = now() where id = p_id;
end $$;
select expose('outbox_resend(bigint)');

-- ---------- 七、双周表的飞书任务跟着负责人走；失败的告诉负责人 ----------
drop function if exists biweekly_task_plan(boolean);
create function biweekly_task_plan(p_create boolean default true)
returns table(act text, project_id uuid, period_start date, target_id text, summary text, due date, task_guid text, old_target_id text)
language plpgsql security definer set search_path = public as $$
declare cur date := token_period(app_today());
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_create and biweekly_open(cur) then
    insert into biweekly_task (project_id, period_start, user_id)
    select p.id, cur, p.owner_id from project p join app_user u on u.id = p.owner_id
    where p.layer = 'paper' and p.active and not p.proposed and biweekly_from(p.id) <= cur
      and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
      and not exists (select 1 from biweekly_report r where r.project_id = p.id and r.period_start = cur)
    on conflict do nothing;
  end if;
  -- 换了负责人、还没建任务的：直接改到新负责人名下
  update biweekly_task t set user_id = p.owner_id, updated_at = now()
  from project p join app_user u on u.id = p.owner_id and u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
  where p.id = t.project_id and t.state = 'new' and t.user_id is distinct from p.owner_id;
  return query
    select case when t.state = 'new' then 'create'
                when exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start) then 'done'
                when not biweekly_open(t.period_start) then 'drop'
                else 'reassign' end,
           t.project_id, t.period_start,
           coalesce(case when t.state = 'open' and t.user_id is distinct from p.owner_id then coalesce(o.feishu_union_id, o.feishu_open_id) end, coalesce(u.feishu_union_id, u.feishu_open_id)),
           '登记双周表：' || p.name || '（' || to_char(t.period_start, 'MM-DD') || ' 登记日，当天 24:00 截止）',
           t.period_start, t.task_guid,
           case when t.state = 'open' and t.user_id is distinct from p.owner_id then coalesce(u.feishu_union_id, u.feishu_open_id) end
    from biweekly_task t join project p on p.id = t.project_id join app_user u on u.id = t.user_id
    left join app_user o on o.id = p.owner_id and o.active
    where t.attempts < 5 and (
      (t.state = 'new' and p_create and biweekly_open(t.period_start)
        and not exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and exists (select 1 from biweekly_report r where r.project_id = t.project_id and r.period_start = t.period_start))
      or (t.state = 'open' and not biweekly_open(t.period_start))
      or (t.state = 'open' and biweekly_open(t.period_start) and t.user_id is distinct from p.owner_id and coalesce(o.feishu_union_id, o.feishu_open_id) is not null))
    order by t.period_start, p.code limit 30;
end $$;
select expose('biweekly_task_plan(boolean)');

create or replace function biweekly_task_mark(p_project uuid, p_period date, p_act text, p_ok boolean, p_guid text default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t biweekly_task; p project; who uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from project where id = p_project;
  -- 改派连续 5 次没成的：任务留在原负责人名下、不再试改派（attempts 归零，好让登记后照常完成、过期照常撤掉）
  update biweekly_task set updated_at = now(), attempts = case when p_ok or (p_act = 'reassign' and attempts + 1 >= 5) then 0 else attempts + 1 end,
    last_error = case when p_ok then null else left(p_error, 300) end,
    task_guid = case when p_ok and p_act = 'create' then p_guid else task_guid end,
    user_id = case when p_act = 'reassign' and (p_ok or attempts + 1 >= 5) then coalesce(p.owner_id, user_id) else user_id end,
    state = case when not p_ok then (case when attempts + 1 >= 5 and p_act in ('create','done','drop') then 'failed' else state end)
                 when p_act = 'create' then 'open' when p_act = 'done' then 'done' when p_act = 'drop' then 'dropped' else state end
  where project_id = p_project and period_start = p_period returning * into t;
  if not found or p_ok or (t.attempts < 5 and not (p_act = 'reassign' and t.attempts = 0)) then return; end if;
  -- 连续 5 次没办成：建任务、改派的，私信负责人去正则登记（不再静默）
  who := coalesce(p.owner_id, t.user_id);
  if p_act in ('create','reassign') and biweekly_open(p_period) then
    perform notify_sys_link(who, format('双周表的飞书任务没建成：研究单元「%s」%s 这一期的双周表提醒任务在飞书里建了 5 次都没成功（%s）。请直接到正则登记双周表，当天 24:00 截止。',
      p.name, to_char(p_period, 'MM-DD'), left(coalesce(p_error, '原因不明'), 120)), '#/unit/' || p_project || '/biweekly', '去登记双周表');
  end if;
  perform emit_event('unit', p_project, 'biweekly_task_failed', null, null, jsonb_build_object('period', p_period, 'act', p_act, 'error', left(p_error, 200)));
end $$;

-- ---------- 八、手册节点 ----------
create or replace view api.manual_node as
  select x.key, x.value as node, (app_role() = 'director') as can_set
  from path_param p, jsonb_each_text(p.value) x
  where p.key = 'manual_nodes' and app_role() is not null;
grant select on api.manual_node to app_api;

create or replace function set_manual_node(p_key text, p_node text) returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(btrim(coalesce(p_node, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  if coalesce(p_key, '') !~ '^[a-z]{2,20}$' then raise exception '手册名称不对'; end if;
  if v is not null and v !~ '^[A-Za-z0-9]{10,40}$' then raise exception '节点编号是知识库链接 /wiki/ 后面那一串字母和数字'; end if;
  update path_param set value = case when v is null then value - p_key else value || jsonb_build_object(p_key, v) end where key = 'manual_nodes';
end $$;
select expose('set_manual_node(text, text)');

-- 设置页：录音稿整理的范围
create or replace view api.transcript_setting as
  select coalesce((select array_agg(x) from path_param p, jsonb_array_elements_text(p.value) x where p.key = 'transcript_kinds'), '{}') as kinds,
         (app_role() = 'director') as can_set
  where app_role() is not null;
grant select on api.transcript_setting to app_api;

-- ---------- 九、中心日历只按编号 ----------
-- 设置里新填的须是日历编号（形如 …@group.calendar.feishu.cn）；早先填名称的，worker 按名称找到唯一同名的日历后把编号存回来
create or replace function set_center_calendar(p_id text) returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(btrim(coalesce(p_id, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人填写' using errcode = '42501'; end if;
  if v is not null and (length(v) > 200 or v ~ '[[:cntrl:][:space:]]' or v !~ '^[^@]+@[A-Za-z0-9.-]+$') then
    raise exception '请填中心日历的编号（飞书日历设置里的日历 ID，形如 …@group.calendar.feishu.cn），不再按名称找'; end if;
  update path_param set value = to_jsonb(v) where key = 'calendar_id';
  delete from path_param where key = 'calendar_alert_at';
end $$;

create or replace function calendar_id_resolved(p_name text, p_id text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if coalesce(p_id, '') !~ '^[^@[:space:]]+@[A-Za-z0-9.-]+$' then return; end if;
  update path_param set value = to_jsonb(p_id) where key = 'calendar_id' and value #>> '{}' = p_name;
  delete from path_param where key = 'calendar_alert_at';
end $$;
select expose('calendar_id_resolved(text, text)');

-- 对不上中心日历：通知中心负责人，一天至多一次
create or replace function calendar_missing_alert(p_note text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid; last timestamptz := (select (value #>> '{}')::timestamptz from path_param where key = 'calendar_alert_at');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if last is not null and last > now() - interval '1 day' then return; end if;
  insert into path_param (key, value) values ('calendar_alert_at', to_jsonb(now())) on conflict (key) do update set value = excluded.value;
  for u in select id from app_user where active and role = 'director' loop
    perform notify_sys_link(u, format('中心日历对不上：%s。正则暂停读写中心日历（不自动排期、不写日程），请在「迭代」页的中心日历一栏填日历编号。', left(coalesce(p_note, '原因不明'), 200)), '#/iterate', '去填日历编号');
  end loop;
end $$;
select expose('calendar_missing_alert(text)');
