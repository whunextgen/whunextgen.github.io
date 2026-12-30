-- 0788 财务人事会按幻灯展示、经费卡到结清日自动提交结清
--   一、财务人事会：议程的每一行除了文字，另带这一行里已经写出来的几个数（n），会议页拿去画图。
--       只是把原来写在句子里的数单独放一份，不多取别的数；工资那一行不带。看的人不变：仍只有参会人经 api.finmeet 读得到。
--   二、经费卡：到结清日，每天 9 点的定时任务替财务岗生成一份结清申请，进中心负责人的「决定」。确认前钱和状态都不动，正则不自动结清。
--       · 有未结的支出、预算变更、没入账的人员经费，或去处定不了的（到期处理还是旧的「结余上缴」；要结转、但下一张卡没开或不止一张），不提交，卡页写明卡在哪里；办好以后，下一次定时任务再提交。
--       · 一个结清日只提交一次：提交过（不管谁提交的）、结清过，记在 fund_card.settle_sent_for；退回、撤回、改回未结清以后不再自动提交，由财务岗手动提交。改了结清日，重新算。
--       · 等确认时改了结清日或到期处理的，那份申请写的已经不对，自动撤回。
--       · 只管上线这天及以后到期的卡（path_param card_settle_auto_from）；更早到期的由财务岗手动提交。
--   三、结清申请的正文改由一处写：去处和金额按结清时实际记的数写（下达数没分完的部分也算进去），原来只写各科目的结余。
-- 可以重复执行。
-- 指南：已同步（web/src/guide.tsx「财务人事会议」「财务六页」、docs/manual）

create or replace function pg_temp.fn_sub(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    if position(p_pairs[i][2] in d) > 0 then continue; end if;
    if position(p_pairs[i][1] in d) = 0 then raise exception '0788：% 里找不到原文：%', p_fn, p_pairs[i][1]; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

-- ---------- 一、议程里的数 ----------
create or replace function finmeet_req_n(p_status text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('n', count(*), 'sum', coalesce(sum(amount), 0)) from expense_request where status = p_status
$$;
revoke execute on function finmeet_req_n(text) from public;

select pg_temp.fn_sub('finmeet_finance(timestamptz, timestamptz)', array[
  [$x$'key', 'account', 'line'$x$, $x$'key', 'account', 'n', jsonb_build_object('bal', bal, 'in', coalesce(si, 0), 'in_n', ni, 'out', coalesce(se, 0), 'out_n', ne), 'line'$x$],
  [$x$'key', 'petty', 'line'$x$, $x$'key', 'petty', 'n', jsonb_build_object('n', np, 'sum', coalesce(sp, 0)), 'line'$x$],
  [$x$'key', 'pending', 'line'$x$, $x$'key', 'pending', 'n', finmeet_req_n('pending'), 'line'$x$],
  [$x$'key', 'committed', 'line'$x$, $x$'key', 'committed', 'n', finmeet_req_n('committed'), 'line'$x$],
  [$x$'key', 'at_school', 'line'$x$, $x$'key', 'at_school', 'n', finmeet_req_n('at_school'), 'line'$x$],
  [$x$'key', 'returned', 'line'$x$, $x$'key', 'returned', 'n', finmeet_req_n('returned'), 'line'$x$],
  [$x$'key', 'cards', 'line'$x$, $x$'key', 'cards', 'n', jsonb_build_object('n', nc, 'out', coalesce(sc, 0)), 'line'$x$],
  [$x$'key', 'expiry', 'line'$x$, $x$'key', 'expiry', 'n', jsonb_build_object('n', nexp, 'list', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'on', c.cutoff_date, 'left', coalesce(c.school_available, c.school_balance)) order by c.cutoff_date, c.card_no), '[]')
      from fund_card c where c.status = 'active' and c.cutoff_date between d1 and d1 + finmeet_param('finmeet_expiry_days', 30)::int)), 'line'$x$],
  [$x$'key', 'api', 'line'$x$, $x$'key', 'api', 'n', jsonb_build_object('api', coalesce(sa, 0), 'coin', coalesce(sx, 0)), 'line'$x$]]);
select pg_temp.fn_sub('finmeet_finance_more(timestamptz, timestamptz)', array[
  [$x$'key', 'budget_wait', 'line'$x$, $x$'key', 'budget_wait', 'n', jsonb_build_object('shift', a, 'cap', b, 'line', c, 'fixed', d, 'report', e, 'card', f), 'line'$x$],
  [$x$'key', 'resource', 'line'$x$, $x$'key', 'resource', 'n', jsonb_build_object('review', g, 'give', h), 'line'$x$]]);
select pg_temp.fn_sub('finmeet_budget(date)', array[
  [$x$'key', 'budget', 'year', y.year,$x$, $x$'key', 'budget', 'year', y.year, 'n', case when y.stage in ('declare', 'fixed', 'issued') then jsonb_build_object('step', st) || case when y.stage = 'fixed' then jsonb_build_object('done', ni, 'all', ns) else '{}' end end,$x$],
  [$x$'key', 'issue', 'year', y.year,$x$, $x$'key', 'issue', 'year', y.year, 'n', jsonb_build_object('api', case when sapi > 0 then napi end, 'api_all', nq, 'done', nreg, 'all', nreg + nproj),$x$]]);
