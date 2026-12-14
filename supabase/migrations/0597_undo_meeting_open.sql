-- 0597 误点「开会」可以撤销（议题 #230：会议时间没到，误触开会，能否回滚至开会前）
--   一、会议现场页「撤销开会」：开会时写下的记录一条都没有的（没人签到、没纪要、没记入质疑、没表决、没读到录音），可以恢复到开会前。
--       排期的那一场改回已排期，到点仍会自动开会，签到通知重新发；误点补建的「临时开会」那一场删掉。
--   二、还没发出去的开会提醒、签到卡片一并删掉；签到卡片已经发到群里的，撤销时在同一个群说一声。
--   三、只有能开这场会的人能撤销。散过会的不能撤销（散会已按签到记出勤）；有人签到、写了纪要、记入了质疑或表了决的也不能撤销。
--   四、排期的那一场已经到开会时间（以及时间未定的讲座除外）的不能撤销：时间到了本就该开会，撤销了定时任务几分钟内又会开。
--       这一场不开的，到排期里取消。误点补建的临时场次不受这一条限制。
--   五、撤销记 session.unopened 事件，可查。
-- 指南：已同步（web/src/guide.tsx 会议现场一节写明「撤销开会」的条件与结果；docs/manual 同步）

-- ---------- 撤销开会 ----------
create or replace function undo_meeting_open(p_event uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e attend_event; m meeting_session; tgt text[]; nm text; url text; btn text; adhoc boolean := false;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into e from attend_event where id = p_event for update;
  if not found then raise exception '会议不存在'; end if;
  if not can_run_event(e.kind, e.seminar, e.recorded_by) then raise exception '由开会的人撤销开会' using errcode = '42501'; end if;
  if e.ended_at is not null then raise exception '已经散会，不能撤销开会'; end if;
  if exists (select 1 from attend where event_id = p_event) then raise exception '已经有人签到，不能撤销开会'; end if;
  if coalesce(e.minutes_link, '') <> '' or exists (select 1 from meeting_minutes where event_id = p_event and (link is not null or body is not null)) then
    raise exception '已经写了纪要，不能撤销开会'; end if;
  if exists (select 1 from snapshot_pitch where meeting_id = p_event) then raise exception '已经记入质疑，不能撤销开会'; end if;
  if exists (select 1 from meeting_transcript where event_id = p_event and body is not null) then raise exception '已经读到录音，不能撤销开会'; end if;
  if exists (select 1 from motion where meeting_id = p_event and status <> 'seconded') then raise exception '已经表决，不能撤销开会'; end if;

  select * into m from meeting_session where event_id = p_event for update;
  if m.id is not null and m.source <> 'adhoc' and m.starts_at is not null and app_now() >= m.starts_at then
    raise exception '已经到开会时间，不能撤销开会；这一场不开，请到排期里取消';
  end if;
  if m.id is not null then
    adhoc := m.source = 'adhoc';
    tgt := session_targets(m.id);
    nm := coalesce(e.title, case e.kind when 'seminar' then (select name from seminar where code = e.seminar) || '主题研讨会'
      when 'lecture' then '周日讲座' when 'council' then '联席会议' when 'finance' then '财务人事会议' when 'training' then '训练课程' else '自建会议' end);
    url := case m.kind when 'seminar' then '#/seminar/' || m.seminar when 'council' then '#/council' else null end;
    btn := case m.kind when 'seminar' then '查看研讨会' when 'council' then '查看联席会议' else null end;
    if adhoc then
      -- 误点补建的一场：连同这一场一起删掉，排期里不留痕迹
      delete from meeting_session where id = m.id;
    else
      -- 排期的那一场回到开会前：到点仍自动开会，签到通知重新发
      update meeting_session set status = 'scheduled', event_id = null, auto_opened = false, auto_ended = false,
        signin_sent_at = null, live_hash = null, live_sent_at = null, live_msg_id = null, final_sent_at = null, updated_at = now()
      where id = m.id;
      perform emit_event('session', m.id, 'unopened', 'open', 'scheduled',
        jsonb_strip_nulls(jsonb_build_object('kind', m.kind, 'seminar', m.seminar, 'course', m.course, 'note', '撤销开会')));
    end if;
  end if;

  -- 联席会议的议题从这一场卸下来，回到已附议
  update motion set meeting_id = null where meeting_id = p_event;
  -- 还没发出去的开会提醒、签到卡片不再发
  delete from feishu_outbox where status = 'queued' and payload->>'url' = '#/live/' || p_event;
  delete from attend_event where id = p_event;

  -- 签到卡片已经发到群里的：在同一个群里说一声，免得有人还去签到
  if m.id is not null and m.signin_sent_at is not null then
    perform session_post(tgt, format('会议撤销：%s 的「开会」是误点，已撤销，回到已排期；到开会时间重新开始，届时重新发签到通知。', nm), url, btn);
  end if;
  return jsonb_build_object('undone', true, 'session', m.id, 'adhoc', adhoc);
end $$;
select expose('undo_meeting_open(uuid)');
