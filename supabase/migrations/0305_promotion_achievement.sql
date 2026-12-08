-- 0305：组内宣传挂到成果上 + #225 的六项修复
--
-- A 项（关联成果，从 v1.18.6 起「成果」= achievement 表）
--   1. promotion 加可空列 achievement_id；不关联成果的宣传照常申请
--   2. 新视图 api.promotion_from：从成果带出题目、会议/期刊、年份、链接/DOI、作者、研究单元编号与名称
--   3. submit_promotion / resubmit_promotion 末尾加 p_achievement（默认 null，旧调用不变）
--   4. api.promotion 反向显示关联成果
--   5. 现有宣传不回填（achievement_id 默认 null）
-- B 项（#225）
--   1. outbox 认领后置 status='sending'，发送期间编辑不再静默丢失
--   2. api.group_notice_log 按 id 倒序，worker 读 2000 行先拿到最新的
--   3. （前端整改，见 web/src/main.tsx）
--   4. post_promotion_notice / edit_promotion_notice 写 audit_log
--   5. 网站补提的起始时间从写死的 2026-09-13 改为 promotion_site_since()
--   6. 同日同 slug 冲突：promotion_website_todo 带出排重的 slug 与发布日期

-- ---------- A1：关联成果 ----------
alter table promotion add column if not exists achievement_id uuid references achievement(id) on delete set null;
create index if not exists promotion_achievement_idx on promotion (achievement_id) where achievement_id is not null;

-- 关联的成果改了题目等信息，宣传里带出的内容跟着更新不由触发器管：读的时候从 achievement 取，宣传表只存 id
-- 谁能从某个成果发起组内宣传：研究单元负责人和名单成员、成果作者、中心负责人（与 milestone_save 一致）
create or replace function promotion_can_from_achievement(p_user uuid, p_ach uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_user is not null and exists (
    select 1 from achievement a
    where a.id = p_ach
      and (can_mark_milestone(a.project_id)
        or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = p_user))), false)
$$;

