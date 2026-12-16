-- 0625 称号的进度（改版「我的 › 称号」）：title_earned 只回答得没得，未得的称号要画进度细环、写「已做 / 需要」，已得的写取得日期。
--   一、title_progress(本人, 称号)：取得日期（北京时间，能算的才给，算不了为 null）、已做、需要。口径与 title_earned、challenge_progress 一致：
--       入稿   需要 1：本人署名进快照的次数；取得日 = 第一份署名快照的提交日
--       应疑   需要 1：回应质疑并结算的条数；取得日 = 第一条结算日
--       四问   需要 4：本学期理、据、体、用中已有回应的几问（同 challenge_progress 'four'）；取得日 = 最早凑齐四问的那个学期里第四问的结算日
--       解惑   需要 10：累计回应质疑条数；取得日 = 第十条的结算日
--       守恒   需要 6：日常任务最长连续完成期数（同 title_earned，按全部已结束的期算）；取得日 = 连续第六期结束的次日
--       引路   需要 1：所带的人通过考核的人数；取得日 = 第一次通过的决定日
--       已得的，已做按需要计（取得后不收回）；未得的，已做不超过需要。
--   二、api.title_mine 末尾加三列 earned_at、progress、need，原有列不动。
--   title_progress 与 title_earned 一样不进接口登记（worker 的 RPC 表里没有），页面只经 api.title_mine 读本人的。
-- 不加表，不改 title_earned、challenge_progress 和称号规则。
-- 指南：已同步（web/src/guide.tsx「我的」一节、docs/manual/member.md「我的」一节：称号写取得日期或已做 / 需要，点开看取得条件）

create function title_progress(p_user uuid, p_code text) returns table (earned_at date, progress int, need int)
language plpgsql stable security definer set search_path = public as $$
declare got boolean := coalesce(title_earned(p_user, p_code), false); n int := 0; k int; at timestamptz; d date;
begin
  k := case p_code when 'four' then 4 when 'ten' then 10 when 'steady' then 6 else 1 end;
  if p_code = 'draft' then
    select count(*)::int, min(s.submitted_at) into n, at from snapshot_author a join snapshot s on s.id = a.snapshot_id where a.user_id = p_user;
  elsif p_code = 'answer' then
    select count(*)::int, min(e.created_at) into n, at from nominal_entry e where e.user_id = p_user;
  elsif p_code = 'four' then
    n := challenge_progress(p_user, 'four');
    select min(x.done_at) into at from (
      select max(f.first_at) as done_at from (
        select semester_start(e.period_start) as s, e.axis, min(e.created_at) as first_at from nominal_entry e where e.user_id = p_user group by 1, 2) f
      group by f.s having count(*) = 4) x;
  elsif p_code = 'ten' then
    select count(*)::int into n from nominal_entry e where e.user_id = p_user;
    select e.created_at into at from nominal_entry e where e.user_id = p_user order by e.created_at, e.id offset 9 limit 1;
  elsif p_code = 'steady' then
    select coalesce(max(x.streak), 0)::int into n from daily_streak(p_user) x;
    select min(x.period_start) + 14 into d from daily_streak(p_user) x where x.streak >= 6;
  elsif p_code = 'guide' then
    select count(*)::int, min(a.decided_at) into n, at from assessment a where a.mentor_id = p_user and a.status = 'passed';
  end if;
  earned_at := case when got then coalesce(d, (at at time zone 'Asia/Shanghai')::date) end;
  progress := case when got then k else least(coalesce(n, 0), k) end;
  need := k;
  return next;
end $$;

create or replace view api.title_mine as
  select t.code, t.seq, t.name, t.rule, title_earned(app_uid(), t.code) as earned, p.earned_at, p.progress, p.need
  from title_rule t cross join lateral title_progress(app_uid(), t.code) p
  where app_uid() is not null;
grant select on api.title_mine to app_api;
