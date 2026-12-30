-- 投稿的状态就是研究单元的状态（中心负责人 2026-12-30）：写稿 → 要补齐 → 等中心决定 → 填互审人 / 等担保人 → 填编号 → 投前检查 → 等中心检查 → 待投出 → 在审 → 录用；没录用回到写稿。
--   一、状态在库里算一次（arr_round_code、unit_stage），页头、目录、「研究」、首页、总览和 MCP 读同一份。unit_status（申请中、进行中、已结束）不动，成员看不到的申请照旧看不到。
--   二、「待投出」：该办的都办完了，或者截稿 48 小时已过还没登记投出。申请人点「已投出」（record_arr_sent）登记这一轮投稿，之后才是在审。
--   三、结束研究单元时，还没决定的申请自动撤回、退出名额；已通过的由办理的人选撤回还是留着，不选的留着。
-- 决定、名额、资格、转投的规则都没有变，也不改已有的数据。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、member.md、director.md）

-- ---------- 一、一份申请现在的状态 ----------
create or replace function arr_round_name(p_code text) returns text language sql immutable set search_path = public as $$
  select case p_code when 'fill' then '要补齐' when 'decide' then '等中心决定' when 'reviewer' then '填互审人' when 'sponsor' then '等担保人' when 'number' then '填编号' when 'check' then '投前检查' when 'checking' then '等中心检查'
    when 'unsent' then '待投出' when 'review' then '在审' when 'accepted' then '录用' when 'writing' then '写稿' when 'applying' then '申请中' when 'ended' then '已结束' end $$;
-- 等谁：applicant 申请人办，centre 等中心，venue 等会议
create or replace function arr_round_who(p_code text) returns text language sql immutable set search_path = public as $$
  select case when p_code in ('fill', 'reviewer', 'number', 'check', 'unsent') then 'applicant' when p_code in ('decide', 'sponsor', 'checking') then 'centre' when p_code = 'review' then 'venue' end $$;

-- 还在办的才有状态；投出有了结果的、没通过的、上一轮的是空，列在「经过」里
create or replace function arr_round_code(r arr_registration) returns text language plpgsql stable security definer set search_path = public as $$
declare cy arr_cycle; s record; v text; sent text; late boolean; gone boolean;
begin
  if r.status not in ('pending', 'approved', 'returned') or not arr_live(r.cycle) then return null; end if;
  select * into cy from arr_cycle where name = r.cycle;
  late := coalesce(app_now() > cy.deadline, false); gone := coalesce(app_now() > cy.deadline + interval '48 hours', false);
  if r.status = 'returned' then return case when gone then null else 'fill' end; end if;
  if r.status = 'pending' then
    return case when not gone and exists (select 1 from jsonb_array_elements(arr_reg_issues(r.id)) x where x->>'code' = 'missing') then 'fill' else 'decide' end; end if;
  if r.submission_id is not null then
    select status into sent from submission where id = r.submission_id;
    if sent is distinct from 'review' or submission_done(r.submission_id) then return null; end if;
  end if;
  select * into s from arr_step_of(r);
  v := case s.state when 'sponsor' then case when cy.reviewer_mode = 'author' then 'reviewer' else 'sponsor' end when 'number' then 'number' when 'checking' then 'checking'
    when 'todo' then 'check' when 'changed' then 'check' when 'check_fix' then 'check' else 'unsent' end;
  -- 截稿以后申请人不能再交检查；过了 48 小时，编号也填不了：只剩登记投没投出
  if gone or (late and v = 'check') then v := 'unsent'; end if;
  return case when sent is not null and (late or v = 'unsent') then 'review' else v end;
end $$;

