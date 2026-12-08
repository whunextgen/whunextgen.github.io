-- 课题的钱（课题与研究单元布局整理第 4 步，12-08 定）：课题管钱（元），研究单元管迭代（币）。预算行只在课题上。
--   一、支出申请记两头：钱从课题哪条预算行出（必填，照旧），哪个研究单元在用（选填）。
--       原来不指明研究单元时，本人只在一个研究单元名单里就自动记到那个研究单元名下，在多个研究单元名单里的必须指明。
--       现在不指明就是课题自身的开销，记在课题名下，由课题负责人确认；指明了研究单元的照旧（须属于该课题、已成立、本人在名单里）。
--       谁能提交课题自身的开销：课题名单里的人、该课题下任一已成立研究单元名单里的人、财务岗（与 can_use_project 一致）。
--       只改支出申请（submit_project_request）和备用金（save_petty_cash）；资源申领（接口额度、设备申领）不动，照旧用 request_owner。
--       2026 年只挂经费卡、没有课题的支出不动，不往课题上补；课题执行从 2027 年度起算。本迁移不改任何已有数据。
--   二、课题页「执行按研究单元分列」：api.topic_unit_exec，每个研究单元一行、课题自身一行（unit_id 为空）。
--       口径与课题的预算执行（api.line_exec，即 v_line / v_line_use）完全一致：支出申请（待确认、已承诺、学校审核中、退回、已入账）
--       加上兑成名义币的预算（兑换即记为已入账，算在兑给的那个研究单元名下）。所以按年度、课题加总，used、actual 与课题各预算行的合计相等。
--       只给合计，不列逐笔；可见性与 api.line_exec 相同（can_see_project 课题）。逐笔仍在 api.request，规则不变。
--   三、设备：用课题的元买，记在课题的资产上，注明哪个研究单元在用（resource_stock.unit_id，可空，只能是该课题下的研究单元）。
--       入库时支出申请记在研究单元名下的，设备记到课题上、在用单元默认填那个研究单元；课题负责人（及副手）、财务岗可改。
--       设备不进研究单元的池子。申领设备时，注明了在用研究单元的，该单元名单里的人优先；没注明的，课题名单里的人优先。

