-- 所有停滞的研究单元每一场会都进议程（议题 #289「所有停滞项目要自动进入当期联席会议的讨论议程」）
-- 查明（代码）：
--   一、过问议题只在「这一期刚转为停滞」的那一次生成：unit_stall_tick 只在 stall_notice 新记一条时调 stall_motions，
--       stall_motions 里还有「这个研究单元 27 天内有任何过问议题就不再生成」的闸门。
--       主持人记下过问结果后议题已办结（effective），不算在办，但 27 天内不会补新的：
--       研究单元还停滞着，接下来一两次会的议程里却没有它。
--   二、这一期的 stall_notice 已经记过（定时任务重启、过户当天没跑到、0119 上线前就已停滞）的，也不会补生成过问议题。
--   三、72 小时通知和到点开会挂议程都只看现有议题，不补当前已停滞的研究单元。
-- 这次改：
--   一、过问议题只按「这个研究单元有没有在办的过问议题」去重（proposed、seconded、voting），不再按 27 天卡；
--       生成时机仍是每期一次（stall_notice 每期一条），主持人记下结果后，下一期照常再生成一份。
--   二、新增 stall_motions_sync()：把当前全部停滞的研究单元补进议程。
--       还在停滞、没有在办过问议题的补一份过问；应予终止的补终止议题（终止议题的规则不动）。
--   三、发 72 小时通知前、到点开会（含临时开的联席会议）挂议程前各补一次，
--       所以每一场会都列当前全部停滞的研究单元，上一场会记下过问结果的也在。
-- 指南：已同步（web/src/guide.tsx 联席会议议程一节、docs/manual 的 unit-owner 与 assistant 两册）

-- ---------- 一、过问议题只按在办的去重 ----------
create or replace function stall_motions(p_unit uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare u project; par project; v_id uuid;
begin
  select * into u from project where id = p_unit;
  select * into par from project where id = u.parent_id;
  if p_status = 'stalled' then
    if exists (select 1 from motion where ref_kind = 'unit_stall' and ref_id = p_unit and status in ('proposed','seconded','voting')) then return; end if;
    v_id := motion_auto('unit_stall', p_unit, null, 'unit', format('过问：研究单元「%s」停滞', u.name),
      format(E'研究单元「%s」（%s）连续两期未登记双周表，已转为停滞。\n所挂课题：%s\n负责人：%s\n\n按章程，超过两周未登记的项目由联席会议优先过问：请负责人到会说明情况和恢复计划。过问不表决；停滞满两期仍未恢复的，按规定转为终止议题。',
        u.name, u.code, coalesce(par.name, '—'), coalesce((select name from app_user where id = u.owner_id), '—')),
      coalesce(u.owner_id, par.owner_id), council_subjects_for(p_unit));
    update motion set mtype = 'inquiry', threshold = 'majority', ballot = 'open' where id = v_id and mtype = 'main';
  elsif p_status = 'terminate' then
    perform motion_auto('project_end', p_unit, null, 'unit', format('终止研究单元「%s」', u.name),
      format(E'研究单元「%s」（%s）停滞满两期仍未恢复登记双周表，按规定应予终止。\n所挂课题：%s\n负责人：%s\n\n表决通过、否决期满后，研究单元停用；成员可以加入其他研究单元，或重新申请。表决前恢复登记的，这一议题自动撤下。',
        u.name, u.code, coalesce(par.name, '—'), coalesce((select name from app_user where id = u.owner_id), '—')),
      coalesce(u.owner_id, par.owner_id), council_subjects_for(p_unit), 'stall');
  end if;
end $$;
revoke execute on function stall_motions(uuid, text) from public;

-- ---------- 二、把当前全部停滞的研究单元补进议程 ----------
create or replace function stall_motions_sync() returns int language plpgsql security definer set search_path = public as $$
declare r record; st text; n int := 0;
begin
  for r in select id from project where layer = 'paper' and active and not proposed order by code loop
    st := unit_stall(r.id);
    if st = 'active' then continue; end if;
    perform stall_motions(r.id, st);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function stall_motions_sync() from public;

-- ---------- 三、发 72 小时通知前、到点开会挂议程前各补一次 ----------
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.session_send_cfp(uuid)'::regprocedure);
  n := replace(d, E'  perform session_card_send(m.id, ''cfp'');',
    E'  if m.kind = ''council'' then perform stall_motions_sync(); end if;\n  perform session_card_send(m.id, ''cfp'');');
  if n = d then raise exception '72 小时通知的函数没有改上'; end if;
  execute n;

  d := pg_get_functiondef('public.session_link_event(uuid, uuid)'::regprocedure);
  n := replace(d, E'if m.kind = ''council'' then\n    perform council_attach(p_event);',
    E'if m.kind = ''council'' then\n    perform stall_motions_sync();\n    perform council_attach(p_event);');
  if n = d then raise exception '开会挂议程的函数没有改上'; end if;
  execute n;
end $$;
