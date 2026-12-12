-- 联动修补第二轮 z 线：四处真错 + D1
--   一、网站论文 PR：录用时成果发的是 achievement.created（to_state accepted），撤回后接回发 achievement.restored，
--       原来只订了 accepted，实际不排队。改订 created / restored；同一成果只提一次 PR（排队中、PR 开着或已合并的不再排）。
--   二、到货入库：resource_stock 的课题由支出申请带出，申请没挂课题时为空，课题负责人收不到到货通知，
--       填了在用研究单元的还会报错。trg_stock_unit 在课题为空时按资源计划所在预算行的课题补上（研究单元行取上级课题），
--       再不行按在用研究单元的上级课题补，补不上不拦。
--   三、铸实际币：只按成果核对时（含）之前的投入铸，核对之后才投入的不算。
--   四、反馈回复：采纳币等关闭真正发到 GitHub（反馈转为 closed）后再发，由 feedback.closed 事件处理；已关闭或正在关闭的不能再关。
--   五、D1：按身份定期发的名义币停发，规则参数 coin_salary_on 设为 off；函数保留，已发的不收回。
--       每日卡片「昨天得」没有补这一项：停发后恒为 0，等哪天重开时再补。

-- ---------- 一、网站论文 ----------
create or replace function site_on_accepted(e object_event) returns void
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  if e.obj_id is null then return; end if;
  if e.obj_kind = 'achievement' and e.event = 'created' and e.to_state is distinct from 'accepted' then return; end if;
  a := e.obj_id;
  -- outcome.accepted：obj_id 可能是成果等级，取它挂的成果
  if e.obj_kind = 'outcome' and not exists (select 1 from achievement where id = a) then
    select achievement_id into a from outcome where id = e.obj_id;
  end if;
  if a is null or not exists (select 1 from achievement where id = a and site_paper_slug is null) then return; end if;
  if exists (select 1 from site_change where kind = 'paper_add' and obj_id = a and state in ('waiting', 'queued', 'pr_open', 'merged')) then return; end if;
  perform site_enqueue('paper_add', 'achievement', a, e.id);
