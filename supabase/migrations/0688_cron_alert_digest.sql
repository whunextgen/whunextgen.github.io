-- 定时任务出错的飞书提醒改成说人话，一轮只发一张
--   一、对照表 cron_step_info：每个定时步骤一个中文名和一句话用途（worker 定时任务里的 step('名字') / tick('函数名')）。
--       对照表里没有的步骤，消息里照旧显示原名。
--   二、cron_error_kind() 把报错归类：连接类 conn、权限类 perm、外部接口类 ext、其他 other。
--   三、cron_beat 一轮只写一条 feishu_outbox：同一轮里该提醒的步骤（仍按「同一步骤 6 小时内只提醒一次」筛）合成一条，
--       开头一句总述，按原因类别分组列出中文名、用途和原因，末尾一行原始报错，并写明去 /health 看详情。
--   四、发给谁：参数 cron_alert_to。默认 assist，只往协助群发一条（与 outbox_alert_to 同一做法）；原来给每个角色为中心负责人的账号各发一条，
--       内容完全一样，线上每 6 小时排四条。设为 director 时仍逐个私信中心负责人。
-- 指南：已同步（中心负责人手册 6.5 定时任务出错提醒；web/src/guide.tsx 的「设置 · 飞书」条目同步）

insert into path_param (key, value) values ('cron_alert_to', '"assist"') on conflict (key) do nothing;

create table if not exists cron_step_info (
  step text primary key,
  name text not null,
  note text not null
);
select seal('cron_step_info');

insert into cron_step_info (step, name, note) values
  ('hr_process_due',            '人事：面试与到期提醒', '面试开始前提醒面试官和经办人，办人事任务、合同和复查的到期提醒'),
  ('event_queue_tick',          '异步事件队列',         '办理排队的事件（库内处理函数），失败的按退避时间重试'),
  ('eventQueueExt',             '异步事件：对外调用',   '办理排队的事件里要经外部系统办的那部分'),
  ('group_digest_tick',         '登记日群汇总',         '登记日次日向群里发本期双周表和停滞情况的汇总'),
  ('biweeklyTasks',             '双周表飞书任务',       '按双周表建、改、撤飞书任务'),
  ('biweeklyTaskCheck',         '读回双周表任务',       '读回双周表飞书任务的完成情况，记进双周表'),
  ('path_latch_tick',           '成长主线自动核对',     '按身份核对自动判定的主线任务，够条件的记为完成'),
  ('coin_tick',                 '名义币结算',           '发放和季末作废名义币'),
  ('resource_tick',             '资源与代币提醒',       '卡时、分配和研究单元账到期前提醒，到期收回分配，同步程序失联提醒'),
  ('unit_stall_tick',           '研究单元停滞',         '判定新转为停滞或应终止的研究单元，通知负责人和人事岗'),
  ('council_tick',              '联席会议计票',         '会外表决到点计票，否决期满的决议生效并转办'),
  ('finance_tick',              '财务提醒',             '备用金超期提醒申请人，每一期开始提醒课题负责人复盘'),
  ('h_tick',                    '表决结果公布',         '会外表决截止后在全员群公布结果，学期列席代表推选结果每天至多公布一次'),
  ('assist_tick',               '助理轮转发币与提醒',   '按轮转规则发币，检查是否提出或撤回议题，北京时间 9 点以后私信提醒'),
  ('trial_tick',                '试做提醒',             '试做首周的小任务、阶段检查和期满结论提醒'),
  ('aldineSync',                '正则 → Aldine',        '成立时在 Aldine 建项目、共享名单、把质疑写成批注，读回批注的回复和解决'),
  ('aldineWatch',               'Aldine → 正则',        '每天读一次绑定的 Aldine 项目，计入活跃度、批注进待办，项目没了解除绑定'),
  ('join_tick',                 '加入后没进研究单元的提醒', '加入满期限还没进研究单元的提醒本人和人事岗，学期考核改进目标到期提醒考核人'),
  ('feedbackSync',              '反馈转议题',           '把成员提的反馈转成 GitHub 议题'),
  ('websiteSync',               '组内宣传上网站',       '过了审批的组内宣传写成网站文件并向网站仓库提 PR'),
  ('siteChangeSync',            '网站改动 PR',          '人员加入、身份变更、离开和成果录用写成网站 PR，读回 PR 的合并情况'),
  ('site_live_tick',            '网站上线上报',         '网站 PR 合并后迟迟没收到上线结果的，告诉申请人'),
  ('siteReadSync',              '读回网站条目',         '读回网站仓库 main 上的人员、论文条目，与人员档案、成果对照'),
  ('due_job_purge',             '清理到期队列',         '办过的到期登记满 14 天后清掉'),
  ('siteBranchSync',            '删网站分支',           '合并后删掉正则开的网站分支'),
  ('githubHealth',              'GitHub webhook 健康',  '看 webhook 是否正常、清投递记录'),
  ('arxivSync',                 'arXiv 版本与撤稿',     '每周读一次登记过的 arXiv 编号，记下新版本和撤稿'),
  ('feedbackReplySync',         '反馈回复发到 GitHub',  '把回复发成议题评论，办完私信提交人，没发成的按次数重试'),
  ('f_tick',                    '访问令牌到期',         '访问令牌快到期、已到期告诉本人'),
  ('i_tick',                    '任务与授权到期',       '任务到期前和逾期、RA 考核小任务、岗位授权到期的提醒'),
  ('directorAuth',              '中心负责人令牌续期',   '访问令牌离到期不足 40 分钟时换新，刷新令牌一起换'),
  ('calendarSync',              '中心日历同步',         '把排期写到中心日历，读回日历上的改动'),
  ('interviewCalendarSync',     '面试日历同步',         '把面试时间写进飞书日历并提醒'),
  ('meeting_schedule_tick',     '会议排期',             '按规则补排、补写日历，到点开会、超时散会，发征稿和预告'),
  ('meetingSync',               '读飞书会议',           '读会议号对应的飞书会议、录制和签到，挂上会议号'),
  ('meeting_live_tick',         '会议现场',             '发签到通知、更新现场卡片，散会后收尾并发散会小结'),
  ('transcriptSync',            '录音逐字稿',           '散会后取录制、妙记和逐字稿，提取质疑草稿，没取到的重试'),
  ('grantTestSync',             '测试会录制',           '测试会会后查录制、妙记和逐字稿'),
  ('snapshotPdfSync',           '阶段稿快照与幻灯片',   '把阶段稿导出 PDF，给质疑卡建议归类'),
  ('snapshotPdfRetire',         '换下的 PDF 挪走',      '作者上传的 PDF 换下来、一天还没用上的，挪到「已替换」'),
  ('driveReplacedCleanup',      '清理「已替换」旧文件', '清理飞书云盘里已被替换、到期没在用的旧文件'),
  ('snapshot_pdf_remind_tick',  '阶段稿 PDF 提醒',      '截止前约 24 小时提醒还没上传本期 PDF 的作者'),
  ('suggestAxes',               '质疑归类建议',         '用模型给没归类的质疑建议理、据、体、用中的一问'),
  ('paperPostSync',             '论文支持',             '新登记的查论文页，等论文页的每小时查一次，到截止时间截止'),
  ('daily_card_tick',           '每日卡片',             '北京时间 9 点以后给每位在岗成员发当天卡片，每人每天至多一张'),
  ('outbox_card_done_tick',     '待办卡片改已办',       '事情在别处办完的，把原待办卡片改成已办'),
  ('outbox_alert_tick',         '通知发送失败告警',     '通知发送失败的告警到协助群，同一批只告一次'),
  ('q_notice_tick',             '没送达的通知作罢',     '收件人没有飞书身份的通知留满期限作罢，放开防重记录'),
  ('avatarSync',                '飞书头像补齐',         '没登录过的成员经通讯录取头像，取不到的 7 天后再试'),
  ('chatSync',                  '正则所在的群',         '每小时读一次正则所在的飞书群，供研讨会选群'),
  ('contactSync',               '通讯录比对',           '比对飞书通讯录，记下人员变化和离职'),
  ('nasProbe',                  'NAS 与 Aldine 探活',   '每轮探一次 NAS 和 Aldine，不通记中断，恢复时通知资源岗'),
  ('outbox',                    '发送通知',             '把通知队列里的飞书消息发出去')
