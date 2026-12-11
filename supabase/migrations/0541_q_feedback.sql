-- 联动修补第三轮 q 线（二）：反馈分工与采纳
--   一、反馈的负责人在提交时定下、存在反馈上（feedback.owner_id）：以后改分工只影响新的反馈，历史反馈的负责人不变；
--       存下的负责人已停用的，才按现在的分工算。各处（待回复待办、回复权限、转议题失败、协助群 @）统一读 feedback_owner_of。
--   二、新页面自动有负责人：不在分工表里的页面，按兜底人（页面「*」）分派，并自动在分工表里补一行（负责人空着即按兜底人），
--       中心负责人可在「反馈 › 分工」另指定；协助群和议题正文不再写死人名，没人可派时写「中心负责人」。
--   三、协助群 @ 负责人按账号定人（mention_users 直接带账号和飞书编号），不再按姓名对，重名的人也能 @ 到。
--   四、采纳币只在真采纳时发：GitHub 上以「完成」关闭的反馈议题，在正则里选过已修复 / 已采纳的照旧；
--       没选过的，有关联且已合并的 PR 才记为已修复；都没有的只关闭、不记关闭方式、不发币，进负责人待办「选关闭方式」，
--       负责人选已修复或已采纳后由 z_feedback_closed_award 发币（同一条路径，只发一次）。
-- 指南：已同步（反馈的分工与采纳币两条）

-- ---------- 一、负责人存在反馈上 ----------
alter table feedback add column if not exists owner_id uuid references app_user;

-- 按页面现在的分工：分工表里这一页有在用的负责人就是他，否则是兜底人（页面「*」）
create or replace function feedback_owner_id(p_page text) returns uuid language sql stable security definer set search_path = public as $$
  select x from (
    select r.owner_id x, 1 o from feedback_route r join app_user u on u.id = r.owner_id and u.active
    where r.page = split_part(regexp_replace(coalesce(p_page, ''), '^#?/+', ''), '/', 1) and r.page <> '*'
    union all
    select r.owner_id, 2 from feedback_route r join app_user u on u.id = r.owner_id and u.active where r.page = '*'
  ) s order by o limit 1
$$;
create or replace function feedback_owner(p_page text) returns text language sql stable security definer set search_path = public as $$
  select name from app_user where id = feedback_owner_id(p_page)
$$;

-- 一条反馈的负责人：提交时定下的，停用了才按现在的分工
create or replace function feedback_owner_of(p_feedback uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select u.id from app_user u where u.id = f.owner_id and u.active), feedback_owner_id(f.page))
  from feedback f where f.id = p_feedback
$$;

create or replace function trg_q_feedback_owner() returns trigger language plpgsql security definer set search_path = public as $$
declare seg text := split_part(regexp_replace(coalesce(new.page, ''), '^#?/+', ''), '/', 1);
begin
  -- 新页面：分工表里补一行，负责人空着（按兜底人），中心负责人可另指定
  if seg ~ '^[a-z0-9_-]{1,40}$' and not exists (select 1 from feedback_route where page = seg) then
    insert into feedback_route (page, label, owner_id, sort)
    values (seg, left(coalesce(nullif(btrim(new.page_title), ''), seg), 60), null, 900) on conflict (page) do nothing;
  end if;
  if new.owner_id is null then new.owner_id := feedback_owner_id(new.page); end if;
  return new;
end $$;
drop trigger if exists q_feedback_owner on feedback;
create trigger q_feedback_owner before insert on feedback for each row execute function trg_q_feedback_owner();

-- 已有的反馈：按现在算出的负责人定下来
update feedback f set owner_id = feedback_owner_id(f.page) where f.owner_id is null;

