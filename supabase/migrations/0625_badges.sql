-- 徽章与称号（docs/zhengze-badge-system.md，2026-12-16 定稿）：三个层级（人、研究单元、课题），全部按库里已有的记录算出，做成只读视图，不建发章表。
--   一、个人九枚分阶章（入稿、解惑、四问、守恒、引路、听讲、研讨、主讲、议事）：api.badge_mine，只给本人看；阶的门槛在参数表 badge_tier，可调。
--       原来的「应疑」（第一次回应）并进「解惑」：解惑一阶从第一条起。旧的 title_rule、title_earned、api.title_mine 原样保留兼容，新界面只读新视图。
--   二、场次章（讲座圆章、研讨会简牍，一场一枚）：api.event_badge_mine，来源 meeting_session 加 attend（status = 'present'）；讲座主讲人、研讨会上报告的人另记朱底版。
--       历史场次靠视图自然回补，不改生产数据。
--   三、研究单元的章：api.unit_badge（能看单元的人都看得到，含未得的灰章和进度），api.unit_badge_mine（收进负责人和名单内合作者的徽章册）。
--   四、课题：api.topic_badge，徽章墙按中心年度汇总名下研究单元的章，年度结束、有成果的发年章。
--   五、新存两样：本人佩戴的称号 app_user.worn_badge（set_worn_badge，只能设本人已得的，空即默认最近取得的）；场次题字 meeting_session.glyph
--       （set_session_glyph，排期的岗位可改，空时取题目里的一个字）。别人只能读到佩戴的称号：api.person_title。
--   六、声望只给本人：api.person_attr 原来全中心可读，改为本人（中心负责人照惯例可看全部）。
--   七、待办去重：办理中的任务原来在 my_todo 里有 task、f_task 两行，f_task 改为只列退回重办、待领取。
-- 指南：不涉及（本迁移只加只读视图、门槛表和两个设置用的操作，api.person_attr 收为本人可读而界面本来只读本人那一行，待办去重只是少了重复的一行，页面入口和使用方式在「我的 › 徽章」那一个 PR 里写进指南）

-- ---------- 一、阶的门槛 ----------
create table badge_tier (
  code  text primary key,
  layer text not null check (layer in ('person', 'unit')),
  seq   int not null,
  name  text not null,
  rule  text not null,
  t1 int not null, t2 int not null, t3 int not null, t4 int not null,
  check (0 < t1 and t1 < t2 and t2 < t3 and t3 < t4)
);
insert into badge_tier values
  ('draft',   'person', 1, '入稿', '本人的改动进入快照的次数',               1, 10, 50, 100),
  ('answer',  'person', 2, '解惑', '回应质疑并结算的条数',                   1, 10, 50, 100),
  ('four',    'person', 3, '四问', '理、据、体、用四问都回应过质疑的学期数', 1,  2,  4,   6),
  ('steady',  'person', 4, '守恒', '日常任务最长连续完成的期数',             6, 12, 24,  48),
  ('guide',   'person', 5, '引路', '所带的人通过考核的人数',                 1,  3,  5,  10),
  ('lecture', 'person', 6, '听讲', '到场的周日讲座场数',                     5, 15, 30,  60),
  ('seminar', 'person', 7, '研讨', '到场的主题研讨会次数',                   5, 15, 30,  60),
  ('speak',   'person', 8, '主讲', '在讲座上主讲、在研讨会上报告的次数',     1,  3,  6,  12),
  ('council', 'person', 9, '议事', '到场的联席会议次数',                     6, 12, 24,  48),
  ('push',    'unit',   2, '推进', '推进三项都做到的最长连续期数',           3,  6, 12,  24),
  ('submit',  'unit',   3, '投稿', '投稿次数',                               1,  3,  6,  10),
  ('accept',  'unit',   4, '录用', '录用次数',                               1,  2,  4,   8);
select seal('badge_tier');

