-- 联席会议议程「三、其他议程」加缺交通报（2026-12-09，中心负责人）：
--   研究单元漏了一期，在转为停滞之前就在联席会议上通报，不表决。列在第三部分最前面，题为「双周表与阶段稿缺交通报（不表决）」。
--   对象：进行中的研究单元（layer = 'paper'、active、不在申请中，与 unit_stall_tick 相同），unit_stall 仍为 'active' 的
--   （已停滞的由过问议题办理，不列）：
--     一、没登双周表：看登记日已过的最近一期。双周表只在本期登记日（每期第一天）登，当天 24:00（北京时间）截止，
--         所以今天晚于本期第一天的看本期，今天就是登记日的看上一期；这一期不早于 daily_from。
--         注明停滞的时点（连续两期已结束的都没登，在第二期结束后的那次计算转为停滞）：
--         · 这一期的上一期也没登（且不早于 daily_from）：停滞已成定局，写「MM-DD 起转为停滞并列入过问」（这一期结束那天）；
--         · 否则看下一期：写「MM-DD 登记日仍未登记的，MM-DD 起转为停滞并列入过问」，下个登记日是今天的写「今天（MM-DD）登记日……」；
--           下一期已经登了的不写。
--     二、没交阶段稿：看最近结束的一期（token_period(app_today()) - 14；本期中随时可交），这一期不早于
--         path_param snapshot_notice_from（2026-12-07）。只通报，不停滞、不过问。只看交没交阶段稿，研讨会上报没报告、个人到没到场都不看。
--   两样看的可能不是同一期，各写各的期次，如「12-07 一期未登双周表；12-21 登记日仍未登记的，01-04 起转为停滞并列入过问；11-23 一期未交阶段稿」；
--   同一期的合写「12-07 一期未登双周表、未交阶段稿」。
--   每个研究单元一行。没有要通报的，这一项不出现；第三部分什么都没有时才写占位。
--   和其他部分一样即时计算；以后的会按今天的数据预览。停滞规则（unit_stall）和过问议题不变。不发私信。

insert into path_param (key, value) values ('snapshot_notice_from', to_jsonb('2026-12-07'::date)) on conflict (key) do nothing;

create function council_register_miss() returns table (project_id uuid, code text, name text, report_period date, snapshot_period date, no_report boolean, no_snapshot boolean, line text)
language sql stable security definer set search_path = public as $$
  with k as (select token_period(app_today()) as cur,
                    case when app_today() > token_period(app_today()) then token_period(app_today()) else token_period(app_today()) - 14 end as r,   -- 登记日已过的最近一期
                    token_period(app_today()) - 14 as s,                                                                                              -- 最近结束的一期
                    (select (value #>> '{}')::date from path_param where key = 'daily_from') as from_d,
                    coalesce((select (value #>> '{}')::date from path_param where key = 'snapshot_notice_from'), date '2026-12-07') as snap_d),
  u as (
    select p.id, p.code, p.name, p.owner_id, p.parent_id, k.r, k.s,
           (k.r >= k.from_d and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = k.r)) as no_report,
           (k.s >= k.snap_d and not exists (select 1 from snapshot x where x.project_id = p.id and x.period_start = k.s)) as no_snapshot,
           (k.r - 14 >= k.from_d and not exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = k.r - 14)) as prev_miss,
           exists (select 1 from biweekly_report b where b.project_id = p.id and b.period_start = k.r + 14) as next_done
    from project p cross join k
    where p.layer = 'paper' and p.active and not p.proposed),
  w as (
    select u.*,
      case when not u.no_report then null
           when u.prev_miss then format('%s 起转为停滞并列入过问', to_char(u.r + 14, 'MM-DD'))
           when u.next_done then null
           when app_today() = u.r + 14 then format('今天（%s）登记日仍未登记的，%s 起转为停滞并列入过问', to_char(u.r + 14, 'MM-DD'), to_char(u.r + 28, 'MM-DD'))
           else format('%s 登记日仍未登记的，%s 起转为停滞并列入过问', to_char(u.r + 14, 'MM-DD'), to_char(u.r + 28, 'MM-DD')) end as warn
    from u)
  select w.id, w.code, w.name, case when w.no_report then w.r end, case when w.no_snapshot then w.s end, w.no_report, w.no_snapshot,
    format('%s %s（%s，%s）：%s', w.code, w.name, coalesce(o.name, '—'), coalesce(po.name, '—'),
      case when w.no_report and w.no_snapshot and w.r = w.s then concat_ws('；', format('%s 一期未登双周表、未交阶段稿', to_char(w.r, 'MM-DD')), w.warn)
           else concat_ws('；', case when w.no_report then format('%s 一期未登双周表', to_char(w.r, 'MM-DD')) end, w.warn,
                          case when w.no_snapshot then format('%s 一期未交阶段稿', to_char(w.s, 'MM-DD')) end) end)
  from w
  left join app_user o on o.id = w.owner_id
  left join project t on t.id = w.parent_id left join app_user po on po.id = t.owner_id
  where (w.no_report or w.no_snapshot) and unit_stall(w.id) = 'active'
  order by w.code
$$;
revoke execute on function council_register_miss() from public;

-- 三部分合在一起：多一个 notice（缺交通报的各行；没有时为空数组），列在第三部分最前面
create or replace function council_parts(p_prev timestamptz, p_items jsonb) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'report', (select coalesce(jsonb_agg(jsonb_build_object('motion_id', r.motion_id, 'seq', r.seq, 'title', r.title, 'state', coalesce(r.state, 'none'), 'state_label', motion_state_label(r.state),
                 'progress', r.progress, 'plan', r.plan, 'at', r.at, 'by_name', r.by_name, 'fresh', r.fresh, 'line', r.line) order by r.seq), '[]') from council_report(p_prev) r),
    'online', (select coalesce(jsonb_agg(jsonb_build_object('motion_id', o.motion_id, 'seq', o.seq, 'title', o.title, 'phase', o.phase, 'status', o.status,
                 'yes', o.yes, 'no', o.no, 'abstain', o.abstain, 'total', o.total, 'line', o.line) order by case o.phase when 'voting' then 0 when 'waiting' then 1 else 2 end, o.seq), '[]') from council_online(p_prev) o),
    'notice_title', '双周表与阶段稿缺交通报（不表决）',
    'notice', (select coalesce(jsonb_agg(jsonb_build_object('project_id', x.project_id, 'code', x.code, 'name', x.name, 'report_period', x.report_period, 'snapshot_period', x.snapshot_period,
                 'no_report', x.no_report, 'no_snapshot', x.no_snapshot, 'line', x.line) order by x.code), '[]') from council_register_miss() x),
    'items', coalesce(p_items, '[]'))
$$;

-- 第三部分的各行：有缺交通报的，第 1 项是通报（各单元缩进列在下面），议题接着编号；什么都没有的写占位
create function council_part3_lines(p jsonb) returns text[] language sql immutable as $$
  select case when n.c + jsonb_array_length(coalesce(p->'items', '[]')) = 0 then array['暂无待会上表决的议题，开会前附议的列入']
    else (case when n.c > 0 then array[format('1. %s', coalesce(p->>'notice_title', '双周表与阶段稿缺交通报（不表决）'))]
                 || (select array_agg('   · ' || (x->>'line') order by i) from jsonb_array_elements(p->'notice') with ordinality as t(x, i)) else '{}'::text[] end)
         || coalesce((select array_agg(format('%s. %s', i + least(n.c, 1), x->>'line') order by i) from jsonb_array_elements(p->'items') with ordinality as t(x, i)), '{}') end
  from (select jsonb_array_length(coalesce(p->'notice', '[]')) as c) n
$$;

create or replace function council_parts_text(p jsonb) returns text language sql immutable as $$
  select concat_ws(E'\n',
    '一、决议执行汇报（秘书岗）',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'report') with ordinality as t(x, i)), '暂无已生效的决议'),
    '二、在线表决情况',
    coalesce((select string_agg(format('%s. %s', i, x->>'line'), E'\n' order by i) from jsonb_array_elements(p->'online') with ordinality as t(x, i)), '暂无在线表决'),
    '三、其他议程',
    array_to_string(council_part3_lines(p), E'\n'))
