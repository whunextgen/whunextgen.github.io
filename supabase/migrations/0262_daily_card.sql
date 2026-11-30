-- 每日卡片（中心负责人 2026-11-30 批准）：每天北京时间 9 点，正则私信每位在岗成员一张卡片（与征稿、签到卡片同一套样式），
-- 内容：一、当日三项（与「我的事项 · 当日」相同：修订草稿、当日抽到的推进质疑、当日抽到要审阅的快照，做没做、各记多少）；
-- 二、今天的会（讲座、各研讨会、联席会议）：时间和会议链接（Zoom 会给会议号和密码），签到仍在会上；
-- 三、48 小时内截止的：研讨会报告截止、本回合快照、登记日（双周表、研究单元申请只在每期第一天办）；
-- 四、待我办理：待表决、待附议、待接收的投稿、待记入的质疑草稿、学期考核待出具意见、派给本人的任务；
-- 五、一行账：昨天得的名义币、本回合还剩几天。按钮「打开我的事项」。没有内容的部分不放。
--   总开关 path_param daily_card，默认关；关着的日子一条也不发。中心负责人先看样子（preview_daily_card）再打开。
--   每人每天至多一张；停用、没有飞书账号的不发；成员可以在「我的事项」关掉（默认收）。时间按 app_now()/app_today()，可以模拟。

insert into path_param (key, value) values ('daily_card', '"off"') on conflict (key) do nothing;

create table daily_card_optout (
  user_id uuid primary key references app_user(id),
  at      timestamptz not null default now()
);
create table daily_card_sent (
  user_id  uuid not null references app_user(id),
  day      date not null,
  outbox_id bigint,
  sent_at  timestamptz not null default now(),
  primary key (user_id, day)
);
select seal('daily_card_optout', 'daily_card_sent');

