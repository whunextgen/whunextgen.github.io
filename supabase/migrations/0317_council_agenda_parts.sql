-- 联席会议议程分三部分（2026-12-09，中心负责人）：每次联席会议的议程固定为
--   一、决议执行汇报（秘书岗）：已生效的决议，由秘书岗逐项汇报执行进度和下一步计划；没汇报过的注明「未汇报」。
--       汇报为已完成的，在下一次会议上报告一次，此后不再列入
--   二、在线表决情况：在线表决的议题，只通报、不在会上表决。正在表决的（已投人数和通过条件，表决结束前不公开各选项票数），
--       已附议、等待开始的（如研究单元申请等课题负责人同意），上次会议以来有结果的（已生效、未通过、被否决、否决期内）
--   三、其他议程：已附议、待会上表决的议题（即原来的自动议程 council_agenda，会上表决照旧按它挂会、开放表决）
-- 秘书岗即有 budget.evaluate 权限的在用账号（中心助理、科研助理）；中心负责人也可以填。
-- 72 小时通知发出时，私信秘书岗：上次会议以来还没有汇报的决议，请开会前到议题页「执行进度」填写。
-- 研讨会的议程不变。

-- ---------- 决议执行进度：只追加，每份决议最新的一条为当前状态 ----------
create table motion_progress (
  id        uuid primary key default gen_random_uuid(),
  seq       bigint generated always as identity,          -- 同一时刻的几条按先后
  motion_id uuid not null references motion(id) on delete cascade,
  state     text not null check (state in ('not_started','in_progress','done','blocked')),
  progress  text not null check (length(btrim(progress)) between 1 and 2000),
  plan      text check (plan is null or length(plan) <= 2000),
  by_id     uuid not null references app_user(id),
  at        timestamptz not null default now()
);
create index motion_progress_motion on motion_progress (motion_id, at desc, seq desc);
select seal('motion_progress');
create trigger audit after insert or update or delete on motion_progress for each row execute function trg_audit();

create function motion_state_label(p_state text) returns text language sql immutable as $$
  select case p_state when 'not_started' then '未开始' when 'in_progress' then '进行中' when 'done' then '已完成' when 'blocked' then '受阻' else '未汇报' end
$$;

-- 一行纯文本：空白压成一个空格，过长的截断
create function text_flat(p text, p_len int) returns text language sql immutable as $$
  select case when p is null or btrim(p) = '' then null
              when length(regexp_replace(btrim(p), '\s+', ' ', 'g')) > p_len then left(regexp_replace(btrim(p), '\s+', ' ', 'g'), p_len - 1) || '…'
              else regexp_replace(btrim(p), '\s+', ' ', 'g') end
$$;

