-- 0592 组内宣传 #254 后续：发送中断不重发、旧的就地改写函数认 sending
-- 一、outbox_take_lane（outbox_take 委托它）：worker 认领（queued -> sending）后、调 outbox_done 前中断的，30 分钟后原来放回队列，
--     这一行会再发一次；重新认领也把 attempts 加一，与注释「不算一次失败」不符。
--     改为置 failed 等人工核对：可能已经发出去，宁可让人在群通知记录里看一眼，不自动重发。
--     attempts 只在发送端回报失败、回到队列后重新认领时加一。
-- 二、旧的改写函数只在 queued、sent 时就地改：发送中（sending）这一小段窗口里的修改会被丢掉。
--     与 0319 的 edit_promotion_notice 统一：queued 直接改那一条；sending、sent 另写一条 edit_of
--     （不覆盖 worker 已读走的 payload，同一条还没改的换成最新内容）；failed 不动。
--     涉及 0273 paper_post_edit_card、0264 session_refresh_agenda、0259 session_refresh_cards。
-- 三、手册与实现不一致：手册写「申请提交后不能改挂关联的成果」，0319 的 resubmit_promotion
--     却接受新成果。按手册的口径收紧：重提沿用原来的关联；另传一项成果直接拒绝，要换请撤回后重新发起。
-- 指南：已同步（web/src/guide.tsx「组内宣传与发通知」写明从成果发起、申请提交后不能改挂关联成果；docs/manual/unit-owner.md 同步）