-- 阶：数到第几档；下一档的门槛（四阶以后为空）
create function badge_tier_of(p_code text, p_n int) returns table (tier int, next_need int, cur_need int)
language sql stable security definer set search_path = public as $$
  select ((p_n >= t1)::int + (p_n >= t2)::int + (p_n >= t3)::int + (p_n >= t4)::int),
         case when p_n < t1 then t1 when p_n < t2 then t2 when p_n < t3 then t3 when p_n < t4 then t4 end,
         case when p_n >= t4 then t4 when p_n >= t3 then t3 when p_n >= t2 then t2 when p_n >= t1 then t1 end
  from badge_tier where code = p_code
$$;

-- ---------- 二、场次：第几讲、第几次，题字 ----------
alter table meeting_session add column glyph text check (glyph is null or glyph ~ '^[一-龥]$');

-- 题目里的一个字：去掉虚词和「研讨会」「讲座」一类的字，取第一个汉字
create function glyph_from(p_text text) returns text language sql immutable as $$
  select nullif(substring(regexp_replace(coalesce(p_text, ''), '[^一-龥]|[的之与和及在中上下对于从为是了个一些等其研讨会讲座论坛例次第期]', '', 'g') from 1 for 1), '')
$$;

-- 讲座、研讨会的场次（开过会的），按类别（研讨会按各自的研讨会）排第几讲、第几次；题字：自己的 → 讲座取题目 / 研讨会沿用上一场设的 → 研讨会名
create function event_session() returns table (session_id uuid, kind text, seminar text, seminar_name text, no int, held_on date, theme text, glyph text, event_id uuid, speaker_id uuid)
language sql stable security definer set search_path = public as $$
  select m.id, m.kind, m.seminar, s.name,
         (row_number() over (partition by m.kind, m.seminar order by m.held_on, m.starts_at nulls last, m.id))::int,
         m.held_on, m.theme,
         coalesce(m.glyph,
                  case when m.kind = 'lecture' then coalesce(glyph_from(m.theme), '讲')
                       else coalesce((select p.glyph from meeting_session p where p.kind = 'seminar' and p.seminar = m.seminar and p.glyph is not null and p.held_on <= m.held_on
                                       order by p.held_on desc limit 1), glyph_from(s.name), '研') end),
         m.event_id, m.speaker_id
  from meeting_session m left join seminar s on s.code = m.seminar
  where m.kind in ('lecture', 'seminar') and m.status in ('open', 'done')
$$;

