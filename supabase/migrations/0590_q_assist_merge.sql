-- 联动修补第三轮 q 线（补）：assist_issue_event 合并 u 线（0570）与 q 线（0541）的改动
--   以 0570 为底（保留正则里选定的关闭方式、不直接发币、重开作废最近一次完成并收回轮转币、同步议题任务），
--   加上 q 线的规则：以完成关闭、正则里没选关闭方式的，有关联且已合并的 PR 才记为已修复；都没有的不记关闭方式、不发币，
--   由负责人在「反馈」页选关闭方式（feedback_set_close_kind）。
-- 指南：已同步（0541 写过的「采纳币只在真采纳时发」，本文件只是合并，不涉及新的流程）

create or replace function assist_issue_event(p jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n int := (p->>'number')::int; a text := p->>'action'; r text := nullif(p->>'state_reason', ''); i assist_item; f record; uid uuid; pr boolean;
begin
  insert into gh_issue (number, title, url, state, state_reason, closed_at, assignee, created_at, updated_at)
  values (n, left(coalesce(p->>'title', ''), 300), case when p->>'url' ~ '^https://github\.com/' then p->>'url' end,
          case when p->>'state' = 'closed' then 'closed' else 'open' end, r,
          case when p->>'state' = 'closed' then app_now() end, nullif(lower(p->>'assignee'), ''), (p->>'created_at')::timestamptz, now())
  on conflict (number) do update set title = excluded.title, url = coalesce(excluded.url, gh_issue.url), state = excluded.state, state_reason = excluded.state_reason,
    closed_at = case when excluded.state = 'closed' then coalesce(gh_issue.closed_at, app_now()) end, assignee = excluded.assignee,
    created_at = coalesce(gh_issue.created_at, excluded.created_at), updated_at = now();
  if a = 'closed' then
    if r in ('not_planned', 'duplicate') then
      update assist_item set ended = 'excluded', ended_at = app_now(), paused_since = null where issue = n and finished_at is null and ended is null;
      for f in select id from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', case r when 'duplicate' then 'duplicate' else 'wontfix' end);
      end loop;
    else
      perform assist_finish(n, 'completed');
      -- 以完成关闭：正则里回复时选定的关闭方式照旧；没选的，有关联且已合并的 PR 才记为已修复；
      -- 都没有的只关闭、不记关闭方式、不发币，进负责人待办「选关闭方式」（todo_src_q_feedback_kind）。
      -- 采纳币由 feedback.closed 事件按关闭方式发（只有已修复、已采纳发）
      pr := exists (select 1 from gh_pr g where n = any (g.issues) and g.merged_at is not null);
      for f in select id, close_kind from feedback where issue_number = n loop
        perform feedback_set_status(f.id, 'closed', coalesce(f.close_kind, case when pr then 'fixed' end));
      end loop;
    end if;
    return;
  end if;
  if a = 'reopened' then
    -- 重新打开：最近一次完成作废（不论过了几天），已发的轮转币收回
    select * into i from assist_item where issue = n and ended is null and finished_at is not null order by finished_at desc limit 1 for update;
    if found then
      update assist_item set ended = 'voided', ended_at = app_now() where id = i.id;
      select user_id into uid from github_account where lower(login) = lower(i.login);
      if uid is not null then
        perform coin_task_revoke(uid, array['issue_ontime', 'issue_late'], 'issue:' || n, format('议题 #%s 重新打开，那次完成作废', n));
      end if;
    end if;
    update gh_issue set closed_at = null where number = n;
    for f in select id from feedback where issue_number = n loop
      perform feedback_set_status(f.id, 'open', null, 'reopened');
      perform feedback_adopt_revoke(f.id, '的议题重新打开');
    end loop;
  end if;
  perform assist_assign_sync(n);
end $$;
