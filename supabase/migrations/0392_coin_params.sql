-- 联动修补 e 线（三）：名义币
-- 1. 各项发币数额按规则表 coin_task_rule.amount 发，规则表没有的用原来的数；每日卡片上的单价因此与实发一致
-- 2. 触季度上限时在发放记录上写明原因，第一次触总上限私信本人
-- 3. 按期发放（coin_salary_tick）加开关 coin_salary_on，缺省照旧运行
-- 4. 研究单元账名义币季末作废前 7 天提醒单元负责人，写明数额
-- 待定的规矩只做成参数、缺省照现状：
--   4-1 实际币直接换卡时：real_coin_compute（缺省 off，buy_compute_real 不开放）
--   4-3 池子上限：pool_cap_enforce（缺省 off，只登记不拦）
--   4-12 回应质疑的币：respond_coin_to（缺省 person，照旧记个人名义币；pool 只记池子份额）

insert into path_param (key, value) values
  ('coin_salary_on', '"on"'),
  ('coin_expiry_warn_days', '7'),
  ('real_coin_compute', '"off"'),
  ('pool_cap_enforce', '"off"'),
  ('respond_coin_to', '"person"')
on conflict (key) do nothing;

create or replace function coin_rule_amt(p_code text, p_default numeric) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select amount from coin_task_rule where code = p_code), p_default)
$$;

