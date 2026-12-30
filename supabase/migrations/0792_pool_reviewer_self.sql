-- 0792 互审人由申请人自己填（中心负责人 2026-12-30）
--   从作者里定审稿人的投稿池（reviewer_mode = author，如 ICML）：互审人写在申请里，由申请人从标了有审稿资格的作者里选，中心不分配。ARR 的担保人照旧由中心分配。
--   一、还是记在 arr_claim，一份申请一条在用的；多记一列 person_id，数篇数时按人数，没有编号的按写的名字数。以前已经定好的留着。
--   二、步骤仍是四步，第 2 步是「填互审人」，由申请人办。没填也能通过；没填不能登记投稿编号；登记编号以后不能换。作者都没有审稿资格的，跳过这一步，照旧受 none_cap 限制。
--   三、换互审人不用重新决定，换过谁留在 arr_claim 和审计里。改作者时，原来那位还是有资格的作者就留着，不是了就退出来重填。
--   四、一个人在一个池子里最多互审 reviewer_cap 篇，待决定、已通过、已退回的申请都算；数之前锁住投稿池那一行，几个人同时填也数得准。
--   五、register_arr 的参数不变：authors 里那一位写 "reviewer": true；一位都没写这个键的（旧写法），原来填的不动。另有 set_arr_reviewer 单独改这一项。
--   六、申请人填了别人，告诉那个人一次（info）；那个人说做不了的，请申请人另填（action）。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、director.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0792：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、记在哪里 ----------
alter table arr_claim add column if not exists person_id uuid references person(id);
comment on column arr_claim.person_id is '互审人的人员编号（作者里选的）；担保人看 sponsor_id';
update arr_claim c set person_id = p.id from arr_cycle y, person p where y.name = c.cycle and y.reviewer_mode = 'author' and c.person_id is null and p.user_id = c.sponsor_id;
update arr_claim c set person_id = a.person_id from arr_cycle y, arr_reg_author a
  where y.name = c.cycle and y.reviewer_mode = 'author' and c.person_id is null and c.sponsor_id is null and a.reg_id = c.reg_id and a.person_id is not null and arr_norm(a.name) = arr_norm(c.sponsor_name);

-- 这个人在这个池子里填了几篇，p_not 那一篇不算。两边都有人员编号的按编号认，否则按名字认
create or replace function arr_reviewer_count(p_cycle text, p_person uuid, p_name text, p_not uuid default null) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from arr_claim c join arr_registration r on r.id = c.reg_id left join person p on p.id = c.person_id left join app_user u on u.id = c.sponsor_id
  where c.cycle = p_cycle and c.status in ('pending', 'agreed') and r.status in ('pending', 'approved', 'returned') and r.id is distinct from p_not
    and case when c.person_id is not null and p_person is not null then c.person_id = p_person else arr_norm(coalesce(p.name, c.sponsor_name, u.name)) = arr_norm(p_name) end $$;
-- 能填的人：有审稿资格的作者。还能审几篇只给看得到整个池子的人
create or replace function arr_reviewers(p_reg uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('person_id', a.person_id, 'user_id', p.user_id, 'name', a.name,
    'left', case when arr_pool_all(r.cycle) then greatest(0, c.reviewer_cap - arr_reviewer_count(c.name, a.person_id, a.name, r.id)) end)) order by a.ord)
  from arr_registration r join arr_cycle c on c.name = r.cycle and c.reviewer_mode = 'author' join arr_reg_author a on a.reg_id = r.id and a.eligible left join person p on p.id = a.person_id
  where r.id = p_reg and (arr_pool_all(r.cycle) or arr_can_edit(r)) $$;
-- 这一篇的互审人；他在这个池子里共几篇，只给看得到整个池子的人
create or replace function arr_reviewer_of(p_reg uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('person_id', k.person_id, 'name', w.nm, 'n', case when arr_pool_all(r.cycle) then arr_reviewer_count(r.cycle, k.person_id, w.nm) end, 'cap', c.reviewer_cap))
  from arr_registration r join arr_cycle c on c.name = r.cycle and c.reviewer_mode = 'author' join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    left join person p on p.id = k.person_id left join app_user u on u.id = k.sponsor_id cross join lateral (select coalesce(p.name, k.sponsor_name, u.name) as nm) w
  where r.id = p_reg and arr_can_see(r) $$;
