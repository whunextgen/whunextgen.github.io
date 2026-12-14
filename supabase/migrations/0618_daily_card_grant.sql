-- 0618 每日卡片发不出去：0341 收回了 outbox_take_lane 对 public 的执行权限，却没给 app_api 补上，
--   worker 取「每日卡片」那一道一直报无权限（被 catch 吞掉），卡片排满 24 小时作废。补上执行权限（中心负责人 2026-12-14 定，次日 9 点起发）。
-- 指南：不涉及（只补权限；每日卡片已写在 docs/manual/member.md 1.1a）
grant execute on function public.outbox_take_lane(text, integer) to app_api;
