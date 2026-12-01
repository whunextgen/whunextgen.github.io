-- 0270 新论文通知（曲保杰 2026-12-01）
--   成员在正则登记自己论文的 Hugging Face 论文页（huggingface.co/papers/<arXiv 编号>）；只给 arXiv 链接的自动换成论文页。
--   登记只记下来（checking），由 worker 定时去 Hugging Face 查这一篇的论文页（库函数不能联网）：
--     有页面：开任务、经 feishu_outbox 往中心全员群发一张卡片（paper_post_page）；
--     没有页面：记为等论文页（awaiting_page），私信作者先去 Hugging Face 认领论文、提交到 Daily Papers；
--               登记先存着，30 天内每小时复查这一篇，作者也可以在正则点「重新检查」。不扫描 Daily Papers 列表。
--   卡片：标题「支持 · 论文题目」，字段作者、一句话摘要、截止时间；
--         两个按钮：「我已支持」走正则的深链（#/paper-post/<号>/support），点一下即完成、当场记名义币，不用写任何内容；
--                 「去支持」直接打开 Hugging Face 论文页，成员自己在那边点支持。
--   任务：每篇一个，全中心成员可做；期限默认 7 天、币额默认 2 名义币（paper_post_setting，中心负责人可改），
--         登记时和截止前只有中心负责人能改这一篇的币额和期限。每人每篇只计一次，作者本人不计。
--         支持即完成，coin_task_give(..., 'paper_support', ...) 记入名义币（coin_ledger.kind = 'task'），规则同其他任务。
--   截止：worker 到点截止，原卡片原地改成「已截止，共 N 人支持」，不另发一条。
--   成员自己在 Hugging Face 上支持，正则不收集 token、不替人点赞。
--   核对（选填）：成员可在「论文支持」页填自己的 Hugging Face 用户名；截止时 worker 读一次论文页的公开点赞名单，
--         名单上没有的记「未核对到」，截止后私信中心负责人看一眼——只作提示，不自动扣币。

create table paper_post_setting (
  id         boolean primary key default true check (id),
  amount     numeric(10,2) not null default 2 check (amount > 0 and amount <= 100),
  days       int not null default 7 check (days between 1 and 60),
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);
insert into paper_post_setting default values;

insert into coin_task_rule (code, label, amount, quarter_cap, sort)
values ('paper_support', '新论文支持', 2, null, 71)
on conflict (code) do nothing;

