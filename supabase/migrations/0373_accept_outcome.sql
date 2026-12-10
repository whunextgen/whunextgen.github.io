-- 研究线（c）四：录用 → 待核对成果 → 铸币，一条线挂在具体成果上
-- 1. 录用（自动生成 achievement）时自动建一条待核对的成果等级（级别按参数，默认二级完整发布），秘书岗（budget.evaluate）待办
-- 2. outcome 挂到 achievement；唯一性改为「每项成果每级一条」，手工提交的仍按「研究单元 + 级别」
-- 3. 铸币按成果算（coin_mint_once 改为 用户 + 成果），同单元同级的第二项成果照样铸；铸成后私信每位得币的人
-- 4. 撤销录用不再删成果：成果和成果等级标为已撤回，论文支持、组内宣传的关联保留，并通知相关的人
-- 5. 录用稿可以从绑定的 Aldine 项目直接交（编译取 PDF、记版本号），与阶段稿同一套

insert into path_param (key, value) values ('accept_outcome_level', '2') on conflict (key) do nothing;

alter table outcome add column if not exists achievement_id uuid references achievement(id) on delete set null;
alter table outcome add column if not exists withdrawn_at timestamptz;
alter table outcome add column if not exists withdrawn_note text;
alter table outcome drop constraint if exists outcome_project_id_level_key;
create unique index if not exists outcome_manual_level on outcome (project_id, level) where achievement_id is null;
create unique index if not exists outcome_achievement_level on outcome (achievement_id, level) where achievement_id is not null;

alter table coin_ledger add column if not exists outcome_id uuid references outcome(id);
update coin_ledger c set outcome_id = o.id from outcome o
 where c.kind = 'mint' and c.outcome_id is null and o.project_id = c.project_id and o.level = c.level and o.achievement_id is null;
drop index if exists coin_mint_once;
create unique index if not exists coin_mint_once on coin_ledger (user_id, outcome_id) where kind = 'mint' and outcome_id is not null;
create unique index if not exists coin_mint_once_legacy on coin_ledger (user_id, project_id, level) where kind = 'mint' and outcome_id is null;

alter table achievement add column if not exists withdrawn_at timestamptz;
alter table achievement add column if not exists withdrawn_note text;
alter table achievement add column if not exists final_aldine_project text check (final_aldine_project ~ '^[a-z0-9]{4,20}$');
alter table achievement add column if not exists final_commit text check (final_commit ~ '^[0-9a-f]{40}$');
alter table achievement add column if not exists final_file text;
alter table achievement add column if not exists final_at timestamptz;
alter table achievement add column if not exists final_by uuid references app_user(id);

