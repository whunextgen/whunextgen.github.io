-- 0678 已经投了稿的，不再显示「已过截止日，记一次未按期」（反馈 100107）
--   原来 unit_ontime_sub 只认「得过按期投稿名义币」的投稿：先登记投稿、后填投稿截止日的，截止日当天之后才补登记的（投稿日期在截止日之前），
--   以及因负责人当时没有在册档案而没发到币的，都被当成没投。
--   改后按投稿登记和里程碑两处判：登记日或投稿日期（北京时间）不晚于截止日，并且是冲着这个目标的——
--     目标设定之后登记的；或目标设定之前就投了、到截止日（没到的按今天）还没有拒稿、撤稿、录用结果的（正在审，不用再投）。
--   名义币的规矩不变（unit_ontime_give：登记那一刻按当时的截止日判），这里只管显示、待办和未按期记录。
-- 指南：已同步（web/src/guide.tsx「第一次使用」、docs/manual/member.md）
create or replace function unit_ontime_sub(p_unit uuid) returns uuid
language sql stable security definer set search_path = public as $$
  with p as (select id, target_due as due, target_set_at as set_at, (target_set_at at time zone 'Asia/Shanghai')::date as set_on, least(target_due, app_today()) as upto
             from project where id = p_unit and target_due is not null),
  x as (
    -- 投稿登记（投稿日期没填的看它的投稿点）
    select s.id, s.imported_at as at, coalesce(s.submitted_on, (select m.on_date from milestone m where m.submission_id = s.id and m.kind = 'submit')) as on_date,
           exists (select 1 from milestone m where m.submission_id = s.id and m.kind in ('reject', 'withdraw', 'accept')
                     and coalesce(m.on_date, (m.created_at at time zone 'Asia/Shanghai')::date) <= p.upto)
           or exists (select 1 from submission y where y.prev_id = s.id and coalesce(y.submitted_on, (y.imported_at at time zone 'Asia/Shanghai')::date) <= p.upto) as settled
    from submission s join p on p.id = s.project_id where s.relation = 'self'
    union all
    -- 没有挂投稿登记的投稿点
    select m.id, m.created_at, m.on_date,
           exists (select 1 from milestone z where z.project_id = m.project_id and z.kind in ('reject', 'withdraw', 'accept') and z.relation = 'self'
                     and coalesce(z.on_date, (z.created_at at time zone 'Asia/Shanghai')::date) between coalesce(m.on_date, (m.created_at at time zone 'Asia/Shanghai')::date) and p.upto)
    from milestone m join p on p.id = m.project_id where m.kind = 'submit' and m.relation = 'self' and m.submission_id is null)
  select x.id from x, p
  where ((x.at at time zone 'Asia/Shanghai')::date <= p.due or x.on_date <= p.due)
    and (not x.settled or (x.at >= coalesce(p.set_at, '-infinity'::timestamptz) and (x.on_date is null or p.set_on is null or x.on_date >= p.set_on)))
  order by x.at limit 1
$$;

-- 判成按期的，把已记下的未按期去掉
do $d$
declare f text := pg_get_functiondef('public.unit_task_sweep(uuid)'::regprocedure); g text;
begin
  g := replace(f, E'      if unit_ontime_sub(r.id) is null and r.target_due < app_today() then', E'      if unit_ontime_sub(r.id) is not null then\n        delete from unit_task_miss m where m.project_id = r.id and m.code = ''ontime'' and m.ref = r.target_due::text;\n      elsif r.target_due < app_today() then');
  if g = f then raise exception '未按期记录没有改上'; end if;
  execute g;
end $d$;
delete from unit_task_miss m using project p
 where p.id = m.project_id and m.code = 'ontime' and m.ref = p.target_due::text and unit_ontime_sub(p.id) is not null;
