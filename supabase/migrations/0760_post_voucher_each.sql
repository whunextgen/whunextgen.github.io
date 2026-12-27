-- 0760 几笔一起入账：逐笔办，能办的照常入，没办成的逐笔写明原因（原来的 post_vouchers 一笔不成整批都不入，照旧能用）
--   每一笔仍调 post_voucher：状态、可用额度、权限的规矩都在那里，一条不变；这里只逐笔核对填没填全，并把原因交回页面
--   返回 {"ok":[编号…],"bad":[{"id":编号,"why":原因}…]}
-- 可重跑，不改动现有数据
-- 指南：已同步（web/src/guide.tsx「财务六页」：一起入账）
create or replace function post_voucher_each(p_rows jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare e record; ok jsonb := '[]'; bad jsonb := '[]'; why text;
begin
  perform need_role('finance');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception '无待入账单据'; end if;
  if jsonb_array_length(p_rows) > 200 then raise exception '单次最多入账 200 笔'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x group by x ->> 'id' having count(*) > 1) then raise exception '同一张单据写了两行'; end if;
  -- 按经费卡的先后锁，两个人同时各入一批也不会互相等死
  for e in select x.v ->> 'id' as id, x.v ->> 'posted_on' as posted_on, x.v ->> 'amount' as amount, nullif(btrim(coalesce(x.v ->> 'voucher_no', '')), '') as voucher_no
      from jsonb_array_elements(p_rows) with ordinality x(v, n) left join expense_request r on r.id::text = x.v ->> 'id' order by r.card_id nulls last, x.n loop
    why := null;
    begin
      if not exists (select 1 from expense_request where id::text = e.id) then raise exception '申请不存在'; end if;
      if nullif(btrim(e.posted_on), '') is null then raise exception '没填入账日期'; end if;
      if coalesce(nullif(btrim(e.amount), '')::numeric, 0) <= 0 then raise exception '入账金额须大于 0'; end if;
      perform post_voucher(e.id::uuid, e.posted_on::date, e.amount::numeric, e.voucher_no);
    exception
      when raise_exception then why := sqlerrm;
      when data_exception then why := '日期或金额写得不对';
      when integrity_constraint_violation then why := '没有保存：' || sqlerrm; end;
    if why is null then ok := ok || to_jsonb(e.id); else bad := bad || jsonb_build_object('id', e.id, 'why', why); end if;
  end loop;
  return jsonb_build_object('ok', ok, 'bad', bad);
end $$;

insert into rbac_fn (fn, perm) select 'post_voucher_each', perm from rbac_fn where fn = 'post_vouchers' on conflict do nothing;
select expose('post_voucher_each(jsonb)');