-- ---------- 三、按账号 @ ----------
create or replace function mention_user_by_id(p_user uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', u.id::text, 'name', u.name, 'open_id', u.feishu_open_id) from app_user u where u.id = p_user and u.active
$$;

create or replace function feedback_issue_save(p_id uuid, p_number integer, p_url text, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback; b text; q record; seqs int[]; nums int[]; oid text; txt text; u text; own uuid; fb uuid;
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
    own := feedback_owner_of(f.id);
    select r.owner_id into fb from feedback_route r join app_user x on x.id = r.owner_id and x.active where r.page = '*';
    insert into github_delivery (id) values ('feedback:' || f.seq) on conflict do nothing;
    if found then
      insert into feishu_outbox (target, payload) values ('assist', jsonb_strip_nulls(jsonb_build_object(
        'text', left(format(E'新反馈 #%s（第 %s 号）：%s\n提交人 %s · 页面 %s\n负责：%s，请在议题下回复「认领」并写预计完成时间',
          p_number, f.seq, case when length(b) > 300 then left(b, 300) || '……' else b end,
          coalesce((select name from app_user where id = f.user_id), '—'), coalesce(nullif(f.page_title, ''), f.page, '—'),
          coalesce((select name from app_user where id = own), '中心负责人')), 1500),
        'url', u, 'btn', '查看议题', 'kind', 'post', 'thread', 'issue:' || p_number, 'plain', true,
        'mention', case when own is not null then jsonb_build_array((select name from app_user where id = own)) end,
        'mention_users', case when own is not null then jsonb_build_array(mention_user_by_id(own)) end,
        'fallback', (select name from app_user where id = fb),
        'fallback_user', mention_user_by_id(fb),
        'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))));
    end if;
  end if;
end $$;

-- ---------- 各处读同一个负责人 ----------
create or replace function feedback_reply_role(p_feedback uuid) returns text language sql stable security definer set search_path = public as $$
  select case when app_uid() is null then null
              when feedback_owner_of(f.id) = app_uid() then 'owner'
              when app_role() = 'director' then 'director' end
  from feedback f where f.id = p_feedback
$$;

create or replace function feedback_todo()
returns table(id uuid, seq integer, body text, page text, page_title text, user_name text, created_at timestamptz, owner text)
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query select f.id, f.seq, f.body, f.page, f.page_title, u.name, f.created_at, (select x.name from app_user x where x.id = feedback_owner_of(f.id))
  from feedback f join app_user u on u.id = f.user_id
  where f.issue_number is null and f.tries < 10 and (f.tried_at is null or f.tried_at < now() - interval '10 minutes') order by f.created_at limit 10;
end $$;


-- 下面几处把 feedback_owner_id(f.page) 换成 feedback_owner_of(f.id)，其余与 v1.18.48 相同

CREATE OR REPLACE FUNCTION public.retry_feedback_issue(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f feedback;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_id for update;
  if not found then raise exception '没有这条反馈'; end if;
  if not (has_perm('feedback.route') or feedback_owner_of(f.id) = app_uid()) then
    raise exception '由这条反馈的负责人或有反馈分工权限的人重新提交' using errcode = '42501';
  end if;
  if f.issue_number is not null then raise exception '这条反馈已经转成议题 #%', f.issue_number; end if;
  if f.issue_gave_up_at is null then raise exception '这条反馈还在自动重试，不用重新提交'; end if;
  update feedback set tries = 0, tried_at = null, last_error = null, issue_gave_up_at = null, issue_retry_by = app_uid() where id = p_id;
  update feedback_reply set status = 'queued', tries = 0, tried_at = null, last_error = null
  where feedback_id = p_id and status = 'failed' and comment_id is null and last_error = feedback_no_issue_note();
  perform emit_event('feedback', p_id, 'issue_retry', 'failed', 'pending', jsonb_build_object('seq', f.seq));
end $function$;

CREATE OR REPLACE FUNCTION public.f_on_feedback_issue_failed(e object_event)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f feedback; u uuid; r record; txt text;
begin
  select * into f from feedback where id = e.obj_id;
  if not found then return; end if;
  txt := format('反馈转议题没有成功：第 %s 号反馈%s（原因：%s）。可在「反馈 › 分工」重新提交', f.seq,
    case when e.data->>'old_number' is not null then format('原来的议题 #%s 已不在本仓库', e.data->>'old_number') else format('试了 %s 次没能在 GitHub 建成议题', f.tries) end,
    coalesce(f.last_error, '未知'));
  for u in select x from (select feedback_owner_of(f.id) x union select * from f_perm_holders('feedback.route')) s where x is not null loop
    perform f_tell(u, txt, '#/feedback/routes', '去重新提交');
  end loop;
  for r in update feedback_reply set status = 'failed', last_error = feedback_no_issue_note(), tried_at = now()
           where feedback_id = f.id and status = 'queued' and comment_id is null returning author_id loop
    perform f_tell(r.author_id, format('反馈回复没有发出：第 %s 号反馈的议题没有建成，你的回复先不发。重新提交转议题成功后会自动补发', f.seq), '#/feedback', '查看反馈');
  end loop;
end $function$;

create or replace view api.feedback as
 SELECT f.id,
    f.seq,
    f.body,
    f.page,
    f.page_title,
    f.created_at,
    f.issue_number,
    f.issue_url,
    (f.user_id = app_uid()) AS mine,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = f.user_id)) AS user_name,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = o.oid)) AS owner_name,
    ((app_role() = 'director'::text) OR (o.oid = app_uid())) AS can_reply,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('id', r.id, 'body', r.body, 'close', r.close, 'status', r.status, 'tries', r.tries, 'last_error',
                CASE
                    WHEN ((app_role() = 'director'::text) OR (o.oid = app_uid())) THEN r.last_error
                    ELSE NULL::text
                END, 'comment_url', r.comment_url, 'created_at', r.created_at, 'sent_at', r.sent_at, 'author_role', r.author_role, 'author_name', ( SELECT app_user.name
                   FROM app_user
                  WHERE (app_user.id = r.author_id))) ORDER BY r.created_at) AS jsonb_agg
           FROM feedback_reply r
          WHERE (r.feedback_id = f.id)), '[]'::jsonb) AS replies,
    f.status,
    f.close_kind,
    f.adopt_state,
    ((f.status = 'closed'::text) AND (f.close_kind IS NULL)) AS needs_kind
   FROM (feedback f
     CROSS JOIN LATERAL ( SELECT feedback_owner_of(f.id) AS oid) o)
  WHERE ((app_role() IS NOT NULL) AND ((f.user_id = app_uid()) OR (app_role() = 'director'::text) OR (o.oid = app_uid())));