-- ---------- 二、投出以后有了结果没有 ----------
-- 登记的还是在审，但已经有成果、或又投了下一轮的，也算有结果；和「稿件」里一篇的归法一致
create or replace function submission_done(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.status <> 'review'
      or exists (select 1 from achievement a left join milestone m on m.id = a.accept_id left join milestone n on n.id = a.publish_id
           where a.project_id = s.project_id and a.withdrawn_at is null and (m.submission_id = s.id or n.submission_id = s.id or lower(btrim(a.title)) = lower(btrim(s.title))))
      or exists (select 1 from submission y where y.project_id = s.project_id and y.relation = s.relation and y.cycle > s.cycle and (y.prev_id = s.id or y.venue = s.venue or lower(btrim(y.title)) = lower(btrim(s.title))))
    from submission s where s.id = p_id), true) $$;

-- ---------- 三、研究单元的状态 ----------
-- rounds 列在办的每一轮：要申请人办的在前，再是等中心的、在审的，各按期限；页头用第一条
create or replace function unit_stage(p_unit uuid, out stage text, out stage_name text, out stage_who text, out stage_venue text, out stage_due timestamptz, out stage_note text, out rounds jsonb)
language plpgsql stable security definer set search_path = public as $$
declare p project; f jsonb; ok boolean;
begin
  select * into p from project where id = p_unit;
  if not found or p.layer <> 'paper' or app_role() is null then return; end if;
  with x as (
    select r.id as reg, r.submission_id as sub, v.code, arr_title(r.cycle) as venue, r.title, c.month,
           case when v.code in ('reviewer', 'number') then least(c.abstract_at, c.deadline) when v.code <> 'review' then c.deadline end as due
      from arr_registration r join arr_cycle c on c.name = r.cycle cross join lateral (select case when arr_can_see(r) then arr_round_code(r) end as code) v
     where r.project_id = p_unit and v.code is not null
    union all
    select null, s.id, 'review', s.venue || ' ' || to_char(s.cycle, 'YYYY-MM'), s.title, s.cycle, null
      from submission s where s.project_id = p_unit and s.relation = 'self' and s.status = 'review' and can_see_review(p_unit) and not submission_done(s.id)
       and not exists (select 1 from arr_registration r where r.submission_id = s.id and arr_can_see(r) and arr_round_code(r) is not null))
  select coalesce(jsonb_agg(jsonb_build_object('reg', reg, 'sub', sub, 'stage', code, 'name', arr_round_name(code), 'who', arr_round_who(code), 'venue', venue, 'title', title, 'due', due)
    order by array_position(array['applicant', 'centre', 'venue'], arr_round_who(code)), due nulls last, month desc, title), '[]') into rounds from x;
  f := rounds->0;
  ok := exists (select 1 from achievement a left join milestone m on m.id = a.accept_id left join milestone n on n.id = a.publish_id left join submission s on s.id = coalesce(m.submission_id, n.submission_id)
    where a.project_id = p_unit and a.withdrawn_at is null and coalesce(s.relation, 'self') = 'self');
  stage := case when p.unit_status = 'applying' then 'applying' when p.unit_status <> 'ended' and f is not null then f->>'stage' when ok then 'accepted' when p.unit_status = 'ended' then 'ended' else 'writing' end;
  stage_name := arr_round_name(stage); stage_who := arr_round_who(stage);
  if p.unit_status not in ('applying', 'ended') and f is not null then stage_venue := f->>'venue'; stage_due := (f->>'due')::timestamptz;
  elsif stage = 'accepted' then
    select concat_ws(' ', a.venue, a.year) into stage_venue from achievement a where a.project_id = p_unit and a.withdrawn_at is null order by a.created_at desc limit 1;
  elsif stage = 'writing' then
    -- 上一轮没成的，写明是哪个会
    select coalesce((select arr_title(r.cycle) from arr_registration r where r.submission_id = s.id and arr_can_see(r) limit 1), s.venue || ' ' || to_char(s.cycle, 'YYYY-MM'))
           || case s.status when 'rejected' then ' 未录用' when 'desk_reject' then ' 未送审退回' when 'withdrawn' then ' 已撤稿' end into stage_note
      from submission s where s.project_id = p_unit and s.relation = 'self' and s.status in ('rejected', 'desk_reject', 'withdrawn') and can_see_review(p_unit) order by s.cycle desc, s.submitted_on desc nulls last limit 1;
  end if;