-- 提交时校验：要么不关联，要么关联到一个本人有权发起的成果
create or replace function promotion_check_achievement(p_ach uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_ach is null then return; end if;
  if not exists (select 1 from achievement where id = p_ach) then raise exception '没有这个成果'; end if;
  if not promotion_can_from_achievement(app_uid(), p_ach) then
    raise exception '只能从你负责的研究单元、你在名单里的研究单元，或你署名的成果发起组内宣传' using errcode = '42501';
  end if;
end $$;

-- ---------- A3：申请人提交、改后重提，末尾加成果 ----------
-- 改全参签名须先 drop：create or replace 不接受参数变动
drop function if exists submit_promotion(text, boolean, text, text);
create function submit_promotion(p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null, p_achievement uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform promotion_check(c, p_has_notice, n);
  perform promotion_check_achievement(p_achievement);
  if (select count(*) from promotion where user_id = app_uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception '一小时内提交太多了，请稍后再试';
  end if;
  insert into promotion (user_id, content, has_notice, notice, want_channels, achievement_id)
  values (app_uid(), c, p_has_notice, case when p_has_notice then n end, promotion_channels(p_channels), p_achievement)
  returning * into p;
  perform promotion_tell_approver(p, format('新的组内宣传申请（第 %s 号）', p.seq));
  return p.seq;
end $$;

drop function if exists resubmit_promotion(int, text, boolean, text, text);
create function resubmit_promotion(p_seq int, p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null, p_achievement uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status <> 'returned' then raise exception '只有被退回的申请可以重新提交（现在是%）', promotion_status_label(p.status); end if;
  perform promotion_check(c, p_has_notice, n);
  perform promotion_check_achievement(p_achievement);
  update promotion set content = c, has_notice = p_has_notice, notice = case when p_has_notice then n end,
    want_channels = promotion_channels(p_channels), achievement_id = coalesce(p_achievement, p.achievement_id),
    status = 'pending', draft = null, decided_by = null, decided_at = null, updated_at = now()
  where id = p.id returning * into p;
  perform promotion_tell_approver(p, format('组内宣传第 %s 号已按退回意见修改，重新提交（上次意见：%s）', p.seq, coalesce(p.note, '—')));
end $$;

-- ---------- B4：直接发通知、改通知都写留痕 ----------
-- 通知内容在 feishu_outbox 里，那条表没有 trg_audit，改它不留痕；这里手工补上
create or replace function post_promotion_notice(p_title text, p_text text, p_btn_text text default null, p_btn_url text default null, p_at_all boolean default false) returns int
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
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'CREATE', 'promotion_notice', p.id,
          jsonb_build_object('promotion_seq', p.seq, 'title', ti, 'at_all', coalesce(p_at_all, false),
                             'outbox_id', p.published #>> '{feishu,outbox_id}', 'direct', true));
  return p.seq;
end $$;

create or replace function edit_promotion_notice(p_seq int, p_title text, p_text text, p_btn_text text default null, p_btn_url text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p promotion; o feishu_outbox; pl jsonb; t text := nullif(btrim(coalesce(p_text, '')), ''); ti text := nullif(btrim(coalesce(p_title, '')), '');
        bt text := nullif(btrim(coalesce(p_btn_text, '')), ''); bu text := nullif(btrim(coalesce(p_btn_url, '')), '');
        before_text text; way text;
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
  before_text := p.final_text;
  update promotion set final_text = t, notice_title = ti, btn_text = bt, btn_url = bu, updated_at = now() where id = p.id returning * into p;
  -- queued 才原地改；sending 表示 worker 正在发，改排队行会丢掉这次修改，只能另发一条 edit_of
  if o.status = 'queued' then
    update feishu_outbox set payload = promotion_payload(p, o.payload->>'at') where id = o.id;
    way := 'queued';
  else
    pl := promotion_payload(p, o.payload->>'at') || jsonb_build_object('edit_of', o.id);
    update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = o.id::text;
    if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
    way := 'edit';
  end if;
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'UPDATE', 'promotion_notice', p.id,
          jsonb_build_object('promotion_seq', p.seq, 'way', way, 'outbox_id', o.id, 'outbox_status', o.status,
                             'title', ti, 'before_text', left(coalesce(before_text, ''), 2000), 'text', left(t, 2000)));
  return way;
end $$;

-- ---------- B1：outbox 加「发送中」，认领后不再是 queued，编辑不会再改到已读出的内容 ----------
alter table feishu_outbox drop constraint if exists feishu_outbox_status_check;
alter table feishu_outbox add constraint feishu_outbox_status_check check (status in ('queued', 'sending', 'sent', 'failed'));

-- 认领：置 sending。留着 attempts + 1 与 union_id 重定 target 的原逻辑
create or replace function outbox_take(p_limit int default 20)
returns table (id bigint, target text, payload jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 超过 24 小时还没发出去的作废，别一直占着队列
  update feishu_outbox set status = 'failed', last_error = coalesce(last_error, '超过 24 小时没发出去')
  where status in ('queued', 'sending') and created_at < now() - interval '24 hours';
  -- 私信的收件人是 user_id，换成 union_id 再发
  update feishu_outbox o set target = coalesce(nullif(u.feishu_union_id, ''), u.feishu_open_id, o.target)
  from app_user u
  where u.id = o.user_id and o.status = 'queued' and o.target not in ('group', 'assist') and o.target !~ '^oc_';
  return query
    update feishu_outbox o set attempts = o.attempts + 1, status = 'sending'
    where o.id in (select q.id from feishu_outbox q where q.status = 'queued' order by q.id limit greatest(1, coalesce(p_limit, 20)) for update skip locked)
    returning o.id, o.target, o.payload;
end $$;

-- 完成：sending 或排队中被直接改坏的状态都收；没成功且没到 5 次的放回队列
create or replace function outbox_done(p_id bigint, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end,
    last_error = case when p_ok then null else left(coalesce(p_error, '原因不明'), 500) end,
    sent_at = case when p_ok then now() else sent_at end
  where id = p_id and status in ('queued', 'sending');
end $$;

-- ---------- B2：群通知记录按 id 倒序 ----------
-- worker 读视图最多 2000 行，不排序会先拿到最旧的，新记录看不到
create or replace view api.group_notice_log as
  select o.id, o.target,
         case o.target when 'group' then '中心全员群' when 'assist' then '协助群' else coalesce(nullif(c.name, ''), o.target) end as chat_name,
         coalesce(nullif(o.payload #>> '{card,title}', ''), nullif(left(split_part(btrim(coalesce(o.payload->>'text', ''), E'\n', 1)::text), 40), ''), '（无标题）') as title,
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
    and promotion_can_notice(app_uid())
  order by o.id desc;

-- ---------- A2/A4：宣传视图带出关联成果 ----------
-- 改列序要 drop 再建（create or replace 只能加列到尾，这里加在中间语义更顺，直接重建）
drop view if exists api.promotion;
create view api.promotion as
  select p.id, p.seq, p.status, p.content, p.has_notice, p.notice, p.want_channels, p.draft, p.final_text, p.channels, p.published,
         o.status as feishu_state, o.last_error as feishu_error,
         (select coalesce(array_agg(c), '{}') from unnest(p.channels) c
          where c <> 'feishu' and not p.published ? c and (c <> 'website' or p.site_state in ('manual', 'failed', 'closed'))) as manual_todo,
         p.note, p.created_at, p.updated_at, p.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (p.user_id = app_uid()) as mine, promotion_can_decide(app_uid()) as can_decide,
         p.notice_title, p.btn_text, p.btn_url, p.at_all, p.direct,
         promotion_can_notice(app_uid()) as can_notice,
         e.status as edit_state, e.last_error as edit_error,
         p.site_title, p.site_category, p.site_summary, p.site_cover, p.site_slug, p.site_text,
         p.site_title_en, p.site_summary_en, p.site_text_en,
         p.site_state, p.site_pr_url, p.site_pr_number, p.site_error,
         (promotion_can_decide(app_uid()) and p.status = 'approved' and not p.published ? 'website'
          and case when 'website' = any(p.channels) then coalesce(p.site_state in ('manual', 'failed', 'closed'), true)
                   else p.decided_at >= promotion_site_since() end) as site_can_queue,
         -- 反查：这条宣传挂的成果，及它所属的研究单元（宣传详情里链回去）
         p.achievement_id, a.title as achievement_title, a.venue as achievement_venue, a.year as achievement_year,
         a.project_id, a.code as unit_code, a.name as unit_name
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  left join lateral (select x.status, x.last_error from feishu_outbox x
                     where o.id is not null and x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  left join achievement a on a.id = p.achievement_id
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

-- 从成果发起时带出：申请人可改，所以只是「带出」不是「锁定」
-- paper_post 的 #/paper-post/from/<id> 用的是 achievement 视图，这里复用同一套字段，另加作者与研究单元
create view api.promotion_from as
  select a.id as achievement_id, a.title, a.venue, a.year, a.link, a.doi, a.other_authors,
         a.author_ids, a.author_names, a.project_id, a.code as unit_code, a.name as unit_name,
         a.topic_code, a.topic_name, a.status, a.can_post,
         promotion_can_from_achievement(app_uid(), a.id) as can_promote,
         -- 已经挂过宣传的：在成果下反列出来（A4）
         (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'seq', q.seq, 'status', q.status, 'status_label', promotion_status_label(q.status),
                                                       'created_at', q.created_at) order by q.seq), '[]'::jsonb)
          from promotion q where q.achievement_id = a.id) as promotions
  from api.achievement a
  where promotion_can_from_achievement(app_uid(), a.id);

grant select on api.promotion, api.group_notice_log, api.promotion_from to app_api;

-- ---------- B5：网站补提的起始时间不再写死 ----------
-- 原先是 queue_promotion_website 和 site_can_queue 各写一处 '2026-09-13 00:00:00+08'
create or replace function promotion_site_since() returns timestamptz language sql immutable as $$
  select timestamptz '2026-09-13 00:00:00+08'
$$;

create or replace function queue_promotion_website(p_seq int, p_site jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if not promotion_can_decide(app_uid()) then raise exception '只有组内宣传的审批人能提交网站新闻' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found then raise exception '没有这个宣传申请'; end if;
  if p.status <> 'approved' then raise exception '只有已通过的宣传可以提交网站新闻'; end if;
  if p.published ? 'website' then raise exception '第 % 号已在网站发布', p.seq; end if;
  if 'website' = any(p.channels) then
    if p.site_state in ('queued', 'pr_open') then raise exception '第 % 号的网站新闻已在提交中，不用重复提交', p.seq; end if;
  else
    if p.decided_at is null or p.decided_at < promotion_site_since() then
      raise exception '只补提 % 以后通过的宣传', to_char(promotion_site_since() at time zone 'Asia/Shanghai', 'YYYY-MM-DD');
    end if;
    update promotion set channels = promotion_channels(array_to_string(channels || '{website}'::text[], ',')) where id = p.id;
  end if;
  perform promotion_site_apply(p.id, p_site);
end $$;

-- ---------- B5：同日同 slug 冲突 ----------
-- worker 拿 slug 当文件名，同一天两条同 slug 会互相覆盖。这里在出队时就把重名的后面几条改成 slug-2、slug-3
-- decided_on 同时给出 enabled 状态的网站仓库根目录下的目标相对路径，worker 直接用，不再自己拼
create or replace function promotion_site_slug(p_id uuid, p_slug text, p_decided_on text) returns text
language sql stable security definer set search_path = public as $$
  -- 同一天、同 slug、比本条更早创建的算占用前几位
  select case when coalesce(n, 0) = 0 then p_slug else p_slug || '-' || (n + 1) end
  from (select count(*)::int as n from promotion q
        where q.id <> p_id and q.site_slug = p_slug and q.site_state in ('queued', 'pr_open', 'merged')
          and to_char(coalesce(q.decided_at, q.created_at) at time zone 'Asia/Shanghai', 'YYYY-MM-DD') = p_decided_on
          and q.created_at < (select created_at from promotion where id = p_id)) s
$$;

create or replace function promotion_website_todo() returns table (id uuid, seq int, decided_on text, title text, category text, summary text, cover text, slug text,
  body text, title_en text, summary_en text, body_en text)
language plpgsql security definer set search_path = public as $$
declare r record; sd text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in
    select p.id, p.seq, to_char(coalesce(p.decided_at, p.created_at) at time zone 'Asia/Shanghai', 'YYYY-MM-DD') as dd,
           p.site_title, p.site_category, p.site_summary, p.site_cover, p.site_slug,
           coalesce(p.site_text, p.final_text) as body, p.site_title_en, p.site_summary_en, p.site_text_en
    from promotion p
    where p.status = 'approved' and p.site_state = 'queued' and p.site_tries < 10
      and (p.site_tried_at is null or p.site_tried_at < now() - interval '10 minutes')
    order by p.decided_at limit 5
  loop
    sd := promotion_site_slug(r.id, coalesce(nullif(btrim(coalesce(r.site_slug, '')), ''), 'news-' || r.seq), r.dd);
    return query select r.id, r.seq, r.dd, r.site_title, r.site_category, r.site_summary, r.site_cover, sd,
                        r.body, r.site_title_en, r.site_summary_en, r.site_text_en;
  end loop;
end $$;

-- ---------- expose ----------
select expose('submit_promotion(text, boolean, text, text, uuid)',
              'resubmit_promotion(int, text, boolean, text, text, uuid)',
              'post_promotion_notice(text, text, text, text, boolean)',
              'edit_promotion_notice(int, text, text, text, text)',
              'queue_promotion_website(int, jsonb)');

revoke all on function promotion_check_achievement(uuid), promotion_site_slug(uuid, text, text) from public;
grant execute on function promotion_can_from_achievement(uuid, uuid), promotion_site_since() to app_api;