-- 秘书岗或中心负责人填写执行进度
create function report_motion_progress(p_motion uuid, p_state text, p_progress text, p_plan text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m motion; pr text := btrim(coalesce(p_progress, '')); pl text := nullif(btrim(coalesce(p_plan, '')), ''); v uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not council_chair() then raise exception '决议执行进度由秘书岗（中心助理、科研助理）或中心负责人填写' using errcode = '42501'; end if;
  select * into m from motion where id = p_motion;
  if not found then raise exception '议题不存在'; end if;
  if m.status <> 'effective' or m.mtype <> 'main' then raise exception '只有已生效的决议填写执行进度'; end if;
  if p_state is null or p_state not in ('not_started','in_progress','done','blocked') then raise exception '执行状态只有未开始、进行中、已完成、受阻'; end if;
  if pr = '' or length(pr) > 2000 then raise exception '请写明执行进展，不超过 2000 字'; end if;
  if pl is null and p_state <> 'done' then raise exception '请写明下一步计划'; end if;
  if length(pl) > 2000 then raise exception '下一步计划不超过 2000 字'; end if;
  insert into motion_progress (motion_id, state, progress, plan, by_id, at) values (p_motion, p_state, pr, pl, app_uid(), app_now()) returning id into v;
  return v;
end $$;
select expose('report_motion_progress(uuid, text, text, text)');

-- ---------- 上一次联席会议 ----------
-- 在 p_at 以前开过的联席会议（正则开会的都有开会时刻；补登出勤的没有，不算），不含 p_event 这一场本身
create function council_prev_before(p_at timestamptz, p_event uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select max(e.started_at) from attend_event e
  where e.kind = 'council' and e.started_at is not null and e.id is distinct from p_event and e.started_at < p_at
$$;
-- 一场排期的联席会议：开了的按开会时刻，没开的按排的时间
create function council_session_prev(p_session uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select council_prev_before(coalesce(e.started_at, m.starts_at, ((m.held_on + 1)::timestamp at time zone 'Asia/Shanghai'), app_now()), m.event_id)
  from meeting_session m left join attend_event e on e.id = m.event_id where m.id = p_session
$$;

-- ---------- 一、决议执行汇报 ----------
-- 已生效的决议（议题，不含修正案、复议、程序动议、过问；研究单元立项的在线表决通过即成立，不列）；汇报为已完成、且在上次会议以前汇报的，不再列入
create function council_report(p_prev timestamptz) returns table (motion_id uuid, seq int, title text, state text, progress text, plan text, at timestamptz, by_name text, fresh boolean, line text)
language sql stable security definer set search_path = public as $$
  select x.id, x.seq, x.title, r.state, r.progress, r.plan, r.at, u.name, coalesce(r.at > coalesce(p_prev, '-infinity'), false),
    case when r.id is null then format('第 %s 号决议「%s」：未汇报', x.seq, x.title)
         else format('第 %s 号决议「%s」：%s（%s 汇报%s）。进展：%s%s', x.seq, x.title, motion_state_label(r.state),
           to_char(r.at at time zone 'Asia/Shanghai', 'MM-DD'), case when r.at > coalesce(p_prev, '-infinity') then '' else '，上次会议以来没有更新' end,
           text_flat(r.progress, 200), coalesce('；下一步：' || text_flat(r.plan, 200), '')) end
  from motion x
  left join lateral (select p.* from motion_progress p where p.motion_id = x.id order by p.at desc, p.seq desc limit 1) r on true
  left join app_user u on u.id = r.by_id
  where x.status = 'effective' and x.mtype = 'main'
    and not (x.ref_kind = 'unit' and x.threshold = 'abs_majority')   -- 研究单元立项在线表决通过即成立，正则已办结，不需汇报
    and (r.state is distinct from 'done' or r.at > coalesce(p_prev, '-infinity'))
$$;
revoke execute on function council_report(timestamptz) from public;

-- ---------- 二、在线表决情况 ----------
create function council_online(p_prev timestamptz) returns table (motion_id uuid, seq int, title text, phase text, status text, yes int, no int, abstain int, total int, line text)
language sql stable security definer set search_path = public as $$
  select x.id, x.seq, x.title,
    case x.status when 'voting' then 'voting' when 'seconded' then 'waiting' else 'decided' end, x.status,
    -- 表决中不公开各选项票数（与 api.council_motion 一致），只给已投人数；表决结束后照 council_motion 公开票数（不记名的也公开票数，不公开每人的选择）
    case when x.status <> 'voting' then x.yes end, case when x.status <> 'voting' then x.no end, case when x.status <> 'voting' then x.abstain end,
    case when x.threshold = 'abs_majority' then x.total else council_electorate() end,
    case
      when x.status = 'voting' then format('第 %s 号「%s」表决中：已投 %s 人；%s', x.seq, x.title, t.c,
        case when x.threshold = 'abs_majority' then format('可以投票的 %s 人，赞成超过 %s 人即通过', x.total, x.total / 2)
             else format('%s截止（北京时间），%s，投票人数须超过有表决权成员 %s 人的半数',
               coalesce(to_char(x.vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' ', ''),
               case x.threshold when 'two_thirds' then '三分之二同意通过' else '过半数同意通过' end, council_electorate()) end)
      when x.status = 'seconded' then format('第 %s 号「%s」等待开始表决：%s', x.seq, x.title,
        case when x.ref_kind = 'unit' and exists (select 1 from project p where p.id = x.ref_id and p.parent_ok_at is null) then '等课题负责人同意' else '尚未开始' end)
      else format('第 %s 号「%s」%s（同意 %s、反对 %s、弃权 %s）%s', x.seq, x.title,
        case x.status when 'effective' then '已生效' when 'failed' then '未通过' when 'vetoed' then '被否决'
          else format('已通过，否决期内，%s 前未否决即生效（北京时间）', to_char(x.veto_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')) end,
        coalesce(x.yes, 0), coalesce(x.no, 0), coalesce(x.abstain, 0), coalesce('。' || text_flat(x.note, 100), ''))
    end
  from motion x
  cross join lateral (select count(*)::int c from motion_vote v where v.motion_id = x.id and v.round = x.round) t
  where x.online and x.mtype = 'main'
    and (x.status in ('voting','seconded') or (x.status in ('passed','failed','vetoed','effective') and x.decided_at > coalesce(p_prev, '-infinity')))
$$;
revoke execute on function council_online(timestamptz) from public;

-- ---------- 三部分合在一起 ----------
create function council_parts(p_prev timestamptz, p_items jsonb) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'report', (select coalesce(jsonb_agg(jsonb_build_object('motion_id', r.motion_id, 'seq', r.seq, 'title', r.title, 'state', coalesce(r.state, 'none'), 'state_label', motion_state_label(r.state),
                 'progress', r.progress, 'plan', r.plan, 'at', r.at, 'by_name', r.by_name, 'fresh', r.fresh, 'line', r.line) order by r.seq), '[]') from council_report(p_prev) r),
    'online', (select coalesce(jsonb_agg(jsonb_build_object('motion_id', o.motion_id, 'seq', o.seq, 'title', o.title, 'phase', o.phase, 'status', o.status,
                 'yes', o.yes, 'no', o.no, 'abstain', o.abstain, 'total', o.total, 'line', o.line) order by case o.phase when 'voting' then 0 when 'waiting' then 1 else 2 end, o.seq), '[]') from council_online(p_prev) o),
    'items', coalesce(p_items, '[]'))
$$;
revoke execute on function council_parts(timestamptz, jsonb) from public;

create function council_item_rule(x motion) returns text language sql stable as $$
  select case when x.mtype = 'inquiry' then '过问，不表决' else (case x.threshold when 'two_thirds' then '三分之二' when 'abs_majority' then '全体过半数' else '过半数' end) || ' · ' || case x.ballot when 'secret' then '不记名' else '记名' end end
$$;

-- 一场排期的联席会议的议程：{report, online, items}；items 即 council_agenda（会上表决的议题）
create function council_agenda_parts(p_session uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case when (select kind from meeting_session where id = p_session) = 'council' then council_parts(council_session_prev(p_session),
    (select coalesce(jsonb_agg(jsonb_build_object('motion_id', a.motion_id, 'seq', a.seq, 'title', a.title, 'rule', a.rule, 'status', a.status,
       'line', format('第 %s 号议题「%s」（%s）', a.seq, a.title, a.rule)) order by a.seq), '[]') from council_agenda(p_session) a)) end
$$;

-- 一场开过或开着的联席会议（含没有排期、临时开的）：挂在排期上的按排期；没有排期的按挂到这场会上的议题，开着时加上已附议、待会上表决的
create function council_event_parts(p_event uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case
    when e.kind <> 'council' then null
    when exists (select 1 from meeting_session m where m.event_id = e.id) then council_agenda_parts((select m.id from meeting_session m where m.event_id = e.id order by m.starts_at nulls last limit 1))
    else council_parts(council_prev_before(coalesce(e.started_at, app_now()), e.id),
      (select coalesce(jsonb_agg(jsonb_build_object('motion_id', x.id, 'seq', x.seq, 'title', x.title, 'rule', council_item_rule(x), 'status', x.status,
         'line', format('第 %s 号议题「%s」（%s）', x.seq, x.title, council_item_rule(x))) order by x.seq), '[]')
       from motion x where x.meeting_id = e.id or (x.status = 'seconded' and not x.online and e.ended_at is null))) end
  from attend_event e where e.id = p_event
$$;

-- 纯文本：每部分一个标题，逐条编号；空的写一行占位
create function council_parts_text(p jsonb) returns text language sql immutable as $$
  select concat_ws(E'\n',
    '一、决议执行汇报（秘书岗）',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'report') with ordinality as t(x, i)), '暂无已生效的决议'),
    '二、在线表决情况',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'online') with ordinality as t(x, i)), '暂无在线表决'),
    '三、其他议程',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'items') with ordinality as t(x, i)), '暂无待会上表决的议题，开会前附议的列入'))
