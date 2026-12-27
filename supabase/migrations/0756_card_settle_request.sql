-- 0756 财务岗提交结清，中心负责人确认（财务流程表缺口 3，2026-12-27）
--   原来只有中心负责人能结清，财务岗在卡页和「结清」页都看不到按钮，也不说缺什么。
--   现在：财务岗提交结清，进中心负责人的「决定」；同意即结清，退回写理由，财务岗可以撤回。中心负责人仍可直接结清。
--   · 条件在提交时查一遍，同意时再查一遍；没满足的一条条写在页面上。正则不自动结清。
--   · 待办不加新的一类：提交以后在「决定」里等着，那张卡原来的「可结清」提醒随之收起，不重复。
-- 指南：已同步（web/src/guide.tsx「经费结清」、docs/manual/finance.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0756：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、决定事项多一类 ----------
alter table center_decision drop constraint if exists center_decision_kind_check;
alter table center_decision add constraint center_decision_kind_check check (kind in ('unit','tier','fixed_change','period_report','project_end','trial_appeal','admission','term_review','removal','assist_removal','post_removal','proposal','card_settle'));
select pg_temp.fn_sub('center_kind_label(text)', $x$when 'fixed_change' then '预算调整'$x$, $x$when 'fixed_change' then '预算调整' when 'card_settle' then '经费卡结清'$x$);

-- ---------- 二、结清还缺哪些条件：一处算，提交、同意、直接结清和页面共用 ----------
create or replace function card_settle_missing(p_card uuid) returns text[] language plpgsql stable security definer set search_path = public as $$
declare c fund_card; n int; out text[] := '{}';
begin
  select * into c from fund_card where id = p_card;
  if c.settle_date is null then out := out || '还没有填结清日（跨年度经费卡无结清日，本年度仅作小结；要结清先在卡页「修改」里填）'::text;
  elsif app_today() < c.settle_date then out := out || format('未到结清日 %s', c.settle_date); end if;
  select count(*) into n from expense_request where card_id = p_card and status in ('pending','committed','at_school','returned');
  if n > 0 then out := out || format('尚有 %s 笔支出未结，先入账或作废', n); end if;
  select count(*) into n from budget_change where card_id = p_card and status in ('pending','filed');
  if n > 0 then out := out || format('尚有 %s 笔预算变更在途，先办完或撤回', n); end if;
  select count(*) into n from v_flow where card_id = p_card and kind = 'commit' and src = 'staff';
  if n > 0 then out := out || format('尚有 %s 笔人员经费未入账，先在「人员经费」把发放表入账', n); end if;
  return out;
end $$;
select expose('card_settle_missing(uuid)');