-- ---------- 一、认领后没回音的不再自动重发 ----------
-- outbox_take 委托 outbox_take_lane，这里只改 lane 里的「30 分钟没回音」那一段，其余（分道、退避、过期时间）照 0341。
create or replace function outbox_take_lane(p_lane text, p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = coalesce(last_error || '；', '') || format('超过 %s 小时未发送，已作废', pp_int('outbox_expire_hours', 24))
  where status = 'queued' and coalesce(requeued_at, created_at) < now() - make_interval(hours => pp_int('outbox_expire_hours', 24));
  -- 认领后超过 30 分钟没回音（worker 中途重启）：发没发出去不知道，再发一次可能重复。
  -- 置 failed 等人工核对，不自动重发；确认没发出去的，由审批人在群通知记录里重发一条。
  update feishu_outbox set status = 'failed',
    last_error = '发送中断：没等到回执，不确定是否已发出，不自动重发，请人工核对',
    updated_at = now()
  where status = 'sending' and updated_at < now() - interval '30 minutes';
  -- 发给个人的：按收件人现在的飞书编号重新定目标，有 union_id 的用 union_id
  update feishu_outbox o set target = coalesce(u.feishu_union_id, u.feishu_open_id)
  from app_user u
  where o.status = 'queued' and o.user_id = u.id and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
    and o.target is distinct from coalesce(u.feishu_union_id, u.feishu_open_id)
    and o.target not in ('group', 'assist') and o.target !~ '^oc_';
  -- 认领即 sending；每次认领计一次尝试（发送端回报失败、回到 queued 之后才会再被认领）
  return query
    with t as (
      update feishu_outbox o set attempts = o.attempts + 1, status = 'sending', updated_at = now()
      where o.id in (select q.id from feishu_outbox q where q.status = 'queued' and q.lane = coalesce(p_lane, 'normal')
                       and (q.next_at is null or q.next_at <= now())
                     order by q.id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update skip locked)
      returning o.id, o.target, o.payload)
    select * from t order by t.id;
end $$;

-- ---------- 二、论文支持的卡片：发送中也另写 edit_of ----------
create or replace function paper_post_edit_card(p paper_post) returns void language plpgsql security definer set search_path = public as $$
declare o feishu_outbox; c jsonb := session_card_clean(paper_post_card(p)); t text := paper_post_text(p); pl jsonb;
begin
  if p.outbox_id is null then return; end if;
  select * into o from feishu_outbox where id = p.outbox_id;
  if not found then return; end if;
  if o.status = 'queued' then
    update feishu_outbox set payload = payload || jsonb_build_object('text', t, 'card', c) where id = o.id;
    return;
  end if;
  -- 发送中（sending）与已发出一样，worker 已读走原 payload，另写一条 edit_of
  if o.status not in ('sent', 'sending') then return; end if;
  pl := jsonb_strip_nulls(jsonb_build_object('edit_of', o.id, 'text', t, 'card', c, 'url', o.payload->'url', 'btn', o.payload->'btn',
    'ref', o.payload->'ref', 'by', '正则', 'at', o.payload->>'at'));
  update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = o.id::text;
  if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
end $$;

-- ---------- 三、研讨会议程卡片：发送中也另写 edit_of ----------
create or replace function session_refresh_agenda(p_session uuid) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; pl jsonb; n int := 0; txt text; card jsonb;
begin
  select * into m from meeting_session where id = p_session;
  txt := session_card_text(m.id, 'agenda'); card := session_card_clean(session_card_json(m.id, 'agenda'));
  for r in select o.id, o.target, o.status, o.payload from feishu_outbox o where o.id = any(coalesce(m.agenda_outbox, '{}')) loop
    if r.status = 'queued' then
      update feishu_outbox set payload = payload || jsonb_build_object('text', txt, 'card', card) where id = r.id;
    elsif r.status in ('sent', 'sending') then
      pl := jsonb_strip_nulls(jsonb_build_object('edit_of', r.id, 'text', txt, 'card', card, 'url', r.payload->'url', 'btn', r.payload->'btn',
        'ref', jsonb_build_object('session', m.id, 'kind', 'agenda'), 'by', '正则', 'at', r.payload->>'at'));
      update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = r.id::text;
      if not found then insert into feishu_outbox (target, payload) values (r.target, pl); end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 四、研讨会征稿、提醒、预告卡片：发送中也对上 ----------
create or replace function session_refresh_cards(p_session uuid, p_old_start timestamptz) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; k text; pl jsonb; n int := 0;
begin
  select * into m from meeting_session where id = p_session;
  if m.status not in ('scheduled','open') then return 0; end if;
  for r in select o.id, o.target, o.payload, coalesce(o.payload->'ref'->>'kind',
             case when o.payload->>'text' like '研讨会征稿：' || session_name(m.kind, m.seminar) || '定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when m.kind = 'council' and o.payload->>'text' like '联席会议通知：联席会议定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when o.payload->>'text' like '研讨会征稿提醒：' || session_name(m.kind, m.seminar) || '的报告 %会议 ' || bj_at(p_old_start) || '%' then 'remind'
                  when m.kind = 'lecture' and o.payload->>'text' like '讲座预告：周日讲座 ' || bj_at(p_old_start) || '%' then 'preview' end) as kind
           from feishu_outbox o
           -- 发送中（sending）与已发出一样：worker 已读走原 payload，改的新内容另写一条 edit_of
           where o.status in ('sent', 'sending') and not (o.payload ? 'edit_of') and o.payload ? 'card'
             and (o.payload->'ref'->>'session' = m.id::text or (o.payload->'ref' is null and o.created_at > now() - interval '30 days')) loop
    k := r.kind;
    if k is null or (r.payload->'ref'->>'session' is not null and r.payload->'ref'->>'session' <> m.id::text) then continue; end if;
    pl := jsonb_strip_nulls(jsonb_build_object('edit_of', r.id, 'text', session_card_text(m.id, k), 'card', session_card_clean(session_card_json(m.id, k)),
      'url', r.payload->'url', 'btn', r.payload->'btn', 'ref', jsonb_build_object('session', m.id, 'kind', k), 'by', '正则', 'at', r.payload->>'at'));
    update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = r.id::text;
    if not found then insert into feishu_outbox (target, payload) values (r.target, pl); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 五、重提不改挂关联的成果（与手册一致）----------
-- 0319 的重提接受新成果，手册却写「申请提交后不能改挂」。按手册收紧：重提沿用原来的关联；
-- 另传一项与原来不同的成果直接拒绝，要换成果的撤回后重新发起。
create or replace function resubmit_promotion(p_seq int, p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null,
                                   p_achievement uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status <> 'returned' then raise exception '只有被退回的申请可以重新提交（现在是%）', promotion_status_label(p.status); end if;
  if p_achievement is not null and p_achievement is distinct from p.achievement_id then
    raise exception '申请提交后不能改挂关联的成果，要换成果请撤回后重新发起';
  end if;
  perform promotion_check(c, p_has_notice, n);
  if p_achievement is not null then perform promotion_from_check(p_achievement); end if;
  update promotion set content = c, has_notice = p_has_notice, notice = case when p_has_notice then n end,
    want_channels = promotion_channels(p_channels), achievement_id = coalesce(p_achievement, p.achievement_id),
    status = 'pending', draft = null, decided_by = null, decided_at = null, updated_at = now()
  where id = p.id returning * into p;
  perform promotion_tell_approver(p, format('组内宣传第 %s 号已按退回意见修改，重新提交（上次意见：%s）', p.seq, coalesce(p.note, '—')));
end $$;