-- 互审的日子，写成「2 月 24 日到 3 月 16 日」；池子没写、或不是两个日期的，不写
create or replace function arr_review_days(p_cycle text) returns text language sql stable security definer set search_path = public as $$
  select to_char(m[1]::date, 'FMMM" 月 "FMDD" 日到 "') || to_char(m[2]::date, 'FMMM" 月 "FMDD" 日"') from arr_cycle c, jsonb_array_elements(c.dates) d,
    regexp_match(d->>'when', '^(\d{4}-\d\d-\d\d) 到 (\d{4}-\d\d-\d\d)$') m where c.name = p_cycle and d->>'label' = '互审' and m is not null limit 1 $$;

-- ---------- 二、填、换、去掉。调用的人先锁好这份申请 ----------
create or replace function arr_set_reviewer(p_reg uuid, p_person uuid, p_name text) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle; k arr_claim; a record; n int; cid uuid; days text;
begin
  select * into r from arr_registration where id = p_reg;
  select * into cy from arr_cycle where name = r.cycle;
  if cy.reviewer_mode <> 'author' then raise exception '这个投稿池不用填互审人'; end if;
  select * into k from arr_claim where reg_id = r.id and status in ('pending', 'agreed') for update;
  if p_person is null and nullif(btrim(coalesce(p_name, '')), '') is null then
    if k.id is null then return; end if;
    if arr_number(r) is not null then raise exception '投稿编号已经登记，互审人不能再换'; end if;
    update arr_claim set status = 'withdrawn', decided_at = now(), note = '互审人去掉了' where id = k.id;
    return;
  end if;
  select x.person_id, x.name, x.eligible, p.user_id into a from arr_reg_author x left join person p on p.id = x.person_id
    where x.reg_id = r.id and case when p_person is null then arr_norm(x.name) = arr_norm(p_name) else x.person_id = p_person end order by x.ord limit 1;
  if not found then raise exception '互审人要从这篇稿子的作者里选'; end if;
  if a.eligible is distinct from true then raise exception '% 没有标「有审稿资格」，不能填为互审人', a.name; end if;
  if k.id is not null and (case when k.person_id is not null and a.person_id is not null then k.person_id = a.person_id else arr_norm(coalesce(k.sponsor_name, (select name from app_user where id = k.sponsor_id))) = arr_norm(a.name) end) then return; end if;
  if k.id is not null and arr_number(r) is not null then raise exception '投稿编号已经登记，互审人不能再换'; end if;
  perform 1 from arr_cycle where name = r.cycle for no key update;   -- 一个一个来，篇数才数得准
  n := arr_reviewer_count(r.cycle, a.person_id, a.name, r.id);
  if n >= cy.reviewer_cap then raise exception '% 在「%」已经是 % 篇的互审人，一个人最多 % 篇，请换一位', a.name, arr_title(r.cycle), n, cy.reviewer_cap; end if;
  if k.id is not null then update arr_claim set status = 'withdrawn', decided_at = now(), note = format('互审人换成 %s', a.name) where id = k.id; end if;
  insert into arr_claim (cycle, project_id, reg_id, sponsor_id, sponsor_name, person_id, asked_by, status, decided_at)
    values (r.cycle, r.project_id, r.id, a.user_id, case when a.user_id is null then a.name end, a.person_id, app_uid(), 'agreed', now()) returning id into cid;
  if a.user_id is not null and a.user_id is distinct from app_uid() then
    days := arr_review_days(r.cycle);
    perform notice('submission:info', a.user_id::text, format('你被填为《%s》的 %s 互审人%s。', case when length(r.title) > 60 then left(r.title, 59) || '…' else r.title end, cy.venue, coalesce('，' || days || '审稿', '')),
      '#/outcome/arr/' || r.id, null, null, 'claim:' || cid);
  end if;
