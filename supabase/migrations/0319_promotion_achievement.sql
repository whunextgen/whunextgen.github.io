-- 0319 组内宣传关联成果 + #225 六项修复
--   一、组内宣传可以从成果发起，不强制关联（0303 成果迁移后的后续）
--       promotion 加可空外键 achievement_id；提交、重提时可选带成果，旧调用不传则照旧。
--       谁能从成果发起：与 register_paper_post（0303）同一句口径——能标里程碑的人，或成果作者之一。
--       带出的是成果的题目、会议或期刊、年份、链接或 DOI、作者（中心内）——api.promotion 直接连成果表取，
--       库内不复制一份，避免成果改了宣传还是旧的。
--       api.promotion 末尾追加 achievement_id、project_id、成果字段，原有列一个字不动。
--       反向：api.achievement 不动，另给一个按成果查宣传的视图 api.promotion_of_achievement。
--       现有宣传不回填，achievement_id 为空。
--   二、#225-1 编辑与发送的竞态：outbox_take 认领时不改状态，worker 认领后、发送前，用户改卡片会覆盖 worker 已读走的 payload。
--       改为认领即 queued -> sending；outbox_done、outbox_fail 同时接受 sending；
--       edit_promotion_notice 只改 status = 'queued' 的那条，正在发送的另写一条 edit_of。
--       副作用：outbox_take 认领了却没回音（worker 中途重启）的，超过 30 分钟放回队列，不算一次失败。
--   三、#225-2 群通知记录没有排序：api.group_notice_log 末尾加 order by o.id desc。
--   四、#225-3 导航按 can_notice 控制（前端 main.tsx，本迁移不动）。
--   五、#225-4 post_promotion_notice、edit_promotion_notice 补 audit_log。
--   六、#225-5 网站渠道：同日同 slug 在 promotion_site_apply 里自动加 -2、-3 序号避开（不再拒绝）；
--       2026-09-13 写死三处改为常量函数 promotion_site_since()。
--   七、#225-6 i18n-en.ts 补文案（前端，本迁移不动）。

-- ---------- 零、队列补 updated_at ----------
-- feishu_outbox 建表（0001）只有 created_at；0282、0259 加了 message_id、user_id、sent_at 等列，没有 updated_at。
-- 认领即 sending 之后要按「认领后多久没回音」放回队列，须有这个列。
alter table feishu_outbox add column if not exists updated_at timestamptz not null default now();

-- ---------- 一、关联成果 ----------
alter table promotion add column if not exists achievement_id uuid references achievement(id) on delete set null;
create index if not exists promotion_achievement_idx on promotion (achievement_id) where achievement_id is not null;

-- 从成果发起时校验：与 register_paper_post（0303）同一口径
create or replace function promotion_from_check(p_achievement uuid) returns void language plpgsql security definer set search_path = public as $$
declare a achievement;
begin
  select * into a from achievement where id = p_achievement;
  if not found then raise exception '没有这项成果'; end if;
  if not (can_mark_milestone(a.project_id) or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid())) then
    raise exception '只有成果的作者、所在研究单元的负责人和名单里的人可以从成果发起宣传' using errcode = '42501';
  end if;
end $$;

