-- 0658（原在 finance-portal 分支编号 0648）按库里当前的 check_in 函数体替换，只改签到码截止的判断。
-- 签到码是否过期按 app_now() 判断，与开会、散会、截止等其余判断一致（线上 app_now() 就是当前时间，行为不变）。
-- 原来 check_in 用 now() 和 code_until 比：测试按设定时间开的会，到了真实时间晚于签到码截止后签到就失败
-- （test/finance-meeting.test.mjs 在 2026-12-17 19:00 后开始失败，所有 PR 的复核随之失败）。
-- 指南：不涉及（线上行为不变）

do $$
declare d text := pg_get_functiondef('public.check_in(text)'::regprocedure); n text;
begin
  n := replace(d, 'code_until > now()', 'code_until > app_now()');
  if n = d then raise exception 'check_in：没有找到签到码截止的判断'; end if;
  execute n;
end $$;
