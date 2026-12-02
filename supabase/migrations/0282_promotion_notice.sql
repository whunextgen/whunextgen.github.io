-- 0282 组内宣传：「飞书群」改为「发通知」（#200）
--   审批通过选了「发通知」的，正则用统一的卡片发到中心全员群：标题、正文、可选按钮（文字 + 链接）、可选 @所有人。
--   队列里仍记 text（定稿），另带 card（与会议通知同一套卡片，0252），发送端照常画卡片。
--   发出后要改：不另发新的一条，按 0259 的办法写一条带 edit_of 的队列，由发送端改掉原来那张卡片；还在排队的直接改排队的那条。
--   审批人和中心负责人自己写的通知不用走申请、不用自己批自己：post_promotion_notice 直接发，也记成一条已通过的宣传（direct）。
--   群通知记录（api.group_notice_log）：发到群里的系统通知和人写的通知放在一起，列出群、时间、状态、出错原因；
--   人写的另列申请人和审批人。只有审批人和中心负责人看得到。
--   微信群、小红书不变。渠道代号仍是 feishu，中文名改为「发通知」，仍认「飞书群」。

alter table promotion
  add column notice_title text check (notice_title is null or length(notice_title) between 1 and 40),
  add column btn_text     text check (btn_text is null or length(btn_text) between 1 and 12),
  add column btn_url      text check (btn_url is null or (length(btn_url) <= 500 and (btn_url ~ '^https://[^[:space:]]+$' or btn_url ~ '^#/[A-Za-z0-9_/-]*$'))),
  add column at_all       boolean not null default false,
  add column direct       boolean not null default false;   -- 审批人或中心负责人直接发的通知，没有走申请

create index on promotion ((published #>> '{feishu,outbox_id}'));
create index on feishu_outbox ((payload->>'edit_of')) where payload ? 'edit_of';

-- ---------- 渠道的叫法 ----------
create or replace function promotion_channels(p text) returns text[] language plpgsql immutable as $$
declare x text; c text; r text[] := '{}';
begin
  foreach x in array regexp_split_to_array(btrim(coalesce(p, '')), '[[:space:],，、;；/]+') loop
    continue when x = '';
    c := case lower(x)
      when 'feishu' then 'feishu' when '飞书' then 'feishu' when '飞书群' then 'feishu'
      when '发通知' then 'feishu' when '通知' then 'feishu' when '全员群' then 'feishu' when 'notice' then 'feishu'
      when 'wechat' then 'wechat' when '微信' then 'wechat' when '微信群' then 'wechat'
      when 'xiaohongshu' then 'xiaohongshu' when 'xhs' then 'xiaohongshu' when '小红书' then 'xiaohongshu' end;
    if c is null then raise exception '不认识的渠道「%」：只能是发通知（feishu，发到中心全员群）、微信群（wechat）、小红书（xiaohongshu）', x; end if;
    if not c = any(r) then r := r || c; end if;
  end loop;
  return (select coalesce(array_agg(y order by array_position(array['feishu','wechat','xiaohongshu'], y)), '{}') from unnest(r) y);
end $$;

create or replace function promotion_channel_label(p text[]) returns text language sql immutable as $$
  select coalesce(string_agg(case c when 'feishu' then '发通知' when 'wechat' then '微信群' else '小红书' end, '、'
    order by array_position(array['feishu','wechat','xiaohongshu'], c)), '未指定') from unnest(coalesce(p, '{}')) c
$$;

create or replace function promotion_brief(p promotion) returns text language sql stable security definer set search_path = public as $$
  select concat_ws(E'\n',
    '申请人：' || coalesce((select name from app_user where id = p.user_id), '—'),
    '要宣传的内容：' || case when length(p.content) > 800 then left(p.content, 800) || '……' else p.content end,
    case when p.has_notice then '已有写好的通知：' || case when length(p.notice) > 1500 then left(p.notice, 1500) || '……' else p.notice end
         else '没有写好的通知：需要起草（save_promotion_draft），或通过时直接给定稿' end,
    '期望渠道：' || promotion_channel_label(p.want_channels),
    format('请给出处理结果：通过并选渠道（发通知 / 微信群 / 小红书）、退回修改或拒绝。申请编号 %s', p.seq))
$$;

-- ---------- 卡片 ----------
-- 标题、按钮的检查：按钮只认 https 链接或站内页面（#/ 开头），与发送端相同
create function promotion_notice_check(p_title text, p_btn_text text, p_btn_url text) returns void language plpgsql immutable as $$
begin
  if length(p_title) > 40 then raise exception '通知标题不超过 40 字'; end if;
  if p_btn_text is not null and p_btn_url is null then raise exception '填了按钮文字，请再填按钮链接'; end if;
  if length(p_btn_text) > 12 then raise exception '按钮文字不超过 12 字'; end if;
  if p_btn_url is not null and (length(p_btn_url) > 500 or not (p_btn_url ~ '^https://[^[:space:]]+$' or p_btn_url ~ '^#/[A-Za-z0-9_/-]*$')) then
    raise exception '按钮链接须是 https:// 开头的网址，或站内页面（#/ 开头）';
  end if;
end $$;

-- 卡片内容：与会议通知同一套（0252），由发送端画成正则统一的卡片
create function promotion_card(p_title text, p_text text, p_btn_text text, p_btn_url text) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'title', coalesce(nullif(btrim(coalesce(p_title, '')), ''), '组内通知'), 'tone', 'post', 'tag', '通知', 'body', p_text,
    'buttons', case when p_btn_url is not null then jsonb_build_array(jsonb_build_object('text', coalesce(p_btn_text, '前往查看'), 'url', p_btn_url, 'primary', true)) end))