-- 提交：末尾加选填的成果，其余同 0268
drop function if exists submit_promotion(text, boolean, text, text);
create or replace function submit_promotion(p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null,
                                 p_achievement uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform promotion_check(c, p_has_notice, n);
  if p_achievement is not null then perform promotion_from_check(p_achievement); end if;
  if (select count(*) from promotion where user_id = app_uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception '一小时内提交太多了，请稍后再试';
  end if;
  insert into promotion (user_id, content, has_notice, notice, want_channels, achievement_id)
  values (app_uid(), c, p_has_notice, case when p_has_notice then n end, promotion_channels(p_channels), p_achievement)
  returning * into p;
  perform promotion_tell_approver(p, format('新的组内宣传申请（第 %s 号）', p.seq));
  return p.seq;
end $$;

-- 重提：末尾同样加选填的成果；不传则保留原来关联的成果
drop function if exists resubmit_promotion(int, text, boolean, text, text);
create or replace function resubmit_promotion(p_seq int, p_content text, p_has_notice boolean, p_notice text default null, p_channels text default null,
                                   p_achievement uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_content, '')); n text := nullif(btrim(coalesce(p_notice, '')), ''); p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status <> 'returned' then raise exception '只有被退回的申请可以重新提交（现在是%）', promotion_status_label(p.status); end if;
  perform promotion_check(c, p_has_notice, n);
  if p_achievement is not null then perform promotion_from_check(p_achievement); end if;
  update promotion set content = c, has_notice = p_has_notice, notice = case when p_has_notice then n end,
    want_channels = promotion_channels(p_channels), achievement_id = coalesce(p_achievement, p.achievement_id),
    status = 'pending', draft = null, decided_by = null, decided_at = null, updated_at = now()
  where id = p.id returning * into p;
  perform promotion_tell_approver(p, format('组内宣传第 %s 号已按退回意见修改，重新提交（上次意见：%s）', p.seq, coalesce(p.note, '—')));
end $$;

-- 按成果查已关联的宣传（反向显示用；可见范围与 api.promotion 相同）
create or replace view api.promotion_of_achievement as
  select p.id, p.seq, p.achievement_id, p.status, promotion_status_label(p.status) as status_label,
         -- 没通过的显示申请时想要的渠道，通过后显示审批人定下的渠道
         p.notice_title, case when p.status = 'approved' then p.channels else p.want_channels end as channels,
         promotion_channel_label(case when p.status = 'approved' then p.channels else p.want_channels end) as channels_label,
         p.site_state, p.created_at, p.decided_at, u.name as user_name
  from promotion p join app_user u on u.id = p.user_id
  where p.achievement_id is not null and app_uid() is not null
    and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');
grant select on api.promotion_of_achievement to app_api;

-- ---------- 二、#225-1 编辑与发送的竞态 ----------
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'feishu_outbox'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%queued%' loop
    execute format('alter table feishu_outbox drop constraint %I', c.conname);
  end loop;
end $$;
alter table feishu_outbox add constraint feishu_outbox_status_check check (status in ('queued', 'sending', 'sent', 'failed'));

-- 认领即置 sending：worker 拿走之后，用户再改卡片只另写 edit_of，不覆盖已发出去的那条
create or replace function outbox_take(p_limit integer default 20) returns table(msg_id bigint, target_id text, body jsonb) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = '超过 24 小时未发送，已作废'
  where status = 'queued' and created_at < now() - interval '24 hours';
  -- 认领了却没回音（worker 中途重启）：超过 30 分钟放回队列，不算一次失败
  update feishu_outbox set status = 'queued', last_error = coalesce(last_error, '发送中断，已重新排队')
  where status = 'sending' and updated_at < now() - interval '30 minutes';
  -- 发给个人的：按收件人现在的飞书编号重新定目标，有 union_id 的用 union_id
  update feishu_outbox o set target = coalesce(u.feishu_union_id, u.feishu_open_id)
  from app_user u
  where o.status = 'queued' and o.user_id = u.id and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
    and o.target is distinct from coalesce(u.feishu_union_id, u.feishu_open_id)
    and o.target not in ('group', 'assist') and o.target !~ '^oc_';
  return query
    with t as (
      update feishu_outbox o set attempts = o.attempts + 1, status = 'sending', updated_at = now()
      where o.id in (select q.id from feishu_outbox q where q.status = 'queued' order by q.id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update skip locked)
      returning o.id, o.target, o.payload)
    select * from t order by t.id;
end $$;

create or replace function outbox_done(p_id bigint, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end,
    sent_at = case when p_ok then now() end,
    last_error = case when p_ok then left(p_error, 300) else left(coalesce(p_error, '发送失败'), 300) end,
    updated_at = now()
  where id = p_id and status in ('queued', 'sending');
end $$;

-- 改不成原消息的（0259）：同样要接受 sending
create or replace function outbox_fail(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feishu_outbox set status = 'failed', last_error = left(coalesce(p_reason, '改不成'), 300), updated_at = now()
  where id = p_id and status in ('queued', 'sending');
end $$;

-- 改已发的通知：还在排队的直接改那一条；正在发送或已发出的写一条 edit_of（不覆盖 worker 已读走的 payload，也不重复排队）
create or replace function edit_promotion_notice(p_seq int, p_title text, p_text text, p_btn_text text default null, p_btn_url text default null) returns text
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
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'UPDATE', 'promotion_notice', p.id,
          jsonb_build_object('seq', p.seq, 'title', ti, 'btn_text', bt, 'btn_url', bu, 'outbox_id', o.id, 'outbox_status', o.status,
                             'result', case when o.status = 'queued' then 'queued' else 'edit' end));
  if o.status = 'queued' then
    update feishu_outbox set payload = promotion_payload(p, o.payload->>'at'), updated_at = now() where id = o.id;
    return 'queued';
  end if;
  pl := promotion_payload(p, o.payload->>'at') || jsonb_build_object('edit_of', o.id);
  update feishu_outbox set payload = pl, updated_at = now() where status = 'queued' and payload->>'edit_of' = o.id::text;
  if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
  return 'edit';
end $$;

-- ---------- 三、#225-4 直接发通知也记审计 ----------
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
  values (app_uid(), 'INSERT', 'promotion_notice', p.id,
          jsonb_build_object('seq', p.seq, 'title', ti, 'at_all', coalesce(p_at_all, false), 'direct', true));
  return p.seq;
end $$;

-- ---------- 四、#225-2 群通知记录排序 ----------
create or replace view api.group_notice_log as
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
    and promotion_can_notice(app_uid())
  order by o.id desc;

grant select on api.group_notice_log to app_api;

-- ---------- 五、#225-5 网站渠道 ----------
-- 补提网站新闻的起始日：原先写死在 0283 的三处，这里收成一个常量函数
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
    if p.decided_at < promotion_site_since() then
      raise exception '只补提 %以后通过的宣传', to_char(promotion_site_since() at time zone 'Asia/Shanghai', 'FMMM 月 FMDD 日');
    end if;
    update promotion set channels = promotion_channels(array_to_string(channels || '{website}'::text[], ',')) where id = p.id;
  end if;
  perform promotion_site_apply(p.id, p_site);
end $$;

-- 同日同 slug：worker 按「通过日期（北京时间）+ slug」拼文件名，同一天同一 slug 会互相覆盖，写库时就拒绝
create or replace function promotion_site_apply(p_id uuid, p_site jsonb) returns void language plpgsql security definer set search_path = public as $$
declare s jsonb := coalesce(p_site, '{}'::jsonb); p promotion;
        ti text; ca text; su text; co text; sl text; tx text; te text; se text; xe text; o int; dy date;
begin
  if jsonb_typeof(s) <> 'object' then raise exception '网站新闻的内容格式不对'; end if;
  ti := nullif(btrim(coalesce(s->>'title', '')), '');
        ti text; ca text; su text; co text; sl text; tx text; te text; se text; xe text; o int; dy date; nx text;
  su := nullif(btrim(coalesce(s->>'summary', '')), '');
  co := nullif(btrim(coalesce(s->>'cover', '')), '');
  sl := lower(nullif(btrim(coalesce(s->>'slug', '')), ''));
  tx := nullif(btrim(coalesce(s->>'text', '')), '');
  te := nullif(btrim(coalesce(s->>'title_en', '')), '');
  se := nullif(btrim(coalesce(s->>'summary_en', '')), '');
  xe := nullif(btrim(coalesce(s->>'text_en', '')), '');
  select * into p from promotion where id = p_id;
  if ti is null then raise exception '选了网站，请填新闻标题'; end if;
  if length(ti) > 80 then raise exception '新闻标题不超过 80 字'; end if;
  if ca is null then
    raise exception '选了网站，请选新闻分类：News（新闻）、Award（获奖）、Event（活动）、Talk（报告）、Paper（论文）、Recruitment（招生招聘）';
  end if;
  if su is null then raise exception '选了网站，请写一句话摘要'; end if;
  if length(su) > 300 then raise exception '一句话摘要不超过 300 字'; end if;
  if co is not null and (length(co) > 300 or not (co ~ '^/[A-Za-z0-9._/-]+$' or co ~ '^https://[^[:space:]]+$')) then
    raise exception '封面图须是网站里的图片路径（/ 开头）或 https:// 开头的图片地址';
  end if;
  if sl is not null and (length(sl) > 60 or sl !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception '文件名只用小写英文字母、数字和短横线，不超过 60 个字符';
  end if;
  -- 同一天（按通过日期，北京时间）同一 slug：后面那条的文件名会盖掉前面那条
  -- 同一天（按通过日期，北京时间）同一 slug：后面那条的文件名会盖掉前面那条。
  -- 不直接拒绝，自动在原名后加 -2、-3……直到不冲突；申请人填的标题、摘要都不动，只改文件名。
  -- 同一天（按通过日期，北京时间）同一 slug：后面那条的文件名会盖掉前面那条。
  -- 不直接拒绝，自动在原名后加 -2、-3……直到不冲突；申请人填的标题、摘要都不动，只改文件名。
  -- 注意用自己的临时变量 nx，不复用 se（se 是英文摘要，后面校验长度、写库都要用）。
  if sl is not null then
    dy := (coalesce(p.decided_at, p.created_at) at time zone 'Asia/Shanghai')::date;
    nx := sl;
    o := 1;
    while exists (
      select 1 from promotion x
      where x.id <> p.id and x.site_slug = nx and x.site_state in ('queued', 'pr_open', 'merged')
        and (coalesce(x.decided_at, x.created_at) at time zone 'Asia/Shanghai')::date = dy
    ) loop
      o := o + 1;
      if o > 99 then raise exception '同一天同名文件名的网站新闻超过 99 条，请换一个不同的文件名'; end if;
      nx := sl || '-' || o::text;
      if length(nx) > 60 then raise exception '同一天同名文件名的网站新闻太多，文件名「%」加序号后超过 60 个字符，请换一个短一点的文件名', sl; end if;
    end loop;
    sl := nx;
  end if;
    se := sl;
    o := 1;
    while exists (
      select 1 from promotion x
      where x.id <> p.id and x.site_slug = se and x.site_state in ('queued', 'pr_open', 'merged')
        and (coalesce(x.decided_at, x.created_at) at time zone 'Asia/Shanghai')::date = dy
    ) loop
      o := o + 1;
      if o > 99 then raise exception '同一天同名文件名的网站新闻超过 99 条，请换一个不同的文件名'; end if;
      se := sl || '-' || o::text;
      if length(se) > 60 then raise exception '同一天同名文件名的网站新闻太多，文件名「%」加序号后超过 60 个字符，请换一个短一点的文件名', sl; end if;
    end loop;
    sl := se;
  end if;
  if length(te) > 200 then raise exception '英文标题不超过 200 字'; end if;
  if length(se) > 600 then raise exception '英文摘要不超过 600 字'; end if;
  if coalesce(tx, p.final_text) is null then raise exception '还没有定稿，不能提网站新闻'; end if;
  if promotion_has_contact(concat_ws(E'\n', ti, su, coalesce(tx, p.final_text), te, se, xe)) then
    raise exception '网站新闻里不写手机号、邮箱等联系方式，请先删掉（可以单独给网站正文）';
  end if;
  update promotion set site_title = ti, site_category = ca, site_summary = su, site_cover = co, site_slug = sl, site_text = tx,
    site_title_en = te, site_summary_en = se, site_text_en = xe,
    site_state = 'queued', site_pr_url = null, site_pr_number = null, site_tries = 0, site_tried_at = null, site_error = null, updated_at = now()
  where id = p_id;
end $$;

-- ---------- 六、api.promotion：末尾追加成果字段（原有列不动） ----------
create or replace view api.promotion as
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
         p.achievement_id,
         a.project_id as achievement_project_id, a.title as achievement_title, a.venue as achievement_venue,
         a.year as achievement_year, a.link as achievement_link, a.doi as achievement_doi,
         pj.code as achievement_code, pj.name as achievement_unit,
         (select string_agg(xu.name, '、' order by x.ord) from achievement_author x
          join app_user xu on xu.id = x.user_id where x.achievement_id = a.id) as achievement_authors,
         (p.achievement_id is not null and (can_mark_milestone(a.project_id)
           or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid()))) as achievement_can_post
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  left join achievement a on a.id = p.achievement_id
  left join project pj on pj.id = a.project_id
  left join lateral (select x.status, x.last_error from feishu_outbox x
                     where o.id is not null and x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

grant select on api.promotion to app_api;

-- ---------- 七、权限 ----------
select expose('submit_promotion(text, boolean, text, text, uuid)',
              'resubmit_promotion(int, text, boolean, text, text, uuid)',
              'edit_promotion_notice(int, text, text, text, text)',
              'post_promotion_notice(text, text, text, text, boolean)',
              'queue_promotion_website(int, jsonb)');
revoke all on function promotion_from_check(uuid), promotion_site_apply(uuid, jsonb), promotion_tell_deciders(text) from public;
