-- 0640 第 04 步「核算」改成整年一轮（济民 2026-12-16 定）：核算是当年预算里所有课题和项目的核算，一轮全部定完，不再一个课题一个课题地办。
--   一、account_year_state(year)：这一年还差什么（只算，不写）。
--       没放好的行：已提交课题的预算行里，核定数大于已放的（驳回的行也算，0311；算力行不逐行放，0312，驳回了的照样挡着）；
--       API 充值：四个季度各自已放 = 应充值，且应充值不超过已公布的本季度兑换总数（0312 登记学校下达的口径）；
--       待核算完成：已提交、有核定数、还没核算完成的课题；已核算完成的课题数；这一年有没有支出或在办的申请（v_line 的 used、pending，含兑换、劳务）。
--   二、api.budget_account_year：每年一行，给财务岗和中心负责人（read.finance / budget.issue），工具栏和状态行据此写「还差 N 个课题、M 行没放好」。
--   三、account_year_complete(year, note)：权限同 issue_topic（财务岗、中心负责人）。上面全部满足才在同一个事务里把待核算的课题都标为核算完成
--       （逐个走 issue_topic：记核算人、事件、复盘补放检查、通知课题负责人和成员）；不满足就报错，写清还差几个课题、几行没放好、哪几个季度的 API 充值。
--       之后补交明细的课题（登记学校下达前，提交即核定）放好后再点一次，只标新的。
--   四、account_year_reopen(year)：整年撤回。只有这一年还没有任何支出或在办的申请、还没登记学校下达时才能撤回；逐个走 unissue_topic。
--   五、issue_topic、unissue_topic 不再从界面调用，函数留着（上面两个函数里用）。
--   六、给财务岗的提醒和调整核定数的提示改成整年的说法：notify_year_fixed_review、notify_topic_review、adjust_fixed。
-- 指南：已同步（使用指南和财务手册第 04 步：财务岗把当年所有课题和项目放好后整年核算完成一次，撤回也按整年）

