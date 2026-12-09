-- 0313 设备行的资源计划，到货记成课题的资产（年度预算推行第 4 步，12-09 定）
--   设备行照样逐行放到项目·科目上（第 04 步），另外写明买什么、几件：资源计划。到货后记在课题的资产上，注明哪个研究单元在用。
--   一、budget_category.asset：这一类别的行是设备（买回来记资产）。迁移把编号 EQUIP 或名称「设备」的类别标上。
--   二、budget_line_item：一条设备行可以有几项计划。每项或选资源目录里已有的资源，或写名称、规格描述一个新的；数量、单价、
--       预计在用的研究单元（只能是该课题下的研究单元，空着即课题自身用）、备注、排序。
--       原来的 project_budget_line.resource_id / plan_qty 保留不动（资源申领还在用）；设备行上填过的，迁移成一项计划（生产上没有，照样处理）。
--   三、谁能改：课题负责人（研究单元上的行，连同上级课题负责人；与 submit_line_adjust 同一批人）、财务岗（budget.compile）、
--       资源管理岗（resource.manage）。年度决算前都能改，已到货的项不能改、不能删。save_line_items 整行替换还没到货的项；
--       合计（数量 × 单价）超过这一行的核定数（没核定的看申请数、申报数）只提示，不挡。
--   四、equipment_plan_ok(line)：设备行填了资源计划才算好，非设备行一律算好。第 04 步核算表据此显示「资源计划未填」；
--       现在哪里都不拿它挡（核算完成挡不挡待中心负责人定，要挡只在 can_issue / issue_topic 里加一句）。
--   五、支出：设备行的支出申请必须选一项资源计划（expense_request.line_item_id）；非设备行不能选。金额校验不变。
--       submit_project_request 末尾加参数 p_item（可空），原来的八个参数照旧；改挂预算行时，资源计划不属于新行的清掉。
--   六、到货：receive_line_item（资源管理岗）按这一项已批准的支出申请登记到货：写 resource_stock（来源 budget，课题、预算行、
--       在用研究单元默认取计划上的，可改），没选资源的按名称找资源目录、找不到就新建一个资产；这一项随即「已到货」，不能再改。
--       原来的入库 stock_in 对应的支出申请选了资源计划的，同样记上这一项、算到货。
--   七、api.line_item：资源计划（看得到课题就看得到）；api.topic_asset：课题的资产（课题、在用研究单元、资源名称规格、数量、单价、
--       验收日、预算行用途、供应商）；api.budget_category、api.line_pick 末尾加 asset；api.resource_stock 末尾加在用研究单元和资源计划。

-- ---------- 一、设备类别 ----------
alter table budget_category add column asset boolean not null default false;
update budget_category set asset = true where code = 'EQUIP' or name = '设备';
create or replace view api.budget_category as
  select id, code, name, labor, sort, active, coin, asset
  from budget_category where app_role() is not null and (active or has_perm('budget.setup'));
comment on column budget_category.asset is '设备：这一类别的预算行要写资源计划，支出申请须选计划里的一项，到货记成课题的资产';

create function line_is_asset(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from project_budget_line l join budget_category c on c.id = l.category_id where l.id = p_line and c.asset)
$$;
-- 行所在的课题：研究单元上的行算到上级课题
create function line_topic(p_line uuid) returns uuid language sql stable security definer set search_path = public as $$
  select case when p.layer = 'paper' then p.parent_id else p.id end
  from project_budget_line l join project_budget b on b.id = l.budget_id join project p on p.id = b.project_id where l.id = p_line
$$;

-- ---------- 二、资源计划 ----------
create table budget_line_item (
  id           uuid primary key default gen_random_uuid(),
  line_id      uuid not null references project_budget_line on delete cascade,
  resource_id  uuid references resource,
  name         text not null check (length(btrim(name)) between 1 and 60),
  spec         text check (spec is null or length(spec) <= 120),
  qty          numeric(14,2) not null check (qty > 0),
  unit_price   numeric(14,2) not null default 0 check (unit_price >= 0),
  unit_id      uuid references project,          -- 预计在用的研究单元，空着即课题自身
  note         text check (note is null or length(note) <= 200),
  sort         int not null default 0,
  received_qty numeric(14,2),
  received_at  timestamptz,
  received_by  uuid references app_user,
  created_by   uuid references app_user,
  created_at   timestamptz not null default now()
);
create index on budget_line_item (line_id, sort);
create index on budget_line_item (resource_id) where resource_id is not null;
select seal('budget_line_item');
create trigger audit after insert or update or delete on budget_line_item for each row execute function trg_audit();
comment on table budget_line_item is '设备行的资源计划：买什么、几件、单价、预计哪个研究单元用；received_at 不空即已到货，不能再改';

