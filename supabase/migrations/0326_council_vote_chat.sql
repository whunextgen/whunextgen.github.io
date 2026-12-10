-- 联席会议的在线表决也在联席会议群里通报（2026-12-10）。原来在线表决只私信可以投票的成员，群里看不到。
--   一、开始在线表决（会外紧急议题、研究单元立项，以后别的途径开始的也一样）：群里发一条「第 N 号「标题」开始在线表决」，
--       写明规则（全体过半数的写「可以投票的 X 人，赞成超过 Y 人即通过」；其余写同意比例和投票人数须过半数）、记名还是不记名、
--       有截止时间的写截止时间（北京时间），按钮直达议题页。私信照旧。
--   二、每天北京时间 9 点以后，随联席会议的定时任务（council_tick）发一条进度：每项正在在线表决的「已投 x 人 / 可投 y 人」和截止时间。
--       表决中不公布各选项票数（与 api.council_motion、council_online 一致）。没有在表决的不发；每天至多一条（council_vote_daily_sent）。
--   三、表决有结果（通过、未通过；否决期满生效、被否决）：群里发一条结果，措辞与议程「在线表决情况」里已表决的那一行相同（council_online）。
--       研究单元立项通过的，motion_apply 已在群里发成立公告（带赞成人数和总人数），不再另发结果；未通过的照常发结果。
--   四、上线时正在在线表决的，补发一次「开始在线表决」，当天不再发进度。
--   发件一律经 session_post(array['council'])：发联席会议群；没选群的私信有表决权的成员和中心负责人（0289）。
--   做法：motion 上加一个触发器，按状态变化发；不改开始表决、计票的函数，只在 council_tick 末尾接上每天的进度。

create table council_vote_daily_sent (
  day       date primary key,
  outbox_id bigint,              -- 没有在表决的那天为空：当天看过、不发
  sent_at   timestamptz not null default now()
);
select seal('council_vote_daily_sent');

