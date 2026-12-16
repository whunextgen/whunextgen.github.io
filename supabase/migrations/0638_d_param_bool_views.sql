-- 0638 任务 ›「主线」「面谈」两栏读不到数据（验收 2026-12-16 A1）：api.director_task 的 switch_on 列、api.dmeet_setting 的 on 列
--   调了 d_param_bool，而 0382 把它对 public 的执行权收回了，接口层角色 app_api 调不了，页面直接报 permission denied。
--   只给 app_api 补上这一个函数的执行权，不还给 public。d_param_bool 只读 path_param 里的开关（布尔值），不涉及个人数据。
-- 指南：不涉及（只补权限）
grant execute on function public.d_param_bool(text, boolean) to app_api;
