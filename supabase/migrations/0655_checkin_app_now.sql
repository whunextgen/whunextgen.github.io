-- 0655 签到有效期按业务时钟：测试时间旅行用 app.now/app_now，签到码有效期也按 app_now 判断
-- 指南：不涉及（仅修正签到有效期时间口径，不改变成员可见流程）
-- worker 的迁移测试不保证加载 0324_finance_meeting.sql，这里自带同口径 helper，避免依赖执行顺序。
create or replace function _finmeet_patch(p_fn text, p_from text, p_to text) returns void language plpgsql as $finmeet_patch$
declare d text := pg_get_functiondef(p_fn::regprocedure); k int;
begin
  k := (length(d) - length(replace(d, p_from, ''))) / greatest(length(p_from), 1);
  if k <> 1 then raise exception '% 没有改上（对上 % 处）：%', p_fn, k, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $finmeet_patch$;
select _finmeet_patch('check_in(text)', $q$code_until > now()$q$, $q$code_until > app_now()$q$);
