-- n 线（第二轮联动，计划 n）：私信卡片上直接办审批、确认、表决、签署，不只限研究单元申请的同意
-- 一、能在卡片上办的几类（参数 card_act_kinds 列出开着的几类，中心负责人可减）：
--     unit_consent 研究单元申请待课题负责人同意（原有）  → approve_unit
--     req_confirm  支出申请待研究单元负责人确认          → confirm_request(…, true)
--     req_approve  支出申请待中心负责人审批              → approve_request
--     motion_vote  联席会议会外表决、研究单元立项表决    → cast_vote(…, 同意 / 反对 / 弃权)
--     term_sign    学期考核意见待考核人签署              → sign_term_review
-- 二、动作不由各办事函数一处处去写：私信入队时（outbox_act_fill，排在 outbox_before 之前）按话头认出是哪一类，
--     再在本事务里刚办到这一步的对象里找唯一对得上的一件，并核对收件人此刻确实能办；对不上、不唯一的不放按钮，照常去正则办理
-- 三、点按钮：worker 核对凭据、本单位、收件人后，以收件人身份调 card_act_do(通知编号, 选项)，由原来的办事函数照常核对权限和状态

insert into path_param (key, value) values
  ('card_act_kinds', '["unit_consent", "req_confirm", "req_approve", "motion_vote", "term_sign"]')
on conflict (key) do nothing;

create or replace function card_act_on(p_kind text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value ? p_kind from path_param where key = 'card_act_kinds'), false)
$$;

-- 支出申请在通知里的写法：「标题」金额 元
create or replace function card_act_req_key(r expense_request) returns text language sql stable as $$
  select format('「%s」%s 元', r.title, to_char(r.amount, 'FM999,999,999,990.00'))
$$;