select pg_temp.fn_sub('finmeet_hr(timestamptz, timestamptz)', array[
  [$x$'key', 'join', 'line'$x$, $x$'key', 'join', 'n', jsonb_build_object('new', nj, 'doing', no, 'login', nl), 'line'$x$],
  [$x$'key', 'exit', 'line'$x$, $x$'key', 'exit', 'n', jsonb_build_object('leaving', ne, 'handover', nh), 'line'$x$],
  [$x$'key', 'labor', 'line'$x$, $x$'key', 'labor', 'n', jsonb_build_object('n', nlb, 'sum', coalesce(slb, 0)), 'line'$x$],
  [$x$'key', 'recruit', 'line'$x$, $x$'key', 'recruit', 'n', jsonb_build_object('slot', nslot, 'invite', ninv, 'failed', nfail, 'interview', nint), 'line'$x$]]);
select pg_temp.fn_sub('finmeet_hr_more(timestamptz, timestamptz)', array[
  [$x$'key', 'hr_approval', 'line'$x$, $x$'key', 'hr_approval', 'n', jsonb_build_object('n', n), 'line'$x$],
  [$x$'key', 'hr_reminder', 'line'$x$, $x$'key', 'hr_reminder', 'n', jsonb_build_object('soon', nr, 'late', no), 'line'$x$],
  [$x$'key', 'review', 'line'$x$, $x$'key', 'review', 'n', jsonb_build_object('term', t1, 'level', s1, 'join', m1), 'line'$x$],
  [$x$'key', 'parallel', 'line'$x$, $x$'key', 'parallel', 'n', jsonb_build_object('n', n), 'line'$x$]]);

-- ---------- 二、到结清日自动提交 ----------
insert into path_param (key, value) values ('card_settle_auto_from', to_jsonb(app_today())) on conflict (key) do nothing;
alter table fund_card add column if not exists settle_sent_for date;
comment on column fund_card.settle_sent_for is '已经提交过结清（或结清过）的那个结清日；和 settle_date 相同的，定时任务不再自动提交';
-- 上线前提交过的（等着的、退回的、撤回的）和结清过又改回的，不再自动提交
update fund_card c set settle_sent_for = c.settle_date where c.settle_sent_for is null and c.settle_date is not null
  and (c.status = 'settled' or exists (select 1 from center_decision d where d.kind = 'card_settle' and d.ref_id = c.id));

create or replace function trg_card_settle_sent() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.settle_date is distinct from old.settle_date then new.settle_sent_for := null; end if;
  if new.status = 'settled' then new.settle_sent_for := new.settle_date; end if;
  if new.status = 'active' and (new.settle_date, new.end_rule) is distinct from (old.settle_date, old.end_rule) then
    if center_close('card_settle', new.id, null, 'withdrawn', '改了结清日或到期处理，这份申请作废') > 0 then new.settle_sent_for := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists card_settle_sent on fund_card;
create trigger card_settle_sent before update of settle_date, end_rule, status on fund_card for each row execute function trg_card_settle_sent();

create or replace function trg_decision_settle_sent() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update fund_card set settle_sent_for = settle_date where id = new.ref_id;
  return null;
end $$;
drop trigger if exists card_settle_sent on center_decision;
create trigger card_settle_sent after insert on center_decision for each row when (new.kind = 'card_settle') execute function trg_decision_settle_sent();

-- 现在结清的话，结余多少：和结清时记进回收数、结转数的算法一样（trg_card_settled）
create or replace function card_settle_rest(p_card uuid) returns numeric language sql stable security definer set search_path = public as $$
  select case when c.granted is not null then greatest(c.granted + c.carried_in - (select coalesce(sum(actual), 0) from v_cell where card_id = c.id), 0)
              else (select coalesce(sum(greatest(cur - actual, 0)), 0) from v_cell where card_id = c.id) end
  from fund_card c where c.id = p_card
