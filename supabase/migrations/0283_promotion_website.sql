-- 0283 组内宣传加「网站」渠道（#202）
--   审批人通过时可以选「网站」（website，也认「官网」），与发通知、微信群、小红书并列、可多选。
--   选了网站要补：新闻标题、分类（与网站 news 的 category 一致）、一句话摘要；封面图、文件名、网站正文、英文稿可选。
--   通过后排队（site_state = queued），由 Worker 在网站仓库开分支、新增 content/news/zh|en/<日期>-<slug>.md，向 main 提 PR；
--   不直接推 main。PR 链接记在 site_pr_url，合并后写进 published.website，标为网站已发布。
--   Worker 没设凭证（GITHUB_NEWS_TOKEN / GITHUB_NEWS_REPO）时，排队的改为人工发布（manual），私信审批人发完用 mark_promotion_published 登记链接。
--   提 PR 失败的隔 10 分钟重试，最多 10 次，仍失败的改为 failed，私信审批人。
--   9 月 13 日（网站最后一条新闻）以后已通过的宣传，审批人可以逐条补提网站 PR（queue_promotion_website）；PR 被关掉、失败或转了人工的也用它重提。
--   网站新闻里不写手机号、邮箱等联系方式：含有的拒绝，请审批人删掉（可以单独给网站正文）。

-- ---------- 渠道放开 website ----------
-- 0268 的两个 CHECK 写在列上，名字是自动生成的；按定义找出来删掉再建
do $$
declare r record;
begin
  for r in select conname from pg_constraint
           where conrelid = 'public.promotion'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'xiaohongshu' loop
    execute format('alter table promotion drop constraint %I', r.conname);
  end loop;
end $$;

