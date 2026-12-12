-- 经费主线（联动修改 a）之四：结清时预算改挂新卡；结转按编号绑定；结清、改回、开卡、项目结题都写事件并通知
-- 1. 结转去向按卡的编号绑定：fund_card.carry_from 记上一张卡。新开的卡在建卡时按同项目、同卡号、年度更早的卡绑定一次，
--    以后只认编号（原来每次结清按卡号文本找）。carry_target 先找 carry_from 指向它的卡，再找项目下唯一一张后续在用的卡。
-- 2. 结清（settle_card 改 fund_card.status，触发 trg_card_carry）：这张卡上没用完的放法改挂到结转去向的卡（同一科目），
--    没有去向或新卡没有这个科目的，放法减到已用，这一行进「待补放」。写 fund_card.settled 事件，通知课题负责人、项目负责人、财务岗。
-- 3. settle_card、reopen_card 用同一个权限检查 card.settle；改回写 fund_card.reopened 事件，通知财务岗。
-- 4. 项目结题写 fund_project.closed 事件，通知中心负责人和项目负责人；有结余上缴的进持 card.manage 的人的待办，
--    confirm_project_return 登记已上缴。

alter table fund_card add column if not exists carry_from uuid references fund_card(id);
alter table fund_project add column if not exists returned_on date;
alter table fund_project add column if not exists returned_by uuid references app_user(id);

-- 已有的卡：按原来的规则（同项目、同卡号、年度更早）绑定一次
update fund_card c set carry_from = (select p.id from fund_card p where p.project_id = c.project_id and p.card_no = c.card_no and p.year < c.year order by p.year desc limit 1)
where c.carry_from is null;

create or replace function trg_card_set_prev() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.carry_from is null then
    select p.id into new.carry_from from fund_card p where p.project_id = new.project_id and p.card_no = new.card_no and p.year < new.year order by p.year desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists card_set_prev on fund_card;
create trigger card_set_prev before insert on fund_card for each row execute function trg_card_set_prev();

create or replace function public.carry_target(p_card fund_card)
 returns uuid language sql stable security definer set search_path to 'public' as $function$
  select coalesce(
    (select id from fund_card where carry_from = p_card.id and status = 'active' and carried_in = 0 order by year limit 1),
    (select min(id::text)::uuid from fund_card where project_id = p_card.project_id and year > p_card.year and status = 'active' and carried_in = 0
       having count(*) = 1 and (select count(*) from fund_card where project_id = p_card.project_id and year > p_card.year) = 1))
$function$;

-- 结清
create or replace function public.settle_card(p_card uuid)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare c fund_card; sid uuid; n int;
begin
  perform need_perm('card.settle');
  c := lock_card(p_card);
  if c.settle_date is null then raise exception '跨年度经费卡无结清日，本年度仅作小结'; end if;
  if app_today() < c.settle_date then raise exception '未到结清日 %', c.settle_date; end if;
  select count(*) into n from expense_request where card_id = p_card and status in ('pending','committed','at_school','returned');
  if n > 0 then raise exception '尚有 % 笔支出未结', n; end if;
  select count(*) into n from budget_change where card_id = p_card and status in ('pending','filed');
  if n > 0 then raise exception '尚有 % 笔预算变更在途', n; end if;
  select count(*) into n from v_flow where card_id = p_card and kind = 'commit';
  if n > 0 then raise exception '尚有 % 笔人员经费未入账', n; end if;
  insert into card_settlement (card_id, settled_on, confirmed_by) values (p_card, app_today(), app_uid()) returning id into sid;
  insert into settlement_line (settlement_id, subject_id, budget, actual, balance)
  select sid, subject_id, cur, actual, cur - actual from v_cell where card_id = p_card;
  update fund_card set status = 'settled', updated_at = now() where id = p_card;
  return sid;
end $function$;

