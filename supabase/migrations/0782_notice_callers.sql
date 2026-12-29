-- 0782 各系统的通知逐个标级别（0781 的四级）
--   每一行：系统、函数、按出现先后的各处通知的级别。L log，I info，A action，U urgent；「.」不是通知，跳过；「I/A:条件」是条件成立时 I、否则 A。
--   定级的规矩：要收件人动手才能往下走的是 action；结果、进展、知会是 info；会议改期、取消、马上开会是 urgent；
--   程序出错、同步、代码动态、认领、换卡时是 log；投稿池是 info；催办和到期提醒是 info，不当待办重复催。
--   某个函数里通知的处数对不上（别的改动加减过），直接报错，不猜。以后改这些函数的，新写的通知也要带级别，没带的只留记录、不发（test/notice-level.test.mjs 会查）。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/member.md、director.md）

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
research add_query_member I I
research adopt_review I
research aldine_comment_sync I
research aldine_op_done I A
research aldine_op_take A
token allocate_resource I
system api_token_expiry_tick I I
people apply_assessment A
people apply_star_item A
meeting apply_submit A
research arxiv_on_change L L
research ask_snapshot_access A
submission assign_arr I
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
research biweekly_task_mark L
token buy_api_quota L
token buy_api_quota_real L L
token buy_compute L
token buy_compute_real L L
research c_outcome_for_achievement A I
research c_owner_changed I I I I
research c_unit_ended I I I I I
meeting calendar_missing_alert A
task cancel_task I
token cancel_unit_key_op I
decision center_tell A A
finance check_fixed_change I
research check_outcome I/A:p_ok I/A:p_ok
people check_term_goals I
task claim_task L
finance close_fund_project I I
meeting close_pitch I I
token cluster_account_verdict I/A:p_ok
token cluster_request_done I
token coin_mint_tick I
token coin_task_give I
system confirm_github_login I A
people confirm_onboard A
finance confirm_project_return I
finance confirm_salary_month I I
research confirm_unit I I I
meeting council_meeting_result_post I
meeting council_member_drop I
meeting council_vote_open_post I
meeting council_vote_result_post I
task create_typed_task A
system cron_beat L
meeting d_motion_withdrawn_notify I I
meeting d_person_left I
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
task dmeet_book A A I
task dmeet_close U
task dmeet_rebook U I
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
research h_n_biweekly_task_ticked I
meeting h_n_vc_owner_fallback I A
research h_on_achievement_authors I I
people h_on_admission_withdrawn I
people h_on_assessment I A I I
finance h_on_budget_line I I
finance h_on_budget_submitted I
finance h_on_budget_year A I
meeting h_on_council_rep_voted I I
system h_on_feedback_issue_failed L
finance h_on_fund_card I I
finance h_on_fund_project I I I I
people h_on_grant_revoked I
meeting h_on_motion_vote_opened I
submission h_on_parallel_report I I
people h_on_path_done I
finance h_on_petty_withdrawn I
finance h_on_proposal_withdrawn I
research h_on_query I I I I I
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
research i_on_query_join_asked A
research i_on_query_join_declined I
task i_on_task_due I I I
finance issue_topic I
finance j_leave_payroll I I
research j_leave_query I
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
meeting meeting_live_tick U . I I I
meeting meeting_schedule_tick A U
research milestone_drop I I I
meeting motion_set_executor A I I
system nas_probe L L
finance notify_topic_review A
finance notify_year_fixed_review A
meeting office_cal_seen U U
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
promo paper_post_page A I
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
meeting s_council_on_rank I I
research s_on_member_removed I
people s_on_person_confirmed I
people s_on_term_goals I
finance save_petty_cash A
token save_resource_request A A
meeting session_card_send U/I:p_kind='agenda'
meeting session_carry I
meeting session_notify_cancel U U U U
meeting session_notify_change U U U U
token set_allocation_quota I I A
system set_github_login A
meeting set_meeting_minutes I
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
meeting transcript_drafts_save A
meeting transcript_save A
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
people trg_person_roster I I I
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
token unit_pause_sync I
research unit_stall_tick I I I
submission update_parallel_report A
finance v_on_alloc_recalled I
finance v_on_lines_placed I I I
finance v_on_reimb_ask A I
submission withdraw_arr I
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
        c := regexp_match(tok, '^(\w)(?:/(\w):(.*))?$');
        lb := case when c[2] is null then quote_literal(a[1] || ':' || (lv->>c[1])) else format('case when %s then %L else %L end', c[3], a[1] || ':' || (lv->>c[1]), a[1] || ':' || (lv->>c[2])) end;
        n := n || '/*lv*/' || case when substr(d, pos, e - pos) ~* 'jsonb_build_object\s*\(\s*$' then quote_literal('level') || ', ' || lb else '(' || lb || ')::name' end || ', /*lv*/';
      end if;
      pos := e;
    end loop;
    if k <> cardinality(a) - 2 then raise exception '% 里有 % 处通知，登记了 % 处', a[2], k, cardinality(a) - 2; end if;
    execute n || substr(d, pos);
  end loop;
