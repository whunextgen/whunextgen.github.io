-- 0671 中心负责人经正则发群通知、私信、撤回（#408）；发送队列视图补收件去向，只给中心负责人看
-- 群通知：全员群、协助群、联席会议群；可 @所有人 或 @指定的人。缺省时间按「重要通知早 9 点统一发」取下一个 9:00（北京时间）。
-- 全员群的缺省先存草稿（notice_draft），看过再点发；要直接排队的明写 p_draft = false。
-- 都只有中心负责人能办，记进操作记录（只记去向类别和编号，不记正文和收件人）。payload 里 dn = true 标明是这几个函数发的。
-- 指南：已同步（web/src/guide.tsx「组内宣传与发通知」；docs/manual/director.md 九）

-- ---------- 一、共用 ----------
-- 时间：写了时区的照写的，没写的按北京时间
create or replace function bj_ts(p text) returns timestamptz language plpgsql stable set search_path = public as $$
declare s text := nullif(btrim(coalesce(p, '')), '');
begin
  if s is null then return null; end if;
  if s !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' then raise exception '时间写成 2026-12-23 09:00（北京时间）这样，日期和时刻都要有'; end if;
  begin
    if s ~* '\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(z|[+-]\d{2}(:?\d{2})?)$' then return s::timestamptz; end if;
    return s::timestamp at time zone 'Asia/Shanghai';
  exception when others then raise exception '时间格式有误：%', left(s, 40);
  end;
end $$;
revoke all on function bj_ts(text) from public;