create or replace function account_year_state(p_year int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_topics int; v_lines int; v_todo int; v_done int; v_used boolean; api text[] := '{}'; s numeric; d numeric; c numeric; k int;
begin
  select count(distinct v.project_id), count(*) into v_topics, v_lines
  from v_line v join project_budget b on b.year = v.year and b.project_id = v.project_id and b.status = 'submitted'
  where v.year = p_year and coalesce(v.fixed, 0) > v.allocated and (v.rejected_at is not null or not line_is_coin(v.id));
  for k in 1..4 loop
    d := api_due(p_year, k); c := api_coin_total(p_year, k);
    select coalesce(sum(amount), 0) into s from budget_api_place where year = p_year and q = k;
    if c is not null and d > c then api := api || format('第%s季度算力预算 %s 超过兑换总数 %s', k, to_char(d, 'FM999,999,990.00'), to_char(c, 'FM999,999,990.00'));
    elsif s < d then api := api || format('第%s季度 API 充值还差 %s 没放', k, to_char(d - s, 'FM999,999,990.00'));
    elsif s > d then api := api || format('第%s季度 API 充值多放了 %s', k, to_char(s - d, 'FM999,999,990.00'));
    end if;
  end loop;
  select count(*) filter (where b.issued_at is null), count(*) filter (where b.issued_at is not null) into v_todo, v_done
  from project_budget b where b.year = p_year and b.status = 'submitted'
    and exists (select 1 from v_line v where v.year = p_year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0);
  v_used := exists (select 1 from v_line v where v.year = p_year and (v.used > 0 or v.pending > 0));
  return jsonb_build_object('topics', v_topics, 'lines', v_lines, 'api', to_jsonb(api), 'todo', v_todo, 'done', v_done, 'used', v_used,
    'ready', v_topics = 0 and cardinality(api) = 0 and v_todo > 0);
end $$;

create view api.budget_account_year as
  select y.year, y.stage, (s->>'topics')::int as topics, (s->>'lines')::int as lines, array(select jsonb_array_elements_text(s->'api')) as api,
         (s->>'todo')::int as todo, (s->>'done')::int as done, (s->>'used')::boolean as used,
         y.stage in ('fixed','issued') and (s->>'ready')::boolean as can_complete,
         y.stage = 'fixed' and (s->>'done')::int > 0 and not (s->>'used')::boolean as can_reopen
  from budget_year y cross join lateral account_year_state(y.year) s
  where has_perm('read.finance') or has_perm('budget.issue');
grant select on api.budget_account_year to app_api;

create or replace function account_year_complete(p_year int, p_note text default null) returns int language plpgsql security definer set search_path = public as $$
declare y budget_year; s jsonb; gaps text[] := '{}'; r record; n int := 0;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage not in ('fixed','issued') then raise exception '% 年度评定完成后才能核算', p_year; end if;
  s := account_year_state(p_year);
  if (s->>'lines')::int > 0 then gaps := gaps || format('还差 %s 个课题、%s 行没放好', s->>'topics', s->>'lines'); end if;
  gaps := gaps || array(select jsonb_array_elements_text(s->'api'));
  if cardinality(gaps) > 0 then
    raise exception '% 年度还不能核算完成：%。请先在第 04 步核算表里把各行放到项目·科目上；驳回的行要等课题负责人调整、审核通过后再放', p_year, array_to_string(gaps, '；');
  end if;
  if (s->>'todo')::int = 0 then
    raise exception '%', case when (s->>'done')::int > 0 then format('%s 年度各课题已核算完成', p_year) else format('%s 年度没有核定了预算的课题', p_year) end;
  end if;
  for r in select b.project_id from project_budget b join project p on p.id = b.project_id
           where b.year = p_year and b.status = 'submitted' and b.issued_at is null
             and exists (select 1 from v_line v where v.year = p_year and v.project_id = b.project_id and coalesce(v.fixed, 0) > 0)
           order by p.code loop
    perform issue_topic(p_year, r.project_id, p_note);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function account_year_reopen(p_year int) returns int language plpgsql security definer set search_path = public as $$
declare y budget_year; r record; n int := 0;
begin
  perform need_role('finance','director');
  y := lock_year(p_year);
  if y.stage = 'issued' then raise exception '% 年度已登记学校下达，不能撤回核算', p_year; end if;
  if y.stage <> 'fixed' then raise exception '% 年度不在核算阶段', p_year; end if;
  if not exists (select 1 from project_budget where year = p_year and issued_at is not null) then raise exception '% 年度还没有核算完成', p_year; end if;
  if exists (select 1 from v_line v where v.year = p_year and (v.used > 0 or v.pending > 0)) then
    raise exception '% 年度已有支出或在办的申请，不能撤回核算', p_year;
  end if;
  for r in select project_id from project_budget where year = p_year and issued_at is not null order by project_id loop
    perform unissue_topic(p_year, r.project_id);
    n := n + 1;
  end loop;
  return n;
end $$;

select expose('account_year_complete(int, text)', 'account_year_reopen(int)');

-- ---------- 六、提醒和提示改成整年的说法 ----------
do $$
declare r record; d text; n text;
begin
  for r in select * from (values
    (1, 'public.notify_year_fixed_review()', $a$可以逐个核算：%s$a$, $a$全部放到项目·科目上后整年核算完成：%s$a$),
    (2, 'public.notify_topic_review()', $a$可以核算：把各预算行放到项目·科目上后点「核算完成」，核算完成后课题即可支出、兑换名义币$a$,
        $a$可以核算：把各预算行放到项目·科目上；当年各课题都放好后财务岗整年点「核算完成」，核算完成后课题即可支出、兑换名义币$a$),
    (3, 'public.adjust_fixed(uuid, numeric, text)', $a$请先在「按课题核算」中撤回核算，调整后再点「核算完成」$a$,
        $a$请先在第 04 步工具栏「…」里撤回核算（整年撤回），调整后再点「核算完成」$a$)
  ) v(k, sig, o, nw) order by k loop
    d := pg_get_functiondef(r.sig::regprocedure);
    n := replace(d, r.o, r.nw);
    if n = d then raise exception '0640：% 没有改上（%）', r.sig, r.o; end if;
    execute n;
  end loop;
end $$;