-- 预计在用的研究单元须是该课题下的研究单元
create function trg_line_item_unit() returns trigger language plpgsql security definer set search_path = public as $$
declare topic uuid := line_topic(new.line_id); u project;
begin
  if new.unit_id is not null then
    select * into u from project where id = new.unit_id;
    if not found or u.layer <> 'paper' or u.parent_id is distinct from topic then raise exception '预计在用的研究单元须是该课题下的研究单元'; end if;
  end if;
  return new;
end $$;
create trigger line_item_unit before insert or update of unit_id, line_id on budget_line_item for each row execute function trg_line_item_unit();

-- 原来设备行上的 resource_id / plan_qty：迁移成一项计划（可重复执行）
insert into budget_line_item (line_id, resource_id, name, spec, qty, unit_price, sort)
select l.id, r.id, left(r.name, 60), left(r.spec, 120), l.plan_qty, coalesce(r.unit_price, 0), 1
from project_budget_line l join budget_category c on c.id = l.category_id join resource r on r.id = l.resource_id
where c.asset and l.plan_qty > 0 and not exists (select 1 from budget_line_item i where i.line_id = l.id);

-- 谁能改资源计划：课题负责人（含上级课题负责人）、财务岗、资源管理岗
create function line_item_editor(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_uid() is not null and (line_adjuster(p_line, app_uid()) or has_perm('budget.compile') or has_perm('resource.manage'))
$$;

-- 资源计划合计与这一行的核定数（没核定的看申请数、申报数）
create function line_cap(p_line uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(fixed, applied, q1 + q2 + q3 + q4) from project_budget_line where id = p_line
$$;
create function line_plan_total(p_line uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty * unit_price), 0) from budget_line_item where line_id = p_line
$$;

-- 设备行填了资源计划才算好；非设备行一律算好。现在只用来显示，哪里都不挡
create function equipment_plan_ok(p_line uuid) returns boolean language sql stable security definer set search_path = public as $$
  select not line_is_asset(p_line) or exists (select 1 from budget_line_item where line_id = p_line)
$$;

-- 整行替换还没到货的项。p_items：[{id?, resource_id?, name, spec?, qty, unit_price, unit_id?, note?}]，按数组顺序排序。
-- 带 id 的改原来那一项，不带的新增；原来没到货、这次没列出的删掉。返回合计、核定数、是否超出（超出只提示）
create function save_line_items(p_line uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare yr int; st text; it jsonb; k int := 0; iid uuid; keep uuid[] := '{}'; r resource; nm text; sp text; nt text; qy numeric; pr numeric; un uuid; res uuid;
  old budget_line_item; total numeric; cap numeric;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select b.year into yr from project_budget_line l join project_budget b on b.id = l.budget_id where l.id = p_line for update of l;
  if not found then raise exception '该预算行不存在'; end if;
  if not line_is_asset(p_line) then raise exception '只有设备行要填资源计划'; end if;
  if not line_item_editor(p_line) then raise exception '资源计划由课题负责人、财务岗或资源管理岗填写' using errcode = '42501'; end if;
  select stage into st from budget_year where year = yr;
  if st = 'closed' then raise exception '% 年度已决算，资源计划不能再改', yr; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception '资源计划要是一个列表'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    k := k + 1;
    iid := nullif(it->>'id', '')::uuid;
    res := nullif(it->>'resource_id', '')::uuid;
    nm := nullif(btrim(coalesce(it->>'name', '')), '');
    sp := nullif(btrim(coalesce(it->>'spec', '')), '');
    nt := nullif(btrim(coalesce(it->>'note', '')), '');
    un := nullif(it->>'unit_id', '')::uuid;
    if res is not null then
      select * into r from resource where id = res;
      if not found or r.kind <> 'asset' then raise exception '第 % 项：所选资源不存在或不是资产', k; end if;
      nm := coalesce(nm, r.name); sp := coalesce(sp, r.spec);
    end if;
    if nm is null then raise exception '第 % 项：选一个已有资源，或写上名称', k; end if;
    if length(nm) > 60 or length(sp) > 120 or length(nt) > 200 then raise exception '第 % 项：名称不超过 60 个字，规格不超过 120 个字，备注不超过 200 个字', k; end if;
    begin qy := (it->>'qty')::numeric; pr := coalesce(nullif(it->>'unit_price', '')::numeric, 0);
    exception when others then raise exception '第 % 项：数量、单价要填数字', k; end;
    if qy is null or qy <= 0 or qy <> trunc(qy) then raise exception '第 % 项：数量要填大于 0 的整数', k; end if;
    if pr < 0 then raise exception '第 % 项：单价不能小于 0', k; end if;
    if iid is not null then
      select * into old from budget_line_item where id = iid and line_id = p_line for update;
      if not found then raise exception '第 % 项不在这一行的资源计划里', k; end if;
      if old.received_at is not null then raise exception '「%」已到货，不能再改', old.name; end if;
      update budget_line_item set resource_id = res, name = nm, spec = sp, qty = qy, unit_price = pr, unit_id = un, note = nt, sort = k where id = iid;
    else
      insert into budget_line_item (line_id, resource_id, name, spec, qty, unit_price, unit_id, note, sort, created_by)
      values (p_line, res, nm, sp, qy, pr, un, nt, k, app_uid()) returning id into iid;
    end if;
    keep := keep || iid;
  end loop;
  for old in select * from budget_line_item where line_id = p_line and received_at is null and not (id = any (keep)) loop
    if exists (select 1 from expense_request where line_item_id = old.id and status not in ('rejected','released')) then
      raise exception '「%」已有支出申请，不能删掉', old.name;
    end if;
    update expense_request set line_item_id = null where line_item_id = old.id;
    delete from budget_line_item where id = old.id;
  end loop;
  total := line_plan_total(p_line); cap := line_cap(p_line);
  return jsonb_build_object('total', total, 'cap', cap, 'over', total > coalesce(cap, 0));
end $$;
select expose('save_line_items(uuid, jsonb)');

-- ---------- 五、支出申请：设备行须选一项资源计划 ----------
alter table expense_request add column line_item_id uuid references budget_line_item;
create index on expense_request (line_item_id) where line_item_id is not null;

-- 改挂预算行时，资源计划不属于新行的清掉
create function trg_request_item() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.line_item_id is not null and new.budget_line_id is distinct from (select line_id from budget_line_item where id = new.line_item_id) then
    if tg_op = 'UPDATE' and new.line_item_id is not distinct from old.line_item_id then new.line_item_id := null;   -- 改挂了预算行
    else raise exception '所选资源计划不属于这一预算行';
    end if;
  end if;
  return new;
end $$;
create trigger request_item before insert or update of line_item_id, budget_line_id on expense_request for each row execute function trg_request_item();

do $mig$
declare d text := pg_get_functiondef('public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)'::regprocedure); o text;
begin
  o := d;
  d := replace(d, 'p_unit uuid DEFAULT NULL::uuid)', 'p_unit uuid DEFAULT NULL::uuid, p_item uuid DEFAULT NULL::uuid)');
  d := replace(d, $a$  tgt := expense_owner(pj.id, p_unit);$a$, $a$  tgt := expense_owner(pj.id, p_unit);
  if line_is_asset(p_line) then
    if p_item is null then raise exception '拦截：设备行的支出申请要选资源计划里的一项（买的是哪一项）。资源计划还没有的，请课题负责人先在课题页填上'; end if;
    if not exists (select 1 from budget_line_item where id = p_item and line_id = p_line) then raise exception '拦截：所选资源计划不属于这一预算行'; end if;
  elsif p_item is not null then
    raise exception '只有设备行的支出申请要选资源计划';
  end if;$a$);
  d := replace(d, 'update expense_request set project_id = tgt, budget_line_id = p_line where id = rid;',
                  'update expense_request set project_id = tgt, budget_line_id = p_line, line_item_id = p_item where id = rid;');
  if d = o or (length(d) - length(o)) < 300 then raise exception '0313: submit_project_request 没改上'; end if;
  execute d;
end $mig$;
drop function submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid);
select expose('submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid)');

-- 支出申请的选项：设备行标出来，带上这一行的资源计划
create or replace view api.line_pick as
 SELECT l.id, l.project_id, p.code AS project_code, p.name AS project_name, l.category_id, c.name AS category_name, l.purpose,
    c.asset,
    (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'spec', i.spec, 'qty', i.qty, 'received', i.received_at is not null) order by i.sort, i.created_at), '[]')
       from budget_line_item i where i.line_id = l.id) as items
   FROM v_line l
     JOIN project p ON p.id = l.project_id
     JOIN budget_category c ON c.id = l.category_id
     JOIN budget_year y ON y.year = l.year
  WHERE app_role() IS NOT NULL AND p.active AND line_live(l.id) AND COALESCE(l.fixed, 0::numeric) > 0::numeric AND can_use_project(p.id);