-- 结清后：结余结转、放法改挂，写事件
create or replace function public.trg_card_carry()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare nx uuid; a record; rest numeric; moved jsonb := '[]'; topup jsonb := '[]'; subs uuid[];
begin
  nx := case when new.end_rule = 'carry' then carry_target(new) end;
  if nx is not null then subs := array(select card_subject_ids(nx)); end if;
  if coalesce(new.carried_out, 0) > 0 and nx is not null then perform carry_into(new.id, nx); end if;
  for a in select x.id, x.line_id, x.subject_id, x.amount, x.used from v_alloc x where x.card_id = new.id and x.amount - x.used > 0.005 loop
    rest := a.amount - a.used;
    if a.used <= 0 then delete from budget_allocation where id = a.id; else update budget_allocation set amount = a.used where id = a.id; end if;
    if nx is not null and a.subject_id = any (subs) then
      update budget_allocation set amount = amount + rest where line_id = a.line_id and card_id = nx and subject_id = a.subject_id;
      if not found then
        insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount)
        values (a.line_id, (select project_id from fund_card where id = nx), nx, a.subject_id, rest);
      end if;
      moved := moved || jsonb_build_object('line_id', a.line_id, 'amount', rest);
    else
      topup := topup || jsonb_build_object('line_id', a.line_id, 'amount', rest);
    end if;
    perform line_topup_check(a.line_id, 'settle');
  end loop;
  perform emit_event('fund_card', new.id, 'settled', old.status, new.status,
    jsonb_build_object('carried_out', new.carried_out, 'recalled', new.recalled, 'target', nx, 'moved', moved, 'topup', topup));
  return null;
end $function$;

