-- 0320 #225-3 群通知记录按 can_notice 控制（导航一层）
--   0319 给 api.promotion 加了 can_notice，但那只有本人自己提交过、或者是审批人时才有一行；
--   没提交过宣传的人拿不到这个值，导航层无从判断。这里另给一个只读的小视图，和 api.hr_navigation 一个写法：
--   只回答「本人能不能管群通知」，不带任何业务记录。谁算能管，仍用 0282 的 promotion_can_notice：
--   现在的宣传审批人，加上中心负责人（没有在用的审批人时，就是中心负责人）。
--   前端在 web/src/main.tsx 取一次并进 navSees，web/src/nav.ts 的 ITEM_TABS 用它控制「群通知记录」一栏。
create or replace view api.promotion_navigation as
select promotion_can_notice(app_uid()) as can_notice
where app_uid() is not null;

grant select on api.promotion_navigation to app_api;