end $$;
select expose('arr_round_name(text)', 'arr_round_code(arr_registration)', 'unit_stage(uuid)');
revoke execute on function arr_round_who(text), submission_done(uuid) from public;

-- 研究目录：末尾加 stage 起的几列，其余同 0783
create or replace view api.research_unit as
select p.id, p.code, p.name,
       p.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
       p.owner_id, u.name as owner_name,
       p.unit_status, p.recruiting, p.aldine_main,
       token_period(app_today()) as period_start,
       s.id as snapshot_id, (s.id is not null) as snapshot_in,
       null::boolean as biweekly_in, 0 as biweekly_missed,
       m.venue as milestone_venue, m.cycle as milestone_cycle, m.status as milestone_status, m.relation as milestone_relation,
       (p.owner_id = app_uid() or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null)) as mine,
       m.kind as milestone_kind, m.on_date as milestone_on,
       'active'::text as stall,
       z.stage, z.stage_name, z.stage_who, z.stage_venue, z.stage_due, z.stage_note, z.rounds
  from project p
  left join project t on t.id = p.parent_id
  left join app_user u on u.id = p.owner_id
  left join lateral (select x.id from snapshot x where x.project_id = p.id and x.person_id is null and x.period_start = token_period(app_today())
                     order by x.seq desc limit 1) s on true
  left join lateral (select x.venue, x.cycle, x.relation, x.kind, x.on_date,
                            case when x.kind in ('submit', 'review') then y.status
                                 when x.kind = 'reject' then case when x.desk then 'desk_reject' else 'rejected' end
                                 else case x.kind when 'accept' then 'accepted' when 'publish' then 'published' when 'withdraw' then 'withdrawn' else x.kind end end as status
                       from milestone x left join submission y on y.id = x.submission_id
                      where x.project_id = p.id and x.relation = 'self'
                      order by coalesce(x.on_date, y.submitted_on, x.cycle, (x.created_at at time zone 'Asia/Shanghai')::date) desc, milestone_kind_ord(x.kind) desc, x.created_at desc limit 1) m on true
  left join lateral unit_stage(p.id) z on true
 where p.layer = 'paper' and app_role() is not null
   and (p.active or has_perm('budget.setup') or p.owner_id = app_uid() or app_role() = 'director'
        or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = app_uid() and pm.left_on is null));

