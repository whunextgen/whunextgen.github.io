-- 0268 组内宣传（曲保杰 2026-11-30）
--   成员提交要宣传的内容，说明有没有写好的通知：有就附上原文；没有就由审批人起草。
--   提交后正则私信审批人。审批人默认曲保杰，中心负责人可以改（set_promotion_approver）；
--   没设审批人或审批人已停用时，私信中心负责人，由中心负责人审批。
--   没有现成通知的：审批人（或替他办事的 AI 助理，用他本人的令牌）写好稿子，用 save_promotion_draft 记下，也可以在通过时直接给定稿。
--   审批人处理（decide_promotion）：
--     approve 通过，选渠道 feishu（飞书群）、wechat（微信群）、xiaohongshu（小红书），可多选，也认中文「飞书群、微信群、小红书」；
--             含飞书群的，正则把定稿发到中心全员群（队列对象 group，与 notify_group 相同）；
--             微信群、小红书没有接口，记为待人工发布，发完由审批人用 mark_promotion_published 登记（可附链接）。
--     return  退回修改（须写原因），申请人改完用 resubmit_promotion 重新提交；
--     reject  拒绝（原因可写可不写）。
--   每一步结果私信申请人；申请人在待审批或被退回时可以撤回（withdraw_promotion）。
--   私信直接写队列、先取 union_id（同 0263），不跳过本人：审批人自己提的也会收到提醒。
--   不用 need_role，免得要在 rbac_fn 登记；谁能做在函数里直接判断。

create table promotion_setting (
  id          boolean primary key default true check (id),
  approver_id uuid references app_user(id),
  updated_by  uuid references app_user(id),
  updated_at  timestamptz not null default now()
);
insert into promotion_setting (approver_id)
values ((select id from app_user where name = '曲保杰' and active order by created_at limit 1));

create table promotion (
  id            uuid primary key default gen_random_uuid(),
  seq           int generated always as identity unique,
  user_id       uuid not null references app_user(id),
  content       text not null check (length(btrim(content)) between 1 and 4000),
  has_notice    boolean not null,
  notice        text check (notice is null or length(notice) <= 8000),
  want_channels text[] not null default '{}' check (want_channels <@ array['feishu','wechat','xiaohongshu']),
  status        text not null default 'pending' check (status in ('pending','returned','approved','rejected','withdrawn')),
  draft         text check (draft is null or length(draft) <= 8000),
  final_text    text check (final_text is null or length(final_text) <= 8000),
  channels      text[] not null default '{}' check (channels <@ array['feishu','wechat','xiaohongshu']),
  published     jsonb not null default '{}',   -- 渠道 → {at, by, url, auto}
  note          text,                          -- 最近一次退回或拒绝的意见
  decided_by    uuid references app_user(id),
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (not has_notice or notice is not null)
);
create index on promotion (user_id, created_at);
select seal('promotion_setting', 'promotion');
-- promotion_setting 的 id 是布尔，trg_audit 会把 id 转 uuid 而报错，所以改审批人在 set_promotion_approver 里记审计
create trigger audit after insert or update or delete on promotion for each row execute function trg_audit();

-- ---------- 小工具 ----------
-- 渠道：逗号、顿号、空格分隔；认英文代号和中文名；去重后按 飞书群、微信群、小红书 排序
create function promotion_channels(p text) returns text[] language plpgsql immutable as $$
declare x text; c text; r text[] := '{}';
begin
  foreach x in array regexp_split_to_array(btrim(coalesce(p, '')), '[[:space:],，、;；/]+') loop
    continue when x = '';
    c := case lower(x)
      when 'feishu' then 'feishu' when '飞书' then 'feishu' when '飞书群' then 'feishu'
      when 'wechat' then 'wechat' when '微信' then 'wechat' when '微信群' then 'wechat'
      when 'xiaohongshu' then 'xiaohongshu' when 'xhs' then 'xiaohongshu' when '小红书' then 'xiaohongshu' end;
    if c is null then raise exception '不认识的渠道「%」：只能是飞书群（feishu）、微信群（wechat）、小红书（xiaohongshu）', x; end if;
    if not c = any(r) then r := r || c; end if;
  end loop;
  return (select coalesce(array_agg(y order by array_position(array['feishu','wechat','xiaohongshu'], y)), '{}') from unnest(r) y);
