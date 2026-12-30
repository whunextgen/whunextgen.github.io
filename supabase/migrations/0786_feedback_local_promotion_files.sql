-- 0786 反馈留在正则里办、议题状态静默回写；组内宣传的附件
-- 一、新反馈不再自动转成公开的 GitHub 议题。没有议题的反馈，回复和关闭当场办完；已有议题的照旧发到议题下。
-- 二、已有议题的反馈每小时从 GitHub 对一次状态：议题关了、正则里还没关的补上，不发消息、不记币。
--     原来只靠 webhook 回写，回写做好以前就关掉的议题一直停在未处理，漏掉一次也没有补的办法。
-- 三、宣传申请可以带附件，分写作材料（给写稿的人参考）和宣传材料（正文发到群里以后跟着发）。
-- 指南：已同步（「遇到问题、看不到按钮怎么办」「回复成员的反馈」「组内宣传与发通知」和成员、中心负责人手册）

-- ---------- 一、反馈在正则里办 ----------
drop trigger if exists due_feedback on feedback;
drop trigger if exists due_feedback_retry on feedback;
drop trigger if exists feedback_reply_guard on feedback_reply;
-- 没转成议题的不再算没办成：清掉失败记号，「没能转成议题」那一栏随之清空
update feedback set issue_gave_up_at = null, tries = 0, last_error = null where issue_number is null and (issue_gave_up_at is not null or tries > 0);

-- 没有议题的：评论编号为空，有回复正文就算一条新回复，有关闭时间就算关闭；按钮回到「反馈」页
create or replace function feedback_answer_dm(p_feedback uuid, p_comment bigint, p_comment_url text, p_reply text, p_closed_at timestamp with time zone, p_reason text)
 returns boolean
 language plpgsql security definer set search_path = public as $$
declare f feedback; new_c boolean := false; new_x boolean := false; oid text; qid bigint; qp jsonb := '{}'::jsonb; reply text; reason text; u text;
begin
  select * into f from feedback where id = p_feedback;
  if not found then return false; end if;
  if f.issue_number is null then new_c := nullif(btrim(coalesce(p_reply, '')), '') is not null; new_x := p_closed_at is not null; end if;
  if p_comment is not null and f.issue_number is not null then
    insert into feedback_answer_seen (key, feedback_id) values ('comment:' || p_comment, f.id) on conflict do nothing;
    new_c := found;
  end if;
  if p_closed_at is not null and f.issue_number is not null then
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
            else coalesce(qp->>'url', case when f.issue_url ~ '^https://github\.com/' then f.issue_url end, '#/feedback') end;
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

create or replace function feedback_reply_local(p_reply uuid) returns void language plpgsql security definer set search_path = public as $$
declare r feedback_reply;
begin
  select r0.* into r from feedback_reply r0 join feedback f on f.id = r0.feedback_id where r0.id = p_reply and r0.status = 'queued' and f.issue_number is null for update of r0;
  if not found then return; end if;
  update feedback_reply set status = 'sent', sent_at = now(), last_error = null, closed_at = case when r.close then now() end where id = r.id;
  if r.close then perform feedback_set_status(r.feedback_id, 'closed', r.close_kind); end if;
  perform feedback_answer_dm(r.feedback_id, null, null, r.body, case when r.close then now() end,
    case when r.close then case when r.close_kind = 'wontfix' then 'not_planned' else 'completed' end end);
end $$;
revoke all on function feedback_reply_local(uuid) from public;

create or replace function submit_feedback_reply(p_feedback uuid, p_body text, p_close boolean DEFAULT false, p_kind text DEFAULT NULL::text)
 returns uuid
 language plpgsql security definer set search_path = public as $$
