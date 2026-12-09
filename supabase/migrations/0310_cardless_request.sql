-- 0310 核算完成后、学校下达登记卡号之前，课题照样可以提交支出申请（中心负责人 2026-12-09 定）
--   核算（第 04 步）只把预算行放到「项目 · 科目」上，经费卡到第 06 步学校下达后再挂。课题核算完成就可以提交明细，
--   财务岗决定批不批。
--   一、expense_request.card_id 可以为空，加 fund_project_id：没挂卡的申请记在放法的项目 · 科目上。两者至少有一个。
--   二、submit_project_request：挂了卡的份都用不上时，找这一行放在项目 · 科目上、还没挂卡、剩余（放的数减去已用）
--       够这笔的一份，按它提交，card_id 为空。不走紧急通道（紧急通道直接承诺，要卡）；超出预算的也不行（超预算批准时要加到卡上）。
--       已用按 v_alloc 算：v_line_use 末尾加 fund_project_id，没挂卡的申请对到同一行、同一项目 · 科目、同样没挂卡的那一份。
--   三、没挂卡的申请不占任何经费卡：avail、card_spent、v_flow 都按 card_id 算，空的对不上任何卡。
--   四、批准（承诺到卡上）要卡：approve_request 直接承诺的（没有 step 的公共课题）、超预算要加到卡上的，和 check_request 通过，
--       遇到没挂卡的一律拒绝：「该预算行还没有经费卡，学校下达登记卡号后再批」。研究单元负责人确认、中心负责人审批
--       （不超预算的那一步只是转给财务岗）、各环节驳回照旧。挂卡之后的转换另做（登记卡号是后面的一步）。
--   五、api.request 末尾加 fund_project_id、fund_project_name，页面上没卡的显示项目。

-- ---------- 一、expense_request ----------
alter table expense_request alter column card_id drop not null;
alter table expense_request add column fund_project_id uuid references fund_project;
alter table expense_request add constraint expense_request_card_or_project check (card_id is not null or fund_project_id is not null);
create index on expense_request (fund_project_id) where fund_project_id is not null;

-- ---------- 二、已用：v_line_use 末尾加项目，v_alloc 没挂卡的份按项目 · 科目对 ----------
create or replace view v_line_use as
SELECT r.budget_line_id AS line_id,
    r.card_id,
    r.subject_id,
        CASE
            WHEN (r.status = 'posted'::text) THEN COALESCE(v.amount, r.amount)
            ELSE r.amount
        END AS amt,
    (r.status = 'posted'::text) AS posted,
    (r.status = 'pending'::text) AS pending,
    v.posted_on,
    r.fund_project_id
   FROM (expense_request r
     LEFT JOIN voucher v ON ((v.request_id = r.id)))
  WHERE ((r.budget_line_id IS NOT NULL) AND (r.status = ANY (ARRAY['pending'::text, 'committed'::text, 'at_school'::text, 'returned'::text, 'posted'::text])))
UNION ALL
 SELECT x.line_id, NULL::uuid AS card_id, NULL::uuid AS subject_id, x.amount AS amt, true AS posted, false AS pending, (x.at AT TIME ZONE 'Asia/Shanghai')::date AS posted_on,
    NULL::uuid AS fund_project_id
   FROM budget_coin_exchange x;

create or replace view v_alloc as
  select a.id, a.line_id, a.card_id, a.subject_id, a.amount,
         coalesce(sum(u.amt), 0) as used, coalesce(sum(u.amt) filter (where u.posted), 0) as actual,
         a.fund_project_id
  from budget_allocation a left join v_line_use u on u.line_id = a.line_id and u.subject_id = a.subject_id
       and (u.card_id = a.card_id or (a.card_id is null and u.card_id is null and u.fund_project_id = a.fund_project_id))
  group by a.id;

-- ---------- 五、api.request 末尾加项目 ----------
create or replace view api.request as
SELECT r.id,
    r.code,
        CASE
            WHEN can_see_card(r.card_id) THEN r.card_id
            ELSE NULL::uuid
        END AS card_id,
    r.subject_id,
    r.expense_type_id,
    r.title,
    r.amount,
    r.eta_date,
    r.emergency,
    r.status,
    r.requested_by,
    r.approved_by,
    r.created_at,
    r.updated_at,
    p.path,
    p.stage,
    p.stages,
    v.posted_on,
    v.amount AS posted_amount,
    v.voucher_no,
    r.morningstar_quota_id,
    r.split_group,
    r.project_id,
    r.budget_line_id,
    r.step,
    r.over_amount,
    r.self_confirmed,
    r.return_note,
    j.name AS project_name,
    bl.purpose AS line_purpose,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = r.requested_by)) AS requester_name,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = r.confirmed_by)) AS confirmed_by_name,
    ( SELECT app_user.name
           FROM app_user
          WHERE (app_user.id = r.checked_by)) AS checked_by_name,
    ((r.status = 'pending'::text) AND (r.step = 'confirm'::text) AND (r.requested_by IS DISTINCT FROM app_uid()) AND has_perm('request.confirm'::text, r.project_id)) AS can_confirm,
    r.school_name,
    r.school_code,
    r.fund_project_id,
    fp.name AS fund_project_name
   FROM (((((expense_request r
     LEFT JOIN procurement p ON ((p.request_id = r.id)))
     LEFT JOIN voucher v ON ((v.request_id = r.id)))
     LEFT JOIN project j ON ((j.id = r.project_id)))
     LEFT JOIN project_budget_line bl ON ((bl.id = r.budget_line_id)))
     LEFT JOIN fund_project fp ON ((fp.id = r.fund_project_id)))
  WHERE ((r.requested_by = app_uid()) OR can_see_card(r.card_id) OR (EXISTS ( SELECT 1
           FROM morningstar_quota q
          WHERE ((q.id = r.morningstar_quota_id) AND (q.leader_id = app_uid())))) OR ((r.project_id IS NOT NULL) AND (can_manage_project(r.project_id) OR has_perm('request.confirm'::text, r.project_id))));

