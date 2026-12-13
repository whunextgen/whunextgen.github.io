-- 0605 研究单元立项的在线表决加截止时间（议题 #293，反馈 #81：成立等待时间过长，建议 48 小时内）
--   现行规则：课题负责人同意后开始在线表决，赞成超过可以投票的有表决权成员一半即成立，赞成已不可能过半即未通过。
--   但表决一直没有截止时间（vote_until 为空）：成员不投的，既不满过半，也到不了「已不可能过半」，议题就一直挂着，研究单元成立不了。
--   这次改为：开始表决起 unit_vote_hours 小时（默认 48，24 至 168，在「设置 › 规则参数」改）内投票；
--   到截止时间由 council_tick 照常计票，赞成过半的即刻成立，仍未过半的，即为未通过、退回申请人，可修改后重新提交。
--   截止时间写进议题页、联席会议群的开始表决消息和每日进度、待办；上线时正在表决的，补上截止时间。
-- 指南：已同步（研究目录「研究单元申请」一栏、在线表决的截止时间）

insert into path_param (key, value) values ('unit_vote_hours', '48') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('unit_vote_hours', '联席会议', '研究单元立项表决时限（小时）', 'number', 24, 168, true, '48',
   '研究单元立项开始在线表决后多少小时截止；到截止时间赞成仍未过半的，即为未通过、退回申请人', 50)
on conflict (key) do nothing;

create or replace function unit_vote_hours() returns int language sql stable security definer set search_path = public as
$$ select greatest(24, least(168, d_param_num('unit_vote_hours', 48)::int)) $$;
revoke execute on function unit_vote_hours() from public;

-- 开始研究单元的在线表决：议题已列入、课题负责人已同意；表决自开始起 unit_vote_hours 小时截止
create or replace function unit_vote_open(p_unit uuid) returns void language plpgsql security definer set search_path = public as $$
declare m motion; u project; tot int := 0; v uuid; v_until timestamptz := now() + make_interval(hours => unit_vote_hours());
begin
  select * into u from project where id = p_unit;
  if not found or not u.proposed or u.applied_at is null or u.parent_ok_at is null or u.return_note is not null then return; end if;
  select * into m from motion where ref_kind = 'unit' and ref_id = p_unit and status = 'seconded' order by created_at desc limit 1 for update;
  if not found then return; end if;
  for v in select id from app_user where active and council_voter(id) loop
    if motion_can_vote(m.id, v) then tot := tot + 1; end if;
  end loop;
  if tot = 0 then raise exception '还没有可以投票的有表决权成员，不能开始表决'; end if;
  update motion set status = 'voting', online = true, threshold = 'abs_majority', total = tot,
    vote_open_at = now(), vote_until = v_until, meeting_id = null where id = m.id;
  for v in select id from app_user where active and council_voter(id) loop
    if motion_can_vote(m.id, v) then
      perform council_notify(v, format('研究单元立项待表决：%s，在正则上投票；赞成超过 %s 人即立项，%s 前截止（北京时间），到截止时间仍未过半的即为未通过',
        motion_label(m), tot / 2, to_char(v_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')));
    end if;
  end loop;
end $$;
revoke execute on function unit_vote_open(uuid) from public;

-- 截止时间到点计票：仍未过半的写明是到截止时间未投够，议题页和退回原因都照此写
do $$
declare d text := pg_get_functiondef('public.motion_close(uuid)'::regprocedure); n text;
begin
  n := replace(d, $q$if m.threshold = 'abs_majority' then ok := y * 2 > m.total; elig := m.total;$q$,
    $q$if m.threshold = 'abs_majority' then ok := y * 2 > m.total; elig := m.total;
    if not ok and m.vote_until is not null and m.vote_until <= now() then
      nt := format('表决截止（%s 北京时间）时赞成 %s 人，没有超过可以投票的 %s 人的一半，即为未通过', to_char(m.vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI'), y, m.total);
    end if;$q$);
  if n = d then raise exception '计票函数没有改上'; end if;
  execute n;
end $$;

-- 研究单元申请退回时写明原因：到截止时间未过半的照实写，便于按原因修改后重新提交
do $$
declare d text := pg_get_functiondef('public.motion_apply(uuid, text)'::regprocedure); n text;
begin
  n := replace(d, $q$return_note = case when p_result = 'vetoed' then '中心负责人否决联席会议决议：' || m.veto_reason else '联席会议表决未通过' end,$q$,
    $q$return_note = case when p_result = 'vetoed' then '中心负责人否决联席会议决议：' || m.veto_reason when coalesce(m.note, '') like '表决截止%' then m.note else '联席会议表决未通过' end,$q$);
  n := replace(n, $q$format('研究单元申请「%s」已退回：%s', u.name, case when p_result = 'vetoed' then '中心负责人否决联席会议决议' else '联席会议表决未通过' end)$q$,
    $q$format('研究单元申请「%s」已退回：%s', u.name, case when p_result = 'vetoed' then '中心负责人否决联席会议决议' when coalesce(m.note, '') like '表决截止%' then m.note else '联席会议表决未通过' end)$q$);
  if n = d or position('表决截止' in n) = 0 then raise exception '研究单元申请落回的函数没有改上'; end if;
  execute n;
end $$;

-- 上线时正在表决的研究单元议题，补上截止时间（自上线时起算一整段）
update motion set vote_until = now() + make_interval(hours => unit_vote_hours())
where status = 'voting' and online and threshold = 'abs_majority' and vote_until is null;
