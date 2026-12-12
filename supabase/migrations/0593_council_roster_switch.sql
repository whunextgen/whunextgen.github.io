-- 联席会议名单的后续修正（#238，接 0288、0289）：
--   一、名单先录入、再启用：原来名单里一加人就生效，逐个录入的过程中表决人数忽大忽小，已开的表决跟着变
--       （已投的票照样计入；研究单元在线表决开时冻结的总人数不变，但只通知名单内的人，可能再也凑不够；法定人数按新名单重算）。
--       现在名单只是一份待用的名单，中心助理或中心负责人点「启用名单」才生效；有议题正在表决时不能启用或停用，
--       免得一份表决中途换 electorate。启用的不影响名单本身的加入、移出。
--   二、名单已启用但一个人都没有：不算按名单（否则谁也投不了票），暂按身份判断，页面上提示名单已启用但没有人在册。
--   三、没设联席会议群时改为私信有表决权的成员和中心负责人，其中没有飞书编号的成员收不到，原来只写数据库日志；
--       现在在 api.council_info 给出这些人的名字，联席会议页上提示：没选群，谁收不到。
--   四、联席会议成员的私信卡片修改（session_refresh_cards）插入时没带 user_id，取件时不会按收件人现在的 union_id 重新定目标；补上。
--       以 0592 的 session_refresh_cards（发送中也另写 edit_of）为底，只加 user_id。
-- 指南：已同步（web/src/guide.tsx「联席会议名单」写明先录入再启用、空名单暂按身份、没选群时私信不到的人；docs/manual 同步）

-- 开关的初值：上线时名单里已有人在册的（现在就按名单），照旧启用，不让上线这一刻悄悄改回按身份；空名单的从关着开始
insert into path_param (key, value)
  values ('council_roster_on', to_jsonb(exists (select 1 from council_member where removed_at is null)))
  on conflict (key) do nothing;

-- 名单的开关：只有在这里打开、且名单里有人在册，才算按名单
create function council_roster_switch() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from path_param where key = 'council_roster_on'), false)
$$;

create or replace function council_roster_on() returns boolean language sql stable security definer set search_path = public as $$
  select council_roster_switch() and exists (select 1 from council_member where removed_at is null)
$$;

-- 启用、停用：名单里一个人都没有的不能启用；有议题在表决中的不能改，表决结束后再改
create function council_roster_enable(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare v_on boolean := coalesce(p_on, false); cur boolean := council_roster_switch();
begin
  if not council_chair() then raise exception '由中心助理或中心负责人启用联席会议名单' using errcode = '42501'; end if;
  if v_on and not exists (select 1 from council_member where removed_at is null) then raise exception '名单里还没有人，请先加入成员再启用'; end if;
  if v_on <> cur and exists (select 1 from motion where status = 'voting') then
    raise exception '有议题正在表决，表决结束后再启用或停用名单';
  end if;
  if v_on = cur then return; end if;
  update path_param set value = to_jsonb(v_on) where key = 'council_roster_on';
end $$;

select expose('council_roster_enable(boolean)');

-- 联席会议页：是否已启用名单（roster_enabled），以及没选联席会议群时私信不到的成员（没飞书编号的，unreachable_names）
create or replace view api.council_info as
  select council_term(app_today()) as term, council_electorate() as electorate, council_voter(app_uid()) as am_voter,
         (council_rep() = app_uid()) as am_rep, council_rep_eligible(app_uid()) as can_rep_vote, council_chair() as can_chair,
         (app_role() = 'director') as am_director, (select name from app_user where id = council_rep()) as rep_name,
         (select candidate_id from council_rep_vote where term = council_term(app_today()) and voter_id = app_uid()) as my_rep_vote,
         council_roster_on() as by_roster,
         council_roster_switch() as roster_enabled,
         case when council_chat() is null then (select coalesce(jsonb_agg(u.name order by u.name), '[]'::jsonb) from app_user u
           where u.active and (council_voter(u.id) or u.role = 'director') and coalesce(u.feishu_union_id, u.feishu_open_id) is null) end as unreachable_names
  where app_role() is not null;

grant select on api.council_info to app_api;

-- 发出去的卡片原地改：私信的那条也记下收件人，取件时按收件人现在的飞书编号重新定目标
create or replace function session_refresh_cards(p_session uuid, p_old_start timestamptz) returns int language plpgsql security definer set search_path = public as $$
declare m meeting_session; r record; k text; pl jsonb; n int := 0;
begin
  select * into m from meeting_session where id = p_session;
  if m.status not in ('scheduled','open') then return 0; end if;
  for r in select o.id, o.target, o.user_id, o.payload, coalesce(o.payload->'ref'->>'kind',
             case when o.payload->>'text' like '研讨会征稿：' || session_name(m.kind, m.seminar) || '定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when m.kind = 'council' and o.payload->>'text' like '联席会议通知：联席会议定于 ' || bj_at(p_old_start) || '%' then 'cfp'
                  when o.payload->>'text' like '研讨会征稿提醒：' || session_name(m.kind, m.seminar) || '的报告 %会议 ' || bj_at(p_old_start) || '%' then 'remind'
                  when m.kind = 'lecture' and o.payload->>'text' like '讲座预告：周日讲座 ' || bj_at(p_old_start) || '%' then 'preview' end) as kind
           from feishu_outbox o
           -- 发送中（sending）与已发出一样：worker 已读走原 payload，改的新内容另写一条 edit_of（0592）
           where o.status in ('sent', 'sending') and not (o.payload ? 'edit_of') and o.payload ? 'card'
             and (o.payload->'ref'->>'session' = m.id::text or (o.payload->'ref' is null and o.created_at > now() - interval '30 days')) loop
    k := r.kind;
    if k is null or (r.payload->'ref'->>'session' is not null and r.payload->'ref'->>'session' <> m.id::text) then continue; end if;
    pl := jsonb_strip_nulls(jsonb_build_object('edit_of', r.id, 'text', session_card_text(m.id, k), 'card', session_card_clean(session_card_json(m.id, k)),
      'url', r.payload->'url', 'btn', r.payload->'btn', 'ref', jsonb_build_object('session', m.id, 'kind', k), 'by', '正则', 'at', r.payload->>'at'));
    update feishu_outbox set payload = pl where status = 'queued' and payload->>'edit_of' = r.id::text;
    if not found then insert into feishu_outbox (target, payload, user_id) values (r.target, pl, r.user_id); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

do $$ declare f text; begin
  foreach f in array array['session_refresh_cards(uuid, timestamptz)'] loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;
