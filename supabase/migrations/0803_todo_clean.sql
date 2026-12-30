-- 待办只留要本人办的（12-31）。中心负责人名下 191 条，要本人决定的不到十条，其余是作废的旧通知、每版更新说明和各岗位的活。
--   一、已经作废的通知不再算「没送达」：过时作废、清理积压的，重发没有意义，记录照旧在「任务 · 群通知记录」。真没送到的照旧列。
--   二、更新说明、核对基本工资不进任何人的待办：前者大群不再发，后者 12-27 定过不提醒；页面上照旧能办。
--   三、岗位办的事（回写、单据、经费卡截止、人员经费排布、网站人员、通讯录改名、新面孔、key 操作），有别的在岗人员能办时，
--       不列给中心负责人；没有人能办时照旧列，不会没人管。
-- 来源视图和 my_todo_all 的内容不删，只在「本人的待办」和每日摘要这两个出口挡。可以重跑。
-- 指南：已同步（docs/manual/finance.md 第 11 条，member.md 第 6 条）

-- 岗位办的事：哪一类由哪项权限的人办。不在这里的都不是岗位的活
create or replace function todo_post_perm(p_kind text) returns text language sql immutable parallel safe set search_path = public as $$
  select case
    when p_kind in ('req_check', 'req_submit', 'req_buying', 'req_writeback', 'petty_settle', 'card_cutoff', 'payroll_check') then 'request.process'
    when p_kind in ('site_person', 'contact_change', 'person_pending') then 'people.manage'
    when p_kind = 'unit_key_failed' then 'secret.manage' end
$$;
-- 这个人的待办里不列的类
create or replace function todo_hidden(p_user uuid) returns text[] language sql stable security definer set search_path = public as $$
  select array['f_release_note', 'rank_pay'] || coalesce((
    select array_agg(k.kind) from unnest(array['req_check', 'req_submit', 'req_buying', 'req_writeback', 'petty_settle', 'card_cutoff', 'payroll_check',
                                               'site_person', 'contact_change', 'person_pending', 'unit_key_failed']) k(kind)
     where exists (select 1 from app_user d where d.id = p_user and d.role = 'director')
       and exists (select 1 from app_user o where o.active and o.role is distinct from 'director' and user_perm(o.id, todo_post_perm(k.kind)))), '{}')
$$;
revoke all on function todo_hidden(uuid) from public;

create or replace function my_todo_mine() returns setof my_todo_all
language plpgsql stable security definer set search_path = public as $$
declare hid text[];
begin
  if app_uid() is null then return; end if;
  hid := todo_hidden(app_uid());
  return query select * from my_todo_all where user_id = app_uid() and kind <> all (hid);
end $$;

create or replace function todo_daily_items(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(replace(k.daily, '{n}', x.n::text) order by k.sort), '{}')
  from (select kind, count(*) n from my_todo_all where user_id = p_user and kind <> all (todo_hidden(p_user)) group by kind) x join todo_kind k on k.kind = x.kind
  where k.daily is not null
$$;

create or replace view todo_src_q_notice_return as
  select r.sender_id as user_id, 'notice_return'::text as kind, 'notice_return'::text as obj_kind, null::uuid as obj_id,
         left(case r.kind when 'failed' then format('发给%s的通知没有发出：%s', r.recipient, r.text)
                          else format('%s收不到飞书消息（%s）：%s', r.recipient, coalesce(r.reason, '没有飞书身份'), r.text) end, 200) as title,
         '#/tasks/notice'::text as link, r.created_at as since, null::date as due
  from notice_return r join app_user u on u.id = r.sender_id and u.active
  where r.done_at is null and r.created_at > now() - make_interval(days => pp_int('notice_return_days', 14))
    and coalesce(r.reason, '') !~ '已作废';