$$;

-- 卡片：三块列表，空的写一行淡色占位
create function council_parts_sections(p jsonb) returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('title', s.title, 'items', case when n.items is null then jsonb_build_array(s.empty) else n.items end, 'muted', n.items is null) order by s.k)
  from (values (1, 'report', '一、决议执行汇报（秘书岗）', '暂无已生效的决议'), (2, 'online', '二、在线表决情况', '暂无在线表决'),
               (3, 'items', '三、其他议程', '暂无待会上表决的议题，开会前附议的列入')) as s(k, key, title, empty)
  cross join lateral (select jsonb_agg(format('%s. %s', i, x->>'line') order by i) items from jsonb_array_elements(p->s.key) with ordinality as t(x, i)) n
$$;

-- ---------- 各处的联席会议议程改为三部分 ----------
-- 纯文本议程（72 小时通知、签到通知、排期页）：联席会议三部分；研讨会照旧
create or replace function session_agenda_text(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case when (select kind from meeting_session where id = p_session) = 'council' then council_parts_text(council_agenda_parts(p_session))
  else
    (select coalesce(string_agg(format('%s. %s%s', a.ord, a.label, case when a.fmt <> '' then format('（%s %s 分钟）', a.fmt, a.minutes) else '' end), E'\n' order by a.ord), '')
     from session_agenda(p_session) a) end
$$;

do $$
declare d text; n text;
begin
  -- 72 小时通知的正文：议程总有三部分
  d := pg_get_functiondef('public.session_card_text(uuid, text)'::regprocedure);
  n := replace(d, E'case when ag = '''' then E''\\n议程：还没有已附议待表决的议题，开会前附议的列入。'' else E''\\n议程：\\n'' || ag end);',
                  E'E''\\n议程：\\n'' || ag);');
  if n = d then raise exception '联席会议通知正文没有改上'; end if;
  execute n;
  -- 72 小时通知的卡片：三块列表
  d := pg_get_functiondef('public.session_card_json(uuid, text)'::regprocedure);
  n := replace(d, E'''list'', jsonb_build_object(''title'', ''议程（已附议、待会上表决的议题；开会前附议的一并列入）'', ''items'', session_items(m.id)),',
                  E'''sections'', council_parts_sections(council_agenda_parts(m.id)),');
  if n = d then raise exception '联席会议通知卡片没有改上'; end if;
  execute n;
  -- 散会小结：三部分的项数，附议程全文
  d := pg_get_functiondef('public.meeting_live_tick()'::regprocedure);
  n := replace(d, E'format(''联席会议散会：联席会议已散会。出席 %s 人；议程 %s 项，已表决或办结 %s 项。'', st->>''present'', st->>''total'', st->>''done'')',
                  E'format(''联席会议散会：联席会议已散会。出席 %s 人；决议执行汇报 %s 项，在线表决通报 %s 项；其他议程 %s 项，已表决或办结 %s 项。'', st->>''present'', jsonb_array_length(coalesce(st->''report'', ''[]'')), jsonb_array_length(coalesce(st->''online'', ''[]'')), st->>''total'', st->>''done'') || E''\\n'' || session_agenda_text(m.id)');
  if n = d then raise exception '散会小结没有改上'; end if;
  execute n;
end $$;

-- 现场卡片：加上决议执行汇报和在线表决情况（items 仍是会上表决的议题）
create or replace function council_live_state(p_session uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m meeting_session; e attend_event; cur motion; q jsonb; parts jsonb;
begin
  select * into m from meeting_session where id = p_session;
  select * into e from attend_event where id = m.event_id;
  parts := council_agenda_parts(p_session);
  select x.* into cur from council_agenda(p_session) a join motion x on x.id = a.motion_id where x.status in ('voting','seconded') order by (x.status = 'voting') desc, x.seq limit 1;
  if cur.id is not null then
    select coalesce(jsonb_agg(u.name || case s.side when 'pro' then '（赞成）' when 'con' then '（反对）' else '' end order by s.requested_at), '[]') into q
    from motion_speech s join app_user u on u.id = s.user_id where s.motion_id = cur.id and s.round = cur.round and s.spoke_at is null;
  end if;
  return jsonb_build_object(
    'name', '联席会议', 'theme', m.theme, 'started', bj_at(e.started_at), 'url', '#/live/' || e.id, 'ended', e.ended_at is not null,
    'present', (select count(*) from attend where event_id = e.id and status = 'present'),
    'leave', (select count(*) from attend where event_id = e.id and status = 'leave'),
    'report', (select coalesce(jsonb_agg(x->>'line' order by i), '[]') from jsonb_array_elements(parts->'report') with ordinality as t(x, i)),
    'online', (select coalesce(jsonb_agg(x->>'line' order by i), '[]') from jsonb_array_elements(parts->'online') with ordinality as t(x, i)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('label', format('第 %s 号「%s」', a.seq, a.title), 'fmt', a.rule, 'done', a.status not in ('seconded','voting'), 'cur', a.motion_id = cur.id) order by a.seq), '[]') from council_agenda(p_session) a),
    'done', (select count(*) from council_agenda(p_session) a where a.status not in ('seconded','voting')),
    'total', (select count(*) from council_agenda(p_session)),
    'cur', case when cur.id is not null then jsonb_build_object('label', format('第 %s 号「%s」', cur.seq, cur.title), 'phase', case when cur.status = 'voting' then '表决中' else '讨论' end,
      'presenter', (select name from app_user where id = cur.proposer_id), 'queries', (select count(*) from motion_vote v where v.motion_id = cur.id and v.round = cur.round)) end,
    'queue', coalesce(q, '[]'), 'kind', 'council');
end $$;

-- ---------- 开会前提醒秘书岗填写执行进度 ----------
create function notify_sys_link(p_user uuid, p_text text, p_url text, p_btn text default null) returns void language plpgsql security definer set search_path = public as $$
declare oid text;
begin
  if p_user is null then return; end if;
  select coalesce(feishu_union_id, feishu_open_id) into oid from app_user where id = p_user and active;
  if oid is null or notice_dup(p_user, p_text) then return; end if;
  insert into feishu_outbox (target, payload, user_id)
  values (oid, jsonb_strip_nulls(jsonb_build_object('text', p_text, 'url', p_url, 'btn', p_btn, 'by', '正则', 'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))), p_user);
end $$;
revoke execute on function notify_sys_link(uuid, text, text, text) from public;

-- 上次会议以来还没有汇报的决议，私信每一位秘书岗（没有秘书岗的私信中心负责人）
create function council_progress_remind(p_session uuid) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; lst text; k int; one uuid; u uuid; n int := 0; txt text;
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind <> 'council' then return 0; end if;
  select string_agg(format('第 %s 号「%s」', r.seq, r.title), '、' order by r.seq), count(*), min(r.motion_id::text)::uuid into lst, k, one
  from council_report(council_session_prev(p_session)) r where not r.fresh;
  if coalesce(k, 0) = 0 then return 0; end if;
  txt := format('联席会议决议执行汇报待填写：联席会议定于 %s（北京时间）召开，议程第一项由秘书岗汇报决议执行进度。上次会议以来还没有汇报的决议 %s 份：%s。请在开会前到议题页「执行进度」填写执行状态、进展和下一步计划。',
    bj_at(m.starts_at), k, lst);
  for u in select id from app_user where active and user_perm(id, 'budget.evaluate') order by id loop
    perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
  end loop;
  if n = 0 then
    for u in select id from app_user where active and role = 'director' order by id loop
      perform notify_sys_link(u, txt, case when k = 1 then '#/motion/' || one else '#/council' end, '填写执行进度'); n := n + 1;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function council_progress_remind(uuid) from public;

create or replace function session_send_cfp(p_session uuid) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session;
begin
  select * into m from meeting_session where id = p_session for update;
  if m.kind not in ('seminar','council') or m.cfp_sent_at is not null or m.status <> 'scheduled' then return; end if;
  perform session_card_send(m.id, 'cfp');
  -- 联席会议：同时提醒秘书岗填写决议执行进度（0317）
  if m.kind = 'council' then perform council_progress_remind(m.id); end if;
  -- 征稿到截止的间隔从发出征稿算
  update meeting_session set cfp_sent_at = app_now(), cfp_basis = app_now() where id = m.id;
end $$;

-- ---------- 视图 ----------
-- 执行进度的记录：联席会议成员（有表决权的、代表）、秘书岗和中心负责人可以看
create view api.motion_progress as
  select p.id, p.motion_id, x.seq, x.title, p.state, motion_state_label(p.state) as state_label, p.progress, p.plan, p.by_id, u.name as by_name, p.at,
         (p.id = (select q.id from motion_progress q where q.motion_id = p.motion_id order by q.at desc, q.seq desc limit 1)) as latest
  from motion_progress p join motion x on x.id = p.motion_id left join app_user u on u.id = p.by_id
  where app_role() is not null and (council_voter(app_uid()) or council_chair() or council_rep() = app_uid() or app_role() = 'director');
grant select on api.motion_progress to app_api;

-- 排期：联席会议另给三部分的议程（agenda 仍是会上表决的议题）
do $$
declare d text := pg_get_viewdef('api.meeting_session'::regclass, true); n text;
begin
  n := regexp_replace(rtrim(d, E'; \n'), '\s+FROM meeting_session m\s+WHERE', E',\n    case when m.kind = ''council'' then council_agenda_parts(m.id) end AS agenda_parts\n   FROM meeting_session m\n  WHERE', 'i');
  if n = rtrim(d, E'; \n') then raise exception '排期视图没有改上'; end if;
  execute 'create or replace view api.meeting_session as ' || n;
end $$;

-- 会议现场：联席会议三部分的议程（含没有排期、临时开的会）
do $$
declare d text := pg_get_viewdef('api.council_meeting'::regclass, true); n text;
begin
  n := regexp_replace(rtrim(d, E'; \n'), '\s+FROM attend_event e\s+WHERE', E',\n    council_event_parts(e.id) AS agenda_parts\n   FROM attend_event e\n  WHERE', 'i');
  if n = rtrim(d, E'; \n') then raise exception '会议现场视图没有改上'; end if;
  execute 'create or replace view api.council_meeting as ' || n;
end $$;