-- ---------- 二、四：改原有函数（按原文替换，改不上就报错） ----------
do $mig$
declare r record; d text; n text;
begin
  for r in select * from (values
    (1, 'public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)', $a$declare wm text := '';$a$,
        $a$declare nfp uuid; nsub uuid; et expense_type; wm text := '';$a$),
    (2, 'public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)',
        $a$  if pick is null then
    if why = '' then raise exception '拦截：该预算行尚未下达至经费卡，请联系财务岗'; end if;$a$,
        $a$  if pick is null then
    -- 还没挂卡的份（核算放在项目 · 科目上，学校还没下达卡号）：剩余够的照样提交，批准时须有卡
    select a.fund_project_id, a.subject_id into nfp, nsub from v_alloc a
    where a.line_id = p_line and a.card_id is null and ov = 0 and a.amount - a.used >= p_amount
    order by a.amount - a.used desc, a.fund_project_id, a.subject_id limit 1;
  end if;
  if pick is null and nfp is null then
    if why = '' and exists (select 1 from budget_allocation where line_id = p_line and card_id is null) then
      raise exception '拦截：该预算行放到项目·科目上的数剩余不足 %，请联系财务岗', p_amount;
    end if;
    if why = '' then raise exception '拦截：该预算行尚未下达至经费卡，请联系财务岗'; end if;$a$),
    (3, 'public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid)',
        $a$  rid := submit_request(pick.card_id, pick.subject_id, p_type, p_title, p_amount, p_eta, p_emergency, p_path);$a$,
        $a$  if pick is null then
    if p_emergency then raise exception '拦截：该预算行还没有经费卡，不能走紧急通道'; end if;
    select * into et from expense_type where id = p_type;
    if et.required_path is not null and p_path is distinct from et.required_path then
      raise exception '拦截：「%」须通过%办理', et.name, et.required_path;
    end if;
    if p_path = '直采' and p_amount > 50000 then raise exception '拦截：直采单件上限 5 万，请改用分散采购'; end if;
    insert into expense_request (card_id, fund_project_id, subject_id, expense_type_id, title, amount, eta_date, emergency, status, requested_by)
    values (null, nfp, nsub, p_type, p_title, p_amount, p_eta, false, 'pending', me)
    returning id into rid;
    if p_path is not null then
      insert into procurement (request_id, path, stages) values (rid, p_path, case p_path when '分散采购' then 6 else 4 end);
    end if;
    perform log_event(rid, 'submit', '该预算行还没有经费卡，学校下达登记卡号后再批');
  else
    rid := submit_request(pick.card_id, pick.subject_id, p_type, p_title, p_amount, p_eta, p_emergency, p_path);
  end if;$a$),
    (4, 'public.approve_request(uuid)', $a$  perform lock_card(r.card_id);$a$,
        $a$  if r.card_id is not null then perform lock_card(r.card_id); end if;$a$),
    (5, 'public.approve_request(uuid)', $a$  if r.step is null then
    a := avail(r.card_id, r.subject_id);$a$,
        $a$  if r.step is null then
    if r.card_id is null then raise exception '该预算行还没有经费卡，学校下达登记卡号后再批'; end if;
    a := avail(r.card_id, r.subject_id);$a$),
    (6, 'public.approve_request(uuid)', $a$  if need > 0 then
    y := lock_year(l.year);$a$,
        $a$  if need > 0 then
    if r.card_id is null then raise exception '该预算行还没有经费卡，学校下达登记卡号后再批'; end if;
    y := lock_year(l.year);$a$),
    (7, 'public.check_request(uuid, boolean, text)', $a$  perform lock_card(r.card_id);$a$,
        $a$  if r.card_id is not null then perform lock_card(r.card_id); end if;$a$),
    (8, 'public.check_request(uuid, boolean, text)', $a$    perform sod_self('request.process', r.requested_by, '支出申请');$a$,
        $a$    if r.card_id is null then raise exception '该预算行还没有经费卡，学校下达登记卡号后再批'; end if;
    perform sod_self('request.process', r.requested_by, '支出申请');$a$),
    (9, 'public.trg_notify_request()', $a$(select name from fund_card where id = r.card_id)$a$,
        $a$coalesce((select name from fund_card where id = r.card_id), (select name from fund_project where id = r.fund_project_id) || '，还没有经费卡')$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0310：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $mig$;