-- ---------- 六、到货 ----------
alter table resource_stock drop constraint resource_stock_source_check;
alter table resource_stock add constraint resource_stock_source_check check (source in ('purchase','opening','budget'));
alter table resource_stock add column line_item_id uuid references budget_line_item;
create index on resource_stock (line_item_id) where line_item_id is not null;

-- 入库对应的支出申请选了资源计划的，记上这一项（stock_in 也一样）；入库后这一项算到货
do $mig$
declare d text := pg_get_functiondef('public.trg_stock_project()'::regprocedure); o text;
begin
  o := d;
  d := replace(d, 'select r.project_id, r.budget_line_id into pid, new.budget_line_id from expense_request r where r.id = new.expense_request_id;',
    'select r.project_id, r.budget_line_id, coalesce(new.line_item_id, r.line_item_id) into pid, new.budget_line_id, new.line_item_id from expense_request r where r.id = new.expense_request_id;');
  if d = o then raise exception '0313: trg_stock_project 没改上'; end if;
  execute d;
end $mig$;

create function trg_stock_item() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.line_item_id is not null then
    update budget_line_item set received_qty = coalesce(received_qty, 0) + new.qty, received_at = coalesce(received_at, now()),
           received_by = coalesce(received_by, app_uid()), resource_id = coalesce(resource_id, new.resource_id)
    where id = new.line_item_id;
  end if;
  return new;
