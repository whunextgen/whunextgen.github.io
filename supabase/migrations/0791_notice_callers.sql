-- 0791 各系统的通知逐个标级别（0790 的四级）
--   每一行：系统、函数、按出现先后的各处通知的级别。L log，I info，A action，U urgent；「.」不是通知，跳过；「I/A:条件」是条件成立时 I、否则 A。
--   定级的规矩：要收件人动手才能往下走的是 action；结果、进展、知会是 info；24 小时内的会改期、取消，马上开会，是 urgent，更早的改期、取消是 info；
--   程序出错、同步、代码动态、认领、换卡时是 log；投稿池的情况是 info，要申请人补、要担保人填表的是 action；催办和到期提醒是 info，不当待办重复催。
--   已经取消的事（质疑卡、联席会议、试做和双选）函数还在的一律 log，旧数据再触发也不发。
--   某个函数里通知的处数对不上（别的改动加减过），直接报错，不猜；用 node scripts/notice-callers.mjs 核对和重新生成（用法见那个文件的开头）。以后改这些函数的，新写的通知也要带级别，没带的只留记录、不发（test/notice-level.test.mjs 会查）。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/member.md、director.md）

-- ---------- 会议：研讨会只发自己的群；讲座算宣传，发全员大群 ----------
-- 没设群的研讨会原来发大群，现在大群不收，会在群通知记录里留一条「没有发」。讲座在大群只放行预告和改期、取消（0790 notice_lecture_ok）
create or replace function session_targets(p_session uuid) returns text[] language sql stable security definer set search_path = public as $$
  select case when m.kind = 'finance' then array['finmeet'] when m.kind = 'council' then array['council'] when m.kind = 'seminar' and sm.chat_id is not null then array[sm.chat_id] else array['group'] end
  from meeting_session m left join seminar sm on sm.code = m.seminar where m.id = p_session
$$;
-- 改期、取消：原来或现在的时间在 24 小时内的马上发，更早的排进 9:00 的合并（下一个 9:00 一定在开会以前）
create or replace function meet_level(variadic p_at timestamptz[]) returns text language sql stable set search_path = public as $$
  select case when min(t) <= app_now() + interval '24 hours' then 'urgent' else 'info' end from unnest(p_at) t
$$;
-- 征稿、讲座预告是 info；临时排的会等不到下一个 9:00，马上发。议程在开会前一小时，马上发
create or replace function session_card_now(p_start timestamptz, p_kind text) returns boolean language sql stable set search_path = public as $$
  select p_kind = 'agenda' or p_kind in ('cfp', 'preview') and p_start <= (b::date + case when b::time < time '09:00' then 0 else 1 end + time '09:00') at time zone 'Asia/Shanghai'
  from (select app_now() at time zone 'Asia/Shanghai' as b) x
$$;
-- 一场会改了、取消了：还没发的上一次改期不再发，免得取消以后又收到「改为」
-- 讲座的预告每场只发一次：已经发出的原地改（改时间的由 session_refresh_cards 改，取消的在这里改成取消那句话）；
-- 还排着没发的，当天内改时间就改内容，改到别的日子就撤下，到新日子的前一天再发，取消了不发
create or replace function session_tell(p_session uuid, p_level text, p_text text, p_url text default null, p_btn text default null) returns void language plpgsql security definer set search_path = public as $$
declare k text := notice_as('meeting:' || p_level); m meeting_session; o feishu_outbox; pl jsonb;
begin
  select * into m from meeting_session where id = p_session;
  update feishu_outbox set status = 'log', last_error = '后面有更新的安排', updated_at = now()
  where status in ('held', 'queued') and payload #>> '{ref,session}' = p_session::text and payload #>> '{ref,kind}' = 'time' and not (payload ? 'edit_of');
  if m.kind = 'lecture' then
    for o in select * from feishu_outbox where payload #>> '{ref,session}' = p_session::text and payload #>> '{ref,kind}' = 'preview' and not (payload ? 'edit_of') and status in ('queued', 'sending', 'sent') for update loop
      if o.status = 'queued' and m.status = 'scheduled' and o.payload #>> '{ref,on}' = m.held_on::text then
        update feishu_outbox set payload = payload || jsonb_build_object('text', session_card_text(m.id, 'preview'), 'card', session_card_clean(session_card_json(m.id, 'preview'))) where id = o.id;
      elsif o.status = 'queued' then
        update feishu_outbox set status = 'log', last_error = '后面有更新的安排', updated_at = now() where id = o.id;
        update meeting_session set preview_sent_at = null where id = m.id and status = 'scheduled';
      elsif m.status = 'cancelled' then
        pl := jsonb_strip_nulls(jsonb_build_object('edit_of', o.id, 'text', p_text, 'url', o.payload->'url', 'btn', o.payload->'btn', 'ref', o.payload->'ref', 'by', '正则', 'at', o.payload->>'at'));
        update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = o.id::text;
        if not found then insert into feishu_outbox (target, payload) values (o.target, pl); end if;
      end if;
    end loop;
  end if;
  perform session_post(session_targets(p_session), p_text, coalesce(p_url, '#/meeting/' || p_session), p_btn, null, jsonb_build_object('session', p_session, 'kind', 'time'));
  perform notice_as(k);
end $$;
create or replace function dmeet_tell(p_meet uuid, p_level text, p_to uuid, p_text text, p_url text, p_btn text) returns void language plpgsql security definer set search_path = public as $$
begin
  update feishu_outbox set status = 'log', last_error = '后面有更新的安排', updated_at = now()
  where status in ('held', 'queued') and user_id = p_to and payload->>'key' = 'dmeet:' || p_meet;
  perform notice('meeting:' || p_level, p_to::text, p_text, p_url, p_btn, null, 'dmeet:' || p_meet);
end $$;
revoke all on function session_card_now(timestamptz, text), session_tell(uuid, text, text, text, text), dmeet_tell(uuid, text, uuid, text, text, text) from public;

-- ---------- 宣传和置顶通知：发大群的两类 ----------
-- 中心负责人直接发布的是置顶通知；经审批的、审批人直接发的是宣传
-- 新论文支持算宣传：查到论文页就替登记人提一份组内宣传申请，审批通过才发大群
alter table promotion add column if not exists paper_post_id uuid references paper_post(id);
create index if not exists promotion_paper_post on promotion (paper_post_id) where paper_post_id is not null;
create or replace function paper_post_say(p paper_post) returns text language sql stable security definer set search_path = public as $$
  select format(case p.status when 'withdrawn' then '论文《%1$s》已撤回，不再记支持。' when 'closed' then '论文《%1$s》的支持已截止，共 %2$s 人。' else '新论文《%1$s》请大家支持，%3$s 截止。' end,
    case when length(t) > 70 then left(t, 69) || '…' else t end, coalesce(p.closed_count, 0), bj_at(p.deadline)) from (select coalesce(p.title, 'arXiv ' || p.hf_id) as t) x
$$;
create or replace function paper_post_promote(p paper_post) returns void language plpgsql security definer set search_path = public as $$
declare x promotion;
begin
  insert into promotion (user_id, content, has_notice, notice, want_channels, achievement_id, paper_post_id)
  values (p.user_id, left(concat_ws(E'\n', '新论文支持：' || coalesce(p.title, 'arXiv ' || p.hf_id), '作者：' || p.authors, '摘要：' || p.summary, '论文页：' || paper_post_url(p.hf_id)), 4000),
          true, paper_post_say(p), '{feishu}', p.achievement_id, p.id) returning * into x;
  perform promotion_tell_approver(x, format('新的组内宣传申请（第 %s 号），新论文支持', x.seq));