create or replace view api.feedback_issue_failed as
 SELECT f.id,
    f.seq,
    f.body,
    f.page,
    f.page_title,
    u.name AS user_name,
    o.name AS owner_name,
    f.tries,
    f.last_error,
    f.issue_gave_up_at AS gave_up_at,
    (has_perm('feedback.route'::text) OR (feedback_owner_of(f.id) = app_uid())) AS can_retry
   FROM ((feedback f
     JOIN app_user u ON ((u.id = f.user_id)))
     LEFT JOIN app_user o ON ((o.id = feedback_owner_of(f.id))))
  WHERE ((f.issue_number IS NULL) AND (f.issue_gave_up_at IS NOT NULL) AND (app_uid() IS NOT NULL) AND (has_perm('feedback.route'::text) OR (feedback_owner_of(f.id) = app_uid())));

create or replace view todo_src_f_feedback as
 SELECT x.uid AS user_id,
    'f_feedback_issue_failed'::text AS kind,
    'feedback'::text AS obj_kind,
    f.id AS obj_id,
    format('反馈第 %s 号没能转成议题，待重新提交'::text, f.seq) AS title,
    '#/feedback/routes'::text AS link,
    f.issue_gave_up_at AS since,
    NULL::date AS due
   FROM (feedback f
     CROSS JOIN LATERAL ( SELECT feedback_owner_of(f.id) AS uid
        UNION
         SELECT f_perm_holders.f_perm_holders
           FROM f_perm_holders('feedback.route'::text) f_perm_holders(f_perm_holders)) x)
  WHERE ((f.issue_number IS NULL) AND (f.issue_gave_up_at IS NOT NULL) AND (x.uid IS NOT NULL));

create or replace view todo_src_t1_wait as
 SELECT pu.user_id,
    'labor_confirm'::text AS kind,
    'labor_entry'::text AS obj_kind,
    e.id AS obj_id,
    format('%s %s 劳务 %s 待确认'::text, COALESCE(pr.name, ''::text), to_char((e.month)::timestamp with time zone, 'YYYY-MM'::text), todo_money(e.amount)) AS title,
    '#/staff/salary'::text AS link,
    e.proposed_at AS since,
    NULL::date AS due
   FROM ((labor_entry e
     LEFT JOIN person pr ON ((pr.id = e.person_id)))
     JOIN todo_perm_user pu ON ((pu.perm = 'salary.manage'::text)))
  WHERE (e.status = 'pending'::text)
UNION ALL
 SELECT pu.user_id,
    'outcome_check'::text AS kind,
    'outcome'::text AS obj_kind,
    o.id AS obj_id,
    format('%s 提交的 %s 级成果待核对'::text, COALESCE(( SELECT project.name
           FROM project
          WHERE (project.id = o.project_id)), '研究单元'::text), o.level) AS title,
    '#/outcome'::text AS link,
    o.submitted_at AS since,
    NULL::date AS due
   FROM (outcome o
     JOIN todo_perm_user pu ON ((pu.perm = 'budget.evaluate'::text)))
  WHERE (o.checked_at IS NULL)