$$;

-- 卡片：三块列表；第三块先列缺交通报，再列议题，都没有时写淡色占位
create or replace function council_parts_sections(p jsonb) returns jsonb language sql immutable as $$
  select (select jsonb_agg(jsonb_build_object('title', s.title, 'items', case when n.items is null then jsonb_build_array(s.empty) else n.items end, 'muted', n.items is null) order by s.k)
          from (values (1, 'report', '一、决议执行汇报（秘书岗）', '暂无已生效的决议'), (2, 'online', '二、在线表决情况', '暂无在线表决')) as s(k, key, title, empty)
          cross join lateral (select jsonb_agg(format('%s. %s', i, x->>'line') order by i) items from jsonb_array_elements(p->s.key) with ordinality as t(x, i)) n)
      || jsonb_build_array(jsonb_build_object('title', '三、其他议程', 'items', to_jsonb(council_part3_lines(p)),
           'muted', jsonb_array_length(coalesce(p->'notice', '[]')) + jsonb_array_length(coalesce(p->'items', '[]')) = 0))
$$;

-- 现场卡片：加上缺交通报（notice_title、notice 各行），列在第三部分最前面
do $$
declare d text := pg_get_functiondef('public.council_live_state(uuid)'::regprocedure); n text;
begin
  n := replace(d, E'''online'', (select coalesce(jsonb_agg(x->>''line'' order by i), ''[]'') from jsonb_array_elements(parts->''online'') with ordinality as t(x, i)),',
    E'''online'', (select coalesce(jsonb_agg(x->>''line'' order by i), ''[]'') from jsonb_array_elements(parts->''online'') with ordinality as t(x, i)),\n    ''notice_title'', parts->>''notice_title'',\n    ''notice'', (select coalesce(jsonb_agg(x->>''line'' order by i), ''[]'') from jsonb_array_elements(parts->''notice'') with ordinality as t(x, i)),');
  if n = d then raise exception '现场卡片的状态没有改上'; end if;
  execute n;
  -- 散会小结：有缺交通报的注明几个研究单元
  d := pg_get_functiondef('public.meeting_live_tick()'::regprocedure);
  n := replace(d, E'其他议程 %s 项，已表决或办结 %s 项。'', st->>''present'', jsonb_array_length(coalesce(st->''report'', ''[]'')), jsonb_array_length(coalesce(st->''online'', ''[]'')), st->>''total'', st->>''done'')',
    E'其他议程 %s 项%s，已表决或办结 %s 项。'', st->>''present'', jsonb_array_length(coalesce(st->''report'', ''[]'')), jsonb_array_length(coalesce(st->''online'', ''[]'')), st->>''total'',\n          case when jsonb_array_length(coalesce(st->''notice'', ''[]'')) > 0 then format(''，另通报缺交 %s 个研究单元'', jsonb_array_length(st->''notice'')) else '''' end, st->>''done'')');
  if n = d then raise exception '散会小结没有改上'; end if;
  execute n;
end $$;