end $$;
revoke all on function paper_post_say(paper_post), paper_post_promote(paper_post) from public;
create or replace function promotion_payload(p promotion, p_at text default null) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('text', p.final_text,
    'say', notice_say(coalesce(nullif(regexp_replace(btrim(coalesce(p.notice_title, '')), '[。：；]$', ''), '') || '。', '') || p.final_text),
    'big', case when p.direct and exists (select 1 from app_user u where u.id = p.decided_by and u.role = 'director') then 'pin' else 'promo' end, 'promotion', p.id,
    'url', coalesce(p.btn_url, (select '#/paper-post/' || x.seq from paper_post x where x.id = p.paper_post_id)),
    'btn', coalesce(p.btn_text, case when p.paper_post_id is not null and p.btn_url is null then '去支持' end),
    'card', session_card_clean(promotion_card(p.notice_title, p.final_text, p.btn_text, p.btn_url)),
    'all', case when p.at_all then true end,
    'by', coalesce((select name from app_user where id = p.user_id), '正则'),
    'at', coalesce(p_at, to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))))
$$;
do $do$
declare r record; d text; n text;
begin
  for r in select * from (values
    -- 截短以后没有地方看全文的，当场请人改短或附链接
    ('promotion_enqueue', E'declare oid bigint;\nbegin',
     E'declare oid bigint; len int := length(concat(p.notice_title, p.final_text));\nbegin\n  if p.paper_post_id is not null and not exists (select 1 from paper_post x where x.id = p.paper_post_id and x.status = ''open'' and x.deadline > app_now()) then raise exception ''这篇论文的支持已经截止，不用再发到大群''; end if;\n  if p.btn_url is null and p.paper_post_id is null and len > 119 then raise exception ''发到大群的只显示 120 字（现在 % 字），请写短，或填按钮链接让人去看全文'', len; end if;'),
    ('release_note_send', 'if tg not in (''assist'', ''group'') then raise exception ''只能发协助群或全员群''; end if;', 'if tg <> ''assist'' then raise exception ''更新说明只发协助群，全员大群只发置顶通知和宣传''; end if;'),
    ('release_record', 'case when split_part(v, ''.'', 3) = ''0'' then ''group'' else ''assist'' end', '''assist'' /* 不进大群 */'),
    ('promotion_enqueue', '  return oid;',
     '  update paper_post set outbox_id = oid where id = p.paper_post_id;
  return oid;'),
    ('paper_post_page', '  insert into feishu_outbox (target, payload)
  values (''group'', jsonb_strip_nulls(jsonb_build_object(''text'', paper_post_text(p), ''url'', ''#/paper-post/'' || p.seq || ''/support'', ''btn'', ''我已支持'',
    ''card'', session_card_clean(paper_post_card(p)), ''ref'', jsonb_build_object(''paper_post'', p.id),
    ''by'', ''正则'', ''at'', to_char(app_now() at time zone ''Asia/Shanghai'', ''MM-DD HH24:MI''))))
  returning id into oid;
  update paper_post set outbox_id = oid where id = p.id;',
     '  perform paper_post_promote(p);   -- 大群要经组内宣传审批'),
    ('paper_post_close', '  perform paper_post_edit_card(p);',
     '  perform paper_post_edit_card(p);
  update promotion set status = ''withdrawn'', note = ''支持已截止，没有发到大群'', updated_at = now() where paper_post_id = p.id and status in (''pending'', ''returned'');'),
    ('paper_post_edit_card', 'jsonb_build_object(''text'', t, ''card'', c)',
     'jsonb_build_object(''text'', t, ''say'', paper_post_say(p), ''card'', c)'),
    ('paper_post_edit_card', '''edit_of'', o.id, ''text'', t,',
     '''edit_of'', o.id, ''text'', t, ''say'', paper_post_say(p),'),
    ('session_notify_change', 'perform session_post(session_targets(m.id), ',
     'perform session_tell(m.id, meet_level(m.starts_at, p_old_start), '),
    ('session_notify_change', 'perform session_post(array[''group''], ',
     'perform session_tell(m.id, meet_level(m.starts_at, p_old_start), /* 讲座 */ '),
    ('session_notify_cancel', 'perform session_post(session_targets(m.id), ',
     'perform session_tell(m.id, meet_level(coalesce(m.starts_at, m.held_on::timestamp at time zone ''Asia/Shanghai'')), '),
    ('session_notify_cancel', 'perform session_post(array[''group''], ',
     'perform session_tell(m.id, meet_level(coalesce(m.starts_at, m.held_on::timestamp at time zone ''Asia/Shanghai'')), /* 讲座 */ '),
    ('session_card_send', 'when m.kind = ''finance'' then ''#/finmeet'' end,',
     'when m.kind = ''finance'' then ''#/finmeet'' when m.kind = ''lecture'' then ''#/meeting/'' || m.id end,'),
    ('session_card_send', 'jsonb_build_object(''session'', m.id, ''kind'', p_kind)',
     'jsonb_strip_nulls(jsonb_build_object(''session'', m.id, ''kind'', p_kind, ''on'', case when p_kind = ''preview'' then m.held_on end))'),
    -- 预告每场只发一次：改到别的日子也不重发，没发出去的由 session_tell 处理
    ('session_notify_change', '    if (p_old_start at time zone ''Asia/Shanghai'')::date <> m.held_on then update meeting_session set preview_sent_at = null where id = m.id; end if;',
     '    -- 预告每场只发一次（0791）'),
    ('meeting_live_tick', 'where s.status = ''open'' and s.signin_sent_at is null',
     'where s.status = ''open'' and s.kind <> ''lecture'' and s.signin_sent_at is null'),
    ('meeting_schedule_tick', '  -- 讲座预告：前一天上午十点以后发到大群',
     '  -- 讲座预告：前一天上午，赶在 9:00 以前排进去，9:00 发到大群'),
    ('meeting_schedule_tick', '((held_on - 1) + time ''10:00'')',
     '((held_on - 1) + time ''08:30'')'),
    ('trg_due_session', 'new.id || '':cfp'', case when live then new.cfp_until end);',
     'new.id || '':cfp'', case when live then new.cfp_until end);
  perform due_set(''meeting_schedule_tick'', new.id || '':preview'', case when live and new.kind = ''lecture'' and new.starts_at is not null then ((new.held_on - 1) + time ''08:30'') at time zone ''Asia/Shanghai'' end);'),
    ('dmeet_close', 'perform notify_user_link(m.guest_id, ',
     'perform dmeet_tell(m.id, meet_level(m.starts_at), m.guest_id, '),
    ('dmeet_rebook', 'perform notify_user_link(m.host_id, ',
     'perform dmeet_tell(m.id, meet_level(m.starts_at, st), m.host_id, '),
    ('dmeet_rebook', 'perform notify_user_link(m.guest_id, ',
     'perform dmeet_tell(m.id, ''info'', m.guest_id, '),
    ('dmeet_book', 'perform notify_user_link(it.user_id, ',
     'perform dmeet_tell(v_id, ''action'', it.user_id, '),
    ('dmeet_book', 'perform notify_user_link(tk.assigner_id, format(''%s 的',
     'perform dmeet_tell(v_id, ''info'', tk.assigner_id, format(''%s 的'),
    -- 质疑卡已经取消，组织者不再记入质疑
    ('set_seminar_organizers', '、开会并记入质疑', '，并主持开会'),
    -- 联席会议群不再算在用的群
    ('feishu_chat_save', 'or r.id = council_chat() or exists (select 1 from seminar where chat_id = r.id) then', '/* 在用 */ or exists (select 1 from seminar where chat_id = r.id) then'),
    ('feishu_chat_save', 'case when r.id = council_chat() then ''联席会议群'' end, (select', '/* 研讨会 */ (select'),
    ('trg_person_roster', '、开会并记入质疑', '，并主持开会'),
    -- 担保人要在截稿以后填表；撤回的通知由 trg_arr_claim_notice 发
    ('assign_arr', 'perform notify_user(p_sponsor, format(''ARR 担保已分配：「%s」一轮有一篇投稿由你担保。题目、方向和填表时限在「成果 › 投稿申请」里；做不了的，请在那里写明原因'', r.cycle));',
     'perform notice(''submission:action'', p_sponsor::text, format(''「%s」有一篇投稿由你担保，请在 %s 前到 OpenReview 填担保表。做不了的，点开写明原因。'', arr_title(r.cycle),
      (select bj_short(y.deadline + interval ''48 hours'') from arr_cycle y where y.name = r.cycle)), ''#/outcome/arr/'' || r.id, null, null, ''claim:'' || cid);'),
    ('withdraw_arr', 'perform notify_user(c.sponsor_id, format(''ARR 担保已撤回：「%s」一轮分配给你的一项担保已撤回，名额已退回'', c.cycle));',
     'null;   -- 通知由 trg_arr_claim_notice 发'),
    ('arr_transfer', '  perform arr_send(nid, o.created_by);
', '  perform arr_send(nid, o.created_by);
  perform arr_moved_tell(nid);
'),
    ('arr_send', '  perform set_config(''app.center_quiet'', ''on'', true);
', '  perform set_config(''app.center_quiet'', ''on'', true);
  perform arr_unsent(''arr:'' || r.id);   -- 又交上来了，还没发出的「请补上」不再发
'),
    ('office_cal_seen', 'perform notify_user_link(m.guest_id, format(''%s',
     'perform dmeet_tell(m.id, meet_level(m.starts_at), m.guest_id, format(''%s'),
    ('office_cal_seen', 'perform notify_user_link(m.guest_id, format(''Office',
     'perform dmeet_tell(m.id, meet_level(m.starts_at, st), m.guest_id, format(''Office')) t(fn, a, b) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn and coalesce(p.proargnames[1], '') <> 'p_level';
    if position(r.b in d) > 0 then continue; end if;
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $do$;
update release_note set target = 'assist' where status = 'pending' and target = 'group';
select due_set('meeting_schedule_tick', id || ':preview', ((held_on - 1) + time '08:30') at time zone 'Asia/Shanghai') from meeting_session where kind = 'lecture' and status = 'scheduled' and starts_at > now();

-- ---------- 说法：一两句话，说清谁、什么事、什么时候、要做什么 ----------
-- 时间都按北京时间写，不另注明；改期写新的和原定的，不写时长；要去哪一页由按钮带过去
create or replace function bj_short(p timestamptz) returns text language sql stable set search_path = public as $$
  select to_char(p at time zone 'Asia/Shanghai', 'FMMM" 月 "FMDD" 日 "HH24:MI') $$;
create or replace function bj_say(p timestamptz) returns text language sql stable set search_path = public as $$
  select to_char(p at time zone 'Asia/Shanghai', 'FMMM" 月 "FMDD" 日"') || '（' || (array['周日','周一','周二','周三','周四','周五','周六'])[extract(dow from p at time zone 'Asia/Shanghai')::int + 1] || '）' || to_char(p at time zone 'Asia/Shanghai', 'HH24:MI') $$;
create or replace function bj_md(p date) returns text language sql stable set search_path = public as $$ select to_char(p, 'FMMM" 月 "FMDD" 日"') $$;
create or replace function session_called(p_session uuid) returns text language sql stable security definer set search_path = public as $$
  select case m.kind when 'seminar' then '「' || (select name from seminar where code = m.seminar) || '」研讨会' when 'lecture' then '周日讲座' || coalesce('「' || left(m.theme, 40) || '」', '') else session_name(m.kind, m.seminar) end from meeting_session m where m.id = p_session $$;
-- 开会时间没动、只动了报告截止的，只说截止
create or replace function session_moved_text(p_session uuid, p_old timestamptz) returns text language sql stable security definer set search_path = public as $$
  select session_called(m.id) || case when m.starts_at is not distinct from p_old then format('的报告截止改到 %s，开会时间不变。', bj_say(m.cfp_until))
    else format('改到 %s%s。', bj_say(m.starts_at), '，原定 ' || bj_short(p_old)) || case when m.kind = 'seminar' then coalesce('报告 ' || bj_short(m.cfp_until) || ' 截止。', '') else '' end end
  from meeting_session m where m.id = p_session $$;
revoke all on function bj_short(timestamptz), bj_say(timestamptz), bj_md(date), session_called(uuid), session_moved_text(uuid, timestamptz) from public;
do $do$
declare r record; d text; n text;
begin
  for r in select * from (values
    ('session_notify_change', $a$format('研讨会时间更改：%s改为 %s（北京时间）召开，时长 %s 分钟；报告截止 %s（北京时间）。原定 %s 召开、%s 截止。',
        session_name(m.kind, m.seminar), bj_at(m.starts_at), m.minutes, bj_at(m.cfp_until), bj_at(p_old_start), bj_at(p_old_cfp))$a$, $a$session_moved_text(m.id, p_old_start)$a$),
    ('session_notify_change', $a$format('财务人事会议时间更改：财务人事会议改为 %s（北京时间）召开，时长 %s 分钟。原定 %s。', bj_at(m.starts_at), m.minutes, bj_at(p_old_start))$a$, $a$/* 财务人事会议 */ session_moved_text(m.id, p_old_start)$a$),
    ('session_notify_change', $a$format('联席会议时间更改：联席会议改为 %s（北京时间）召开，时长 %s 分钟。原定 %s。', bj_at(m.starts_at), m.minutes, bj_at(p_old_start))$a$, $a$/* 联席会议 */ session_moved_text(m.id, p_old_start)$a$),
    ('session_notify_change', $a$format('讲座时间更改：周日讲座改为 %s（北京时间）%s。原定 %s。', bj_at(m.starts_at), case when m.theme is not null then '，主题：' || m.theme else '' end, bj_at(p_old_start))$a$, $a$/* 改期 */ session_moved_text(m.id, p_old_start)$a$),
    ('session_notify_cancel', $a$format('研讨会取消：原定 %s（北京时间）的%s取消。%s%s', bj_at(m.starts_at), session_name(m.kind, m.seminar), why, tail)$a$, $a$session_called(m.id) || format('取消，原定 %s。%s%s', bj_say(m.starts_at), why, tail)$a$),
    ('session_notify_cancel', $a$tail := '下一场照常征稿' || coalesce('，定于 ' || bj_at(nx.starts_at) || '（北京时间）', '') || '。';$a$, $a$tail := '下一场' || coalesce(' ' || bj_say(nx.starts_at), '照常征稿') || '。';$a$),
    ('session_notify_cancel', $a$tail := '已接收的阶段稿可等下一场，或交给其他研讨会。';$a$, $a$tail := '已接收的报告可等下一场。';$a$),
    ('session_notify_cancel', $a$format('联席会议取消：原定 %s（北京时间）的联席会议取消。%s议程上的议题转到下次会议。', bj_at(m.starts_at), why)$a$, $a$format('联席会议取消，原定 %s。%s议题转到下次。', bj_say(m.starts_at), why)$a$),
    ('session_notify_cancel', $a$format('财务人事会议取消：原定 %s（北京时间）的财务人事会议取消。%s会前提交的事项转到下次会议。', bj_at(m.starts_at), why)$a$, $a$format('财务人事会议取消，原定 %s。%s会前交的事项转到下次。', bj_say(m.starts_at), why)$a$),
    ('session_notify_cancel', $a$format('讲座取消：原定 %s 的周日讲座取消。%s', case when m.starts_at is null then bj_day(m.held_on) else bj_at(m.starts_at) || '（北京时间）' end, why)$a$, $a$session_called(m.id) || format('取消，原定 %s。%s', case when m.starts_at is null then bj_md(m.held_on) else bj_say(m.starts_at) end, why)$a$),
    ('undo_meeting_open', $a$'会议撤销：%s 的「开会」是误点，已撤销，回到已排期；到开会时间重新开始，届时重新发签到通知。'$a$, $a$'%s还没开始，刚才的签到通知是误点。到时间会重新发。'$a$),
    ('dmeet_close', $a$format('%s（北京时间）的%s已取消：%s', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), case when m.office then ' Office Hour ' else '面谈' end, nt)$a$, $a$format('%s 的%s取消了：%s', bj_say(m.starts_at), case when m.office then ' Office Hour ' else '面谈' end, nt)$a$),
    ('dmeet_rebook', $a$format('%s 已将面谈（主线任务「%s」）改约至 %s（北京时间）。', (select name from app_user where id = m.guest_id), coalesce(tl, '—'),
    to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))$a$, $a$format('%s 把「%s」的面谈改到 %s，原定 %s。', (select name from app_user where id = m.guest_id), coalesce(tl, '—'), bj_say(st), bj_short(m.starts_at))$a$),
    ('dmeet_rebook', $a$format('面谈已改约至 %s（北京时间），不能再次改约。', to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))$a$, $a$format('面谈改到 %s，原定 %s，不能再改。', bj_say(st), bj_short(m.starts_at))$a$),
    ('office_cal_seen', $a$format('%s（北京时间）的 Office Hour 已取消', to_char(m.starts_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))$a$, $a$format('%s 的 Office Hour 取消了。', bj_say(m.starts_at))$a$),
    ('office_cal_seen', $a$format('Office Hour 改到 %s（北京时间）', to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))$a$, $a$format('Office Hour 改到 %s，原定 %s。', bj_say(st), bj_short(m.starts_at))$a$),
    ('dmeet_book', $a$'主线任务有逾期的成员待安排面谈，但今后 %s 天内没有空闲的可预约时段。请在「中心 › 任务 › 面谈」添加可预约时段，正则随后自动安排。'$a$, $a$'有任务逾期的成员要安排面谈，但 %s 天内没有空闲时段。请添加可预约时段，正则会自动安排。'$a$),
    ('dmeet_book', $a$format('主线任务「%s」已逾期（%s 截止）。按主线任务的规定，安排与%s面谈一次：%s（北京时间），%s 分钟。面谈仅为跟进，不计入考勤，不扣名义币。时间不便的，可在 %s 之前于「中心 › 任务 › 面谈」改约一次。',
    tk.title, to_char(it.due_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), hn, to_char(st at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), mins,
    to_char((app_now() + make_interval(days => dmeet_rebook_days())) at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'))$a$, $a$format('主线任务「%s」已逾期，%s 和%s面谈。时间不便的，%s 前可以改一次。',
    tk.title, bj_say(st), hn, bj_short(app_now() + make_interval(days => dmeet_rebook_days())))$a$),
    ('trg_meeting_open_dm', $a$'开会提醒：%s已开会。开会请先在飞书会议里共享正则的会议现场页，第一页就是签到码；打开正则的会议现场页满 %s 分钟的自动签到。'$a$, $a$'%s已开会，请在飞书会议里共享正则的会议现场页，第一页就是签到码。'$a$),
    ('meeting_schedule_tick', $a$'研讨会报告申请待处理：%s征稿已截止，本场还有 %s 份报告申请待你决定接收（5 分钟或 10 分钟），请在开会前一小时议程发出前处理完。'$a$, $a$'%s征稿已截止，还有 %s 份报告申请没决定，请在开会前一小时以前处理完。'$a$),
    ('meeting_schedule_tick', $a$'研讨会报告申请待处理：%s的议程已发出，还有 %s 篇没处理；现在接收的会更新到议程卡片上。'$a$, $a$'%s的议程已发出，还有 %s 份报告申请没决定，请尽快处理。'$a$),
    ('apply_submit', $a$'阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请（%s 那一场%s），请决定不接收，或接收为 5 分钟或 10 分钟的报告'$a$, $a$'「%s」的第 %s 次阶段稿申请在「%s」研讨会报告（%s%s），请决定收不收、讲几分钟。'$a$),
    ('pitch_snapshot', $a$'阶段稿待接收：研究单元「%s」的第 %s 次阶段稿提交了「%s」主题研讨会的报告申请%s，请决定不接收，或接收为 5 分钟或 10 分钟的报告'$a$, $a$'「%s」的第 %s 次阶段稿申请在「%s」研讨会报告%s，请决定收不收、讲几分钟。'$a$),
    ('h_n_vc_owner_fallback', $a$'待重新指定视频会议主持人：设置里指定的主持人%s账号已停用或没有飞书编号，正则排的会暂由各场排期的人建会。请在「迭代」页周日讲座排期下的「视频会议主持人」重新指定，或改为不指定。'$a$, $a$'视频会议主持人%s的账号用不了，会议暂由各场排期的人建。请在「迭代」页重新指定，或改为不指定。'$a$),
    ('director_grant_failed', $a$'授权待重新办理：正则以你的身份管理中心日历和会议妙记的授权已失效（%s）。在此之前，中心日历写不进去、会议妙记读不到。请在「阶段稿与质疑」页点「授权正则」重新授权'$a$, $a$'中心日历和会议妙记的授权失效了（%s），日历写不进、妙记读不到。请点「授权正则」重新授权。'$a$),
    ('calendar_missing_alert', $a$'中心日历对不上：%s。请在「迭代」页的中心日历一栏填日历编号；没找到同名日历的轮次不读写日历。'$a$, $a$'中心日历对不上：%s。请在「迭代」页的中心日历一栏填日历编号。'$a$),
    ('trg_organizer_min', $a$'研讨会组织者待补：「%s」主题研讨会现在只有 %s 位组织者（%s 已不再担任），每个研讨会至少两位，请中心负责人补指定。'$a$, $a$'「%s」研讨会只剩 %s 位组织者（%s 不再担任），至少要两位，请中心负责人补指定。'$a$),
    ('finmeet_assign', $a$'财务人事会议交办：%s的财务人事会议交由你负责「%s」，%s前完成。办理中可在正则更新进度，办完点「办结」。'$a$, $a$'%s财务人事会议交给你办「%s」，%s前完成。'$a$),
    ('aldine_op_done', $a$'研究单元「%s」的 Aldine 项目没能自动建成（%s）。请在 Aldine 按中心模板「CLAIN arXiv preprint」新建项目，再回研究单元主页绑定'$a$, $a$'「%s」的 Aldine 项目没建成（%s）。请用中心模板「CLAIN arXiv preprint」新建，再回单元主页绑定。'$a$),
    ('aldine_op_done', $a$'没能把 %s 加进研究单元「%s」的 Aldine 项目（%s），请在 Aldine 的分享设置里手动加'$a$, $a$'没能把 %s 加进「%s」的 Aldine 项目（%s），请在 Aldine 里手动加。'$a$),
    ('aldine_op_done', $a$'没能把 %s 移出研究单元「%s」的 Aldine 项目（%s），请在 Aldine 的分享设置里手动移出'$a$, $a$'没能把 %s 移出「%s」的 Aldine 项目（%s），请在 Aldine 里手动移出。'$a$),
    ('aldine_op_take', $a$'你负责的研究单元有事要写到 Aldine（按中心模板建项目，或把研讨会质疑写成批注），须先由你授权。请到「智能体接入」页点「连接 Aldine」；连接后正则自动接着办'$a$, $a$'你的研究单元要在 Aldine 建项目，须先由你授权。请到「智能体接入」页点「连接 Aldine」。'$a$),
    ('l_aldine_on_unbound', $a$'研究单元「%s」绑定的 Aldine 项目 %s 连续几天都打不开（%s），可能已在 Aldine 上删除、移走，或你已不在项目里，正则已解除绑定。请在 Aldine 上确认，再到研究单元主页重新绑定'$a$, $a$'「%s」的 Aldine 项目 %s 连续几天打不开（%s），已解除绑定。请确认后到单元主页重新绑定。'$a$),
    ('snapshot_pdf_remind_tick', $a$'阶段稿 PDF 提醒：你的阶段稿「%s」不是飞书文档，本期还没有上传 PDF。请在 %s（北京时间）前到正则「迭代」页提交或更新本期阶段稿，并上传本期的 PDF（Overleaf 的稿件：在 Overleaf 项目页点 Download PDF，下载后上传）。'$a$, $a$'阶段稿「%s」还没有本期的 PDF，请在 %s 前到「迭代」页上传。'$a$),
    ('h_on_snapshot_perm', $a$'阶段稿（研究单元「%s」）的飞书文档正则读不到，导不出 PDF。请把文档的分享设为「组织内获得链接的人可阅读」，正则会自动重试'$a$, $a$'「%s」的阶段稿正则读不到，导不出 PDF。请把飞书文档设为「组织内获得链接的人可阅读」。'$a$),
    ('ask_snapshot_access', $a$'阶段稿打不开：%s 打不开你的「%s」第 %s 次阶段稿的稿件。请在飞书里把这份文档的分享设为「组织内获得链接的人可阅读」，大家才能读稿、提质疑'$a$, $a$'%s 打不开「%s」第 %s 次阶段稿，请把飞书文档设为「组织内获得链接的人可阅读」。'$a$),
    ('paper_post_page', $a$E'你登记的论文（arXiv %s，第 %s 号）在 Hugging Face 上还没有论文页，新论文卡片先不发。\n'
        '请先在 Hugging Face 上认领这篇论文、提交到 Daily Papers（https://huggingface.co/papers）。'
        '登记已经存着，论文页出现后正则会发卡片；提交好了也可以在正则「新论文」里点「重新检查」。'$a$, $a$'arXiv %s（第 %s 号）还没有 Hugging Face 论文页，请先去认领并提交到 Daily Papers。'$a$),
    ('promotion_tell_approver', $a$p_head || E'\n' || promotion_brief(p)$a$, $a$p_head || '：' || concat_ws('，', (select name from app_user where id = p.user_id), left(regexp_replace(p.content, '\s+', ' ', 'g'), 50), case when p.status = 'pending' and not p.has_notice then '通知需要起草' end)$a$),
    ('dtask_late_take', $a$'离开办理通知：%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，Intern 不再下调级别，改为办理离开%s。'$a$, $a$'%s（Intern）%s第%s次逾期（%s），按规定改为办理离开%s。'$a$),
    ('dtask_late_take', $a$'，已请管人员的人在「人员」里办理'$a$, $a$'，已转管人员的人'$a$),
    ('dtask_late_take', $a$'，已列入「首页 › 决定」，先和本人谈一次 1v1'$a$, $a$'，请先和本人谈一次，再到「决定」办'$a$),
    ('dtask_late_take', $a$'离开办理通知：%s（Intern）本学期（%s）第%s次逾期（%s）。按培养路径第二十四条，Intern 不再下调级别，改为办理离开。没有可以决定的中心负责人账号，请在「人员」里登记离开。'$a$, $a$'%s（Intern）%s第%s次逾期（%s），按规定改为办理离开，请在「人员」里登记。'$a$),
    ('dtask_late_on_overdue', $a$'「%s」有条目逾期，按培养路径第二十四条的办理未能自动完成（%s）。请在「成长主线」手工办理。'$a$, $a$'「%s」有条目逾期，没能自动办理（%s），请在「成长主线」手工办。'$a$),
    ('assist_post_add', $a$'你已加入助理岗名单（%s 起）：请在 %s 小时内在「轮转」一栏登记 GitHub 账号，确认后进入议题轮转'$a$, $a$'你已加入助理岗（%s 起），请在 %s 小时内到「轮转」登记 GitHub 账号。'$a$),
    ('assist_reassign_save', $a$'议题改派没有成功：#%s 在 GitHub 上改指派试了 %s 次没成（%s），请在 GitHub 上手动改'$a$, $a$'议题 #%s 改指派试了 %s 次没成（%s），请在 GitHub 上手动改。'$a$),
    ('u_on_gh_issue_assigned', $a$'GitHub 议题 #%s「%s」指派给你，开始计时：%s 前完成（PR 等待审查期间计时暂停）。合并 PR 或以完成关闭议题即办完'$a$, $a$'GitHub 议题 #%s「%s」指派给你，%s 前完成。'$a$),
    ('feedback_reply_save', $a$'反馈回复未发出：第 %s 号反馈的回复试了 %s 次%s。%s'$a$, $a$'第 %s 号反馈的回复没办成，试了 %s 次%s。%s'$a$),
    ('feedback_reply_save', $a$'。可在「反馈」页重新提交，或到议题里直接处理'$a$, $a$'。请重新提交。'$a$),
    ('f_on_feedback_issue_failed', $a$'反馈转议题没有成功：第 %s 号反馈%s（原因：%s）。可在「反馈 › 轮转」重新提交'$a$, $a$'第 %s 号反馈没转成议题：%s（%s），请重新提交。'$a$),
    ('feishu_chat_save', $a$'正则已不在群「%s」里：这个群在用（%s），消息发不进去了。请把正则加回群，或在设置里另选一个群。'$a$, $a$'正则已不在群「%s」里（%s），消息发不进去。请加回群，或在设置里另选。'$a$),
    ('site_change_save', $a$'中心网站第 %s 号改动提交 PR 连续失败（%s）。请人工改网站，或在人员档案、成果里核对后重新提交。'$a$, $a$'网站第 %s 号改动提交 PR 连续失败（%s）。请人工改网站，或核对后重新提交。'$a$),
    ('feishu_union_found', $a$'飞书账号重复：%s 的原账号和「%s」是同一个飞书身份（union_id 相同），后者已在使用，请在「用户」里合并账号。'$a$, $a$'%s 的原账号和「%s」是同一个飞书身份，请在「用户」里合并。'$a$),
    ('feishu_contact_note', $a$'飞书通讯录：%s 已从中心的飞书组织离职或移除，正则账号仍在用。请在「人员档案」里办理离开，或核对后标为已处理。'$a$, $a$'%s 已不在中心的飞书组织里，正则账号仍在用。请办理离开，或核对后标为已处理。'$a$),
    ('login_feishu_before_onboarding', $a$'人员档案待确认：%s 首次登录中台，没有对应的人员档案，账号暂未启用。请在「人员档案」中确认在岗或并入已有档案'$a$, $a$'%s 首次登录，没有人员档案，账号暂未启用。请确认在岗，或并入已有档案。'$a$),
    ('decide_center', $a$'申诉已同意：%s 在课题「%s」的成员资格恢复。课题不直接加人，请在课题下选一个研究单元把他加进名单'$a$, $a$'申诉已同意，%s 恢复「%s」的成员资格。请选一个研究单元把人加进去。'$a$),
    ('leave_h_recall', $a$'人员离开：%s 已离开中心，名下有 %s 项集群账号、API key 或资产待收回，见「我的事项」'$a$, $a$'%s 已离开中心，有 %s 项集群账号、API key 或资产要收回。'$a$),
    ('k_on_second_passed', $a$'「%s」二面通过，自动送中心负责人决定没有办成：%s。请在「招聘」里打开这位申请人，手动送决定。'$a$, $a$'「%s」二面通过，自动送决定没办成：%s。请在「招聘」里手动送。'$a$),
    ('update_parallel_report', $a$'平行投稿报备第 %s 号已按退回意见修改，重新提交：%s，项目「%s」（上次退回原因：%s）。请到正则「平行投稿报备」受理登记或退回。'$a$, $a$'平行投稿报备第 %s 号改好重交：%s，「%s」（上次退回：%s）。请受理或退回。'$a$),
    ('submit_parallel_report', $a$'平行投稿报备待受理（第 %s 号）：%s 提交，项目「%s」，合作单位「%s」。请到正则「平行投稿报备」受理登记或退回。'$a$, $a$'平行投稿报备第 %s 号：%s 提交，「%s」，合作单位「%s」。请受理或退回。'$a$),
    ('return_parallel_report', $a$'你的平行投稿报备（第 %s 号，项目「%s」）被退回，需要补充：%s。请到正则「平行投稿报备」修改后重新提交。'$a$, $a$'你的平行投稿报备第 %s 号（「%s」）被退回：%s。请修改后重新提交。'$a$),
    ('cluster_account_verdict', $a$'你登记的集群用户名 %s 没有通过核对：%s。请到所在研究单元页的「GPU 卡时」改正，或申请集群账号。'$a$, $a$'集群用户名 %s 没有通过核对：%s。请到单元页「GPU 卡时」改正，或申请账号。'$a$),
    ('trg_unit_key_due', $a$'研究单元「%s」的成员 %s 已移出名单，请更换这个研究单元的 API key：在服务商处作废旧 key，新 key 在「资产盘点 › 研究单元 API key」加密保存'$a$, $a$'「%s」的成员 %s 已移出，请更换这个单元的 API key：作废旧的，登记新的。'$a$),
    ('trg_stock_waiting', $a$'「%s」已%s %s%s，有已批准的申领等着分发，可在「资源调配 › 入库后待分发」一键分发'$a$, $a$'「%s」已%s %s%s，有已批准的申领等着分发，请去分发。'$a$),
    ('a_on_topup_needed', $a$'待补放：课题「%s」%s 年度预算行「%s」核定数 %s 元，已放 %s 元，差 %s 元（%s）。请在年度预算第 04 步补放到项目·科目，已下达的挂上卡'$a$, $a$'「%s」%s 年「%s」核定 %s 元，已放 %s 元，差 %s 元（%s）。请在第 04 步补放。'$a$),
    ('notify_topic_review', $a$'课题「%s」%s 年度预算明细已提交，可以核算：把各预算行放到项目·科目上；当年各课题都放好后财务岗整年点「核算完成」，核算完成后课题即可支出、兑换名义币'$a$, $a$'课题「%s」%s 年预算明细已提交，请核算：把各预算行放到项目·科目上。'$a$),
    ('reject_line', $a$'课题「%s」%s 年度的预算行「%s」核算时放不下，已驳回：%s。请在课题页对这一行点「调整」，调整通过后由财务岗重新核算；在此之前课题不能核算完成。'$a$, $a$'「%s」%s 年的预算行「%s」核算时放不下，已驳回：%s。请在课题页点「调整」。'$a$),
    ('h_on_tier_settled', $a$'%s 年度预算评定完成：课题「%s」%s评为「%s」，上限 %s 元。请按评定结果核对预算明细，等财务岗核算'$a$, $a$'%s 年预算评定完成：课题「%s」%s评为「%s」，上限 %s 元。请核对预算明细。'$a$),
    ('a_on_fund_project', $a$'项目「%s」%s 年度报学校的预算：%s。请在第 04 步调整核算，再到第 05 步重新报学校'$a$, $a$'项目「%s」%s 年报学校的预算：%s。请调整第 04 步，再从第 05 步重报。'$a$),
    ('propose_labor', $a$'待确认：%s「%s」提报 %s 劳务，%s %s 元。请在工资页的 %s 工资表里确认或退回'$a$, $a$'%s「%s」提报 %s 劳务：%s，%s 元。请确认或退回。'$a$),
    ('resubmit_labor', $a$'待确认：%s「%s」重交 %s 劳务，%s %s 元。请在工资页的 %s 工资表里确认或退回'$a$, $a$'%s「%s」重交 %s 劳务：%s，%s 元。请确认或退回。'$a$),
    ('meeting_live_tick', $a$format('签到通知：%s已开始（%s 北京时间）%s。签到：打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的待办」点「签到」输入。线上参会、挂了飞书会议的自动签到。%s%s'$a$, $a$format('签到通知：%s已开始（%s）%s。打开会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到，也可以输入共享屏幕第一页的签到码。%s%s'$a$),
    ('meeting_live_tick', $a$'打开正则的会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的待办」点「签到」输入。线上参会、挂了飞书会议的自动签到'$a$, $a$'打开会议现场页满 ' || live_signin_minutes() || ' 分钟自动签到，也可以输入共享屏幕第一页的签到码'$a$),
    ('trg_session_pitches', $a$'研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s，已改挂到 %s 那一场；不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end, to_char(nx.held_on, 'MM-DD'))$a$, $a$'%s 的研讨会取消，「%s」的报告申请转到 %s 那一场，不用重新提交。',
          bj_md(old.held_on), r.pname, bj_md(nx.held_on))$a$),
    ('trg_session_pitches', $a$'研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s；%s，排出后自动挂上，不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end,
          case when exists (select 1 from meeting_session m where m.kind = 'seminar' and m.seminar = r.seminar and m.id <> old.id and m.status in ('open','scheduled') and token_period(m.held_on) >= r.per)
               then '已排的场次这个研究单元都申请过，还没有排出新的一场' else '还没有排出下一场' end)$a$, $a$'%s 的研讨会取消，「%s」的报告申请等下一场排出后自动转过去，不用重新提交。',
          bj_md(old.held_on), r.pname)$a$),
    ('finmeet_carry_topics', $a$'财务人事会议会前事项转下一场：原定 %s（北京时间）的财务人事会议%s，你提交的「%s」转到 %s（北京时间）的财务人事会议',
        bj_at(f.starts_at), case f.status when 'missed' then '没有开' else '取消' end, t.title, bj_at(nx.starts_at)$a$, $a$'%s的财务人事会议%s，你提交的「%s」转到 %s 那一场。',
        coalesce(bj_short(f.starts_at) || ' ', ''), case f.status when 'missed' then '没有开' else '取消' end, t.title, bj_say(nx.starts_at)$a$),
    ('finmeet_carry_topics', $a$'财务人事会议会前事项转下一场：原定 %s（北京时间）的财务人事会议%s，你提交的「%s」在下一场排好后转入',
        bj_at(f.starts_at)$a$, $a$'%s的财务人事会议%s，你提交的「%s」等下一场排好后转过去。',
        coalesce(bj_short(f.starts_at) || ' ', '')$a$)) t(fn, a, b) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn and coalesce(p.proargnames[1], '') <> 'p_level';
    if position(r.b in d) > 0 then continue; end if;
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的话：%', r.fn, left(r.a, 60); end if;
    execute n;
  end loop;
end $do$;

-- ---------- 逐处标级别 ----------
do $do$
declare ln text; a text[]; fn regprocedure; d text; n text; pos int; e int; k int; tok text; lb text; c text[];
  nm constant text := 'notify_user_link|notify_user_act|notify_user|notify_sys_link|notify_sys|notify_role|notify_perm|notify_directors|notify_people_admin|notify_obj|notify_seminar|d_notify|f_tell|i_tell|e_tell_perm|e_tell|session_post|session_host_dm|council_notify|parallel_report_tell_acceptors|site_change_tell|promotion_dm|paper_post_dm';
  pat text := '(perform\s+(public\.)?(' || nm || ')\s*\()|(jsonb_build_object\s*\(\s*(?=''text''))';
  lv constant jsonb := '{"L":"log","I":"info","A":"action","U":"urgent"}';
begin
  for ln in select btrim(x) from regexp_split_to_table($m$
finance a_on_budget_year I I I I I A I A A I I I
finance a_on_fixed_changed I
finance a_on_fund_card I I I I I I
finance a_on_fund_project I I I A I I I I I
finance a_on_topup_needed A
submission accept_parallel_report I
task accept_task I A
finance account_year_complete I
token ack_cluster_quota L L L
people add_merit I
research add_query_member L L
research adopt_review I
research aldine_comment_sync L
research aldine_op_done I A
research aldine_op_take A
token allocate_resource I
system api_token_expiry_tick I I
people apply_assessment A
people apply_star_item A
meeting apply_submit A
research arxiv_on_change L L
research ask_snapshot_access A
people assist_check_tick I
people assist_github_tick I A
system assist_handover A
system assist_post_add I/A:has
system assist_post_remove I
system assist_reassign A
system assist_reassign_save A
system assist_remind_tick I . I
people b_on_onboarding_completed I I I
finance b_on_rank_changed A
token buy_api_quota L
token buy_api_quota_real L L
token buy_compute L
token buy_compute_real L L
research c_outcome_for_achievement A I
research c_owner_changed I I I I
research c_unit_ended I L L L I
meeting calendar_missing_alert A
task cancel_task I
token cancel_unit_key_op I
decision center_tell A A
finance check_fixed_change I
research check_outcome I/A:p_ok I/A:p_ok
people check_term_goals I
task claim_task L
finance close_fund_project I I
meeting close_pitch L
meeting pitch_finish L
token cluster_account_verdict I/A:p_ok
token cluster_request_done I
token coin_mint_tick I
token coin_task_give I
system confirm_github_login I A
people confirm_onboard A
finance confirm_project_return I
finance confirm_salary_month I I
research confirm_unit I I I
meeting council_meeting_result_post L
meeting council_member_drop L
meeting council_vote_open_post L
meeting council_vote_result_post L
task create_typed_task A
system cron_beat L
meeting d_motion_withdrawn_notify L L
meeting d_person_left L
meeting d_session_created L
meeting d_session_missed_notify I
people decide_admission I A I
people decide_assessment I I
finance decide_budget_shift I A I
finance decide_cap_request I I
decision decide_center I I A I A I I I I A I I I I I
finance decide_labor I/A:p_ok
finance decide_line_adjust I
finance decide_petty_cash I A
meeting decide_pitch I I
promo decide_promotion A/I:d='return'
token decide_resource_request I A I I I
people decide_term_review A I I
finance director_decide_salary_month A A
meeting director_grant_failed A
task dmeet_book A
people draft_term_review A
task dtask_late_on_overdue A
task dtask_late_take I I I I I A I A
token e_alloc_tick I I
token e_cluster_tick I L
token e_coin_warn_tick I I
token e_person_left I I
token e_purchase_need A
token e_unit_ended I
task edit_task A I I
research end_unit I I
token exchange_budget I
finance execute_fixed_change A I
system f_on_feedback_issue_failed A I
task f_on_person_left A I
system f_on_role_perms_changed I
system feedback_adopt_revoke I
system feedback_answer_dm . I
system feedback_issue_save . I L
system feedback_reply_save A
system feishu_chat_save A
people feishu_contact_note A
people feishu_union_found L A
finance finance_tick I A
token finish_cluster_close A
token finish_cluster_request I
token finish_unit_key_op L L A
meeting finmeet_assign A
meeting finmeet_carry_topics I I
meeting finmeet_item_update I A
meeting finmeet_owner_remind I
finance fixed_change_ask A
token fulfil_resource_request I
finance g_on_line_submitted A A A A
finance g_on_topic_reviewed I
finance g_on_year_reopened I I I
system gh_alert L
system gh_on_ci L
system github_notice L
people give_praise I
token grant_api_quota I L
token grant_compute_hours I L
people grant_role I
meeting h_n_vc_owner_fallback I A
research h_on_achievement_authors I I
people h_on_admission_withdrawn I
people h_on_assessment I A I I
finance h_on_budget_line I I
finance h_on_budget_submitted I
finance h_on_budget_year A I
meeting h_on_council_rep_voted L L
system h_on_feedback_issue_failed L
finance h_on_fund_card I I
finance h_on_fund_project I I I I
people h_on_grant_revoked I
meeting h_on_motion_vote_opened L
submission h_on_parallel_report I I
people h_on_path_done I
finance h_on_petty_withdrawn I
finance h_on_proposal_withdrawn I
research h_on_query L L L L L
finance h_on_ruling I
research h_on_snapshot_perm A
finance h_on_tier_settled I A
research h_on_topic_active I I
finance h_on_topic_cap I
research h_on_unit_withdrawn I
system h_tick I I
people hr_action_v2 A
people hr_action_v4 A
people hr_cancel_exit I I
people hr_private_link_send A
people hr_process_due U
people hr_sync_task A
people hr_urge_work A
people hr_volunteer_interview A
people i_on_assess_task_due I A
people i_on_grant_expiry I I I I
research i_on_query_join_asked L
research i_on_query_join_declined L
task i_on_task_due I I I
finance issue_topic I
finance j_leave_payroll I I
research j_leave_query L
people j_on_handover_completed I
finance j_payroll_posted I
finance j_payroll_unposted I
finance j_person_payroll I
people join_tick A
people k_on_application_rolled_back I
people k_on_invitation_failed A
people k_on_second_passed A
research l_aldine_on_quota L L
research l_aldine_on_unbound A
people leave_h_handover I I
token leave_h_recall A
people leave_h_returned I
system llm_missing_alert L
system llm_usage_log L
people login_feishu_before_onboarding L A
promo mark_promotion_published I
meeting meeting_live_tick U . L L I
meeting meeting_schedule_tick A U
research milestone_drop I I I
meeting motion_set_executor L L L
system nas_probe L L
finance notify_topic_review A
finance notify_year_fixed_review A
people open_term_review I
system outbox_alert_tick L L
token p_coin_award_tell L
token p_coin_expired_tell I
token p_coin_quarter_units I
research p_outcome_checked_investors I
research p_outcome_minted_owner I
token p_person_returned_coins I
token p_unit_invested_tell L
promo paper_post_close I
promo paper_post_page A
meeting pitch_snapshot A
finance procurement_advance I
finance procurement_fail I
people promote I
promo promotion_tell_approver A A
promo promotion_tell_deciders I I
finance propose_labor A
token publish_coin_quarter I
submission r_on_arr_linked I
meeting r_on_pitch_reopened I I
token recall_project_allocation I A
finance register_school_issue I I
finance register_school_reject I I
finance reject_line A
system release_note_send I
research remove_project_member I
research rename_project I I I
task reopen_task A
research reopen_unit I I
token report_cluster_users I
finance request_cap A
token request_unit_key_op L I
finance resubmit_labor A
token resume_unit_key I
token return_allocation I
submission return_parallel_report A
research return_unit A
research roster_add I I
meeting s_council_on_rank L L
research s_on_member_removed I
people s_on_person_confirmed I
people s_on_term_goals I
finance save_petty_cash A
token save_resource_request A A
meeting session_card_send U/I:session_card_now(m.starts_at,p_kind)
meeting session_carry L
token set_allocation_quota I I A
system set_github_login A
meeting set_meeting_minutes L
people set_rank I
token set_secret I
meeting set_seminar_organizer I
meeting set_seminar_organizers I
meeting set_session_speaker I
people set_term_reviewers A
finance settle_petty_cash I
finance shift_budget A A
system site_change_pr L
system site_change_save L A
system site_live_tick L
system site_on_deploy_failed L
promo site_on_news_live I
promo trg_promotion_files_after I
research snapshot_pdf_remind_tick A
decision special_notice I I
finance submit_line_adjust A
finance submit_line_request A
research submit_outcome A
submission submit_parallel_report A
research submit_review I
finance submit_salary_month A
task task_do_finish A I I
task task_progress L
people term_review_route I I
meeting transcript_drafts_save L
meeting transcript_save L
finance trg_a_topic_budget A I
system trg_api_token_event I
research trg_c_roster I
token trg_cluster_request_notice L
meeting trg_meeting_open_dm U
finance trg_notify_change A A I I I
finance trg_notify_pick_decide I
finance trg_notify_pick_new A
finance trg_notify_request A A I A I A I A A I A A I I I I I I I I I I I
finance trg_notify_year I I A I
meeting trg_organizer_min A I
people trg_person_roster I I L
meeting trg_session_pitches I I
token trg_stock_waiting I A I
token trg_unit_key_due A
token u_on_award_revoked I
token u_on_cluster_bound L
system u_on_gh_issue_assigned A
finance unconfirm_salary_month I
meeting undo_meeting_open U
meeting undo_pitch_decision I I
finance unissue_topic I
submission update_parallel_report A
finance v_on_alloc_recalled I
finance v_on_lines_placed I I I
finance v_on_reimb_ask A I
meeting withdraw_snapshot I
$m$, '\n') x where btrim(x) <> '' loop
    a := string_to_array(ln, ' ');
    select p.oid::regprocedure into strict fn from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = a[2];
    -- 以前标过的先去掉，再重新标
    d := regexp_replace(pg_get_functiondef(fn), '/\*lv\*/.*?/\*lv\*/', '', 'g');
    n := ''; pos := 1; k := 0;
    loop
      e := regexp_instr(d, pat, pos, 1, 1, 'i');
      exit when e = 0;
      k := k + 1; tok := a[k + 2];
      n := n || substr(d, pos, e - pos);
      if tok is null then raise exception '% 里的通知比登记的多，请补上级别', a[2]; end if;
      if tok <> '.' then
        c := regexp_match(tok, '^([LIAU])(?:/([LIAU]):(.*))?$');
        if c is null then raise exception '% 第 % 处的级别没有填：%', a[2], k, tok; end if;
        lb := case when c[2] is null then quote_literal(a[1] || ':' || (lv->>c[1])) else format('case when %s then %L else %L end', c[3], a[1] || ':' || (lv->>c[1]), a[1] || ':' || (lv->>c[2])) end;
        n := n || '/*lv*/' || case when substr(d, pos, e - pos) ~* 'jsonb_build_object\s*\(\s*$' then quote_literal('level') || ', ' || lb else '(' || lb || ')::name' end || ', /*lv*/';
      end if;
      pos := e;
    end loop;
    if k <> cardinality(a) - 2 then raise exception '% 里有 % 处通知，登记了 % 处', a[2], k, cardinality(a) - 2; end if;
    execute n || substr(d, pos);
  end loop;
end $do$;

-- ---------- 投稿池：看得到这个池子全部的人知道池子的情况，申请人只收自己那一篇的，要他补的写明补什么、到哪天 ----------
-- 都是私信，不进任何群。谁看得到按 arr_pool_all() 判断，和投稿池页面同一个函数
create or replace function arr_pool_users(p_cycle text) returns uuid[] language plpgsql security definer set search_path = public as $$
declare u uuid; me text := current_setting('app.uid', true); rc text := current_setting('app.role_cache', true); r uuid[] := '{}';
begin
  for u in select id from app_user where active loop
    perform set_config('app.uid', u::text, true), set_config('app.role_cache', '', true);
    if arr_pool_all(p_cycle) then r := r || u; end if;
  end loop;
  perform set_config('app.uid', coalesce(me, ''), true), set_config('app.role_cache', coalesce(rc, ''), true);
  return r;
end $$;
-- 能改这份申请的那个人：研究单元的负责人；中心以外的投稿是登记的人
create or replace function arr_person(r arr_registration) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select owner_id from project where id = r.project_id), r.created_by) $$;
-- 补到哪天：申请截止日；已经过了的，截稿那天（北京时间），和 register_arr 收不收同一个口径
create or replace function arr_until(p_cycle text) returns text language sql stable security definer set search_path = public as $$
  select to_char(case when app_today() <= closes_on then closes_on else (deadline at time zone 'Asia/Shanghai')::date end, 'FMMM" 月 "FMDD" 日"') from arr_cycle where name = p_cycle $$;
-- 还没发出去的旧一条不再发；返回撤下几条
create or replace function arr_unsent(p_key text) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update feishu_outbox set status = 'log', last_error = '后面有更新的一条', updated_at = now() where status in ('held', 'queued') and payload->>'key' = p_key and not (payload ? 'edit_of');
  get diagnostics n = row_count; return n;
end $$;
create or replace function trg_arr_notice() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid; txt text; cy arr_cycle; head text; k text := 'arr_pool:' || new.cycle; fill boolean := false;
begin
  if tg_op = 'UPDATE' then if new.status is not distinct from old.status then return null; end if; end if;
  select * into cy from arr_cycle where name = new.cycle;
  txt := format('「%s」投稿池共 %s 篇，其中 %s 篇还没决定。', arr_title(new.cycle), (select count(*) from arr_registration where cycle = new.cycle and status in ('pending', 'approved')),
    (select count(*) from arr_registration where cycle = new.cycle and status = 'pending'));
  if new.status = 'pending' then
    foreach u in array arr_pool_users(new.cycle) loop perform notice('submission:info', u::text, txt, '#/outcome/arr', null, null, k); end loop;
  else
    -- 池子变了：还没发的那一条跟着改
    update feishu_outbox set payload = payload || jsonb_build_object('text', txt) where status = 'held' and payload->>'key' = k;
  end if;
  -- 题目和理由不写进通知：能看通知记录的人不一定看得到这份申请。写明是哪天交的，点开就是那一份
  if new.status in ('approved', 'moved', 'returned') then
    perform arr_unsent('arr:' || new.id);
    head := format('你 %s交的「%s」投稿申请', to_char(new.created_at at time zone 'Asia/Shanghai', 'FMMM" 月 "FMDD" 日"'), arr_title(new.cycle));
    -- 通过了、互审人还没填的，要申请人填
    fill := new.status = 'approved' and cy.reviewer_mode = 'author' and arr_needs_reviewer(new) and not exists (select 1 from arr_claim where reg_id = new.id and status = 'agreed');
    perform notice(case when new.status = 'returned' or fill then 'submission:action' else 'submission:info' end, arr_person(new)::text, head || case new.status
      when 'approved' then '通过了' || case when fill then '，请从有审稿资格的作者里填一位互审人。' when cy.reviewer_mode = 'registry' then '，接下来由中心分配担保人。' when cy.need_number then '，接下来到 OpenReview 投稿，把编号填回来。' else '。' end
      when 'moved' then format('没有通过，建议改投 %s，理由点开看。', new.suggest_venue)
      else format('退回了，请在 %s前改好再交，要改什么点开看。', arr_until(new.cycle)) end,
      '#/outcome/arr/' || new.id, case when new.status = 'returned' then '去修改' when fill then '去填互审人' end, null, 'arr:' || new.id);
  end if;
  return null;
end $$;
-- 换会转过来的：缺几项的请申请人补，不缺的知会一声。原来那份「建议改投」还没发的，并成这一条
create or replace function arr_moved_tell(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; miss text;
begin
  select * into r from arr_registration where id = p_id;
  select string_agg(case x when 'track' then '投稿方向' when 'resub' then '是否重投' else '作者的审稿资格' end, '、' order by o) into miss
    from jsonb_array_elements(arr_reg_issues(p_id)) i, jsonb_array_elements_text(i->'what') with ordinality w(x, o) where i->>'code' = 'missing';
  miss := regexp_replace(miss, '、([^、]+)$', '和\1');
  perform arr_unsent('arr:' || r.from_id);
  perform notice(case when miss is null then 'submission:info' else 'submission:action' end, arr_person(r)::text,
    format('你的稿件已转到「%s」', arr_title(r.cycle)) || case when miss is null then '，不用再填，等中心负责人决定。' else format('，请补上%s，%s前补完。', miss, arr_until(r.cycle)) end,
    '#/outcome/arr/' || r.id, case when miss is not null then '去补齐' end, null, 'arr:' || r.id);
end $$;
-- 担保撤回：分配的那条还没发的，撤下就行；发过的告诉本人不用填表了。互审人换了人的同理，自己填自己的不发
create or replace function trg_arr_claim_notice() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if arr_unsent('claim:' || new.id) > 0 or new.sponsor_id is null or new.sponsor_id is not distinct from app_uid() then return null; end if;
  if (select reviewer_mode from arr_cycle where name = new.cycle) = 'author' then
    if new.sponsor_id is distinct from new.asked_by and arr_live(new.cycle) then
      perform notice('submission:info', new.sponsor_id::text, format('你不再是《%s》的互审人。', (select left(title, 60) from arr_registration where id = new.reg_id)), '#/outcome/arr');
    end if;
  elsif arr_is(new.cycle) then
    perform notice('submission:info', new.sponsor_id::text, format('「%s」分给你担保的一篇投稿已撤回，不用填担保表了。', arr_title(new.cycle)), '#/outcome/arr');
  end if;
  return null;
end $$;
revoke all on function arr_pool_users(text), arr_person(arr_registration), arr_until(text), arr_unsent(text), trg_arr_notice(), arr_moved_tell(uuid), trg_arr_claim_notice() from public;
create or replace trigger arr_notice after insert or update of status on arr_registration for each row execute function trg_arr_notice();
create or replace trigger arr_notice after update of status on arr_claim for each row when (old.status in ('pending', 'agreed') and new.status = 'withdrawn') execute function trg_arr_claim_notice();
