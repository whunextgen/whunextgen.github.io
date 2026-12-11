-- 0334 采纳币每条反馈只发一次（联动计划第 0 阶段 0-9），去掉两个函数里的真实人名（0-10）
--   一、反馈记状态：new（还没转成议题）→ open（议题开着）→ closing（在正则里回复并关闭，等发到 GitHub）→ closed（议题已关闭，记关闭方式）。
--       议题重新打开回到 open。每次变化写 feedback 事件。
--   二、采纳币（feedback_adopted）按反馈记 adopt_state：none / paid / revoked。已发的不再发——在正则里「回复并关闭」和
--       GitHub 上以「完成」关闭两条路只发一次。议题重新打开、或在正则里关闭没能发到 GitHub（试满 8 次），收回已发的币
--       （从本人余额里扣，余额不够的扣到 0 为止），之后再以「完成」关闭的重新发一次（净额始终不超过一次）。
--   三、buy_api_quota 的注释、feedback_issue_save 的兜底负责人改用岗位名称。

alter table feedback add column if not exists status text not null default 'new';
alter table feedback add column if not exists close_kind text;
alter table feedback add column if not exists closed_at timestamptz;
alter table feedback add column if not exists adopt_state text not null default 'none';
alter table feedback add column if not exists adopt_amount numeric(10,2);
alter table feedback add column if not exists adopt_round int not null default 0;
alter table feedback drop constraint if exists feedback_status_check;
alter table feedback add constraint feedback_status_check check (status in ('new','open','closing','closed'));
alter table feedback drop constraint if exists feedback_close_kind_check;
alter table feedback add constraint feedback_close_kind_check check (close_kind is null or close_kind in ('fixed','adopted','wontfix','duplicate'));
alter table feedback drop constraint if exists feedback_adopt_state_check;
alter table feedback add constraint feedback_adopt_state_check check (adopt_state in ('none','paid','revoked'));

-- 现有数据：按议题状态和已发的采纳币补上
update feedback f set status = case
    when f.issue_number is null then 'new'
    when exists (select 1 from gh_issue g where g.number = f.issue_number and g.state = 'closed') then 'closed'
    when exists (select 1 from feedback_reply r where r.feedback_id = f.id and r.close and r.status = 'queued') then 'closing'
    else 'open' end,
  closed_at = (select g.closed_at from gh_issue g where g.number = f.issue_number and g.state = 'closed'),
  close_kind = (select r.close_kind from feedback_reply r where r.feedback_id = f.id and r.close order by r.created_at desc limit 1)
where f.status = 'new';
update feedback f set adopt_state = 'paid', adopt_round = 1, adopt_amount = a.amount
from coin_task_award a where a.code = 'feedback_adopted' and a.source_key = f.id::text and f.adopt_state = 'none';

-- 改状态的唯一入口：写事件
create or replace function feedback_set_status(p_id uuid, p_to text, p_kind text default null, p_event text default null) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback;
begin
  select * into f from feedback where id = p_id for update;
  if not found or (f.status = p_to and f.close_kind is not distinct from coalesce(p_kind, f.close_kind)) then return; end if;
  update feedback set status = p_to,
    close_kind = case when p_to in ('closing','closed') then coalesce(p_kind, close_kind) else null end,
    closed_at = case when p_to = 'closed' then coalesce(closed_at, now()) when p_to = 'closing' then closed_at else null end
  where id = p_id;
  perform emit_event('feedback', p_id, coalesce(p_event, p_to), f.status, p_to, jsonb_build_object('close_kind', p_kind, 'issue', f.issue_number));
end $$;

