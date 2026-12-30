// 研究目录「研究单元申请」一栏（12-23 重做）：一份申请一行，点进去看内容、修改、撤回；本人被退回的排在前面，行上写原因、有「重新提交」（0778）；中心负责人从这里去决定；主操作「申请研究单元」在工具栏。
// 数据、权限、表单和接口调用与旧组件共用（pages/Apply.tsx 的 unitApplyActs）。
// 从待办或飞书卡片点进来（#/research/apply/<申请>）直接打开那一份；/new 直接打开申请表
import { useEffect, useState, type ReactNode } from 'react';
import { useViews, type Me, type Project, type ProjectTag, type UnitApply, type PeoplePick } from '../../api';
import { hostsUnits } from '../../hosts';
import { can } from '../../base';
import { bjAt } from '../../mainTask';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { topicHref } from '../../nav';
import { unitApplyActs, unitStage } from '../../pages/Apply';
import { FileLinks } from '../../unitFiles';
import { type Act, ActHost, Button, DetailPanel, Empty, Group, Loading, type ObjAct, Page, ListRow, SectionHead } from '../kit';

export function UnitApplySeg({ me, focus, onFormClose }: { me: Me; focus?: string; onFormClose: () => void }) {
  const { data, error, reload } = useViews<{ units: UnitApply[]; tags: ProjectTag[]; projects: Project[]; people: PeoplePick[] }>({ units: ['unit_apply'], tags: ['project_tag'], projects: ['project'], people: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [tap, setTap] = useState<string | null>(null);
  useEffect(() => { if (data && focus && data.units.some((u) => u.id === focus)) { setTap(focus); document.getElementById(`unit-apply-${focus}`)?.scrollIntoView({ block: 'center' }); } }, [!!data, focus]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} />;
  const finance = can(me, 'budget.setup'), director = me.role === 'director';
  const waiting = new Set(data.tags.filter((x) => x.proposed).map((x) => x.id));
  const hosts = data.projects.filter((p) => hostsUnits(p) && p.active && !waiting.has(p.id)).sort((a, b) => a.code.localeCompare(b.code));
  const A = unitApplyActs(me, data.people, hosts);
  const rows = data.units.filter((u) => u.proposed || u.mine).sort((a, b) => b.applied_at.localeCompare(a.applied_at));
  const canDecide = (u: UnitApply) => director && u.proposed && !u.return_note && !!u.parent_ok_at;
  const u = rows.find((x) => x.id === tap);
  const facts: [string, ReactNode][] = u ? [[t('状态'), unitStage(u)[0]], [t('退回原因'), u.return_note], [t('以前的退回'), u.returns.map((x) => `${[bjAt(x.at), x.by].filter(Boolean).join(' · ')}\n${x.note ?? ''}`).join('\n\n')], [t('编号'), u.code],
    [t('所挂课题'), <a className="text-brand hover:underline" href={topicHref(u.parent_id, 'units')}>{u.parent_name}</a>], [t('申请人'), u.owner_name ?? '—'], [t('成员'), u.member_names], [t('说明'), u.apply_note], [t('附件'), u.files.length > 0 && <FileLinks files={u.files} />],
    [t('课题负责人'), u.parent_ok_by_name ? t('{0} 已同意', { 0: u.parent_ok_by_name }) : u.parent_owner_name], [t('中心负责人'), !u.proposed && u.checked_by_name ? t('{0} 同意', { 0: u.checked_by_name }) : '']] : [];
  const acts: ObjAct[] = u ? [
    ...(canDecide(u) ? [{ label: t('去决定'), href: `#/decide/${u.id}` }] : []),
    ...(u.mine && u.proposed && !u.return_note ? [{ label: t('修改'), onClick: () => setAct(A.edit(u)) }] : []),
    ...((u.mine || finance) && u.proposed ? [{ label: t('撤回'), onClick: () => setAct(A.withdraw(u)) }] : []),
    ...(!u.proposed ? [{ label: t('打开研究单元'), href: unitHref(u.id) }] : [])] : [];
  const todo = rows.filter((x) => canDecide(x)), back = rows.filter((x) => x.mine && x.proposed && x.return_note), rest = rows.filter((x) => !todo.includes(x) && !back.includes(x) && x.proposed), done = rows.filter((x) => !x.proposed);
  const row = (x: UnitApply) => <div key={x.id} id={`unit-apply-${x.id}`} className={`border-b border-sep last:border-b-0 ${focus === x.id ? 'bg-fill' : ''}`}><ListRow title={x.name} sub={`${x.owner_name ?? '—'} · ${x.parent_name}`} value={unitStage(x)[0]} onClick={() => setTap(x.id)} /></div>;
  return <Page>
    <div id="unit-apply">
      {todo.length > 0 && <><SectionHead>{t('等我办')}</SectionHead><Group>{todo.map(row)}</Group></>}
      {back.length > 0 && <><SectionHead>{t('退回给我的')}</SectionHead><Group>{back.map((x) => <div key={x.id} id={`unit-apply-${x.id}`} className={`flex items-center border-b border-sep pr-4 last:border-b-0 ${focus === x.id ? 'bg-fill' : ''}`}>
        <div className="min-w-0 flex-1"><ListRow title={x.name} sub={<><span className="block">{x.parent_name}</span><span className="block whitespace-pre-wrap text-foreground">{t('退回原因：{0}', { 0: x.return_note ?? '' })}</span></>} onClick={() => setTap(x.id)} /></div>
        <Button size="sm" className="shrink-0" onClick={() => setAct(A.edit(x))}>{t('重新提交')}</Button></div>)}</Group></>}
      <SectionHead note={t('随时提交')}>{t('申请')}</SectionHead>
      <Group>{rest.length === 0 ? <Empty plain>{t('没有在办的研究单元申请。')}</Empty> : rest.map(row)}</Group>
      {done.length > 0 && <><SectionHead>{t('已成立')}</SectionHead><Group>{done.map(row)}</Group></>}
    </div>
    {u && <DetailPanel title={u.name} facts={facts} acts={acts} onClose={() => setTap(null)}>
      {u.mine && u.proposed && u.return_note && <Button kind="primary" className="w-full" onClick={() => { setTap(null); setAct(A.edit(u)); }}>{t('重新提交')}</Button>}
    </DetailPanel>}
    <ActHost act={act ?? (focus === 'new' ? A.edit() : null)} onClose={() => (act ? setAct(null) : onFormClose())} onDone={reload} />
  </Page>;
}
