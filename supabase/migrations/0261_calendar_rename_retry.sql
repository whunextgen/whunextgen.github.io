-- 中心日历改名（0260）第一轮的问题（2026-11-30）：
--   一、心理认知组例会：重复日程的日程本身编号算错了（飞书的日程编号是「…_0」，某一次是「…_时间」，原来去掉「_时间」后少了「_0」），飞书报 190014；
--   二、其余三项一个也没找到：原来要求标题一字不差，日历上的标题与填的在空格、全角半角上有出入。
--   接口层已改：编号按「…_0」取，标题去掉空白、统一全半角和大小写后比较，找不到时把日历上读到的标题写进说明，飞书报错时把详细原因记下。
--   这里：一个也没找到的不再算办结，下一轮再找，五次后记为失败；第一轮没办成的（改不成的、一个也没找到的）重新排队。

create or replace function calendar_rename_done(p_id uuid, p_results jsonb, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare bad boolean := jsonb_array_length(coalesce(p_results, '[]')) = 0
  or exists (select 1 from jsonb_array_elements(coalesce(p_results, '[]')) x where not coalesce((x->>'ok')::boolean, false));
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update calendar_rename set results = coalesce(p_results, '[]'), note = left(p_note, 300),
    status = case when not bad then 'done' when tries >= 5 then 'failed' else 'queued' end,
    done_at = case when not bad or tries >= 5 then now() end
  where id = p_id and status = 'queued';
end $$;

update calendar_rename set status = 'queued', tries = 0, done_at = null
where status in ('done','failed') and (jsonb_array_length(results) = 0 or exists (select 1 from jsonb_array_elements(results) x where not coalesce((x->>'ok')::boolean, false)));
