-- 0759 多人同时改财务的同一项：后保存的不再悄悄盖掉先保存的（办法同人员 0751）
--   一、finance_edit：改项目、经费卡、预算、工资、库等的一项，只传改了的几格，没传的按库里现在的留着；
--      同一格在打开以后被别人改过的，整单不保存，写明现在是什么。核对完仍调原来的保存函数，金额、额度、状态、权限的规矩都在那里，一条不变
--   二、place_edit：第 04 步核算表，一行（一个季度）的放法是一整份；打开以后被别人放过的行不保存。预算行和 API 充值行一次存完，有一样不成都不存
--   原来的 save_fund_project、save_card、place_lines 等照旧能用（不带改之前的值，就不核对）
-- 可重跑，不改动现有数据
-- 指南：已同步（web/src/guide.tsx「财务六页」：两个人同时改同一项）

-- 比较用：数按数比（100 和 100.00 一样），几样一组的不分先后，其余去掉首尾空格
create or replace function finance_key(p_kind text, p_v text, p_label text default '') returns text language plpgsql immutable set search_path = public as $$
declare v text := coalesce(btrim(p_v), '');
begin
  if v = '' then return ''; end if;
  if p_kind = 'n' then return trim_scale(round(v::numeric, 8))::text; end if;
  if p_kind = 'set' then return coalesce((select string_agg(x, ',' order by x) from (select distinct x from jsonb_array_elements_text(v::jsonb) x) s), ''); end if;
  if p_kind = 'limits' then return coalesce((select string_agg((x ->> 'category_id') || '=' || trim_scale(round((x ->> 'ratio')::numeric, 8)), ',' order by x ->> 'category_id') from jsonb_array_elements(v::jsonb) x), ''); end if;
  if p_kind = 'items' then
    return coalesce((select string_agg(concat_ws('|', x ->> 'id', coalesce(x ->> 'resource_id', ''), btrim(coalesce(x ->> 'name', '')), btrim(coalesce(x ->> 'spec', '')), finance_key('n', x ->> 'qty'),
      coalesce(nullif(finance_key('n', x ->> 'unit_price'), ''), '0'), coalesce(x ->> 'unit_id', ''), btrim(coalesce(x ->> 'note', ''))), E'\n' order by x ->> 'id', x ->> 'name') from jsonb_array_elements(v::jsonb) x), '');
  end if;
  return v;
exception when invalid_text_representation or numeric_value_out_of_range then raise exception '「%」填的内容不对', p_label;
end $$;

