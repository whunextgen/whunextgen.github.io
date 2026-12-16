-- 设置 · 飞书打不开（permission denied for function group_chat_ids）：
-- api.group_chat_setting 视图里调用 group_chat_ids()，视图里的函数按查询者（app_api）检查执行权限，
-- 0383 只收回了 PUBLIC 的执行权、没有授给 app_api。这里补授权；函数只返回两个群编号。
grant execute on function group_chat_ids() to app_api;
-- 指南：不涉及（只补 app_api 对 group_chat_ids() 的执行权限，不改页面入口、流程或规则）