-- 按收件人和话头认出卡片上能办的事；认不出、对不上唯一一件、收件人此刻办不了的，返回空
create or replace function card_act_of(p_user uuid, p_text text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t text := coalesce(p_text, ''); ids uuid[];
begin
  if p_user is null or t = '' then return null; end if;
  -- 支出申请待审批（中心负责人）：本事务里刚提交或刚确认、正等中心负责人的；拆成几笔的不放按钮
  if t ~ '^(超出预算，)?待审批：' and position('拆成' in t) = 0 and card_act_on('req_approve')
     and exists (select 1 from app_user u where u.id = p_user and u.active and u.role = 'director') then
    select array_agg(r.id) into ids from expense_request r
    where r.status = 'pending' and (r.step = 'director' or (r.step is null and r.card_id is not null))
      and r.requested_by is distinct from p_user
      and exists (select 1 from request_event e where e.request_id = r.id and e.at = now())
      and position(card_act_req_key(r) in t) > 0;
    if cardinality(ids) = 1 then return jsonb_build_object('kind', 'req_approve', 'id', ids[1]); end if;
    return null;
  end if;
  -- 支出申请待确认（研究单元负责人或副手，不是提交人本人）
  if t ~ '^待确认：' and card_act_on('req_confirm') then
    select array_agg(r.id) into ids from expense_request r
    where r.status = 'pending' and r.step = 'confirm' and r.requested_by is distinct from p_user
      and user_perm(p_user, 'request.confirm', r.project_id)
      and exists (select 1 from request_event e where e.request_id = r.id and e.at = now())
      and position(card_act_req_key(r) in t) > 0;
    if cardinality(ids) = 1 then return jsonb_build_object('kind', 'req_confirm', 'id', ids[1]); end if;
    return null;
  end if;
  -- 表决：本事务里刚开始表决、收件人可以投的那一份（按议题编号和题目对）
  if t ~ '^(联席会议会外表决|研究单元立项待表决)：' and card_act_on('motion_vote') then
    select array_agg(m.id) into ids from motion m
    where m.status = 'voting' and m.online and m.vote_open_at = now()
      and position(motion_label(m) in t) > 0 and motion_can_vote(m.id, p_user);
    if cardinality(ids) = 1 then return jsonb_build_object('kind', 'motion_vote', 'id', ids[1]); end if;
    return null;
  end if;
  -- 学期考核待签署：本事务里刚起草、收件人是还没签的考核人
  if t ~ '^学期考核待签署：' and card_act_on('term_sign') then
    select array_agg(r.id) into ids from term_review r
    where r.status = 'open' and r.conclusion is not null and r.drafted_at = now() and r.drafted_by is distinct from p_user
      and exists (select 1 from term_reviewer x where x.review_id = r.id and x.user_id = p_user and x.signed_at is null);
    if cardinality(ids) = 1 then return jsonb_build_object('kind', 'term_sign', 'id', ids[1]); end if;
    return null;
  end if;
  return null;
end $$;
revoke all on function card_act_of(uuid, text) from public;

-- 入队时补上动作和对象（只管私信；已带动作的、卡片版式的、原地改的不动）
create or replace function trg_outbox_act_fill() returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb;
begin
  if new.user_id is null or new.payload ? 'act' or new.payload ? 'card' or new.payload ? 'edit_of'
     or new.target in ('group', 'assist') or new.target ~ '^oc_' then return new; end if;
  a := card_act_of(new.user_id, new.payload->>'text');
  if a is null then return new; end if;
  new.payload := new.payload || jsonb_build_object('act', a);
  if new.obj_kind is null then
    new.obj_kind := case a->>'kind' when 'req_confirm' then 'expense' when 'req_approve' then 'expense'
                                    when 'motion_vote' then 'motion' when 'term_sign' then 'term_review' end;
    new.obj_id := (a->>'id')::uuid;
  end if;
  return new;
end $$;
drop trigger if exists outbox_act_fill on feishu_outbox;
create trigger outbox_act_fill before insert on feishu_outbox for each row execute function trg_outbox_act_fill();

-- 卡片上点了：以收件人身份办。只认发给本人、带动作的那条通知；选项按类核对；办完记下，定时任务不再改第二次
create or replace function card_act_do(p_msg bigint, p_choice text default 'yes') returns text
language plpgsql security definer set search_path = public as $$
declare o feishu_outbox; a jsonb; k text; c text := coalesce(nullif(btrim(p_choice), ''), 'yes'); id uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into o from feishu_outbox where feishu_outbox.id = p_msg and user_id = app_uid() and payload ? 'act' for update;
  if not found then raise exception '找不到这条通知，请到正则里办理'; end if;
  a := o.payload->'act'; k := a->>'kind';
  if not card_act_on(k) then raise exception '这张卡片上的事项不能在这里办，请到正则里办理'; end if;
  id := coalesce(a->>'id', a->>'unit')::uuid;
  if k = 'motion_vote' then
    if c not in ('yes', 'no', 'abstain') then raise exception '选项只有同意、反对、弃权'; end if;
  elsif c <> 'yes' then raise exception '这张卡片上只能同意，其余请到正则里办理';
  end if;
  case k
    when 'unit_consent' then perform approve_unit(id);
    when 'req_confirm' then perform confirm_request(id, true, null);
    when 'req_approve' then perform approve_request(id);
    when 'motion_vote' then perform cast_vote(id, c);
    when 'term_sign' then perform sign_term_review(id);
    else raise exception '这张卡片上的事项不能在这里办，请到正则里办理';
  end case;
  update feishu_outbox set closed_at = coalesce(closed_at, now()) where feishu_outbox.id = p_msg;
  return case k
    when 'unit_consent' then '你已同意'
    when 'req_confirm' then '你已确认'
    when 'req_approve' then '你已批准'
    when 'motion_vote' then '你已投票：' || case c when 'yes' then '同意' when 'no' then '反对' else '弃权' end
    when 'term_sign' then '你已签署' end;
end $$;
select expose('card_act_do(bigint, text)');

-- 中心负责人可减少能在卡片上办的几类（减掉的照常去正则办理）
create or replace function set_card_act_kinds(p_kinds text[]) returns void language plpgsql security definer set search_path = public as $$
declare bad text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人设置' using errcode = '42501'; end if;
  select x into bad from unnest(coalesce(p_kinds, '{}')) x where x not in ('unit_consent', 'req_confirm', 'req_approve', 'motion_vote', 'term_sign') limit 1;
  if bad is not null then raise exception '没有这一类：%', bad; end if;
  update path_param set value = to_jsonb(coalesce(p_kinds, '{}')) where key = 'card_act_kinds';
end $$;
select expose('set_card_act_kinds(text[])');

create or replace view api.card_act_setting as
  select coalesce((select array_agg(x) from path_param p, jsonb_array_elements_text(p.value) x where p.key = 'card_act_kinds'), '{}') as kinds,
         (app_role() = 'director') as can_set
  where app_role() is not null;
grant select on api.card_act_setting to app_api;
