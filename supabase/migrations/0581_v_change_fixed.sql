-- 联动修补第三轮 v 线（经费）之二：预算变更记报送单号、学校驳回由登记批复的人登记；核定数调整申请可在课题页撤回。
-- 一、budget_change 加 file_no（发规办报送单号）、reject_note、reject_kind（center 中心负责人驳回 / school 学校驳回）、rejected_by；
--     confirm_change 确认时可填报送单号，set_change_file_no 报送后补记或更正；
--     reject_change 待确认的由中心负责人驳回，已报发规办的学校驳回由持 change.record 或 change.confirm 的人登记，都要写原因；
--     trg_notify_change 的通知带上报送单号、驳回方和原因；api.budget_change 末尾加这几列。
-- 二、api.fixed_change 末尾加 line_id 之外的 can_withdraw（申请人或课题负责人、办理中），课题页「预算」一栏据此给「撤回」按钮。

alter table budget_change add column if not exists file_no text;
alter table budget_change add column if not exists reject_note text;
alter table budget_change add column if not exists reject_kind text check (reject_kind in ('center', 'school'));
alter table budget_change add column if not exists rejected_by uuid references app_user;

drop function if exists public.confirm_change(uuid);
create or replace function public.confirm_change(p_change uuid, p_file_no text default null)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare no text := nullif(btrim(coalesce(p_file_no, '')), '');
begin
  perform need_role('director');
  if no is not null and length(no) > 60 then raise exception '报送单号不超过 60 个字'; end if;
  update budget_change set status = 'filed', confirmed_by = app_uid(), file_no = coalesce(no, file_no) where id = p_change and status = 'pending';
  if not found then raise exception '该变更不在待确认状态'; end if;
end $function$;

create or replace function public.set_change_file_no(p_change uuid, p_file_no text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare no text := nullif(btrim(coalesce(p_file_no, '')), ''); ch budget_change;
begin
  if not (has_perm('change.record') or has_perm('change.confirm')) then raise exception '由登记批复的财务岗或中心负责人填写' using errcode = '42501'; end if;
  if no is null then raise exception '请填写报送单号'; end if;
  if length(no) > 60 then raise exception '报送单号不超过 60 个字'; end if;
  select * into ch from budget_change where id = p_change for update;
  if not found then raise exception '变更不存在'; end if;
  if ch.status <> 'filed' then raise exception '只有已报发规办、还没批复的变更可以补记报送单号'; end if;
  update budget_change set file_no = no where id = p_change;
end $function$;

drop function if exists public.reject_change(uuid);
create or replace function public.reject_change(p_change uuid, p_note text default null)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare ch budget_change; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into ch from budget_change where id = p_change for update;
  if not found or ch.status not in ('pending', 'filed') then raise exception '该变更不可驳回'; end if;
  if n is null then raise exception '请写明驳回原因'; end if;
  if length(n) > 500 then raise exception '原因不超过 500 个字'; end if;
  if ch.status = 'pending' then
    perform need_role('director');
  elsif not (has_perm('change.record') or has_perm('change.confirm')) then
    raise exception '学校驳回由登记批复的财务岗或中心负责人登记' using errcode = '42501';
  end if;
  update budget_change set status = 'rejected', reject_note = n, rejected_by = app_uid(),
         reject_kind = case when ch.status = 'pending' then 'center' else 'school' end where id = p_change;
end $function$;

create or replace function public.trg_notify_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare msg text := format('%s：%s', (select name from fund_card where id = new.card_id), new.reason);
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then perform notify_role('director', '预算变更待确认。' || msg); end if;
  elsif new.status is distinct from old.status then
    case new.status
      when 'filed' then perform notify_role('finance', '预算变更已确认，待录入发规办批复' || coalesce('（报送单号 ' || new.file_no || '）', '') || '。' || msg);
      when 'approved' then perform notify_user(new.requested_by, '预算变更已批复生效。' || msg);
      when 'rejected' then
        perform notify_user(new.requested_by, format('预算变更被%s驳回：%s。%s', case new.reject_kind when 'school' then '学校' else '中心负责人' end, coalesce(new.reject_note, '未写原因'), msg));
        if new.reject_kind = 'school' then perform notify_role('director', format('预算变更被学校驳回：%s。%s', coalesce(new.reject_note, '未写原因'), msg)); end if;
      else null;
    end case;
  end if;
  return new;
end $function$;

create or replace view api.budget_change as
 select id,
    card_id,
    reason,
    status,
    requested_by,
    confirmed_by,
    approved_on,
    created_at,
    ( select jsonb_agg(jsonb_build_object('subject_id', l.subject_id, 'delta', l.delta)) as jsonb_agg
           from budget_change_line l
          where (l.change_id = ch.id)) as lines,
    file_no,
    reject_note,
    reject_kind
   from budget_change ch
  where can_see_card(card_id);

create or replace view api.fixed_change as
 select c.id,
    c.line_id,
    c.year,
    c.project_id,
    p.name as project_name,
    c.amount_from,
    c.amount_to,
    c.reason,
    ( select app_user.name
           from app_user
          where (app_user.id = c.requested_by)) as requested_by_name,
    c.requested_at,
    c.status,
    c.done_at,
    c.note,
    ( select m.id
           from motion m
          where ((m.ref_kind = 'fixed_change'::text) and (m.ref_id = c.id))
          order by m.created_at desc
         limit 1) as motion_id,
    ((app_role() = 'director'::text) and (c.status = 'approved'::text)) as can_execute,
    (c.status = 'pending' and (c.requested_by = app_uid() or has_perm('budget.project', c.project_id))) as can_withdraw
   from (fixed_change c
     join project p on ((p.id = c.project_id)))
  where (app_role() is not null);