$$;

-- 队列里的一条：text 仍是定稿（旧的读法照旧），card 是卡片；p_at 给定时沿用原来的发出时间（改卡片时用）
create function promotion_payload(p promotion, p_at text default null) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('text', p.final_text,
    'card', session_card_clean(promotion_card(p.notice_title, p.final_text, p.btn_text, p.btn_url)),
    'all', case when p.at_all then true end,
    'by', coalesce((select name from app_user where id = p.user_id), '正则'),
    'at', coalesce(p_at, to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))))
$$;

-- 发到中心全员群（队列对象 group，与 notify_group 相同），记下队列行的 id
create function promotion_enqueue(p promotion) returns bigint language plpgsql security definer set search_path = public as $$
declare oid bigint;
begin
  insert into feishu_outbox (target, payload) values ('group', promotion_payload(p)) returning id into oid;
  update promotion set published = published || jsonb_build_object('feishu', jsonb_build_object('at', now(), 'by', app_uid(), 'auto', true, 'outbox_id', oid))
  where id = p.id;
  return oid;
end $$;

-- 谁能直接发、改通知：审批人和中心负责人
create function promotion_can_notice(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_user is not null and (promotion_can_decide(p_user)
    or exists (select 1 from app_user where id = p_user and role = 'director' and active)), false)
$$;

-- ---------- 审批：通过时带上卡片的标题、按钮、是否 @所有人 ----------
drop function decide_promotion(int, text, text, text, text);
create function decide_promotion(p_seq int, p_decision text, p_channels text default null, p_text text default null, p_note text default null,
  p_title text default null, p_btn_text text default null, p_btn_url text default null, p_at_all boolean default null) returns text
language plpgsql security definer set search_path = public as $$
declare p promotion; d text := lower(btrim(coalesce(p_decision, ''))); ch text[]; manual text[]; t text;
        nt text := nullif(btrim(coalesce(p_note, '')), ''); msg text;
        ti text := nullif(btrim(coalesce(p_title, '')), ''); bt text := nullif(btrim(coalesce(p_btn_text, '')), '');
        bu text := nullif(btrim(coalesce(p_btn_url, '')), '');
        me text := (select name from app_user where id = app_uid());