end $$;
-- 申请交上来：写了互审人的照写的办；没写的，原来那位还能审就留着，不能了就退出来
create or replace function arr_sync_reviewer(p_reg uuid, p_said boolean, p_person uuid, p_name text) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; k arr_claim; nm text;
begin
  if p_said then perform arr_set_reviewer(p_reg, p_person, p_name); return; end if;
  select * into k from arr_claim where reg_id = p_reg and status in ('pending', 'agreed') for update;
  if k.id is null then return; end if;
  nm := coalesce((select name from person where id = k.person_id), k.sponsor_name, (select name from app_user where id = k.sponsor_id));
  if exists (select 1 from arr_reg_author a where a.reg_id = p_reg and a.eligible and case when a.person_id is not null and k.person_id is not null then a.person_id = k.person_id else arr_norm(a.name) = arr_norm(nm) end) then return; end if;
  select * into r from arr_registration where id = p_reg;
  if arr_number(r) is not null then raise exception '投稿编号已经登记，互审人 % 要留在作者里，并标着有审稿资格', nm; end if;
  update arr_claim set status = 'withdrawn', decided_at = now(), note = '不再是有审稿资格的作者' where id = k.id;
end $$;
-- 单独填、换这一项：通过以后也可以，不用重新决定；到登记投稿编号为止
create or replace function set_arr_reviewer(p_id uuid, p_person uuid default null, p_name text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
  select * into r from arr_registration where id = p_id for update;
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '互审人由申请的负责人填' using errcode = '42501'; end if;
  select * into cy from arr_cycle where name = r.cycle;
  if cy.reviewer_mode <> 'author' then raise exception '这个投稿池不用填互审人'; end if;
  if not arr_live(r.cycle) then raise exception '「%」一轮已经结束', arr_title(r.cycle); end if;
  if r.status not in ('pending', 'approved', 'returned') then raise exception '这份申请已结束，不能再改'; end if;
  if app_role() is distinct from 'director' and not coalesce(app_now() <= cy.deadline + interval '48 hours', false) then raise exception '「%」一轮已经截稿，要改的请找中心负责人', arr_title(r.cycle); end if;
  if p_person is null and nullif(btrim(coalesce(p_name, '')), '') is null then raise exception '请选择互审人'; end if;
  perform arr_set_reviewer(r.id, p_person, p_name);
  if r.status = 'pending' then perform arr_send(r.id, r.created_by);      -- 待决定的，「决定」里写的跟着改，不另送一份
  elsif r.status = 'approved' then perform arr_unsent('arr:' || r.id); end if;   -- 还没发出的「还要填互审人」不再发
end $$;
revoke all on function arr_reviewer_count(text, uuid, text, uuid), arr_review_days(text), arr_set_reviewer(uuid, uuid, text), arr_sync_reviewer(uuid, boolean, uuid, text) from public;
select expose('set_arr_reviewer(uuid, uuid, text)');

-- ---------- 三、申请、决定、撤回 ----------
do $do$
declare f constant text := 'register_arr(uuid,uuid,text,text,text,jsonb,boolean,boolean,text,numeric,boolean,numeric,boolean,boolean,text)';
begin
  perform pg_temp.fn_sub(f, 'asks boolean; ti text;', 'asks boolean; ti text; ri int; said boolean := false;');
  perform pg_temp.fn_sub(f, $x$    if asks and nullif(x->>'eligible', '') is null$x$, $x$    if x ? 'reviewer' and cy.reviewer_mode = 'author' then
      said := true;
      if coalesce((x->>'reviewer')::boolean, false) then
        if ri is not null then raise exception '互审人只填一位'; end if;
        ri := i;
      end if;
    end if;
    if asks and nullif(x->>'eligible', '') is null$x$);
  perform pg_temp.fn_sub(f, $x$if o.status = 'approved' and not same then perform arr_free_claim$x$, $x$if o.status = 'approved' and not same and cy.reviewer_mode <> 'author' then perform arr_free_claim$x$);
  perform pg_temp.fn_sub(f, $x$  if not same then perform arr_send(r.id, app_uid()); end if;$x$, $x$  if cy.reviewer_mode = 'author' then perform arr_sync_reviewer(r.id, said, ids[ri], names[ri]); end if;
  if not same then perform arr_send(r.id, app_uid()); end if;$x$);
end $do$;
-- 「决定」的正文里写明互审人和他填了几篇
select pg_temp.fn_sub('arr_send(uuid,uuid)', $x$      (select format('从 %s 换会过来'$x$, $x$      case when cy.reviewer_mode = 'author' and not arr_none_eligible(r.id) then coalesce((select format('互审人：%s（在这个投稿池里共 %s 篇，一个人最多 %s 篇）', z.nm, arr_reviewer_count(r.cycle, z.person_id, z.nm), cy.reviewer_cap)
        from (select k.person_id, coalesce(p.name, k.sponsor_name, au.name) as nm from arr_claim k left join person p on p.id = k.person_id left join app_user au on au.id = k.sponsor_id where k.reg_id = r.id and k.status in ('pending', 'agreed')) z), '互审人：还没填，通过以后也可以填') end,
      (select format('从 %s 换会过来'$x$);
-- 退回的留着互审人，换会才退出来
select pg_temp.fn_sub('decide_arr(uuid,text,text,text,text)', $x$    perform arr_free_claim(p_id, case p_verdict when 'move' then '申请改为换会' else '申请已退回' end);$x$,
  $x$    if p_verdict = 'move' or (select reviewer_mode from arr_cycle where name = r.cycle) <> 'author' then perform arr_free_claim(p_id, case p_verdict when 'move' then '申请改为换会' else '申请已退回' end); end if;$x$);
select pg_temp.fn_sub('arr_close_round(text)', $x$    update arr_registration set status = 'expired'$x$, $x$    perform arr_free_claim(c.id, '新一轮已开启');
    update arr_registration set status = 'expired'$x$);

-- ---------- 四、第 2 步：中心不分配 ----------
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', $x$  if r.status <> 'approved' then raise exception '申请通过以后才能分配担保人'; end if;$x$, $x$  if (select reviewer_mode from arr_cycle where name = r.cycle) = 'author' then raise exception '互审人由申请人在申请里自己填，不用中心分配'; end if;
  if (select reviewer_mode from arr_cycle where name = r.cycle) = 'none' then raise exception '这个投稿池不用定审稿的人'; end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能分配担保人'; end if;$x$);
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', $x$
  -- 担保人名单以外的做法：从作者里定，或者这个会不用
  if (select reviewer_mode from arr_cycle where name = r.cycle) <> 'registry' then return arr_assign_author(r.id, p_sponsor, nm); end if;$x$, $x$
  -- 走到这里的只有担保人名单这一种$x$);
drop function if exists arr_assign_author(uuid, uuid, text);
drop function if exists arr_reviewer_used(text, uuid, text);
select pg_temp.fn_sub('withdraw_arr(uuid)', $x$  if c.status not in ('pending', 'agreed') then raise exception '这项担保已结束'; end if;$x$, $x$  if (select reviewer_mode from arr_cycle where name = c.cycle) = 'author' then raise exception '互审人由申请人自己换'; end if;
  if c.status not in ('pending', 'agreed') then raise exception '这项担保已结束'; end if;$x$);
select pg_temp.fn_sub('arr_step_lock(uuid,interval)', $x$raise exception '定了%以后才能办这一步', case cy.reviewer_mode when 'author' then '互审人' else '担保人' end; end if;$x$, $x$raise exception '%', case cy.reviewer_mode when 'author' then '先填互审人，再办这一步' else '定了担保人以后才能办这一步' end; end if;$x$);
-- 本人说做不了：编号登记以前请申请人另填，登记以后换不了
select pg_temp.fn_sub('decline_arr(uuid,text)', 'declare c arr_claim;', 'declare r arr_registration; c arr_claim;');
select pg_temp.fn_sub('decline_arr(uuid,text)', $x$  update arr_claim set status = 'declined', decided_at = now(), note = nt where id = p_id;$x$, $x$  if (select reviewer_mode from arr_cycle where name = c.cycle) = 'author' then
    select * into r from arr_registration where id = c.reg_id;
    if arr_number(r) is not null then raise exception '投稿编号已经登记，互审人不能再换，做不了的请找中心负责人'; end if;
    update arr_claim set status = 'declined', decided_at = now(), note = nt where id = p_id;
    if r.status = 'pending' then perform arr_send(r.id, r.created_by); end if;
    perform notice('submission:action', arr_person(r)::text, format('%s 做不了《%s》的互审人，请另填一位，原因点开看。', (select name from app_user where id = c.sponsor_id), left(r.title, 60)), '#/outcome/arr/' || r.id, '填写', null, 'arr:' || r.id);
    return;
  end if;
  update arr_claim set status = 'declined', decided_at = now(), note = nt where id = p_id;$x$);

-- ---------- 五、检查清单里「中心定的这位」 ----------
update arr_preset set rules = replace(rules::text, '投稿表里填的就是中心定的这位，', '投稿表里填的和正则里填的是同一位，')::jsonb where rules::text like '%投稿表里填的就是中心定的这位，%';
update arr_pool_item set explain = '投稿表里填的和正则里填的是同一位，' || substr(explain, length('投稿表里填的就是中心定的这位，') + 1) where label = '互审人' and starts_with(explain, '投稿表里填的就是中心定的这位，');

-- ---------- 六、页面读的：新列加在末尾 ----------
create or replace view api.arr_claim as
  select c.id, c.cycle, (c.cycle = arr_current()) as current, case when v.full then c.project_id end as project_id, case when v.full then p.code end as unit_code,
         case when v.full then coalesce(p.name, r.title) else r.title end as unit_name,
         c.sponsor_id, coalesce((select name from app_user where id = c.sponsor_id), c.sponsor_name) as sponsor_name, c.status,
         (select name from app_user where id = c.asked_by) as asked_by_name, c.asked_at, c.decided_at,
         case when v.full or c.status = 'declined' then c.note end as note,
         false as can_answer, coalesce(c.status in ('pending', 'agreed') and app_role() = 'director' and y.reviewer_mode is distinct from 'author', false) as can_withdraw,
         c.submission_id, (select s.title from submission s where s.id = c.submission_id) as submission_title,
         coalesce(v.full and c.project_id is not null and c.reg_id is null and c.status in ('pending', 'agreed') and (p.owner_id = app_uid() or app_role() = 'director'), false) as can_link,
         c.reg_id, r.title, r.track, y.deadline, y.tz, case when y.reviewer_mode = 'registry' then y.deadline + interval '48 hours' end as form_due,
         coalesce(c.status = 'agreed' and c.sponsor_id = app_uid() and arr_live(c.cycle) and (y.reviewer_mode is distinct from 'author' or arr_number(r) is null), false) as can_decline,
         case when c.status = 'agreed' and r.status = 'approved' then arr_number(r) end as number,
         coalesce(y.title, y.name) as pool_title, y.reviewer_mode
  from arr_claim c left join project p on p.id = c.project_id left join arr_registration r on r.id = c.reg_id left join arr_cycle y on y.name = c.cycle
    cross join lateral (select arr_pool_all(c.cycle) or c.reg_id is null as full) v
  where app_role() is not null and (arr_pool_all(c.cycle) or coalesce(c.sponsor_id = app_uid(), false) or (c.reg_id is null and coalesce(p.owner_id = app_uid() or c.asked_by = app_uid(), false)));

-- reviewer：填了谁、在这个投稿池里共几篇（只给看得到整个池子的人）；can_reviewer：现在能不能填、换
create or replace view api.arr_registration as
  select r.id, r.cycle, (r.cycle = arr_current()) as current, r.project_id, p.code as unit_code, p.name as unit_name, r.contact, r.title, r.track,
         (select jsonb_agg(jsonb_build_object('person_id', a.person_id, 'name', a.name, 'joint', a.joint, 'eligible', a.eligible) order by a.ord) from arr_reg_author a where a.reg_id = r.id) as authors,
         (select string_agg(a.name, '、' order by a.name) from arr_watch(r.cycle) t join arr_reg_author a on a.reg_id = r.id and (a.person_id = t.person_id or a.tracked_id = t.id)) as tracked_names,
         r.resub, r.prev_id, coalesce(s.cycle, r.prev_cycle) as prev_cycle, coalesce(s.ac_overall, r.prev_score) as prev_score, (r.prev_none and s.ac_overall is null) as prev_none,
         coalesce((select round(avg(w.overall), 2) from submission_review w where w.submission_id = s.id), r.prev_mean) as prev_mean,
         r.keep_reviewers, r.keep_ac, arr_issues_for(r.id) as issues,
         r.status, r.suggest_venue, r.decide_note, (select name from app_user where id = r.decided_by) as decided_by_name, r.decided_at,
         r.submission_id, (select x.title from submission x where x.id = r.submission_id) as submission_title,
         (select name from app_user where id = r.created_by) as created_by_name, r.created_at,
         (v.edit and v.live and r.status in ('pending', 'approved', 'returned') and (r.submission_id is null or app_role() = 'director')) as can_edit,
         (app_role() = 'director' and v.live and r.status in ('pending', 'approved') and r.submission_id is null) as can_decide,
         (app_role() = 'director' and v.live and r.status = 'approved' and k.id is null and c.reviewer_mode = 'registry') as can_assign,
         (r.project_id is not null and r.status = 'approved' and v.edit) as can_link,
         coalesce((select name from app_user where id = k.sponsor_id), k.sponsor_name) as sponsor_name,
         case when v.pool then k.id end as claim_id, case when v.pool then k.sponsor_id end as sponsor_id, case when v.pool and c.reviewer_mode = 'registry' then (select x.tracks from arr_sponsor x where x.user_id = k.sponsor_id) end as sponsor_tracks,
         case when k.id is null and (v.pool and r.status = 'approved' or c.reviewer_mode = 'author' and v.edit) then (select jsonb_agg(jsonb_build_object('name', (select name from app_user where id = z.sponsor_id), 'note', z.note) order by z.decided_at desc)
           from arr_claim z where z.reg_id = r.id and z.status = 'declined') end as declined,
         case when v.pool and k.id is null then (select jsonb_build_object('user_id', z.sponsor_id, 'name', (select name from app_user where id = z.sponsor_id))
           from arr_claim z where z.reg_id is null and z.project_id = r.project_id and z.cycle = r.cycle and z.status = 'agreed' limit 1) end as earlier,
         arr_steps(r.id) as steps,
         coalesce(c.title, c.name) as pool_title, c.venue, v.live as live, r.from_id, (select arr_title(q.cycle) from arr_registration q where q.id = r.from_id) as from_title,
         n.id as moved_to, arr_title(n.cycle) as moved_title,
         case when r.status = 'moved' and n.id is null and app_role() = 'director' then arr_open_pool(r.suggest_venue, r.cycle) end as transfer_pool,
         case when c.reviewer_mode = 'author' and v.live and r.status in ('pending', 'approved', 'returned') then arr_reviewers(r.id) end as reviewers, c.reviewer_mode,
         case when c.reviewer_mode = 'author' and k.id is not null then arr_reviewer_of(r.id) end as reviewer,
         coalesce(c.reviewer_mode = 'author' and v.edit and v.live and r.status in ('pending', 'approved', 'returned') and exists (select 1 from arr_reg_author a where a.reg_id = r.id and a.eligible) and (k.id is null or arr_number(r) is null)
           and (app_role() = 'director' or app_now() <= c.deadline + interval '48 hours'), false) as can_reviewer
  from arr_registration r join arr_cycle c on c.name = r.cycle left join project p on p.id = r.project_id left join submission s on s.id = r.prev_id
    left join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    left join arr_registration n on n.from_id = r.id and n.status in ('pending', 'approved', 'returned') and arr_can_see_id(n.id)
    cross join lateral (select arr_can_edit(r) as edit, arr_pool_all(r.cycle) as pool, arr_live(r.cycle) as live) v
  where arr_can_see(r);
grant select on api.arr_claim, api.arr_registration to app_api;
revoke execute on function arr_reviewers(uuid) from public;
revoke execute on function arr_reviewer_of(uuid) from public;
select expose('arr_reviewers(uuid)', 'arr_reviewer_of(uuid)');
