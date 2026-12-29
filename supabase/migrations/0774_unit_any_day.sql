-- 0774 研究单元申请：随时办理，不再要课题负责人同意（中心负责人 2026-12-29 定：
--   「新的研究单元随时可以申请，不用等开放日了」「课题负责人是否同意也可以取消」）
-- 提交后直接由中心负责人决定；退回也只由中心负责人退回，写明原因，申请人改好再提交。课题负责人看得到申请，成立时照旧通知（confirm_unit）。
-- project.parent_ok_at 从此记送交中心负责人决定的时间，parent_ok_by 不再填；以前同意过的记录不动。双周表的登记日不动。
-- 按库里当前的函数体替换，可以重跑。
-- 指南：已同步（web/src/guide.tsx；docs/manual/unit-owner.md、topic-owner.md、director.md、member.md）
do $$
declare d text; n text;
begin
  -- 一、提交即送中心负责人决定，不再给课题负责人发待同意的通知
  d := pg_get_functiondef('public.propose_unit(uuid, uuid, text, date, date, text, text)'::regprocedure);
  if d ~ 'unit_consent' then
    n := regexp_replace(d, $x$\n  if has_perm\('budget\.project', p_parent\) then\n[^\n]*parent_ok_by = app_uid\(\)[^\n]*\n  else\n[^\n]*unit_consent[^\n]*\n  end if;$x$, E'\n' || $x$  update project set parent_ok_at = now() where id = uid;   -- 0774：直接送中心负责人决定$x$);
    if n ~ 'unit_consent' or n !~ '0774' then raise exception 'propose_unit：课题负责人同意一段没有换掉'; end if;
    execute n;
  end if;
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

-- 四、课题负责人的同意、退回停用。旧卡片上的按钮点了，说明现在怎么办
create or replace function public.approve_unit(p_unit uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  raise exception '研究单元申请不再需要课题负责人同意，提交后直接由中心负责人决定';
end $$;

create or replace function public.return_unit(p_unit uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u project; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into u from project where id = p_unit for update;
  if not found or u.layer <> 'paper' or not u.proposed or u.applied_at is null then raise exception '该研究单元不是待决定的申请'; end if;
  if n is null then raise exception '请填写退回原因'; end if;
  update project set parent_ok_by = null, parent_ok_at = null, return_note = n, checked_by = app_uid(), checked_at = now() where id = p_unit;
  perform center_close('unit', p_unit, null, 'returned', n);
  perform notify_user(u.owner_id, format('研究单元申请「%s」已退回：%s', u.name, n));
end $$;

-- 五、还在等课题负责人同意的，直接送中心负责人决定；已退回的不动，等申请人改好再提交
update project set parent_ok_at = now()
 where layer = 'paper' and proposed and active and applied_at is not null and return_note is null and parent_ok_at is null;

-- 六、课题负责人「研究单元申请按时办理」这条职责停用
update director_task set active = false where code = 'duty_unit_consent' and active;