end $$;

create function promotion_channel_label(p text[]) returns text language sql immutable as $$
  select coalesce(string_agg(case c when 'feishu' then '飞书群' when 'wechat' then '微信群' else '小红书' end, '、'
    order by array_position(array['feishu','wechat','xiaohongshu'], c)), '未指定') from unnest(coalesce(p, '{}')) c
$$;

create function promotion_status_label(p text) returns text language sql immutable as $$
  select case p when 'pending' then '待审批' when 'returned' then '已退回' when 'approved' then '已通过'
                when 'rejected' then '已拒绝' when 'withdrawn' then '已撤回' else p end
$$;

-- 现在的审批人（在用的）；没有就是空
create function promotion_approver() returns uuid language sql stable security definer set search_path = public as $$
  select u.id from promotion_setting s join app_user u on u.id = s.approver_id and u.active
$$;

-- 谁能审批：审批人；没有审批人时中心负责人
create function promotion_can_decide(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_user is not null and (p_user = promotion_approver()
    or (promotion_approver() is null and exists (select 1 from app_user where id = p_user and role = 'director' and active))), false)
$$;

create function promotion_check(p_content text, p_has_notice boolean, p_notice text) returns void language plpgsql immutable as $$
begin
  if coalesce(p_content, '') = '' then raise exception '请写下要宣传的内容'; end if;
  if length(p_content) > 4000 then raise exception '宣传内容不超过 4000 字'; end if;
  if p_has_notice is null then raise exception '请说明是否已有写好的通知'; end if;
  if p_has_notice and p_notice is null then raise exception '选了已有写好的通知，请附上通知原文'; end if;
  if p_has_notice and length(p_notice) > 8000 then raise exception '通知原文不超过 8000 字'; end if;
end $$;

-- 私信一个人：先取 union_id，停用或没有飞书账号的跳过
create function promotion_dm(p_user uuid, p_text text) returns void language plpgsql security definer set search_path = public as $$
declare oid text;
begin
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = p_user and active;
  if oid is null then return; end if;
  insert into feishu_outbox (target, payload, user_id)
  values (oid, jsonb_build_object('text', left(p_text, 3000), 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), p_user);
end $$;

-- 给审批人看的摘要
create function promotion_brief(p promotion) returns text language sql stable security definer set search_path = public as $$
  select concat_ws(E'\n',
    '申请人：' || coalesce((select name from app_user where id = p.user_id), '—'),
    '要宣传的内容：' || case when length(p.content) > 800 then left(p.content, 800) || '……' else p.content end,
    case when p.has_notice then '已有写好的通知：' || case when length(p.notice) > 1500 then left(p.notice, 1500) || '……' else p.notice end
         else '没有写好的通知：需要起草（save_promotion_draft），或通过时直接给定稿' end,
    '期望渠道：' || promotion_channel_label(p.want_channels),
    format('请给出处理结果：通过并选渠道（飞书群 / 微信群 / 小红书）、退回修改或拒绝。申请编号 %s', p.seq))
$$;

-- 私信审批人；没有审批人时私信每位中心负责人
create function promotion_tell_approver(p promotion, p_head text) returns void language plpgsql security definer set search_path = public as $$
declare a uuid := promotion_approver(); d record;
begin
  if a is not null then
    perform promotion_dm(a, p_head || E'\n' || promotion_brief(p));
  else
    for d in select id from app_user where role = 'director' and active order by created_at loop
      perform promotion_dm(d.id, p_head || E'\n' || promotion_brief(p));
    end loop;
  end if;
end $$;