-- 在研讨会上报告的人：那一场办结的报告，快照写了本人的写本人，没写的按署名
create function seminar_reporter(p_session uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct coalesce(s.person_id, a.user_id)
  from snapshot_pitch x join snapshot s on s.id = x.snapshot_id left join snapshot_author a on a.snapshot_id = s.id and s.person_id is null
  where x.session_id = p_session and x.status = 'closed' and coalesce(s.person_id, a.user_id) is not null
$$;

-- ---------- 三、个人九枚 ----------
-- 每一件计数的事一行（code、北京时间的日期）；守恒另算（最长连续期数）
create function badge_events(p_user uuid) returns table (code text, on_date date)
language sql stable security definer set search_path = public as $$
  select 'draft', (s.submitted_at at time zone 'Asia/Shanghai')::date from snapshot_author a join snapshot s on s.id = a.snapshot_id where a.user_id = p_user
  union all
  select 'answer', (e.created_at at time zone 'Asia/Shanghai')::date from nominal_entry e where e.user_id = p_user
  union all
  -- 四问：一学期里四问各有一条，第四问那天算凑齐
  select 'four', max(f) from (select semester_start(e.period_start) sem, e.axis, min((e.created_at at time zone 'Asia/Shanghai')::date) f
                              from nominal_entry e where e.user_id = p_user group by 1, 2) z group by sem having count(distinct axis) = 4
  union all
  select 'guide', coalesce((a.decided_at at time zone 'Asia/Shanghai')::date, a.period_start) from assessment a where a.mentor_id = p_user and a.status = 'passed'
  union all
  select case m.kind when 'lecture' then 'lecture' when 'seminar' then 'seminar' else 'council' end, m.held_on
  from attend t join meeting_session m on m.event_id = t.event_id
  where t.user_id = p_user and t.status = 'present' and m.kind in ('lecture', 'seminar', 'council') and m.status in ('open', 'done')
  union all
  select 'speak', m.held_on from meeting_session m where m.kind = 'lecture' and m.status in ('open', 'done') and m.speaker_id = p_user
  union all
  select 'speak', m.held_on from meeting_session m where m.kind = 'seminar' and m.status in ('open', 'done') and exists (select 1 from seminar_reporter(m.id) r where r.user_id = p_user)
$$;

-- n：累计数（守恒是最长连续期数）；tier：当前阶（0 是未得）；next_need：下一阶门槛；earned_on：达到当前阶的那天
create function badge_person(p_user uuid) returns table (code text, seq int, name text, rule text, n int, tier int, next_need int, earned_on date, t1 int, t2 int, t3 int, t4 int)
language plpgsql stable security definer set search_path = public as $$
declare r record; k int; d date; st record;
begin
  for r in select * from badge_tier b where b.layer = 'person' order by b.seq loop
    code := r.code; seq := r.seq; name := r.name; rule := r.rule; t1 := r.t1; t2 := r.t2; t3 := r.t3; t4 := r.t4; earned_on := null;
    if r.code = 'steady' then
      n := coalesce((select max(s.streak) from daily_streak(p_user) s), 0);
    else
      n := (select count(*) from badge_events(p_user) e where e.code = r.code);
    end if;
    select b.tier, b.next_need, b.cur_need into tier, next_need, k from badge_tier_of(r.code, n) b;
    if tier > 0 then
      if r.code = 'steady' then
        earned_on := (select min(s.period_start) + 13 from daily_streak(p_user) s where s.streak >= k);
      else
        earned_on := (select e.on_date from badge_events(p_user) e where e.code = r.code order by e.on_date offset k - 1 limit 1);
      end if;
    end if;
    return next;
  end loop;
end $$;

-- 本人佩戴的称号（空即默认最近取得的，见下面 worn_title）
alter table app_user add column worn_badge text references badge_tier(code);

create view api.badge_mine as
  select b.code, b.seq, b.name, b.rule, b.n, b.tier, b.next_need, b.earned_on, b.t1, b.t2, b.t3, b.t4,
         coalesce(u.worn_badge = b.code, false) as worn
  from app_user u, badge_person(u.id) b
  where u.id = app_uid();

-- 场次章：本人到场的讲座、研讨会，一场一枚；主讲、报告的另记（speaker），没到场的场次不出现
create view api.event_badge_mine as
  select e.session_id, e.kind, e.seminar, e.seminar_name, e.no, e.held_on, e.theme, e.glyph,
         coalesce((e.kind = 'lecture' and e.speaker_id = app_uid()) or (e.kind = 'seminar' and exists (select 1 from seminar_reporter(e.session_id) r where r.user_id = app_uid())), false) as speaker
  from event_session() e
  where app_uid() is not null
    and (exists (select 1 from attend t where t.event_id = e.event_id and t.user_id = app_uid() and t.status = 'present')
         or (e.kind = 'lecture' and e.speaker_id = app_uid())
         or (e.kind = 'seminar' and exists (select 1 from seminar_reporter(e.session_id) r where r.user_id = app_uid())));

-- ---------- 四、佩戴的称号 ----------
-- 显示在姓名旁的称号：佩戴的那一枚；没设的取最近取得的；都没得的为空
create function worn_title(p_user uuid) returns table (code text, name text, tier int)
language sql stable security definer set search_path = public as $$
  select b.code, b.name, b.tier from badge_person(p_user) b
  where b.tier > 0
  order by (b.code = (select worn_badge from app_user where id = p_user)) desc, b.earned_on desc nulls last, b.seq desc
  limit 1
$$;

create view api.person_title as
  select u.id as user_id, w.code, w.name, w.tier
  from app_user u cross join lateral worn_title(u.id) w
  where app_role() is not null and u.active;

create function set_worn_badge(p_code text) returns void language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_code is not null and not exists (select 1 from badge_person(app_uid()) b where b.code = p_code and b.tier > 0) then
    raise exception '只能佩戴本人已得的称号';
  end if;
  update app_user set worn_badge = p_code where id = app_uid();
end $$;
select expose('set_worn_badge(text)');

-- 场次题字：排期的岗位可改；空即恢复默认（讲座取题目里的一个字，研讨会沿用上一场的）
create function set_session_glyph(p_session uuid, p_glyph text) returns void language plpgsql security definer set search_path = public as $$
declare m meeting_session; g text := nullif(btrim(coalesce(p_glyph, '')), '');
begin
  select * into m from meeting_session where id = p_session;
  if not found or m.kind not in ('lecture', 'seminar') then raise exception '只有讲座和研讨会有题字'; end if;
  if not can_run_meeting(m.kind, m.seminar) then raise exception '由排期的岗位修改' using errcode = '42501'; end if;
  if g is not null and g !~ '^[一-龥]$' then raise exception '题字是一个汉字'; end if;
  update meeting_session set glyph = g, updated_at = now() where id = p_session;
end $$;
select expose('set_session_glyph(uuid, text)');

-- ---------- 四之二、声望只给本人 ----------
-- 定稿第七条：声望（文章四项、德行四项、连续期数）和称号，本人看全部，别人只看佩戴的称号（api.person_title）。
-- api.person_attr 原来全中心可读，改为只给本人；中心负责人照惯例仍可看全部。列不变，界面本来就只读本人那一行。
-- api.attr_gain_mine、api.title_mine、api.challenge_mine 本来就只给本人，不动。
create or replace view api.person_attr as
  select u.id as user_id, u.name as user_name,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'li'), 0) as a_li,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'ju'), 0) as a_ju,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'ti'), 0) as a_ti,
         coalesce((select sum(coins) from nominal_entry where user_id = u.id and axis = 'yong'), 0) as a_yong,
         -- 元：所带的人每回应一条记 16，通过考核记 40；收到的嘉许每次 4
         ((select count(*) from nominal_entry e where first_mentor(e.user_id) = u.id) * 16
          + (select count(*) from assessment a where a.mentor_id = u.id and a.status = 'passed') * 40
          + (select count(*) from praise where to_user = u.id and virtue = 'yuan') * 4
          + (select count(*) from hr_interview_volunteer v where v.user_id=u.id and v.awarded_at is not null))::int as d_yuan,
         -- 亨：本人负责的研究单元展示快照、主持讨论、中心负责人确认的组织主持，每次 16；嘉许每次 4
         (((select count(*) from snapshot_pitch x join snapshot s on s.id = x.snapshot_id join project p on p.id = s.project_id where x.status = 'closed' and p.owner_id = u.id)
          + (select count(*) from snapshot_pitch x where x.status = 'closed' and x.closed_by = u.id)
          + (select count(*) from merit m where m.user_id = u.id and m.virtue = 'heng')) * 16
          + (select count(*) from praise where to_user = u.id and virtue = 'heng') * 4)::int as d_heng,
         -- 利：给别人的快照提出质疑每条 4；回应别的研究单元的质疑按所得名义币；审阅意见被采纳每次 4；公共事务每项 16；嘉许每次 4
         ((select count(*) from query q join project p on p.id = q.project_id where q.raised_by = u.id and p.owner_id is distinct from u.id and not is_on_project(p.id, u.id)) * 4
          + coalesce((select sum(e.coins) from nominal_entry e join project p on p.id = e.project_id where e.user_id = u.id and p.owner_id is distinct from u.id and not is_on_project(p.id, u.id)), 0)
          + (select count(*) from review_note where author_id = u.id and adopted_at is not null) * 4
          + (select count(*) from merit m where m.user_id = u.id and m.virtue = 'li') * 16
          + (select count(*) from praise where to_user = u.id and virtue = 'li') * 4)::numeric as d_li,
         -- 贞：每完成一期记 10，连续每多一期多计一成；当日修订每日 1；嘉许每次 4
         (coalesce((select sum(zhen) from daily_streak(u.id)), 0) * 10
          + (select count(*) from daily_rev where user_id = u.id)
          + (select count(*) from praise where to_user = u.id and virtue = 'zhen') * 4) as d_zhen,
         coalesce((select streak from daily_streak(u.id) order by period_start desc limit 1), 0) as streak,
         (select t.name from title_rule t where title_earned(u.id, t.code) order by t.seq desc limit 1) as title
  from app_user u where u.active and app_role() is not null
    and (u.id = app_uid() or app_role() = 'director') and exists (select 1 from person pr where pr.user_id = u.id and pr.status in ('active','offroll'));

