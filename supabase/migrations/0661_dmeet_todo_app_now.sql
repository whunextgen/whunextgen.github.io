-- 0661（原在 finance-portal 分支编号 0652）按库里当前的定义替换：todo_src_w_dmeet 取 0645 的、api.dmeet 取 0638 的，只把时间判断换成 app_now()。
-- 面谈的时间判断按 app_now()（线上 app_now() 就是当前时间，行为不变）。
-- 原来几处用 now()：测试按设定时间排的 12-18 10:00 面谈，到了真实时间之后就不进待办、不能改约，
-- test/director-meet.test.mjs 从 2026-12-18 10:00 起失败，主干和所有 PR 的 CI 随之失败。
-- 只改判断条件（待办、能否改约、改约期限、近期忙闲）；记录发生时刻的 created_at、rebooked_at、closed_at 照旧用 now()。
-- 指南：不涉及（线上行为不变）

do $$
declare v text; d text; n text;
begin
  -- 视图：待办、本人面谈列表（能否改约）、忙闲
  foreach v in array array['public.todo_src_w_dmeet', 'api.dmeet', 'api.dmeet_busy'] loop
    d := pg_get_viewdef(v::regclass, true);
    n := replace(replace(d, 'now()', 'app_now()'), 'app_app_now()', 'app_now()');
    if n = d then raise exception '%：没有找到 now()', v; end if;
    execute format('create or replace view %s as %s', v, n);
  end loop;
  -- 改约：期限和「面谈已开始」的判断
  d := pg_get_functiondef('public.dmeet_rebook(uuid, text)'::regprocedure);
  n := replace(d, 'if now() > m.created_at', 'if app_now() > m.created_at');
  n := replace(n, 'if now() >= m.starts_at', 'if app_now() >= m.starts_at');
  if n = d then raise exception 'dmeet_rebook：没有找到改约的时间判断'; end if;
  execute n;
  -- 布置人收到的「本人可在何时前改约」用同一个时钟
  d := pg_get_functiondef('public.dmeet_book(uuid)'::regprocedure);
  n := replace(d, 'to_char((now() + make_interval(days => dmeet_rebook_days()))', 'to_char((app_now() + make_interval(days => dmeet_rebook_days()))');
  if n = d then raise exception 'dmeet_book：没有找到改约期限的提示'; end if;
  execute n;
end $$;
