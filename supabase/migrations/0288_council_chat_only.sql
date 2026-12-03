-- 联席会议的群消息只发联席会议群，不再发全员大群（2026-12-03）：联席会议只有成员参加，开会前 72 小时的通知、签到卡片发到全员大群后，
-- 非成员点链接进了会议现场并签到（12-03 那一场有 6 名非成员误签到）。
--   一、联席会议的通知（开会前 72 小时的通知和议程、72 小时内的改期通知、取消通知、开会签到卡片）和研究单元在线表决通过的成立公告，
--       一律只发联席会议群（中心负责人在「联席会议」页选定的群，council_chat()），不发全员大群。研讨会、讲座的照旧。
--   二、没选联席会议群的：不发全员大群，改为私信有表决权的成员（council_voter）和中心负责人，并在数据库日志里记一条说明。
--   做法：发件对象写作 council，由 session_post 换成联席会议群或上述各人；会议的发件对象由 session_targets 给出，联席会议给 council。

-- 发件：对象 council 换成联席会议群；没选群的私信有表决权的成员和中心负责人（记下收件人，取件时按收件人重新定目标）
create or replace function session_post(p_targets text[], p_text text, p_url text default null, p_btn text default null, p_card jsonb default null, p_ref jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare t text; c text; k int;
  pl jsonb := jsonb_strip_nulls(jsonb_build_object('text', p_text, 'url', p_url, 'btn', p_btn, 'card', session_card_clean(p_card), 'ref', p_ref, 'by', '正则', 'at', to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')));
begin
  foreach t in array coalesce(p_targets, '{}') loop
    if t <> 'council' then
      insert into feishu_outbox (target, payload) values (t, pl);
      continue;
    end if;
    c := council_chat();
    if c is not null then
      insert into feishu_outbox (target, payload) values (c, pl);
      continue;
    end if;
    insert into feishu_outbox (target, payload, user_id)
    select coalesce(u.feishu_union_id, u.feishu_open_id), pl, u.id from app_user u
    where u.active and (council_voter(u.id) or u.role = 'director') and coalesce(u.feishu_union_id, u.feishu_open_id) is not null
    order by u.id;
    get diagnostics k = row_count;
    raise log '没选联席会议群：联席会议的消息不发全员群，私信有表决权的成员和中心负责人 % 人：%', k, left(coalesce(p_text, ''), 60);
  end loop;
end $$;

-- 发到哪些群：研讨会发本研讨会的群（选了的话）和大群；讲座只发大群；联席会议只发联席会议群（没选的私信成员，见 session_post）
create or replace function session_targets(p_session uuid) returns text[] language sql stable security definer set search_path = public as $$
  select case when m.kind = 'council' then array['council'] when m.kind = 'seminar' and sm.chat_id is not null then array[sm.chat_id, 'group'] else array['group'] end
  from meeting_session m left join seminar sm on sm.code = m.seminar where m.id = p_session
$$;

-- 征稿（研讨会）、联席会议通知、截止提醒、议程、讲座预告：讲座预告发大群，其余按 session_targets
create or replace function session_card_send(p_session uuid, p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session;
  perform session_post(case when p_kind = 'preview' then array['group'] else session_targets(m.id) end,
    session_card_text(m.id, p_kind),
    case when m.kind = 'seminar' then '#/seminar/' || m.seminar when m.kind = 'council' then '#/council' end,
    case when m.kind = 'seminar' then '查看研讨会' when m.kind = 'council' then '查看联席会议' end,
    session_card_json(m.id, p_kind), jsonb_build_object('session', m.id, 'kind', p_kind));
end $$;

create or replace function session_notify_change(p_session uuid, p_old_start timestamptz, p_old_cfp timestamptz) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; soon boolean;
begin
  select * into m from meeting_session where id = p_session for update;
  -- 原来或现在的时间在 72 小时内的才通知；更远的不发，到时的通知写的就是新的时间
  soon := session_soon(least(m.starts_at, p_old_start));
  if m.kind in ('seminar','council') then
    -- 征稿（联席会议通知）还没发的，发出时就是新的时间，不另发更改
    if m.cfp_sent_at is null or (m.starts_at is not distinct from p_old_start and m.cfp_until is not distinct from p_old_cfp) then return; end if;
    if m.cfp_until is distinct from p_old_cfp then update meeting_session set cfp_basis = app_now(), remind_sent_at = null where id = m.id; end if;
    -- 改到 72 小时以外的，到时重发征稿
    if not session_soon(m.starts_at) then update meeting_session set cfp_sent_at = null, cfp_basis = null, remind_sent_at = null where id = m.id; end if;
    if not soon then return; end if;
    if m.kind = 'seminar' then
      perform session_post(session_targets(m.id), format('研讨会时间更改：%s改为 %s（北京时间）召开，时长 %s 分钟；报告截止 %s（北京时间）。原定 %s 召开、%s 截止。',
        session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until), bj_at(p_old_start), bj_at(p_old_cfp)), '#/seminar/' || m.seminar, '查看研讨会');
    else
      perform session_post(session_targets(m.id), format('联席会议时间更改：联席会议改为 %s（北京时间）召开，时长 %s 分钟。原定 %s。', bj_at(m.starts_at), m.minutes, bj_at(p_old_start)), '#/council', '查看联席会议');
    end if;
  elsif m.kind = 'lecture' then
    -- 头一回定下时间的不算更改；改到另一天的，预告重发
    if p_old_start is null or m.starts_at is not distinct from p_old_start then return; end if;
    if (p_old_start at time zone 'Asia/Shanghai')::date <> m.held_on then update meeting_session set preview_sent_at = null where id = m.id; end if;
    if not soon then return; end if;
    perform session_post(array['group'], format('讲座时间更改：周日讲座改为 %s（北京时间）%s。原定 %s。', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, bj_at(p_old_start)));
  end if;
end $$;

-- 取消通知：因为没有报告申请取消的，不说「已接收的阶段稿可等下一场」，说下一场照常征稿（有排好的附时间）
create or replace function session_notify_cancel(p_session uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; nx meeting_session; why text := case when nullif(btrim(coalesce(p_reason, '')), '') is not null then '原因：' || btrim(p_reason) || '。' else '' end; tail text;
begin
  select * into m from meeting_session where id = p_session;
  -- 只通知 72 小时内的；研讨会、联席会议还没发过通知的也不发
  if m.kind = 'seminar' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    if btrim(coalesce(p_reason, '')) = '本场截止时没有报告申请' then
      select * into nx from meeting_session where kind = 'seminar' and seminar = m.seminar and status = 'scheduled' and starts_at > m.starts_at order by starts_at limit 1;
      tail := '下一场照常征稿' || coalesce('，定于 ' || bj_at(nx.starts_at) || '（北京时间）', '') || '。';
    else
      tail := '已接收的阶段稿可等下一场，或交给其他研讨会。';
    end if;
    perform session_post(session_targets(m.id), format('研讨会取消：原定 %s（北京时间）的%s取消。%s%s', bj_at(m.starts_at), session_name(m.kind, m.seminar), why, tail), '#/seminar/' || m.seminar, '查看研讨会');
  elsif m.kind = 'council' and m.cfp_sent_at is not null and session_soon(m.starts_at) then
    perform session_post(session_targets(m.id), format('联席会议取消：原定 %s（北京时间）的联席会议取消。%s议程上的议题转到下次会议。', bj_at(m.starts_at), why), '#/council', '查看联席会议');
  elsif m.kind = 'lecture' and (session_soon(m.starts_at) or (m.starts_at is null and m.held_on <= app_today() + 3)) then
    perform session_post(array['group'], format('讲座取消：原定 %s 的周日讲座取消。%s', case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, why));
  end if;
end $$;

-- 研究单元在线表决通过的成立公告：发联席会议群，不发全员群
do $$
declare d text := pg_get_functiondef('public.motion_apply(uuid, text)'::regprocedure); n text;
begin
  n := replace(d, $a$perform notify_group(format('研究单元成立：研究单元「%s」经联席会议在线表决通过$a$,
                  $b$perform session_post(array['council'], format('研究单元成立：研究单元「%s」经联席会议在线表决通过$b$);
  if n = d then raise exception 'motion_apply 没有改上'; end if;
  execute n;
end $$;
