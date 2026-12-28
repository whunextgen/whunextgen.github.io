-- 0761 一个人的签到和使用情况（MCP 工具 person_activity，只读）：来过哪几场、同期办了几场、讲座上提过什么、交过哪些阶段稿、最近哪天打开过正则、办过事
--   谁看得到谁同 person_card（people_scope）：管人员的和中心负责人看全部，其他人只看本人
--   办了几场只数有人签到的场次，同一天同一主题重复建的只算一场
--   打开的日子从 2026-12-15 起才有（0619），更早的查不到，返回里用 since 写明
-- 可重跑，不改动现有数据
-- 指南：不涉及（只有智能体用）
create or replace function person_activity(p_person uuid default null, p_from date default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p person; sc text := people_scope(); d date; t date := app_today(); u uuid;
begin
  if p_person is null then select * into p from person where user_id = app_uid(); else select * into p from person where id = p_person or user_id = p_person order by (id = p_person) desc limit 1; end if;
  if p.id is null or (sc <> 'all' and p.user_id is distinct from app_uid()) then return jsonb_build_object('scope', 'none', 'note', case when sc = 'all' then '没有这个人' else '你的账号只看得到本人；这不表示没有这个人' end); end if;
  u := p.user_id; d := coalesce(p_from, greatest(p.joined_on, t - 90), t - 90);
  if d > t then raise exception '起始日不能在今天以后'; end if;
  return jsonb_build_object('scope', sc, 'person_id', p.id, 'name', p.name, 'from', d, 'to', t, 'account', u is not null)
    || (with ev as (select e.id, e.kind, e.seminar, e.held_on, e.title, m.name as seminar_name from attend_event e left join seminar m on m.code = e.seminar where e.held_on between d and t and exists (select 1 from attend x where x.event_id = e.id and x.status = 'present')),
          me as (select ev.*, coalesce(a.source = 'backfill', false) or a.made_up as late from ev join attend a on a.event_id = ev.id where a.user_id = u and a.status = 'present')
        select jsonb_build_object(
          'lecture', jsonb_build_object('held', (select count(distinct held_on) from ev where kind = 'lecture'), 'came', (select count(distinct held_on) from me where kind = 'lecture')),
          'seminar', (select coalesce(jsonb_agg(jsonb_build_object('code', g.seminar, 'name', g.seminar_name, 'held', g.held, 'came', (select count(distinct me.held_on) from me where me.kind = 'seminar' and me.seminar = g.seminar)) order by g.seminar), '[]')
            from (select seminar, seminar_name, count(distinct held_on) as held from ev where kind = 'seminar' group by 1, 2) g),
          'came', (select coalesce(jsonb_agg(jsonb_build_object('on', held_on, 'kind', kind, 'kind_label', case kind when 'lecture' then '讲座' when 'seminar' then '研讨会' when 'council' then '联席会议' when 'finance' then '财务会议' when 'training' then '培训' else '其他' end, 'seminar', seminar_name, 'title', title, 'backfilled', late) order by held_on desc, kind), '[]') from me)))
    || jsonb_build_object(
      'questions', (select coalesce(jsonb_agg(jsonb_build_object('on', e.held_on, 'body', l.body) order by e.held_on desc), '[]') from lecture_question l join attend_event e on e.id = l.event_id where l.user_id = u and e.held_on between d and t),
      'snapshots', (select coalesce(jsonb_agg(jsonb_build_object('unit', r.name, 'period_start', s.period_start, 'submitted_on', (s.submitted_at at time zone 'Asia/Shanghai')::date, 'as', case when s.submitted_by = u then '提交' else '作者' end) order by s.submitted_at desc), '[]')
        from snapshot s join project r on r.id = s.project_id where (s.submitted_at at time zone 'Asia/Shanghai')::date between d and t and (s.submitted_by = u or exists (select 1 from snapshot_author x where x.snapshot_id = s.id and x.user_id = u))),
      -- 打开过：每天第一次打开网页记一次（0619，2026-12-15 起），加上用智能体查询的日子
      'opened', (select jsonb_build_object('last_on', max(x.day), 'days', count(distinct x.day), 'since', greatest(d, (select min(day) from presence_day)))
        from (select day from presence_day where user_id = u union all select day from api_read_day where user_id = u) x where x.day between d and t),
      -- 办过事：改动记录里是本人做的
      'acted', (select jsonb_build_object('last_on', max(x.day), 'days', count(distinct x.day), 'actions', count(*)) from (select (at at time zone 'Asia/Shanghai')::date as day from audit_log where actor = u) x where x.day between d and t),
      -- 开过会议现场页、但没有签到的场次
      'page_only', (select coalesce(jsonb_agg(jsonb_build_object('on', e.held_on, 'kind', e.kind, 'title', e.title) order by e.held_on desc), '[]') from live_presence l join attend_event e on e.id = l.event_id
        where l.user_id = u and e.held_on between d and t and not exists (select 1 from attend a where a.event_id = e.id and a.user_id = u and a.status = 'present')),
      'note', case when u is null then '还没有正则账号，签到和办理记录都对不上人' else 'opened 从 since 那天起才有记录，更早的查不到，不等于没打开过；acted 是本人改动过数据的日子，签到不算在内。held 是同期有人签到的场次' end);
end $$;
revoke all on function person_activity(uuid, date) from public;
select expose('person_activity(uuid,date)');
