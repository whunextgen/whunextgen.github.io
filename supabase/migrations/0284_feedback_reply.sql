-- 0284 反馈的回复（2026-12-02）
--   一、在正则里回复反馈：反馈的负责人（按页面分派，见 0184）和中心负责人在「反馈」页写回复，选「回复并关闭」或「仅回复」。
--       回复先存在中台，定时任务以正则的身份发到 GitHub 议题下（评论末尾只写角色，不写姓名），要关闭的再关闭议题；
--       没发出去的隔一会儿再试（5、10、20 分钟……最长隔 1 小时），试满 8 次记为未发出，私信告诉回复人。
--   二、反馈有了回复或被关闭，私信提交人：GitHub 上直接写的评论、关闭经 webhook 进来；正则发出的回复在发出后由正则自己通知。
--       同一条评论只通知一次（按评论编号记下），同一次关闭只通知一次（按议题编号和关闭时间记下）；
--       回复并关闭、或者几分钟内先后来的评论和关闭，并成一张卡片。「认领」开头的评论是认领流程，不通知提交人。
--   三、私信卡片末尾一行小字「本卡片不接收回复」在 Worker 的卡片里加，不在这里。

create table feedback_reply (
  id           uuid primary key default gen_random_uuid(),
  feedback_id  uuid not null references feedback(id),
  body         text not null check (length(btrim(body)) between 1 and 4000),
  close        boolean not null default false,
  author_id    uuid not null references app_user(id),
  author_role  text not null check (author_role in ('owner', 'director')),
  status       text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  tries        int not null default 0,
  tried_at     timestamptz,
  last_error   text,
  comment_id   bigint,
  comment_url  text check (comment_url is null or comment_url ~ '^https://github\.com/'),
  closed_at    timestamptz,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
create index feedback_reply_feedback on feedback_reply (feedback_id);
select seal('feedback_reply');

-- 已经通知过提交人的评论和关闭：comment:<评论编号>、close:<议题编号>:<关闭时间（秒）>
create table feedback_answer_seen (
  key          text primary key check (length(key) between 1 and 80),
  feedback_id  uuid not null references feedback(id),
  at           timestamptz not null default now()
);
select seal('feedback_answer_seen');

-- 反馈的负责人（账号）：与 feedback_owner() 同样按页面第一段查分工表，停用的改兜底人；不在表里的页面没有负责人
create function feedback_owner_id(p_page text) returns uuid language sql stable security definer set search_path = public as $$
  select r.owner_id from feedback_route r join app_user u on u.id = r.owner_id and u.active
  where r.page = split_part(regexp_replace(coalesce(p_page, ''), '^#?/+', ''), '/', 1) and r.page <> '*'
  union all
  select r.owner_id from feedback_route r join app_user u on u.id = r.owner_id and u.active
  where r.page = '*' and exists (select 1 from feedback_route x where x.page = split_part(regexp_replace(coalesce(p_page, ''), '^#?/+', ''), '/', 1) and x.page <> '*')
  limit 1
$$;

-- 当前登录的人回复这条反馈时的身份：负责人优先，其次中心负责人；都不是的为 null
create function feedback_reply_role(p_feedback uuid) returns text language sql stable security definer set search_path = public as $$
  select case when app_uid() is null then null
              when feedback_owner_id(f.page) = app_uid() then 'owner'
              when app_role() = 'director' then 'director' end
  from feedback f where f.id = p_feedback
$$;

create function submit_feedback_reply(p_feedback uuid, p_body text, p_close boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); r text; f feedback; i uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback;
  if not found then raise exception '没有这条反馈'; end if;
  r := feedback_reply_role(p_feedback);
  if r is null then raise exception '只有这条反馈的负责人和中心负责人可以回复' using errcode = '42501'; end if;
  if b = '' then raise exception '请写下回复内容'; end if;
  if length(b) > 4000 then raise exception '回复不超过 4000 字'; end if;
  if exists (select 1 from feedback_reply where feedback_id = p_feedback and author_id = app_uid() and body = b and created_at > now() - interval '10 minutes')
    then raise exception '刚刚提交过同样的回复'; end if;
  if (select count(*) from feedback_reply where author_id = app_uid() and created_at > now() - interval '1 hour') >= 60
    then raise exception '一小时内回复太多了，请稍后再试'; end if;
  insert into feedback_reply (feedback_id, body, close, author_id, author_role)
  values (p_feedback, b, coalesce(p_close, false), app_uid(), r) returning id into i;
  return i;
end $$;
select expose('submit_feedback_reply(uuid, text, boolean)');

-- 私信卡片的正文
create function feedback_answer_text(p_seq int, p_body text, p_reply text, p_reason text) returns text language sql immutable as $$
  select format('你提的反馈 #%s（%s）', p_seq,
           case when length(t) > 30 then left(t, 30) || '…' else t end)
      || case when p_reason is not null and p_reply is not null then case when p_reason = 'not_planned' then '不予处理' else '已处理' end || '，回复：' || r
              when p_reply is not null then '有新回复：' || r
              else case when p_reason = 'not_planned' then '不予处理' else '已处理' end end
  from (select btrim(split_part(btrim(replace(coalesce(p_body, ''), E'\r', '')), E'\n', 1)) t,
               case when length(x) > 120 then left(x, 120) || '……' else x end r
        from (select btrim(regexp_replace(coalesce(p_reply, ''), '\s+', ' ', 'g')) x) y) z
$$;

-- 通知提交人：有新的评论（p_comment）或新的关闭（p_closed_at）就私信一张卡片。记过的不再通知；
--   同一条反馈还没发出的这类卡片（几分钟内先后来的评论和关闭）并成一张
create function feedback_answer_dm(p_feedback uuid, p_comment bigint, p_comment_url text, p_reply text, p_closed_at timestamptz, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
declare f feedback; new_c boolean := false; new_x boolean := false; oid text; qid bigint; qp jsonb := '{}'::jsonb; reply text; reason text; u text;
begin
  select * into f from feedback where id = p_feedback;
  if not found or f.issue_number is null then return false; end if;
  if p_comment is not null then
    insert into feedback_answer_seen (key, feedback_id) values ('comment:' || p_comment, f.id) on conflict do nothing;
    new_c := found;
  end if;
  if p_closed_at is not null then
    insert into feedback_answer_seen (key, feedback_id) values (format('close:%s:%s', f.issue_number, floor(extract(epoch from p_closed_at))::bigint), f.id) on conflict do nothing;
    new_x := found;
  end if;
  if not (new_c or new_x) then return false; end if;
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = f.user_id and active;
  if oid is null then return false; end if;
  select o.id, o.payload into qid, qp from feishu_outbox o
  where o.user_id = f.user_id and o.status = 'queued' and o.payload->>'merge' = 'feedback-answer' and o.payload->>'seq' = f.seq::text
  order by o.id desc limit 1 for update;
  qp := coalesce(qp, '{}'::jsonb);
  reply := case when new_c then nullif(btrim(coalesce(p_reply, '')), '') else qp->>'reply' end;
  if new_c and reply is null then reply := '（见议题）'; end if;
  reason := case when new_x then coalesce(nullif(p_reason, ''), 'completed') else qp->>'reason' end;
  u := case when new_c and p_comment_url ~ '^https://github\.com/' then p_comment_url
            else coalesce(qp->>'url', case when f.issue_url ~ '^https://github\.com/' then f.issue_url end) end;
  if qid is not null then
    update feishu_outbox set payload = payload || jsonb_strip_nulls(jsonb_build_object(
      'text', feedback_answer_text(f.seq, f.body, reply, reason), 'reply', reply, 'reason', reason, 'url', u,
      'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))) where id = qid;
  else
    insert into feishu_outbox (target, payload, user_id)
    values (oid, jsonb_strip_nulls(jsonb_build_object('text', feedback_answer_text(f.seq, f.body, reply, reason), 'by', '正则',
      'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), 'url', u, 'btn', '查看回复',
      'merge', 'feedback-answer', 'seq', f.seq, 'reply', reply, 'reason', reason)), f.user_id);
  end if;
  return true;
end $$;
revoke execute on function feedback_answer_dm(uuid, bigint, text, text, timestamptz, text) from public;
revoke execute on function feedback_answer_text(int, text, text, text) from public;

-- ---------- 定时任务（不带登录身份）：把回复发到 GitHub ----------
-- 待发的回复：议题已建好；没试过的马上发，失败的隔 5、10、20、40、60 分钟再试
create function feedback_reply_todo() returns table (id uuid, issue_number int, body text, close boolean, author_role text, comment_id bigint, comment_url text, tries int)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select r.id, f.issue_number, r.body, r.close, r.author_role, r.comment_id, r.comment_url, r.tries
  from feedback_reply r join feedback f on f.id = r.feedback_id
  where r.status = 'queued' and f.issue_number is not null
    and (r.tried_at is null or r.tried_at < now() - least(interval '60 minutes', interval '5 minutes' * power(2, greatest(r.tries - 1, 0))))
  order by r.created_at limit 10;
end $$;

-- 评论已发到 GitHub：记下评论编号，重试时不再重复发；webhook 收到这条评论时据此认出是正则发的
create function feedback_reply_posted(p_id uuid, p_comment bigint, p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feedback_reply set comment_id = p_comment, comment_url = case when p_url ~ '^https://github\.com/' then p_url end where id = p_id and comment_id is null;
end $$;

-- 这一轮的结果。p_error 为空即办完（评论已发、要关闭的已关闭），通知提交人一次；
--   出错的记下次数，满 8 次记为未发出，私信回复人；评论已经发出去的，照样通知提交人有新回复
create function feedback_reply_save(p_id uuid, p_closed_at timestamptz, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare r feedback_reply; f feedback; oid text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into r from feedback_reply where id = p_id for update;
  if not found or r.status <> 'queued' then return; end if;
  select * into f from feedback where id = r.feedback_id;
  if p_error is null then
    update feedback_reply set status = 'sent', sent_at = now(), tries = tries + 1, tried_at = now(), last_error = null, closed_at = p_closed_at where id = p_id;
    perform feedback_answer_dm(f.id, r.comment_id, r.comment_url, r.body, case when r.close then p_closed_at end, case when r.close and p_closed_at is not null then 'completed' end);
    return;
  end if;
  update feedback_reply set tries = tries + 1, tried_at = now(), last_error = left(p_error, 300),
    status = case when tries + 1 >= 8 then 'failed' else 'queued' end where id = p_id returning * into r;
  if r.status = 'failed' then
    if r.comment_id is not null then perform feedback_answer_dm(f.id, r.comment_id, r.comment_url, r.body, null, null); end if;
    select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = r.author_id and active;
    if oid is not null then
      insert into feishu_outbox (target, payload, user_id)
      values (oid, jsonb_build_object('text', format('反馈回复未发出：第 %s 号反馈的回复试了 %s 次%s。%s', f.seq, r.tries,
          case when r.comment_id is not null then '，评论已发出，关闭议题没有成功' else '，没能发到 GitHub' end,
          '原因：' || coalesce(r.last_error, '未知') || '。可在「反馈」页重新提交，或到议题里直接处理'),
        'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), 'url', '#/feedback', 'btn', '查看反馈'), r.author_id);
    end if;
  end if;
end $$;

-- ---------- GitHub webhook（不带登录身份）：「反馈」议题有新评论或被关闭 ----------
-- p_comment 不为空的是评论（p_body 为评论正文），否则 p_closed_at 是关闭时间、p_reason 是 GitHub 的 state_reason。
-- 正则自己发的评论和关闭由 feedback_reply_save 通知，这里跳过：评论编号已记下的；评论编号还没记下、正文带正则署名且有待发回复的；
-- 回复并关闭正在办（评论已发、关闭未存）的关闭
create function feedback_github_hook(p_issue int, p_comment bigint, p_comment_url text, p_body text, p_closed_at timestamptz, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
declare f feedback; b text := btrim(replace(coalesce(p_body, ''), E'\r', ''));
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into f from feedback where issue_number = p_issue order by created_at limit 1;
  if not found then return false; end if;
  if p_comment is not null then
    if b ~ '^认领' then return false; end if;
    if exists (select 1 from feedback_reply where comment_id = p_comment) then return false; end if;
    if b ~ '—— 由正则回复（(反馈负责人|中心负责人)）\s*$' and exists (select 1 from feedback_reply where feedback_id = f.id and status = 'queued') then return false; end if;
    b := btrim(regexp_replace(b, '\s*—— 由正则回复（(反馈负责人|中心负责人)）\s*$', ''));
    return feedback_answer_dm(f.id, p_comment, p_comment_url, b, null, null);
  end if;
  if p_closed_at is null then return false; end if;
  if exists (select 1 from feedback_reply where feedback_id = f.id and close and status = 'queued' and comment_id is not null) then return false; end if;
  return feedback_answer_dm(f.id, null, null, null, p_closed_at, p_reason);
end $$;

-- ---------- 反馈的视图：负责人也看得到分给自己的反馈，带上能不能回复和回复记录 ----------
create or replace view api.feedback as
  select f.id, f.seq, f.body, f.page, f.page_title, f.created_at, f.issue_number, f.issue_url, (f.user_id = app_uid()) as mine,
         (select name from app_user where id = f.user_id) as user_name,
         (select name from app_user where id = o.oid) as owner_name,
         (app_role() = 'director' or o.oid = app_uid()) as can_reply,
         coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'body', r.body, 'close', r.close, 'status', r.status, 'tries', r.tries,
                     'last_error', case when app_role() = 'director' or o.oid = app_uid() then r.last_error end,
                     'comment_url', r.comment_url, 'created_at', r.created_at, 'sent_at', r.sent_at, 'author_role', r.author_role,
                     'author_name', (select name from app_user where id = r.author_id)) order by r.created_at)
                   from feedback_reply r where r.feedback_id = f.id), '[]'::jsonb) as replies
  from feedback f cross join lateral (select feedback_owner_id(f.page) as oid) o
  where app_role() is not null and (f.user_id = app_uid() or app_role() = 'director' or o.oid = app_uid());
grant select on api.feedback to app_api;