create or replace function public.reopen_card(p_card uuid, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare c fund_card; n text := nullif(btrim(coalesce(p_note, '')), ''); pj fund_project;
begin
  perform need_perm('card.settle');
  select * into c from fund_card where id = p_card for update;
  if not found then raise exception '经费卡不存在'; end if;
  if c.status <> 'settled' then raise exception '% 未结清，无须改回', c.card_no; end if;
  if n is null then raise exception '请填写改回未结清的原因'; end if;
  if coalesce(c.carried_out, 0) > 0 then raise exception '% 的结余已结转至后续经费卡，不得改回未结清', c.card_no; end if;
  select * into pj from fund_project where id = c.project_id;
  if pj.status <> 'active' then raise exception '所属项目已结题，不得改回未结清'; end if;
  delete from card_settlement where card_id = p_card;
  update fund_card set status = 'active', recalled = 0, carried_out = 0, updated_at = now() where id = p_card;
  insert into audit_log (actor, action, entity, entity_id, detail)
  values (app_uid(), 'reopen_card', 'fund_card', p_card, jsonb_build_object('note', n, 'recalled', c.recalled));
  perform emit_event('fund_card', p_card, 'reopened', 'settled', 'active', jsonb_build_object('note', n, 'recalled', c.recalled));
end $function$;

-- 开卡：写事件（三条开卡路径都经过 fund_card 插入）
create or replace function trg_card_opened() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform emit_event('fund_card', new.id, 'opened', null, new.status, jsonb_build_object('project_id', new.project_id, 'year', new.year, 'card_no', new.card_no, 'carry_from', new.carry_from));
  return null;
end $$;
drop trigger if exists card_opened on fund_card;
create trigger card_opened after insert on fund_card for each row execute function trg_card_opened();

-- 处理函数：经费卡
create or replace function a_on_fund_card(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare c fund_card; fp fund_project; nx fund_card; x jsonb; l record; who uuid; m text;
begin
  select * into c from fund_card where id = e.obj_id;
  if not found then return; end if;
  select * into fp from fund_project where id = c.project_id;
  if e.event = 'opened' then
    if fp.owner_id is not null then
      perform notify_user(fp.owner_id, format('项目「%s」开出 %s 年度经费卡 %s（%s 至 %s）', fp.name, c.year, c.card_no, c.start_date, c.cutoff_date));
    end if;
  elsif e.event = 'settled' then
    select * into nx from fund_card where id = (e.data->>'target')::uuid;
    m := format('经费卡 %s 已结清：%s', c.card_no, case when coalesce(c.carried_out, 0) > 0 then format('结余 %s 元%s', to_char(c.carried_out, 'FM999,999,990.00'),
           case when nx.id is not null then '结转到 ' || nx.card_no else '待结转（还没有下一张卡）' end)
         else format('回收 %s 元', to_char(coalesce(c.recalled, 0), 'FM999,999,990.00')) end);
    perform notify_perm('card.manage', m);
    if fp.owner_id is not null then perform notify_user(fp.owner_id, '项目「' || fp.name || '」' || m); end if;
    for x in select * from jsonb_array_elements(coalesce(e.data->'moved', '[]') || coalesce(e.data->'topup', '[]')) loop
      select b.year, p.name as pname, pl.purpose into l from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = (x->>'line_id')::uuid;
      for who in select line_owners((x->>'line_id')::uuid) loop
        perform notify_user(who, format('课题「%s」%s 年度预算行「%s」在经费卡 %s 上没用完的 %s 元，%s', l.pname, l.year, l.purpose, c.card_no,
          to_char((x->>'amount')::numeric, 'FM999,999,990.00'),
          case when nx.id is not null and (e.data->'moved') @> jsonb_build_array(x) then '已随结清改挂到经费卡 ' || nx.card_no else '随结清收回，等财务岗补放后再用' end));
      end loop;
    end loop;
  elsif e.event = 'reopened' then
    perform notify_perm('card.manage', format('经费卡 %s 已改回未结清：%s', c.card_no, coalesce(e.data->>'note', '')));
  end if;
end $$;
revoke execute on function a_on_fund_card(object_event) from public;
insert into event_rule (obj_kind, event, handler, note) values
  ('fund_card', 'opened', 'a_on_fund_card', '开卡通知项目负责人'),
  ('fund_card', 'settled', 'a_on_fund_card', '结清：结转或回收、放法改挂，通知'),
  ('fund_card', 'reopened', 'a_on_fund_card', '改回未结清，通知财务岗')
on conflict do nothing;

-- 项目结题
create or replace function public.close_fund_project(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p fund_project; k int; r numeric;
begin
  perform need_perm('card.manage');
  select * into p from fund_project where id = p_id for update;
  if not found then raise exception '项目不存在'; end if;
  if p.status <> 'active' then raise exception '项目已结题'; end if;
  select count(*) into k from fund_card where project_id = p_id and status = 'active';
  if k > 0 then raise exception '尚有 % 张经费卡未结清，不得结题', k; end if;
  update fund_project set status = 'closed', updated_at = now(),
         returned = case when p.close_rule = 'return' and p.quota is not null then greatest(p.quota - fund_granted(p_id), 0) end
   where id = p_id returning returned into r;
  perform emit_event('fund_project', p_id, 'closed', 'active', 'closed', jsonb_build_object('returned', r));
  perform notify_role('director', format('项目「%s」已结题%s', p.name, case when coalesce(r, 0) > 0 then format('，结余 %s 元待上缴', to_char(r, 'FM999,999,990.00')) else '' end));
  if p.owner_id is not null then
    perform notify_user(p.owner_id, format('项目「%s」已结题%s', p.name, case when coalesce(r, 0) > 0 then format('，结余 %s 元由财务岗办理上缴', to_char(r, 'FM999,999,990.00')) else '' end));
  end if;
end $function$;

create or replace function confirm_project_return(p_id uuid, p_on date default null) returns void
language plpgsql security definer set search_path = public as $$
declare p fund_project;
begin
  perform need_perm('card.manage');
  select * into p from fund_project where id = p_id for update;
  if not found then raise exception '项目不存在'; end if;
  if p.status <> 'closed' or coalesce(p.returned, 0) <= 0 then raise exception '该项目没有待上缴的结余'; end if;
  if p.returned_on is not null then raise exception '已登记上缴'; end if;
  update fund_project set returned_on = coalesce(p_on, app_today()), returned_by = app_uid(), updated_at = now() where id = p_id;
  perform emit_event('fund_project', p_id, 'returned', 'closed', 'returned', jsonb_build_object('amount', p.returned, 'on', coalesce(p_on, app_today())));
  perform notify_role('director', format('项目「%s」结余 %s 元已上缴', p.name, to_char(p.returned, 'FM999,999,990.00')));
end $$;
grant execute on function confirm_project_return(uuid, date) to app_api;

create or replace view todo_src_a_project_return as
  select u.id as user_id, 'fund_return'::text as kind, 'fund_project'::text as obj_kind, p.id as obj_id,
         format('结余上缴：项目「%s」%s 元', p.name, to_char(p.returned, 'FM999,999,990.00')) as title,
         '#/funds'::text as link, p.updated_at as since, null::date as due
  from fund_project p cross join lateral (select x.id from app_user x where x.active and user_perm(x.id, 'card.manage')) u
  where p.status = 'closed' and coalesce(p.returned, 0) > 0 and p.returned_on is null;

-- 可结清：到结清日、还没结清的卡，进持 card.settle 的人的待办
create or replace view todo_src_a_settle as
  select u.id as user_id, 'card_settle'::text as kind, 'fund_card'::text as obj_kind, c.id as obj_id,
         format('可结清：经费卡 %s（结清日 %s）', c.card_no, c.settle_date) as title,
         '#/funds/settle'::text as link, c.settle_date::timestamptz as since, c.settle_date as due
  from fund_card c cross join lateral (select x.id from app_user x where x.active and user_perm(x.id, 'card.settle')) u
  where c.status = 'active' and c.settle_date is not null and c.settle_date <= app_today();

select rebuild_my_todo();