UNION ALL
 SELECT u.id AS user_id,
    'line_rejected'::text AS kind,
    'budget_line'::text AS obj_kind,
    l.id AS obj_id,
    format('%s 的预算行「%s」被驳回，待调整：%s'::text, p.name, l.purpose, COALESCE(l.reject_note, ''::text)) AS title,
    format('#/topic/%s/budget/%s'::text, p.id, b.year) AS link,
    l.rejected_at AS since,
    NULL::date AS due
   FROM ((((project_budget_line l
     JOIN project_budget b ON ((b.id = l.budget_id)))
     JOIN project p ON ((p.id = b.project_id)))
     JOIN budget_year y ON (((y.year = b.year) AND (y.stage = 'fixed'::text))))
     JOIN app_user u ON ((u.active AND line_adjuster(l.id, u.id))))
  WHERE ((l.rejected_at IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM budget_line_adjust a
          WHERE ((a.line_id = l.id) AND (a.status = 'pending'::text))))))
UNION ALL
 SELECT pu.user_id,
    'line_adjust'::text AS kind,
    'budget_line'::text AS obj_kind,
    a.line_id AS obj_id,
    format('%s 提交的驳回行调整「%s」待审'::text, COALESCE(( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = a.submitted_by)), ''::text), a.purpose) AS title,
    format('#/budget-year/%s/04'::text, b.year) AS link,
    a.submitted_at AS since,
    NULL::date AS due
   FROM (((budget_line_adjust a
     JOIN project_budget_line l ON ((l.id = a.line_id)))
     JOIN project_budget b ON ((b.id = l.budget_id)))
     JOIN todo_perm_user pu ON ((pu.perm = 'budget.issue'::text)))
  WHERE (a.status = 'pending'::text)
UNION ALL
 SELECT u.id AS user_id,
    'fixed_change'::text AS kind,
    'fixed_change'::text AS obj_kind,
    c.id AS obj_id,
    format('%s %s 年核定数由 %s 调整为 %s，决议已生效，待执行'::text, p.name, c.year, todo_money(c.amount_from), todo_money(c.amount_to)) AS title,
    '#/council'::text AS link,
    c.requested_at AS since,
    NULL::date AS due
   FROM ((fixed_change c
     JOIN project p ON ((p.id = c.project_id)))
     JOIN app_user u ON ((u.active AND (u.role = 'director'::text))))
  WHERE (c.status = 'approved'::text)
UNION ALL
 SELECT pu.user_id,
        CASE
            WHEN (ch.status = 'pending'::text) THEN 'change_confirm'::text
            ELSE 'change_record'::text
        END AS kind,
    'fund_card'::text AS obj_kind,
    ch.card_id AS obj_id,
    format('%s 的预算变更%s：%s'::text, COALESCE(( SELECT fund_card.name
           FROM fund_card
          WHERE (fund_card.id = ch.card_id)), '经费卡'::text),
        CASE
            WHEN (ch.status = 'pending'::text) THEN '待确认'::text
            ELSE '已报发规办，待登记批复'::text
        END, ch.reason) AS title,
    ('#/card/'::text || ch.card_id) AS link,
    ch.created_at AS since,
    NULL::date AS due
   FROM (budget_change ch
     JOIN todo_perm_user pu ON ((pu.perm =
        CASE
            WHEN (ch.status = 'pending'::text) THEN 'change.confirm'::text
            ELSE 'change.record'::text
        END)))
  WHERE (ch.status = ANY (ARRAY['pending'::text, 'filed'::text]))
UNION ALL
 SELECT u.id AS user_id,
    'director_decide'::text AS kind,
    'admission'::text AS obj_kind,
    a.id AS obj_id,
    format('加入申请：%s，联席会议已推荐，待决定是否接收'::text, a.name) AS title,
    '#/members'::text AS link,
    a.created_at AS since,
    NULL::date AS due
   FROM (admission a
     JOIN app_user u ON ((u.active AND (u.role = 'director'::text))))
  WHERE (a.status = 'recommended'::text)
UNION ALL
 SELECT u.id AS user_id,
    'director_decide'::text AS kind,
    'motion'::text AS obj_kind,
    m.id AS obj_id,
    format('第 %s 号议题「%s」已生效，待决定%s'::text, m.seq, m.title,
        CASE m.ref_kind
            WHEN 'removal'::text THEN '是否退组'::text
            ELSE '是否免去助理岗位'::text
        END) AS title,
    ('#/motion/'::text || m.id) AS link,
    m.effective_at AS since,
    NULL::date AS due
   FROM (motion m
     JOIN app_user u ON ((u.active AND (u.role = 'director'::text))))
  WHERE ((m.status = 'effective'::text) AND (m.ref_kind = ANY (ARRAY['removal'::text, 'assist_removal'::text])) AND (m.director_decision IS NULL))
