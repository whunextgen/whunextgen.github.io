-- 0619 首页改为任务面板（中心负责人 2026-12-14 审定第四版概念稿）
--   一、登录即签到：当天（北京时间）第一次打开正则记一条在线标记，每人每天一条，重复打开不再写；返回连续天数，首页顶上提示「已签到 · 连续 N 天」。
--       这条标记只表示打开过正则，与会议出勤无关。两项待定的做法放进规则参数，默认都关：
--       login_coin           每日登录发的名义币，默认 0（为 0 时不发）；
--       login_meeting_signin 打开正则时恰有一场正在开的会，算作这场会签到，默认关。
--   二、api.attr_gain_mine：本人八项属性本期（两周一期）涨了多少，供首页「声望」标出。文章四项按本期结算的回应质疑；
--       德行四项按本期收到的嘉许、本期认定的功绩、本期被采纳的审阅意见、本期登记的修订，与 api.person_attr 的计法一致（连续全勤的贞另算，不在本期涨幅里）。
--   三、api.topic_money_mine：本人所在课题（本人负责或在名单里，或在其下研究单元里）的经费核定数和已用，只给合计，取最近有核定数的年度。
--   首页其余数据都用现有视图；分组、排序、格式在页面里做。不加定时任务，不轮询。
-- 指南：已同步（web/src/guide.tsx「第一次使用」改为任务面板十个区块、登录即签到与两项规则参数；docs/manual/member.md 第一节）

-- ---------- 一、登录即签到 ----------
create table presence_day (
  user_id uuid not null references app_user(id) on delete cascade,
  day     date not null,
  at      timestamptz not null default now(),
  primary key (user_id, day)
);
select seal('presence_day');

insert into path_param (key, value) values ('login_coin', '0'), ('login_meeting_signin', 'false') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('login_coin', '会议与卡片', '每日登录发名义币', 'number', 0, 20, false, '0',
   '当天第一次打开正则发的名义币，计入做任务得名义币的季度上限；为 0 时不发', 63),
  ('login_meeting_signin', '会议与卡片', '开会时打开正则算签到', 'bool', null, null, false, 'false',
   '打开后，有会正在开时打开正则，算作这场会签到（同时开着几场的取最近开始的一场；财务人事会议只算参会人）；关着时照旧用签到码或会议现场页签到', 64)
on conflict (key) do nothing;
insert into coin_task_rule (code, label, amount, quarter_cap, sort) values
  ('login', '每日登录（数额见规则参数「每日登录发名义币」）', 0, null, 5)
on conflict (code) do nothing;

-- 首页一打开就调一次（页面按北京时间每天只调一次；开会时打开正则算签到打开后，每次打开都调）。幂等：同一天重复调不再写在线标记
create function mark_presence() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := app_uid(); d date := app_today(); fresh boolean; streak int; amt numeric := 0; want numeric; meet boolean := d_param_bool('login_meeting_signin', false);
        e attend_event; signed text;
begin
  if u is null then raise exception '请先登录' using errcode = '42501'; end if;
  insert into presence_day (user_id, day) values (u, d) on conflict do nothing;
  fresh := found;
  -- 连续天数：从今天往前数，日期连着的有几天
  select count(*) into streak from (
    select x.day, row_number() over (order by x.day desc) rn from presence_day x where x.user_id = u and x.day <= d and x.day > d - 400) s
  where s.day = d - (s.rn - 1)::int;
  want := d_param_num('login_coin', 0);
  if fresh and want > 0 then amt := coin_task_give(u, 'login', 'login:' || d, want, '每日登录'); end if;
  if meet then
    select * into e from attend_event x
    where x.started_at is not null and x.ended_at is null and x.held_on = d
      and (x.kind <> 'finance' or finmeet_member(u))
    order by x.started_at desc limit 1;
    if found and not exists (select 1 from attend a where a.event_id = e.id and a.user_id = u and a.status = 'present') then
      insert into attend (event_id, user_id, status, source) values (e.id, u, 'present', 'page')
      on conflict (event_id, user_id) do update set status = 'present', made_up = false, source = coalesce(attend.source, 'page');
      signed := coalesce(e.title, case e.kind when 'lecture' then '周日讲座' when 'seminar' then (select name from seminar where code = e.seminar) || '主题研讨会'
                                              when 'finance' then '财务人事会议' when 'council' then '联席会议' else '会议' end);
    end if;
  end if;
  return jsonb_build_object('day', d, 'first', fresh, 'streak', streak, 'coins', amt, 'meeting_on', meet, 'meeting', signed);
