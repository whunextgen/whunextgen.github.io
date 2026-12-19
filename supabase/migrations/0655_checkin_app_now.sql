-- 0655 签到有效期按业务时钟：测试时间旅行用 app.now/app_now，签到码有效期也按 app_now 判断
select _finmeet_patch('check_in(text)', $q$code_until > now()$q$, $q$code_until > app_now()$q$);
