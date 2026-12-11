-- 联动第二轮 h 线（一）：经费这一侧「做了，但不告诉人」的格子，改成写事件、订阅规则里的处理函数去通知
--   撤销驳回 → 课题负责人；启动新年度或改截止日 → 各课题负责人；直接设上限 → 课题负责人；
--   改卡归属 → 新旧项目负责人；卡截止日提前 → 在途支出的申请人；新建或修改项目、换负责人 → 项目负责人（新旧）；
--   撤回备用金 → 中心负责人；学校答复不可报 → 在途的同类支出申请人；冲销写明「已冲销」和原因；
--   申报期提交课题预算 → 财务岗；设备行资源计划 → 资源管理岗

-- ---------- 撤销驳回 ----------
create or replace function unreject_line(p_line uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l project_budget_line; b project_budget; y budget_year;
begin
  perform need_role('finance','director');
  select * into l from project_budget_line where id = p_line for update;
  if not found then raise exception '该预算行不存在'; end if;
  if l.rejected_at is null then raise exception '该行没有驳回'; end if;
  if exists (select 1 from budget_line_adjust where line_id = p_line and status = 'pending') then raise exception '该行有调整待审，请先通过或退回'; end if;
  select * into b from project_budget where id = l.budget_id;
  y := lock_year(b.year);
  if y.stage <> 'fixed' then raise exception '评定完成之后、登记学校下达之前方可撤销驳回'; end if;
  if b.issued_at is not null then raise exception '该课题已核算完成，请先撤回核算'; end if;
  update project_budget_line set rejected_at = null, rejected_by = null, reject_note = null where id = p_line;
  perform emit_event('budget_line', p_line, 'unrejected', 'rejected', 'open', jsonb_build_object('year', b.year, 'note', l.reject_note));
end $$;

-- ---------- 启动新年度 / 改申报截止日 ----------
create or replace function open_budget_year(p_year integer, p_due date) returns void
language plpgsql security definer set search_path to 'public' as $$
declare old date; had boolean;
begin
  perform need_role('finance','director');
  if p_year is null or p_year < 2020 or p_year > 2100 then raise exception '请填写年度'; end if;
  if p_due is null then raise exception '请填写申报截止日'; end if;
  if exists (select 1 from budget_year where year = p_year and stage <> 'declare') then raise exception '% 年度预算已过申报阶段，截止日不得修改', p_year; end if;
  select due_date, true into old, had from budget_year where year = p_year;
  insert into budget_year (year, due_date) values (p_year, p_due) on conflict (year) do update set due_date = excluded.due_date;
  if not coalesce(had, false) then
    perform emit_event('budget_year', null, 'opened', null, 'declare', jsonb_build_object('year', p_year, 'due', p_due));
  elsif old is distinct from p_due then
    perform emit_event('budget_year', null, 'due_changed', old::text, p_due::text, jsonb_build_object('year', p_year, 'due', p_due, 'old', old));
  end if;
end $$;

create or replace function h_on_budget_year(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; yr int := (e.data->>'year')::int; d text := to_char((e.data->>'due')::date, 'YYYY-MM-DD');
begin
  for r in select p.id, p.name, p.owner_id from project p
           where p.layer = 'big' and p.active and not p.proposed and p.kind <> 'public' and p.owner_id is not null order by p.code loop
    if e.event = 'opened' then
      perform notify_user_link(r.owner_id, format('%s 年度预算开始申报，截止 %s。请在课题「%s」页填写并提交本课题的预算', yr, d, r.name), '#/project/' || r.id, '去申报');
    else
      perform notify_user_link(r.owner_id, format('%s 年度预算的申报截止日改为 %s（原为 %s）。课题「%s」还没提交的，请在截止前提交', yr, d, e.data->>'old', r.name), '#/project/' || r.id, '去申报');
    end if;
  end loop;
end $$;

-- ---------- 直接设上限 ----------
create or replace function set_project_cap(p_year integer, p_project uuid, p_amount numeric) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; y budget_year; u numeric; s numeric; tot numeric; old numeric;
begin
  perform need_perm('budget.approve');
  y := lock_year(p_year);
  if y.stage = 'closed' then raise exception '% 年度已决算', p_year; end if;
  select * into p from project where id = p_project;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if p.layer <> 'big' or p.kind = 'public' then raise exception '上限仅对课题设定；研究单元计入所属课题，中心公共开支不设上限'; end if;
  select amount into old from project_cap where year = p_year and project_id = p_project;
  if p_amount is null then
    delete from project_cap where year = p_year and project_id = p_project;
    if old is not null then
      perform emit_event('topic', p_project, 'cap_set', old::text, null, jsonb_build_object('year', p_year, 'amount', null, 'old', old));
    end if;
    return;
  end if;
  if not cap_tier_ok(p_amount) then raise exception '上限按档设定：1 千、5 千、2 万、5 万、20 万、50 万，50 万以上按实际数填写'; end if;
  u := cap_used(p_year, p_project);
  if u > p_amount then raise exception '该课题连同研究单元已提交的预算合计 %，上限不得低于该数', u; end if;
  tot := coalesce(y.fixed_total, y.granted_amount);
  select coalesce(sum(amount), 0) into s from project_cap where year = p_year and project_id <> p_project;
  if tot is not null and s + p_amount > tot then
    raise exception '各课题上限合计 % 超过年度总预算 %，超出 %', s + p_amount, tot, s + p_amount - tot;
  end if;
  insert into project_cap (year, project_id, amount, set_by) values (p_year, p_project, p_amount, app_uid())
  on conflict (year, project_id) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  if old is distinct from p_amount then
    perform emit_event('topic', p_project, 'cap_set', old::text, p_amount::text, jsonb_build_object('year', p_year, 'amount', p_amount, 'old', old));
  end if;
end $$;

create or replace function h_money(p numeric) returns text language sql immutable as $$
  select to_char(p, 'FM999,999,990.00')
$$;

create or replace function h_on_topic_cap(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  select * into p from project where id = e.obj_id;
  if not found or p.owner_id is null then return; end if;
  perform notify_user_link(p.owner_id,
    case when e.data->>'amount' is null then format('课题「%s」%s 年度预算上限已取消（原为 %s 元）', p.name, e.data->>'year', h_money((e.data->>'old')::numeric))
         else format('课题「%s」%s 年度预算上限设为 %s 元%s', p.name, e.data->>'year', h_money((e.data->>'amount')::numeric),
                     coalesce('（原为 ' || h_money((e.data->>'old')::numeric) || ' 元）', '')) end,
    '#/project/' || p.id, null);
end $$;

-- ---------- 改卡归属 ----------
create or replace function move_card(p_card uuid, p_project uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c fund_card; t fund_project; o fund_project; g numeric;
begin
  perform need_perm('card.manage');
  c := lock_card(p_card);
  select * into t from fund_project where id = p_project for update;
  if not found then raise exception '项目不存在'; end if;
  if t.id = c.project_id then raise exception '该经费卡已在这个项目下'; end if;
  if t.status <> 'active' then raise exception '项目已结题，不得归入经费卡'; end if;
  if t.auto then raise exception '目标是由经费卡自动生成的占位，请先将其补全为正式的项目'; end if;
  if t.template_id <> c.template_id then raise exception '该经费卡的科目模板与项目不一致，不得归入'; end if;
  select * into o from fund_project where id = c.project_id for update;
  update fund_card set project_id = p_project, updated_at = now() where id = p_card;
  update fund_card set owner_id = t.owner_id, fund_kind = t.fund_kind where id = p_card and status = 'active';
  g := fund_granted(p_project);
  if t.quota is not null and g > t.quota then
    raise exception '归入后项目「%」历年下达数合计 % 超过项目额度 %', t.name, g, t.quota;
  end if;
  perform emit_event('fund_card', p_card, 'moved', o.id::text, t.id::text,
    jsonb_build_object('from', o.id, 'from_name', o.name, 'from_owner', o.owner_id, 'to', t.id, 'to_name', t.name, 'to_owner', t.owner_id));
  if o.auto and not exists (select 1 from fund_card where project_id = o.id) then
    delete from fund_project where id = o.id;
  end if;
end $$;

-- 截止日提前：不改 save_card（g 线），在表上接一个触发器写事件
create or replace function trg_h_card_cutoff() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform emit_event('fund_card', new.id, 'cutoff_earlier', old.cutoff_date::text, new.cutoff_date::text,
    jsonb_build_object('old', old.cutoff_date, 'new', new.cutoff_date));
  return null;
end $$;
drop trigger if exists h_card_cutoff on fund_card;
create trigger h_card_cutoff after update of cutoff_date on fund_card for each row
  when (new.cutoff_date < old.cutoff_date) execute function trg_h_card_cutoff();

create or replace function h_on_fund_card(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c fund_card; r record; who uuid;
begin
  select * into c from fund_card where id = e.obj_id;
  if not found then return; end if;
  if e.event = 'moved' then
    for who in select distinct x from (values ((e.data->>'from_owner')::uuid), ((e.data->>'to_owner')::uuid)) v(x) where x is not null loop
      perform notify_user(who, format('经费卡 %s（%s 年度）已从项目「%s」改归项目「%s」', c.card_no, c.year, e.data->>'from_name', e.data->>'to_name'));
    end loop;
  elsif e.event = 'cutoff_earlier' then
    for r in select requested_by, string_agg(format('「%s」%s 元', title, h_money(amount)), '、' order by created_at) items
             from expense_request where card_id = c.id and status in ('pending','committed','at_school','returned') group by requested_by loop
      perform notify_user(r.requested_by, format('经费卡 %s 的截止日从 %s 提前到 %s。你在这张卡上还没办完的支出：%s，请在新截止日前办完',
        c.card_no, e.data->>'old', e.data->>'new', r.items));
    end loop;
  end if;
end $$;

-- ---------- 经费项目：新建、修改、换负责人 ----------
create or replace function save_fund_project(p_id uuid, p_name text, p_source text, p_fund_kind text, p_owner uuid, p_quota numeric, p_start date, p_end date, p_template uuid, p_end_rule text, p_note text DEFAULT NULL::text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare n text := btrim(coalesce(p_name, '')); v_note text := nullif(btrim(coalesce(p_note, '')), ''); src text := nullif(p_source, ''); kind text := nullif(p_fund_kind, '');
  p fund_project; pid uuid; g numeric;
begin
  perform need_perm('card.manage');
  if n = '' then raise exception '请填写项目名称'; end if;
  if length(n) > 60 then raise exception '项目名称不得超过 60 个字'; end if;
  if length(v_note) > 500 then raise exception '备注不得超过 500 个字'; end if;
  if src is not null and src not in ('school','national','provincial','enterprise','other') then raise exception '来源渠道须为学校、国家、省部、企业或其他'; end if;
  if kind is not null and kind not in ('vertical','fiscal','horizontal') then raise exception '经费性质须为纵向、财政或横向'; end if;
  if p_owner is not null and not exists (select 1 from app_user where id = p_owner and active) then raise exception '负责人不存在或已停用'; end if;
  if p_quota is not null and p_quota < 0 then raise exception '额度不得为负数'; end if;
  if p_start is not null and p_end is not null and p_end < p_start then raise exception '期限的结束日期不得早于开始日期'; end if;
  if not exists (select 1 from card_template where id = p_template) then raise exception '请选择科目模板'; end if;
  if p_end_rule is null or p_end_rule not in ('recall','carry') then raise exception '经费卡到期处理须为到期回收或结转'; end if;
  if p_id is null then
    insert into fund_project (name, source, fund_kind, owner_id, quota, period_start, period_end, template_id, end_rule, note)
    values (n, src, kind, p_owner, p_quota, p_start, p_end, p_template, p_end_rule, v_note) returning id into pid;
    perform emit_event('fund_project', pid, 'created', null, 'active', jsonb_build_object('owner', p_owner));
    return pid;
  end if;
  select * into p from fund_project where id = p_id for update;
  if not found then raise exception '项目不存在'; end if;
  if p.status <> 'active' then raise exception '项目已结题，不得修改'; end if;
  if p.template_id <> p_template and exists (select 1 from fund_card where project_id = p_id) then
    raise exception '该项目已开出经费卡，不得更换科目模板';
  end if;
  g := fund_granted(p_id);
  if p_quota is not null and g > p_quota then raise exception '历年下达数合计 % 已超过拟填的额度 %', g, p_quota; end if;
  update fund_project set name = n, source = src, fund_kind = kind, owner_id = p_owner, quota = p_quota, period_start = p_start, period_end = p_end,
         template_id = p_template, end_rule = p_end_rule, note = v_note, auto = false, updated_at = now() where id = p_id;
  -- 原来与项目同名的卡跟着改名，另起了名称的不动
  update fund_card set name = n, updated_at = now() where project_id = p_id and status = 'active' and name = p.name and name <> n;
  update fund_card set owner_id = p_owner, fund_kind = kind, updated_at = now()
  where project_id = p_id and status = 'active' and (owner_id, fund_kind) is distinct from (p_owner, kind);
  if p.owner_id is distinct from p_owner then
    perform emit_event('fund_project', p_id, 'owner_changed', p.owner_id::text, p_owner::text, jsonb_build_object('old', p.owner_id, 'new', p_owner));
  elsif (p.name, p.source, p.fund_kind, p.quota, p.period_start, p.period_end, p.end_rule, p.note)
        is distinct from (n, src, kind, p_quota, p_start, p_end, p_end_rule, v_note) then
    perform emit_event('fund_project', p_id, 'updated', null, null, jsonb_build_object('old_name', p.name));
  end if;
  return p_id;
end $$;

create or replace function h_on_fund_project(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p fund_project;
begin
  select * into p from fund_project where id = e.obj_id;
  if not found then return; end if;
  if e.event = 'created' and p.owner_id is not null then
    perform notify_user(p.owner_id, format('财务岗新建了经费项目「%s」，由你负责%s', p.name, coalesce('，额度 ' || h_money(p.quota) || ' 元', '')));
  elsif e.event = 'updated' and p.owner_id is not null then
    perform notify_user(p.owner_id, format('你负责的经费项目「%s」信息有修改%s', p.name,
      case when e.data->>'old_name' is distinct from p.name then format('（原名「%s」）', e.data->>'old_name') else '' end));
  elsif e.event = 'owner_changed' then
    if (e.data->>'new') is not null then
      perform notify_user((e.data->>'new')::uuid, format('经费项目「%s」改由你负责，项目下在用的经费卡随之改由你负责', p.name));
    end if;
    if (e.data->>'old') is not null then
      perform notify_user((e.data->>'old')::uuid, format('经费项目「%s」改由%s负责，你不再是负责人', p.name,
        coalesce((select name from app_user where id = (e.data->>'new')::uuid), '（暂无）')));
    end if;
  end if;
end $$;

-- ---------- 撤回备用金 ----------
create or replace function decide_petty_cash(p_id uuid, p_action text, p_note text DEFAULT NULL::text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r petty_cash; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_role('finance','director','leader','member');
  select * into r from petty_cash where id = p_id for update;
  if not found then raise exception '备用金申请不存在'; end if;
  if r.status <> 'pending' then raise exception '该备用金不在待审批状态'; end if;
  if p_action = 'withdraw' then
    if r.requested_by <> app_uid() then raise exception '仅可撤回本人的申请'; end if;
    update petty_cash set status = 'withdrawn', updated_at = now() where id = p_id;
    perform emit_event('petty_cash', p_id, 'withdrawn', 'pending', 'withdrawn', jsonb_build_object('amount', r.amount));
  elsif p_action in ('approve','reject') then
    perform need_role('director');
    if p_action = 'approve' then perform sod_self('petty.approve', r.requested_by, '备用金'); end if;
    if p_action = 'reject' and n is null then raise exception '请填写驳回原因'; end if;
    update petty_cash set status = case p_action when 'approve' then 'approved' else 'rejected' end,
           decided_by = app_uid(), decided_at = now(), decide_note = n, updated_at = now() where id = p_id;
    perform notify_user(r.requested_by, format('备用金申请（%s 元）%s', r.amount, case p_action when 'approve' then '已批准' else '被驳回：' || n end));
    if p_action = 'approve' then perform notify_role('finance', format('备用金 %s 元已批准，请支付并跟进核销：%s', r.amount, r.purpose)); end if;
  else raise exception '无效操作';
  end if;
end $$;

create or replace function h_on_petty_withdrawn(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r petty_cash;
begin
  select * into r from petty_cash where id = e.obj_id;
  if not found then return; end if;
  perform notify_role('director', format('%s 撤回了备用金申请（%s 元：%s），不用再审批', (select name from app_user where id = r.requested_by), r.amount, r.purpose));
end $$;

-- ---------- 学校答复 ----------
create or replace function add_ruling(p_card uuid, p_type uuid, p_on date, p_by text, p_verdict text, p_note text DEFAULT NULL::text, p_source text DEFAULT NULL::text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare rid uuid;
begin
  perform need_role('finance','director');
  insert into reimb_ruling (card_id, expense_type_id, ruled_on, ruled_by, verdict, note, source)
  values (p_card, p_type, p_on, p_by, p_verdict, p_note, p_source) returning id into rid;
  perform emit_event('reimb_ruling', rid, 'created', null, p_verdict, jsonb_build_object('card', p_card, 'type', p_type));
  return rid;
end $$;

create or replace function h_on_ruling(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare g reimb_ruling; r record; tn text; cn text;
begin
  select * into g from reimb_ruling where id = e.obj_id;
  if not found or g.verdict <> 'no' then return; end if;
  select name into tn from expense_type where id = g.expense_type_id;
  select card_no into cn from fund_card where id = g.card_id;
  for r in select requested_by, string_agg(format('「%s」%s 元', title, h_money(amount)), '、' order by created_at) items
           from expense_request where card_id = g.card_id and expense_type_id = g.expense_type_id
             and status in ('pending','committed','at_school','returned') group by requested_by loop
    perform notify_user(r.requested_by, format('学校答复：经费卡 %s 上的「%s」不可报%s。你在途的同类支出 %s 可能报不了，请与财务岗核对后决定撤回或改挂',
      cn, tn, coalesce('（' || nullif(btrim(g.note), '') || '）', ''), r.items));
  end loop;
end $$;

-- ---------- 冲销：申请人收到「已冲销」并写明原因 ----------
create or replace function trg_notify_request() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r expense_request; msg text; cmsg text;
begin
  select * into r from expense_request where id = new.request_id;
  msg := req_msg(r);
  cmsg := format('「%s」%s 元（%s）', r.title, to_char(r.amount, 'FM999,999,999,990.00'), coalesce((select name from fund_card where id = r.card_id), (select name from fund_project where id = r.fund_project_id) || '，还没有经费卡'));
  case new.kind
    when 'submit' then
      if coalesce(current_setting('app.via_line', true), '') = '1' and r.status = 'pending' then null;
      elsif r.status = 'pending' then perform notify_role('director', '待审批：' || cmsg);
      else perform notify_role('director', '紧急通道已直接承诺，请事后补批：' || cmsg); end if;
    when 'approve' then
      if r.status = 'committed' then
        perform notify_user(r.requested_by, '已批准：' || msg);
        perform notify_role('finance', '已批准，待提交学校：' || cmsg);
      else
        perform notify_user(r.requested_by, '中心负责人已批准超预算部分，待财务岗核对：' || msg);
        perform notify_role('finance', '待核对：' || cmsg);
      end if;
    when 'confirm' then
      perform notify_user(r.requested_by, '研究单元负责人已确认：' || msg);
      if r.step = 'director' then perform notify_role('director', '超出预算，待审批：' || msg || coalesce('。' || new.note, ''));
      else perform notify_role('finance', '待核对：' || cmsg); end if;
    when 'check' then perform notify_user(r.requested_by, '财务岗核对通过，开始办理：' || msg);
    when 'reject' then perform notify_user(r.requested_by, '已退回：' || msg || coalesce('。原因：' || new.note, ''));
    when 'return' then
      perform notify_user(r.requested_by, '学校退回：' || msg || coalesce('。原因：' || new.note, ''));
      perform notify_role('director', '学校退回：' || cmsg || coalesce('。原因：' || new.note, ''));
    when 'move' then perform notify_user(r.requested_by, '已变更经费卡重新送审：' || msg);
    when 'post' then perform notify_user(r.requested_by, '学校已入账：' || msg);
    when 'release' then
      -- 冲销已入账（void_posted）和明细账里没有的作废（void_stray_posted）：写「已冲销」和原因，不再说「已释放」
      if new.note like '冲销：%' then
        perform notify_user(r.requested_by, '已冲销：' || msg || '。原因：' || substr(new.note, 4) || '。这笔不再计入已入账');
      elsif new.note like '按学校明细账核对%' then
        perform notify_user(r.requested_by, '已冲销：' || msg || '。原因：学校明细账里没有这一笔，不再计入已入账。如有疑问请找财务岗');
      else
        perform notify_user(r.requested_by, '已释放，该申请作废：' || msg);
      end if;
    when 'to_school' then
      if new.note is distinct from '补登时已提交学校' then
        perform notify_user(r.requested_by, '已提交学校报销：' || msg || coalesce('。学校报销单号 ' || r.school_reimb_no, ''));
      end if;
    when 'backfill' then
      perform notify_user(r.requested_by, '财务岗已补登你的在途支出：' || msg || case when r.status = 'at_school' then '，已提交学校' else '，待提交学校' end);
    when 'edit' then perform notify_user(r.requested_by, '已入账的支出有修改：' || msg || coalesce('。' || new.note, ''));
    when 'line' then perform notify_user(r.requested_by, '支出改挂预算行：' || msg || coalesce('。' || new.note, ''));
    when 'unissue' then perform notify_user(r.requested_by, '学校下达登记已撤销，这笔支出申请暂时没有经费卡，重新登记后再继续：' || cmsg);
    else null;
  end case;
  return new;
end $$;

-- ---------- 申报期提交课题预算：财务岗知悉 ----------
create or replace function trg_a_topic_budget() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare p project;
begin
  select * into p from project where id = new.project_id;
  if new.status = 'returned' and old.status = 'submitted' then
    perform emit_event('topic', new.project_id, 'budget_returned', 'submitted', 'returned', jsonb_build_object('year', new.year, 'note', new.return_note));
    if p.owner_id is not null then
      perform notify_user_link(p.owner_id, format('课题「%s」%s 年度预算已退回：%s。请在课题页修改后重新提交', p.name, new.year, coalesce(new.return_note, '')), '#/project/' || p.id, null);
    end if;
  elsif new.status = 'draft' and old.status = 'submitted' then
    perform emit_event('topic', new.project_id, 'budget_withdrawn', 'submitted', 'draft', jsonb_build_object('year', new.year));
    perform notify_role('finance', format('课题「%s」撤回了 %s 年度已提交的预算', p.name, new.year));
  elsif new.status = 'submitted' and old.status is distinct from 'submitted' then
    perform emit_event('topic', new.project_id, 'budget_submitted', old.status, 'submitted', jsonb_build_object('year', new.year));
  end if;
  return null;
end $$;

create or replace function h_on_budget_submitted(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; yr int := (e.data->>'year')::int; st text; n int; tot int;
begin
  select stage into st from budget_year where year = yr;
  if st is distinct from 'declare' then return; end if;   -- 核定以后的补交由 notify_topic_review 通知
  select * into p from project where id = e.obj_id;
  select count(distinct coalesce(q.parent_id, q.id)) into n from project_budget b join project q on q.id = b.project_id where b.year = yr and b.status = 'submitted';
  select count(*) into tot from project where layer = 'big' and active and kind <> 'public' and not proposed;
  perform notify_user_link(u.id, format('课题「%s」提交了 %s 年度预算（申报期内已提交 %s 个课题，在用课题共 %s 个）', p.name, yr, n, tot), '#/budget/' || yr, null)
    from app_user u where u.role = 'finance' and u.active;
end $$;

-- ---------- 设备行资源计划：资源管理岗知悉 ----------
create or replace function save_line_items(p_line uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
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
  perform emit_event('budget_line', p_line, 'items_saved', null, null, jsonb_build_object('year', yr, 'count', k, 'total', total));
  return jsonb_build_object('total', total, 'cap', cap, 'over', total > coalesce(cap, 0));
end $$;

create or replace function h_on_budget_line(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l record; who uuid;
begin
  select pl.purpose, b.year, p.name pname, p.id pid into l
    from project_budget_line pl join project_budget b on b.id = pl.budget_id join project p on p.id = b.project_id where pl.id = e.obj_id;
  if not found then return; end if;
  if e.event = 'unrejected' then
    for who in select line_owners(e.obj_id) loop
      perform notify_user_link(who, format('课题「%s」%s 年度预算行「%s」的驳回已撤销，这一行恢复为待核算', l.pname, l.year, l.purpose), '#/project/' || l.pid, null);
    end loop;
  elsif e.event = 'items_saved' then
    perform notify_perm('resource.manage', format('课题「%s」%s 年度设备行「%s」的资源计划有更新：%s 项，合计 %s 元。到货后请在资源页登记',
      l.pname, l.year, l.purpose, e.data->>'count', h_money(coalesce((e.data->>'total')::numeric, 0))));
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('budget_line', 'unrejected', 'h_on_budget_line', 'h：撤销驳回通知课题负责人'),
  ('budget_line', 'items_saved', 'h_on_budget_line', 'h：设备行资源计划更新告诉资源管理岗'),
  ('budget_year', 'opened', 'h_on_budget_year', 'h：启动新年度通知各课题负责人，带截止日'),
  ('budget_year', 'due_changed', 'h_on_budget_year', 'h：申报截止日改动通知各课题负责人'),
  ('topic', 'cap_set', 'h_on_topic_cap', 'h：直接设上限通知课题负责人'),
  ('topic', 'budget_submitted', 'h_on_budget_submitted', 'h：申报期提交预算告诉财务岗'),
  ('fund_card', 'moved', 'h_on_fund_card', 'h：改卡归属通知新旧项目负责人'),
  ('fund_card', 'cutoff_earlier', 'h_on_fund_card', 'h：截止日提前通知在途支出的申请人'),
  ('fund_project', 'created', 'h_on_fund_project', 'h：新建项目通知负责人'),
  ('fund_project', 'updated', 'h_on_fund_project', 'h：修改项目通知负责人'),
  ('fund_project', 'owner_changed', 'h_on_fund_project', 'h：换负责人通知新旧负责人'),
  ('petty_cash', 'withdrawn', 'h_on_petty_withdrawn', 'h：撤回备用金告诉中心负责人'),
  ('reimb_ruling', 'created', 'h_on_ruling', 'h：学校答复不可报通知在途的同类申请人')
on conflict (obj_kind, event, handler) do nothing;