-- ---------- 1. 发币数额读规则表 ----------
create or replace function coin_task_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare since timestamptz; x record; n int := 0; k int; v numeric;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select s.since into since from coin_task_setting s;
  -- 组织研讨会、录音整理：开完会的研讨会，组织者平分
  for x in select e.id, e.seminar, e.held_on, (select count(*) from seminar_organizer o where o.seminar = e.seminar) as k,
                  exists (select 1 from meeting_transcript t where t.event_id = e.id and t.extracted_at is not null) as tr
           from attend_event e where e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since loop
    if x.k > 0 then
      perform coin_task_give(o.user_id, 'organize', x.id::text, coin_rule_amt('organize', 60) / x.k, format('组织研讨会 %s', to_char(x.held_on, 'MM-DD'))) from seminar_organizer o where o.seminar = x.seminar;
      if x.tr then perform coin_task_give(o.user_id, 'transcript', x.id::text, coin_rule_amt('transcript', 20) / x.k, format('研讨会录音整理 %s', to_char(x.held_on, 'MM-DD'))) from seminar_organizer o where o.seminar = x.seminar; end if;
    end if;
  end loop;
  -- 记入质疑：每人每份提交最多 20 条
  perform coin_task_give(z.recorded_by, 'record_query', z.id::text, coin_rule_amt('record_query', 2)) from (
    select q.id, q.recorded_by, row_number() over (partition by q.recorded_by, q.pitch_id order by q.recorded_at) rn
    from query q where q.recorded_by is not null and q.recorded_at >= since) z where z.rn <= 20;
  -- 提质疑被记入
  perform coin_task_give(q.raised_by, 'raise_query', q.id::text, coin_rule_amt('raise_query', 8)) from query q where q.raised_by is not null and q.recorded_at >= since;
  -- 汇报：讨论结束的口头报告、海报，发给提交阶段稿的人
  perform coin_task_give(s.submitted_by, p.format, p.id::text, case p.format when 'oral' then coin_rule_amt('oral', 40) else coin_rule_amt('poster', 20) end, case p.format when 'oral' then '口头报告' else '海报' end)
  from snapshot_pitch p join snapshot s on s.id = p.snapshot_id where p.status = 'closed' and p.format is not null and p.closed_at >= since;
  -- 阶段稿：每个研究单元每期一次
  perform coin_task_give(s.submitted_by, 'snapshot', s.project_id || ':' || s.period_start, coin_rule_amt('snapshot', 10)) from snapshot s where s.submitted_at >= since;
  -- 到场签到：研讨会、讲座、联席会议计 attend，训练课程计 course_attend；补签不算
  perform coin_task_give(a.user_id, case when e.kind = 'training' then 'course_attend' else 'attend' end, e.id::text, case when e.kind = 'training' then coin_rule_amt('course_attend', 6) else coin_rule_amt('attend', 4) end,
                         format('%s %s', case e.kind when 'training' then '训练课程出勤' else '到场签到' end, to_char(e.held_on, 'MM-DD')))
  from attend a join attend_event e on e.id = a.event_id
  where a.status = 'present' and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','training','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since;
  -- 训练课程授课：开完课，发给建这节课的人
  perform coin_task_give(e.recorded_by, 'course_teach', e.id::text, coin_rule_amt('course_teach', 60), format('训练课程授课 %s', to_char(e.held_on, 'MM-DD')))
  from attend_event e where e.kind = 'training' and e.ended_at is not null and e.ended_at >= since and e.recorded_by is not null;
  -- 双周表
  perform coin_task_give(b.submitted_by, 'biweekly', b.project_id || ':' || b.period_start, coin_rule_amt('biweekly', 10)) from biweekly_report b where b.submitted_at >= since;
  -- 日常：每期最多 10 天
  perform coin_task_give(z.user_id, 'daily', z.day::text, coin_rule_amt('daily', 2)) from (
    select d.user_id, d.day, row_number() over (partition by d.user_id, token_period(d.day) order by d.day) rn
    from (select distinct user_id, day from daily_rev where created_at >= since) d) z where z.rn <= 10;
  -- 阶段稿点评、点评被采纳
  perform coin_task_give(r.author_id, 'review_note', r.id::text, coin_rule_amt('review_note', 20)) from review_note r where r.created_at >= since;
  perform coin_task_give(r.author_id, 'review_adopted', r.id::text, coin_rule_amt('review_adopted', 10)) from review_note r where r.adopted_at is not null and r.adopted_at >= since;
  -- 投稿登记、ARR 担保
  perform coin_task_give(s.created_by, 'submission', s.id::text, coin_rule_amt('submission', 6)) from submission s where s.created_by is not null and s.imported_at >= since;
  perform coin_task_give(c.sponsor_id, 'arr', c.id::text, coin_rule_amt('arr', 20)) from arr_claim c where c.status = 'agreed' and c.decided_at >= since;
  -- 联席会议
  perform coin_task_give(m.proposer_id, 'motion', m.id::text, coin_rule_amt('motion', 20)) from motion m where m.status not in ('proposed','withdrawn') and m.proposer_id is not null and m.ref_kind is distinct from 'assist_removal' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(m.seconder_id, 'second', m.id::text, coin_rule_amt('second', 4)) from motion m where m.seconder_id is not null and m.status <> 'withdrawn' and coalesce(m.vote_open_at, m.decided_at, now()) >= since;
  perform coin_task_give(v.user_id, 'vote', v.motion_id || ':' || v.round, coin_rule_amt('vote', 4)) from motion_vote v where v.at >= since;
  perform coin_task_give(s.user_id, 'speech', s.id::text, coin_rule_amt('speech', 4)) from motion_speech s where s.spoke_at is not null and s.spoke_at >= since;
  -- 双选与试做期
  perform coin_task_give(i.user_id, 'interest', i.id::text, coin_rule_amt('interest', 2)) from recruit_interest i where i.created_at >= since;
  perform coin_task_give(t.started_by, 'trial_start', t.id::text, coin_rule_amt('trial_start', 20)) from trial t where t.created_at >= since and t.started_by is not null;
  perform coin_task_give(t.mentor_id, 'trial_file', t.id::text, coin_rule_amt('trial_file', 20)) from trial t where t.concluded_at is not null and t.concluded_at >= since;
  -- 学期考核
  perform coin_task_give(c.author_id, 'term_comment', c.review_id || ':' || c.author_id, coin_rule_amt('term_comment', 10)) from term_comment c where c.created_at >= since;
  perform coin_task_give(r.user_id, 'term_sign', r.review_id::text, coin_rule_amt('term_sign', 10)) from term_reviewer r where r.signed_at is not null and r.signed_at >= since;
  -- 反馈转成议题

  -- 回应质疑：结清时记入池子份额（nominal_entry）的同时，按同样的数发可花的名义币
  perform coin_task_give(e.user_id, 'respond', e.id::text, e.coins, '回应质疑') from nominal_entry e where e.created_at >= since and e.coins > 0 and e_param('respond_coin_to', 'person') = 'person';
  -- 连续奖励
  for x in select user_id, array_agg(distinct coin_workday_idx(day)) idx from daily_rev where created_at >= since and extract(isodow from day) < 6 group by 1 loop
    n := n + coin_streak_give(x.user_id, 's_daily', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from biweekly_report where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_biweekly', x.idx); end loop;
  for x in select submitted_by u, array_agg(distinct coin_period_idx(period_start)) idx from snapshot where submitted_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_snapshot', x.idx); end loop;
  -- 到场：本期有签到。中心不设请假（0253）：此前各期请了假的照旧不算断
  for x in select u, array_agg(distinct i) idx from (
             select a.user_id u, coin_period_idx(token_period(e.held_on)) i from attend a join attend_event e on e.id = a.event_id
             where (a.status = 'present' or (a.status = 'leave' and old_attend_rules(e.held_on))) and not coalesce(a.made_up, false) and e.kind in ('seminar','lecture','council','finance') and coalesce(e.ended_at, e.started_at, e.recorded_at) >= since
             union select l.user_id, coin_period_idx(token_period(l.held_on)) from leave_request l where l.created_at >= since and old_attend_rules(l.held_on)) z group by u loop
    n := n + coin_streak_give(x.u, 's_attend', x.idx); end loop;
  for x in select o.user_id u, array_agg(distinct coin_period_idx(token_period(e.held_on))) idx from attend_event e join seminar_organizer o on o.seminar = e.seminar
           where o.user_id is not null and e.kind = 'seminar' and e.ended_at is not null and e.ended_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_organize', x.idx); end loop;
  for x in select user_id u, array_agg(distinct coin_period_idx(period_start)) idx from nominal_entry where created_at >= since group by 1 loop
    n := n + coin_streak_give(x.u, 's_respond', x.idx); end loop;
  return n;
end $function$;

-- ---------- 2. 季度上限写明原因 ----------
alter table coin_task_award add column if not exists capped text check (capped is null or length(capped) <= 200);

create or replace function coin_task_give(p_user uuid, p_code text, p_key text, p_amount numeric, p_note text default null) returns numeric
language plpgsql security definer set search_path to 'public' as $$
declare r coin_task_rule; q date := center_quarter(app_today()); amt numeric; want numeric; cap numeric; got numeric; per date := token_period(app_today()); why text;
begin
  if p_user is null or p_amount is null or p_amount <= 0 then return 0; end if;
  if exists (select 1 from coin_task_award where user_id = p_user and code = p_code and source_key = p_key) then return 0; end if;
  if not exists (select 1 from app_user u join person pr on pr.user_id = u.id where u.id = p_user and u.active and pr.status in ('active','offroll')) then return 0; end if;
  select * into r from coin_task_rule where code = p_code;
  if not found then return 0; end if;
  amt := round(p_amount, 2); want := amt;
  if r.quarter_cap is not null and (select count(*) from coin_task_award where user_id = p_user and code = p_code and q_start = q and amount > 0) >= r.quarter_cap then
    amt := 0; why := format('本季度「%s」已计满 %s 次，这一次不再计', r.label, r.quarter_cap);
  end if;
  select s.cap into cap from coin_task_setting s;
  select coalesce(sum(amount), 0) into got from coin_task_award where user_id = p_user and q_start = q;
  if amt > 0 and amt > cap - got then
    why := case when cap - got <= 0 then format('本季度做任务得名义币已达上限 %s，这一次不再计', trim_scale(cap))
                else format('本季度做任务得名义币达到上限 %s，这一次只计 %s（原应得 %s）', trim_scale(cap), trim_scale(cap - got), trim_scale(want)) end;
  end if;
  amt := greatest(least(amt, cap - got), 0);
  insert into coin_task_award (user_id, code, source_key, amount, q_start, note, capped) values (p_user, p_code, p_key, amt, q, left(coalesce(p_note, r.label), 200), why);
  if amt > 0 then
    insert into coin_ledger (user_id, kind, amount, remain, expires_on, period_start, note)
    values (p_user, 'task', amt, amt, coin_quarter_end(app_today()), per, left(coalesce(p_note, r.label), 200));
  end if;
  -- 第一次触到季度总上限时告诉本人
  if got + amt >= cap and why is not null and e_once('coin_cap:' || p_user || ':' || q) then
    perform e_tell(p_user, format('本季度做任务得的名义币已达上限 %s，季末之前再做的任务记录照留，但不再计币。', trim_scale(cap)), '#/token');
  end if;
  return amt;
end $$;

create or replace view api.coin_task_award as
 SELECT a.id,
    a.user_id,
    u.name AS user_name,
    a.code,
    r.label,
    a.amount,
    a.q_start,
    a.note,
    a.created_at,
    a.capped
   FROM ((coin_task_award a
     JOIN coin_task_rule r ON ((r.code = a.code)))
     JOIN app_user u ON ((u.id = a.user_id)))
  WHERE ((app_role() IS NOT NULL) AND ((a.user_id = app_uid()) OR has_perm('read.finance'::text) OR has_perm('budget.approve'::text)));

-- ---------- 3. 按期发放的开关 ----------
create or replace function coin_salary_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare per date := token_period(app_today()); s jsonb := (select value from token_param where key = 'salary'); r record; amt numeric; n int := 0;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 11-25 起不再定期发币：生产上 token_param.salary 各级为空即不发；规则参数 coin_salary_on = off 时整项停掉
  if e_param('coin_salary_on', 'on') <> 'on' then return 0; end if;
  for r in select pr.user_id, pr.rank from person pr join app_user u on u.id = pr.user_id where pr.status in ('active','offroll') and u.active loop
    amt := nullif(s ->> r.rank, '')::numeric;
    if amt is null or amt <= 0 then continue; end if;
    insert into coin_ledger (user_id, kind, amount, remain, expires_on, period_start, note)
    values (r.user_id, 'salary', amt, amt, coin_quarter_end(per), per, format('%s 起一期按身份发放（%s）', to_char(per, 'YYYY-MM-DD'), rank_label(r.rank)))
    on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- 4. 研究单元账作废前提醒 ----------
create or replace function e_coin_warn_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare x record; n int := 0; d int := e_param('coin_expiry_warn_days', '7')::int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for x in select c.project_id, c.expires_on, sum(c.remain) as amt, p.name, p.owner_id
           from unit_coin c join project p on p.id = c.project_id
           where c.remain > 0 and c.expires_on >= app_today() and c.expires_on <= app_today() + d and p.active
           group by c.project_id, c.expires_on, p.name, p.owner_id loop
    if e_once('unit_coin_expiry:' || x.project_id || ':' || x.expires_on) then
      perform e_tell(x.owner_id, format('研究单元「%s」账上有 %s 名义币将于 %s 作废（季末清零）。可在作废前换成 GPU 卡时或 API 额度。',
        x.name, trim_scale(x.amt), to_char(x.expires_on, 'YYYY-MM-DD')), '#/unit/' || x.project_id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- 待定 4-3：池子上限（缺省只登记） ----------
create or replace function invest_coins(p_project uuid, p_amount numeric, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; left_n numeric; r record; take numeric; nt text := nullif(btrim(coalesce(p_note, '')), ''); inv numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '代币只能投给已成立的研究单元'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '投入的数目须大于 0'; end if;
  if nt is not null and length(nt) > 200 then raise exception '说明不得超过 200 个字'; end if;
  if coin_balance(app_uid()) < p_amount then raise exception '代币不足：余额 %', coin_balance(app_uid()); end if;
  if e_param('pool_cap_enforce', 'off') = 'on' and p.pool_cap is not null then
    select coalesce(sum(amount), 0) into inv from unit_coin where project_id = p_project and kind = 'invest';
    if inv + p_amount > p.pool_cap then
      raise exception '研究单元「%」的池子上限 %，已投入 %，最多还能投 %', p.name, p.pool_cap, inv, greatest(p.pool_cap - inv, 0);
    end if;
  end if;
  left_n := p_amount;
  for r in select id, remain, expires_on from coin_ledger where user_id = app_uid() and remain > 0 and (expires_on is null or expires_on >= app_today())
           order by expires_on nulls last, created_at for update loop
    take := least(r.remain, left_n);
    update coin_ledger set remain = remain - take where id = r.id;
    -- 投入研究单元的一律成为名义币：名义币沿用原到期日，实际币（不过期）投入时到当季最后一天作废
    insert into unit_coin (project_id, kind, amount, user_id, note, remain, expires_on) values (p_project, 'invest', take, app_uid(), nt, take, coalesce(r.expires_on, coin_quarter_end(app_today())));
    left_n := left_n - take;
    exit when left_n <= 0;
  end loop;
  insert into coin_ledger (user_id, kind, amount, project_id, note) values (app_uid(), 'invest', -p_amount, p_project, coalesce(nt, format('投给研究单元「%s」', p.name)));
  perform emit_event('unit_coin', p_project, 'invested', null, null, jsonb_build_object('user_id', app_uid(), 'amount', p_amount));
  perform notify_user(p.owner_id, format('代币投入：%s 向研究单元「%s」投入 %s 币，记入池子份额%s', (select name from app_user where id = app_uid()), p.name, p_amount, case when nt is null then '' else '。' || nt end));
end $$;

-- ---------- 待定 4-1：实际币直接换卡时（缺省不开放） ----------
-- 研究单元名单内的人用本人的实际币直接换本单元的卡时；不经单元账，不变成名义币
create or replace function buy_compute_real(p_project uuid, p_hours numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare price numeric := nullif((select value #>> '{}' from token_param where key = 'price'), '')::numeric; p project; need numeric; have numeric;
        left_n numeric; r record; take numeric; v_id uuid; q coin_quarter; used numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if e_param('real_coin_compute', 'off') <> 'on' then raise exception '实际币直接换卡时尚未开放：现行做法是先投给研究单元，再由负责人换卡时'; end if;
  if price is null or price <= 0 then raise exception '卡时的标价尚未公布'; end if;
  select * into p from project where id = p_project for update;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '卡时只能换给在用、已成立的研究单元'; end if;
  if not on_unit_roster(p_project, app_uid()) then raise exception '只能给本人所在的研究单元换卡时' using errcode = '42501'; end if;
  if p_hours is null or p_hours <= 0 or p_hours <> round(p_hours) then raise exception '卡时须为正整数'; end if;
  select * into q from coin_quarter where q_start = center_quarter(app_today()) for update;
  if found and q.gpu_hours is not null then
    used := gpu_quarter_used(q.q_start);
    if used + p_hours > q.gpu_hours then raise exception '本季度全中心可供卡时 % 小时，已换出 %，剩余 %', q.gpu_hours, used, greatest(q.gpu_hours - used, 0); end if;
  end if;
  need := p_hours * price;
  select coalesce(sum(remain), 0) into have from coin_ledger where user_id = app_uid() and kind = 'mint' and remain > 0;
  if have < need then raise exception '实际币不足：需要 %，账上 %', need, have; end if;
  left_n := need;
  for r in select id, remain from coin_ledger where user_id = app_uid() and kind = 'mint' and remain > 0 order by created_at for update loop
    take := least(r.remain, left_n);
    update coin_ledger set remain = remain - take where id = r.id;
    left_n := left_n - take;
    exit when left_n <= 0;
  end loop;
  insert into coin_ledger (user_id, kind, amount, project_id, note) values (app_uid(), 'adjust', -need, p_project, format('实际币换研究单元「%s」%s 小时卡时', p.name, p_hours));
  insert into compute_grant (project_id, hours, coins, bought_by, note) values (p_project, p_hours, need, app_uid(), '实际币直接换') returning id into v_id;
  perform emit_event('compute_grant', v_id, 'created', null, 'pending', jsonb_build_object('project_id', p_project, 'hours', p_hours, 'kind', 'buy', 'real', true));
  perform notify_user(p.owner_id, format('%s 用实际币给研究单元「%s」换了 %s 小时 GPU 卡时', (select name from app_user where id = app_uid()), p.name, p_hours));
  perform e_tell_perm('resource.grant', format('研究单元「%s」用实际币换了 %s 小时 GPU 卡时，集群同步程序下一轮按新额度设 QOS', p.name, p_hours), '#/resource/cluster');
  return v_id;
end $$;

create or replace function resource_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return e_cluster_tick() + e_alloc_tick() + e_coin_warn_tick();
end $$;
