-- 0698 双周表登记自 2027-01-04 一期起取消
-- 一、起始日期参数 biweekly_until（默认 2027-01-04）：这一期（含）以后不再登记双周表。此前各期（含 2026-12-21 一期的登记、停滞）照旧，历史双周表只读可查。
-- 二、推进判定按期分口径：biweekly_until 以前看双周表、Aldine 提交、专题会讨论三项；以后只看后两项（这一期没有研讨会的，专题会讨论不看）。
--     以后的各期没有「登记日漏登即停滞」，只在期末判定；每期独立判断，连续满 3 期未推进列终止议题，跨期时两种口径各按各的算。
-- 三、这些期不再产生：双周表待办、飞书任务、登记日提醒里的双周表、次日的登记结果通报、每日卡片的双周表项、主线与职责任务的双周表条目、联席会议的漏登通报。
-- 四、登记日本身保留：研究单元申请的同意、退回、核对仍在登记日办。
-- 五、奖励：biweekly、s_biweekly 数额不动，没有登记即自然停发，规则名注明。
-- 指南：已同步（unit-progress、main-task、duty、biweekly 等条）
-- 上线：只有迁移；worker 与网页随同一版发布。

insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('biweekly_until', '起始日期', '取消双周表登记', 'date', null, null, false, to_jsonb('2027-01-04'::text),
   '这一期（含）以后不再登记双周表，研究单元推进只看 Aldine 提交和专题会讨论；更早的各期照旧按三项算。不要改到已经过去的期，否则那几期会换口径重算', 60)
on conflict (key) do nothing;
insert into path_param (key, value) select key, dflt from rule_param_def where key = 'biweekly_until' on conflict (key) do nothing;