begin
  if not promotion_can_decide(app_uid()) then raise exception '只有组内宣传的审批人能处理' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'pending' then raise exception '这个申请不在待审批状态（现在是%）', promotion_status_label(p.status); end if;
  d := case d when '通过' then 'approve' when '退回' then 'return' when '拒绝' then 'reject' else d end;
  if d = 'approve' then
    ch := promotion_channels(p_channels);
    if cardinality(ch) = 0 then raise exception '通过时请选发布渠道：发通知（中心全员群）、微信群、小红书（可多选）'; end if;
    t := coalesce(nullif(btrim(coalesce(p_text, '')), ''), case when p.has_notice then p.notice else p.draft end);
    if t is null then raise exception '这个申请没有现成通知，请先写好稿子：通过时直接给定稿，或先用 save_promotion_draft 保存'; end if;
    if length(t) > 8000 then raise exception '定稿不超过 8000 字'; end if;
    if 'feishu' = any(ch) then perform promotion_notice_check(ti, bt, bu); else ti := null; bt := null; bu := null; end if;
    select coalesce(array_agg(c), '{}') into manual from unnest(ch) c where c <> 'feishu';
    update promotion set status = 'approved', channels = ch, final_text = t, published = '{}',
      notice_title = ti, btn_text = bt, btn_url = bu, at_all = ('feishu' = any(ch) and coalesce(p_at_all, false)),
      decided_by = app_uid(), decided_at = now(), note = nt, updated_at = now() where id = p.id returning * into p;
    -- 只记下队列行的 id；发没发出去由视图读 feishu_outbox.status 判断
    if 'feishu' = any(ch) then perform promotion_enqueue(p); end if;
    msg := concat_ws('', format('你的组内宣传申请（第 %s 号）已通过，发布渠道：%s。', p.seq, promotion_channel_label(ch)),
      case when 'feishu' = any(ch) then '通知由正则以卡片发到中心全员群。' end,
      case when cardinality(manual) > 0 then format('%s由 %s 人工发布。', promotion_channel_label(manual), coalesce(me, '审批人')) end,
      case when nt is not null then '备注：' || nt end);
  elsif d = 'return' then
    if nt is null then raise exception '退回时请写明要修改的地方'; end if;
    update promotion set status = 'returned', note = nt, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p.id;
    msg := format('你的组内宣传申请（第 %s 号）被退回修改：%s。改好后重新提交即可。', p.seq, nt);
  elsif d = 'reject' then
    update promotion set status = 'rejected', note = nt, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p.id;
    msg := format('你的组内宣传申请（第 %s 号）未通过。', p.seq) || coalesce('原因：' || nt, '');
  else
    raise exception '处理结果只能是 approve（通过）、return（退回）、reject（拒绝）';
  end if;
  perform promotion_dm(p.user_id, msg);
  return msg;
end $$;