declare b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); r text; f feedback; i uuid; k text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback for update;
  if not found then raise exception '没有这条反馈'; end if;
  r := feedback_reply_role(p_feedback);
  if r is null then raise exception '只有这条反馈的负责人和中心负责人可以回复' using errcode = '42501'; end if;
  if b = '' then raise exception '请写下回复内容'; end if;
  if length(b) > 4000 then raise exception '回复不超过 4000 字'; end if;
  if k is not null and k not in ('fixed','adopted','wontfix','duplicate') then raise exception '关闭方式只能是已修复、已采纳、不需要改、重复'; end if;
  if k is not null and not coalesce(p_close, false) then raise exception '只有回复并关闭时选关闭方式'; end if;
  if coalesce(p_close, false) and f.status = 'closed' then raise exception '这条反馈已经关闭，只能回复，不能再关'; end if;
  if coalesce(p_close, false) and f.status = 'closing' then raise exception '这条反馈正在关闭，等发到 GitHub 后再看'; end if;
  if coalesce(p_close, false) then k := coalesce(k, 'fixed'); end if;
  if exists (select 1 from feedback_reply where feedback_id = p_feedback and author_id = app_uid() and body = b and created_at > now() - interval '10 minutes')
    then raise exception '刚刚提交过同样的回复'; end if;
  if (select count(*) from feedback_reply where author_id = app_uid() and created_at > now() - interval '1 hour') >= 60
    then raise exception '一小时内回复太多了，请稍后再试'; end if;
  insert into feedback_reply (feedback_id, body, close, author_id, author_role, close_kind)
  values (p_feedback, b, coalesce(p_close, false), app_uid(), r, k) returning id into i;
  if coalesce(p_close, false) and f.issue_number is not null then perform feedback_set_status(p_feedback, 'closing', k); end if;
  if f.issue_number is null then perform feedback_reply_local(i); end if;
  -- 采纳币不在这里发：反馈转为 closed 时由 z_feedback_closed_award 发
  return i;
end $$;

-- 议题在 GitHub 上删了、转走了：反馈留在正则里接着办，挂着的回复当场办完
create or replace function gh_issue_gone(p jsonb)
 returns void
 language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; g gh_issue; f feedback; rid uuid; nu text := case when p->>'new_url' ~ '^https://github\.com/' then p->>'new_url' end;
begin
  update gh_issue set state = 'closed', state_reason = a, closed_at = coalesce(closed_at, app_now()), updated_at = now() where number = n returning * into g;
  update assist_item set ended = 'excluded', ended_at = app_now(), paused_since = null where issue = n and finished_at is null and ended is null;
  if g.number is not null then
    perform emit_event('gh_issue', g.id, a, 'open', a, jsonb_build_object('number', n, 'new_url', nu));
  end if;
  for f in select * from feedback where issue_number = n loop
    update feedback set issue_number = null, issue_url = null,
      last_error = case when a = 'deleted' then format('议题 #%s 已在 GitHub 上删除', n) else format('议题 #%s 已转到别的仓库%s', n, coalesce('：' || nu, '')) end
    where id = f.id;
    for rid in select id from feedback_reply where feedback_id = f.id and status = 'queued' order by created_at loop perform feedback_reply_local(rid); end loop;
  end loop;
end $$;

-- ---------- 二、议题状态回写 ----------
create or replace function feedback_issue_open() returns table (issue_number int) language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select f.issue_number from feedback f where f.issue_number is not null and f.status not in ('closing', 'closed') order by 1;
end $$;
-- p_issues：GitHub 上已关闭的 [{number, reason, closed_at}]。只补「已关」一个方向；关闭时间用 GitHub 的；返回改了几条
create or replace function feedback_issue_sync(p_issues jsonb) returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for r in select f.id, f.issue_number, x.reason, x.closed_at from jsonb_to_recordset(coalesce(p_issues, '[]'::jsonb)) x(number int, reason text, closed_at timestamptz)
           join feedback f on f.issue_number = x.number where x.closed_at is not null and f.status not in ('closing', 'closed') order by f.seq loop
    -- 先记下这次关闭已经看过：GitHub 之后重投同一次关闭，也不再私信
    insert into feedback_answer_seen (key, feedback_id) values (format('close:%s:%s', r.issue_number, floor(extract(epoch from r.closed_at))::bigint), r.id) on conflict do nothing;
    update feedback set closed_at = r.closed_at where id = r.id;
    -- 事件名不用 closed：不触发关闭时的记币和消息
    perform feedback_set_status(r.id, 'closed', case r.reason when 'not_planned' then 'wontfix' when 'duplicate' then 'duplicate' end, 'state_synced');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function feedback_issue_open(), feedback_issue_sync(jsonb) from public;