create or replace function biweekly_until() returns date language sql stable security definer set search_path = public as $$
  select token_period(coalesce((select nullif(value #>> '{}', '')::date from path_param where key = 'biweekly_until'), date '2027-01-04'))
$$;
select expose('biweekly_until()');
-- 一期要看的几项，写进通知、议题、待办和报错
create or replace function progress_items(p_per date default null) returns text language sql stable security definer set search_path = public as $$
  select case when coalesce(p_per, token_period(app_today())) >= biweekly_until() then 'Aldine 提交、专题会讨论' else '双周表、Aldine 提交、专题会讨论' end
$$;
create or replace function progress_count(p_per date default null) returns text language sql stable security definer set search_path = public as $$
  select case when coalesce(p_per, token_period(app_today())) >= biweekly_until() then '两项' else '三项' end
$$;
-- 研究单元主页上「本期推进」落到哪一段：不登双周表以后落到迭代
create or replace function unit_progress_tab() returns text language sql stable security definer set search_path = public as $$
  select case when token_period(app_today()) >= biweekly_until() then '/history' else '/biweekly' end
$$;
select expose('progress_items(date)', 'progress_count(date)', 'unit_progress_tab()');

-- 改大函数、大视图里的几句：从库里取现在的定义替换，找不到就报错，不整段重抄
create function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0698：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
create function pg_temp.view_sub(p_view text, variadic p_pairs text[]) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text; i int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 2 loop
    x := replace(d, p_pairs[i * 2 - 1], p_pairs[i * 2]);
    if x = d then raise exception '0698：% 找不到要改的地方：%', p_view, left(p_pairs[i * 2 - 1], 60); end if;
    d := x;
  end loop;
  execute format('create or replace view %s as %s', p_view, d);
end $$;

-- ---------- 一、登记 ----------
create or replace function biweekly_open(p_period date) returns boolean language sql stable security definer set search_path = public as $$
  select p_period = token_period(app_today()) and p_period < biweekly_until() and register_window(app_today())
$$;
select pg_temp.fn_sub('special_biweekly_ok(uuid,date)', 'and p_period = token_period(app_today())', 'and p_period = token_period(app_today()) and p_period < biweekly_until()');
select pg_temp.fn_sub('special_biweekly(uuid,text)', '  if biweekly_open(cur) then', '  if cur >= biweekly_until() then raise exception ''双周表自 % 一期起不再登记'', to_char(biweekly_until(), ''YYYY-MM-DD''); end if;
  if biweekly_open(cur) then');
select pg_temp.fn_sub('save_biweekly_report(uuid,date,text,text,text,text,text,text,text)', '  if not biweekly_open(p_period) and not special_biweekly_ok(p_project, p_period) then',
  '  if cur >= biweekly_until() then raise exception ''双周表自 % 一期起不再登记，历次双周表仍可查看'', to_char(biweekly_until(), ''YYYY-MM-DD''); end if;
  if not biweekly_open(p_period) and not special_biweekly_ok(p_project, p_period) then');

-- ---------- 二、推进与停滞 ----------
select pg_temp.fn_sub('unit_period_parts(uuid,date)', 'case when dual then bw and n > 0', 'case when dual then (bw or p_per >= biweekly_until()) and n > 0');
select pg_temp.fn_sub('unit_stall(uuid)', 'missed := not register_window(app_today())', 'missed := cur < biweekly_until() and not register_window(app_today())   -- 不登双周表的各期只在期末判定（0698）
   ');
-- 期末判定：以前登了双周表的才在这里记（漏登的当期已记）；以后都在这里记
select pg_temp.fn_sub('unit_stall_tick()', 'and exists (select 1 from biweekly_report b where b.project_id = r.id and b.period_start = per - 14)',
  'and (per - 14 >= biweekly_until() or exists (select 1 from biweekly_report b where b.project_id = r.id and b.period_start = per - 14))');
select pg_temp.fn_sub('unit_stall_tick()', '一期没有达到「有推进」（双周表、Aldine 提交、专题会讨论三项），这一期记为停滞，负责人须到联席会议说明。新一期重新判断，兑换、GPU 和 API 不受影响'', r.name, to_char(per - 14, ''MM-DD''))',
  '一期没有达到「有推进」（%s%s），这一期记为停滞，负责人须到联席会议说明。新一期重新判断，兑换、GPU 和 API 不受影响'', r.name, to_char(per - 14, ''MM-DD''), progress_items(per - 14), progress_count(per - 14))');
select pg_temp.fn_sub('unit_stall_tick()', '''有一期没有达到「有推进」（双周表、Aldine 提交、专题会讨论三项），已转为停滞，负责人须到联席会议说明''', '''有一期没有达到「有推进」（'' || progress_items() || progress_count() || ''），已转为停滞，负责人须到联席会议说明''');
-- 本期做齐即撤下还没表决的终止议题：以前靠登记双周表触发（trg_stall_resume），以后在这里撤
select pg_temp.fn_sub('unit_stall_tick()', '    if st = ''active'' then continue; end if;', '    if st = ''active'' then
      if per >= biweekly_until() then
        perform motion_withdraw(m.id, ''研究单元本期已有推进'') from motion m where m.ref_id = r.id and m.ref_kind = ''project_end'' and m.ref_code = ''stall'' and m.status in (''proposed'', ''seconded'');
      end if;
      continue;
    end if;');
select pg_temp.fn_sub('stall_motions(uuid,text)', '一期须三项都满足：登记日登了双周表、绑定的 Aldine 项目 main 上有提交、阶段稿在主题研讨会上讨论结束（这一期没有研讨会的不看这一项）。\n所挂课题：%s\n负责人：%s\n\n请负责人到会说明情况和恢复计划',
  '自 %s 一期起，一期须两项都满足：绑定的 Aldine 项目 main 上有提交、阶段稿在主题研讨会上讨论结束（这一期没有研讨会的不看这一项）；更早的各期另须登记日登了双周表。\n所挂课题：%s\n负责人：%s\n\n请负责人到会说明情况和恢复计划');
select pg_temp.fn_sub('stall_motions(uuid,text)', '按规定转为终止议题。'',
        u.name, u.code, coalesce', '按规定转为终止议题。'',
        u.name, u.code, to_char(biweekly_until(), ''MM-DD''), coalesce');
select pg_temp.fn_sub('stall_motions(uuid,text)', '已满规定期数（双周表、Aldine 提交、专题会讨论三项），', '已满规定期数，');
select pg_temp.fn_sub('unit_pause_sync()', '须本期三项推进（双周表、Aldine 提交、专题会讨论）做齐才恢复。'', r.name)', '须本期%s推进（%s）做齐才恢复。'', r.name, progress_count(), progress_items())');
do $$
declare f text;
begin
  foreach f in array array['buy_compute(uuid,numeric)', 'buy_compute_real(uuid,numeric)', 'buy_api_quota(uuid,numeric)', 'buy_api_quota_real(uuid,numeric)'] loop
    perform pg_temp.fn_sub(f, '须本期三项推进（双周表、Aldine 提交、专题会讨论）做齐'', p.name;', '须本期%推进（%）做齐'', p.name, progress_count(), progress_items();');
  end loop;
end $$;

-- ---------- 三、待办、任务、通知 ----------
-- 视图 biweekly_status：以后没有要登的（can_fill、open 为否，missed 为 0），首页、待办、页面按它显隐；ended 说明是取消了不是漏登
select pg_temp.view_sub('api.biweekly_status',
  ' AS missed,
    is_on_project(p.id) AS can_fill,', ' AS missed,
    s.cur < biweekly_until() AND is_on_project(p.id) AS can_fill,',
  '    GREATEST(0, (s.cur - 14', '    CASE WHEN s.cur >= biweekly_until() THEN 0 ELSE 1 END * (GREATEST(0, (s.cur - 14',
  'ELSE 0
        END AS missed', 'ELSE 0
        END) AS missed',
  'next_register_day() AS register_day', 'next_register_day() AS register_day,
    s.cur >= biweekly_until() AS ended');
select pg_temp.view_sub('api.research_unit', ' END AS stall
   FROM project p', ' END AS stall,
    COALESCE(b.ended, false) AS biweekly_ended
   FROM project p');
select pg_temp.view_sub('api.unit_progress', ' AS unclaimed
   FROM u', ' AS unclaimed,
    u.per < biweekly_until() AS biweekly_on
   FROM u');
select pg_temp.view_sub('api.special_targets', '    layer
   FROM project p', '    layer,
    token_period(app_today()) < biweekly_until() AS bw_ok
   FROM project p');
select pg_temp.view_sub('api.daily_mine', '    s.zhen
', '    s.zhen,
    d.period_start < biweekly_until() AS biweekly_on
');
select pg_temp.view_sub('api.unit_task', '''/biweekly''::text', 'unit_progress_tab()');
select pg_temp.view_sub('todo_src_u_unit_task', 'WHEN NOT x.biweekly THEN', 'WHEN NOT x.biweekly AND u.per < biweekly_until() THEN',
  '''/biweekly''::text', 'unit_progress_tab()');
select pg_temp.view_sub('todo_src_r_unit', '应予终止：本期把三项做齐，或在联席会议说明''::text, p.name)', '应予终止：本期把%s（%s）做齐，或在联席会议说明''::text, p.name, progress_count(), progress_items())',
  '请到联席会议说明，下一期登记日登双周表，重新判断''::text', '请到联席会议说明，下一期重新判断''::text',
  '(''#/unit/''::text || p.id) || ''/biweekly''::text AS link,
    ( SELECT (max(', '(''#/unit/''::text || p.id) || unit_progress_tab() AS link,
    ( SELECT (max(');

select pg_temp.fn_sub('daily_card_json(uuid,date)', '    if exists (select 1 from project p where p.owner_id = p_user and p.layer = ''paper'' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b', '    if reg < biweekly_until() and exists (select 1 from project p where p.owner_id = p_user and p.layer = ''paper'' and p.active and not p.proposed
               and not exists (select 1 from biweekly_report b');
select pg_temp.fn_sub('group_digest_tick()', '  else return null; end if;
  insert into group_digest', '  else return null; end if;
  if k = ''final'' and ps >= biweekly_until() then return null; end if;   -- 不登双周表的各期没有登记结果可报（0698）
  insert into group_digest');
select pg_temp.fn_sub('group_digest_tick()', '的登记日。双周表只在当天登记，交上一期的结果和这一期的计划；研究单元申请的同意和核对也只在当天办理。当天 24:00 截止，不补登。'', to_char(ps, ''MM-DD''), span)',
  '的登记日。%s当天 24:00 截止，不补登。'', to_char(ps, ''MM-DD''), span, case when ps < biweekly_until() then ''双周表只在当天登记，交上一期的结果和这一期的计划；研究单元申请的同意和核对也只在当天办理。''
      when ps = biweekly_until() then ''自这一期起不再登记双周表；研究单元申请的同意和核对照旧只在当天办理。'' else ''研究单元申请的同意和核对只在当天办理。'' end)');
select pg_temp.fn_sub('group_digest_tick()', '的登记日。请各研究单元在今天 24:00 前登记双周表；课题负责人和助理请在今天办完研究单元申请。'', to_char(ps, ''MM-DD''), span)',
  '的登记日。%s课题负责人和助理请在今天办完研究单元申请。'', to_char(ps, ''MM-DD''), span, case when ps < biweekly_until() then ''请各研究单元在今天 24:00 前登记双周表；''
      when ps = biweekly_until() then ''自这一期起不再登记双周表。'' else '''' end)');

-- 主线任务与职责：以后的期不再下达双周表条目；此前已下达的照旧判定
select pg_temp.fn_sub('director_task_tick()', 'where p.layer = ''paper'' and p.thesis and p.active', 'where (tk.cond <> ''thesis_biweekly'' or cur < biweekly_until()) and p.layer = ''paper'' and p.thesis and p.active');
select pg_temp.fn_sub('duty_issue()', 'if tk.code = ''duty_stage'' or td = cur then', 'if tk.code = ''duty_stage'' or (td = cur and cur < biweekly_until()) then');
update director_task set detail = detail || '自 2027-01-04 一期起不再登记双周表，不再下达。' where code in ('thesis_biweekly', 'duty_biweekly') and detail not like '%不再登记双周表%';
update rule_param_def set label = '负责的研究单元在登记日登记双周表（Assistant 起；2027-01-04 一期起取消登记，不再下达）' where key = 'duty_biweekly_on';
update rule_param_def set label = '研究单元推进新口径起算', note = '这一期（含）以后，一期须双周表、Aldine 提交、专题会讨论三项都满足才算有推进；自「取消双周表登记」那一期起只看后两项；更早的各期照旧口径' where key = 'progress_dual_from';
update rule_param_def set note = replace(note, '不满足三项推进', '不算有推进') where key = 'stall_periods';

-- 联席会议的缺交通报：以后只通报阶段稿
select pg_temp.fn_sub('council_register_miss()', '(k.r >= k.from_d and not exists', '(k.r >= k.from_d and k.r < biweekly_until() and not exists');
select pg_temp.fn_sub('council_parts(timestamptz,jsonb)', '''notice_title'', ''双周表与阶段稿缺交通报（不表决）''',
  '''notice_title'', case when exists (select 1 from council_register_miss() z where z.no_report) or token_period(app_today()) < biweekly_until() then ''双周表与阶段稿缺交通报（不表决）'' else ''阶段稿缺交通报（不表决）'' end');
select pg_temp.fn_sub('end_unit(uuid)', '已结束的研究单元不再登记双周表、交阶段稿，也不再招募', '已结束的研究单元不再交阶段稿，也不再招募');

-- ---------- 四、考核与培养路径 ----------
-- 本期任务里「双周表并在会上展示」一项：以后只看阶段稿在会上展示
select pg_temp.fn_sub('daily_check(uuid,date)', 'and not (exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = p_period)', 'and not ((p_period >= biweekly_until() or exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = p_period))');
select pg_temp.fn_sub('apply_assessment(text,text,text)', '负责的研究单元本期还没有登记双周表并在会上展示阶段稿''', '负责的研究单元本期还没有%在会上展示阶段稿'', case when token_period(app_today()) < biweekly_until() then ''登记双周表并'' else '''' end');
-- 路径任务「累计六期」：以前按本人登记的双周表，以后按研究单元有推进、且本人在该单元有 Aldine 提交的期；两段相加，同一期只算一次
select pg_temp.fn_sub('path_auto(uuid,text)', 'select count(distinct r.period_start)::int into n from biweekly_report r join project p on p.id = r.project_id
      where p.layer = ''paper'' and r.submitted_by = u;
    return query select n >= 6, format(''已登记 %s 期，共需 6 期''', 'select count(distinct z.per)::int into n from (
      select r.period_start as per from biweekly_report r join project p on p.id = r.project_id where p.layer = ''paper'' and r.submitted_by = u
      union select s.per from (select distinct c.unit_id, token_period((c.committed_at at time zone ''Asia/Shanghai'')::date) as per from aldine_commit_seen c where c.user_id = u
              and c.committed_at >= (biweekly_until()::timestamp at time zone ''Asia/Shanghai'')) s where unit_period_ok(s.unit_id, s.per)) z;
    return query select n >= 6, format(''已计 %s 期，共需 6 期''');
update path_task set title = '研究单元推进累计六期（2027-01-04 一期以前按本人登记的双周表计，以后按研究单元有推进且本人有 Aldine 提交的期计）' where code = 'ra-biweekly' and title = '负责的研究单元登记双周表累计六期';

-- 学期考核汇总：双周表期数只计到取消为止，另列以后有推进的期数，不把取消当成没登
select pg_temp.view_sub('api.term_record', ' AS seminar_ok
   FROM term_review t', ' AS seminar_ok,
    ( SELECT count(*)::integer FROM project q CROSS JOIN LATERAL generate_series(GREATEST(biweekly_until(), token_period(lower(term_bounds(t.term)))), LEAST(token_period(app_today()), upper(term_bounds(t.term)) - 1), interval ''14 days'') g(per)
      WHERE q.owner_id = t.user_id AND q.layer = ''paper'' AND g.per::date <@ term_bounds(t.term) AND unit_period_ok(q.id, g.per::date)) AS progress_count,
    upper(term_bounds(term)) > biweekly_until() AS biweekly_ended
   FROM term_review t');
-- 本人各期记录：以后的期双周表一格为空，另给「有推进」（本期还没做齐的不记缺）
select pg_temp.view_sub('api.period_record', '                CASE
                    WHEN count(*) = 0 THEN NULL::integer
                    WHEN bool_and((EXISTS', '                CASE
                    WHEN count(*) = 0 OR d.period_start >= biweekly_until() THEN NULL::integer
                    WHEN bool_and((EXISTS',
  '        END AS snapshot
   FROM', '        END AS snapshot,
    ( SELECT CASE WHEN count(*) = 0 OR d.period_start < biweekly_until() THEN NULL::integer WHEN bool_and(unit_period_ok(m.id, d.period_start)) THEN 2 WHEN d.period_start = token_period(app_today()) THEN NULL::integer ELSE 0 END FROM mine m) AS progress
   FROM');
select expose('unit_stall_since(uuid)');   -- path_alert 按读的人算权限
-- 路径提醒：两期都在取消以前的照旧看双周表；沾到取消以后的期，看这两期是不是都没有推进（各按各的口径）
select pg_temp.view_sub('api.path_alert', '''连续两期未登记双周表，转为停滞，负责人须到联席会议说明''::text AS what', 'CASE WHEN per.p1 >= biweekly_until() THEN ''连续两期没有达到「有推进」，负责人须到联席会议说明''::text ELSE ''连续两期未登记双周表，转为停滞，负责人须到联席会议说明''::text END AS what',
  'AND NOT (EXISTS ( SELECT 1
           FROM biweekly_report b
          WHERE b.project_id = p.id AND (b.period_start = ANY (ARRAY[per.p1, per.p2]))))', 'AND CASE WHEN per.p1 >= biweekly_until() THEN per.p2 >= unit_stall_since(p.id) AND NOT unit_period_ok(p.id, per.p1) AND NOT unit_period_ok(p.id, per.p2)
          ELSE NOT (EXISTS ( SELECT 1
           FROM biweekly_report b
          WHERE b.project_id = p.id AND (b.period_start = ANY (ARRAY[per.p1, per.p2])))) END');

-- ---------- 五、奖励：数额不动，注明已停 ----------
update coin_task_rule set label = label || '（2027-01-04 一期起取消登记，不再发）' where code in ('biweekly', 's_biweekly') and label not like '%取消登记%';
update coin_task_rule set label = '主线任务：毕业论文研究单元按期登记双周表（2027-01-04 一期起不再下达）' where code = 'dtask_thesis_biweekly';