end $do$;

-- ---------- 会议：有自己群的研讨会只发自己的群 ----------
-- 没设群的研讨会、讲座原来发大群，现在大群不收，会在群通知记录里留一条「没有发」
create or replace function session_targets(p_session uuid) returns text[] language sql stable security definer set search_path = public as $$
  select case when m.kind = 'finance' then array['finmeet'] when m.kind = 'council' then array['council'] when m.kind = 'seminar' and sm.chat_id is not null then array[sm.chat_id] else array['group'] end
  from meeting_session m left join seminar sm on sm.code = m.seminar where m.id = p_session
$$;

-- ---------- 宣传和置顶通知：发大群的两类 ----------
-- 中心负责人直接发布的是置顶通知；经审批的、审批人直接发的是宣传
create or replace function promotion_payload(p promotion, p_at text default null) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('text', p.final_text,
    'say', notice_say(coalesce(nullif(regexp_replace(btrim(coalesce(p.notice_title, '')), '[。：；]$', ''), '') || '。', '') || p.final_text),
    'big', case when p.direct and exists (select 1 from app_user u where u.id = p.decided_by and u.role = 'director') then 'pin' else 'promo' end, 'promotion', p.id,
    'url', p.btn_url, 'btn', p.btn_text,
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
     E'declare oid bigint; len int := length(concat(p.notice_title, p.final_text));\nbegin\n  if p.btn_url is null and len > 119 then raise exception ''发到大群的只显示 120 字（现在 % 字），请写短，或填按钮链接让人去看全文'', len; end if;'),
    ('release_note_send', 'if tg not in (''assist'', ''group'') then raise exception ''只能发协助群或全员群''; end if;', 'if tg <> ''assist'' then raise exception ''更新说明只发协助群，全员大群只发置顶通知和宣传''; end if;'),
    ('release_record', 'case when split_part(v, ''.'', 3) = ''0'' then ''group'' else ''assist'' end', '''assist'' /* 不进大群 */')) t(fn, a, b) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    if position(r.b in d) > 0 then continue; end if;
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $do$;
update release_note set target = 'assist' where status = 'pending' and target = 'group';

-- ---------- 投稿池：看得到投稿池的人知道池子的情况，申请人只收自己那一篇的结果 ----------
-- 谁看得到按 arr_all() 判断，和投稿池页面同一个函数
create or replace function arr_pool_users() returns uuid[] language plpgsql security definer set search_path = public as $$
declare u uuid; me text := current_setting('app.uid', true); rc text := current_setting('app.role_cache', true); r uuid[] := '{}';
begin
  for u in select id from app_user where active loop
    perform set_config('app.uid', u::text, true), set_config('app.role_cache', '', true);
    if arr_all() then r := r || u; end if;
  end loop;
  perform set_config('app.uid', coalesce(me, ''), true), set_config('app.role_cache', coalesce(rc, ''), true);
  return r;
end $$;
create or replace function trg_arr_notice() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid; txt text;
begin
  if tg_op = 'UPDATE' then if new.status is not distinct from old.status then return null; end if; end if;
  txt := format('投稿池本轮共 %s 篇，其中 %s 篇还没决定。', (select count(*) from arr_registration where cycle = new.cycle and status in ('pending', 'approved')),
    (select count(*) from arr_registration where cycle = new.cycle and status = 'pending'));
  if new.status = 'pending' then
    foreach u in array arr_pool_users() loop perform notice('submission:info', u::text, txt, '#/outcome/arr', null, null, 'arr_pool'); end loop;
  else
    -- 池子变了：还没发的那一条跟着改
    update feishu_outbox set payload = payload || jsonb_build_object('text', txt) where status = 'held' and payload->>'key' = 'arr_pool';
  end if;
  -- 题目和理由不写进通知：能看通知记录的人不一定看得到这份申请。写明是哪天交的，点开就是那一份
  if new.status in ('approved', 'moved', 'returned') and new.created_by is not null then
    perform notice('submission:info', new.created_by::text, format('你 %s 交的 ARR 投稿申请%s', to_char(new.created_at at time zone 'Asia/Shanghai', 'FMMM月FMDD日'), case new.status
      when 'approved' then '通过了，接下来由中心分配担保人。' when 'moved' then '没有通过，建议改投别的会，理由点开看。' else '退回了，改好可以再交，理由点开看。' end),
      '#/outcome/arr/' || new.id, null, null, 'arr:' || new.id);
  end if;
  return null;
end $$;
revoke all on function arr_pool_users(), trg_arr_notice() from public;
drop trigger if exists arr_notice on arr_registration;
create trigger arr_notice after insert or update of status on arr_registration for each row execute function trg_arr_notice();
