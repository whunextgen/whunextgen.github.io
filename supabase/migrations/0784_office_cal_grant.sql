-- 0784 Office Hour 与飞书日历的同步补授权。后台任务以 app_api 身份访问库，0775 收回默认权限后没有授给它，
-- 同步每一轮都被拒：忙闲读不到、预约写不进日历、日历上的改期和取消对不回来。
-- 六个函数开头都核对 app_uid() 为空（只有后台任务为空），成员经接口仍然调不了。可以重跑。
-- 指南：不涉及（只补后台授权，成员看到的办法没有变）
grant execute on function office_cal_todo(), office_cal_done(uuid, int, text, boolean, text, text, text, bigint, bigint), office_cal_target(),
  office_cal_save(uuid, jsonb, text), office_cal_watch(), office_cal_seen(uuid, text, boolean, bigint, bigint) to app_api;
