-- 担保人不必是中心的人，写名字就行。
--   以前研究单元的投稿只能从登记过资格的人里选，只有中心以外的投稿能写名字。现在哪一种都能写。
--   写的名字正好是登记过资格的人，就算选了这个人，照样占名额、照样通知；其余的只记名字，同一个名字一轮最多 2 篇。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/director.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0798：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', $x$  if p_sponsor is null then
    if nm is null then$x$, $x$  -- 写的名字是登记过资格的人：算选了这个人
  if p_sponsor is null and nm is not null then
    select min(k.user_id::text)::uuid into p_sponsor from arr_sponsor k join app_user u on u.id = k.user_id left join person p on p.user_id = u.id
      where k.qualified and u.active and arr_norm(nm) in (arr_norm(u.name), arr_norm(p.name), arr_norm(nullif(p.name_en, ''))) having count(distinct k.user_id) = 1;
  end if;
  if p_sponsor is null then
    if nm is null then$x$);
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', $x$    if r.project_id is not null then raise exception '研究单元的投稿，担保人从登记过资格的人里选'; end if;
$x$, $x$    -- 研究单元的投稿也可以只写名字
$x$);
do $$
declare d text := pg_get_functiondef('assign_arr(uuid,uuid,text)'::regprocedure); x text;
begin
  if position('只写名字的，以前自己请好的退掉' in d) > 0 then return; end if;
  x := regexp_replace(d, '    if exists \(select 1 from app_user u left join person p on p\.user_id = u\.id where u\.active.*?还没有登记资格的，先在设置里登记'', nm; end if;\n', '');
  if x = d then raise exception '0798：找不到「在系统里」那一段'; end if;
  d := x;
  x := replace(d, 'insert into arr_claim (cycle, reg_id, sponsor_name, asked_by, status, decided_at) values (r.cycle, r.id, nm, app_uid(), ''agreed'', now()) returning id into cid;',
    '-- 只写名字的，以前自己请好的退掉
    if r.project_id is not null then update arr_claim set status = ''withdrawn'', note = ''担保改由中心分配'' where cycle = r.cycle and project_id = r.project_id and reg_id is null and status = ''agreed''; end if;
    insert into arr_claim (cycle, project_id, reg_id, sponsor_name, asked_by, status, decided_at) values (r.cycle, r.project_id, r.id, nm, app_uid(), ''agreed'', now()) returning id into cid;');
  if x = d then raise exception '0798：找不到记名字的那一句'; end if;
  execute x;
end $$;