-- ---------- 五、研究单元 ----------
-- 推进：从立项那一期到上一期，推进三项（新口径；12-21 以前按旧口径）都做到的最长连续期数，及达到各档的那一期的末日
create function unit_push_run(p_unit uuid) returns table (n int, cur int, reach date[])
language plpgsql stable security definer set search_path = public as $$
declare d date; last date := token_period(app_today()) - 14; st int := 0; best int := 0; hit date[] := '{}'; k int; c timestamptz;
begin
  select created_at into c from project where id = p_unit;
  d := greatest(token_period((c at time zone 'Asia/Shanghai')::date), last - 14 * 51);   -- 至多看两年
  while d <= last loop
    if unit_period_ok(p_unit, d) then st := st + 1; else st := 0; end if;
    if st > best then
      best := st;
      for k in select unnest(array[b.t1, b.t2, b.t3, b.t4]) from badge_tier b where b.code = 'push' loop
        if st = k then hit := hit || (d + 13); end if;
      end loop;
    end if;
    d := d + 14;
  end loop;
  n := best; cur := st; reach := hit;
  return next;
end $$;

-- 一个研究单元的全部章：code、刻的字、章名、累计数、阶、下一阶、取得日、成果章的纹带圈数
create function unit_badges(p_unit uuid) returns table (code text, seq int, ch text, name text, n int, tier int, next_need int, earned_on date, rings int)
language plpgsql stable security definer set search_path = public as $$
declare p project; ms record; pr record; lv int; k int;
begin
  select * into p from project where id = p_unit and layer = 'paper';
  if not found then return; end if;
  -- 立项：联席会议通过、进入进行中（已结束的单元也算立过项）
  code := 'found'; seq := 1; ch := '立'; name := '立项'; next_need := null; rings := null;
  n := (p.unit_status in ('active', 'ended') and not p.proposed)::int; tier := n;
  earned_on := case when n = 1 then coalesce((select min(on_date) from milestone where project_id = p_unit and kind = 'kickoff'), (p.created_at at time zone 'Asia/Shanghai')::date) end;
  return next;
  -- 推进（分阶）
  select * into pr from unit_push_run(p_unit);
  code := 'push'; seq := 2; ch := '推'; name := '推进'; n := pr.n;
  select b.tier, b.next_need into tier, next_need from badge_tier_of('push', n) b;
  earned_on := case when tier > 0 then pr.reach[tier] end;
  return next;
  -- 投稿、录用（分阶），发表（第一次）
  for ms in select * from (values ('submit', 3, '投', '投稿'), ('accept', 4, '录', '录用')) v(c, s, h, nm) loop
    code := ms.c; seq := ms.s; ch := ms.h; name := ms.nm;
    n := (select count(*) from milestone m where m.project_id = p_unit and m.kind = ms.c and m.relation = 'self');
    select b.tier, b.next_need, b.cur_need into tier, next_need, k from badge_tier_of(ms.c, n) b;
    earned_on := case when tier > 0 then (select m.on_date from milestone m where m.project_id = p_unit and m.kind = ms.c and m.relation = 'self'
                                          order by m.on_date nulls last, m.created_at offset k - 1 limit 1) end;
    return next;
  end loop;
  code := 'publish'; seq := 5; ch := '刊'; name := '发表'; next_need := null;
  earned_on := (select min(on_date) from milestone m where m.project_id = p_unit and m.kind = 'publish' and m.relation = 'self');
  n := (exists (select 1 from milestone m where m.project_id = p_unit and m.kind = 'publish' and m.relation = 'self'))::int; tier := n;
  return next;
  -- 成果四级：核对通过（未退回、未撤回）
  for lv in 1..4 loop
    code := 'o' || lv; seq := 5 + lv; ch := (array['一', '二', '三', '四'])[lv]; rings := lv;
    name := (array['一级 · 公开发布', '二级 · 完整发布', '三级 · 外部反响', '四级 · 同行认可'])[lv];
    earned_on := (select (o.checked_at at time zone 'Asia/Shanghai')::date from outcome o
                  where o.project_id = p_unit and o.level = lv and o.checked_at is not null and not o.rejected and o.withdrawn_at is null);
    n := (earned_on is not null)::int; tier := n;
    return next;
  end loop;
  rings := null;
  -- 收官：单元结束，且至少有一级成果
  code := 'close'; seq := 10; ch := '收'; name := '收官';
  n := (p.unit_status = 'ended' and exists (select 1 from outcome o where o.project_id = p_unit and o.checked_at is not null and not o.rejected and o.withdrawn_at is null))::int;
  tier := n; earned_on := null;
  return next;
