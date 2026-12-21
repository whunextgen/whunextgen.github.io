-- 0657 毕业论文研究单元的申请随时可以办理（接 0656，议题 #327 同一批；原在 finance-portal 分支编号 0636）
-- 按库里当前的函数体替换（pg_get_functiondef），approve_unit、confirm_unit、return_unit 在 0654 以前的最新定义上改，其余不动。
-- 研究单元申请的同意、核对、退回只在登记日办（0089，2026-11-25 定）。毕业论文研究单元（0614 标记）不受这一限制：
-- 中心负责人布置的「建立毕业论文研究单元」以本周联席会议为截止，只能等登记日同意的话按期完成不了；培养路径第八条对本人主线稿件另行规定。
-- 普通研究单元照旧只在登记日办。approve_unit、confirm_unit、return_unit 三处的登记日判断，对标记为毕业论文的研究单元跳过。
-- 指南：已同步（web/src/guide.tsx 主线任务一条；docs/manual/unit-owner.md、topic-owner.md）

do $$
declare f text; d text; n text;
begin
  foreach f in array array['public.approve_unit(uuid)', 'public.confirm_unit(uuid)', 'public.return_unit(uuid, text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'if not is_register_day() then', 'if not is_register_day() and not coalesce((select x.thesis from project x where x.id = p_unit), false) then');
    if n = d then raise exception '%：没有找到登记日的判断', f; end if;
    execute n;
  end loop;
end $$;
