-- 备用金取消（12-31）：不能再申请，也不能再批准；花钱一律走支出申请。
-- 以前的记录留着照旧能查；待审批的一笔只能驳回或撤回，已领用没核销的照旧核销。可以重跑。
-- 指南：已同步（docs/manual/member.md 第十一节、finance.md 第七节）
create or replace function petty_closed() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or (new.status = 'approved' and old.status is distinct from 'approved') then
    raise exception '备用金已取消，请在「单据 › 申请」提交支出申请';
  end if;
  return new;
end $$;
drop trigger if exists petty_closed on petty_cash;
create trigger petty_closed before insert or update of status on petty_cash for each row execute function petty_closed();
