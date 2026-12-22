-- 0695：对象动态改成默认不给看
-- 0340 的 object_event_visible 对名单以外的对象一律放行，而实际写入的对象名有不少不在名单里。
-- 这里改成：列明的才给看，没有列到的只给中心负责人和有 read.admin 的人。页面上用到动态的五类（研究单元、课题、支出申请、经费卡、人员档案）照旧。
-- 以后新增一类对象的动态，要给成员看就在这里加一行。
create or replace function object_event_visible(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select app_role() is not null and (
    app_role() = 'director' or has_perm('read.admin')
    or case
      when p_kind in ('unit', 'topic') then true
      when p_kind = 'person'
        then has_perm('read.people') or exists (select 1 from person x where x.id = p_id and x.user_id = app_uid())
      when p_kind in ('fund_card', 'fund_project')
        then can_see_card(p_id) or has_perm('read.finance')
      when p_kind = 'expense'
        then has_perm('read.finance') or exists (select 1 from expense_request r where r.id = p_id and (r.requested_by = app_uid() or can_see_project(r.project_id)))
             or exists (select 1 from petty_cash c where c.id = p_id and (c.requested_by = app_uid() or can_see_project(c.project_id)))
      else false
    end)
$$;