-- 本人收不收每日卡片
create function set_daily_card(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if coalesce(p_on, true) then delete from daily_card_optout where user_id = app_uid();
  else insert into daily_card_optout (user_id) values (app_uid()) on conflict do nothing; end if;
end $$;
create view api.daily_card_pref as
  select not exists (select 1 from daily_card_optout o where o.user_id = app_uid()) as on,
         (select value #>> '{}' from path_param where key = 'daily_card') = 'on' as running
  where app_uid() is not null;
grant select on api.daily_card_pref to app_api;

-- 中心负责人打开或关上每天的发送
create function set_daily_card_running(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人打开或关上' using errcode = '42501'; end if;
  update path_param set value = to_jsonb(case when p_on then 'on' else 'off' end) where key = 'daily_card';
end $$;

-- 某人某天的卡片（标题、分项、几块列表、按钮）；文字版另取
create function daily_card_json(p_user uuid, p_day date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u app_user; per date := token_period(p_day); units uuid[]; sections jsonb := '[]'; items text[]; q query; qp project; s snapshot; sp project;
  daily_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'daily'); review_amt text := (select trim_scale(amount)::text from coin_task_rule where code = 'review_note');
  r record; n int; reg date; earned numeric; left_days int;
begin
  select * into u from app_user where id = p_user;
  if not found then return null; end if;
  select coalesce(array_agg(p.id), '{}') into units from project p where p.layer = 'paper' and p.active and not p.proposed
    and (p.owner_id = p_user or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p_user and m.left_on is null));
  -- 一、当日三项
  items := '{}';
  if cardinality(units) > 0 then
    items := items || format('修订草稿：%s（日常登记，记 %s 名义币）', case when exists (select 1 from daily_rev where user_id = p_user and day = p_day) then '已登记' else '还没登记' end, daily_amt);
  end if;
  select * into q from query where id = today_pick_query(p_user, p_day);
  if found then
    select * into qp from project where id = q.project_id;
    items := items || format('推进质疑：%s · %s「%s」：%s（回应后按队伍分 16 名义币）', qp.name, axis_label(q.axis), left(q.body, 30),
      case when exists (select 1 from daily_rev where user_id = p_user and day = p_day and query_id = q.id) then '今天已推进' else '今天还没推进' end);
  end if;
  select * into s from snapshot where id = today_pick_snapshot(p_user, p_day);
  if found then
    select * into sp from project where id = s.project_id;
    items := items || format('审阅快照：%s 第 %s 次快照：%s（写点评，记 %s 名义币）', sp.name, s.seq,
      case when exists (select 1 from review_note where author_id = p_user and day = p_day) then '已提交意见' else '还没提交意见' end, review_amt);
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '当日三项', 'items', to_jsonb(items))); end if;
  -- 二、今天的会：讲座、研讨会人人可去；联席会议给有表决权的、中心负责人和中心助理
  items := '{}';
  for r in select m.* from meeting_session m where m.held_on = p_day and m.status in ('scheduled','open')
             and (m.kind <> 'council' or council_voter(p_user) or u.role = 'director' or user_perm(p_user, 'budget.evaluate'))
           order by m.starts_at nulls last loop
    items := items || concat_ws(' · ', coalesce(to_char(r.starts_at at time zone 'Asia/Shanghai', 'HH24:MI'), '时间未定'), session_short(r.kind, r.seminar) || coalesce('：' || r.theme, ''),
      case when session_meet_url(r.id) is not null then '会议链接 ' || session_meet_url(r.id) end,
      case when r.zoom_id is not null then 'Zoom 会议号 ' || r.zoom_id || coalesce('，密码 ' || r.zoom_pwd, '') end);
  end loop;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '今天的会（签到在会上）', 'items', to_jsonb(items))); end if;
  -- 三、48 小时内截止的
  items := '{}';
  for r in select m.* from meeting_session m where m.kind = 'seminar' and m.status = 'scheduled' and m.cfp_sent_at is not null
             and m.cfp_until > app_now() and m.cfp_until <= app_now() + interval '48 hours' order by m.cfp_until loop
    items := items || format('%s的报告 %s 截止（北京时间）', session_name(r.kind, r.seminar), bj_at(r.cfp_until));
  end loop;
  if cardinality(units) > 0 and per + 13 <= p_day + 1
     and exists (select 1 from unnest(units) x where not exists (select 1 from snapshot sn where sn.project_id = x and sn.period_start = per)) then
    items := items || format('本回合快照 %s 截止：所在研究单元还有没交的', bj_day(per + 13));
  end if;
  -- 登记日：每期第一天；今天起两天内（48 小时内开始）的
  reg := (select min(x) from generate_series(p_day, p_day + 2, interval '1 day') g(t), lateral (select g.t::date as x) y where token_period(x) = x);
  if reg is not null then
    if exists (select 1 from project p where p.owner_id = p_user and p.layer = 'paper' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = reg)) then
      items := items || format('双周表登记日 %s：只在这一天登记，不补登', bj_day(reg));
    end if;
    if user_rank_at_least(p_user, 'assistant') then items := items || format('研究单元申请 %s：只在这一天办理', bj_day(reg)); end if;
  end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '48 小时内截止', 'items', to_jsonb(items))); end if;
  -- 四、待我办理
  items := '{}';
  select count(*) into n from motion m where m.status = 'voting' and m.online and motion_can_vote(m.id, p_user)
    and not exists (select 1 from motion_vote v where v.motion_id = m.id and v.round = m.round and v.user_id = p_user);
  if n > 0 then items := items || format('待表决（会外）%s 项', n); end if;
  select count(*) into n from motion m where m.status = 'proposed' and m.proposer_id <> p_user and council_voter(p_user) and not (p_user = any(m.subjects));
  if n > 0 then items := items || format('待附议 %s 项', n); end if;
  select count(*) into n from snapshot_pitch x join snapshot sn on sn.id = x.snapshot_id
    where x.status = 'pending' and sn.period_start = per and exists (select 1 from seminar_organizer o where o.seminar = x.seminar and o.user_id = p_user);
  if n > 0 then items := items || format('待决定接收的投稿 %s 份', n); end if;
  select count(*) into n from query_draft d join snapshot_pitch x on x.id = d.pitch_id
    where d.status = 'pending' and exists (select 1 from seminar_organizer o where o.seminar = x.seminar and o.user_id = p_user);
  if n > 0 then items := items || format('待记入的质疑草稿 %s 条', n); end if;
  select count(*) into n from term_reviewer t join term_review r2 on r2.id = t.review_id where t.user_id = p_user and t.signed_at is null and r2.status = 'open';
  if n > 0 then items := items || format('学期考核待出具意见 %s 份', n); end if;
  select count(*) into n from task t where t.assignee = p_user and t.status = 'open';
  if n > 0 then items := items || format('派给本人的任务 %s 项', n); end if;
  if cardinality(items) > 0 then sections := sections || jsonb_build_array(jsonb_build_object('title', '待我办理', 'items', to_jsonb(items))); end if;
  -- 五、一行账
  select coalesce(sum(a.amount), 0) into earned from coin_task_award a where a.user_id = p_user and (a.created_at at time zone 'Asia/Shanghai')::date = p_day - 1;
  left_days := per + 13 - p_day + 1;
  return jsonb_build_object('title', '今日 · ' || bj_day(p_day), 'tone', 'fyi', 'tag', '每日',
    'fields', jsonb_build_array(jsonb_build_array('昨天得名义币', trim_scale(earned)::text), jsonb_build_array('本回合还剩', left_days || ' 天')),
    'sections', sections,
    'buttons', jsonb_build_array(jsonb_build_object('text', '打开我的事项', 'url', '#/', 'primary', true)));