on conflict (step) do nothing;

-- 报错归类：先看权限（401、403 即使来自外部接口也是凭证问题），再看连接，再看是哪家外部服务，都不是的留着原样。
create or replace function cron_error_kind(p_error text) returns text
language sql immutable as $$
  select case
    when e ~* '(permission denied|42501|(^|[^0-9])40[13]([^0-9]|$)|无权|没有权限|权限不足|not authorized|unauthorized|forbidden)' then 'perm'
    when e ~* '(connect|timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket|(^|[^0-9])5432([^0-9]|$)|network|fetch failed|连不上)' then 'conn'
    when e ~* '(feishu|飞书|\mlark|github|aldine|\mnas\M|云盘|arxiv|zoom)' then 'ext'
    else 'other' end
  from (select coalesce(p_error, '') as e) s
$$;

-- p_steps：[{"step": "coin_tick", "ok": true}, {"step": "...", "ok": false, "error": "..."}]
-- 一轮的提醒合成一条，发到 cron_alert_to 指的地方；「同一步骤 6 小时内只提醒一次」照旧（cron_step.alerted_at）。
create or replace function cron_beat(p_steps jsonb, p_ms int default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  s jsonb; nm text; ok boolean; er text; c cron_step;
  v_name text; v_note text; kind text; item text;
  bad int := 0; alerts int := 0; kinds int := 0;
  n_conn int := 0; n_perm int := 0; n_ext int := 0; n_other int := 0;
  t_conn text := ''; t_perm text := ''; t_ext text := ''; t_other text := '';
  raws text[] := '{}';
  head text; summary text; body text := '';
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_steps, '[]'::jsonb)) loop
    nm := left(coalesce(s->>'step', '?'), 60); ok := coalesce((s->>'ok')::boolean, false); er := left(s->>'error', 500);
    insert into cron_step (step) values (nm) on conflict (step) do nothing;
    select * into c from cron_step where step = nm for update;
    if ok then
      update cron_step set last_ok_at = now(), fails = 0 where step = nm;
      continue;
    end if;
    bad := bad + 1;
    insert into cron_error (step, error) values (nm, er);
    update cron_step set last_err_at = now(), last_error = er, fails = fails + 1 where step = nm;
    if c.alerted_at is not null and c.alerted_at >= now() - interval '6 hours' then continue; end if;
    update cron_step set alerted_at = now() where step = nm;

    alerts := alerts + 1;
    select i.name, i.note into v_name, v_note from cron_step_info i where i.step = nm;
    kind := cron_error_kind(er);
    item := E'\n- ' || coalesce(v_name, nm) || '（' || nm || '）'
         || case when v_note is null or v_note = '' then '' else '：' || v_note end;
    if kind = 'other' then item := item || '；原始报错：' || coalesce(left(er, 200), '原因不明'); end if;
    raws := raws || (nm || ': ' || coalesce(nullif(left(er, 200), ''), '原因不明'));
    if kind = 'conn' then n_conn := n_conn + 1; t_conn := t_conn || item;
    elsif kind = 'perm' then n_perm := n_perm + 1; t_perm := t_perm || item;
    elsif kind = 'ext' then n_ext := n_ext + 1; t_ext := t_ext || item;
    else n_other := n_other + 1; t_other := t_other || item; end if;
  end loop;

  if alerts > 0 then
    -- 每一类一句「影响」和「要不要管」
    if n_conn > 0 then body := body || format(E'\n\n【数据库或外部服务连接临时中断】%s 项：正则一刻钟内自动重试，多半自己恢复；一般不用管，连续失败超过一小时再处理。%s', n_conn, t_conn); end if;
    if n_perm > 0 then body := body || format(E'\n\n【账号或令牌权限不够】%s 项：这项任务这一轮没办成，重试同样会失败；需要负责人检查配置。%s', n_perm, t_perm); end if;
    if n_ext > 0 then body := body || format(E'\n\n【外部接口出错】%s 项：飞书、Zoom、GitHub、Aldine、NAS 一方出错或凭证失效，这项任务这一轮没办成；需要负责人检查凭证或等对方恢复。%s', n_ext, t_ext); end if;
    if n_other > 0 then body := body || format(E'\n\n【其他原因】%s 项：这项任务这一轮没办成，原因见下面的原始报错；需要时找维护的人。%s', n_other, t_other); end if;

    kinds := (n_conn > 0)::int + (n_perm > 0)::int + (n_ext > 0)::int + (n_other > 0)::int;
    head := format('正则的定时任务这一轮有 %s 项没跑成，', alerts);
    if kinds = 1 then
      head := head || case
        when n_conn > 0 then '原因都是数据库或外部服务连接临时中断，正则会自动重试，一般不用处理。'
        when n_perm > 0 then '原因都是账号或令牌权限不够，需要负责人检查配置。'
        when n_ext > 0 then '原因都是外部服务出错，需要负责人检查凭证或等对方恢复。'
        else '原因是其他错误，原因见下面的原始报错，需要时找维护的人。' end;
    else
      summary := concat_ws('、',
        case when n_conn > 0 then '连接临时中断 ' || n_conn || ' 项' end,
        case when n_perm > 0 then '账号或令牌权限不够 ' || n_perm || ' 项' end,
        case when n_ext > 0 then '外部服务出错 ' || n_ext || ' 项' end,
        case when n_other > 0 then '其他原因 ' || n_other || ' 项' end);
      head := head || format('原因有 %s 类：%s。', kinds, summary);
    end if;
    body := head || body
         || E'\n\n详情：在正则的 /health 页看最近一轮的结果和最近出错的步骤。'
         || E'\n原始报错（给维护的人看）：' || array_to_string(raws, '；');

    if pp_text('cron_alert_to', 'assist') = 'director' then
      insert into feishu_outbox (target, payload, user_id)
      select coalesce(u.feishu_union_id, u.feishu_open_id), jsonb_build_object('text', body), u.id
        from app_user u where u.active and u.role = 'director' and coalesce(u.feishu_union_id, u.feishu_open_id) is not null;
    else
      insert into feishu_outbox (target, payload) values ('assist', jsonb_build_object('text', body, 'kind', 'remind', 'by', '正则'));
    end if;
  end if;

  insert into cron_tick (id, last_at, ms, failed) values (1, now(), p_ms, bad)
  on conflict (id) do update set last_at = excluded.last_at, ms = excluded.ms, failed = excluded.failed;
  delete from cron_error where at < now() - interval '90 days';
  return bad;
end $$;