end $$;
create trigger stock_item after insert on resource_stock for each row execute function trg_stock_item();

-- 登记到货：按这一项已批准的支出申请（不指定就取最近批准的一笔）。没选资源的按名称找资源目录里的资产，找不到就新建。
-- 在用研究单元不填就取计划上的；到货后课题负责人、财务岗仍可在资产上改（set_asset_unit）
create function receive_line_item(p_item uuid, p_qty numeric default null, p_unit_price numeric default null, p_supplier text default null,
                                  p_on date default null, p_resource uuid default null, p_unit uuid default null, p_request uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare i budget_line_item; rq expense_request; r resource; qy numeric; pr numeric; sp text := nullif(btrim(coalesce(p_supplier, '')), ''); sid uuid;
begin
  perform need_role('finance','director');
  select * into i from budget_line_item where id = p_item for update;
  if not found then raise exception '资源计划里没有这一项'; end if;
  if i.received_at is not null then raise exception '「%」已登记到货', i.name; end if;
  if p_request is not null then
    select * into rq from expense_request where id = p_request and line_item_id = p_item and status in ('committed','at_school','posted');
    if not found then raise exception '所选支出申请不是买这一项的，或者还没有批准'; end if;
  else
    select * into rq from expense_request where line_item_id = p_item and status in ('committed','at_school','posted') order by created_at desc limit 1;
    if not found then raise exception '「%」还没有批准的支出申请：采购先提支出申请、选这一项资源计划，批准后再登记到货', i.name; end if;
  end if;
  qy := coalesce(p_qty, i.qty); pr := coalesce(p_unit_price, i.unit_price);
  if qy <= 0 or qy <> trunc(qy) then raise exception '到货数量要填大于 0 的整数'; end if;
  if pr < 0 then raise exception '单价不能小于 0'; end if;
  if length(sp) > 60 then raise exception '供应商不超过 60 个字'; end if;
  if coalesce(p_resource, i.resource_id) is not null then
    select * into r from resource where id = coalesce(p_resource, i.resource_id) for update;
    if not found or r.kind <> 'asset' then raise exception '所选资源不存在或不是资产'; end if;
  else
    select * into r from resource where kind = 'asset' and name = i.name for update;
    if not found then
      insert into resource (kind, name, spec, unit_price, total, unit) values ('asset', i.name, i.spec, pr, 0, null) returning * into r;
    end if;
  end if;
  insert into resource_stock (resource_id, qty, unit_price, supplier, expense_request_id, received_on, created_by, source, unit_id, line_item_id)
  values (r.id, qy, pr, sp, rq.id, coalesce(p_on, app_today()), app_uid(), 'budget', coalesce(p_unit, i.unit_id), p_item) returning id into sid;
  update resource set total = coalesce(total, 0) + qy, unit_price = pr where id = r.id;
  update budget_line_item set resource_id = r.id where id = p_item;
  return sid;
end $$;
select expose('receive_line_item(uuid, numeric, numeric, text, date, uuid, uuid, uuid)');
insert into rbac_fn (fn, sig, perm) values ('receive_line_item', '*', 'resource.manage') on conflict do nothing;

-- ---------- 七、视图 ----------
create view api.line_item as
select i.id, i.line_id, b.year, b.project_id as line_project_id, line_topic(i.line_id) as topic_id, l.purpose as line_purpose,
       i.sort, i.resource_id, r.name as resource_name, i.name, i.spec, i.qty, i.unit_price, i.qty * i.unit_price as amount,
       i.unit_id, un.code as unit_code, un.name as unit_name, i.note,
       i.received_qty, i.received_at, case when i.received_at is not null then 'received' else 'plan' end as status,
       (i.received_at is null and line_item_editor(i.line_id) and coalesce((select stage from budget_year where year = b.year), '') <> 'closed') as can_edit
from budget_line_item i join project_budget_line l on l.id = i.line_id join project_budget b on b.id = l.budget_id
left join resource r on r.id = i.resource_id left join project un on un.id = i.unit_id
where can_see_project(b.project_id);
grant select on api.line_item to app_api;
comment on view api.line_item is '设备行的资源计划：每项买什么、几件、单价、合计、预计在用的研究单元；status 为 plan（计划）或 received（已到货）；can_edit 本人能不能改';

create view api.topic_asset as
select s.id, s.project_id as topic_id, s.project_id, t.code as topic_code, t.name as topic_name, s.unit_id, un.code as unit_code, un.name as unit_name,
       s.resource_id, r.name as resource_name, r.spec, r.unit, s.qty, s.unit_price, s.received_on,
       s.budget_line_id, (select purpose from project_budget_line where id = s.budget_line_id) as line_purpose, s.supplier,
       s.line_item_id, (select b.year from project_budget_line l join project_budget b on b.id = l.budget_id where l.id = s.budget_line_id) as year,
       (select string_agg(u.name || case when a.quota is not null and a.quota <> 1 then ' ×' || trim_scale(a.quota) else '' end, '、' order by u.name)
          from resource_allocation a join app_user u on u.id = a.user_id where a.resource_id = s.resource_id and a.returned_on is null) as holders,
       (has_perm('budget.project', s.project_id) or has_perm('budget.compile')) as can_set_unit
from resource_stock s join resource r on r.id = s.resource_id join project t on t.id = s.project_id left join project un on un.id = s.unit_id
where r.kind = 'asset' and (can_see_project(s.project_id) or (s.unit_id is not null and can_see_project(s.unit_id)));
grant select on api.topic_asset to app_api;
comment on view api.topic_asset is '课题的资产：课题出资购置、已到货的设备，在用的研究单元（空着即课题自身），资源名称规格、数量、单价、验收日、预算行用途、供应商';

-- 资源管理页的入库记录：末尾加在用的研究单元和资源计划
create or replace view api.resource_stock as
 SELECT s.id, s.resource_id, r.kind, r.name AS resource_name, r.unit, s.qty, s.unit_price, s.supplier, s.note, s.received_on, s.expense_request_id,
    ( SELECT app_user.name FROM app_user WHERE app_user.id = s.created_by) AS created_by_name,
    s.project_id,
    ( SELECT project.name FROM project WHERE project.id = s.project_id) AS project_name,
    ( SELECT project_budget_line.purpose FROM project_budget_line WHERE project_budget_line.id = s.budget_line_id) AS line_purpose,
    s.source,
    s.unit_id,
    ( SELECT project.code FROM project WHERE project.id = s.unit_id) AS unit_code,
    ( SELECT project.name FROM project WHERE project.id = s.unit_id) AS unit_name,
    s.line_item_id
   FROM resource_stock s
     JOIN resource r ON r.id = s.resource_id
  WHERE has_perm('read.resource'::text);
