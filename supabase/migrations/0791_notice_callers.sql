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
  select format(case p.status when 'withdrawn' then '论文《%1$s》已撤回，不再记支持。' when 'closed' then '论文《%1$s》的支持已截止，共 %2$s 人。' else '新论文《%1$s》请大家支持，%3$s（北京时间）截止。' end,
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
    ('aldine_op_take', '（按中心模板建项目，或把研讨会质疑写成批注）', '（按中心模板建项目）'),
    -- 联席会议群不再算在用的群
    ('feishu_chat_save', 'or r.id = council_chat() or exists (select 1 from seminar where chat_id = r.id) then', '/* 在用 */ or exists (select 1 from seminar where chat_id = r.id) then'),
    ('feishu_chat_save', 'case when r.id = council_chat() then ''联席会议群'' end, (select', '/* 研讨会 */ (select'),
    ('trg_person_roster', '、开会并记入质疑', '，并主持开会'),
    -- 担保人要在截稿以后填表；撤回的通知由 trg_arr_claim_notice 发
    ('assign_arr', 'perform notify_user(p_sponsor, format(''ARR 担保已分配：「%s」一轮有一篇投稿由你担保。题目、方向和填表时限在「成果 › 投稿申请」里；做不了的，请在那里写明原因'', r.cycle));',
     'perform notice(''submission:action'', p_sponsor::text, format(''「%s」有一篇投稿由你担保，请在 %s（北京时间）前到 OpenReview 填好担保表。做不了的，点开写明原因。'', arr_title(r.cycle),
      (select bj_at(y.deadline + interval ''48 hours'') from arr_cycle y where y.name = r.cycle)), ''#/outcome/arr/'' || r.id, null, null, ''claim:'' || cid);'),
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
      when 'approved' then '通过了' || case when fill then '，互审人还没填，请从有审稿资格的作者里选一位。' when cy.reviewer_mode = 'registry' then '，接下来由中心分配担保人。' when cy.need_number then '，接下来到 OpenReview 投稿，把编号填回来。' else '。' end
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
  select string_agg(case x when 'track' then '投稿方向' when 'resub' then '是不是重投' else '作者的审稿资格' end, '、' order by o) into miss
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