end $$;
revoke all on function site_on_accepted(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('achievement', 'created', 'site_on_accepted', '中心网站：录用后加论文条目'),
  ('achievement', 'restored', 'site_on_accepted', '中心网站：撤回的成果接回后加论文条目')
on conflict do nothing;

-- ---------- 二、到货的课题 ----------
create or replace function trg_stock_unit() returns trigger
language plpgsql security definer set search_path = public as $$
declare topic uuid;
begin
  if new.line_item_id is not null and (new.project_id is null or new.budget_line_id is null) then
    select coalesce(case when p.layer = 'paper' then p.parent_id end, b.project_id), l.id into topic, new.budget_line_id
    from budget_line_item i join project_budget_line l on l.id = i.line_id join project_budget b on b.id = l.budget_id
    left join project p on p.id = b.project_id
    where i.id = new.line_item_id;
    new.project_id := coalesce(new.project_id, topic);
  end if;
  if new.project_id is null and new.unit_id is not null then
    select parent_id into new.project_id from project where id = new.unit_id and layer = 'paper';
  end if;
  if new.unit_id is not null and new.project_id is not null
     and not exists (select 1 from project p where p.id = new.unit_id and p.layer = 'paper' and p.parent_id = new.project_id) then
    raise exception '在用的研究单元须是该设备所属课题下的研究单元';
  end if;
  return new;
end $$;

-- ---------- 三、只按核对前的投入铸币 ----------
create or replace function coin_mint_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare rate numeric := nullif((select value #>> '{}' from token_param where key = 'rate'), '')::numeric; lv jsonb := (select value from token_param where key = 'levels');
  o record; m record; k numeric; amt numeric; n int := 0; v uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if rate is null or rate <= 0 then return 0; end if;
  for o in select x.id, x.project_id, x.level, x.checked_at, p.name as pname, a.title from outcome x join project p on p.id = x.project_id left join achievement a on a.id = x.achievement_id
           where x.checked_at is not null and not x.rejected and x.withdrawn_at is null loop
    k := case o.level when 1 then coalesce((lv ->> 'r1')::numeric, 1) else coalesce((lv ->> ('l' || o.level))::numeric, 0) end;
    if k <= 0 then continue; end if;
    -- 成果核对之后才投入的不算
    for m in select user_id, sum(amount) c from unit_coin where project_id = o.project_id and kind = 'invest' and created_at <= o.checked_at group by user_id loop
      amt := round(m.c * rate * k, 2);
      if amt <= 0 then continue; end if;
      -- 原来按「研究单元 + 级别」只铸一次的旧账：同一级已铸过、又没挂成果的，不重复
      if exists (select 1 from coin_ledger where kind = 'mint' and user_id = m.user_id and project_id = o.project_id and level = o.level and outcome_id is null) then continue; end if;
      v := null;
      insert into coin_ledger (user_id, kind, amount, remain, expires_on, project_id, level, note, outcome_id)
      values (m.user_id, 'mint', amt, amt, null, o.project_id, o.level,
              left(format('研究单元「%s」%s级成果%s，按份额铸造', o.pname, o.level, coalesce('「' || o.title || '」', '')), 200), o.id)
      on conflict do nothing returning id into v;
      if v is not null then
        n := n + 1;
        perform notify_sys(m.user_id, format('铸币到账：研究单元「%s」的%s成果%s核对通过，按你投入的份额铸造实际币 %s', o.pname, (array['一级', '二级', '三级', '四级'])[o.level], coalesce('「' || left(o.title, 40) || '」', ''), amt));
        perform emit_event('outcome', o.id, 'minted', null, null, jsonb_build_object('user', m.user_id, 'amount', amt));
      end if;
    end loop;
  end loop;
  return n;
end $$;

-- ---------- 四、反馈：关闭发出后才发采纳币；已关闭的不能再关 ----------
create or replace function submit_feedback_reply(p_feedback uuid, p_body text, p_close boolean default false, p_kind text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare b text := btrim(replace(coalesce(p_body, ''), E'\r', '')); r text; f feedback; i uuid; k text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from feedback where id = p_feedback for update;
  if not found then raise exception '没有这条反馈'; end if;
  r := feedback_reply_role(p_feedback);
  if r is null then raise exception '只有这条反馈的负责人和中心负责人可以回复' using errcode = '42501'; end if;
  if b = '' then raise exception '请写下回复内容'; end if;
  if length(b) > 4000 then raise exception '回复不超过 4000 字'; end if;
  if k is not null and k not in ('fixed','adopted','wontfix','duplicate') then raise exception '关闭方式只能是已修复、已采纳、不需要改、重复'; end if;
  if k is not null and not coalesce(p_close, false) then raise exception '只有回复并关闭时选关闭方式'; end if;
  if coalesce(p_close, false) and f.status = 'closed' then raise exception '这条反馈已经关闭，只能回复，不能再关'; end if;
  if coalesce(p_close, false) and f.status = 'closing' then raise exception '这条反馈正在关闭，等发到 GitHub 后再看'; end if;
  if coalesce(p_close, false) then k := coalesce(k, 'fixed'); end if;
  if exists (select 1 from feedback_reply where feedback_id = p_feedback and author_id = app_uid() and body = b and created_at > now() - interval '10 minutes')
    then raise exception '刚刚提交过同样的回复'; end if;
  if (select count(*) from feedback_reply where author_id = app_uid() and created_at > now() - interval '1 hour') >= 60
    then raise exception '一小时内回复太多了，请稍后再试'; end if;
  insert into feedback_reply (feedback_id, body, close, author_id, author_role, close_kind)
  values (p_feedback, b, coalesce(p_close, false), app_uid(), r, k) returning id into i;
  if coalesce(p_close, false) then perform feedback_set_status(p_feedback, 'closing', k); end if;
  -- 采纳币不在这里发：关闭发到 GitHub、反馈转为 closed 时由 z_feedback_closed_award 发
  return i;
end $$;

create or replace function z_feedback_closed_award(e object_event) returns void
language plpgsql security definer set search_path = public as $$
begin
  if e.to_state = 'closed' and e.obj_id is not null
     and exists (select 1 from feedback where id = e.obj_id and status = 'closed' and close_kind in ('fixed', 'adopted')) then
    perform feedback_adopt_award(e.obj_id);
  end if;
end $$;
revoke all on function z_feedback_closed_award(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('feedback', 'closed', 'z_feedback_closed_award', '反馈以已修复或已采纳关闭（已发到 GitHub）后发采纳币')
on conflict do nothing;

-- ---------- 五、D1：按身份定期发的名义币停发 ----------
insert into path_param (key, value) values ('coin_salary_on', '"off"')
on conflict (key) do update set value = excluded.value;
