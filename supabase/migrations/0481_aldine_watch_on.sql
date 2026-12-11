-- 2026-12-11 中心负责人同意：打开 Aldine 每日读取（以负责人身份登录读绑定项目）
update path_param set value = 'true'::jsonb where key = 'aldine_watch_on';