create table paper_post (
  id              uuid primary key default gen_random_uuid(),
  seq             int generated always as identity unique,
  user_id         uuid not null references app_user(id),          -- 登记人，即作者；作者本人不计
  hf_id           text not null check (hf_id ~ '^[0-9]{4}\.[0-9]{4,5}$'),
  brief           text check (brief is null or length(brief) <= 200),   -- 作者自己写的一句话摘要（可不写）
  title           text check (title is null or length(title) <= 300),
  summary         text check (summary is null or length(summary) <= 200),
  authors         text check (authors is null or length(authors) <= 300),
  status          text not null default 'checking' check (status in ('checking','awaiting_page','open','closed','withdrawn')),
  amount          numeric(10,2) not null check (amount > 0 and amount <= 100),
  days            int not null check (days between 1 and 60),
  deadline        timestamptz,
  outbox_id       bigint,
  page_checked_at timestamptz,
  opened_at       timestamptz,
  closed_at       timestamptz,
  closed_count    int,
  closed_unmatched int,                                          -- 截止核对时不在公开点赞名单上的人数（只提示，不扣币）
  verified_at     timestamptz,                                   -- 截止时核对过名单的时间；没读到名单为空
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index paper_post_hf_live on paper_post (hf_id) where status <> 'withdrawn';
create index on paper_post (status, deadline);

-- 支持记录：每人每篇一次，只记谁在哪一篇上点了「我已支持」，不存任何正文。amount 是实发名义币（到季度上限或不在册的记 0）
create table paper_support (
  id            uuid primary key default gen_random_uuid(),
  paper_post_id uuid not null references paper_post(id),
  user_id       uuid not null references app_user(id),
  amount        numeric(10,2) not null default 0,
  verify_result text check (verify_result in ('matched', 'unmatched')),   -- 截止时按公开点赞名单核对一次；unmatched 即「未核对到」
  created_at    timestamptz not null default now(),
  unique (paper_post_id, user_id)
);
-- 成员自己的 Hugging Face 用户名（选填）：只用于截止时按公开点赞名单核对一次，不换 token、不替人点赞
alter table app_user add column if not exists hf_user text
  check (hf_user is null or hf_user ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$');
select seal('paper_post_setting', 'paper_post', 'paper_support');
-- paper_post_setting 的 id 是布尔，不挂 trg_audit，改设置时在函数里记审计（同 0268）
create trigger audit after insert or update or delete on paper_post for each row execute function trg_audit();
create trigger audit after insert or update or delete on paper_support for each row execute function trg_audit();

-- ---------- 小工具 ----------
-- 认 Hugging Face 论文页、arXiv 摘要页 / PDF / HTML 链接、arXiv 编号（可带版本号），返回不带版本号的编号；认不出返回空
create function paper_post_parse(p text) returns text language plpgsql immutable as $$
declare s text := btrim(coalesce(p, '')); m text[];
begin
  m := regexp_match(s, '^(?:https?://)?(?:www\.)?huggingface\.co/papers/([0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?/?(?:[?#].*)?$', 'i');
  if m is null then
    m := regexp_match(s, '^(?:https?://)?(?:www\.|export\.)?arxiv\.org/(?:abs|pdf|html)/([0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?(?:\.pdf)?/?(?:[?#].*)?$', 'i');
  end if;
  if m is null then m := regexp_match(s, '^(?:arxiv:)?([0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?$', 'i'); end if;
  return m[1];
end $$;

create function paper_post_url(p_hf_id text) returns text language sql immutable as $$
  select 'https://huggingface.co/papers/' || p_hf_id
$$;

-- 一句话摘要：取摘要的第一句，超过 120 字截断
create function paper_post_brief(p text) returns text language plpgsql immutable as $$
declare s text := btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')); f text;
begin
  if s = '' then return null; end if;
  f := coalesce(substring(s from '^(.*?[.!?。！？])(?:\s|$)'), s);
  return case when length(f) > 120 then left(f, 119) || '…' else f end;
end $$;

create function paper_post_status_label(p text) returns text language sql immutable as $$
  select case p when 'checking' then '正在查论文页' when 'awaiting_page' then '等 Hugging Face 论文页' when 'open' then '进行中'
                when 'closed' then '已截止' when 'withdrawn' then '已撤回' else p end
$$;

create function paper_post_dm(p_user uuid, p_text text) returns void language plpgsql security definer set search_path = public as $$
declare oid text;
begin
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = p_user and active;
  if oid is null then return; end if;
  insert into feishu_outbox (target, payload, user_id)
  values (oid, jsonb_build_object('text', left(p_text, 3000), 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), p_user);
end $$;

-- 卡片：进行中两个按钮——「我已支持」是站内深链（排第一，作主按钮，点一下即完成记币），
-- 「去支持」直接开 Hugging Face 论文页（排第二，作次要按钮）；截止后同一张卡片只留「去支持」，加一行「已截止，共 N 人支持」
create function paper_post_card(p paper_post) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t text := '支持 · ' || coalesce(p.title, 'arXiv ' || p.hf_id);
        au text := coalesce(p.authors, (select name from app_user where id = p.user_id), '');
        go jsonb := jsonb_build_object('text', '去支持', 'url', paper_post_url(p.hf_id));
begin
  if length(t) > 40 then t := left(t, 39) || '…'; end if;
  if p.status = 'closed' then
    return jsonb_build_object('title', t, 'tone', 'fyi', 'tag', '已截止',
      'fields', jsonb_build_array(jsonb_build_array('作者', au), jsonb_build_array('一句话摘要', coalesce(p.summary, '')),
        jsonb_build_array('截止时间', bj_at(p.deadline)), jsonb_build_array('结果', format('已截止，共 %s 人支持', coalesce(p.closed_count, 0)))),
      'buttons', jsonb_build_array(go));
  end if;
  return jsonb_build_object('title', t, 'tone', 'todo', 'tag', '支持',
    'fields', jsonb_build_array(jsonb_build_array('作者', au), jsonb_build_array('一句话摘要', coalesce(p.summary, '')),
      jsonb_build_array('截止时间', bj_at(p.deadline))),
    'buttons', jsonb_build_array(jsonb_build_object('text', '我已支持', 'url', '#/paper-post/' || p.seq || '/support'), go));
end $$;

-- 文字版（卡片发不出时用）
create function paper_post_text(p paper_post) returns text language sql stable security definer set search_path = public as $$
  select case when p.status = 'closed' then
    concat_ws(E'\n', format('支持 · %s', coalesce(p.title, 'arXiv ' || p.hf_id)), format('已截止，共 %s 人支持', coalesce(p.closed_count, 0)),
      '去支持：' || paper_post_url(p.hf_id))
  else concat_ws(E'\n', format('支持 · %s', coalesce(p.title, 'arXiv ' || p.hf_id)),
    '作者：' || coalesce(p.authors, (select name from app_user where id = p.user_id)),
    '一句话摘要：' || p.summary,
    '截止时间：' || bj_at(p.deadline),
    '去支持：' || paper_post_url(p.hf_id),
    format('点「我已支持」记 %s 名义币，不用写内容；每人每篇一次，作者本人不计', trim_scale(p.amount)))
  end
$$;

-- 发出的卡片原地改（同 0259）：还没发出去的直接换内容；已发的排一条 edit_of，同一条还没改的换成最新内容
create function paper_post_edit_card(p paper_post) returns void language plpgsql security definer set search_path = public as $$
declare o feishu_outbox; c jsonb := session_card_clean(paper_post_card(p)); t text := paper_post_text(p); pl jsonb;
begin
  if p.outbox_id is null then return; end if;
  select * into o from feishu_outbox where id = p.outbox_id;
  if not found then return; end if;
  if o.status = 'queued' then
    update feishu_outbox set payload = payload || jsonb_build_object('text', t, 'card', c) where id = o.id;
    return;
  end if;
  if o.status <> 'sent' then return; end if;
  pl := jsonb_strip_nulls(jsonb_build_object('edit_of', o.id, 'text', t, 'card', c, 'url', o.payload->'url', 'btn', o.payload->'btn',
    'ref', o.payload->'ref', 'by', '正则', 'at', o.payload->>'at'));
  update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = o.id::text;
  if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
end $$;

-- ---------- 成员 ----------
-- 登记：p_amount、p_days 只有中心负责人能给；不给用默认值。返回登记编号
create function register_paper_post(p_url text, p_brief text default null, p_amount numeric default null, p_days int default null) returns int
language plpgsql security definer set search_path = public as $$
declare hid text := paper_post_parse(p_url); b text := nullif(btrim(regexp_replace(coalesce(p_brief, ''), '\s+', ' ', 'g')), '');
        s paper_post_setting; n int; old int;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if (p_amount is not null or p_days is not null) and app_role() is distinct from 'director' then
    raise exception '币额和期限由中心负责人改' using errcode = '42501';
  end if;
  if hid is null then raise exception '请填 Hugging Face 论文页链接（huggingface.co/papers/<arXiv 编号>）或 arXiv 链接'; end if;
  if p_amount is not null and (p_amount <= 0 or p_amount > 100) then raise exception '币额须大于 0、不超过 100'; end if;
  if p_days is not null and (p_days < 1 or p_days > 60) then raise exception '期限须在 1 到 60 天之间'; end if;
  if length(b) > 200 then raise exception '一句话摘要不超过 200 字'; end if;
  select seq into old from paper_post where hf_id = hid and status <> 'withdrawn';
  if found then raise exception '这篇论文已经登记过了（第 % 号）', old; end if;
  if (select count(*) from paper_post where user_id = app_uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception '一小时内登记太多了，请稍后再试';
  end if;
  select * into s from paper_post_setting;
  insert into paper_post (user_id, hf_id, brief, amount, days)
  values (app_uid(), hid, b, coalesce(round(p_amount, 2), s.amount), coalesce(p_days, s.days))
  returning seq into n;
  return n;
end $$;

-- 论文页还没出来的，作者（或中心负责人）认领、提交以后可以让正则马上再查一次
create function recheck_paper_post(p_seq int) returns void language plpgsql security definer set search_path = public as $$
declare p paper_post;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from paper_post where seq = p_seq for update;
  if not found or (p.user_id <> app_uid() and app_role() is distinct from 'director') then raise exception '没有这个登记，或不是你登记的'; end if;
  if p.status <> 'awaiting_page' then raise exception '这篇论文现在是%，不用重新检查', paper_post_status_label(p.status); end if;
  update paper_post set status = 'checking', updated_at = now() where id = p.id;
end $$;

-- 还没发卡片的登记可以撤回
create function withdraw_paper_post(p_seq int) returns void language plpgsql security definer set search_path = public as $$
declare p paper_post;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from paper_post where seq = p_seq for update;
  if not found or (p.user_id <> app_uid() and app_role() is distinct from 'director') then raise exception '没有这个登记，或不是你登记的'; end if;
  if p.status not in ('checking', 'awaiting_page') then raise exception '%的登记不能撤回', paper_post_status_label(p.status); end if;
  update paper_post set status = 'withdrawn', updated_at = now() where id = p.id;
end $$;

-- 点「我已支持」：点一下即完成，当场记名义币，返回 {url, amount, already}；不用写任何内容。
-- 已截止、作者本人报错；已经支持过的再点不报错，返回 already=true、amount=0，不重复记币。
create function support_paper_post(p_seq int) returns jsonb language plpgsql security definer set search_path = public as $$
declare p paper_post; amt numeric; u text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from paper_post where seq = p_seq for update;
  if not found or p.status = 'withdrawn' then raise exception '没有这篇论文，可能已撤回'; end if;
  if p.status in ('checking', 'awaiting_page') then raise exception '这篇论文的卡片还没发出来，等论文页出来再支持'; end if;
  if p.status <> 'open' or p.deadline <= app_now() then raise exception '第 % 号已截止，不能再支持', p.seq; end if;
  if p.user_id = app_uid() then raise exception '第 % 号是你登记的论文，作者本人不计币', p.seq; end if;
  u := paper_post_url(p.hf_id);
  if exists (select 1 from paper_support x where x.paper_post_id = p.id and x.user_id = app_uid()) then
    return jsonb_build_object('url', u, 'amount', 0, 'already', true);
  end if;
  amt := coin_task_give(app_uid(), 'paper_support', p.id::text, p.amount, format('支持新论文第 %s 号：%s', p.seq, left(coalesce(p.title, p.hf_id), 80)));
  insert into paper_support (paper_post_id, user_id, amount) values (p.id, app_uid(), coalesce(amt, 0));
  return jsonb_build_object('url', u, 'amount', coalesce(amt, 0), 'already', false);
end $$;

-- 填 / 改自己的 Hugging Face 用户名（选填，留空即清除）。只做截止时的公开名单核对，不换 token、不替人点赞
create function set_hf_account(p_hf text) returns text language plpgsql security definer set search_path = public as $$
declare s text := nullif(btrim(coalesce(p_hf, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if s is not null and s !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$' then
    raise exception 'Hugging Face 用户名只能用字母、数字、下划线、点、连字符，最长 64 个字符';
  end if;
  update app_user set hf_user = s where id = app_uid();
  return s;
end $$;

-- ---------- 中心负责人 ----------
create function set_paper_post_setting(p_amount numeric, p_days int) returns void language plpgsql security definer set search_path = public as $$
declare o paper_post_setting;
begin
  if app_role() is distinct from 'director' then raise exception '币额和期限由中心负责人改' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100 then raise exception '币额须大于 0、不超过 100'; end if;
  if p_days is null or p_days < 1 or p_days > 60 then raise exception '期限须在 1 到 60 天之间'; end if;
  select * into o from paper_post_setting;
  update paper_post_setting set amount = round(p_amount, 2), days = p_days, updated_by = app_uid(), updated_at = now();
  insert into audit_log (actor, action, entity, detail)
  values (app_uid(), 'UPDATE', 'paper_post_setting', jsonb_build_object('old', jsonb_build_object('amount', o.amount, 'days', o.days),
    'new', jsonb_build_object('amount', round(p_amount, 2), 'days', p_days)));
end $$;

-- 改某一篇的币额、期限（截止前）；进行中的，截止时间从发卡片时起算，原卡片跟着改
create function set_paper_post_terms(p_seq int, p_amount numeric default null, p_days int default null) returns void
language plpgsql security definer set search_path = public as $$
declare p paper_post;
begin
  if app_role() is distinct from 'director' then raise exception '币额和期限由中心负责人改' using errcode = '42501'; end if;
  if p_amount is not null and (p_amount <= 0 or p_amount > 100) then raise exception '币额须大于 0、不超过 100'; end if;
  if p_days is not null and (p_days < 1 or p_days > 60) then raise exception '期限须在 1 到 60 天之间'; end if;
  select * into p from paper_post where seq = p_seq for update;
  if not found then raise exception '没有这篇新论文'; end if;
  if p.status in ('closed', 'withdrawn') or (p.status = 'open' and p.deadline <= app_now()) then
    raise exception '这篇新论文已截止，不能再改';
  end if;
  if p.status = 'open' and p_days is not null and p.opened_at + make_interval(days => p_days) <= app_now() then
    raise exception '改成 % 天就已经过了截止时间', p_days;
  end if;
  update paper_post set amount = coalesce(round(p_amount, 2), amount), days = coalesce(p_days, days),
    deadline = case when status = 'open' then opened_at + make_interval(days => coalesce(p_days, days)) end, updated_at = now()
  where id = p.id returning * into p;
  if p.status = 'open' then perform paper_post_edit_card(p); end if;
end $$;

-- ---------- worker 定时调用（只能由系统执行） ----------
-- 待办：新登记和点了重新检查的查论文页；等论文页的 30 天内每小时查一次；到期的截止
create function paper_post_todo() returns table (id uuid, hf_id text, job text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    (select p.id, p.hf_id, 'page'::text from paper_post p
     where p.status = 'checking'
        or (p.status = 'awaiting_page' and p.created_at > now() - interval '30 days'
            and (p.page_checked_at is null or p.page_checked_at < now() - interval '1 hour'))
     order by p.seq limit 20)
    union all
    (select p.id, p.hf_id, 'close'::text from paper_post p where p.status = 'open' and p.deadline <= app_now() order by p.deadline limit 20);
end $$;

-- 查完论文页：有页面就开任务、发卡片；没有就等，第一次私信作者。返回 open / awaiting / 空（不用处理）
create function paper_post_page(p_id uuid, p_found boolean, p_title text default null, p_summary text default null, p_authors text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p paper_post; t text := nullif(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), '');
        a text := nullif(btrim(regexp_replace(coalesce(p_authors, ''), '\s+', ' ', 'g')), ''); oid bigint;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from paper_post where id = p_id for update;
  if not found or p.status not in ('checking', 'awaiting_page') then return null; end if;
  if not coalesce(p_found, false) then
    update paper_post set status = 'awaiting_page', page_checked_at = now(), updated_at = now() where id = p.id;
    if p.page_checked_at is null then
      perform paper_post_dm(p.user_id, format(E'你登记的论文（arXiv %s，第 %s 号）在 Hugging Face 上还没有论文页，新论文卡片先不发。\n'
        '请先在 Hugging Face 上认领这篇论文、提交到 Daily Papers（https://huggingface.co/papers）。'
        '登记已经存着，论文页出现后正则会发卡片；提交好了也可以在正则「新论文」里点「重新检查」。', p.hf_id, p.seq));
    end if;
    return 'awaiting';
  end if;
  update paper_post set status = 'open', page_checked_at = now(), opened_at = app_now(), deadline = app_now() + make_interval(days => p.days),
    title = left(t, 300), authors = case when length(a) > 300 then left(a, 299) || '…' else a end,
    summary = coalesce(p.brief, paper_post_brief(p_summary)), updated_at = now()
  where id = p.id returning * into p;
  insert into feishu_outbox (target, payload)
  values ('group', jsonb_strip_nulls(jsonb_build_object('text', paper_post_text(p), 'url', '#/paper-post/' || p.seq || '/support', 'btn', '我已支持',
    'card', session_card_clean(paper_post_card(p)), 'ref', jsonb_build_object('paper_post', p.id),
    'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))))
  returning id into oid;
  update paper_post set outbox_id = oid where id = p.id;
  return 'open';
end $$;

-- 截止：原卡片改成截止状态。p_upvoters 是 worker 读到的公开点赞名单（读不到、或名单为空就给 null，不核对）。
-- 核对只做一次：填了 Hugging Face 用户名、名单上有的记 matched，名单上没有的记 unmatched（「未核对到」）；
-- 结果只私信中心负责人看一眼，不自动扣币、不在群里点名。返回支持人数
create function paper_post_close(p_id uuid, p_upvoters jsonb default null) returns int language plpgsql security definer set search_path = public as $$
declare p paper_post; n int; m int; names text[]; who text; d uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into p from paper_post where id = p_id for update;
  if not found or p.status <> 'open' or p.deadline > app_now() then return null; end if;
  if p_upvoters is not null and jsonb_typeof(p_upvoters) = 'array' and jsonb_array_length(p_upvoters) > 0 then
    names := array(select lower(btrim(x)) from jsonb_array_elements_text(p_upvoters) x where btrim(x) <> '');
    update paper_support s
      set verify_result = case when lower(btrim(u.hf_user)) = any(names) then 'matched' else 'unmatched' end
      from app_user u
      where u.id = s.user_id and s.paper_post_id = p.id and nullif(btrim(u.hf_user), '') is not null;
  end if;
  select count(*) into n from paper_support where paper_post_id = p.id;
  select count(*) into m from paper_support where paper_post_id = p.id and verify_result = 'unmatched';
  update paper_post set status = 'closed', closed_at = now(), closed_count = n, closed_unmatched = m,
    verified_at = case when names is null then null else now() end, updated_at = now()
  where id = p.id returning * into p;
  perform paper_post_edit_card(p);
  if m > 0 then
    select string_agg(format('%s（Hugging Face：%s）', u.name, u.hf_user), '、') into who
      from paper_support s join app_user u on u.id = s.user_id
      where s.paper_post_id = p.id and s.verify_result = 'unmatched';
    for d in select id from app_user where role = 'director' and active loop
      perform paper_post_dm(d, format('第 %s 号「%s」已截止，共 %s 人支持。按 Hugging Face 公开点赞名单核对，有 %s 人对不上：%s。'
        '只作提示，没有扣币，请你看一下。', p.seq, left(coalesce(p.title, p.hf_id), 60), n, m, who));
    end loop;
  end if;
  return n;
end $$;

-- ---------- 读 ----------
create view api.paper_post as
  select p.id, p.seq, p.hf_id, paper_post_url(p.hf_id) as url, p.title, p.summary, p.brief, p.authors, p.status,
         paper_post_status_label(p.status) as status_label, p.amount, p.days, p.deadline, p.opened_at, p.closed_at, p.closed_count,
         p.closed_unmatched, p.verified_at,
         p.created_at, u.name as user_name, (p.user_id = app_uid()) as mine,
         (select count(*) from paper_support x where x.paper_post_id = p.id)::int as support_count,
         exists (select 1 from paper_support x where x.paper_post_id = p.id and x.user_id = app_uid()) as i_supported,
         (p.status = 'open' and p.deadline > app_now() and p.user_id <> app_uid()
           and not exists (select 1 from paper_support x where x.paper_post_id = p.id and x.user_id = app_uid())) as can_support,
         (app_role() = 'director') as can_edit,
         o.status as feishu_state, o.last_error as feishu_error
  from paper_post p join app_user u on u.id = p.user_id left join feishu_outbox o on o.id = p.outbox_id
  where app_uid() is not null and (p.status <> 'withdrawn' or p.user_id = app_uid() or app_role() = 'director');

-- 支持记录：本人看自己的，作者看自己论文的，中心负责人看全部
create view api.paper_support as
  select d.id, d.paper_post_id, p.seq, p.title, p.hf_id, d.user_id, u.name as user_name, d.amount, u.hf_user, d.verify_result, d.created_at
  from paper_support d join paper_post p on p.id = d.paper_post_id join app_user u on u.id = d.user_id
  where app_uid() is not null and (d.user_id = app_uid() or p.user_id = app_uid() or app_role() = 'director');

create view api.paper_post_setting as
  select s.amount, s.days, b.name as updated_by_name, s.updated_at
  from paper_post_setting s left join app_user b on b.id = s.updated_by
  where app_uid() is not null;

create view api.hf_account as
  select u.id as user_id, coalesce(u.hf_user, '') as hf_user
  from app_user u where u.id = app_uid();

grant select on api.paper_post, api.paper_support, api.paper_post_setting, api.hf_account to app_api;

select expose('register_paper_post(text, text, numeric, int)', 'recheck_paper_post(int)', 'withdraw_paper_post(int)',
              'support_paper_post(int)', 'set_hf_account(text)', 'set_paper_post_setting(numeric, int)', 'set_paper_post_terms(int, numeric, int)',
              'paper_post_todo()', 'paper_post_page(uuid, boolean, text, text, text)', 'paper_post_close(uuid, jsonb)');
revoke all on function paper_post_dm(uuid, text), paper_post_card(paper_post), paper_post_text(paper_post), paper_post_edit_card(paper_post),
                       paper_post_brief(text), paper_post_parse(text) from public;
-- 视图里要调这两个小工具
grant execute on function paper_post_url(text), paper_post_status_label(text) to app_api;