end $$;

-- 单元页的「徽章」：能看这个单元的人都看得到（与 api.project 同一可见范围）；thesis 是「论」角标，不是单独的章
create view api.unit_badge as
  select p.id as project_id, p.name as project_name, p.thesis, b.code, b.seq, b.ch, b.name, b.n, b.tier, b.next_need, b.earned_on, b.rings,
         case when b.code in ('push', 'submit', 'accept') then (select t from badge_tier t where t.code = b.code) end is not null as tiered
  from api.project v join project p on p.id = v.id cross join lateral unit_badges(p.id) b
  where p.layer = 'paper' and p.unit_status <> 'applying';

-- 本人徽章册里「随单元」的：本人是负责人或名单内合作者的单元已得的章（只回应过质疑的不收）
create view api.unit_badge_mine as
  select p.id as project_id, p.name as project_name, p.thesis, (p.owner_id = app_uid()) as owner, b.code, b.seq, b.ch, b.name, b.n, b.tier, b.earned_on, b.rings
  from project p cross join lateral unit_badges(p.id) b
  where app_uid() is not null and p.layer = 'paper' and p.unit_status <> 'applying' and b.tier > 0
    and (p.owner_id = app_uid() or exists (select 1 from project_member m where m.project_id = p.id and m.user_id = app_uid()));

