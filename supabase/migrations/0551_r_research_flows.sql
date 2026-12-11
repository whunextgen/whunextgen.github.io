-- 联动修补 r 线第三轮（0551）：研究一侧的状态变化各走一条路，并接上该联动的人
-- 一、撤回评定只回退课题本身，下属研究单元不跟着改
-- 二、研讨会场次取消：已挂上的报告申请当即改挂同一研讨会的下一场，并告诉提交人
-- 三、结束讨论、挂回场次各记事件；办结后又挂回的告诉提交人
-- 四、双选提醒走统一发件（notice_send），带上意向或人员档案的编号
-- 五、关上在招募：开着的意向随之关闭并告诉本人（经事件）
-- 六、提交成果等级可挂到具体成果（录用、发表的论文）
-- 七、ARR 担保挂到具体投稿：本研究单元登记 ARR 投稿时自动挂上，也可手动挂
-- 八、主线里按成果认定的任务，按成果记录自动认定
-- 九、本人离开中心：进行中的考核随之撤回，告诉考核人

-- ---------- 一、撤回评定 ----------
create or replace function unsettle_tiers(p_year integer) returns void
language plpgsql security definer set search_path = public as $$
declare y budget_year;
begin
  perform need_perm('budget.approve');
  y := lock_year(p_year);
  if y.stage <> 'fixed' then raise exception '当前阶段不可撤回'; end if;
  if exists (select 1 from v_line where year = p_year and allocated > 0) then raise exception '已有预算行放到项目·科目上，请先撤回核算、清空再撤回'; end if;
  if not exists (select 1 from budget_tier where year = p_year) then raise exception '当前阶段不可撤回'; end if;
  update project_budget_line l set applied = null, fixed = null from project_budget b where b.id = l.budget_id and b.year = p_year;
  delete from project_cap where year = p_year;
  -- 只回退本年度新立项的课题本身；下属研究单元各有各的成立和结束，不跟着改
  update project p set proposed = true, active = true from tier_pick k where k.year = p_year and k.kind = 'new' and p.id = k.project_id;
  update budget_year set stage = 'declare', fixed_total = null, fixed_by = null, fixed_at = null where year = p_year;
  perform emit_event('budget_year', null, 'tiers_unsettled', 'fixed', 'declare', jsonb_build_object('year', p_year));
end $$;