end $$;
select expose('mark_presence()');

-- ---------- 二、本期属性涨幅 ----------
create view api.attr_gain_mine as
  with p as (select app_uid() as u, token_period(app_today()) as s)
  select p.s as period_start,
    coalesce((select sum(e.coins) from nominal_entry e where e.user_id = p.u and e.axis = 'li' and e.period_start = p.s), 0) as a_li,
    coalesce((select sum(e.coins) from nominal_entry e where e.user_id = p.u and e.axis = 'ju' and e.period_start = p.s), 0) as a_ju,
    coalesce((select sum(e.coins) from nominal_entry e where e.user_id = p.u and e.axis = 'ti' and e.period_start = p.s), 0) as a_ti,
    coalesce((select sum(e.coins) from nominal_entry e where e.user_id = p.u and e.axis = 'yong' and e.period_start = p.s), 0) as a_yong,
    ((select count(*) from praise x where x.to_user = p.u and x.virtue = 'yuan' and x.period_start = p.s) * 4)::numeric as d_yuan,
    ((select count(*) from praise x where x.to_user = p.u and x.virtue = 'heng' and x.period_start = p.s) * 4
      + (select count(*) from merit m where m.user_id = p.u and m.virtue = 'heng' and m.done_on >= p.s) * 16)::numeric as d_heng,
    ((select count(*) from praise x where x.to_user = p.u and x.virtue = 'li' and x.period_start = p.s) * 4
      + (select count(*) from merit m where m.user_id = p.u and m.virtue = 'li' and m.done_on >= p.s) * 16
      + (select count(*) from review_note r where r.author_id = p.u and r.adopted_at is not null and (r.adopted_at at time zone 'Asia/Shanghai')::date >= p.s) * 4)::numeric as d_li,
    ((select count(*) from praise x where x.to_user = p.u and x.virtue = 'zhen' and x.period_start = p.s) * 4
      + (select count(*) from daily_rev r where r.user_id = p.u and r.day >= p.s))::numeric as d_zhen
  from p where p.u is not null;
grant select on api.attr_gain_mine to app_api;

-- ---------- 三、本人所在课题的经费合计 ----------
create view api.topic_money_mine as
  with t as (
    select p.id, p.code, p.name from project p
    where p.layer <> 'paper' and p.active and app_uid() is not null
      and (p.owner_id = app_uid()
        or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid() and m.left_on is null)
        or exists (select 1 from project u where u.parent_id = p.id and u.layer = 'paper' and u.owner_id = app_uid())
        or exists (select 1 from project u join project_member m on m.project_id = u.id
                   where u.parent_id = p.id and u.layer = 'paper' and m.user_id = app_uid() and m.left_on is null))
  ), l as (
    select t.id as topic_id, v.year, v.fixed, v.used, v.actual
    from t join v_line v on v.project_id = t.id or v.project_id in (select u.id from project u where u.parent_id = t.id)
    where v.fixed is not null
  ), y as (select topic_id, max(year) as year from l group by topic_id)
  select t.id as topic_id, t.code, t.name, y.year,
    coalesce((select sum(l.fixed) from l where l.topic_id = t.id and l.year = y.year), 0) as fixed,
    coalesce((select sum(l.used) from l where l.topic_id = t.id and l.year = y.year), 0) as used,
    coalesce((select sum(l.actual) from l where l.topic_id = t.id and l.year = y.year), 0) as actual
  from t left join y on y.topic_id = t.id;
grant select on api.topic_money_mine to app_api;
