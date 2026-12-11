-- 上线时回填一次：在岗账号的邮箱原本就是飞书登录时带来的企业邮箱，先记为已验证，免得 Aldine 登录因 email_verified 变 false 受影响；
-- 下次飞书登录时按飞书实际给的企业邮箱重记（0333 email_verified_save）
update app_user set verified_email = lower(btrim(email))
where active and email is not null and verified_email is null and feishu_open_id is not null;