-- 发采纳币：每条反馈同一时刻至多发着一份
create or replace function feedback_adopt_award(p_feedback uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare f feedback; amt numeric; k text;
begin
  select * into f from feedback where id = p_feedback for update;
  if not found or f.adopt_state = 'paid' then return 0; end if;
  k := case when f.adopt_round = 0 then f.id::text else f.id::text || ':' || (f.adopt_round + 1) end;
  amt := coin_task_give(f.user_id, 'feedback_adopted', k, 8, format('反馈第 %s 号被采纳', f.seq));
  update feedback set adopt_state = 'paid', adopt_round = adopt_round + 1, adopt_amount = coalesce(amt, 0) where id = f.id;
  perform emit_event('feedback', f.id, 'adopt_paid', f.adopt_state, 'paid', jsonb_build_object('amount', coalesce(amt, 0), 'round', f.adopt_round + 1));
  return coalesce(amt, 0);
end $$;

-- 收回采纳币：先扣名义币里最早到期的，扣到 0 为止
create or replace function feedback_adopt_revoke(p_feedback uuid, p_why text) returns numeric
language plpgsql security definer set search_path = public as $$
declare f feedback; want numeric; r record; take numeric; got numeric := 0; k text;
begin
  select * into f from feedback where id = p_feedback for update;
  if not found or f.adopt_state <> 'paid' then return 0; end if;
  want := coalesce(f.adopt_amount, 0);
  k := case when f.adopt_round <= 1 then f.id::text else f.id::text || ':' || f.adopt_round end;
  if want > 0 then
    for r in select id, remain from coin_ledger where user_id = f.user_id and remain > 0 and (expires_on is null or expires_on >= app_today())
             order by (kind = 'task') desc, expires_on nulls last, created_at for update loop
      take := least(r.remain, want - got);
      update coin_ledger set remain = remain - take where id = r.id;
      got := got + take;
      exit when got >= want;
    end loop;
    if got > 0 then
      insert into coin_ledger (user_id, kind, amount, note) values (f.user_id, 'adjust', -got, left(format('收回反馈第 %s 号的采纳币（%s）', f.seq, p_why), 200));
    end if;
    -- 收回的这次不占本季度的上限
    update coin_task_award set amount = 0, note = left(coalesce(note, '') || '（已收回）', 200) where code = 'feedback_adopted' and source_key = k and user_id = f.user_id;
  end if;
  update feedback set adopt_state = 'revoked' where id = f.id;
  perform emit_event('feedback', f.id, 'adopt_revoked', 'paid', 'revoked', jsonb_build_object('amount', want, 'taken', got, 'why', p_why));
  if got > 0 then
    perform notify_sys(f.user_id, format('采纳币收回：你的第 %s 号反馈%s，之前发的 %s 名义币已收回%s', f.seq, p_why, got,
      case when got < want then format('（余额不足，少收 %s）', want - got) else '' end));
  end if;
  return got;
end $$;

-- 在正则里回复（并关闭）：关闭的记为 closing，已修复、已采纳的当场发采纳币
create or replace function submit_feedback_reply(p_feedback uuid, p_body text, p_close boolean default false, p_kind text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); r text; f feedback; i uuid; k text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback;
  if not found then raise exception '没有这条反馈'; end if;
  r := feedback_reply_role(p_feedback);
  if r is null then raise exception '只有这条反馈的负责人和中心负责人可以回复' using errcode = '42501'; end if;
  if b = '' then raise exception '请写下回复内容'; end if;
  if length(b) > 4000 then raise exception '回复不超过 4000 字'; end if;
  if k is not null and k not in ('fixed','adopted','wontfix','duplicate') then raise exception '关闭方式只能是已修复、已采纳、不需要改、重复'; end if;
  if k is not null and not coalesce(p_close, false) then raise exception '只有回复并关闭时选关闭方式'; end if;
  if coalesce(p_close, false) then k := coalesce(k, 'fixed'); end if;
  if exists (select 1 from feedback_reply where feedback_id = p_feedback and author_id = app_uid() and body = b and created_at > now() - interval '10 minutes')
    then raise exception '刚刚提交过同样的回复'; end if;
  if (select count(*) from feedback_reply where author_id = app_uid() and created_at > now() - interval '1 hour') >= 60
    then raise exception '一小时内回复太多了，请稍后再试'; end if;
  insert into feedback_reply (feedback_id, body, close, author_id, author_role, close_kind)
  values (p_feedback, b, coalesce(p_close, false), app_uid(), r, k) returning id into i;
  if coalesce(p_close, false) then perform feedback_set_status(p_feedback, 'closing', k); end if;
  if k in ('fixed', 'adopted') then perform feedback_adopt_award(p_feedback); end if;
  return i;
end $$;

-- 定时任务发回复的结果：关闭发成了记 closed；试满 8 次没关成的回到 open，收回采纳币
create or replace function feedback_reply_save(p_id uuid, p_closed_at timestamptz, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare r feedback_reply; f feedback; oid text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into r from feedback_reply where id = p_id for update;
  if not found or r.status <> 'queued' then return; end if;
  select * into f from feedback where id = r.feedback_id;
  if p_error is null then
    update feedback_reply set status = 'sent', sent_at = now(), tries = tries + 1, tried_at = now(), last_error = null, closed_at = p_closed_at where id = p_id;
    if r.close and p_closed_at is not null then perform feedback_set_status(f.id, 'closed', r.close_kind); end if;
    perform feedback_answer_dm(f.id, r.comment_id, r.comment_url, r.body, case when r.close then p_closed_at end, case when r.close and p_closed_at is not null then 'completed' end);
    return;
  end if;
  update feedback_reply set tries = tries + 1, tried_at = now(), last_error = left(p_error, 300),
    status = case when tries + 1 >= 8 then 'failed' else 'queued' end where id = p_id returning * into r;
  if r.status = 'failed' then
    if r.close then
      perform feedback_set_status(f.id, 'open', null, 'close_failed');
      perform feedback_adopt_revoke(f.id, '在正则里关闭没能发到 GitHub');
    end if;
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

-- GitHub 议题事件：关闭记 closed（以完成关闭的发采纳币，已发的不再发）；重新打开回到 open 并收回采纳币
create or replace function assist_issue_event(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; r text := nullif(p->>'state_reason', ''); i assist_item; f record;
begin
  insert into gh_issue (number, title, url, state, state_reason, closed_at, assignee, created_at, updated_at)
  values (n, left(coalesce(p->>'title', ''), 300), case when p->>'url' ~ '^https://github\.com/' then p->>'url' end,
          case when p->>'state' = 'closed' then 'closed' else 'open' end, r,
          case when p->>'state' = 'closed' then app_now() end, nullif(lower(p->>'assignee'), ''), (p->>'created_at')::timestamptz, now())
  on conflict (number) do update set title = excluded.title, url = coalesce(excluded.url, gh_issue.url), state = excluded.state, state_reason = excluded.state_reason,
    closed_at = case when excluded.state = 'closed' then coalesce(gh_issue.closed_at, app_now()) end, assignee = excluded.assignee,
    created_at = coalesce(gh_issue.created_at, excluded.created_at), updated_at = now();
  if a = 'closed' then
    if r in ('not_planned', 'duplicate') then
      update assist_item set ended = 'excluded', ended_at = app_now(), paused_since = null where issue = n and finished_at is null and ended is null;
      for f in select id from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', case r when 'duplicate' then 'duplicate' else 'wontfix' end);
      end loop;
    else
      perform assist_finish(n, 'completed');
      -- 反馈议题以「完成」关闭，记为已修复（在正则里选了已采纳的照旧）；采纳币已发过的不再发
      for f in select id, close_kind from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', case when f.close_kind in ('fixed','adopted') then f.close_kind else 'fixed' end);
        perform feedback_adopt_award(f.id);
      end loop;
    end if;
    return;
  end if;
  if a = 'reopened' then
    -- 完成不满 7 天就重新打开的：那次完成作废，不计、不发币
    update assist_item set ended = 'voided', ended_at = app_now()
    where issue = n and ended is null and finished_at is not null and finished_at > app_now() - interval '7 days';
    update gh_issue set closed_at = null where number = n;
    for f in select id from feedback where issue_number = n loop
      perform feedback_set_status(f.id, 'open', null, 'reopened');
      perform feedback_adopt_revoke(f.id, '的议题重新打开');
    end loop;
  end if;
  perform assist_assign_sync(n);
end $$;

-- 反馈转成议题：记 open；协助群里写负责人，没有负责人的写岗位
create or replace function feedback_issue_save(p_id uuid, p_number integer, p_url text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback; b text; q record; seqs int[]; nums int[]; oid text; txt text; u text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update feedback set issue_number = p_number, issue_url = p_url, tries = tries + 1, tried_at = now(), last_error = left(p_error, 300) where id = p_id returning * into f;
  if p_number is not null then
    if f.status = 'new' then perform feedback_set_status(f.id, 'open', null, 'issued'); end if;
    u := case when p_url ~ '^https://github\.com/' then p_url end;
    select id, payload into q from feishu_outbox where user_id = f.user_id and status = 'queued' and payload->>'merge' = 'feedback' order by id desc limit 1 for update;
    if found then
      select array_agg(x order by x) into seqs from (select jsonb_array_elements_text(q.payload->'seqs')::int x union select f.seq) s;
      select array_agg(x order by x) into nums from (select jsonb_array_elements_text(q.payload->'nums')::int x union select p_number) s;
    else
      seqs := array[f.seq]; nums := array[p_number];
    end if;
    txt := format('反馈已收到：你的第 %s 号反馈已转为议题 %s，处理进展可在「反馈」里查看',
      array_to_string(seqs, '、'), (select string_agg('#' || x, '、') from unnest(nums) x));
    if q.id is not null then
      update feishu_outbox set payload = payload || jsonb_strip_nulls(jsonb_build_object('text', txt, 'seqs', to_jsonb(seqs), 'nums', to_jsonb(nums), 'url', u, 'btn', case when u is not null then '查看议题' end)) where id = q.id;
    else
      select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = f.user_id and active;
      if oid is not null then
        insert into feishu_outbox (target, payload, user_id)
        values (oid, jsonb_strip_nulls(jsonb_build_object('text', txt, 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'),
          'merge', 'feedback', 'seqs', to_jsonb(seqs), 'nums', to_jsonb(nums), 'url', u, 'btn', case when u is not null then '查看议题' end)), f.user_id);
      end if;
    end if;
    b := replace(btrim(f.body), E'\r', '');
    insert into github_delivery (id) values ('feedback:' || f.seq) on conflict do nothing;
    if found then
      insert into feishu_outbox (target, payload) values ('assist', jsonb_strip_nulls(jsonb_build_object(
        'text', left(format(E'新反馈 #%s（第 %s 号）：%s\n提交人 %s · 页面 %s\n负责：%s，请在议题下回复「认领」并写预计完成时间',
          p_number, f.seq, case when length(b) > 300 then left(b, 300) || '……' else b end,
          coalesce((select name from app_user where id = f.user_id), '—'), coalesce(nullif(f.page_title, ''), f.page, '—'),
          coalesce(feedback_owner(f.page), '中心负责人（中台程序）')), 1500),
        'url', u, 'btn', '查看议题', 'kind', 'post', 'thread', 'issue:' || p_number, 'plain', true,
        'mention', case when feedback_owner(f.page) is not null then jsonb_build_array(feedback_owner(f.page)) end,
        'fallback', feedback_fallback(),
        'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
    end if;
  end if;
end $$;

-- 研究单元用名义币换 API 额度（内容不变，只改注释里的人名）
create or replace function buy_api_quota(p_project uuid, p_coins numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare q coin_quarter; p project; r resource; fx numeric; amt numeric; used_q numeric; cap numeric; room numeric; v_id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if not found then raise exception '本季度的兑换比例尚未公布，请等财务岗公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception 'API 额度由研究单元换'; end if;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '由研究单元的负责人办理' using errcode = '42501'; end if;
  select * into r from resource where unit_key and kind = 'api' and active;
  if not found then raise exception '财务岗尚未指定研究单元的 key 开在哪个接口资源上，请等财务岗在「资产盘点 › 研究单元 API key」登记'; end if;
  if p_coins is null or p_coins <= 0 or p_coins <> round(p_coins, 2) then raise exception '换出的名义币须大于 0，最多两位小数'; end if;
  if unit_coin_balance(p_project) < p_coins then raise exception '研究单元的名义币不足：需要 %，账上 %', p_coins, unit_coin_balance(p_project); end if;
  fx := unit_key_fx(r);
  amt := round(p_coins * q.api_rate / fx, 2);
  if amt <= 0 then raise exception '换得的额度不足 0.01 %', r.unit; end if;
  select coalesce(sum(quota), 0) into used_q from api_grant where q_start = q.q_start;
  -- 本季度可换的 API 额度就是公布的总额对应的额度：财务岗本季度按总额直接充值（兑不满的由兜底课题的负责人从本课题预算补足），库存只做登记和对账（0175）
  cap := round(q.total / fx, 2);
  room := cap - used_q;
  if amt > room then
    raise exception '本季度全中心可换 API 额度 % %（总额 % 元折算），已换 %，剩余 %，最多还能用 % 名义币换；这次要换 %（换满即止）',
      cap, r.unit, q.total, used_q, greatest(room, 0), greatest(floor(room * fx / q.api_rate * 100) / 100, 0), amt;
  end if;
  insert into unit_coin (project_id, kind, amount, user_id, note) values (p_project, 'api', -p_coins, app_uid(), format('换 %s %s API 额度', amt, r.unit));
  insert into api_grant (project_id, quota, coins, rate, q_start, bought_by, resource_id, fx_rate)
  values (p_project, amt, p_coins, q.api_rate, q.q_start, app_uid(), r.id, case when r.unit not in ('元', 'CNY', '人民币') then r.fx_rate end) returning api_grant.id into v_id;
  perform notify_perm('secret.manage', format('研究单元「%s」用名义币换了 %s %s API 额度（%s），请计入这个研究单元的 API key%s', p.name, amt, r.unit, r.name,
    case when exists (select 1 from secret where owner_kind = 'unit' and owner_id = p_project) then ''
         else '。这个研究单元还没有 key，请在「资产盘点 › 研究单元 API key」加密保存' end));
  return v_id;
end $$;

-- 反馈页和 MCP：末尾加状态、关闭方式、采纳币
create or replace view api.feedback as
  select f.id, f.seq, f.body, f.page, f.page_title, f.created_at, f.issue_number, f.issue_url,
    (f.user_id = app_uid()) as mine,
    (select name from app_user where id = f.user_id) as user_name,
    (select name from app_user where id = o.oid) as owner_name,
    (app_role() = 'director' or o.oid = app_uid()) as can_reply,
    coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'body', r.body, 'close', r.close, 'status', r.status, 'tries', r.tries,
        'last_error', case when app_role() = 'director' or o.oid = app_uid() then r.last_error end,
        'comment_url', r.comment_url, 'created_at', r.created_at, 'sent_at', r.sent_at, 'author_role', r.author_role,
        'author_name', (select name from app_user where id = r.author_id)) order by r.created_at)
      from feedback_reply r where r.feedback_id = f.id), '[]'::jsonb) as replies,
    f.status, f.close_kind, f.adopt_state
  from feedback f cross join lateral (select feedback_owner_id(f.page) as oid) o
  where app_role() is not null and (f.user_id = app_uid() or app_role() = 'director' or o.oid = app_uid());

-- 只在库里调用的：不开放给接口角色
revoke execute on function feedback_set_status(uuid, text, text, text) from public;
revoke execute on function feedback_adopt_award(uuid) from public;
revoke execute on function feedback_adopt_revoke(uuid, text) from public;