-- ---------- 六、课题：徽章墙与年章 ----------
-- 中心年度与中心季度同起点（11 月 1 日），以结束的那一年命名：2026-11-01 至 2027-10-31 为 2027 年度
create function center_year(d date) returns int language sql immutable as $$
  select extract(year from (d + interval '2 months'))::int
$$;

-- 每个课题每个中心年度：名下研究单元当年取得的立项、投稿、录用、发表次数和最高成果等级；year_done 表示这一年度已结束（结束且有成果的才发年章）
create view api.topic_badge as
  with ev as (
    select u.parent_id as topic_id, u.id as unit_id, center_year(m.on_date) as y, m.kind, null::int as lv
    from project u join milestone m on m.project_id = u.id
    where u.layer = 'paper' and m.relation = 'self' and m.on_date is not null and m.kind in ('kickoff', 'submit', 'accept', 'publish')
    union all
    select u.parent_id, u.id, center_year((o.checked_at at time zone 'Asia/Shanghai')::date), 'outcome', o.level
    from project u join outcome o on o.project_id = u.id
    where u.layer = 'paper' and o.checked_at is not null and not o.rejected and o.withdrawn_at is null)
  select t.id as topic_id, t.name as topic_name, ev.y as year,
         count(distinct ev.unit_id)::int as units,
         count(*) filter (where ev.kind = 'kickoff')::int as founds,
         count(*) filter (where ev.kind = 'submit')::int as submits,
         count(*) filter (where ev.kind = 'accept')::int as accepts,
         count(*) filter (where ev.kind = 'publish')::int as publishes,
         max(ev.lv) as top_level,
         (make_date(ev.y, 11, 1) <= app_today()) as year_done
  from api.project v join project t on t.id = v.id join ev on ev.topic_id = t.id
  where t.layer = 'big'
  group by t.id, t.name, ev.y;