alter table promotion
  add constraint promotion_want_channels_known check (want_channels <@ array['feishu','wechat','xiaohongshu','website']),
  add constraint promotion_channels_known check (channels <@ array['feishu','wechat','xiaohongshu','website']),
  add column site_title      text check (site_title is null or length(site_title) between 1 and 80),
  add column site_category   text check (site_category is null or site_category in ('News','Award','Event','Talk','Paper','Recruitment')),
  add column site_summary    text check (site_summary is null or length(site_summary) between 1 and 300),
  add column site_cover      text check (site_cover is null or (length(site_cover) <= 300 and (site_cover ~ '^/[A-Za-z0-9._/-]+$' or site_cover ~ '^https://[^[:space:]]+$'))),
  add column site_slug       text check (site_slug is null or (length(site_slug) <= 60 and site_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')),
  add column site_text       text check (site_text is null or length(site_text) <= 16000),      -- 网站正文；不填用定稿
  add column site_title_en   text check (site_title_en is null or length(site_title_en) <= 200),
  add column site_summary_en text check (site_summary_en is null or length(site_summary_en) <= 600),
  add column site_text_en    text check (site_text_en is null or length(site_text_en) <= 16000),
  add column site_state      text check (site_state is null or site_state in ('queued','pr_open','merged','closed','failed','manual')),
  add column site_pr_url     text,
  add column site_pr_number  int,
  add column site_tries      int not null default 0,
  add column site_tried_at   timestamptz,
  add column site_error      text;

create index on promotion (site_state) where site_state in ('queued', 'pr_open');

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
      when 'xiaohongshu' then 'xiaohongshu' when 'xhs' then 'xiaohongshu' when '小红书' then 'xiaohongshu'
      when 'website' then 'website' when 'site' then 'website' when '网站' then 'website' when '官网' then 'website' end;
    if c is null then raise exception '不认识的渠道「%」：只能是发通知（feishu，发到中心全员群）、微信群（wechat）、小红书（xiaohongshu）、网站（website）', x; end if;
    if not c = any(r) then r := r || c; end if;
  end loop;
  return (select coalesce(array_agg(y order by array_position(array['feishu','wechat','xiaohongshu','website'], y)), '{}') from unnest(r) y);
end $$;

create or replace function promotion_channel_label(p text[]) returns text language sql immutable as $$
  select coalesce(string_agg(case c when 'feishu' then '发通知' when 'wechat' then '微信群' when 'website' then '网站' else '小红书' end, '、'
    order by array_position(array['feishu','wechat','xiaohongshu','website'], c)), '未指定') from unnest(coalesce(p, '{}')) c
$$;

create or replace function promotion_brief(p promotion) returns text language sql stable security definer set search_path = public as $$
  select concat_ws(E'\n',
    '申请人：' || coalesce((select name from app_user where id = p.user_id), '—'),
    '要宣传的内容：' || case when length(p.content) > 800 then left(p.content, 800) || '……' else p.content end,
    case when p.has_notice then '已有写好的通知：' || case when length(p.notice) > 1500 then left(p.notice, 1500) || '……' else p.notice end
         else '没有写好的通知：需要起草（save_promotion_draft），或通过时直接给定稿' end,
    '期望渠道：' || promotion_channel_label(p.want_channels),
    format('请给出处理结果：通过并选渠道（发通知 / 微信群 / 小红书 / 网站）、退回修改或拒绝。选网站的请补新闻标题、分类和一句话摘要。申请编号 %s', p.seq))
$$;

-- ---------- 网站新闻的内容 ----------
-- 分类：与网站 news 的 category 一致，也认中文
create function promotion_site_category(p text) returns text language sql immutable as $$
  select case lower(btrim(coalesce(p, '')))
    when 'news' then 'News' when '新闻' then 'News'
    when 'award' then 'Award' when '获奖' then 'Award' when '奖项' then 'Award'
    when 'event' then 'Event' when '活动' then 'Event'
    when 'talk' then 'Talk' when '报告' then 'Talk' when '讲座' then 'Talk'
    when 'paper' then 'Paper' when '论文' then 'Paper'
    when 'recruitment' then 'Recruitment' when '招生' then 'Recruitment' when '招聘' then 'Recruitment' when '招生招聘' then 'Recruitment' end
$$;

-- 有没有手机号、邮箱
create function promotion_has_contact(p text) returns boolean language sql immutable as $$
  select coalesce(p ~ '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
               or p ~ '(^|[^0-9])(\+?86[- ]?)?1[3-9][0-9]{9}([^0-9]|$)', false)
$$;

-- 私信审批人；没有审批人时私信每位中心负责人
create function promotion_tell_deciders(p_text text) returns void language plpgsql security definer set search_path = public as $$
declare a uuid := promotion_approver(); d record;
begin
  if a is not null then perform promotion_dm(a, p_text); return; end if;
  for d in select id from app_user where role = 'director' and active order by created_at loop
    perform promotion_dm(d.id, p_text);
  end loop;
end $$;

-- 检查并记下网站新闻的内容，排队等 Worker 提 PR
create function promotion_site_apply(p_id uuid, p_site jsonb) returns void language plpgsql security definer set search_path = public as $$
declare s jsonb := coalesce(p_site, '{}'::jsonb); p promotion;
        ti text; ca text; su text; co text; sl text; tx text; te text; se text; xe text;
begin
  if jsonb_typeof(s) <> 'object' then raise exception '网站新闻的内容格式不对'; end if;
  ti := nullif(btrim(coalesce(s->>'title', '')), '');
  ca := promotion_site_category(s->>'category');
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
  if length(tx) > 16000 or length(xe) > 16000 then raise exception '网站正文不超过 16000 字'; end if;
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

-- ---------- 审批：通过时选了网站，带上网站新闻的内容（p_site） ----------
drop function decide_promotion(int, text, text, text, text, text, text, text, boolean);
create function decide_promotion(p_seq int, p_decision text, p_channels text default null, p_text text default null, p_note text default null,
  p_title text default null, p_btn_text text default null, p_btn_url text default null, p_at_all boolean default null, p_site jsonb default null) returns text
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
    if cardinality(ch) = 0 then raise exception '通过时请选发布渠道：发通知（中心全员群）、微信群、小红书、网站（可多选）'; end if;
    t := coalesce(nullif(btrim(coalesce(p_text, '')), ''), case when p.has_notice then p.notice else p.draft end);
    if t is null then raise exception '这个申请没有现成通知，请先写好稿子：通过时直接给定稿，或先用 save_promotion_draft 保存'; end if;
    if length(t) > 8000 then raise exception '定稿不超过 8000 字'; end if;
    if 'feishu' = any(ch) then perform promotion_notice_check(ti, bt, bu); else ti := null; bt := null; bu := null; end if;
    select coalesce(array_agg(c), '{}') into manual from unnest(ch) c where c not in ('feishu', 'website');
    update promotion set status = 'approved', channels = ch, final_text = t, published = '{}',
      notice_title = ti, btn_text = bt, btn_url = bu, at_all = ('feishu' = any(ch) and coalesce(p_at_all, false)),
      decided_by = app_uid(), decided_at = now(), note = nt, updated_at = now() where id = p.id returning * into p;
    -- 网站：先检查内容再排队；内容不全整个通过不生效
    if 'website' = any(ch) then perform promotion_site_apply(p.id, p_site); end if;
    select * into p from promotion where id = p.id;
    if 'feishu' = any(ch) then perform promotion_enqueue(p); end if;
    msg := concat_ws('', format('你的组内宣传申请（第 %s 号）已通过，发布渠道：%s。', p.seq, promotion_channel_label(ch)),
      case when 'feishu' = any(ch) then '通知由正则以卡片发到中心全员群。' end,
      case when 'website' = any(ch) then '网站新闻由正则向网站提交，审核合并后发布。' end,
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

-- ---------- 补提、重提网站 PR（逐条） ----------
-- 没选网站的：限 9 月 13 日以后通过的，补上网站渠道；选了网站、PR 被关掉、失败或转了人工的：重新排队
create function queue_promotion_website(p_seq int, p_site jsonb) returns void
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
    if p.decided_at < timestamptz '2026-09-13 00:00:00+08' then raise exception '只补提 9 月 13 日以后通过的宣传'; end if;
    update promotion set channels = promotion_channels(array_to_string(channels || '{website}'::text[], ',')) where id = p.id;
  end if;
  perform promotion_site_apply(p.id, p_site);
end $$;

-- ---------- Worker 用（只给服务端，登录用户调不了） ----------
-- 待提 PR 的：失败的隔 10 分钟再试，最多 10 次
create function promotion_website_todo() returns table (id uuid, seq int, decided_on text, title text, category text, summary text, cover text, slug text,
  body text, title_en text, summary_en text, body_en text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    select p.id, p.seq, to_char(coalesce(p.decided_at, now()) at time zone 'Asia/Shanghai', 'YYYY-MM-DD'), p.site_title, p.site_category, p.site_summary,
           p.site_cover, p.site_slug, coalesce(p.site_text, p.final_text), p.site_title_en, p.site_summary_en, p.site_text_en
    from promotion p
    where p.status = 'approved' and p.site_state = 'queued' and p.site_tries < 10
      and (p.site_tried_at is null or p.site_tried_at < now() - interval '10 minutes')
    order by p.decided_at limit 5;
end $$;

-- 提 PR 的结果：成功记下 PR，私信审批人去审；失败记原因，第 10 次仍失败改为 failed
create function promotion_website_save(p_id uuid, p_pr_number int, p_pr_url text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from promotion where id = p_id for update;
  if not found or p.site_state is distinct from 'queued' then return; end if;
  if p_pr_number is not null then
    update promotion set site_state = 'pr_open', site_pr_number = p_pr_number, site_pr_url = left(p_pr_url, 300), site_error = null,
      site_tries = site_tries + 1, site_tried_at = now(), updated_at = now() where id = p.id;
    perform promotion_tell_deciders(format('组内宣传第 %s 号的网站新闻已提交 PR：%s 。请在 GitHub 上审核，合并后即发布到网站。', p.seq, p_pr_url));
  else
    update promotion set site_tries = site_tries + 1, site_tried_at = now(), site_error = left(coalesce(p_error, '原因不明'), 300),
      site_state = case when site_tries + 1 >= 10 then 'failed' else 'queued' end, updated_at = now()
    where id = p.id returning * into p;
    if p.site_state = 'failed' then
      perform promotion_tell_deciders(format('组内宣传第 %s 号的网站新闻提交 PR 连续失败（%s）。请人工发布后在「组内宣传」里登记链接，或稍后重新提交。', p.seq, p.site_error));
    end if;
  end if;
end $$;

-- 没设凭证：排队的改为人工发布，私信审批人。返回改了几条
create function promotion_website_fallback(p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare p promotion; k int := 0; why text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), '没有设置网站仓库的凭证');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for p in select * from promotion where status = 'approved' and site_state = 'queued' order by decided_at for update loop
    update promotion set site_state = 'manual', site_error = left(why, 300), updated_at = now() where id = p.id;
    perform promotion_tell_deciders(format('组内宣传第 %s 号选了网站，但%s，已改为人工发布：请把新闻发到网站后，在「组内宣传」里登记链接。', p.seq, why));
    k := k + 1;
  end loop;
  return k;
end $$;

-- 已开 PR、等合并的：每轮查一遍（最久没查的先查）
create function promotion_website_open() returns table (id uuid, seq int, pr_number int)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select p.id, p.seq, p.site_pr_number from promotion p
    where p.status = 'approved' and p.site_state = 'pr_open' and p.site_pr_number is not null
    order by p.site_tried_at nulls first limit 20;
end $$;

-- PR 的状态：open 还开着；merged 已合并，标为网站已发布；closed 没合并就关了
create function promotion_website_pr(p_id uuid, p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare p promotion;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from promotion where id = p_id for update;
  if not found or p.site_state is distinct from 'pr_open' then return; end if;
  if p_state = 'merged' then
    update promotion set site_state = 'merged', site_error = null, updated_at = now(),
      published = published || jsonb_build_object('website', jsonb_build_object('at', now(), 'url', p.site_pr_url, 'pr', p.site_pr_number, 'auto', true))
    where id = p.id;
    perform promotion_dm(p.user_id, format('你的组内宣传（第 %s 号）已合并到网站，网站更新后即可看到。', p.seq));
  elsif p_state = 'closed' then
    update promotion set site_state = 'closed', site_error = '网站 PR 没有合并就关闭了', updated_at = now() where id = p.id;
    perform promotion_tell_deciders(format('组内宣传第 %s 号的网站 PR 没有合并就关闭了（%s）。需要的话在「组内宣传」里重新提交，或人工发布后登记链接。', p.seq, p.site_pr_url));
  else
    update promotion set site_tried_at = now() where id = p.id;
  end if;
end $$;

-- ---------- 读 ----------
-- 在原有列后面追加网站新闻的内容和进度；网站只在转人工、失败或 PR 被关时算「待人工发布」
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
                   else p.decided_at >= timestamptz '2026-09-13 00:00:00+08' end) as site_can_queue
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  left join lateral (select x.status, x.last_error from feishu_outbox x
                     where o.id is not null and x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

grant select on api.promotion to app_api;

select expose('decide_promotion(int, text, text, text, text, text, text, text, boolean, jsonb)',
              'queue_promotion_website(int, jsonb)');
revoke all on function promotion_site_apply(uuid, jsonb), promotion_tell_deciders(text) from public;
