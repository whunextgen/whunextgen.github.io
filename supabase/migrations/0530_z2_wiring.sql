-- 联动修补第三轮 z2 线：五处接线
-- 一、离开中心从质疑小队移出：j_leave_query 发的 member_removed 同时带 user 和 user_id 两个键，h_on_query 两个键都认；
--     记入质疑时找相关人改读 query.person_id（它本来就是账号 id），不再拿它去查人员档案
-- 二、网站人员条目的照片：头像实际在 app_user.feishu_avatar_url。账号头像变了、档案上没有另设照片的，同样记 person.profile_changed；
--     网站条目取照片时先取档案照片，没有再取账号头像
-- 三、名义币将作废的两类待办（coin_expiry、unit_coin_expiry）补 todo_kind 行，每日卡片才列得出
-- 四、反馈被采纳的币数读规则表 coin_task_rule（feedback_adopted），规则表没有时仍为 8
-- 五、年度预算退回申报只通知一次：旧的 a_on_budget_year 不再管 summary → declare，统一由 g_on_year_reopened 通知；
--     撤回评定（fixed → declare）时 trg_notify_year 已经告诉档次申请的负责人和申请人，g_on_year_reopened 不再重复告诉他们

-- ---------- 一、质疑小队移出 ----------
create or replace function j_leave_query(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare u uuid := case when e.data->>'user_id' ~ '^[0-9a-f-]{36}$' then (e.data->>'user_id')::uuid else (select user_id from person where id = e.obj_id) end;
  r record; rest int; nm text := coalesce(e.data->>'name', (select name from person where id = e.obj_id));
begin
  if u is null then return; end if;
  for r in with d as (
             delete from query_member m using query q
             where q.id = m.query_id and m.user_id = u and q.status = 'open'
             returning q.id, q.project_id, q.body)
           select d.*, p.owner_id, p.name as pname
           from d join project p on p.id = d.project_id loop
    select count(*) into rest from query_member x where x.query_id = r.id;
    perform emit_event('query', r.id, 'member_removed', null, null, jsonb_build_object('user', u, 'user_id', u, 'via', 'person_left', 'rest', rest));
    perform f_tell(r.owner_id, format('质疑队伍变动：%s 已离开中心，已从「%s」的质疑「%s」队伍里移出，分配份额按剩下的 %s 人重算',
      nm, r.pname, left(r.body, 40), rest), '#/project/' || r.project_id, '查看质疑');
  end loop;
end $function$;

create or replace function h_on_query(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare q query; p project; t text; u uuid; who uuid; k text;
begin
  select * into q from query where id = e.obj_id;
  if not found then return; end if;
  select * into p from project where id = q.project_id;
  t := format('%s：%s', axis_label(q.axis), left(q.body, 60));
  if e.event = 'member_removed' then
    k := coalesce(e.data->>'user', e.data->>'user_id');
    if k is null or k !~ '^[0-9a-f-]{36}$' then return; end if;
    u := k::uuid;
    if e.data->>'via' = 'person_left' then
      perform notify_user_link(u, format('质疑小队：你已离开中心，已移出研究单元「%s」的质疑小队（%s），这一条的分配按剩下的队员重算', p.name, t), '#/unit/' || p.id);
    else
      perform notify_user_link(u, format('质疑小队：你已移出研究单元「%s」的质疑小队（%s），自下一期起不再参与这一条的分配', p.name, t), '#/unit/' || p.id);
    end if;
  elsif e.event = 'created' and q.status = 'open' then
    for who in select distinct x from (values (p.owner_id), (q.person_id)) v(x) where x is not null loop
      perform notify_user_link(who, format('质疑：研究单元「%s」记入一条新质疑（%s）%s。请在下一期阶段稿里回应', p.name, t,
        coalesce('，提出人 ' || (select name from app_user where id = q.raised_by), '')), '#/unit/' || p.id);
    end loop;
    if q.raised_by is not null and q.raised_by is distinct from p.owner_id then
      perform notify_user_link(q.raised_by, format('质疑：你在研究单元「%s」提出的质疑已记入（%s），负责人回应后会告诉你', p.name, t), '#/unit/' || p.id);
    end if;
  elsif e.event = 'created' and q.status = 'again' then
    for who in select distinct x from (
        select p.owner_id x union all select q.person_id
        union all select m.user_id from query_member m where m.query_id = q.parent_id) s where x is not null loop
      perform notify_user_link(who, format('质疑：研究单元「%s」有一条质疑被再次提出（%s），之前的回应没有解决，请继续回应', p.name, t), '#/unit/' || p.id);
    end loop;
  end if;
end $function$;
revoke execute on function j_leave_query(object_event), h_on_query(object_event) from public;

-- ---------- 二、网站人员条目的照片 ----------
create or replace function site_trg_user_avatar() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare pid uuid;
begin
  for pid in select id from person where user_id = new.id and site_person_slug is not null and avatar_url is null loop
    perform emit_event('person', pid, 'profile_changed', null, null, jsonb_build_object('avatar', true, 'via', 'account'));
  end loop;
  return null;
end $function$;
revoke execute on function site_trg_user_avatar() from public;
drop trigger if exists zz_site_user_avatar on app_user;
create trigger zz_site_user_avatar after update of feishu_avatar_url on app_user for each row
  when (old.feishu_avatar_url is distinct from new.feishu_avatar_url and new.feishu_avatar_url is not null)
  execute function site_trg_user_avatar();

-- 网站条目取照片：档案照片优先，没有再取账号头像
create or replace function site_change_todo()
 RETURNS TABLE(id uuid, seq integer, kind text, path text, op text, slug text, fields jsonb, title text, summary text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c site_change; p person; a achievement; sl text; ptype text;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for c in select * from site_change x where x.state = 'queued' and x.tries < 10
             and (x.tried_at is null or x.tried_at < now() - interval '10 minutes') order by x.created_at limit 5 loop
    id := c.id; seq := c.seq; kind := c.kind;
    if c.obj_kind = 'person' then
      select * into p from person x where x.id = c.obj_id;
      if not found then continue; end if;
      sl := coalesce(p.site_person_slug, site_slugify(p.name_en));
      if sl is null then continue; end if;
      slug := sl; path := 'content/people/' || sl || '.yml';
      if c.kind = 'person_join' and p.site_person_slug is null then
        op := 'create';
        fields := jsonb_build_object('id', 'zhengze-' || replace(p.id::text, '-', ''), 'name', btrim(p.name_en), 'nameZh', p.name,
          'category', site_category(p.rank), 'avatar', coalesce(p.avatar_url, (select u.feishu_avatar_url from app_user u where u.id = p.user_id), 'https://placehold.co/400x400/FFFFFF/FFFFFF'), 'order', 9000);
        title := format('People: add %s', btrim(p.name_en));
        summary := format('%s 加入中心（%s），新增网站人员条目。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_join' then
        op := 'patch'; fields := jsonb_build_object('category', site_category(p.rank), 'leftAt', null);
        title := format('People: %s rejoins', coalesce(p.name_en, sl));
        summary := format('%s 重新加入中心（%s），去掉离开年月。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_rank' then
        op := 'patch'; fields := jsonb_build_object('category', site_category(p.rank));
        title := format('People: %s is now %s', coalesce(p.name_en, sl), site_category(p.rank));
        summary := format('%s 的身份改为 %s。', p.name, rank_label(p.rank));
      elsif c.kind = 'person_profile' then
        if p.site_person_slug is null then continue; end if;
        op := 'patch';
        fields := jsonb_strip_nulls(jsonb_build_object('name', nullif(btrim(coalesce(p.name_en, '')), ''), 'nameZh', p.name, 'avatar', coalesce(p.avatar_url, (select u.feishu_avatar_url from app_user u where u.id = p.user_id))));
        title := format('People: update %s', coalesce(p.name_en, sl));
        summary := format('%s 的人员档案改了姓名或照片，同步到网站人员条目。', p.name);
      else
        op := 'patch'; fields := jsonb_build_object('leftAt', to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
        title := format('People: %s left', coalesce(p.name_en, sl));
        summary := format('%s 于 %s 离开中心，标离开年月。', p.name, to_char(coalesce(p.left_on, app_today()), 'YYYY-MM'));
      end if;
    else
      select * into a from achievement x where x.id = c.obj_id;
      if not found then continue; end if;
      ptype := case when a.publish_id is null and coalesce(a.venue, '') ~* 'arxiv|preprint' then 'Preprint' else 'Conference' end;
      if c.kind = 'paper_update' then
        if a.site_paper_slug is null then continue; end if;
        slug := a.site_paper_slug; path := 'content/publications/' || a.site_paper_slug || '.yml'; op := 'patch';
        fields := jsonb_strip_nulls(jsonb_build_object('venue', a.venue, 'year', a.year, 'type', ptype,
          'link', coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end)));
        title := format('Publications: update %s', left(a.title, 100));
        summary := format('成果《%s》%s，更新网站论文条目的出处、年份和链接（%s）。期刊论文请把 type 改为 Journal。', a.title,
          case when a.publish_id is not null then '已正式发表' else '的出处或链接有变' end, coalesce(a.venue, '出处未填'));
      else
        sl := coalesce(a.site_paper_slug, coalesce(a.year, extract(year from app_today())::int)::text || '-' || coalesce(site_slugify(a.title, 70), 'paper-' || c.seq));
        slug := sl; path := 'content/publications/' || sl || '.yml'; op := 'create';
        fields := jsonb_strip_nulls(jsonb_build_object('id', 'zhengze-' || replace(a.id::text, '-', ''), 'title', a.title, 'authors', site_paper_authors(a.id),
          'venue', a.venue, 'year', coalesce(a.year, extract(year from app_today())::int),
          'type', ptype,
          'link', coalesce(a.link, case when a.doi is not null then 'https://doi.org/' || a.doi end), 'tags', '[]'::jsonb, 'order', 0));
        title := format('Publications: %s', left(a.title, 100));
        summary := format('成果《%s》录用（%s），新增网站论文条目。作者顺序按正则的署名记录，合并前请核对；期刊论文请把 type 改为 Journal。', a.title, coalesce(a.venue, '出处未填'));
      end if;
    end if;
    return next;
  end loop;
end $function$;

-- ---------- 三、名义币将作废的待办种类 ----------
insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('coin_expiry',      '名义币将作废', 'warn', '查看', 92, '本人的名义币快到季末作废'),
  ('unit_coin_expiry', '名义币将作废', 'warn', '查看', 93, '研究单元账上的名义币快到季末作废 {n} 个单元')
on conflict (kind) do nothing;

-- ---------- 四、反馈采纳币读规则表 ----------
create or replace function feedback_adopt_award(p_feedback uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $function$
declare f feedback; amt numeric; k text;
begin
  select * into f from feedback where id = p_feedback for update;
  if not found or f.adopt_state = 'paid' then return 0; end if;
  k := case when f.adopt_round = 0 then f.id::text else f.id::text || ':' || (f.adopt_round + 1) end;
  amt := coin_task_give(f.user_id, 'feedback_adopted', k, coin_rule_amt('feedback_adopted', 8), format('反馈第 %s 号被采纳', f.seq));
  update feedback set adopt_state = 'paid', adopt_round = adopt_round + 1, adopt_amount = coalesce(amt, 0) where id = f.id;
  perform emit_event('feedback', f.id, 'adopt_paid', f.adopt_state, 'paid', jsonb_build_object('amount', coalesce(amt, 0), 'round', f.adopt_round + 1));
  return coalesce(amt, 0);
end $function$;

-- ---------- 五、退回申报只通知一次 ----------
create or replace function a_on_budget_year(e object_event)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare yr int := (e.data->>'year')::int; f text := e.from_state; t text := e.to_state; who uuid; u record;
begin
  if e.event = 'plan_withdrawn' then
    for u in select id from app_user where active loop
      perform notify_user(u.id, format('%s 年度预算方案的批准已撤回，方案重新编制，批准后再提交课题的立项与延续申请', yr));
    end loop;
    return;
  end if;
  if f = 'declare' and t = 'summary' then
    for who in select distinct p.owner_id from project_budget b join project p on p.id = b.project_id where b.year = yr and b.status <> 'submitted' and p.owner_id is not null loop
      perform notify_user(who, format('%s 年度预算申报已截止，本课题的预算没有提交，未纳入汇总', yr));
    end loop;
    perform notify_role('director', format('%s 年度预算申报已截止，转入汇总', yr));
  elsif (f, t) in (('approved','summary'), ('fixed','granted')) then
    perform notify_role('finance', format('%s 年度预算退回上一阶段：%s → %s', yr, f, t));
    perform notify_role('director', format('%s 年度预算退回上一阶段：%s → %s', yr, f, t));
  elsif f = 'summary' and t = 'approved' then perform notify_role('finance', format('%s 年度预算已由中心负责人批准，待报学校', yr));
  elsif f = 'approved' and t = 'applied' then perform notify_role('director', format('%s 年度预算已报学校，等学校批复', yr));
  elsif t = 'granted' and f = 'applied' then perform notify_role('director', format('%s 年度学校已批复 %s 元，待核定年度总预算', yr, to_char(coalesce((e.data->>'granted_amount')::numeric, 0), 'FM999,999,990.00')));
  elsif f = 'granted' and t = 'fixed' then perform notify_role('finance', format('%s 年度总预算已核定 %s 元，转入核算', yr, to_char(coalesce((e.data->>'fixed_total')::numeric, 0), 'FM999,999,990.00')));
  elsif f = 'fixed' and t = 'issued' then
    for who in select * from year_topic_owners(yr) loop
      perform notify_user_link(who, format('%s 年度预算已进入执行：课题和研究单元可以按预算行提交支出申请；预算行之间可以调剂', yr), '#/requests', '去提交');
    end loop;
  elsif f = 'issued' and t = 'closed' then
    for who in select * from year_topic_owners(yr) loop perform notify_user(who, format('%s 年度预算已决算，这一年度的预算不再支出', yr)); end loop;
    perform notify_role('finance', format('%s 年度预算已决算', yr));
  end if;
end $function$;

create or replace function g_on_year_reopened(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare yr int := (e.data->>'year')::int; who uuid; m text;
begin
  m := format('%s 年度预算退回申报阶段：%s，各课题的上限和核定数已撤销，按方案重新选档次、提交明细', yr,
    case when e.event = 'tiers_unsettled' then '评定完成已撤回' else '旧的报批步骤已停用' end);
  perform notify_role('finance', m);
  perform notify_role('director', m);
  for who in select * from year_topic_owners(yr) loop
    -- 撤回评定时，档次申请的负责人和申请人已由 trg_notify_year 告知
    continue when e.event = 'tiers_unsettled' and exists (
      select 1 from tier_pick k join project p on p.id = k.project_id where k.year = yr and who in (p.owner_id, k.picked_by));
    perform notify_user(who, m);
  end loop;
end $function$;
revoke execute on function a_on_budget_year(object_event), g_on_year_reopened(object_event) from public;

select rebuild_my_todo();