-- ---------- 录用即生成待核对的成果等级 ----------
create or replace function c_outcome_for_achievement(p_ach uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare a achievement; p project; lv int := coalesce((c_param('accept_outcome_level', '2') #>> '{}')::int, 2); by_ uuid; oid uuid;
begin
  select * into a from achievement where id = p_ach;
  if not found or a.accept_id is null or a.withdrawn_at is not null then return null; end if;
  select * into p from project where id = a.project_id;
  if not found or p.layer <> 'paper' or p.proposed then return null; end if;
  if lv not between 1 and 4 then lv := 2; end if;
  by_ := coalesce(a.created_by, p.owner_id);
  if by_ is null then return null; end if;
  insert into outcome (project_id, level, link, venue, note, submitted_by, achievement_id)
  values (p.id, lv, coalesce(a.link, 'https://clain-finance.pages.dev/#/unit/' || p.id || '/outcome'), a.venue,
          left(format('录用自动生成：%s', a.title), 500), by_, a.id)
  on conflict do nothing returning id into oid;
  if oid is null then return null; end if;
  perform emit_event('outcome', oid, 'created', null, 'pending', jsonb_build_object('achievement', a.id, 'unit', p.id, 'level', lv, 'auto', true));
  perform notify_sys(u.id, format('成果待核对：研究单元「%s」的论文「%s」已录用，已生成%s成果，请核对', p.name, left(a.title, 60), (array['一级', '二级', '三级', '四级'])[lv]))
    from app_user u where u.active and user_perm(u.id, 'budget.evaluate');
  perform notify_sys(p.owner_id, format('录用已登记：「%s」已生成待核对的%s成果；可在成果页登记组内宣传、论文支持，或从 Aldine 交录用稿', left(a.title, 60), (array['一级', '二级', '三级', '四级'])[lv]));
  return oid;
end $$;

create or replace function trg_c_achievement_accept() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.accept_id is not null and (tg_op = 'INSERT' or old.accept_id is null) then perform c_outcome_for_achievement(new.id); end if;
  return null;
end $$;
drop trigger if exists zz_c_achievement_accept on achievement;
create trigger zz_c_achievement_accept after insert or update of accept_id on achievement for each row execute function trg_c_achievement_accept();

-- ---------- 手工提交（只管没挂成果的那一条） ----------
create or replace function public.submit_outcome(p_project uuid, p_level integer, p_link text, p_venue text default null, p_note text default null)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare p project; l text := btrim(coalesce(p_link, '')); o outcome; oid uuid;
begin
  select * into p from project where id = p_project;
  if not found or p.layer <> 'paper' or not p.active or p.proposed then raise exception '研究单元不存在或尚未成立'; end if;
  if not (has_perm('budget.project', p_project) or has_perm('budget.setup')) then raise exception '仅研究单元负责人和副手可提交成果' using errcode = '42501'; end if;
  if p_level is null or p_level not between 1 and 4 then raise exception '成果级别仅限一至四级'; end if;
  if l !~ '^https?://\S+$' or length(l) > 500 then raise exception '请填写可公开访问的链接'; end if;
  if p_level = 1 and l !~* 'arxiv\.org|openreview\.net' then raise exception '一级成果须为公开发布：请填写 arXiv 或公开投稿页的链接'; end if;
  if p_level > 1 and not exists (select 1 from outcome where project_id = p_project and level = 1 and not rejected and withdrawn_at is null) then
    raise exception '须先提交一级成果（公开发布）';
  end if;
  if length(coalesce(p_note, '')) > 500 or length(coalesce(p_venue, '')) > 120 then raise exception '说明不得超过 500 个字，去向不得超过 120 个字'; end if;
  select * into o from outcome where project_id = p_project and level = p_level and achievement_id is null for update;
  if found then
    if not o.rejected and o.checked_at is not null then raise exception '该级成果已核对通过，不得修改'; end if;
    update outcome set link = l, venue = nullif(btrim(coalesce(p_venue, '')), ''), note = nullif(btrim(coalesce(p_note, '')), ''),
           submitted_by = app_uid(), submitted_at = now(), checked_by = null, checked_at = null, rejected = false, check_note = null where id = o.id;
    oid := o.id;
  else
    insert into outcome (project_id, level, link, venue, note, submitted_by)
    values (p_project, p_level, l, nullif(btrim(coalesce(p_venue, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), app_uid()) returning id into oid;
  end if;
  perform emit_event('outcome', oid, 'submitted', null, 'pending', jsonb_build_object('unit', p_project, 'level', p_level));
  perform notify_user(u.id, format('成果待核对：研究单元「%s」提交了%s成果', p.name, (array['一级', '二级', '三级', '四级'])[p_level]))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  return oid;
end $function$;

create or replace function public.check_outcome(p_id uuid, p_ok boolean, p_note text default null)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare o outcome; n text := nullif(btrim(coalesce(p_note, '')), ''); p project;
begin
  perform need_perm('budget.evaluate');
  select * into o from outcome where id = p_id for update;
  if not found then raise exception '成果记录不存在'; end if;
  if o.withdrawn_at is not null then raise exception '这项成果的录用已撤销，不再核对'; end if;
  if o.checked_at is not null then raise exception '该成果已核对过'; end if;
  if not coalesce(p_ok, false) and n is null then raise exception '不属实或不符合的，请写明原因'; end if;
  update outcome set checked_by = app_uid(), checked_at = now(), rejected = not coalesce(p_ok, false), check_note = n where id = p_id;
  select * into p from project where id = o.project_id;
  perform emit_event('outcome', p_id, case when p_ok then 'checked' else 'rejected' end, 'pending', case when p_ok then 'checked' else 'rejected' end, '{}'::jsonb);
  perform notify_user(o.submitted_by, case when p_ok then format('成果已核对通过：研究单元「%s」的%s成果，投入的人将按份额铸币', p.name, (array['一级', '二级', '三级', '四级'])[o.level]) else '成果被退回：' || n end);
  if p.owner_id is distinct from o.submitted_by then
    perform notify_user(p.owner_id, case when p_ok then format('成果已核对通过：研究单元「%s」的%s成果', p.name, (array['一级', '二级', '三级', '四级'])[o.level]) else format('研究单元「%s」的成果被退回：%s', p.name, n) end);
  end if;
end $function$;

-- ---------- 铸币：按成果，铸成私信 ----------
create or replace function public.coin_mint_tick()
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare rate numeric := nullif((select value #>> '{}' from token_param where key = 'rate'), '')::numeric; lv jsonb := (select value from token_param where key = 'levels');
  o record; m record; k numeric; amt numeric; n int := 0; v uuid;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if rate is null or rate <= 0 then return 0; end if;
  for o in select x.id, x.project_id, x.level, p.name as pname, a.title from outcome x join project p on p.id = x.project_id left join achievement a on a.id = x.achievement_id
           where x.checked_at is not null and not x.rejected and x.withdrawn_at is null loop
    k := case o.level when 1 then coalesce((lv ->> 'r1')::numeric, 1) else coalesce((lv ->> ('l' || o.level))::numeric, 0) end;
    if k <= 0 then continue; end if;
    for m in select user_id, sum(amount) c from unit_coin where project_id = o.project_id and kind = 'invest' group by user_id loop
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
end $function$;

-- ---------- 撤销录用：成果标为已撤回，关联保留 ----------
create or replace function public.milestone_drop(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare a achievement; r record; nm text;
begin
  for a in select * from achievement x where ((x.accept_id = p_id and x.publish_id is null) or (x.publish_id = p_id and x.accept_id is null)) and x.withdrawn_at is null for update loop
    update achievement set withdrawn_at = now(), withdrawn_note = case when a.accept_id = p_id then '录用已撤销' else '发表已撤销' end, updated_at = now() where id = a.id;
    update outcome set withdrawn_at = now(), withdrawn_note = '录用已撤销' where achievement_id = a.id and withdrawn_at is null;
    perform emit_event('achievement', a.id, 'withdrawn', 'accepted', 'withdrawn', jsonb_build_object('milestone', p_id, 'unit', a.project_id));
    select name into nm from project where id = a.project_id;
    perform notify_sys((select owner_id from project where id = a.project_id), format('录用已撤销：研究单元「%s」的「%s」标为已撤回，待核对的成果等级随之撤回；已铸的币不收回', nm, left(a.title, 60)));
    for r in select distinct user_id from paper_post where achievement_id = a.id and user_id is not null loop
      perform notify_sys(r.user_id, format('你登记的新论文通知挂的成果「%s」录用已撤销，成果标为已撤回，通知和论文支持记录照旧保留', left(a.title, 60)));
    end loop;
    for r in select distinct user_id from promotion where achievement_id = a.id and user_id is not null loop
      perform notify_sys(r.user_id, format('你提交的组内宣传挂的成果「%s」录用已撤销，成果标为已撤回，宣传记录照旧保留', left(a.title, 60)));
    end loop;
  end loop;
  delete from milestone where id = p_id;
end $function$;

-- 重新录用：同一投稿再进录用时，接回撤回过的那条成果（不另起一条），待核对的成果等级随之恢复
create or replace function public.achievement_for_accept(p_m milestone, p_title text default null)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare s submission; v uuid;
begin
  select id into v from achievement where accept_id = p_m.id;
  if found then return v; end if;
  if p_m.relation <> 'self' then return null; end if;
  if p_m.submission_id is not null then
    select * into s from submission where id = p_m.submission_id;
    select a.id into v from achievement a where a.project_id = p_m.project_id and a.accept_id is null and a.withdrawn_at is not null and a.title = s.title
      order by a.withdrawn_at desc limit 1;
    if v is not null then
      update achievement set withdrawn_at = null, withdrawn_note = null, accept_id = p_m.id, updated_at = now() where id = v;
      update outcome set withdrawn_at = null, withdrawn_note = null where achievement_id = v;
      perform emit_event('achievement', v, 'restored', 'withdrawn', 'accepted', jsonb_build_object('milestone', p_m.id));
      return v;
    end if;
  end if;
  insert into achievement (project_id, title, venue, year, accept_id, created_by)
  values (p_m.project_id, coalesce(nullif(btrim(coalesce(p_title, '')), ''), s.title, '（未填题目）'), coalesce(p_m.venue, s.venue),
          extract(year from coalesce(p_m.on_date, app_today()))::int, p_m.id, coalesce(app_uid(), p_m.created_by))
  returning id into v;
  perform emit_event('achievement', v, 'created', null, 'accepted', jsonb_build_object('milestone', p_m.id));
  return v;
end $function$;

-- ---------- 从 Aldine 交录用稿 ----------
create or replace function save_accepted_aldine(p_submission uuid, p_aldine text, p_commit text, p_file text, p_size bigint) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s submission; p project; aid uuid; o text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  perform aldine_check(p_aldine, p_commit, p_file, p_size);
  select * into s from submission where id = p_submission for update;
  if not found then raise exception '投稿登记不存在'; end if;
  if s.relation <> 'self' then raise exception '录用稿只交本研究单元的稿件'; end if;
  select * into p from project where id = s.project_id;
  if p.layer <> 'paper' then raise exception '录用稿只由研究单元提交'; end if;
  if not (p.owner_id = app_uid() or is_on_project(p.id) or app_role() = 'director') then raise exception '只有研究单元的负责人和名单里的人可以交录用稿' using errcode = '42501'; end if;
  perform aldine_bind_for_submit(p.id, p_aldine);
  if s.status <> 'accepted' then update submission set status = 'accepted' where id = s.id; end if;   -- 触发器打录用点、生成成果和待核对的成果等级
  select a.id, a.final_file into aid, o from achievement a join milestone m on m.id = a.accept_id where m.submission_id = s.id and m.kind = 'accept' limit 1;
  if aid is null then raise exception '这一轮投稿还没有生成成果'; end if;
  update achievement set final_aldine_project = p_aldine, final_commit = p_commit, final_file = p_file, final_at = now(), final_by = app_uid(), updated_at = now() where id = aid;
  perform emit_event('achievement', aid, 'final_saved', null, null, jsonb_build_object('aldine', p_aldine, 'commit', p_commit));
  return jsonb_build_object('achievement', aid, 'old', case when o is distinct from p_file then o end);
end $$;

-- 交录用稿前问一声：能不能交、绑定的是哪个项目（worker 先问再编译；给了项目的核对绑定）
create or replace function accepted_aldine_meta(p_submission uuid, p_aldine text default null) returns table (project_id uuid, title text, aldine text)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
declare s submission; p project; other text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into s from submission where id = p_submission;
  if not found or s.relation <> 'self' then raise exception '投稿登记不存在'; end if;
  select * into p from project where id = s.project_id;
  if p.layer <> 'paper' then raise exception '录用稿只由研究单元提交'; end if;
  if not (p.owner_id = app_uid() or is_on_project(p.id) or app_role() = 'director') then raise exception '只有研究单元的负责人和名单里的人可以交录用稿' using errcode = '42501'; end if;
  if p_aldine is not null and p.aldine_project_id is not null and p.aldine_project_id <> p_aldine then
    raise exception '本研究单元绑定的 Aldine 项目是 %，只能从这个项目交；要换项目，请负责人先在研究单元主页改绑定', p.aldine_project_id; end if;
  if p_aldine is not null and p.aldine_project_id is null then
    other := aldine_bound_elsewhere(p.id, p_aldine);
    if other is not null then raise exception '这个 Aldine 项目已绑定研究单元「%」，不能交到这里', other; end if;
  end if;
  return query select p.id, s.title, p.aldine_project_id;
end $$;

-- ---------- 视图：成果带撤回、录用稿；成果等级带挂的成果 ----------
create or replace view api.achievement as
 select a.id, a.project_id, pj.code, pj.name, pj.parent_id as topic_id, t.code as topic_code, t.name as topic_name,
    a.title, a.venue, a.year, a.link, a.doi, a.other_authors,
    coalesce((select array_agg(x.user_id order by x.ord) from achievement_author x where x.achievement_id = a.id), '{}'::uuid[]) as author_ids,
    (select string_agg(u.name, '、' order by x.ord) from achievement_author x join app_user u on u.id = x.user_id where x.achievement_id = a.id) as author_names,
    a.accept_id, ma.on_date as accept_on, a.publish_id, mp.on_date as publish_on,
    case when a.withdrawn_at is not null then 'withdrawn' when a.publish_id is not null then 'published' else 'accepted' end as status,
    coalesce(ma.submission_id, mp.submission_id) as submission_id,
    cu.name as created_by_name, a.created_at, a.updated_at,
    can_fix_milestone(a.project_id) as can_edit,
    (can_mark_milestone(a.project_id) or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid())) as can_post,
    a.withdrawn_at, a.withdrawn_note, a.final_aldine_project, a.final_commit, a.final_at,
    (select o.id from outcome o where o.achievement_id = a.id order by o.level limit 1) as outcome_id
 from achievement a
   join project pj on pj.id = a.project_id
   left join project t on t.id = pj.parent_id
   left join milestone ma on ma.id = a.accept_id
   left join milestone mp on mp.id = a.publish_id
   left join app_user cu on cu.id = a.created_by
 where app_role() is not null;

create or replace view api.outcome as
 select o.id, o.project_id, o.level, o.link, o.venue, o.note,
    (select app_user.name from app_user where app_user.id = o.submitted_by) as submitted_by_name, o.submitted_at,
    case when o.withdrawn_at is not null then 'withdrawn' when o.rejected then 'rejected' when o.checked_at is not null then 'checked' else 'pending' end as status,
    (select app_user.name from app_user where app_user.id = o.checked_by) as checked_by_name, o.checked_at, o.check_note,
    has_perm('budget.evaluate') as can_check,
    o.achievement_id, (select a.title from achievement a where a.id = o.achievement_id) as achievement_title, o.withdrawn_at
 from outcome o
 where app_role() is not null and can_see_project(o.project_id);

create or replace view api.unit_pool as
 select p.id as project_id, p.parent_id, p.pool_cap,
    coalesce((select sum(e.amount) from unit_coin e where e.project_id = p.id and e.kind = 'invest'), 0) as coins,
    (select count(distinct e.user_id)::int from unit_coin e where e.project_id = p.id and e.kind = 'invest') as people,
    (select count(*)::int from query q where q.project_id = p.id and q.status = 'open' and q.parent_id is null) as pending,
    coalesce((select max(o.level) from outcome o where o.project_id = p.id and o.checked_at is not null and not o.rejected and o.withdrawn_at is null), 0) as level
 from project p
 where p.layer = 'paper' and p.active and not p.proposed and app_role() is not null;