UNION ALL
 SELECT r.user_id,
    'assist_overdue'::text AS kind,
    'gh_issue'::text AS obj_kind,
    NULL::uuid AS obj_id,
    format('议题 #%s %s 已逾期 %s 天'::text, r.issue, "left"(COALESCE(r.title, ''::text), 40), (ceil(r.overdue_days))::integer) AS title,
    '#/tasks/rotation'::text AS link,
    r.started_at AS since,
    ((r.due_at AT TIME ZONE 'Asia/Shanghai'::text))::date AS due
   FROM (assist_rows() r(id, issue, title, url, login, user_id, started_at, due_at, finished_at, finish_kind, paused, on_time, overdue_days, hours_left, period_start)
     JOIN app_user u ON (((u.id = r.user_id) AND u.active)))
  WHERE ((r.finished_at IS NULL) AND (r.overdue_days > (0)::numeric))
UNION ALL
 SELECT d.id AS user_id,
    'assist_overdue'::text AS kind,
    'person'::text AS obj_kind,
    NULL::uuid AS obj_id,
    format('%s 有 %s 个议题逾期'::text, au.name, x.n) AS title,
    '#/tasks/rotation'::text AS link,
    x.since,
    NULL::date AS due
   FROM ((( SELECT r.user_id,
            count(*) AS n,
            min(r.started_at) AS since
           FROM assist_rows() r(id, issue, title, url, login, user_id, started_at, due_at, finished_at, finish_kind, paused, on_time, overdue_days, hours_left, period_start)
          WHERE ((r.finished_at IS NULL) AND (r.overdue_days > (0)::numeric))
          GROUP BY r.user_id) x
     JOIN app_user au ON ((au.id = x.user_id)))
     JOIN app_user d ON ((d.active AND (d.role = 'director'::text))))
UNION ALL
 SELECT pu.user_id,
    'person_pending'::text AS kind,
    'person'::text AS obj_kind,
    p.id AS obj_id,
    format('%s 已用飞书登录，待确认在岗或并入已有档案'::text, p.name) AS title,
    '#/people'::text AS link,
    p.created_at AS since,
    NULL::date AS due
   FROM (person p
     JOIN todo_perm_user pu ON ((pu.perm = 'people.manage'::text)))
  WHERE ((p.status = 'pending'::text) AND (p.ignored_at IS NULL))
UNION ALL
 SELECT o.oid AS user_id,
    'feedback_reply'::text AS kind,
    'feedback'::text AS obj_kind,
    f.id AS obj_id,
    format('第 %s 号反馈待回复：%s'::text, f.seq, "left"(replace(f.body, '
'::text, ' '::text), 40)) AS title,
    '#/feedback'::text AS link,
    f.created_at AS since,
    NULL::date AS due
   FROM ((feedback f
     CROSS JOIN LATERAL ( SELECT feedback_owner_of(f.id) AS oid) o)
     JOIN app_user u ON (((u.id = o.oid) AND u.active)))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM feedback_reply r
          WHERE (r.feedback_id = f.id))))
UNION ALL
 SELECT pu.user_id,
    'unit_key_due'::text AS kind,
    'unit'::text AS obj_kind,
    k.project_id AS obj_id,
    format('%s 的 API key 待更换（%s）'::text, COALESCE(( SELECT project.name
           FROM project
          WHERE (project.id = k.project_id)), '研究单元'::text), COALESCE(k.who, '名单变动'::text)) AS title,
    '#/resource/api'::text AS link,
    k.since,
    NULL::date AS due
   FROM (unit_key_due k
     JOIN todo_perm_user pu ON ((pu.perm = 'secret.manage'::text)))
UNION ALL
 SELECT pu.user_id,
    'cluster_request'::text AS kind,
    'cluster_request'::text AS obj_kind,
    c.id AS obj_id,
    format('%s 申请集群账号 %s，已等 %s 小时'::text, COALESCE(( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = c.user_id)), ''::text), c.username, (floor((EXTRACT(epoch FROM (now() - c.created_at)) / (3600)::numeric)))::integer) AS title,
    '#/resource/cluster'::text AS link,
    c.created_at AS since,
    NULL::date AS due
   FROM (cluster_request c
     JOIN todo_perm_user pu ON ((pu.perm = 'resource.grant'::text)))
  WHERE ((c.status = 'open'::text) AND (c.created_at < (now() - make_interval(hours => pp_int('todo_cluster_wait_hours'::text, 24)))))