-- ---------- 申请人 ----------
create function submit_promotion(p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null) returns int
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform promotion_check(c, p_has_notice, n);
  if (select count(*) from promotion where user_id = app_uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception '一小时内提交太多了，请稍后再试';
  end if;
  insert into promotion (user_id, content, has_notice, notice, want_channels)
  values (app_uid(), c, p_has_notice, case when p_has_notice then n end, promotion_channels(p_channels))
  returning * into p;
  perform promotion_tell_approver(p, format('新的组内宣传申请（第 %s 号）', p.seq));
  return p.seq;
end $$;

create function resubmit_promotion(p_seq int, p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status <> 'returned' then raise exception '只有被退回的申请可以重新提交（现在是%）', promotion_status_label(p.status); end if;
  perform promotion_check(c, p_has_notice, n);
  update promotion set content = c, has_notice = p_has_notice, notice = case when p_has_notice then n end,
    want_channels = promotion_channels(p_channels), status = 'pending', draft = null, decided_by = null, decided_at = null, updated_at = now()
  where id = p.id returning * into p;
  perform promotion_tell_approver(p, format('组内宣传第 %s 号已按退回意见修改，重新提交（上次意见：%s）', p.seq, coalesce(p.note, '—')));
end $$;

create function withdraw_promotion(p_seq int) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status not in ('pending', 'returned') then raise exception '%的申请不能撤回', promotion_status_label(p.status); end if;
  update promotion set status = 'withdrawn', updated_at = now() where id = p.id;
  if p.status = 'pending' then perform promotion_tell_approver(p, format('组内宣传第 %s 号已由申请人撤回，不用再处理', p.seq)); end if;
end $$;

-- ---------- 审批人 ----------
create function save_promotion_draft(p_seq int, p_draft text) returns void
language plpgsql security definer set search_path = public as $$
declare t text := nullif(btrim(coalesce(p_draft, '')), ''); p promotion;
begin
  if not promotion_can_decide(app_uid()) then raise exception '只有组内宣传的审批人能写稿' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'pending' then raise exception '这个申请不在待审批状态（现在是%）', promotion_status_label(p.status); end if;
  if t is null then raise exception '稿子是空的'; end if;
  if length(t) > 8000 then raise exception '稿子不超过 8000 字'; end if;
  update promotion set draft = t, updated_at = now() where id = p.id;
end $$;

-- p_decision：approve / return / reject，也认「通过 / 退回 / 拒绝」。返回发给申请人的那句话
create function decide_promotion(p_seq int, p_decision text, p_channels text default null, p_text text default null, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p promotion; d text := lower(btrim(coalesce(p_decision, ''))); ch text[]; manual text[]; t text;
        nt text := nullif(btrim(coalesce(p_note, '')), ''); pub jsonb := '{}'; msg text; oid bigint;
        me text := (select name from app_user where id = app_uid());
begin
  if not promotion_can_decide(app_uid()) then raise exception '只有组内宣传的审批人能处理' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'pending' then raise exception '这个申请不在待审批状态（现在是%）', promotion_status_label(p.status); end if;
  d := case d when '通过' then 'approve' when '退回' then 'return' when '拒绝' then 'reject' else d end;
  if d = 'approve' then
    ch := promotion_channels(p_channels);
    if cardinality(ch) = 0 then raise exception '通过时请选发布渠道：飞书群、微信群、小红书（可多选）'; end if;
    t := coalesce(nullif(btrim(coalesce(p_text, '')), ''), case when p.has_notice then p.notice else p.draft end);
    if t is null then raise exception '这个申请没有现成通知，请先写好稿子：通过时直接给定稿，或先用 save_promotion_draft 保存'; end if;
    if length(t) > 8000 then raise exception '定稿不超过 8000 字'; end if;
    if 'feishu' = any(ch) then
      insert into feishu_outbox (target, payload)
      values ('group', jsonb_build_object('text', t, 'by', coalesce((select name from app_user where id = p.user_id), '正则'),
        'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')))
      returning id into oid;
      -- 只记下队列行的 id；发没发出去由视图读 feishu_outbox.status 判断
      pub := jsonb_build_object('feishu', jsonb_build_object('at', now(), 'by', app_uid(), 'auto', true, 'outbox_id', oid));
    end if;
    select coalesce(array_agg(c), '{}') into manual from unnest(ch) c where c <> 'feishu';
    update promotion set status = 'approved', channels = ch, final_text = t, published = pub,
      decided_by = app_uid(), decided_at = now(), note = nt, updated_at = now() where id = p.id;
    msg := concat_ws('', format('你的组内宣传申请（第 %s 号）已通过，发布渠道：%s。', p.seq, promotion_channel_label(ch)),
      case when 'feishu' = any(ch) then '飞书群由正则发到中心全员群。' end,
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

-- 微信群、小红书人工发完以后登记（飞书群由正则自动发，不用登记）
create function mark_promotion_published(p_seq int, p_channel text, p_url text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion; c text[] := promotion_channels(p_channel); u text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if not promotion_can_decide(app_uid()) then raise exception '只有组内宣传的审批人能登记' using errcode = '42501'; end if;
  if cardinality(c) <> 1 then raise exception '一次登记一个渠道'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'approved' then raise exception '只有已通过的申请可以登记发布'; end if;
  if c[1] = 'feishu' then raise exception '飞书群由正则自动发送，不用登记'; end if;
  if not c[1] = any(p.channels) then raise exception '这个申请没有选%', promotion_channel_label(c); end if;
  if length(u) > 500 then raise exception '链接不超过 500 字'; end if;
  if u !~* '^https?://' then raise exception '链接须以 http:// 或 https:// 开头'; end if;
  update promotion set published = published || jsonb_build_object(c[1], jsonb_strip_nulls(jsonb_build_object('at', now(), 'by', app_uid(), 'url', u))),
    updated_at = now() where id = p.id;
  perform promotion_dm(p.user_id, format('你的组内宣传（第 %s 号）已在%s发布。', p.seq, promotion_channel_label(c)) || coalesce('链接：' || u, ''));
end $$;

-- 中心负责人指定审批人；传空表示没有审批人（由中心负责人审批）
create function set_promotion_approver(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare old_id uuid := (select approver_id from promotion_setting);
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人指定审批人' using errcode = '42501'; end if;
  if p_user is not null and not exists (select 1 from app_user where id = p_user and active) then raise exception '审批人须是在用的账号'; end if;
  update promotion_setting set approver_id = p_user, updated_by = app_uid(), updated_at = now();
  insert into audit_log (actor, action, entity, detail)
  values (app_uid(), 'UPDATE', 'promotion_setting', jsonb_build_object('old', old_id, 'new', p_user));
end $$;

-- ---------- 读 ----------
-- 申请人看自己的；审批人和中心负责人看全部
create view api.promotion as
  select p.id, p.seq, p.status, p.content, p.has_notice, p.notice, p.want_channels, p.draft, p.final_text, p.channels, p.published,
         o.status as feishu_state, o.last_error as feishu_error,
         (select coalesce(array_agg(c), '{}') from unnest(p.channels) c where c <> 'feishu' and not p.published ? c) as manual_todo,
         p.note, p.created_at, p.updated_at, p.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (p.user_id = app_uid()) as mine, promotion_can_decide(app_uid()) as can_decide
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

create view api.promotion_setting as
  select s.approver_id, u.name as approver_name, coalesce(u.active, false) as approver_active,
         b.name as updated_by_name, s.updated_at
  from promotion_setting s left join app_user u on u.id = s.approver_id left join app_user b on b.id = s.updated_by
  where app_role() is not null;

grant select on api.promotion, api.promotion_setting to app_api;

select expose('submit_promotion(text, boolean, text, text)', 'resubmit_promotion(int, text, boolean, text, text)',
              'withdraw_promotion(int)', 'save_promotion_draft(int, text)',
              'decide_promotion(int, text, text, text, text)', 'mark_promotion_published(int, text, text)',
              'set_promotion_approver(uuid)');
revoke all on function promotion_dm(uuid, text), promotion_brief(promotion), promotion_tell_approver(promotion, text) from public;
-- 视图里要调这几个小工具，显式给 app_api 执行权限（不论默认权限怎么设）
grant execute on function promotion_approver(), promotion_can_decide(uuid), promotion_channel_label(text[]), promotion_status_label(text) to app_api;