grant execute on function feedback_issue_open(), feedback_issue_sync(jsonb) to app_api;

-- ---------- 三、宣传附件 ----------
-- 文件放在飞书云空间里单独一个不共享的文件夹，这里只记编号；成员经接口下载
create table if not exists promotion_file (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references app_user(id),
  promotion_id uuid references promotion(id),
  kind         text not null check (kind in ('draft', 'send')),   -- draft 写作材料，不对外；send 宣传材料，跟在正文后面发群
  file_token   text not null check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  name         text not null check (length(name) between 1 and 120),
  size         bigint not null check (size > 0),
  sort         int not null default 0,
  outbox_id    bigint references feishu_outbox(id),
  created_at   timestamptz not null default now()
);
create index if not exists promotion_file_of on promotion_file (promotion_id, sort);
create index if not exists promotion_file_user on promotion_file (user_id, created_at);
select seal('promotion_file');
create or replace trigger audit after insert or update or delete on promotion_file for each row execute function trg_audit();

create or replace function promotion_file_ext(p_name text) returns text language sql immutable as $$ select lower(substring(p_name from '\.([A-Za-z0-9]{1,5})$')) $$;
create or replace function promotion_file_save(p_kind text, p_token text, p_name text, p_size bigint) returns uuid language plpgsql security definer set search_path = public as $$
declare nm text := right(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]/\\]', '_', 'g')), 120); e text := promotion_file_ext(nm); i uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('draft', 'send') then raise exception '附件分写作材料（draft）和宣传材料（send）'; end if;
  if e is null or e not in ('png','jpg','jpeg','gif','webp','bmp','mp4','mov','pdf','doc','docx','ppt','pptx','xls','xlsx','txt','md','zip') then
    raise exception '附件只收图片（PNG、JPG、GIF、WEBP、BMP）、视频（MP4、MOV）、PDF、Word、PPT、Excel、TXT、MD 和 ZIP'; end if;
  if coalesce(p_size, 0) <= 0 then raise exception '文件是空的'; end if;
  if e in ('png','jpg','jpeg','gif','webp','bmp') then
    if p_size > 10 * 1048576 then raise exception '图片不超过 10 MB'; end if;
  elsif p_size > 30 * 1048576 then raise exception '文件不超过 30 MB'; end if;
  if (select count(*) from promotion_file where user_id = app_uid() and created_at > now() - interval '1 hour') >= 40 then raise exception '一小时内传得太多了，请稍后再试'; end if;
  insert into promotion_file (user_id, kind, file_token, name, size) values (app_uid(), p_kind, p_token, nm, p_size) returning id into i;
  return i;
end $$;
-- 一份申请的附件以这次给的为准，按给的顺序；待审批、被退回时可以换
create or replace function set_promotion_files(p_seq int, p_files uuid[] default null) returns int language plpgsql security definer set search_path = public as $$
declare p promotion; fs uuid[] := coalesce(p_files, '{}'); n int;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where seq = p_seq for update;
  if not found or p.user_id <> app_uid() then raise exception '没有这个宣传申请，或不是你提交的'; end if;
  if p.status not in ('pending', 'returned') then raise exception '只有待审批或被退回的申请可以改附件（现在是%）', promotion_status_label(p.status); end if;
  select count(*) into n from promotion_file where id = any(fs) and user_id = p.user_id and (promotion_id is null or promotion_id = p.id);
  if n <> cardinality(fs) then raise exception '附件不对：有的不是你传的、重复了，或已经用在别的申请上'; end if;
  if exists (select 1 from promotion_file where id = any(fs) group by kind having count(*) > 9) then raise exception '写作材料、宣传材料各不超过 9 个'; end if;
  update promotion_file set promotion_id = null where promotion_id = p.id and id <> all(fs);
  update promotion_file f set promotion_id = p.id, sort = array_position(fs, f.id) where f.id = any(fs);
  return n;