-- 发送时刻：不写的取下一个早 9 点；写了的不能早于现在（留 10 分钟余量，按现在发），不超过 60 天
create or replace function notice_send_at(p text) returns timestamptz language plpgsql stable set search_path = public as $$
declare t timestamptz := bj_ts(p); d timestamp := now() at time zone 'Asia/Shanghai';
begin
  if t is null then return (d::date + case when d::time < time '09:00' then 0 else 1 end + time '09:00') at time zone 'Asia/Shanghai'; end if;
  if t < now() - interval '10 minutes' then raise exception '发送时间 %（北京时间）已经过去', to_char(t at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI'); end if;
  if t > now() + interval '60 days' then raise exception '发送时间不能晚于 60 天之后'; end if;
  return greatest(t, now());
end $$;
revoke all on function notice_send_at(text) from public;

create or replace function notice_need_director() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '只有中心负责人能发通知、私信和撤回' using errcode = '42501'; end if;
end $$;
revoke all on function notice_need_director() from public;

-- 正文、标题、按钮的检查
create or replace function notice_check(p_text text, p_title text, p_url text, p_btn text) returns void language plpgsql immutable set search_path = public as $$
begin
  if btrim(coalesce(p_text, '')) = '' then raise exception '请写通知正文'; end if;
  if length(p_text) > 8000 then raise exception '通知正文不超过 8000 字'; end if;
  perform promotion_notice_check(p_title, p_btn, p_url);
end $$;
revoke all on function notice_check(text, text, text, text) from public;

-- 进发送队列。requeued_at 取发送时刻：排到以后的，作废（outbox_expire_hours）从该发的那一刻起算，不从写下的那一刻。
-- kind_alert：发送失败不往协助群报（会带出收件人），只进中心负责人的「我发出的没送达的通知」
create or replace function notice_put(p_target text, p_user uuid, p_text text, p_title text, p_all boolean, p_users jsonb, p_at timestamptz, p_url text, p_btn text)
returns bigint language plpgsql security definer set search_path = public as $$
declare pl jsonb; oid bigint; tx text := btrim(p_text); ti text := nullif(btrim(coalesce(p_title, '')), '');
begin
  pl := jsonb_strip_nulls(jsonb_build_object('text', coalesce(ti || E'\n', '') || tx, 'card', promotion_card(coalesce(ti, '通知'), tx, p_btn, p_url),
    'all', case when p_all then true end, 'url', p_url, 'btn', p_btn, 'dn', true, 'kind_alert', 'dn', 'sender', app_uid()::text,
    'by', coalesce((select name from app_user where id = app_uid()), '正则'), 'at', to_char(p_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')));
  if jsonb_array_length(coalesce(p_users, '[]')) > 0 then
    pl := pl || jsonb_build_object('mention', (select jsonb_agg(x->>'name') from jsonb_array_elements(p_users) x), 'mention_users', p_users);
  end if;
  -- 智能体重试时不重发：同一去向、同样的正文，10 分钟内已排队或发出的拦下
  perform pg_advisory_xact_lock(hashtext('notice_put:' || p_target));
  if exists (select 1 from feishu_outbox o where o.target = p_target and o.payload ? 'dn' and o.status in ('queued', 'sending', 'sent')
               and o.created_at > now() - interval '10 minutes' and o.payload->>'text' = pl->>'text') then
    raise exception '10 分钟内已有同样的一条，没有重发';
  end if;
  insert into feishu_outbox (target, payload, user_id, next_at, requeued_at) values (p_target, pl, p_user, p_at, p_at) returning id into oid;
  if oid is null then raise exception '这一条没有进发送队列'; end if;
  return oid;
end $$;
revoke all on function notice_put(text, uuid, text, text, boolean, jsonb, timestamptz, text, text) from public;

create or replace function notice_log(p_op text, p_detail jsonb) returns void language sql security definer set search_path = public as $$
  insert into audit_log (actor, action, entity, entity_id, detail, via)
  values (app_uid(), 'INSERT', 'feishu_outbox', null, jsonb_build_object('op', p_op) || p_detail, nullif(current_setting('app.via', true), ''))
$$;
revoke all on function notice_log(text, jsonb) from public;

-- ---------- 二、草稿 ----------
create table if not exists notice_draft (
  id uuid primary key default gen_random_uuid(),
  grp text not null check (grp in ('group', 'assist', 'council')),
  title text, body text not null, at_all boolean not null default false,
  mention jsonb not null default '[]',   -- [{"person_id","id","name","open_id"}]
  send_at timestamptz,                    -- 空的：点发时取下一个早 9 点
  url text, btn text,
  status text not null default 'draft' check (status in ('draft', 'sent', 'dropped')),
  outbox_id bigint, created_by uuid not null references app_user(id), created_at timestamptz not null default now(), done_at timestamptz);
alter table notice_draft enable row level security;
revoke all on notice_draft from public;
select seal('notice_draft');

create or replace function notice_group_label(p text) returns text language sql immutable as $$
  select case p when 'group' then '全员群' when 'assist' then '协助群' when 'council' then '联席会议群' end
$$;
grant execute on function notice_group_label(text) to app_api;

create or replace view api.notice_draft as
  select d.id, d.grp, notice_group_label(d.grp) as group_name, d.title, d.body, d.at_all,
         coalesce((select jsonb_agg(x->>'name' order by i) from jsonb_array_elements(d.mention) with ordinality as t(x, i)), '[]'::jsonb) as mention,
         d.send_at, d.url, d.btn, d.status, d.outbox_id, d.created_at, d.done_at
  from notice_draft d where app_role() = 'director' order by d.created_at desc;
grant select on api.notice_draft to app_api;

-- ---------- 三、发群通知 ----------
create or replace function notice_enqueue_group(p_grp text, p_text text, p_title text, p_all boolean, p_users jsonb, p_at timestamptz, p_url text, p_btn text)
returns bigint language plpgsql security definer set search_path = public as $$
declare tg text := case when p_grp = 'council' then council_chat() else p_grp end; oid bigint;
begin
  if tg is null then raise exception '还没有选联席会议的群，先在「联席会议」页选定'; end if;
  oid := notice_put(tg, null, p_text, p_title, p_all, p_users, p_at, p_url, p_btn);
  perform notice_log('notice_post', jsonb_build_object('id', oid, 'group', p_grp, 'at_all', p_all, 'mention_n', jsonb_array_length(p_users), 'send_at', p_at));
  return oid;
end $$;
revoke all on function notice_enqueue_group(text, text, text, boolean, jsonb, timestamptz, text, text) from public;

-- p_group：group（全员群）、assist（协助群）、council（联席会议群）。p_mention："all" 或人员档案编号的数组。
-- 返回 {draft_id} 或 {outbox_id}，和去向、@ 的人、发送时间，供发出的人核对
create or replace function notice_post(p_group text, p_text text, p_mention jsonb default null, p_at text default null, p_url text default null, p_btn text default null,
  p_title text default null, p_draft boolean default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare g text; everyone boolean := false; us jsonb := '[]'; ids text[]; bad text; t timestamptz; res jsonb; did uuid;
  u text := nullif(btrim(coalesce(p_url, '')), ''); b text := nullif(btrim(coalesce(p_btn, '')), ''); ti text := nullif(btrim(coalesce(p_title, '')), '');
begin
  perform notice_need_director();
  g := case btrim(coalesce(p_group, '')) when 'group' then 'group' when '全员群' then 'group' when 'assist' then 'assist' when '协助群' then 'assist'
            when 'council' then 'council' when '联席会议群' then 'council' end;
  if g is null then raise exception '群只能是 group（全员群）、assist（协助群）、council（联席会议群）'; end if;
  if g = 'council' and council_chat() is null then raise exception '还没有选联席会议的群，先在「联席会议」页选定'; end if;
  perform notice_check(p_text, ti, u, b);
  if p_mention is not null and jsonb_typeof(p_mention) <> 'null' then
    if p_mention = '"all"'::jsonb then everyone := true;
    elsif jsonb_typeof(p_mention) = 'array' then
      if exists (select 1 from jsonb_array_elements(p_mention) x where jsonb_typeof(x) <> 'string' or x #>> '{}' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
        raise exception '@ 的人写人员档案的编号（person_pick 的 id）'; end if;
      ids := array(select distinct lower(x) from jsonb_array_elements_text(p_mention) x);
      if cardinality(ids) > 50 then raise exception '一次最多 @ 50 人，再多请 @所有人'; end if;
      select string_agg(coalesce(p.name, i.x), '、') into bad
      from unnest(ids) i(x) left join person p on p.id = i.x::uuid left join app_user a on a.id = p.user_id and a.active
      where coalesce(a.feishu_union_id, a.feishu_open_id) is null;
      if bad is not null then raise exception '这几位没有在用的账号或飞书身份，@ 不到：%', bad; end if;
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('person_id', p.id, 'id', a.id, 'name', a.name, 'open_id', a.feishu_open_id)) order by a.name), '[]') into us
      from unnest(ids) i(x) join person p on p.id = i.x::uuid join app_user a on a.id = p.user_id;
    else raise exception 'mention 写 "all"，或人员档案编号的数组'; end if;
  end if;
  t := notice_send_at(p_at);
  res := jsonb_build_object('group', notice_group_label(g), 'mention', case when everyone then '"all"'::jsonb else coalesce((select jsonb_agg(x->>'name') from jsonb_array_elements(us) x), '[]') end,
    'send_at', to_char(t at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') || '（北京时间）');
  if coalesce(p_draft, g = 'group') then
    insert into notice_draft (grp, title, body, at_all, mention, send_at, url, btn, created_by)
    values (g, ti, btrim(p_text), everyone, us, case when nullif(btrim(coalesce(p_at, '')), '') is not null then t end, u, b, app_uid()) returning id into did;
    perform notice_log('notice_draft', jsonb_build_object('draft_id', did, 'group', g));
    return res || jsonb_build_object('draft_id', did, 'status', 'draft');
  end if;
  return res || jsonb_build_object('outbox_id', notice_enqueue_group(g, p_text, ti, everyone, us, t, u, b), 'status', 'queued');
end $$;

-- 看过草稿之后发出；p_at 不写的用草稿上的时间，草稿也没写的取下一个早 9 点
create or replace function notice_draft_send(p_id uuid, p_at text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare d notice_draft; t timestamptz; oid bigint;
begin
  perform notice_need_director();
  select * into d from notice_draft where id = p_id for update;
  if not found then raise exception '没有这份草稿'; end if;
  if d.status <> 'draft' then raise exception '这份草稿已%', case d.status when 'sent' then '发出' else '作废' end; end if;
  t := notice_send_at(coalesce(nullif(btrim(coalesce(p_at, '')), ''), d.send_at::text));
  oid := notice_enqueue_group(d.grp, d.body, d.title, d.at_all, d.mention, t, d.url, d.btn);
  update notice_draft set status = 'sent', outbox_id = oid, done_at = now() where id = p_id;
  return jsonb_build_object('outbox_id', oid, 'status', 'queued', 'group', notice_group_label(d.grp), 'send_at', to_char(t at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') || '（北京时间）');
end $$;

create or replace function notice_draft_drop(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform notice_need_director();
  update notice_draft set status = 'dropped', done_at = now() where id = p_id and status = 'draft';
  if not found then raise exception '没有这份草稿，或已发出、已作废'; end if;
  perform notice_log('notice_draft_drop', jsonb_build_object('draft_id', p_id));
end $$;

-- ---------- 四、私信 ----------
create or replace function notify_person(p_person uuid, p_text text, p_at text default null, p_url text default null, p_btn text default null, p_title text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pn text; a app_user; t timestamptz; oid bigint; u text := nullif(btrim(coalesce(p_url, '')), ''); b text := nullif(btrim(coalesce(p_btn, '')), '');
begin
  perform notice_need_director();
  perform notice_check(p_text, nullif(btrim(coalesce(p_title, '')), ''), u, b);
  select name into pn from person where id = p_person;
  if pn is null then raise exception '没有这份人员档案'; end if;
  select x.* into a from person p join app_user x on x.id = p.user_id and x.active where p.id = p_person;
  if coalesce(a.feishu_union_id, a.feishu_open_id) is null then raise exception '% 没有在用的账号或飞书身份，私信发不到', pn; end if;
  t := notice_send_at(p_at);
  oid := notice_put(coalesce(a.feishu_union_id, a.feishu_open_id), a.id, p_text, p_title, false, '[]', t, u, b);
  perform notice_log('notify_person', jsonb_build_object('id', oid, 'send_at', t));
  return jsonb_build_object('outbox_id', oid, 'status', 'queued', 'to', pn, 'send_at', to_char(t at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') || '（北京时间）');
end $$;

-- ---------- 五、撤回 ----------
-- 还没发的：从队列里取消；已发的：另排一条撤回（payload.recall_of），由发送端按消息编号在飞书上撤
alter table feishu_outbox drop constraint if exists feishu_outbox_status_check;
alter table feishu_outbox add constraint feishu_outbox_status_check check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled'));

create or replace function notice_recall(p_outbox_id bigint) returns jsonb language plpgsql security definer set search_path = public as $$
declare o feishu_outbox; rid bigint;
begin
  perform notice_need_director();
  select * into o from feishu_outbox where id = p_outbox_id for update;
  if not found then raise exception '没有这条消息'; end if;
  if o.payload ? 'recall_of' or o.payload ? 'edit_of' then raise exception '这一条本身是撤回或修改，不能再撤回'; end if;
  if o.status = 'sending' then raise exception '这一条正在发送，稍后再撤回'; end if;
  if o.status in ('failed', 'cancelled') then raise exception '这一条没有发出，不用撤回'; end if;
  if o.status = 'queued' then
    update feishu_outbox set status = 'cancelled', last_error = '已撤回，没有发出', next_at = null, updated_at = now() where id = o.id;
    perform notice_log('notice_recall', jsonb_build_object('id', o.id, 'result', 'cancelled'));
    return jsonb_build_object('outbox_id', o.id, 'status', 'cancelled');
  end if;
  if o.message_id is null then raise exception '这一条没有记下飞书的消息编号，正则撤回不了，请在飞书里处理'; end if;
  if exists (select 1 from feishu_outbox r where r.payload->>'recall_of' = o.id::text and r.status in ('queued', 'sending', 'sent')) then raise exception '这一条已撤回，或正在撤回'; end if;
  insert into feishu_outbox (target, user_id, payload)
  values (o.target, o.user_id, jsonb_build_object('text', format('撤回第 %s 条消息', o.id), 'recall_of', o.id, 'dn', true, 'kind_alert', 'dn', 'sender', app_uid()::text, 'by', '正则'))
  returning id into rid;
  if rid is null then raise exception '撤回没有进发送队列，请稍后再试'; end if;
  perform notice_log('notice_recall', jsonb_build_object('id', o.id, 'recall_id', rid, 'result', 'queued'));
  return jsonb_build_object('outbox_id', o.id, 'recall_id', rid, 'status', 'recalling');
end $$;
create index if not exists feishu_outbox_recall_of on feishu_outbox ((payload->>'recall_of')) where payload ? 'recall_of';

select expose('notice_post(text, text, jsonb, text, text, text, text, boolean)', 'notice_draft_send(uuid, text)', 'notice_draft_drop(uuid)',
  'notify_person(uuid, text, text, text, text, text)', 'notice_recall(bigint)');

-- ---------- 六、谁看得到 ----------
-- 发送队列（正文、收件人）只给中心负责人；末尾补：发给谁、@ 了谁、撤回的是哪一条、这一条是否已撤回
create or replace view api.outbox as
  select o.id, o.created_at, o.user_id, u.name as user_name, o.payload->>'text' as text,
    case when o.status = 'queued' and coalesce(o.requeued_at, o.created_at) < now() - make_interval(hours => pp_int('outbox_expire_hours', 24)) then 'expired' else o.status end as status,
    o.attempts, o.last_error, o.sent_at, o.obj_kind, o.obj_id, o.lane, o.next_at, outbox_can_resend(o.*) as can_resend,
    case when o.target in ('group', 'assist') then notice_group_label(o.target)
         when o.target ~ '^oc_' then case when o.target = council_chat() then '联席会议群' else coalesce((select nullif(c.name, '') from feishu_chat c where c.id = o.target), '飞书群') end
         else coalesce((select p.name from person p where p.user_id = o.user_id order by p.updated_at desc limit 1), u.name, '成员') end as target,
    case when o.payload->>'all' = 'true' then '所有人'
         when jsonb_typeof(o.payload->'mention') = 'array' then (select string_agg(x, '、') from jsonb_array_elements_text(o.payload->'mention') x) end as mention,
    case when o.payload->>'recall_of' ~ '^\d{1,18}$' then (o.payload->>'recall_of')::bigint end as recall_of,
    (select case r.status when 'sent' then 'recalled' when 'failed' then 'failed' else 'recalling' end from feishu_outbox r
      where r.payload ? 'recall_of' and r.payload->>'recall_of' = o.id::text order by r.id desc limit 1) as recall_state,
    coalesce(o.payload->>'dn' = 'true', false) as by_director
  from feishu_outbox o left join app_user u on u.id = o.user_id
  where app_role() = 'director' and o.created_at > now() - interval '30 days'
  order by o.id desc;

do $$
declare d text; n text;
begin
  -- 中心负责人发的那些，宣传审批人和能看管理数据的人也不能重发
  d := pg_get_functiondef('public.outbox_can_resend(feishu_outbox)'::regprocedure);
  n := replace(d, 'o.status = ''failed'' and app_uid() is not null and (', 'o.status = ''failed'' and app_uid() is not null and (not (o.payload ? ''dn'') or app_role() is not distinct from ''director'') and (');
  if n = d then raise exception 'outbox_can_resend 没有改上'; end if;
  execute n;
  -- 群通知记录：撤回的动作不单列一条；中心负责人发的只给本人看（可能还没到发送时间，也可能是审批人不在的群）
  d := rtrim(pg_get_viewdef('api.group_notice_log'::regclass, true), E'; \n');
  n := replace(d, 'AND NOT o.payload ? ''edit_of''::text AND', 'AND NOT o.payload ? ''edit_of''::text AND NOT o.payload ? ''recall_of''::text AND (NOT o.payload ? ''dn''::text OR app_role() = ''director''::text) AND');
  if n = d then raise exception '群通知记录没有改上'; end if;
  execute 'create or replace view api.group_notice_log as ' || n;
end $$;
