-- 研究线（c）五：旧地址和旧说法；几处静默的出口补上通知
-- 私信里的 #/project/<研究单元> 改为 #/unit/<研究单元>；「课题管理」改为研究目录或研究单元主页；「阶段稿与质疑」改为「迭代」
-- 采纳审阅意见的私信不再说「记入利」（函数不记任何东西），改为如实说明；研讨会场次取消时告诉报告人；意向有「不接收」出口；撤回意向告诉负责人
-- 申请研究单元的最低身份做成参数 unit_apply_min_rank（待定 4-4，默认仍是 Assistant）

create or replace function public.confirm_unit(p_unit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u project; par project; until date;
begin
  if not is_register_day() then raise exception '研究单元申请只在每期第一天办理，下一个办理日为 %', to_char(next_register_day(), 'MM-DD'); end if;
  perform need_perm('budget.evaluate');
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
  if u.return_note is not null then raise exception '该申请已退回，待申请人修改后重新提交'; end if;
  if u.parent_ok_at is null then raise exception '所挂课题的负责人尚未同意，同意后方可确认成立'; end if;
  if u.minutes_on is null then raise exception '联席会议尚未表决通过这份申请，或决议尚未生效'; end if;
  until := add_workdays(u.minutes_on, 3);
  if app_role() is distinct from 'director' and app_today() <= until then raise exception '会议纪要于 % 发出，三个工作日的否决期至 % 届满，届满后方可确认成立', u.minutes_on, until; end if;
  select * into par from project where id = u.parent_id;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用'; end if;
  update project set proposed = false, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform notify_group(format('研究单元成立：研究单元「%s」已成立，挂在课题「%s」之下，负责人 %s', u.name, par.name, coalesce((select name from app_user where id = u.owner_id), '—')));
  perform notify_user_link(u.owner_id, format('研究单元「%s」已成立，挂在课题「%s」之下。本人为负责人，可管理成员名单', u.name, par.name), '#/unit/' || u.id);
  perform notify_user_link(m.user_id, format('你已加入研究单元「%s」的成员名单，可使用课题「%s」的预算提交支出申请、申领资源', u.name, par.name), '#/unit/' || u.id)
  from project_member m where m.project_id = p_unit and m.left_on is null;
  if par.owner_id is not null and par.owner_id is distinct from u.owner_id then
    perform notify_user_link(par.owner_id, format('课题「%s」之下新成立研究单元「%s」，负责人 %s', par.name, u.name, (select name from app_user where id = u.owner_id)), '#/unit/' || u.id);
  end if;
end $function$
;

create or replace function public.pitch_to_meeting(p_pitch uuid, p_event uuid, p_format text DEFAULT 'oral'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

create or replace function public.propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := btrim(coalesce(p_name, '')); r text := nullif(btrim(coalesce(p_note, '')), ''); par project; old project; c text; i int; uid uuid; ids uuid[] := '{}';
begin
  if app_role() is distinct from 'director' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then
    if p_id is null and not user_rank_at_least(app_uid(), coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')) then raise exception '研究单元由 % 及以上身份提出和负责；Intern 先完成本级主线任务并通过 RA 考核', initcap(coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')); end if;
    if p_id is null and user_rank(app_uid()) = 'assistant' and (select count(*) from project where owner_id = app_uid() and layer = 'paper' and active) >= 2 then raise exception 'Assistant 同时负责的研究单元不超过两个'; end if;
  end if;
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if n = '' then raise exception '请填写研究单元名称'; end if;
  if length(n) > 60 then raise exception '研究单元名称不得超过 60 个字'; end if;
  if r is null then raise exception '请填写说明：研究内容，以及拟使用的经费和资源'; end if;
  if length(r) > 1000 then raise exception '说明不得超过 1000 个字'; end if;
  if (p_meeting_on is null) <> (p_minutes_on is null) then raise exception '联席会议通过的日期和纪要发出的日期须一起填写；都不填的，提交后由正则列入联席会议议程'; end if;
  
  if p_minutes_on < p_meeting_on then raise exception '纪要发出日期不得早于会议日期'; end if;
  select * into par from project where id = p_parent;
  if not found or par.layer <> 'big' then raise exception '所挂课题不存在'; end if;
  if par.kind = 'public' then raise exception '中心公共开支之下不设研究单元'; end if;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用，研究单元须挂在已立项的课题之下'; end if;
  if nullif(btrim(coalesce(p_members, '')), '') is not null then
    begin
      ids := string_to_array(replace(p_members, ' ', ''), ',')::uuid[];
    exception when others then raise exception '成员名单格式有误';
    end;
  end if;
  if exists (select 1 from unnest(ids) x where not exists (select 1 from app_user u where u.id = x and u.active)) then raise exception '拟加入的成员中有人不存在或已停用'; end if;
  if exists (select 1 from project where parent_id = p_parent and name = n and active and id is distinct from p_id) then raise exception '该课题下已有同名研究单元「%」', n; end if;
  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception '% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程', p_meeting_on;
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('project_code:' || par.code));
    select coalesce(max(substring(code from '-(\d+)$')::int), 0) + 1 into i from project where parent_id = p_parent and code ~ ('^' || regexp_replace(par.code, '([^A-Za-z0-9])', '\\\1', 'g') || '-\d+$');
    loop
      c := par.code || '-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from project where code = c);
      i := i + 1;
    end loop;
    insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, apply_note, meeting_on, minutes_on, applied_at)
    values (c, n, par.kind, app_uid(), true, 'paper', p_parent, true, r, p_meeting_on, p_minutes_on, now()) returning id into uid;
  else
    select * into old from project where id = p_id for update;
    if not found or old.layer <> 'paper' or not old.proposed or old.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
    if old.owner_id is distinct from app_uid() then raise exception '仅申请人可修改申请' using errcode = '42501'; end if;
    if old.parent_id <> p_parent then raise exception '所挂课题不得修改，请撤回后重新申请'; end if;
    update project set name = n, apply_note = r, meeting_on = p_meeting_on, minutes_on = p_minutes_on, applied_at = now(), return_note = null, checked_by = null, checked_at = null, parent_ok_by = null, parent_ok_at = null where id = p_id;
    delete from project_member where project_id = p_id;
    uid := p_id;
  end if;
  insert into project_member (project_id, user_id, joined_on, added_by)
  select uid, s.x, app_today(), app_uid() from (select distinct x from unnest(ids) x) s where s.x <> app_uid();
  if has_perm('budget.project', p_parent) then
    update project set parent_ok_by = app_uid(), parent_ok_at = now() where id = uid;
    perform notify_user(u.id, format('研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，联席会议 %s 通过', (select name from app_user where id = app_uid()), n, par.name, case when p_meeting_on is null then '待联席会议表决' else '联席会议 ' || p_meeting_on || ' 通过' end))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  else
    perform notify_user_act(jsonb_build_object('kind', 'unit_consent', 'unit', uid), par.owner_id, format('研究单元申请待同意：%s 申请在课题「%s」之下成立「%s」，使用该课题的预算。请在研究目录「研究单元申请」一栏同意或退回', (select name from app_user where id = app_uid()), par.name, n));
  end if;
  perform emit_event('unit', uid, case when p_id is null then 'applied' else 'reapplied' end, null, 'applying', jsonb_build_object('topic', p_parent));
  perform unit_motion_sync(uid);
  return uid;