end $$;
-- 能看这份附件的：上传的人、管群通知的（审批人、中心负责人）
create or replace function promotion_file_get(p_id uuid) returns table (file_token text, name text, size bigint) language sql stable security definer set search_path = public as $$
  select f.file_token, f.name, f.size from promotion_file f where f.id = p_id and app_uid() is not null and app_role() is not null
    and (f.user_id = app_uid() or (f.promotion_id is not null and promotion_can_notice(app_uid())))
$$;
-- 发群时取文件：只给宣传材料，并且就是排在这一条里的
create or replace function promotion_file_send(p_outbox bigint, p_id uuid) returns table (file_token text, name text, ext text) language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select f.file_token, f.name, promotion_file_ext(f.name) from promotion_file f join promotion p on p.id = f.promotion_id
    where f.id = p_id and f.outbox_id = p_outbox and f.kind = 'send' and p.status = 'approved' and 'feishu' = any(p.channels);
end $$;
revoke all on function promotion_file_ext(text), promotion_file_save(text, text, text, bigint), set_promotion_files(int, uuid[]), promotion_file_get(uuid), promotion_file_send(bigint, uuid) from public;
grant execute on function promotion_file_save(text, text, text, bigint), set_promotion_files(int, uuid[]), promotion_file_get(uuid), promotion_file_send(bigint, uuid) to app_api;

-- 正文发到群里以后，宣传材料逐个排进同一个发送队列：各发各的、各自重试，正文不受影响；排过的不再排
create or replace function trg_promotion_files_after() returns trigger language plpgsql security definer set search_path = public as $$
declare r record; oid bigint;
begin
  if new.payload ? 'edit_of' or new.payload ? 'recall_of' or new.payload ? 'promotion_file' then return null; end if;
  for r in select f.id, f.name, p.id as pid, p.user_id from promotion p join promotion_file f on f.promotion_id = p.id
           where p.published #>> '{feishu,outbox_id}' = new.id::text and p.status = 'approved' and f.kind = 'send' and f.outbox_id is null order by f.sort, f.created_at, f.id loop
    insert into feishu_outbox (target, payload) values ('group', jsonb_build_object('text', '宣传材料：' || r.name, 'promotion_file', r.id, 'big', 'promo', 'promotion', r.pid,
      'by', coalesce((select name from app_user where id = r.user_id), '正则'), 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))) returning id into oid;
    update promotion_file set outbox_id = oid where id = r.id;
  end loop;
  return null;
exception when others then
  raise warning '宣传材料没有排进队列：%', sqlerrm; return null;
end $$;
revoke all on function trg_promotion_files_after() from public;
create or replace trigger promotion_files_after after update of status on feishu_outbox for each row
  when (new.status = 'sent' and old.status is distinct from 'sent' and new.target = 'group') execute function trg_promotion_files_after();

create or replace view api.promotion_file as
  select f.id, f.promotion_id, p.seq as promotion_seq, f.kind, f.name, f.size, f.sort, f.created_at,
    case when f.outbox_id is null then null when o.status in ('sent', 'failed') then o.status else 'sending' end as state,
    case when o.status = 'failed' then o.last_error end as error
  from promotion_file f join promotion p on p.id = f.promotion_id left join feishu_outbox o on o.id = f.outbox_id
  where app_uid() is not null and app_role() is not null and (p.user_id = app_uid() or promotion_can_notice(app_uid()));
grant select on api.promotion_file to app_api;

-- 附件单独一个文件夹（会议材料那个文件夹全组可读，不能混放）
create or replace function drive_folder_claim(p_key text, p_token text)
 returns text
 language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_key !~ '^drive_(root|replaced|check|promotion|folder:\d{4}-\d{2}-\d{2})$' or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件夹不对'; end if;
  insert into path_param (key, value) values (p_key, jsonb_build_object('token', p_token, 'at', now())) on conflict (key) do nothing;
  return (select value ->> 'token' from path_param where key = p_key);
end $$;