$$;
-- 去处定不了的原因；没有的返回 null
create or replace function card_settle_nowhere(p_card uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare c fund_card; n int;
begin
  select * into c from fund_card where id = p_card;
  if c.end_rule not in ('recall', 'carry') then return '到期处理还是停用的「结余上缴」，先改成到期回收或结转'; end if;
  if c.end_rule = 'recall' or carry_target(c) is not null or card_settle_rest(p_card) <= 0 then return null; end if;
  select count(*) into n from fund_card where project_id = c.project_id and year > c.year;
  return case when n = 0 then '结余要结转，下一年的经费卡还没开，先开卡' else '结余要结转，定不下转到哪张卡，请核对该项目以后年度的经费卡' end;
end $$;
create or replace function card_settle_body(p_card uuid, p_note text) returns text language plpgsql stable security definer set search_path = public as $$
declare c fund_card; x fund_card; b numeric; a numeric; r numeric := card_settle_rest(p_card); f text := 'FM999,999,999,990.00';
begin
  select * into c from fund_card where id = p_card;
  select coalesce(sum(cur), 0), coalesce(sum(actual), 0) into b, a from v_cell where card_id = p_card;
  if c.granted is not null then b := c.granted + c.carried_in; end if;
  if c.end_rule = 'carry' then select * into x from fund_card where id = carry_target(c); end if;
  return format(E'经费卡：%s（%s）\n结清日：%s\n预算：%s 元\n决算：%s 元\n在途：无\n结余：%s 元，%s%s\n\n同意即结清：各科目的预算、决算和结余固定，这张卡不能再支出。',
    c.name, c.card_no, c.settle_date, to_char(b, f), to_char(a, f), to_char(r, f),
    case when c.end_rule <> 'carry' then '记为回收数' when x.id is null then '结转到该项目下一年的经费卡' else format('结转到 %s 年的「%s」（%s）', x.year, x.name, x.card_no) end, coalesce(E'\n说明：' || p_note, ''));
end $$;
revoke execute on function trg_card_settle_sent(), trg_decision_settle_sent(), card_settle_rest(uuid), card_settle_body(uuid, text) from public;
select expose('card_settle_nowhere(uuid)');

create or replace function submit_card_settle(p_card uuid, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare c fund_card; miss text[]; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('card.manage');
  c := lock_card(p_card);
  if length(nt) > 400 then raise exception '说明不超过 400 字'; end if;
  if exists (select 1 from center_decision where kind = 'card_settle' and ref_id = p_card and status = 'open') then raise exception '% 已提交结清，等中心负责人确认', c.card_no; end if;
  miss := card_settle_missing(p_card);
  if cardinality(miss) > 0 then raise exception '还不能提交结清：%', array_to_string(miss, '；'); end if;
  return center_submit('card_settle', p_card, null, format('结清经费卡：%s', left(c.name, 60)), card_settle_body(p_card, nt), app_uid());
end $$;

-- 每天一次。已经自动提交、还在等的，数变了就更新正文，不另发通知
create or replace function card_settle_tick() returns int language plpgsql security definer set search_path = public as $$
declare c record; k int := 0; b text; since date := coalesce((select (value #>> '{}')::date from path_param where key = 'card_settle_auto_from'), 'infinity');
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for c in select f.id, f.name, d.id as waiting, d.body from fund_card f
           left join center_decision d on d.kind = 'card_settle' and d.ref_id = f.id and d.status = 'open'
           where f.status = 'active' and f.settle_date between since and app_today()
             and case when d.id is null then f.settle_sent_for is distinct from f.settle_date else d.proposer_id is null end
           order by f.settle_date, f.card_no for update of f loop
    continue when cardinality(card_settle_missing(c.id)) > 0 or card_settle_nowhere(c.id) is not null;
    b := card_settle_body(c.id, '到结清日，由正则自动提交');
    continue when c.body = b;
    perform center_submit('card_settle', c.id, null, format('结清经费卡：%s', left(c.name, 60)), b, null);
    if c.waiting is null then k := k + 1; end if;
  end loop;
  return k;
end $$;
revoke execute on function card_settle_tick() from public;
select pg_temp.fn_sub('cron_sql_steps()', array[[$x$'finance_tick', $x$, $x$'finance_tick', 'card_settle_tick', $x$]]);
insert into cron_slot (name, bj_hour) values ('card_settle_tick', 9) on conflict (name) do nothing;

-- 页面读的：末尾加三列。nowhere 去处定不了的原因；auto 正则替不替这张卡提交（sent 提交过了、before 上线前到期的，都要手动）；by_system 等着的这份是不是正则提交的
create or replace view api.card_settle_state as
 select c.id as card_id, card_settle_missing(c.id) as missing, d.id as decision_id, d.created_at as submitted_at, u.name as submitted_by_name,
    (select r.note from center_decision r where r.kind = 'card_settle' and r.ref_id = c.id and r.status = 'returned'
       and r.seq = (select max(z.seq) from center_decision z where z.kind = 'card_settle' and z.ref_id = c.id)) as returned_note,
    card_settle_nowhere(c.id) as nowhere,
    case when c.settle_date is null then null when c.settle_sent_for = c.settle_date then 'sent'
         when c.settle_date < coalesce((select (value #>> '{}')::date from path_param where key = 'card_settle_auto_from'), 'infinity') then 'before' else 'auto' end as auto,
    d.id is not null and d.proposer_id is null as by_system
  from fund_card c left join center_decision d on d.kind = 'card_settle' and d.ref_id = c.id and d.status = 'open' left join app_user u on u.id = d.proposer_id
  where c.status = 'active' and (has_perm('card.manage') or has_perm('card.settle'));
grant select on api.card_settle_state to app_api;