-- 投稿申请：末尾加 stage、stage_name、can_send，其余同 0792
create or replace view api.arr_registration as
  select r.id, r.cycle, (r.cycle = arr_current()) as current, r.project_id, p.code as unit_code, p.name as unit_name, r.contact, r.title, r.track,
         (select jsonb_agg(jsonb_build_object('person_id', a.person_id, 'name', a.name, 'joint', a.joint, 'eligible', a.eligible) order by a.ord) from arr_reg_author a where a.reg_id = r.id) as authors,
         (select string_agg(a.name, '、' order by a.name) from arr_watch(r.cycle) t join arr_reg_author a on a.reg_id = r.id and (a.person_id = t.person_id or a.tracked_id = t.id)) as tracked_names,
         r.resub, r.prev_id, coalesce(s.cycle, r.prev_cycle) as prev_cycle, coalesce(s.ac_overall, r.prev_score) as prev_score, (r.prev_none and s.ac_overall is null) as prev_none,
         coalesce((select round(avg(w.overall), 2) from submission_review w where w.submission_id = s.id), r.prev_mean) as prev_mean,
         r.keep_reviewers, r.keep_ac, arr_issues_for(r.id) as issues,
         r.status, r.suggest_venue, r.decide_note, (select name from app_user where id = r.decided_by) as decided_by_name, r.decided_at,
         r.submission_id, (select x.title from submission x where x.id = r.submission_id) as submission_title,
         (select name from app_user where id = r.created_by) as created_by_name, r.created_at,
         (v.edit and v.live and r.status in ('pending', 'approved', 'returned') and (r.submission_id is null or app_role() = 'director')) as can_edit,
         (app_role() = 'director' and v.live and r.status in ('pending', 'approved') and r.submission_id is null) as can_decide,
         (app_role() = 'director' and v.live and r.status = 'approved' and k.id is null and c.reviewer_mode = 'registry') as can_assign,
         (r.project_id is not null and r.status = 'approved' and v.edit) as can_link,
         coalesce((select name from app_user where id = k.sponsor_id), k.sponsor_name) as sponsor_name,
         case when v.pool then k.id end as claim_id, case when v.pool then k.sponsor_id end as sponsor_id, case when v.pool and c.reviewer_mode = 'registry' then (select x.tracks from arr_sponsor x where x.user_id = k.sponsor_id) end as sponsor_tracks,
         case when k.id is null and (v.pool and r.status = 'approved' or c.reviewer_mode = 'author' and v.edit) then (select jsonb_agg(jsonb_build_object('name', (select name from app_user where id = z.sponsor_id), 'note', z.note) order by z.decided_at desc)
           from arr_claim z where z.reg_id = r.id and z.status = 'declined') end as declined,
         case when v.pool and k.id is null then (select jsonb_build_object('user_id', z.sponsor_id, 'name', (select name from app_user where id = z.sponsor_id))
           from arr_claim z where z.reg_id is null and z.project_id = r.project_id and z.cycle = r.cycle and z.status = 'agreed' limit 1) end as earlier,
         arr_steps(r.id) as steps,
         coalesce(c.title, c.name) as pool_title, c.venue, v.live as live, r.from_id, (select arr_title(q.cycle) from arr_registration q where q.id = r.from_id) as from_title,
         n.id as moved_to, arr_title(n.cycle) as moved_title,
         case when r.status = 'moved' and n.id is null and app_role() = 'director' then arr_open_pool(r.suggest_venue, r.cycle) end as transfer_pool,
         case when c.reviewer_mode = 'author' and v.live and r.status in ('pending', 'approved', 'returned') then arr_reviewers(r.id) end as reviewers, c.reviewer_mode,
         case when c.reviewer_mode = 'author' and k.id is not null then arr_reviewer_of(r.id) end as reviewer,
         coalesce(c.reviewer_mode = 'author' and v.edit and v.live and r.status in ('pending', 'approved', 'returned') and exists (select 1 from arr_reg_author a where a.reg_id = r.id and a.eligible) and (k.id is null or arr_number(r) is null)
           and (app_role() = 'director' or app_now() <= c.deadline + interval '48 hours'), false) as can_reviewer,
         v.code as stage, arr_round_name(v.code) as stage_name, (v.edit and v.code = 'unsent') as can_send
  from arr_registration r join arr_cycle c on c.name = r.cycle left join project p on p.id = r.project_id left join submission s on s.id = r.prev_id
    left join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    left join arr_registration n on n.from_id = r.id and n.status in ('pending', 'approved', 'returned') and arr_can_see_id(n.id)
    cross join lateral (select arr_can_edit(r) as edit, arr_pool_all(r.cycle) as pool, arr_live(r.cycle) as live, arr_round_code(r) as code) v
  where arr_can_see(r);