-- ---------- 一、支出申请：研究单元选填 ----------
create function expense_owner(p_topic uuid, p_unit uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare t project;
begin
  if p_unit is not null and p_unit <> p_topic then return request_owner(p_topic, p_unit); end if;   -- 指明了研究单元：照旧核对
  select * into t from project where id = p_topic;
  if not found then raise exception '预算行所在的课题不存在'; end if;
  if t.kind = 'public' then return request_owner(p_topic, null); end if;                             -- 公共课题没有研究单元，照旧
  if not can_use_project(p_topic) then
    raise exception '拦截：本人不在该课题及其研究单元的成员名单内，请研究单元负责人先将本人加入名单';
  end if;
  return p_topic;                                                                                    -- 课题自身的开销
end $$;

do $$
declare d text; a text; b text;
begin
  d := pg_get_functiondef('public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)'::regprocedure);
  a := 'tgt := request_owner(pj.id, p_unit);'; b := 'tgt := expense_owner(pj.id, p_unit);';
  if position(a in d) = 0 then raise exception '未找到要改写的语句：%', a; end if;
  execute replace(d, a, b);
  d := pg_get_functiondef('public.save_petty_cash(uuid, numeric, text, uuid, uuid)'::regprocedure);
  a := 'tgt := request_owner(l.project_id, p_unit);'; b := 'tgt := expense_owner(l.project_id, p_unit);';
  if position(a in d) = 0 then raise exception '未找到要改写的语句：%', a; end if;
  execute replace(d, a, b);
end $$;

-- ---------- 二、执行按研究单元分列 ----------
create view api.topic_unit_exec as
with x as (
  select l.year, coalesce(case when lp.layer = 'paper' then lp.parent_id end, l.project_id) as topic_id,
         coalesce(r.project_id, l.project_id) as owner_id,
         case when r.status = 'posted' then coalesce(v.amount, r.amount) else r.amount end as amt,
         r.status = 'posted' as posted, r.status = 'pending' as pending, false as coin
  from expense_request r join v_line l on l.id = r.budget_line_id join project lp on lp.id = l.project_id
       left join voucher v on v.request_id = r.id
  where r.status in ('pending', 'committed', 'at_school', 'returned', 'posted')
  union all
  select l.year, coalesce(case when lp.layer = 'paper' then lp.parent_id end, l.project_id), x.unit_id, x.amount, true, false, true
  from budget_coin_exchange x join v_line l on l.id = x.line_id join project lp on lp.id = l.project_id
), g as (
  select year, topic_id, nullif(owner_id, topic_id) as unit_id,
         (count(*) filter (where not coin))::int as n,
         coalesce(sum(amt), 0) as used,
         coalesce(sum(amt) filter (where posted), 0) as actual,
         coalesce(sum(amt) filter (where not posted), 0) as committed,
         coalesce(sum(amt) filter (where pending), 0) as pending,
         coalesce(sum(amt) filter (where coin), 0) as coin
  from x
  where app_role() is not null and can_see_project(topic_id)
  group by 1, 2, 3
)
select g.year, g.topic_id, g.unit_id, u.code as unit_code, u.name as unit_name, g.n, g.used, g.actual, g.committed, g.pending, g.coin
from g left join project u on u.id = g.unit_id;
grant select on api.topic_unit_exec to app_api;
comment on view api.topic_unit_exec is '课题预算执行按研究单元分列：unit_id 为空的是课题自身。used 已用（含在途），actual 已入账（含兑成名义币的），committed 未入账（含待确认），pending 其中待确认，coin 其中兑成名义币，n 支出申请笔数。按年度、课题加总与 line_exec 一致。';

-- ---------- 三、设备：在用的研究单元 ----------
alter table resource_stock add column unit_id uuid references project;
create index on resource_stock (unit_id) where unit_id is not null;

-- 入库：设备的支出申请记在研究单元名下的，设备记到课题（预算行所在）上，在用单元默认填那个研究单元。接口额度的入库照旧
create or replace function trg_stock_project() returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid; topic uuid;
begin
  select r.project_id, r.budget_line_id into pid, new.budget_line_id from expense_request r where r.id = new.expense_request_id;
  new.project_id := pid;
  if pid is not null and (select kind from resource where id = new.resource_id) = 'asset' then
    select coalesce(case when p.layer = 'paper' then p.parent_id end, b.project_id) into topic
    from project p left join project_budget_line l on l.id = new.budget_line_id left join project_budget b on b.id = l.budget_id
    where p.id = pid;
    if topic is not null and topic <> pid then
      new.project_id := topic;
      new.unit_id := coalesce(new.unit_id, pid);
    end if;
  end if;
  return new;
end $$;

-- 在用的研究单元只能是该课题下的研究单元
create function trg_stock_unit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.unit_id is not null and not exists (select 1 from project p where p.id = new.unit_id and p.layer = 'paper' and p.parent_id = new.project_id) then
    raise exception '在用的研究单元须是该设备所属课题下的研究单元';
  end if;
  return new;
end $$;
create trigger stock_unit before insert or update of unit_id, project_id on resource_stock for each row execute function trg_stock_unit();

create function set_asset_unit(p_stock uuid, p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare s resource_stock; u project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into s from resource_stock where id = p_stock for update;
  if not found or s.project_id is null or (select kind from resource where id = s.resource_id) <> 'asset' then raise exception '设备不存在，或不是课题出资购置的'; end if;
  if not (has_perm('budget.project', s.project_id) or has_perm('budget.compile')) then
    raise exception '在用的研究单元由课题负责人或财务岗填写' using errcode = '42501';
  end if;
  if p_unit is not null then
    select * into u from project where id = p_unit;
    if not found or u.layer <> 'paper' or u.parent_id is distinct from s.project_id then raise exception '只能选本课题下的研究单元'; end if;
    if u.proposed then raise exception '研究单元「%」还在申请中', u.name; end if;
  end if;
  if s.unit_id is not distinct from p_unit then return; end if;
  update resource_stock set unit_id = p_unit where id = p_stock;
end $$;
select expose('set_asset_unit(uuid, uuid)');

-- 申领设备的优先：注明了在用研究单元的，该研究单元名单里的人优先（与原来设备记在研究单元上时一样）；没注明的，出资课题名单里的人优先
create or replace function asset_priority(p_resource uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from resource_stock s where s.resource_id = p_resource and s.project_id is not null
                 and is_on_project(coalesce(s.unit_id, s.project_id), p_user))
$$;

-- 课题页、研究单元主页的设备：末尾加在用研究单元，和本人能不能改
create or replace view api.project_asset as
select s.id, s.project_id, s.resource_id, r.name as resource_name, r.unit, s.qty, s.unit_price, s.received_on,
       (select purpose from project_budget_line where id = s.budget_line_id) as line_purpose,
       (select string_agg(u.name || case when a.quota is not null and a.quota <> 1 then ' ×' || trim_scale(a.quota) else '' end, '、' order by u.name)
          from resource_allocation a join app_user u on u.id = a.user_id where a.resource_id = s.resource_id and a.returned_on is null) as holders,
       s.unit_id, un.code as unit_code, un.name as unit_name,
       (has_perm('budget.project', s.project_id) or has_perm('budget.compile')) as can_set_unit
from resource_stock s join resource r on r.id = s.resource_id left join project un on un.id = s.unit_id
where r.kind = 'asset' and s.project_id is not null and can_see_project(s.project_id);