-- 在线表决的规则：记名与否、通过条件、截止时间（北京时间）
create function council_vote_rule(x motion) returns text language sql stable security definer set search_path = public as $$
  select case x.ballot when 'secret' then '不记名表决' else '记名表决' end || '，'
    || case when x.threshold = 'abs_majority' then format('可以投票的 %s 人，赞成超过 %s 人即通过', x.total, x.total / 2)
            else format('%s，投票人数须超过有表决权成员 %s 人的半数', case x.threshold when 'two_thirds' then '三分之二同意通过' else '过半数同意通过' end, council_electorate()) end
    || coalesce('；' || to_char(x.vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' 截止（北京时间）', '')
$$;

-- 开始在线表决的群消息
create function council_vote_open_post(p_motion uuid) returns void language plpgsql security definer set search_path = public as $$
declare x motion;
begin
  select * into x from motion where id = p_motion;
  if not found or x.status <> 'voting' or not x.online or x.mtype <> 'main' then return; end if;
  perform session_post(array['council'], format('联席会议在线表决：第 %s 号「%s」开始在线表决。%s。', x.seq, x.title, council_vote_rule(x)),
    '#/motion/' || x.id, '前往投票', null, jsonb_build_object('motion', x.id, 'kind', 'vote_open', 'round', x.round));
end $$;

-- 表决结果的群消息：与 council_online 里已表决的那一行相同
create function council_vote_result_post(p_motion uuid) returns void language plpgsql security definer set search_path = public as $$
declare l text; x motion;
begin
  select * into x from motion where id = p_motion;
  select o.line into l from council_online(null) o where o.motion_id = p_motion and o.phase = 'decided';
  if l is null then return; end if;
  perform session_post(array['council'], '联席会议表决结果：' || l, '#/motion/' || p_motion, '查看议题', null,
    jsonb_build_object('motion', p_motion, 'kind', 'vote_result', 'status', x.status));
end $$;

-- 按状态变化发：开始表决；未通过；通过（否决期已定）；生效；被否决。只管在线表决的议题（与 council_online 相同：online、main）
create function trg_council_vote_chat() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.online or new.mtype <> 'main' then return new; end if;
  if new.status = 'voting' and old.status is distinct from 'voting' then
    perform council_vote_open_post(new.id);
  elsif (new.status = 'failed' and old.status = 'voting')
     or (new.status = 'passed' and new.veto_until is not null and (old.status is distinct from 'passed' or old.veto_until is null))
     or (new.status = 'effective' and old.status in ('voting', 'passed'))
     or (new.status = 'vetoed' and old.status = 'passed') then
    -- 研究单元立项在线表决通过：motion_apply 随后在群里发成立公告（带赞成人数），不另发结果
    if new.status = 'effective' and new.ref_kind = 'unit' and new.threshold = 'abs_majority'
       and exists (select 1 from project p where p.id = new.ref_id and p.proposed and p.applied_at is not null and p.parent_ok_at is not null) then
      return new;
    end if;
    perform council_vote_result_post(new.id);
  end if;
  return new;
end $$;
create trigger council_vote_chat after update of status, veto_until on motion for each row execute function trg_council_vote_chat();

-- 每天的进度：北京时间 9 点以后，每天看一次；有在表决的发一条，没有的不发
create function council_vote_daily() returns int language plpgsql security definer set search_path = public as $$
declare lines text[]; v_id bigint;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if (app_now() at time zone 'Asia/Shanghai')::time < time '09:00' then return 0; end if;
  if exists (select 1 from council_vote_daily_sent where day = app_today()) then return 0; end if;
  -- 表决中只给已投人数和可投人数，不给各选项票数
  select array_agg(format('第 %s 号「%s」：已投 %s 人 / 可投 %s 人%s', x.seq, x.title,
           (select count(*) from motion_vote v where v.motion_id = x.id and v.round = x.round),
           case when x.threshold = 'abs_majority' then x.total
                else (select count(*) from app_user u where u.active and council_voter(u.id) and motion_can_vote(x.id, u.id)) end,
           coalesce('，' || to_char(x.vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' 截止（北京时间）', '')) order by x.seq)
    into lines
  from motion x where x.status = 'voting' and x.online and x.mtype = 'main';
  if lines is not null then
    perform session_post(array['council'], format(E'联席会议在线表决进度：截至 %s（北京时间），正在在线表决的 %s 项，表决结束前不公布票数。\n%s',
      to_char(app_now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), cardinality(lines), array_to_string(lines, E'\n')),
      '#/council', '查看联席会议', null, jsonb_build_object('kind', 'vote_daily', 'day', app_today()));
    select max(id) into v_id from feishu_outbox;
  end if;
  insert into council_vote_daily_sent (day, outbox_id) values (app_today(), v_id);
  return case when lines is null then 0 else 1 end;
end $$;

-- council_tick（每 5 分钟）末尾接上每天的进度；原有内容不动
do $$
declare d text := pg_get_functiondef('public.council_tick()'::regprocedure); n text;
begin
  n := regexp_replace(d, E'\n  return k;\nend', E'\n  k := k + council_vote_daily();\n  return k;\nend');
  if n = d then raise exception 'council_tick 没有改上'; end if;
  execute n;
end $$;

revoke all on function council_vote_rule(motion) from public;
revoke all on function council_vote_open_post(uuid) from public;
revoke all on function council_vote_result_post(uuid) from public;
revoke all on function council_vote_daily() from public;
revoke all on function trg_council_vote_chat() from public;

-- 上线时正在在线表决的，补发一次「开始在线表决」；补发了的当天不再发进度
do $$
declare r record; k int := 0;
begin
  for r in select id from motion where status = 'voting' and online and mtype = 'main' order by seq loop
    perform council_vote_open_post(r.id); k := k + 1;
  end loop;
  if k > 0 then insert into council_vote_daily_sent (day) values (app_today()) on conflict do nothing; end if;
end $$;