UNION ALL
 SELECT p.owner_id AS user_id,
    'recruit_interest'::text AS kind,
    'unit'::text AS obj_kind,
    p.id AS obj_id,
    format('%s 想加入研究单元「%s」'::text, COALESCE(( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = i.user_id)), ''::text), p.name) AS title,
    ('#/unit/'::text || p.id) AS link,
    i.created_at AS since,
    NULL::date AS due
   FROM ((recruit_interest i
     JOIN project p ON (((p.id = i.project_id) AND p.active AND p.recruiting)))
     JOIN app_user u ON (((u.id = p.owner_id) AND u.active)))
  WHERE (i.status = 'open'::text)
UNION ALL
 SELECT u.id AS user_id,
    'promotion_review'::text AS kind,
    'promotion'::text AS obj_kind,
    pm.id AS obj_id,
    format('第 %s 号宣传申请待审批'::text, pm.seq) AS title,
    '#/promotion'::text AS link,
    pm.created_at AS since,
    NULL::date AS due
   FROM (promotion pm
     JOIN app_user u ON ((u.active AND ((u.id = promotion_approver()) OR ((promotion_approver() IS NULL) AND (u.role = 'director'::text))))))
  WHERE (pm.status = 'pending'::text);

-- ---------- 四、采纳币只在真采纳时发 ----------
create or replace function assist_issue_event(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare n int := (p->>'number')::int; a text := p->>'action'; r text := nullif(p->>'state_reason', ''); i assist_item; f record; pr boolean;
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
      -- 反馈议题以「完成」关闭：在正则里选过已修复 / 已采纳的照旧；没选过的，有关联且已合并的 PR 才记已修复；
      -- 都没有的只关闭、不记关闭方式，由负责人在正则里选。采纳币统一由 feedback.closed 事件（z_feedback_closed_award）发
      pr := exists (select 1 from gh_pr g where n = any (g.issues) and g.merged_at is not null);
      for f in select id, close_kind from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', case when f.close_kind in ('fixed', 'adopted') then f.close_kind when pr then 'fixed' end);
      end loop;
    end if;
    return;
  end if;
  if a = 'reopened' then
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

-- 已关闭、还没有关闭方式的反馈：负责人或中心负责人选一个（选已修复 / 已采纳的发采纳币）
create or replace function feedback_set_close_kind(p_feedback uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback for update;
  if not found then raise exception '没有这条反馈'; end if;
  if feedback_reply_role(p_feedback) is null then raise exception '只有这条反馈的负责人和中心负责人可以选关闭方式' using errcode = '42501'; end if;
  if f.status <> 'closed' or f.close_kind is not null then raise exception '只有已关闭、还没选关闭方式的反馈可以选'; end if;
  if p_kind is null or p_kind not in ('fixed', 'adopted', 'wontfix', 'duplicate') then raise exception '关闭方式只能是已修复、已采纳、不需要改、重复'; end if;
  perform feedback_set_status(p_feedback, 'closed', p_kind);
end $$;
select expose('feedback_set_close_kind(uuid, text)');

-- 只列这次上线以后关闭的（以前没有关闭方式的旧反馈不翻出来）
insert into path_param (key, value) values ('feedback_kind_from', to_jsonb(now())) on conflict (key) do nothing;

create or replace view todo_src_q_feedback_kind as
  select o.oid as user_id, 'feedback_kind'::text as kind, 'feedback'::text as obj_kind, f.id as obj_id,
         left(format('第 %s 号反馈已在 GitHub 以完成关闭，没有关联的合并 PR，请选关闭方式：%s', f.seq, replace(f.body, E'\n', ' ')), 200) as title,
         '#/feedback'::text as link, f.closed_at as since, null::date as due
  from feedback f cross join lateral (select feedback_owner_of(f.id) as oid) o
  join app_user u on u.id = o.oid and u.active
  where f.status = 'closed' and f.close_kind is null and f.issue_number is not null
    and f.closed_at >= coalesce((select (value #>> '{}')::timestamptz from path_param where key = 'feedback_kind_from'), now());

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('feedback_kind', '选关闭方式', 'warn', '选择', 122, '反馈待选关闭方式 {n} 条')
on conflict (kind) do nothing;

select rebuild_my_todo();