-- ---------- 二、场次取消，改挂下一场 ----------
create or replace function trg_session_pitches() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; nx meeting_session;
begin
  if old.kind = 'seminar' and old.status = 'scheduled' and new.status in ('cancelled','missed') and new.cal_gone_at is null then
    for r in select x.id, x.status, x.seminar, coalesce(x.target_period, s.period_start) as per, s.submitted_by,
                    (select name from project where id = s.project_id) as pname
             from snapshot_pitch x join snapshot s on s.id = x.snapshot_id
             where x.session_id = old.id and x.meeting_id is null and x.status in ('pending','accepted') for update of x loop
      -- 同一研讨会、本期起的下一场（不含正在取消的这一场）
      select m.* into nx from meeting_session m
      where m.kind = 'seminar' and m.seminar = r.seminar and m.id <> old.id and m.status in ('open','scheduled')
        and token_period(m.held_on) >= r.per
      order by m.held_on, m.starts_at nulls last, m.id limit 1;
      if nx.id is not null then
        update snapshot_pitch set session_id = nx.id, target_period = token_period(nx.held_on) where id = r.id;
        perform emit_event('pitch', r.id, 'rescheduled', r.status, r.status, jsonb_build_object('session', old.id, 'to_session', nx.id, 'held_on', nx.held_on));
        perform notify_sys(r.submitted_by, format('研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s，已改挂到 %s 那一场；不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end, to_char(nx.held_on, 'MM-DD')));
      else
        update snapshot_pitch set session_id = null where id = r.id;
        perform emit_event('pitch', r.id, 'unscheduled', r.status, r.status, jsonb_build_object('session', old.id));
        perform notify_sys(r.submitted_by, format('研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s；还没有排出下一场，排出后自动挂上，不用重新提交',
          to_char(old.held_on, 'MM-DD'), r.pname, case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end));
      end if;
    end loop;
  end if;
  return new;
end $$;

-- ---------- 三、结束讨论、挂回场次 ----------
create or replace function close_pitch(p_pitch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project; q record; n int := 0; k int; share numeric; m record; d query_draft; qid uuid; ax text;
begin
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found then raise exception '提交不存在'; end if;
  if not is_organizer(x.seminar) then raise exception '由该研讨会的组织者结束讨论' using errcode = '42501'; end if;
  if x.status <> 'accepted' then raise exception '只有接收讨论的阶段稿可以结束讨论'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  -- 默认记入：剩下的质疑（没删、没被合并的）
  for d in select * from query_draft where pitch_id = p_pitch and status = 'pending' and source = 'card' order by created_at for update loop
    ax := coalesce(d.axis, d.suggested_axis);
    if d.parent_id is null and ax is null then continue; end if;
    qid := add_query(p_pitch, case when d.parent_id is null then ax end, d.body, d.author_id, d.parent_id);
    update query set answered_on_site = coalesce(d.responded = 'live', false) where id = qid;
    update query_draft set status = 'accepted', query_id = qid where id = d.id;
  end loop;
  update snapshot_pitch set status = 'closed', closed_by = app_uid(), closed_at = now() where id = p_pitch;
  for q in select * from query where project_id = s.project_id and status = 'open' and parent_id is null and period_start < s.period_start order by recorded_at loop
    if exists (select 1 from query a where a.parent_id = q.id and a.period_start = s.period_start) then continue; end if;   -- 本期有人再次提出
    select count(*) into k from query_member where query_id = q.id and from_period <= s.period_start;
    if k = 0 then continue; end if;                                                                                         -- 还没有可参与分配的队员
    share := round(16.0 / k, 2);
    update query set status = 'resolved', resolved_period = s.period_start, resolved_pitch = p_pitch where id = q.id;
    for m in select user_id from query_member where query_id = q.id and from_period <= s.period_start loop
      insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) values (s.project_id, m.user_id, q.id, s.period_start, q.axis, share);
      perform notify_user(m.user_id, format('质疑已回应：研究单元「%s」的质疑（%s：%s）本期无人再提，记 %s 名义币，进入研究单元的池子', p.name, axis_label(q.axis), left(q.body, 60), share));
    end loop;
    n := n + 1;
  end loop;
  perform notify_user(p.owner_id, format('研讨会讨论结束：研究单元「%s」第 %s 次阶段稿的讨论已结束，本期新记质疑 %s 条、再次提出 %s 条，已回应 %s 条', p.name, s.seq,
    (select count(*) from query where pitch_id = p_pitch and status <> 'again'), (select count(*) from query where pitch_id = p_pitch and status = 'again'), n));
  perform emit_event('pitch', p_pitch, 'closed', 'accepted', 'closed', jsonb_build_object('unit', s.project_id, 'resolved', n));
  return n;
end $$;

create or replace function pitch_to_meeting(p_pitch uuid, p_event uuid, p_format text default 'oral') returns void
language plpgsql security definer set search_path = public as $$
declare e attend_event; x snapshot_pitch; s snapshot; sid uuid;
begin
  select * into e from attend_event where id = p_event;
  if not found or e.kind <> 'seminar' then raise exception '这场会不是主题研讨会'; end if;
  if not is_organizer(e.seminar) then raise exception '由该研讨会的组织者加入' using errcode = '42501'; end if;
  select * into x from snapshot_pitch where id = p_pitch for update;
  if not found or x.seminar <> e.seminar then raise exception '这份报告申请不是这个研讨会的'; end if;
  select * into s from snapshot where id = x.snapshot_id;
  if coalesce(x.target_period, s.period_start) <> token_period(e.held_on) then raise exception '只能加入本场那一期的报告申请'; end if;
  if x.status = 'declined' then raise exception '未接收的报告申请不能加入，请先到「迭代」页撤回不接收'; end if;
  if x.status = 'accepted' and x.id in (select meeting_pitch_ids(p_event)) then raise exception '这份已在本场'; end if;
  if x.status = 'closed' and exists (select 1 from query where resolved_pitch = x.id) then
    raise exception '这份办结时已结算了上期的质疑，不能恢复'; end if;
  sid := (select m.id from meeting_session m where m.event_id = e.id);
  if x.status = 'pending' then perform decide_pitch(x.id, true, null, coalesce(p_format, 'oral')); end if;
  update snapshot_pitch set status = 'accepted', closed_by = null, closed_at = null, meeting_id = e.id, session_id = coalesce(sid, session_id) where id = x.id;
  -- 办结后又挂回、或挂到别的场次，都只经这里：记事件，由 r_on_pitch_reopened 告诉提交人
  perform emit_event('pitch', x.id, case when x.status = 'closed' then 'reopened' else 'attached' end, x.status, 'accepted',
    jsonb_build_object('meeting', e.id, 'held_on', e.held_on, 'unit', s.project_id));
end $$;

create or replace function r_on_pitch_reopened(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare x snapshot_pitch; s snapshot; p project;
begin
  select * into x from snapshot_pitch where id = e.obj_id;
  if not found then return; end if;
  select * into s from snapshot where id = x.snapshot_id;
  select * into p from project where id = s.project_id;
  perform notify_sys(s.submitted_by, format('报告重新挂上场次：研究单元「%s」第 %s 次阶段稿已由组织者挂回 %s 的研讨会，讨论重新打开，结束后再办结',
    p.name, s.seq, to_char((e.data->>'held_on')::date, 'MM-DD')));
  if p.owner_id is distinct from s.submitted_by then
    perform notify_sys(p.owner_id, format('报告重新挂上场次：研究单元「%s」第 %s 次阶段稿已挂回 %s 的研讨会', p.name, s.seq, to_char((e.data->>'held_on')::date, 'MM-DD')));
  end if;
end $$;

-- ---------- 四、双选提醒走统一发件 ----------
create or replace function send_selection_reminders() returns jsonb
language plpgsql security definer set search_path = public as $$
declare t record; lid bigint; oid bigint; queued integer := 0; skipped integer := 0; ok text; oi uuid; hr text := (select name from app_user where id = app_uid());
begin
  perform need_perm('selection.remind');
  -- 序列化按钮连点/多位人事并发，唯一键保证同人同类每天最多入队一次。
  perform pg_advisory_xact_lock(152, 1);
  for t in select * from selection_reminder_targets() loop
    if t.blocked is not null then skipped := skipped + 1; continue; end if;
    lid := null; ok := null; oi := null; oid := null;
    insert into selection_reminder_log(user_id, audience, remind_on, requested_by)
      values (t.user_id, t.audience, (now() at time zone 'Asia/Shanghai')::date, app_uid())
      on conflict (user_id, audience, remind_on) do nothing returning id into lid;
    if lid is null then skipped := skipped + 1; continue; end if;
    -- 卡片挂的对象：表达过意向的挂本人最早一条开着的意向；负责人挂收到的最早一条；还没有意向的挂本人的人员档案
    if t.audience = 'contact' then
      select 'interest', i.id into ok, oi from recruit_interest i where i.user_id = t.user_id and i.status = 'open' order by i.created_at limit 1;
    elsif t.audience = 'owner' then
      select 'interest', i.id into ok, oi from recruit_interest i join project p on p.id = i.project_id
      where p.owner_id = t.user_id and i.status = 'open' and p.active order by i.created_at limit 1;
    else
      select 'person', pr.id into ok, oi from person pr where pr.user_id = t.user_id order by pr.updated_at desc nulls last limit 1;
    end if;
    perform notice_send(t.user_id, jsonb_build_object('text', t.message, 'by', hr, 'url', '#/select', 'btn', '查看双选',
      'selection_reminder', t.audience, 'obj_kind', ok, 'obj_id', oi), false);
    select max(x.id) into oid from feishu_outbox x
    where x.created_at = now() and x.payload->>'selection_reminder' = t.audience
      and (x.user_id = t.user_id or x.payload->>'forwarded_from' = t.user_id::text);
    if oid is null then
      -- 没能入队（无飞书身份、重复等）：不占今天的名额，记为跳过
      delete from selection_reminder_log where id = lid;
      skipped := skipped + 1; continue;
    end if;
    update selection_reminder_log set outbox_id = oid where id = lid;
    queued := queued + 1;
  end loop;
  return jsonb_build_object('queued', queued, 'skipped', skipped);
end $$;

-- ---------- 五、关上在招募 ----------
create or replace function set_unit_recruiting(p_unit uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '在招募由研究单元负责人或中心负责人开关' using errcode = '42501'; end if;
  if p.unit_status = 'ended' then raise exception '研究单元已结束，不再招募'; end if;
  if p_on is null then raise exception '请选择打开或关上'; end if;
  update project set recruiting = p_on where id = p_unit;
  if coalesce(p.recruiting, true) = p_on then return; end if;   -- 没变的照常记一笔，不发事件
  perform emit_event('unit', p_unit, 'recruiting_changed', case when coalesce(p.recruiting, true) then 'open' else 'closed' end,
    case when p_on then 'open' else 'closed' end, '{}'::jsonb);
end $$;

create or replace function r_on_recruiting_closed(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare p project; r record; n int := 0;
begin
  if e.to_state is distinct from 'closed' then return; end if;
  select * into p from project where id = e.obj_id;
  if not found then return; end if;
  for r in update recruit_interest i set status = 'closed' where i.project_id = p.id and i.status = 'open' returning i.id, i.user_id loop
    perform notify_sys(r.user_id, format('意向关闭：研究单元「%s」已关上招募，你的意向随之关闭；可以到研究目录「双选」另表意向', p.name));
    perform emit_event('interest', r.id, 'closed', 'open', 'closed', jsonb_build_object('reason', 'recruiting_closed'));
    n := n + 1;
  end loop;
  if n > 0 and p.owner_id is distinct from e.actor then
    perform notify_sys(p.owner_id, format('研究单元「%s」的在招募已由 %s 关上，开着的 %s 条意向随之关闭，已告诉对方', p.name,
      coalesce((select name from app_user where id = e.actor), '中心负责人'), n));
  end if;
end $$;

-- ---------- 六、提交成果等级挂到具体成果 ----------
drop function if exists submit_outcome(uuid, integer, text, text, text);
create function submit_outcome(p_project uuid, p_level integer, p_link text, p_venue text default null, p_note text default null, p_achievement uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare p project; l text := btrim(coalesce(p_link, '')); o outcome; oid uuid; a achievement;
begin
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '研究单元不存在或尚未成立'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.setup')) then raise exception '仅研究单元负责人和副手可提交成果' using errcode = '42501'; end if;
  if p_level is null or p_level not between 1 and 4 then raise exception '成果级别仅限一至四级'; end if;
  if p_achievement is not null then
    select * into a from achievement where id = p_achievement;
    if not found or a.project_id <> p_project then raise exception '所选论文不是本研究单元的成果'; end if;
    if a.withdrawn_at is not null then raise exception '所选论文的录用已撤销'; end if;
    if l = '' then l := coalesce(a.link, ''); end if;
  end if;
  if l !~ '^https?://\S+$' or length(l) > 500 then raise exception '请填写可公开访问的链接'; end if;
  if p_level = 1 and l !~* 'arxiv\.org|openreview\.net' then raise exception '一级成果须为公开发布：请填写 arXiv 或公开投稿页的链接'; end if;
  if p_level > 1 and not exists (select 1 from outcome where project_id = p_project and level = 1 and not rejected and withdrawn_at is null) then
    raise exception '须先提交一级成果（公开发布）';
  end if;
  if length(coalesce(p_note, '')) > 500 or length(coalesce(p_venue, '')) > 120 then raise exception '说明不得超过 500 个字，去向不得超过 120 个字'; end if;
  if p_achievement is null then
    select * into o from outcome where project_id = p_project and level = p_level and achievement_id is null for update;
  else
    select * into o from outcome where achievement_id = p_achievement and level = p_level for update;
  end if;
  if found then
    if not o.rejected and o.checked_at is not null then raise exception '该级成果已核对通过，不得修改'; end if;
    update outcome set link = l, venue = coalesce(nullif(btrim(coalesce(p_venue, '')), ''), a.venue), note = nullif(btrim(coalesce(p_note, '')), ''),
           submitted_by = app_uid(), submitted_at = now(), checked_by = null, checked_at = null, rejected = false, check_note = null where id = o.id;
    oid := o.id;
  else
    insert into outcome (project_id, level, link, venue, note, submitted_by, achievement_id)
    values (p_project, p_level, l, coalesce(nullif(btrim(coalesce(p_venue, '')), ''), a.venue), nullif(btrim(coalesce(p_note, '')), ''), app_uid(), p_achievement)
    returning id into oid;
  end if;
  perform emit_event('outcome', oid, 'submitted', null, 'pending', jsonb_strip_nulls(jsonb_build_object('unit', p_project, 'level', p_level, 'achievement', p_achievement)));
  perform notify_user(u.id, format('成果待核对：研究单元「%s」提交了%s成果%s', p.name, (array['一级', '二级', '三级', '四级'])[p_level],
    coalesce('（论文「' || left(a.title, 40) || '」）', '')))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  return oid;
end $$;
grant execute on function submit_outcome(uuid, integer, text, text, text, uuid) to app_api;

-- ---------- 七、ARR 担保挂到具体投稿 ----------
alter table arr_claim add column if not exists submission_id uuid references submission(id) on delete set null;
insert into path_param (key, value) values ('arr_venue_re', to_jsonb('(^|[^a-z])arr([^a-z]|$)|rolling review'::text)) on conflict (key) do nothing;

create or replace function arr_venue(p_venue text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_venue, '') ~* coalesce((select value #>> '{}' from path_param where key = 'arr_venue_re'), '(^|[^a-z])arr([^a-z]|$)')
$$;

-- 本研究单元登记了 ARR 投稿（本稿）：挂到本单元还在用的担保上（本轮优先，已同意优先）
create or replace function trg_r_arr_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if new.relation <> 'self' or not arr_venue(new.venue) then return null; end if;
  if exists (select 1 from arr_claim where submission_id = new.id) then return null; end if;
  select c.id into cid from arr_claim c
  where c.project_id = new.project_id and c.status in ('agreed','pending') and c.submission_id is null
  order by (c.cycle = arr_current()) desc, (c.status = 'agreed') desc, c.asked_at desc limit 1;
  if cid is null then return null; end if;
  update arr_claim set submission_id = new.id where id = cid;
  perform emit_event('arr_claim', cid, 'linked', null, null, jsonb_build_object('submission', new.id, 'auto', true));
  return null;
end $$;
drop trigger if exists r_arr_submission on submission;
create trigger r_arr_submission after insert or update of venue, relation on submission for each row execute function trg_r_arr_submission();

-- 手动挂或改挂（自动没认出 ARR 的）：研究单元负责人或人事岗；p_submission 为空则解开
create or replace function link_arr_submission(p_claim uuid, p_submission uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c arr_claim; s submission;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into c from arr_claim where id = p_claim for update;
  if not found then raise exception '担保申请不存在'; end if;
  if not ((select owner_id from project where id = c.project_id) = app_uid() or has_perm('people.manage')) then
    raise exception '由研究单元负责人或人事岗挂投稿' using errcode = '42501'; end if;
  if c.status not in ('pending','agreed') then raise exception '这项担保已结束'; end if;
  if p_submission is not null then
    select * into s from submission where id = p_submission;
    if not found or s.project_id <> c.project_id or s.relation <> 'self' then raise exception '只能挂本研究单元的投稿'; end if;
    if exists (select 1 from arr_claim where submission_id = p_submission and id <> p_claim) then raise exception '这篇投稿已挂在另一项担保上'; end if;
  end if;
  if c.submission_id is not distinct from p_submission then return; end if;
  update arr_claim set submission_id = p_submission where id = p_claim;
  perform emit_event('arr_claim', p_claim, case when p_submission is null then 'unlinked' else 'linked' end, null, null,
    jsonb_strip_nulls(jsonb_build_object('submission', p_submission, 'from', c.submission_id)));
end $$;
grant execute on function link_arr_submission(uuid, uuid) to app_api;

-- 挂上后告诉担保人：担保用在了哪篇稿子
create or replace function r_on_arr_linked(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare c arr_claim; s submission;
begin
  select * into c from arr_claim where id = e.obj_id;
  select * into s from submission where id = (e.data->>'submission')::uuid;
  if c.id is null or s.id is null then return; end if;
  perform notify_sys(c.sponsor_id, format('ARR 担保已对上投稿：你为研究单元「%s」在「%s」一轮的担保，用于投稿「%s」（%s）',
    (select name from project where id = c.project_id), c.cycle, left(s.title, 60), s.venue));
end $$;

create or replace view api.arr_claim as
 SELECT c.id,
    c.cycle,
    (c.cycle = arr_current()) AS current,
    c.project_id,
    p.code AS unit_code,
    p.name AS unit_name,
    c.sponsor_id,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = c.sponsor_id)) AS sponsor_name,
    c.status,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = c.asked_by)) AS asked_by_name,
    c.asked_at,
    c.decided_at,
    c.note,
    ((c.status = 'pending'::text) AND (c.sponsor_id = app_uid()) AND (c.cycle = arr_current())) AS can_answer,
    (((c.status = 'pending'::text) AND ((c.asked_by = app_uid()) OR (p.owner_id = app_uid()) OR has_perm('people.manage'::text))) OR ((c.status = 'agreed'::text) AND ((c.sponsor_id = app_uid()) OR has_perm('people.manage'::text)))) AS can_withdraw,
    c.submission_id,
    ( SELECT s.title FROM submission s WHERE (s.id = c.submission_id)) AS submission_title,
    ((c.status = ANY (ARRAY['pending'::text, 'agreed'::text])) AND ((p.owner_id = app_uid()) OR has_perm('people.manage'::text))) AS can_link
   FROM (arr_claim c
     JOIN project p ON ((p.id = c.project_id)))
  WHERE ((app_role() IS NOT NULL) AND (can_see_project(c.project_id) OR (c.sponsor_id = app_uid()) OR has_perm('people.manage'::text)));
grant select on api.arr_claim to app_api;

-- ---------- 八、主线：按成果认定的任务自动认定 ----------
insert into path_param (key, value) values ('path_journal_venue', to_jsonb('journal|transactions|期刊|学报|tacl|tpami|tkde|tois|tist|jmlr|cl journal'::text)) on conflict (key) do nothing;

create or replace function path_auto(p_person uuid, p_code text) returns table(done boolean, progress text)
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select user_id from person where id = p_person); n int; jre text; since timestamptz;
begin
  if u is null then return query select false, '尚未对应中台账号'; return; end if;
  jre := coalesce((select value #>> '{}' from path_param where key = 'path_journal_venue'), 'journal|transactions|期刊');
  if p_code = 'ri-unit' then
    return query select exists (select 1 from project_member m join project p on p.id = m.project_id where m.user_id = u and p.layer = 'paper' and not p.proposed)
                     or exists (select 1 from project p where p.owner_id = u and p.layer = 'paper' and not p.proposed), null::text;
  elsif p_code = 'ri-train' then
    return query select course_done(u, 'T101') and course_done(u, 'T102') and course_done(u, 'T103'),
      format('已完成 %s / 3 项', (course_done(u, 'T101'))::int + (course_done(u, 'T102'))::int + (course_done(u, 'T103'))::int);
  elsif p_code = 'ri-three' then
    select count(distinct e.period_start)::int into n from nominal_entry e where e.user_id = u;
    return query select n >= 3, format('已有 %s 期，共需 3 期', least(n, 3));
  elsif p_code = 'ra-unit' then
    return query select exists (select 1 from project p where p.owner_id = u and p.layer = 'paper' and not p.proposed), null::text;
  elsif p_code = 'ra-biweekly' then
    -- 按登记人计，只计研究单元的双周表：研究单元换了负责人，已登记的期数不转给新负责人
    select count(distinct r.period_start)::int into n from biweekly_report r join project p on p.id = r.project_id
      where p.layer = 'paper' and r.submitted_by = u;
    return query select n >= 6, format('已登记 %s 期，共需 6 期', least(n, 6));
  elsif p_code = 'ra-mentor' then
    return query select exists (select 1 from assessment where kind = 'ra' and status = 'passed' and mentor_id = u), null::text;
  elsif p_code = 'rs-mentor' then
    return query select exists (select 1 from assessment where kind = 'researcher' and status = 'passed' and mentor_id = u), null::text;
  elsif p_code = 'pi-star' then
    return query select exists (select 1 from assessment where kind = 'rising_star' and status = 'passed' and mentor_id = u), null::text;
  -- 以下按成果记录认定（verify = outcome）
  elsif p_code = 'rs-units' then
    -- 本人负责的课题之下，取得已核对成果等级的研究单元数
    select count(distinct o.project_id)::int into n from outcome o join project un on un.id = o.project_id join project tp on tp.id = un.parent_id
      where tp.owner_id = u and o.checked_at is not null and not o.rejected and o.withdrawn_at is null;
    return query select n >= 2, format('已有 %s 个研究单元取得成果，共需 2 个', least(n, 2));
  elsif p_code in ('rs-conf', 'rs-journal') then
    -- 本人署名、录用没有撤销的论文；去向像期刊的算期刊，其余算会议
    select count(*)::int into n from achievement a join achievement_author x on x.achievement_id = a.id and x.user_id = u
      where a.withdrawn_at is null and ((coalesce(a.venue, '') ~* jre) = (p_code = 'rs-journal'));
    if p_code = 'rs-conf' then return query select n >= 3, format('已有 %s 篇会议论文，共需 3 篇', least(n, 3));
    else return query select n >= 1, format('已有 %s 篇期刊论文，共需 1 篇', least(n, 1)); end if;
  elsif p_code = 'st-collab' then
    -- 成为 Rising Star 之后，本人署名的中心研究单元成果
    select max(rc.decided_at) into since from rank_change rc where rc.person_id = p_person and rc.to_rank = 'rising_star';
    return query select exists (select 1 from achievement a join achievement_author x on x.achievement_id = a.id and x.user_id = u
                                where a.withdrawn_at is null and (since is null or a.created_at >= since)), null::text;
  else
    return query select false, null::text;
  end if;
end $$;

create or replace function path_latch(p_user uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare k int;
begin
  insert into path_done (person_id, task_code, done_on, note, confirmed_by)
  select pr.id, t.code, app_today(), '中台自动', null
  from person pr cross join path_task t
  cross join lateral path_auto(pr.id, t.code) a
  where t.verify in ('auto', 'outcome') and t.ready and pr.user_id is not null and (p_user is null or pr.user_id = p_user) and a.done
  on conflict do nothing;
  get diagnostics k = row_count;
  return k;
end $$;

-- 成果核对、作者登记、去向修改时当即核一次（每轮 path_latch_tick 兜底）
create or replace function trg_r_path_outcome() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if tg_table_name = 'outcome' then
    select tp.owner_id into u from project un join project tp on tp.id = un.parent_id where un.id = new.project_id;
    if u is not null then perform path_latch(u); end if;
  elsif tg_table_name = 'achievement_author' then
    perform path_latch(new.user_id);
  else
    for u in select user_id from achievement_author where achievement_id = new.id loop perform path_latch(u); end loop;
  end if;
  return null;
end $$;
drop trigger if exists r_path_outcome on outcome;
create trigger r_path_outcome after insert or update of checked_at, rejected, withdrawn_at on outcome for each row execute function trg_r_path_outcome();
drop trigger if exists r_path_outcome on achievement_author;
create trigger r_path_outcome after insert on achievement_author for each row execute function trg_r_path_outcome();
drop trigger if exists r_path_outcome on achievement;
create trigger r_path_outcome after update of venue, withdrawn_at on achievement for each row execute function trg_r_path_outcome();

-- ---------- 九、本人离开中心：考核撤回 ----------
create or replace function r_person_left_assess(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare a assessment; x uuid;
begin
  for a in select * from assessment where person_id = e.obj_id and status in ('applied','examining','recommended') for update loop
    -- 已在联席会议表决的，等表决结束，不中途撤
    if exists (select 1 from motion where ref_kind = 'assessment' and ref_id = a.id and status = 'voting') then continue; end if;
    update assessment set status = 'withdrawn', decided_at = now(), decision_note = coalesce(decision_note, '本人已离开中心，考核随之撤回') where id = a.id;
    for x in select id from motion where ref_kind = 'assessment' and ref_id = a.id and status in ('proposed','seconded') loop
      perform motion_withdraw(x, '本人已离开中心，考核随之撤回');
    end loop;
    perform emit_event('assessment', a.id, 'withdrawn', a.status, 'withdrawn', jsonb_build_object('reason', 'left'));
  end loop;
end $$;

create or replace function h_on_assessment(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare a assessment; nm text; who uuid; u uuid; names text;
begin
  select * into a from assessment where id = e.obj_id;
  if not found then return; end if;
  select p.name, p.user_id into nm, who from person p where p.id = a.person_id;
  if e.event = 'examiner_joined' then
    perform notify_user(who, format('RA 考核：%s 认领为你的考核人（%s/2）%s', (select name from app_user where id = (e.data->>'user')::uuid), e.data->>'count',
      case when (e.data->>'count')::int >= 2 then '。两名考核人已齐，等他们布置小任务' else '' end));
    if (e.data->>'count')::int >= 2 then
      select string_agg(x.name, '、' order by ae.user_id) into names from assessment_examiner ae join app_user x on x.id = ae.user_id where ae.assessment_id = a.id;
      for u in select user_id from assessment_examiner where assessment_id = a.id loop
        perform notify_sys(u, format('RA 考核：%s 的两名考核人已齐（%s），请商量后由一人布置小任务', nm, names));
      end loop;
    end if;
  elsif e.event = 'withdrawn' then
    for u in select user_id from assessment_examiner where assessment_id = a.id loop
      if e.data->>'reason' = 'left' then
        perform notify_sys(u, format('%s 已离开中心，%s随之撤回，你不用再考核', nm, coalesce(assess_label(a.kind), '考核')));
      else
        perform notify_user(u, format('%s 撤回了%s申请，你不用再考核', nm, coalesce(assess_label(a.kind), '考核')));
      end if;
    end loop;
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('pitch', 'reopened', 'r_on_pitch_reopened', 'r 线：办结后挂回场次，告诉提交人和负责人'),
  ('unit', 'recruiting_changed', 'r_on_recruiting_closed', 'r 线：关上在招募时关闭开着的意向并告诉本人'),
  ('arr_claim', 'linked', 'r_on_arr_linked', 'r 线：担保挂上投稿后告诉担保人'),
  ('person', 'left', 'r_person_left_assess', 'r 线：本人离开中心，进行中的考核撤回')
on conflict do nothing;
