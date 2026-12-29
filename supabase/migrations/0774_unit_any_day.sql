-- 0774 研究单元申请随时办理（中心负责人 2026-12-29 定：「新的研究单元随时可以申请，不用等开放日了」）
-- 申请本来随时可以提交；去掉课题负责人同意、退回只在每期第一天办的限制（0089、0657、0713）。双周表的登记日不动。
-- 按库里当前的函数体替换，可以重跑。
-- 指南：已同步（web/src/guide.tsx；docs/manual/unit-owner.md、topic-owner.md、director.md）
do $$
declare d text; n text;
begin
  -- 一、同意、退回不再看是不是登记日
  foreach d in array array['public.approve_unit(uuid)', 'public.return_unit(uuid, text)'] loop
    n := regexp_replace(pg_get_functiondef(d::regprocedure), '\n[^\n]*is_register_day\(\)[^\n]*研究单元申请只在每期第一天办理[^\n]*', '');
    if n ~ 'is_register_day' then raise exception '%：登记日的判断没有去掉', d; end if;
    execute n;
  end loop;
  -- 二、每日卡片不再列「研究单元申请只在这一天办理」
  n := regexp_replace(pg_get_functiondef('public.daily_card_json'::regproc), '\n[^\n]*研究单元申请 %s：只在这一天办理[^\n]*', '');
  if n ~ '只在这一天办理' then raise exception 'daily_card_json：研究单元申请一行没有去掉'; end if;
  execute n;
  -- 三、群通报的登记日提醒只说双周表
  n := pg_get_functiondef('public.group_digest_tick'::regproc);
  n := replace(n, '；课题负责人和助理请在今天办完研究单元申请', '');
  n := replace(n, '；研究单元申请的同意和核对也只在当天办理', '');
  if n ~ '研究单元申请' then raise exception 'group_digest_tick：研究单元申请的说法没有去掉'; end if;
  execute n;
end $$;
-- 四、职责的写法：随时可办，最迟时限不变（下一期第一天 24:00）
update director_task set title = '所挂课题的研究单元申请按时办理', detail = '本人负责的课题之下有研究单元申请的，随时可以同意或退回，最迟在下一期第一天 24:00（北京时间）前办完。'
 where code = 'duty_unit_consent' and title = '所挂课题的研究单元申请在登记日办理';
