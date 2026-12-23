// 研究目录「研究单元申请」一栏（12-23 重做）：一份申请一行，点进去看内容、同意、退回、确认成立、修改、撤回；主操作「申请研究单元」在工具栏。
// 数据、权限、表单和接口调用与旧组件共用（pages/Apply.tsx 的 unitApplyActs）。
// 从待办或飞书卡片点进来（#/research/apply/<申请>）直接打开那一份；/new 直接打开申请表
import { useEffect, useState, type ReactNode } from 'react';
import { useViews, type Me, type Project, type ProjectTag, type UnitApply, type User } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { topicHref } from '../../nav';
import { unitApplyActs, unitStage } from '../../pages/Apply';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, type ListAct, type SheetAct } from '../list';

export function UnitApplySeg({ me, focus, onFormClose }: { me: Me; focus?: string; onFormClose: () => void }) {
  const { data, error, reload } = useViews<{ units: UnitApply[]; tags: ProjectTag[]; projects: Project[]; users: User[] }>({ units: ['unit_apply'], tags: ['project_tag'], projects: ['project'], users: ['users'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [tap, setTap] = useState<string | null>(null);
  useEffect(() => { if (data && focus && data.units.some((u) => u.id === focus)) { setTap(focus); document.getElementById(`unit-apply-${focus}`)?.scrollIntoView({ block: 'center' }); } }, [!!data, focus]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} />;
  const finance = can(me, 'budget.setup'), recorder = can(me, 'budget.evaluate'), director = me.role === 'director';
  const waiting = new Set(data.tags.filter((x) => x.proposed).map((x) => x.id));
  const hosts = data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && p.active && !waiting.has(p.id)).sort((a, b) => a.code.localeCompare(b.code));
  const A = unitApplyActs(me, data.users, hosts);
  const rows = data.units.filter((u) => u.proposed || u.mine).sort((a, b) => b.applied_at.localeCompare(a.applied_at));
  const canApprove = (u: UnitApply) => u.can_ok && u.proposed && !u.return_note && !u.parent_ok_at;
  // 确认成立缺什么条件就写明，不藏
  const confirmWhy = (u: UnitApply) => !u.meeting_on ? t('有会议日期的才在这里确认成立') : !u.parent_ok_at ? t('所挂课题的负责人同意后方可确认成立') : A.vetoOver(u) || director ? '' : t('否决期届满后方可确认成立');
  const checking = (u: UnitApply) => recorder && u.proposed && !u.return_note;
  const u = rows.find((x) => x.id === tap);
  const facts: [string, ReactNode][] = u ? [[t('状态'), unitStage(u)[0]], [t('退回原因'), u.return_note], [t('编号'), u.code],
    [t('所挂课题'), <a className="text-brand hover:underline" href={topicHref(u.parent_id, 'units')}>{u.parent_name}</a>], [t('申请人'), u.owner_name ?? '—'], [t('成员'), u.member_names], [t('说明'), u.apply_note],
    [t('课题负责人'), u.parent_ok_by_name ? t('{0} 已同意', { 0: u.parent_ok_by_name }) : u.parent_owner_name], [t('会议'), u.meeting_on && t('{0} 通过，{1} 发出纪要', { 0: day(u.meeting_on), 1: day(u.minutes_on) })],
    [t('核对'), !u.proposed ? u.checked_by_name : checking(u) && confirmWhy(u)]] : [];
  const acts: SheetAct[] = u ? [
    ...(canApprove(u) ? [{ label: t('同意'), onClick: () => setAct(A.approve(u)) }] : []),
    ...(checking(u) && !confirmWhy(u) ? [{ label: t('确认成立'), onClick: () => setAct(A.confirm(u)) }] : []),
    ...((recorder || u.can_ok) && u.proposed && !u.return_note ? [{ label: t('退回'), onClick: () => setAct(A.back(u)) }] : []),
    ...(u.mine && u.proposed ? [{ label: t('修改'), onClick: () => setAct(A.edit(u)) }] : []),
    ...((u.mine || finance) && u.proposed ? [{ label: t('撤回'), onClick: () => setAct(A.withdraw(u)) }] : []),
    ...(!u.proposed ? [{ label: t('打开研究单元'), href: unitHref(u.id) }] : [])] : [];
  const todo = rows.filter((x) => canApprove(x) || (checking(x) && !confirmWhy(x))), rest = rows.filter((x) => !todo.includes(x) && x.proposed), done = rows.filter((x) => !x.proposed);
  const row = (x: UnitApply) => <div key={x.id} id={`unit-apply-${x.id}`} className={`border-b border-[var(--zz-sep)] last:border-b-0 ${focus === x.id ? 'bg-[var(--zz-fill)]' : ''}`}><NavRow title={x.name} sub={`${x.owner_name ?? '—'} · ${x.parent_name}`} value={unitStage(x)[0]} onClick={() => setTap(x.id)} /></div>;
  return <ListPage>
    <div id="unit-apply">
      {todo.length > 0 && <><GroupHead>{t('等我办')}</GroupHead><Group>{todo.map(row)}</Group></>}
      <GroupHead right={t('随时提交，每期第一天办理')}>{t('申请')}</GroupHead>
      <Group>{rest.length === 0 ? <GroupNone>{t('没有在办的研究单元申请。')}</GroupNone> : rest.map(row)}</Group>
      {done.length > 0 && <><GroupHead>{t('已成立')}</GroupHead><Group>{done.map(row)}</Group></>}
    </div>
    {u && <DetailSheet title={u.name} facts={facts} acts={acts} onClose={() => setTap(null)} />}
    <ActHost act={act ?? (focus === 'new' ? A.edit() : null)} onClose={() => (act ? setAct(null) : onFormClose())} onDone={reload} />
  </ListPage>;
}
