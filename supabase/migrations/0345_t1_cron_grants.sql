-- 0340/0341/0344 收回了 public 的执行权，但定时任务以 app_api 身份跑，要单独授权，否则异步事件、待办卡片改已办、通知失败告警都不跑
grant execute on function event_queue_tick(int), event_queue_take(int), event_queue_done(bigint, boolean, text) to app_api;
grant execute on function outbox_card_done_tick(), outbox_alert_tick() to app_api;