end $$;

-- 文字版（卡片发不出时用）
create function daily_card_text(p_card jsonb) returns text language sql immutable as $$
  select concat_ws(E'\n', '每日：' || (p_card->>'title'),
    (select string_agg(s->>'title' || E'：\n' || (select string_agg('· ' || i, E'\n') from jsonb_array_elements_text(s->'items') i), E'\n') from jsonb_array_elements(p_card->'sections') s),
    format('昨天得名义币 %s，本回合还剩 %s', p_card->'fields'->0->>1, p_card->'fields'->1->>1))
$$;

-- 中心负责人看某人今天的卡片（不发）
create function preview_daily_card(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人预览' using errcode = '42501'; end if;
  c := daily_card_json(p_user, app_today());
  if c is null then raise exception '人员不存在'; end if;
  return jsonb_build_object('card', session_card_clean(c), 'text', daily_card_text(c));
end $$;

-- 定时任务：开关打开、北京时间 9 点以后，给今天还没收到的每位在岗成员发一张；每人每天至多一张
create function daily_card_tick() returns int language plpgsql security definer set search_path = public as $$
declare u record; c jsonb; oid text; v_id bigint; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (select value #>> '{}' from path_param where key = 'daily_card') is distinct from 'on' then return 0; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' then return 0; end if;
  for u in select a.id, coalesce(a.feishu_union_id, a.feishu_open_id) as oid from app_user a
           where a.active and coalesce(a.feishu_union_id, a.feishu_open_id) is not null
             and not exists (select 1 from daily_card_optout o where o.user_id = a.id)
             and not exists (select 1 from daily_card_sent d where d.user_id = a.id and d.day = app_today())
           order by a.id limit 200 loop
    c := daily_card_json(u.id, app_today());
    insert into feishu_outbox (target, payload, user_id)
    values (u.oid, jsonb_build_object('text', daily_card_text(c), 'card', session_card_clean(c), 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')), u.id)
    returning id into v_id;
    insert into daily_card_sent (user_id, day, outbox_id) values (u.id, app_today(), v_id);
    k := k + 1;
  end loop;
  return k;
end $$;

select expose('set_daily_card(boolean)', 'set_daily_card_running(boolean)', 'preview_daily_card(uuid)', 'daily_card_tick()');
revoke all on function daily_card_json(uuid, date) from public;
revoke all on function daily_card_text(jsonb) from public;