end $function$
;

create or replace function public.selection_reminder_targets()
 RETURNS TABLE(user_id uuid, name text, audience text, message text, blocked text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform need_perm('selection.remind');
  return query
  with candidates as (
    select r.* from api.selection_roster r
    where r.rank='intern' and r.selection_status <> 'joined'
      and not exists (
        select 1 from project_member m join project p on p.id=m.project_id
        where m.user_id=r.user_id and m.joined_on<=app_today() and (m.left_on is null or m.left_on>app_today())
          and p.active and not p.proposed and p.kind<>'public' and p.layer in ('big','paper')
      )
  ), targets as (
    select c.user_id,c.name,
      case when jsonb_array_length(c.interests)>0 then 'contact' else 'apply' end as audience,
      case when jsonb_array_length(c.interests)>0
        then '双选提醒：你已在正则表达研究意向，目前尚未加入课题或研究单元。请主动联系相应负责人，沟通研究安排及需要完成的小任务；双方确认接收后，请负责人在系统中将你加入成员名单。'
        else '双选提醒：你目前尚未加入课题或研究单元。请尽快在正则「双选」中查看研究方向并表达意向（申请），主动联系负责人；若已在线下谈妥，请负责人在系统中将你加入成员名单。' end as message
    from candidates c
    union all
    select p.owner_id,coalesce(u.name,'负责人待明确'),'owner',
      format('双选接收提醒：你负责的 %s 尚有 Intern 的未处理意向。请尽快主动联系申请者，沟通研究安排及需要完成的小任务，并及时确认是否接收；谈妥接收后，请在研究单元主页「名单与招募」将对方加入对应成员名单。',string_agg(distinct p.code||'「'||p.name||'」','、' order by p.code||'「'||p.name||'」'))
    from candidates c join recruit_interest i on i.user_id=c.user_id and i.status='open'
      join project p on p.id=i.project_id left join app_user u on u.id=p.owner_id
    where c.selection_status='interested' and p.active and not p.proposed and p.kind<>'public' and p.layer in ('big','paper')
    group by p.owner_id,u.name
  )
  select t.user_id,t.name,t.audience,t.message,
    case when t.user_id is null then case when t.audience='owner' then '负责人待明确' else '待关联账号' end
      when not coalesce(u.active,false) then '账号已停用'
      when t.user_id=app_uid() then '本人经办，无需私发给本人'
      when nullif(btrim(coalesce(u.feishu_union_id,u.feishu_open_id)), '') is null then '尚未绑定可用飞书身份'
      when exists(select 1 from selection_reminder_log l where l.user_id=t.user_id and l.audience=t.audience and l.remind_on=(now() at time zone 'Asia/Shanghai')::date) then '今日同类提醒已入队'
      else null end
  from targets t left join app_user u on u.id=t.user_id
  order by t.audience,t.name;
end $function$
;

create or replace function public.snapshot_pdf_remind_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare per date := token_period(app_today()); due timestamptz; r record; k int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  due := snapshot_pdf_due(per);
  if app_now() < due - interval '24 hours' or app_now() >= due then return 0; end if;
  for r in
    with last as (
      select distinct on (s.project_id, s.person_id) s.* from snapshot s where s.period_start >= per - 14 and s.period_start <= per
      order by s.project_id, s.person_id, s.period_start desc)
    select a.user_id, string_agg(distinct case when l.person_id is null then p.name else coalesce(l.title, '稿件') || ' · 课题 ' || p.name end, '、') as labels
    from last l join project p on p.id = l.project_id and p.active
    join (select sa.snapshot_id, sa.user_id from snapshot_author sa union select s2.id, s2.person_id from snapshot s2 where s2.person_id is not null) a on a.snapshot_id = l.id
    join app_user u on u.id = a.user_id and u.active
    where not feishu_exportable(l.link) and aldine_link_project(l.link) is null and l.aldine_project is null
      and not (l.period_start = per and exists (select 1 from snapshot_pdf j where j.snapshot_id = l.id and j.source = 'upload' and j.status = 'done'))
      and not exists (select 1 from snapshot_pdf_remind x where x.user_id = a.user_id and x.period_start = per)
    group by a.user_id
  loop
    insert into snapshot_pdf_remind (user_id, period_start) values (r.user_id, per) on conflict do nothing;
    if not found then continue; end if;
    perform notify_sys(r.user_id, format('阶段稿 PDF 提醒：你的阶段稿「%s」不是飞书文档，本期还没有上传 PDF。请在 %s（北京时间）前到正则「迭代」页提交或更新本期阶段稿，并上传本期的 PDF（Overleaf 的稿件：在 Overleaf 项目页点 Download PDF，下载后上传）。',
      r.labels, bj_at(due)));
    k := k + 1;
  end loop;
  return k;
end $function$
;


-- ---------- 采纳审阅意见 ----------
create or replace function public.adopt_review(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare r review_note; p project;
begin
  select * into r from review_note where id = p_id for update;
  if not found then raise exception '意见不存在'; end if;
  select p2.* into p from snapshot s join project p2 on p2.id = s.project_id where s.id = r.snapshot_id;
  if not (p.owner_id = app_uid() or app_role() = 'director') then raise exception '由研究单元的负责人采纳' using errcode = '42501'; end if;
  if r.adopted_at is not null then raise exception '已采纳'; end if;
  update review_note set adopted_by = app_uid(), adopted_at = now() where id = p_id;
  perform emit_event('review_note', p_id, 'adopted', null, 'adopted', jsonb_build_object('unit', p.id, 'author', r.author_id));
  perform notify_user(r.author_id, format('审阅意见已采纳：研究单元「%s」的负责人采纳了你 %s 写的意见，记在这份阶段稿的审阅记录上', p.name, to_char(r.day, 'MM-DD')));
end $function$;

-- ---------- 研讨会场次取消：已接收的报告申请解除与这一场的关联，并告诉报告人 ----------
create or replace function public.trg_session_pitches()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r record;
begin
  if old.kind = 'seminar' and old.status = 'scheduled' and new.status in ('cancelled','missed') and new.cal_gone_at is null then
    for r in update snapshot_pitch x set session_id = null from snapshot s
             where x.session_id = old.id and x.meeting_id is null and x.status in ('pending','accepted') and s.id = x.snapshot_id
             returning x.id, x.status, s.submitted_by, (select name from project where id = s.project_id) as pname loop
      perform emit_event('pitch', r.id, 'unscheduled', r.status, r.status, jsonb_build_object('session', old.id));
      perform notify_sys(r.submitted_by, format('研讨会场次取消：%s 的研讨会取消了，「%s」的报告申请%s，会改挂到下一场；不用重新提交', to_char(old.held_on, 'MM-DD'), r.pname,
        case when r.status = 'accepted' then '仍是已接收' else '仍在待接收' end));
    end loop;
  end if;
  return new;
end $function$;

-- ---------- 意向：负责人不接收；本人撤回告诉负责人 ----------
create or replace function decline_interest(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i recruit_interest; p project; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into i from recruit_interest where id = p_id for update;
  if not found then raise exception '意向不存在'; end if;
  select * into p from project where id = i.project_id;
  if not (p.owner_id = app_uid() or app_role() = 'director' or has_perm('budget.project', p.id)) then raise exception '由负责人决定是否接收' using errcode = '42501'; end if;
  if i.status <> 'open' then raise exception '这条意向已处理'; end if;
  if n is not null and length(n) > 300 then raise exception '说明不超过 300 个字'; end if;
  update recruit_interest set status = 'declined', decline_note = n where id = p_id;
  perform emit_event('interest', p_id, 'declined', 'open', 'declined', jsonb_build_object('unit', p.id));
  perform notify_user(i.user_id, format('双选意向：「%s」的负责人这次没有接收你的意向%s。可以到研究目录「双选」看看别的研究单元', p.name, coalesce('：' || n, '')));
end $$;

create or replace function public.withdraw_interest(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare i recruit_interest;
begin
  update recruit_interest set status = 'withdrawn' where id = p_id and person_id = my_person() and status = 'open' returning * into i;
  if not found then raise exception '没有可以撤回的意向'; end if;
  perform emit_event('interest', p_id, 'withdrawn', 'open', 'withdrawn', '{}'::jsonb);
  perform notify_user((select owner_id from project where id = i.project_id), format('双选意向撤回：%s 撤回了对「%s」的意向', (select name from person where id = i.person_id), (select name from project where id = i.project_id)));
end $function$;