-- ---------- 审批人、中心负责人直接发通知：不用申请，不用自己批自己 ----------
create function post_promotion_notice(p_title text, p_text text, p_btn_text text default null, p_btn_url text default null, p_at_all boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare p promotion; t text := nullif(btrim(coalesce(p_text, '')), ''); ti text := nullif(btrim(coalesce(p_title, '')), '');
        bt text := nullif(btrim(coalesce(p_btn_text, '')), ''); bu text := nullif(btrim(coalesce(p_btn_url, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not promotion_can_notice(app_uid()) then raise exception '只有组内宣传的审批人和中心负责人能直接发通知，其他人请提交组内宣传申请' using errcode = '42501'; end if;
  if t is null then raise exception '请写下通知正文'; end if;
  if length(t) > 8000 then raise exception '通知正文不超过 8000 字'; end if;
  perform promotion_notice_check(ti, bt, bu);
  insert into promotion (user_id, content, has_notice, notice, want_channels, status, final_text, channels,
                         notice_title, btn_text, btn_url, at_all, direct, decided_by, decided_at)
  values (app_uid(), left(coalesce(ti, t), 4000), true, t, '{feishu}', 'approved', t, '{feishu}',
          ti, bt, bu, coalesce(p_at_all, false), true, app_uid(), now())
  returning * into p;
  perform promotion_enqueue(p);
  return p.seq;
end $$;

-- ---------- 改已发的通知：原地改卡片，不另发 ----------
-- 还在排队：直接改排队的那条；已发出：写一条 edit_of（重复改只留一条排队的）；发送失败的不能改，请重新发。返回 queued 或 edit
create function edit_promotion_notice(p_seq int, p_title text, p_text text, p_btn_text text default null, p_btn_url text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p promotion; o feishu_outbox; pl jsonb; t text := nullif(btrim(coalesce(p_text, '')), ''); ti text := nullif(btrim(coalesce(p_title, '')), '');
        bt text := nullif(btrim(coalesce(p_btn_text, '')), ''); bu text := nullif(btrim(coalesce(p_btn_url, '')), '');
begin
  if not promotion_can_notice(app_uid()) then raise exception '只有组内宣传的审批人和中心负责人能修改已发的通知' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'approved' or not 'feishu' = any(p.channels) or p.published #>> '{feishu,outbox_id}' is null then
    raise exception '第 % 号没有发通知，没有可改的卡片', p.seq;
  end if;
  if t is null then raise exception '请写下通知正文'; end if;
  if length(t) > 8000 then raise exception '通知正文不超过 8000 字'; end if;
  perform promotion_notice_check(ti, bt, bu);
  select * into o from feishu_outbox where id = (p.published #>> '{feishu,outbox_id}')::bigint for update;
  if not found then raise exception '原来的通知已不在发送记录里，不能原地修改'; end if;
  if o.status = 'failed' then
    raise exception '这条通知没有发出去（%），不能原地修改；请重新发一条', coalesce(o.last_error, '原因不明');
  end if;
  update promotion set final_text = t, notice_title = ti, btn_text = bt, btn_url = bu, updated_at = now() where id = p.id returning * into p;
  if o.status = 'queued' then
    update feishu_outbox set payload = promotion_payload(p, o.payload->>'at') where id = o.id;
    return 'queued';
  end if;
  pl := promotion_payload(p, o.payload->>'at') || jsonb_build_object('edit_of', o.id);
  update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = o.id::text;
  if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
  return 'edit';
end $$;

-- ---------- 读 ----------
-- 在原有列后面追加卡片的内容、是否直接发、最近一次修改的状态
create or replace view api.promotion as
  select p.id, p.seq, p.status, p.content, p.has_notice, p.notice, p.want_channels, p.draft, p.final_text, p.channels, p.published,
         o.status as feishu_state, o.last_error as feishu_error,
         (select coalesce(array_agg(c), '{}') from unnest(p.channels) c where c <> 'feishu' and not p.published ? c) as manual_todo,
         p.note, p.created_at, p.updated_at, p.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (p.user_id = app_uid()) as mine, promotion_can_decide(app_uid()) as can_decide,
         p.notice_title, p.btn_text, p.btn_url, p.at_all, p.direct,
         promotion_can_notice(app_uid()) as can_notice,
         e.status as edit_state, e.last_error as edit_error
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  left join lateral (select x.status, x.last_error from feishu_outbox x
                     where o.id is not null and x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

-- 群通知记录：发到群里的（中心全员群、协助群、具体的群），改卡片的那几条不单列，只在原来那条上显示最近一次修改的状态
create view api.group_notice_log as
  select o.id, o.target,
         case o.target when 'group' then '中心全员群' when 'assist' then '协助群' else coalesce(nullif(c.name, ''), o.target) end as chat_name,
         coalesce(nullif(o.payload #>> '{card,title}', ''), nullif(left(split_part(btrim(coalesce(o.payload->>'text', '')), E'\n', 1), 40), ''), '（无标题）') as title,
         left(coalesce(o.payload #>> '{card,body}', o.payload->>'text', ''), 300) as preview,
         coalesce(o.payload->>'all' = 'true', false) as at_all,
         o.created_at, o.sent_at, o.status, o.last_error, o.attempts,
         (p.id is not null) as manual, p.seq as promotion_seq, coalesce(p.direct, false) as direct,
         u.name as user_name, d.name as decided_by_name,
         e.status as edit_state, e.last_error as edit_error, e.created_at as edited_at
  from feishu_outbox o
  left join feishu_chat c on c.id = o.target
  left join promotion p on (p.published #>> '{feishu,outbox_id}') = o.id::text
  left join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join lateral (select x.status, x.last_error, x.created_at from feishu_outbox x
                     where x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  where (o.target in ('group', 'assist') or o.target ~ '^oc_') and not o.payload ? 'edit_of'
    and promotion_can_notice(app_uid());

grant select on api.promotion, api.group_notice_log to app_api;

select expose('decide_promotion(int, text, text, text, text, text, text, text, boolean)',
              'post_promotion_notice(text, text, text, text, boolean)',
              'edit_promotion_notice(int, text, text, text, text)');
revoke all on function promotion_notice_check(text, text, text), promotion_card(text, text, text, text),
  promotion_payload(promotion, text), promotion_enqueue(promotion) from public;
-- 视图里要调，显式给 app_api 执行权限
grant execute on function promotion_can_notice(uuid) to app_api;
