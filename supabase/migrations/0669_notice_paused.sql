-- 通知总开关（中心负责人 2026-12-23「所有通知系统暂时关闭」）
--   规则参数 notice_paused（会议与卡片一组）：打开后，飞书私信、群消息、每日卡片一律不发（都经 outbox_take_lane 取走才发）。
--   通知照常进队列，满 outbox_expire_hours（24 小时）没发的按原规则作废；暂停期间作废的不报「发送失败」，恢复后只补发最近 24 小时的。
--   默认不暂停，线上由参数打开。待办、页面内的提示不受影响。
-- 指南：已同步（中心负责人手册「暂停所有飞书通知」）
insert into path_param (key, value) values ('notice_paused', 'false'::jsonb) on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('notice_paused', '会议与卡片', '暂停所有飞书通知', 'bool', null, null, false, 'false',
   '打开后飞书私信、群消息、每日卡片都不发；满 24 小时没发的作废，关掉后只补发最近 24 小时的', 59)
on conflict (key) do nothing;

create or replace function notice_paused() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select value = 'true'::jsonb from path_param where key = 'notice_paused'), false) $$;
revoke all on function notice_paused() from public;
grant execute on function notice_paused() to app_api;

do $$
declare r record; d text; n text;
begin
  for r in select * from (values
    ('outbox_take_lane(text, integer)', '  -- 发给个人的：按收件人现在的飞书编号重新定目标', E'  if notice_paused() then return; end if;\n  -- 发给个人的：按收件人现在的飞书编号重新定目标'),
    ('outbox_alert_tick()', $x$raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;$x$,
     $x$raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if notice_paused() then
    update feishu_outbox set alerted_at = now() where status = 'failed' and alerted_at is null and last_error like '%小时未发送，已作废%';
    return 0;
  end if;$x$)
  ) as t(fn, a, b) loop
    d := pg_get_functiondef(('public.' || r.fn)::regprocedure);
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $$;
