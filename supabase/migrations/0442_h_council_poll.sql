-- 联动第二轮 h 线（三）：联席会议和投票
--   会上开始表决 → 联席群通报（在线表决原来就发，会上表决只在出结果时发）
--   学期代表推选 → 当选和让位的人即时收到；结果每天至多一次在联席群公布
--   征名、配色投票截止 → 在全员群公布结果（每次投票只发一次）

-- ---------- 会上开始表决 ----------
create or replace function h_on_motion_vote_opened(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare x motion;
begin
  select * into x from motion where id = e.obj_id;
  if not found or x.status <> 'voting' or x.online or x.mtype <> 'main' then return; end if;
  perform session_post(array['council'], format('联席会议上开始表决：第 %s 号「%s」。%s。', x.seq, x.title, council_vote_rule(x)),
    '#/motion/' || x.id, '查看议题', null, jsonb_build_object('motion', x.id, 'kind', 'vote_open_meeting', 'round', x.round));
end $$;

-- ---------- 学期代表推选 ----------
create table if not exists council_rep_notice (
  term       text primary key,
  rep_id     uuid references app_user(id),   -- 最近一次私信过的当选人
  posted_rep uuid references app_user(id),   -- 最近一次在联席群公布的当选人
  posted_on  date
);
select seal('council_rep_notice');

create or replace function vote_council_rep(p_candidate uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not council_rep_eligible(app_uid()) then raise exception '代表由 Assistant 和 Intern 推选' using errcode = '42501'; end if;
  if not council_rep_eligible(p_candidate) then raise exception '代表须是 Assistant 或 Intern'; end if;
  insert into council_rep_vote (term, voter_id, candidate_id) values (council_term(app_today()), app_uid(), p_candidate)
  on conflict (term, voter_id) do update set candidate_id = excluded.candidate_id, at = now();
  perform emit_event('council_rep', p_candidate, 'voted', null, null, jsonb_build_object('term', council_term(app_today())));
end $$;

create or replace function h_on_council_rep_voted(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t text := e.data->>'term'; now_rep uuid := council_rep(t); old uuid; n int;
begin
  select rep_id into old from council_rep_notice where term = t;
  if now_rep is not distinct from old then return; end if;
  insert into council_rep_notice (term, rep_id) values (t, now_rep) on conflict (term) do update set rep_id = excluded.rep_id;
  select count(*) into n from council_rep_vote where term = t and candidate_id = now_rep;
  if now_rep is not null then
    perform notify_sys(now_rep, format('联席会议列席代表推选：你目前得票最多（%s 票），是 %s 学期 Assistant 和 Intern 的列席代表。推选期内票数变了会再告诉你', n, t));
  end if;
  if old is not null then
    perform notify_sys(old, format('联席会议列席代表推选：%s 的得票已超过你，%s 学期的列席代表目前是 %s', (select name from app_user where id = now_rep), t,
      (select name from app_user where id = now_rep)));
  end if;
end $$;

-- ---------- 投票截止公布结果 ----------
create table if not exists poll_result_post (
  poll      text primary key,
  closes_at timestamptz not null,
  posted_at timestamptz not null default now()
);
select seal('poll_result_post');
-- 已截止的两次投票上线前已经公布过，不补发
insert into poll_result_post (poll, closes_at) select 'name', closes_at from name_poll where closes_at <= now() on conflict do nothing;
insert into poll_result_post (poll, closes_at) select 'palette', closes_at from palette_poll where closes_at <= now() on conflict do nothing;

create or replace function h_poll_result(p_poll text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare l text; n int;
begin
  if p_poll = 'name' then
    select count(*) into n from name_vote;
    select string_agg(format('%s %s 票', o.name, c), '，' order by c desc, o.name) into l
      from (select option_id, count(*) c from name_vote group by option_id order by count(*) desc limit 5) v join name_option o on o.id = v.option_id;
    return format('征名投票已截止，共 %s 人投票。%s', n, coalesce('得票：' || l, '没有人投票'));
  end if;
  select count(*) into n from palette_vote;
  select string_agg(format('%s %s 票', o.name, c), '，' order by c desc, o.sort) into l
    from (select code, count(*) c from palette_vote group by code) v join palette_option o on o.code = v.code;
  return format('配色投票已截止，共 %s 人投票。%s', n, coalesce('得票：' || l, '没有人投票'));
end $$;

create or replace function h_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare k int := 0; c timestamptz; t text := council_term(app_today()); r uuid; n int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  -- 投票截止：每次投票只公布一次（改了截止时间算新的一次）
  select closes_at into c from name_poll;
  if c is not null and c <= now() and not exists (select 1 from poll_result_post where poll = 'name' and closes_at = c) then
    insert into poll_result_post (poll, closes_at) values ('name', c) on conflict (poll) do update set closes_at = excluded.closes_at, posted_at = now();
    perform session_post(array['group'], h_poll_result('name'), '#/', null, null, jsonb_build_object('kind', 'poll_result', 'poll', 'name'));
    k := k + 1;
  end if;
  select closes_at into c from palette_poll;
  if c is not null and c <= now() and not exists (select 1 from poll_result_post where poll = 'palette' and closes_at = c) then
    insert into poll_result_post (poll, closes_at) values ('palette', c) on conflict (poll) do update set closes_at = excluded.closes_at, posted_at = now();
    perform session_post(array['group'], h_poll_result('palette'), '#/', null, null, jsonb_build_object('kind', 'poll_result', 'poll', 'palette'));
    k := k + 1;
  end if;
  -- 学期代表：当选人变了，每天至多在联席群公布一次
  r := council_rep(t);
  if r is not null and exists (select 1 from council_rep_notice where term = t and posted_rep is distinct from r and posted_on is distinct from app_today())
     or (r is not null and not exists (select 1 from council_rep_notice where term = t)) then
    select count(*) into n from council_rep_vote where term = t and candidate_id = r;
    insert into council_rep_notice (term, rep_id, posted_rep, posted_on) values (t, r, r, app_today())
    on conflict (term) do update set posted_rep = excluded.posted_rep, posted_on = excluded.posted_on;
    perform session_post(array['council'], format('联席会议列席代表推选结果：%s 学期 Assistant 和 Intern 的列席代表是 %s（%s 票）', t, (select name from app_user where id = r), n),
      '#/council', '查看联席会议', null, jsonb_build_object('kind', 'council_rep', 'term', t));
    k := k + 1;
  end if;
  return k;
end $$;
revoke execute on function h_tick() from public;
grant execute on function h_tick() to app_api;

insert into event_rule (obj_kind, event, handler, note) values
  ('motion', 'vote_opened', 'h_on_motion_vote_opened', 'h：会上开始表决在联席群通报'),
  ('council_rep', 'voted', 'h_on_council_rep_voted', 'h：学期代表推选，当选人变了即时告诉当选和让位的人')
on conflict (obj_kind, event, handler) do nothing;