-- ---------- 四、已投出 ----------
-- 申请人登记「已投出」：按申请里的题目、编号登一轮在审的投稿，挂到这份申请上。已经自己登过这一轮的，直接挂上，不另登
create or replace function record_arr_sent(p_id uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle; v uuid; ven text; fo text; prev uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '由申请的负责人或中心负责人办' using errcode = '42501'; end if;
  if r.project_id is null then raise exception '中心以外的投稿不用登记投出'; end if;
  if r.submission_id is not null then raise exception '这一轮已经登记投出了'; end if;
  if arr_round_code(r) is distinct from 'unsent' then raise exception '前面的几步还没办完，办完再登记投出'; end if;
  select * into cy from arr_cycle where name = r.cycle;
  -- 会议的写法照这个研究单元以前登的，这样几轮接得上
  select s.venue into ven from submission s where s.project_id = r.project_id and s.relation = 'self' and case when cy.venue = 'ARR' then arr_venue(s.venue) else not arr_venue(s.venue) and starts_with(arr_norm(s.venue), arr_norm(cy.venue)) end order by s.cycle desc limit 1;
  ven := coalesce(ven, case when cy.venue = 'ARR' then 'ACL ARR' else cy.venue end);
  select s.id into v from submission s where s.project_id = r.project_id and s.relation = 'self' and s.status = 'review' and s.venue = ven and date_trunc('year', s.cycle) = date_trunc('year', coalesce(cy.month, cy.deadline::date))
    and (cy.venue <> 'ARR' or s.cycle = cy.month) and not exists (select 1 from arr_registration q where q.submission_id = s.id) order by s.cycle desc limit 1;
  if v is null then
    fo := arr_forum(r);
    if fo is not null and exists (select 1 from submission where forum = fo) then raise exception 'OpenReview 上的这一篇已经登记过投稿，请在「经过」里核对'; end if;
    insert into submission (project_id, relation, venue, cycle, forum, number, title, submitted_on, status, scale, keep_reviewers, keep_ac, source, created_by)
      values (r.project_id, 'self', ven, coalesce(cy.month, date_trunc('month', cy.deadline)::date), fo, arr_number(r), r.title, least(app_today(), (cy.deadline at time zone 'Asia/Shanghai')::date), 'review', 5, r.keep_reviewers, r.keep_ac, 'manual', app_uid()) returning id into v;
    select y.id into prev from submission x join submission y on y.project_id = x.project_id and y.relation = x.relation and y.venue = x.venue and y.cycle < x.cycle where x.id = v order by y.cycle desc limit 1;
    update submission set prev_id = prev where id = v and prev is not null;
  end if;
  update arr_registration set submission_id = v, updated_at = now() where id = p_id and submission_id is distinct from v;
  update arr_claim set submission_id = v where reg_id = p_id and status = 'agreed' and submission_id is null and not exists (select 1 from arr_claim where submission_id = v);
  return v;
end $$;
select expose('record_arr_sent(uuid)');

-- ---------- 五、结束研究单元 ----------
do $$
declare d text; x text;
begin
  if to_regprocedure('end_unit(uuid)') is null then return; end if;
  d := pg_get_functiondef('end_unit(uuid)'::regprocedure);
  x := replace(d, 'end_unit(p_unit uuid)', 'end_unit(p_unit uuid, p_keep boolean default null)');
  x := replace(x, '  update project set active = false where id = p_unit;', $x$  -- 还没决定的申请撤回，名额退出来；已通过还没投出的，选了不留的才撤（0802）
  perform center_close('arr_register', r.id, null, 'withdrawn', '研究单元已结束'), arr_free_claim(r.id, '研究单元已结束')
    from arr_registration r where r.project_id = p_unit and (r.status in ('pending', 'returned') or (r.status = 'approved' and p_keep is false and r.submission_id is null and arr_live(r.cycle)));
  update arr_registration r set status = 'withdrawn', updated_at = now()
   where r.project_id = p_unit and (r.status in ('pending', 'returned') or (r.status = 'approved' and p_keep is false and r.submission_id is null and arr_live(r.cycle)));
  update project set active = false where id = p_unit;$x$);
  if position('p_keep boolean' in x) = 0 or position('p_keep is false' in x) = 0 then raise exception '0802：end_unit 找不到要改的地方'; end if;
  drop function end_unit(uuid);
  execute x;
end $$;
select expose('end_unit(uuid, boolean)');