create or replace function settle_card(p_card uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; miss text[];
begin
  perform need_perm('card.settle');
  perform lock_card(p_card);
  miss := card_settle_missing(p_card);
  if cardinality(miss) > 0 then raise exception '还不能结清：%', array_to_string(miss, '；'); end if;
  insert into card_settlement (card_id, settled_on, confirmed_by) values (p_card, app_today(), app_uid()) returning id into sid;
  insert into settlement_line (settlement_id, subject_id, budget, actual, balance)
  select sid, subject_id, cur, actual, cur - actual from v_cell where card_id = p_card;
  update fund_card set status = 'settled', updated_at = now() where id = p_card;
  -- 财务岗提交过、中心负责人在卡页直接结清的，那份申请随之办结
  perform center_close('card_settle', p_card, null, 'approved');
  return sid;
end $$;

-- ---------- 三、提交、撤回 ----------
create or replace function submit_card_settle(p_card uuid, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c fund_card; miss text[]; nt text := nullif(btrim(coalesce(p_note, '')), ''); b numeric; a numeric;
begin
  perform need_perm('card.manage');
  c := lock_card(p_card);
  if length(nt) > 400 then raise exception '说明不超过 400 字'; end if;
  if exists (select 1 from center_decision where kind = 'card_settle' and ref_id = p_card and status = 'open') then raise exception '% 已提交结清，等中心负责人确认', c.card_no; end if;
  miss := card_settle_missing(p_card);
  if cardinality(miss) > 0 then raise exception '还不能提交结清：%', array_to_string(miss, '；'); end if;
  select coalesce(sum(cur), 0), coalesce(sum(actual), 0) into b, a from v_cell where card_id = p_card;
  return center_submit('card_settle', p_card, null, format('结清经费卡：%s', left(c.name, 60)),
    format(E'经费卡：%s（%s）\n结清日：%s\n预算：%s 元\n决算：%s 元\n结余：%s 元，%s%s\n\n同意即结清：各科目的预算、决算和结余固定，这张卡不能再支出。',
      c.name, c.card_no, c.settle_date, to_char(b, 'FM999,999,999,990.00'), to_char(a, 'FM999,999,999,990.00'), to_char(b - a, 'FM999,999,999,990.00'),
      case when c.end_rule = 'carry' then '结转到该项目下一年的经费卡' else '记为回收数' end, coalesce(E'\n说明：' || nt, '')), app_uid());
end $$;
create or replace function withdraw_card_settle(p_card uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('card.manage');
  if center_close('card_settle', p_card, null, 'withdrawn', '提交人撤回') = 0 then raise exception '这张卡没有在等确认的结清'; end if;
end $$;
select expose('submit_card_settle(uuid, text)', 'withdraw_card_settle(uuid)');

-- ---------- 四、中心负责人决定 ----------
select pg_temp.fn_sub('decide_center(uuid,boolean,text)', $x$  elsif d.kind = 'admission' then$x$, $x$  elsif d.kind = 'card_settle' then
    if p_accept then perform settle_card(d.ref_id); end if;
    perform notify_user_link(d.proposer_id, format('%s：中心负责人%s%s', d.title, case when p_accept then '已确认，已结清' else '已退回' end, coalesce(case when p_accept then '。说明：' else '。理由：' end || nt, '')), '#/funds/cards/' || d.ref_id, '查看')
      where d.proposer_id is distinct from app_uid();
  elsif d.kind = 'admission' then$x$);

-- 财务岗看得到自己和别人提交的结清；相关页面是那张卡
do $do$
declare v text := pg_get_viewdef('api.center_decision'::regclass); x text;
begin
  if position('card_settle' in v) > 0 then return; end if;
  x := replace(v, $x$ELSE NULL::text
        END AS ref_link$x$, $x$WHEN 'card_settle'::text THEN '/funds/cards/'::text || ref_id
            ELSE NULL::text
        END AS ref_link$x$);
  if x = v then raise exception '0756：api.center_decision 找不到 ref_link'; end if;
  v := x;
  x := regexp_replace(v, $x$((?:d\.)?kind = 'fixed_change'::text\)? AND has_perm\('budget\.compile'::text\)\)?)$x$, $x$\1 OR kind = 'card_settle'::text AND has_perm('card.manage'::text)$x$);
  if x = v then raise exception '0756：api.center_decision 找不到可见范围'; end if;
  execute 'create or replace view api.center_decision as ' || x;
end $do$;

-- 已提交结清的卡，中心负责人在「决定」里办，不再另提醒「可结清」
do $do$
declare v text := pg_get_viewdef('public.todo_src_a_settle'::regclass);
begin
  if position('center_decision' in v) > 0 then return; end if;
  v := rtrim(rtrim(v), ';');
  execute 'create or replace view public.todo_src_a_settle as ' || v || $x$ and not exists (select 1 from public.center_decision d where d.kind = 'card_settle' and d.ref_id = c.id and d.status = 'open')$x$;
end $do$;

-- ---------- 五、页面读的：每张在用的卡缺什么、有没有在等确认的、上次为什么退回 ----------
create or replace view api.card_settle_state as
 select c.id as card_id, card_settle_missing(c.id) as missing, d.id as decision_id, d.created_at as submitted_at, u.name as submitted_by_name,
    (select r.note from center_decision r where r.kind = 'card_settle' and r.ref_id = c.id and r.status = 'returned'
       and r.seq = (select max(z.seq) from center_decision z where z.kind = 'card_settle' and z.ref_id = c.id)) as returned_note
  from fund_card c left join center_decision d on d.kind = 'card_settle' and d.ref_id = c.id and d.status = 'open' left join app_user u on u.id = d.proposer_id
  where c.status = 'active' and (has_perm('card.manage') or has_perm('card.settle'));
grant select on api.card_settle_state to app_api;
