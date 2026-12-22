-- 助理轮转可整体暂停（中心负责人 2026-12-22「取消掉给他们派活，暂停掉轮转制度」）
--   规则参数 assist_paused（助理轮转一组，中心负责人在「规则参数」里改；默认不暂停，线上 2026-12-23 起打开）。暂停期间：
--   一、新反馈转成议题时不再轮到助理，由中心负责人负责，议题不指派；不能改派。
--   二、GitHub 上的指派不再起算计时、不建任务；已在计时的照旧收尾（取消指派即结束，不计入考评）。
--   三、不发每日提醒和逾期汇总，不催登记 GitHub 账号。
--   四、不提出免去助理岗位的议题；还没开始表决的自动撤回。已开始表决的不动。
--   已按期完成的议题照常发名义币；历史记录、助理岗名单都保留。恢复时把参数改回「否」，此后的指派重新起算。
-- 以下函数按库里当前的定义改，找不到要改的地方就报错，不会悄悄漏掉。
-- 指南：已同步（助理轮转暂停）
insert into path_param (key, value) values ('assist_paused', 'false'::jsonb) on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('assist_paused', '助理轮转', '暂停助理轮转', 'bool', null, null, false, 'false',
   '打开后不再派议题、不计时、不提醒、不提出免去助理岗位；新反馈由中心负责人负责', 9)
on conflict (key) do nothing;

create or replace function assist_paused() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select value = 'true'::jsonb from path_param where key = 'assist_paused'), false) $$;
revoke all on function assist_paused() from public;
grant execute on function assist_paused() to app_api;

create or replace function feedback_next_owner() returns uuid language sql stable security definer set search_path = public as $$
  select p.user_id from feedback_pool() p where not assist_paused() order by p.open_n, p.last_at nulls first, p.user_id limit 1
$$;
revoke all on function feedback_next_owner() from public;

do $$
declare r record; d text; n text;
  guard constant text := $x$raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;$x$;
begin
  for r in select * from (values
    ('assist_assign_sync(integer)', 'i.id is null and app_now() >= assist_from() then',
     'i.id is null and app_now() >= assist_from() and not assist_paused() then'),
    ('assist_remind_tick()', guard, guard || E'\n  if assist_paused() then return 0; end if;'),
    ('assist_github_tick()', guard, guard || E'\n  if assist_paused() then return 0; end if;'),
    ('assist_check_tick()', guard, guard || $x$
  if assist_paused() then
    for m in select mm.* from motion mm where mm.ref_kind = 'assist_removal' and mm.status in ('proposed', 'seconded')
             and exists (select 1 from assist_motion a where a.motion_id = mm.id) loop
      perform motion_auto_withdraw('assist_removal', m.ref_id, null);
      update motion set note = '助理轮转已暂停，自动撤回' where id = m.id;
      update assist_motion set withdrawn_at = app_now() where motion_id = m.id;
      k := k + 1;
    end loop;
    return k;
  end if;$x$),
    ('assist_reassign(integer, uuid)', $x$raise exception '由中心负责人改派' using errcode = '42501'; end if;$x$,
     $x$raise exception '由中心负责人改派' using errcode = '42501'; end if;
  if assist_paused() then raise exception '助理轮转已暂停，不能改派'; end if;$x$),
    ('feedback_issue_save(uuid, integer, text, text)', '中心负责人（轮转池里没人，兜底）', '中心负责人')
  ) as t(fn, a, b) loop
    d := pg_get_functiondef(('public.' || r.fn)::regprocedure);
    n := replace(d, r.a, r.b);
    if n = d then raise exception '% 里没有找到要改的地方', r.fn; end if;
    execute n;
  end loop;
end $$;