-- 一项现在的各格：k 名字，label 界面上的叫法，kind 怎么比（t 文字、n 数、set 几样、limits 比例限制、items 资源计划），v 现在的值，shown 给人看的写法（不写就是 v）
-- 编号：多数是这一项的 id；按年度记的写「年度|编号」，考核节点写「经费卡|节点日」
create or replace function finance_cells(p_what text, p_id text) returns table (k text, label text, kind text, v text, shown text) language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare a text := split_part(p_id, '|', 1); b text := split_part(p_id, '|', 2);
begin
  if p_what = 'fund_project' then return query
    select c.* from fund_project p, lateral (values
      ('name', '项目名称', 't', p.name, null), ('source', '来源渠道', 't', p.source, case p.source when 'school' then '学校' when 'national' then '国家' when 'provincial' then '省部' when 'enterprise' then '企业' when 'other' then '其他' end),
      ('fund_kind', '经费性质', 't', p.fund_kind, case p.fund_kind when 'vertical' then '纵向' when 'fiscal' then '财政' when 'horizontal' then '横向' end),
      ('owner_id', '负责人', 't', p.owner_id::text, (select u.name from app_user u where u.id = p.owner_id)), ('quota', '额度', 'n', p.quota::text, null),
      ('period_start', '期限开始', 't', p.period_start::text, null), ('period_end', '期限结束', 't', p.period_end::text, null),
      ('template_id', '科目模板', 't', p.template_id::text, (select x.name from card_template x where x.id = p.template_id)),
      ('end_rule', '经费卡到期处理', 't', p.end_rule, case p.end_rule when 'recall' then '到期回收' when 'carry' then '结转' end),
      ('close_rule', '项目结束处理', 't', p.close_rule, case p.close_rule when 'none' then '无须上缴' when 'return' then '结余上缴' end),
      ('note', '备注', 't', p.note, null), ('school_no', '学校项目号', 't', p.school_no, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'card' then return query
    select c.* from fund_card p, lateral (values
      ('card_no', '经费卡号', 't', p.card_no, null), ('name', '经费卡名称', 't', p.name, null), ('start_date', '下达日', 't', p.start_date::text, null), ('cutoff_date', '单据截止日', 't', p.cutoff_date::text, null),
      ('settle_date', '结清日', 't', p.settle_date::text, null), ('end_rule', '到期处理', 't', p.end_rule, case p.end_rule when 'recall' then '到期回收' when 'carry' then '结转' when 'return' then '结余上缴（旧规则）' end),
      ('rule_note', '备注', 't', p.rule_note, null), ('received', '已到账金额', 'n', p.received::text, null), ('priority', '下达优先级', 'n', p.priority::text, null),
      ('applied', '申请数', 'n', p.applied::text, null), ('granted', '下达数', 'n', p.granted::text, null),
      ('pooled', '控制方式', 't', p.pooled::text, case when p.pooled then '只控总额' else '按科目控制' end)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'card_budget' then return query
    select s.id::text, s.name || '的预算', 'n'::text, coalesce(l.amount, 0)::text, null::text from fund_card p join template_subject s on s.template_id = p.template_id and (s.card_id is null or s.card_id = p.id)
      left join budget_line l on l.card_id = p.id and l.subject_id = s.id where p.id = a::uuid;
  elsif p_what = 'card_subject' then return query
    select 'name'::text, '预算科目的名称'::text, 't'::text, s.name, null::text from template_subject s where s.id = a::uuid and s.card_id is not null;
  elsif p_what = 'card_node' then return query
    select c.* from fund_card p left join card_node n on n.card_id = p.id and n.node_date = b::date, lateral (values
      ('ratio', '要求比例', 'n', n.ratio::text, trim_scale(n.ratio * 100) || '%'), ('consequence', '未达标的后果', 't', n.consequence, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'budget_line' then return query
    select c.* from project_budget_line p, lateral (values
      ('category_id', '科目', 't', p.category_id::text, (select x.name from budget_category x where x.id = p.category_id)), ('purpose', '用途', 't', p.purpose, null),
      ('q1', '第一季度', 'n', p.q1::text, null), ('q2', '第二季度', 'n', p.q2::text, null), ('q3', '第三季度', 'n', p.q3::text, null), ('q4', '第四季度', 'n', p.q4::text, null),
      ('resource_id', '拟使用的资源', 't', p.resource_id::text, (select x.name from resource x where x.id = p.resource_id)), ('plan_qty', '全年计划数量', 'n', p.plan_qty::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'line_fixed' then return query select 'fixed'::text, '核定数'::text, 'n'::text, p.fixed::text, null::text from project_budget_line p where p.id = a::uuid;
  elsif p_what = 'line_items' then return query
    select 'items'::text, '资源计划'::text, 'items'::text, coalesce(jsonb_agg(to_jsonb(i) order by i.id) filter (where i.id is not null), '[]')::text,
      case when count(i.id) > 0 then count(i.id) || ' 项，合计 ' || trim_scale(sum(i.qty * i.unit_price)) end
    from project_budget_line p left join budget_line_item i on i.line_id = p.id and i.received_at is null where p.id = a::uuid group by p.id;
  elsif p_what = 'budget_source' then return query
    select c.* from fund_project f left join budget_source p on p.fund_project_id = f.id and p.year = a::int, lateral (values
      ('amount', '计入金额', 'n', p.amount::text, null), ('note', '说明', 't', p.note, null)) c(k, label, kind, v, shown) where f.id = b::uuid;
  elsif p_what = 'budget_module' then return query
    select c.* from budget_module p, lateral (values ('amount', '金额', 'n', p.amount::text, null), ('note', '说明', 't', p.note, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'budget_tier' then return query
    select c.* from budget_tier p, lateral (values ('name', '档次名称', 't', p.name, null), ('amount', '每个课题的金额', 'n', p.amount::text, null), ('slots', '名额', 'n', p.slots::text, null),
      ('labor_ratio', '劳务类比例上限', 'n', p.labor_ratio::text, trim_scale(p.labor_ratio * 100) || '%'),
      ('limits', '其他限制', 'limits', p.limits::text, (select string_agg(g.name || ' ' || trim_scale((x ->> 'ratio')::numeric * 100) || '%', '、') from jsonb_array_elements(p.limits) x left join budget_category g on g.id = (x ->> 'category_id')::uuid)),
      ('token_amount', '实际币', 'n', p.token_amount::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'project_cap' then return query
    select 'amount'::text, '上限'::text, 'n'::text, p.amount::text, null::text from project f left join project_cap p on p.project_id = f.id and p.year = a::int where f.id = b::uuid;
  elsif p_what = 'budget_category' then return query
    select c.* from budget_category p, lateral (values ('code', '代码', 't', p.code, null), ('name', '名称', 't', p.name, null), ('labor', '劳务类', 't', p.labor::text, case when p.labor then '是' else '否' end), ('sort', '顺序', 'n', p.sort::text, null),
      ('active', '在用', 't', p.active::text, case when p.active then '在用' else '停用' end),
      ('subjects', '对应的学校科目', 'set', (select coalesce(jsonb_agg(x.subject_id), '[]') from category_subject x where x.category_id = p.id)::text,
        (select string_agg(distinct s.name, '、') from category_subject x join template_subject s on s.id = x.subject_id where x.category_id = p.id))) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'pay_type' then return query
    select c.* from pay_type p, lateral (values ('name', '名称', 't', p.name, null), ('subject_code', '对应科目', 't', p.subject_code, (select x.name from template_subject x where x.code = p.subject_code and x.card_id is null limit 1)),
      ('monthly_cap', '每人每月上限', 'n', p.monthly_cap::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'pay_grade' then return query
    select c.* from pay_grade p, lateral (values ('track', '序列', 't', p.track, case p.track when 'admin' then '行政' when 'research' then '研究' when 'professor' then '教授' end), ('grade', '级别', 't', p.grade, null),
      ('base', '每月基本工资', 'n', p.base::text, null), ('active', '在用', 't', p.active::text, case when p.active then '在用' else '停用' end)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'person_pay' then return query
    select 'way'::text, '发放办法'::text, 't'::text, coalesce(y.way, 'undecided'), pay_way_label(coalesce(y.way, 'undecided')) from person p left join person_pay y on y.person_id = p.id where p.id = a::uuid;
  elsif p_what = 'salary_line' then return query
    select c.* from salary_line p left join labor_entry e on e.salary_line_id = p.id, lateral (values ('amount', '实发', 'n', p.amount::text, null), ('note', '原因', 't', p.adjust_note, null),
      ('campus', '校内或校外', 't', p.campus, case p.campus when 'in' then '校内' when 'out' then '校外' end),
      ('charge', '劳务行', 't', e.line_id::text, (select x.purpose from project_budget_line x where x.id = e.line_id))) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'salary_bonus' then return query
    select c.* from salary_bonus p, lateral (values ('reason', '奖金原因', 't', p.reason, null), ('amount', '奖金金额', 'n', p.amount::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'resource' then return query
    select c.* from resource p, lateral (values ('name', '名称', 't', p.name, null), ('ref', case when p.kind = 'api' then '账号' else '资产编号' end, 't', p.ref, null), ('total', case when p.kind = 'api' then '总配额' else '库存数量' end, 'n', p.total::text, null),
      ('unit', '单位', 't', p.unit, null), ('note', '备注', 't', p.note, null), ('active', '在用', 't', p.active::text, case when p.active then '在用' else '停用' end),
      ('provider', '服务商', 't', p.provider, null), ('model', '模型或套餐', 't', p.model, null), ('currency', '币种', 't', p.currency, null), ('balance', '服务商账户余额', 'n', p.balance::text, null),
      ('category', '类别', 't', p.category, null), ('spec', '规格型号', 't', p.spec, null), ('unit_price', '单价', 'n', p.unit_price::text, null), ('bundle', '随附配件', 't', p.bundle, null), ('location', '存放地点', 't', p.location, null),
      ('fx_rate', '折算汇率', 'n', p.fx_rate::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'allocation' then return query
    select c.* from resource_allocation p, lateral (values ('used', '已用', 'n', p.used::text, null), ('used_on', '截至', 't', p.used_on::text, null), ('asset_no', '资产编号', 't', p.asset_no, null), ('location', '存放地点', 't', p.location, null),
      ('quota', '额度', 'n', p.quota::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'year_check' then return query
    select c.* from resource r left join year_check p on p.resource_id = r.id and p.year = a::int, lateral (values ('actual', '实盘', 'n', p.actual::text, null), ('note', '说明', 't', p.note, null)) c(k, label, kind, v, shown) where r.id = b::uuid;
  elsif p_what = 'template' then return query
    select c.* from card_template p, lateral (values ('code', '模板代码', 't', p.code, null), ('name', '模板名称', 't', p.name, null), ('locked', '科目锁定', 't', p.locked::text, case when p.locked then '锁定' else '没有锁定' end)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'subject' then return query
    select c.* from template_subject p, lateral (values ('name', '科目名称', 't', p.name, null), ('school_name', '学校财务系统科目名', 't', p.school_name, null), ('sort', '排序号', 'n', p.sort::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'template_cap' then return query
    select c.* from template_cap p, lateral (values ('name', '规则名称', 't', p.name, null), ('max_ratio', '上限', 'n', p.max_ratio::text, trim_scale(p.max_ratio * 100) || '%'),
      ('subjects', '计入科目', 'set', (select coalesce(jsonb_agg(x.subject_id), '[]') from template_cap_subject x where x.cap_id = p.id)::text,
        (select string_agg(s.name, '、' order by s.sort) from template_cap_subject x join template_subject s on s.id = x.subject_id where x.cap_id = p.id))) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'expense_type' then return query
    select c.* from expense_type p, lateral (values ('name', '名称', 't', p.name, null), ('required_path', '采购路径', 't', p.required_path, null),
      ('finance_only', '仅由财务岗办理', 't', p.finance_only::text, case when p.finance_only then '是' else '否' end)) c(k, label, kind, v, shown) where p.id = a::uuid;
  elsif p_what = 'emergency_limit' then return query
    select c.* from (select a::int as y) z left join emergency_limit p on p.year = z.y, lateral (values ('per_request', '单笔上限', 'n', p.per_request::text, null), ('per_year', '全年额度', 'n', p.per_year::text, null)) c(k, label, kind, v, shown);
  elsif p_what = 'posted' then return query
    select c.* from expense_request p left join voucher w on w.request_id = p.id, lateral (values ('title', '摘要', 't', p.title, null), ('amount', '金额', 'n', coalesce(w.amount, p.amount)::text, null)) c(k, label, kind, v, shown) where p.id = a::uuid;
  end if;
end $$;

create or replace function finance_edit(p_what text, p_id text, p_to jsonb, p_was jsonb default '{}', p_note text default null) returns text language plpgsql security definer set search_path = public as $$
declare
  a text := split_part(p_id, '|', 1); b text := split_part(p_id, '|', 2); x record; m jsonb := '{}'; seen jsonb := coalesce(p_was, '{}'); note_ text := nullif(btrim(p_note), ''); n int := 0; now_ text; f date; t date; r text := p_id; can boolean; yr int; pid uuid; k_ text;
  c fund_card; res resource;
  perms constant jsonb := '{"fund_project":"card.manage","card":"card.manage","card_budget":"card.manage","card_subject":"card.manage","card_node":"card.manage","line_fixed":"budget.issue","project_cap":"budget.approve",
    "budget_source":"budget.setup","budget_module":"budget.setup","budget_category":"budget.setup","pay_type":"people.manage","staff":"people.manage","pay_grade":"salary.manage","person_pay":"salary.manage","salary_line":"salary.manage","salary_bonus":"salary.manage",
    "resource":"resource.manage","allocation":"resource.grant","year_check":"resource.manage","template":"rule.manage","subject":"rule.manage","template_cap":"rule.manage","expense_type":"rule.manage","emergency_limit":"limit.manage"}';
begin
  -- 先看权限，再说现在是什么
  if app_uid() is null or app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if jsonb_typeof(p_to) is distinct from 'object' or p_to = '{}'::jsonb then raise exception '没有改动'; end if;
  if jsonb_typeof(seen) <> 'object' then raise exception '改之前的内容须是对象'; end if;
  if perms ? p_what then perform need_perm(perms ->> p_what);
  elsif p_what = 'budget_tier' then can := has_perm('budget.setup') or (has_perm('budget.approve') and p_to - 'token_amount' = '{}'::jsonb);
  elsif p_what = 'budget_line' then can := can_edit_project((select g.project_id from project_budget_line l join project_budget g on g.id = l.budget_id where l.id = a::uuid));
  elsif p_what = 'line_items' then can := line_item_editor(a::uuid);
  elsif p_what = 'posted' then can := has_perm('ledger.post') or has_perm('card.manage');
  else raise exception '没有「%」这一项；可用：%', p_what, (select string_agg(z, '、' order by z) from (select jsonb_object_keys(perms) z union all values ('budget_tier'), ('budget_line'), ('line_items'), ('posted')) s); end if;
  if can is false or can is null and not perms ? p_what then raise exception '当前角色无权执行此操作' using errcode = '42501'; end if;

  -- 新建项目：资料和项目结束处理一次存好
  if p_what = 'fund_project' and p_id is null then
    pid := save_fund_project(null, p_to ->> 'name', p_to ->> 'source', p_to ->> 'fund_kind', nullif(p_to ->> 'owner_id', '')::uuid, nullif(p_to ->> 'quota', '')::numeric, nullif(p_to ->> 'period_start', '')::date, nullif(p_to ->> 'period_end', '')::date,
      nullif(p_to ->> 'template_id', '')::uuid, p_to ->> 'end_rule', p_to ->> 'note');
    if nullif(p_to ->> 'close_rule', '') is not null then perform set_project_close_rule(pid, p_to ->> 'close_rule'); end if;
    return pid::text;
  end if;
  if coalesce(p_id, '') = '' then raise exception '没有写明改哪一项'; end if;

  -- 两个人同时存同一项的，后到的等前一个存完再核对；锁的先后同原来的保存函数
  perform pg_advisory_xact_lock(hashtext('finance_edit|' || p_what || '|' || p_id));
  if p_what = 'fund_project' then perform 1 from fund_project where id = a::uuid for update;
  elsif p_what in ('card', 'card_budget', 'card_node') then select * into c from fund_card where id = a::uuid for update;
  elsif p_what in ('budget_line', 'line_fixed') then
    select g.year into yr from project_budget_line l join project_budget g on g.id = l.budget_id where l.id = a::uuid; if found then perform lock_year(yr); end if;
    perform 1 from project_budget_line where id = a::uuid for update;
  elsif p_what = 'line_items' then perform 1 from project_budget_line where id = a::uuid for update;
  elsif p_what in ('budget_source', 'project_cap') then perform lock_year(a::int);
  elsif p_what in ('budget_module', 'budget_tier') then
    execute format('select year from %I where id = $1', p_what) into yr using a::uuid; if yr is not null then perform lock_year(yr); end if;
  elsif p_what = 'salary_line' then perform 1 from salary_line where id = a::uuid for update;
  elsif p_what = 'salary_bonus' then perform 1 from salary_bonus where id = a::uuid for update;
  elsif p_what = 'resource' then select * into res from resource where id = a::uuid for update;
  elsif p_what = 'allocation' then perform 1 from resource_allocation where id = a::uuid for update;
  elsif p_what = 'posted' then perform 1 from expense_request where id = a::uuid for update; end if;

  -- 人员经费排布：编号是「人员|发放类型」，一段月份一起排；was 按月写打开时看到的「经费卡|金额」，没排的写空
  if p_what = 'staff' then
    f := date_trunc('month', nullif(p_to ->> 'from_month', '')::date)::date; t := date_trunc('month', coalesce(nullif(p_to ->> 'to_month', '')::date, f))::date;
    for x in select s.month, s.card_id, s.amount, g.card_no from staff_assignment s left join fund_card g on g.id = s.card_id where s.person_id = a::uuid and s.pay_type_id = b::uuid and s.month between f and t order by s.month for update of s loop
      now_ := x.card_id || '|' || trim_scale(x.amount); k_ := x.month::text; m := m || jsonb_build_object(k_, true);
      if seen ? k_ and coalesce(seen ->> k_, '') <> now_ and now_ is distinct from (p_to ->> 'card_id') || '|' || finance_key('n', p_to ->> 'amount', '每月金额') then
        raise exception '「% 的排布」刚被别人改成「% · %」，没有保存。请关掉重新打开，看过再改', to_char(x.month, 'YYYY-MM'), coalesce(x.card_no, '—'), trim_scale(x.amount); end if;
    end loop;
    for k_ in select jsonb_object_keys(seen) loop
      if coalesce(seen ->> k_, '') <> '' and k_::date between f and t and not m ? k_ and coalesce(nullif(p_to ->> 'amount', '')::numeric, 0) <> 0 then raise exception '「% 的排布」刚被别人改成「空」，没有保存。请关掉重新打开，看过再改', left(k_, 7); end if;
    end loop;
    return set_staff(a::uuid, b::uuid, f, t, nullif(p_to ->> 'card_id', '')::uuid, nullif(p_to ->> 'amount', '')::numeric)::text;
  end if;

  for x in select * from finance_cells(p_what, p_id) loop
    n := n + 1; m := m || jsonb_build_object(x.k, x.v);
    if not p_to ? x.k then continue; end if;
    now_ := finance_key(x.kind, x.v, x.label); k_ := finance_key(x.kind, p_to ->> x.k, x.label);
    if seen ? x.k and finance_key(x.kind, seen ->> x.k, x.label) <> now_ and now_ <> k_ then
      raise exception '「%」刚被别人改成「%」，没有保存。请关掉重新打开，看过再改', x.label, coalesce(nullif(left(case when x.kind = 'n' and x.shown is null then trim_scale(x.v::numeric)::text when x.kind in ('t', 'n') then coalesce(x.shown, x.v) else x.shown end, 60), ''), '空');
    end if;
  end loop;
  if n = 0 then raise exception '这一项已经不在了，可能刚被别人删掉。请关掉重新打开'; end if;
  for k_ in select jsonb_object_keys(p_to) loop
    if not m ? k_ then raise exception '这一项里没有「%」这一格；可用：%', k_, (select string_agg(z, '、') from jsonb_object_keys(m) z); end if;
  end loop;
  -- 没改的几格用库里现在的；空着的都当没填
  select coalesce(jsonb_object_agg(z.key, nullif(btrim(z.value), '')), '{}') into m from jsonb_each_text(m || p_to) z;

  if p_what = 'fund_project' then
    if p_to - 'close_rule' - 'school_no' <> '{}'::jsonb then
      perform save_fund_project(a::uuid, m ->> 'name', m ->> 'source', m ->> 'fund_kind', (m ->> 'owner_id')::uuid, (m ->> 'quota')::numeric, (m ->> 'period_start')::date, (m ->> 'period_end')::date, (m ->> 'template_id')::uuid, m ->> 'end_rule', m ->> 'note'); end if;
    if p_to ? 'close_rule' then perform set_project_close_rule(a::uuid, m ->> 'close_rule'); end if;
    if p_to ? 'school_no' then perform set_fund_project_school_no(a::uuid, m ->> 'school_no'); end if;
  elsif p_what = 'card' then
    -- 科目模板、负责人、经费性质以所属项目为准，不在卡上改
    if p_to ?| array['card_no', 'name', 'start_date', 'cutoff_date', 'settle_date', 'end_rule', 'rule_note'] then
      perform save_card(a::uuid, m ->> 'card_no', m ->> 'name', c.template_id, c.owner_id, (m ->> 'start_date')::date, (m ->> 'cutoff_date')::date, (m ->> 'settle_date')::date, m ->> 'end_rule', m ->> 'rule_note'); end if;
    if p_to ?| array['received', 'priority'] then perform lock_card(a::uuid); perform set_card_info(a::uuid, c.fund_kind, (m ->> 'received')::numeric, (m ->> 'priority')::int); end if;
    if p_to ? 'applied' then perform set_card_applied(a::uuid, (m ->> 'applied')::numeric); end if;
    if p_to ? 'granted' then perform set_card_granted(a::uuid, (m ->> 'granted')::numeric); end if;
    if p_to ? 'pooled' then perform set_card_pooled(a::uuid, (m ->> 'pooled')::boolean); end if;
  elsif p_what = 'card_budget' then
    perform set_budget(a::uuid, (select jsonb_agg(jsonb_build_object('subject_id', z.key, 'amount', coalesce(nullif(btrim(z.value), ''), '0'))) from jsonb_each_text(p_to) z));
  elsif p_what = 'card_subject' then perform save_card_subject(a::uuid, null, m ->> 'name');
  elsif p_what = 'card_node' then r := set_node(a::uuid, b::date, (m ->> 'ratio')::numeric, m ->> 'consequence')::text;
  elsif p_what = 'budget_line' then
    if p_to - 'resource_id' - 'plan_qty' <> '{}'::jsonb then
      perform save_budget_line(a::uuid, null, null, (m ->> 'category_id')::uuid, m ->> 'purpose', (m ->> 'q1')::numeric, (m ->> 'q2')::numeric, (m ->> 'q3')::numeric, (m ->> 'q4')::numeric); end if;
    if p_to ?| array['resource_id', 'plan_qty'] then perform set_line_resource(a::uuid, (m ->> 'resource_id')::uuid, case when m ->> 'resource_id' is not null then (m ->> 'plan_qty')::numeric end); end if;
  elsif p_what = 'line_fixed' then perform adjust_fixed(a::uuid, (m ->> 'fixed')::numeric, note_);
  elsif p_what = 'line_items' then perform save_line_items(a::uuid, p_to -> 'items');
  elsif p_what = 'budget_source' then perform save_budget_source(a::int, b::uuid, (m ->> 'amount')::numeric, m ->> 'note');
  elsif p_what = 'budget_module' then
    if m ->> 'amount' is null then raise exception '请填写金额'; end if;   -- 金额空着在 save_budget_module 里是移出方案，改金额不走那一条
    perform save_budget_module(a::uuid, null, null, (m ->> 'amount')::numeric, m ->> 'note');
  elsif p_what = 'budget_tier' then
    if p_to - 'token_amount' <> '{}'::jsonb then
      if m ->> 'amount' is null then raise exception '请填写每个课题的金额'; end if;
      perform save_budget_tier(a::uuid, null, m ->> 'name', (m ->> 'amount')::numeric, (m ->> 'slots')::int, (m ->> 'labor_ratio')::numeric, (m ->> 'limits')::jsonb); end if;
    if p_to ? 'token_amount' then perform set_tier_token(a::uuid, (m ->> 'token_amount')::numeric); end if;
  elsif p_what = 'project_cap' then perform set_project_cap(a::int, b::uuid, (m ->> 'amount')::numeric);
  elsif p_what = 'budget_category' then
    if p_to - 'subjects' <> '{}'::jsonb then perform save_budget_category(a::uuid, m ->> 'code', m ->> 'name', (m ->> 'labor')::boolean, (m ->> 'sort')::numeric::int, (m ->> 'active')::boolean); end if;
    if p_to ? 'subjects' then perform set_category_subjects(a::uuid, p_to -> 'subjects'); end if;
  elsif p_what = 'pay_type' then perform save_pay_type(a::uuid, m ->> 'name', m ->> 'subject_code', (m ->> 'monthly_cap')::numeric);
  elsif p_what = 'pay_grade' then perform save_pay_grade(a::uuid, m ->> 'track', m ->> 'grade', (m ->> 'base')::numeric, (m ->> 'active')::boolean);
  elsif p_what = 'person_pay' then perform person_pay_set(array[a::uuid], m ->> 'way');
  elsif p_what = 'salary_line' then
    if p_to ?| array['amount', 'note'] then perform set_salary_amount(a::uuid, (m ->> 'amount')::numeric, m ->> 'note'); end if;
    if p_to ? 'campus' then perform set_salary_campus(a::uuid, m ->> 'campus'); end if;
    if p_to ? 'charge' then perform charge_salary_line(a::uuid, (m ->> 'charge')::uuid); end if;
  elsif p_what = 'salary_bonus' then perform set_salary_bonus(a::uuid, m ->> 'reason', (m ->> 'amount')::numeric);
  elsif p_what = 'resource' then
    if p_to ?| array['name', 'ref', 'total', 'unit', 'note', 'active'] then perform save_resource(a::uuid, res.kind, m ->> 'name', m ->> 'ref', (m ->> 'total')::numeric, m ->> 'unit', m ->> 'note', (m ->> 'active')::boolean); end if;
    if p_to - array['name', 'ref', 'total', 'unit', 'note', 'active', 'fx_rate'] <> '{}'::jsonb then perform set_resource_info(a::uuid, p_to - array['name', 'ref', 'total', 'unit', 'note', 'active', 'fx_rate']); end if;
    if p_to ? 'fx_rate' then perform set_resource_fx(a::uuid, (m ->> 'fx_rate')::numeric); end if;
  elsif p_what = 'allocation' then
    if p_to ?| array['used', 'used_on', 'asset_no', 'location'] then
      perform set_allocation_info(a::uuid, (m ->> 'used')::numeric, (p_to ->> 'used_on')::date, m ->> 'asset_no', m ->> 'location'); end if;
    if p_to ? 'quota' then perform set_allocation_quota(a::uuid, (m ->> 'quota')::numeric); end if;
  elsif p_what = 'year_check' then perform save_year_check(a::int, b::uuid, (m ->> 'actual')::numeric, m ->> 'note');
  elsif p_what = 'template' then perform save_template(a::uuid, m ->> 'code', m ->> 'name', (m ->> 'locked')::boolean);
  elsif p_what = 'subject' then perform save_subject(a::uuid, null, null, m ->> 'name', m ->> 'school_name', (m ->> 'sort')::numeric::int);
  elsif p_what = 'template_cap' then perform save_cap(a::uuid, null, m ->> 'name', (m ->> 'max_ratio')::numeric, (m ->> 'subjects')::jsonb);
  elsif p_what = 'expense_type' then
    if p_to ?| array['name', 'required_path'] then perform save_expense_type(a::uuid, m ->> 'name', m ->> 'required_path'); end if;
    if p_to ? 'finance_only' then perform set_type_finance_only(a::uuid, (m ->> 'finance_only')::boolean); end if;
  elsif p_what = 'emergency_limit' then perform set_emergency_limit(a::int, (m ->> 'per_request')::numeric, (m ->> 'per_year')::numeric);
  elsif p_what = 'posted' then perform edit_posted(a::uuid, m ->> 'title', (m ->> 'amount')::numeric, note_);
  end if;
  return r;
end $$;

-- 核算表：一份放法是 [{line_id 或 q, fund_project_id, subject_id, amount}]，撤空的只写 {line_id} 或 {q}（同 place_lines、place_api_rows）。was 是打开时看到的，同样的写法；没写到的行不核对
create or replace function place_edit(p_year int, p_parts jsonb, p_was jsonb default '[]', p_api jsonb default '[]', p_api_was jsonb default '[]') returns int language plpgsql security definer set search_path = public as $$
declare x record; n int := 0;
begin
  perform need_perm('budget.issue');
  if exists (select 1 from unnest(array[coalesce(p_parts, '[]'), coalesce(p_was, '[]'), coalesce(p_api, '[]'), coalesce(p_api_was, '[]')]) v where jsonb_typeof(v) <> 'array') then raise exception '放法须是列表'; end if;
  if jsonb_array_length(coalesce(p_parts, '[]')) + jsonb_array_length(coalesce(p_api, '[]')) = 0 then raise exception '没有改动'; end if;
  perform lock_year(p_year);
  for x in
    with part as (select o, coalesce(e ->> 'line_id', e ->> 'q') as id, o in (3, 4) as api, (e ->> 'fund_project_id')::uuid as fp, (e ->> 'subject_id')::uuid as sub, coalesce((e ->> 'amount')::numeric, 0) as amt
        from (values (1, coalesce(p_parts, '[]')), (2, coalesce(p_was, '[]')), (3, coalesce(p_api, '[]')), (4, coalesce(p_api_was, '[]'))) s(o, j), jsonb_array_elements(j) e),
      want as (select distinct id, api from part where o in (1, 3) intersect select id, api from part where o in (2, 4)),
      -- 现在的放法：同一项目·科目上分了几份的合成一份，与页面一致
      live as (select w.id, w.api, l.fund_project_id as fp, l.subject_id as sub, l.amount as amt from want w join budget_allocation l on not w.api and l.line_id = w.id::uuid
        union all select w.id, w.api, l.fund_project_id, l.subject_id, l.amount from want w join budget_api_place l on w.api and l.year = p_year and l.q = w.id::int),
      cell as (select case when o in (1, 3) then 'to' else 'was' end as s, id, api, fp, sub, sum(amt) as amt from part where amt > 0 group by 1, 2, 3, 4, 5 union all select 'now', id, api, fp, sub, sum(amt) from live group by 2, 3, 4, 5),
      whole as (select s, id, api, string_agg(fp || '|' || sub || '|' || trim_scale(round(amt, 2)), ',' order by fp, sub) as v, string_agg(concat_ws(' · ', (select name from fund_project where id = fp), (select name from template_subject where id = sub)) || ' ' || trim_scale(round(amt, 2)), '；' order by fp, sub) as shown from cell group by 1, 2, 3)
    select w.api, w.id, h.shown from want w left join whole h on h.s = 'now' and h.id = w.id and h.api = w.api left join whole g on g.s = 'was' and g.id = w.id and g.api = w.api left join whole t on t.s = 'to' and t.id = w.id and t.api = w.api
     where coalesce(h.v, '') <> coalesce(g.v, '') and coalesce(h.v, '') <> coalesce(t.v, '') order by w.api, w.id
  loop
    raise exception '「%」的放法刚被别人改成「%」，没有保存。请点「放弃修改」，看过再改', case when x.api then api_q_label(x.id::int) else (select purpose from project_budget_line where id = x.id::uuid) end, coalesce(left(x.shown, 120), '空');
  end loop;
  if jsonb_array_length(coalesce(p_parts, '[]')) > 0 then n := place_lines(p_year, p_parts); end if;
  if jsonb_array_length(coalesce(p_api, '[]')) > 0 then n := n + place_api_rows(p_year, p_api); end if;
  return n;
end $$;

-- 两个内部函数只给上面用：finance_cells 不看权限，不能直接调
do $$ declare f text; r text; begin
  foreach f in array array['finance_key(text,text,text)', 'finance_cells(text,text)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon', 'authenticated', 'app_api'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
insert into rbac_fn (fn, perm) values ('place_edit', 'budget.issue') on conflict do nothing;
select expose('finance_edit(text,text,jsonb,jsonb,text)', 'place_edit(int,jsonb,jsonb,jsonb,jsonb)');