-- ---------- 七、待办去重：派给本人、办理中的任务只列一条 ----------
-- 同一项办理中的任务原来在 my_todo 里出现两行：todo_src_t1_daily 的 task（「执行联席会议第 15 号决议…」，带步骤和指派人，标签「任务」）
-- 和 todo_src_f_task 的 f_task（「任务：执行联席会议第 15 号决议…」）。my_todo_all 只按同一种待办去重，两种 kind 都留下了。
-- 办理中的留 task 一条（每日卡片也按它数），f_task 只列退回重办、待领取；待验收照旧。
create or replace view todo_src_f_task as
 SELECT t.assignee AS user_id,
        CASE t.status
            WHEN 'returned'::text THEN 'f_task_returned'::text
            WHEN 'unclaimed'::text THEN 'f_task_claim'::text
            ELSE 'f_task'::text   -- 不再出现：办理中的由 todo_src_t1_daily 的 task 列
        END AS kind,
    'task'::text AS obj_kind,
    t.id AS obj_id,
    (
        CASE t.status
            WHEN 'returned'::text THEN '退回重办：'::text
            WHEN 'unclaimed'::text THEN '待领取：'::text
            ELSE '任务：'::text
        END || t.title) AS title,
    ('#/tasks/'::text || t.id) AS link,
    COALESCE(t.claimed_at, t.created_at) AS since,
    t.due_date AS due
   FROM task t
  WHERE ((t.assignee IS NOT NULL) AND (t.status = ANY (ARRAY['returned'::text, 'unclaimed'::text])) AND t.type <> 'gh_issue' AND (NOT (EXISTS ( SELECT 1
           FROM hr_work_item w
          WHERE (w.task_id = t.id)))))
UNION ALL
 SELECT t.created_by AS user_id,
    'f_task_review'::text AS kind,
    'task'::text AS obj_kind,
    t.id AS obj_id,
    ('待验收：'::text || t.title) AS title,
    ('#/tasks/'::text || t.id) AS link,
    t.submitted_at AS since,
    t.due_date AS due
   FROM task t
  WHERE (t.status = 'review'::text);

grant select on api.badge_mine, api.event_badge_mine, api.person_title, api.unit_badge, api.unit_badge_mine, api.topic_badge to app_api;
-- 视图里调用的函数按查询者检查执行权限（见 0624），这些函数只读、只算本人或可见范围内的
grant execute on function badge_tier_of(text, int), glyph_from(text), event_session(), seminar_reporter(uuid), badge_events(uuid), badge_person(uuid),
  worn_title(uuid), unit_push_run(uuid), unit_badges(uuid), center_year(date) to app_api;
