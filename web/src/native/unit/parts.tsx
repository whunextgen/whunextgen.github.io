// 研究单元页用到的两块：认领 Aldine 署名、基本信息。
// 数据、权限和调用与原来相同（unitBasics.tsx、unitProgress.tsx）。
import { useState, type ReactNode } from 'react';
import { rpc, type Me, type Project, type UnitRound } from '../../api';
import { day } from '../../base';
import { UNIT_STATUS } from '../../unitBasics';
import { aldineProjectPath } from '../../aldine-core';
import { NasPath } from '../../nasPath';
import { AldineManual } from '../../aldineManual';
import { UnitThesis } from '../../mainTask';
import { ProjectStaffActs } from '../../pages/Projects';
import { topicHref } from '../../nav';
import { t } from '../../i18n';
import { ActDialog, Button, Facts, type Field, PaneHead } from '../kit';
import { OpenIcon } from '../icons';

export type Act = { title: string; hint?: ReactNode; submitLabel?: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown>; extra?: (v: Record<string, string>) => ReactNode };
type UnitStatus = NonNullable<Project['unit_status']>;
// 对不上人的 Aldine 署名：名单里的人点「这是我」认领
export function ClaimNames({ unit, names, onDone }: { unit: string; names: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState<string | null>(null);
  if (!names.length) return null;
  const claim = async (a: string) => {
    setBusy(a); setMsg('');
    try { const n = await rpc('claim_aldine_name', { unit, author: a }); setMsg(t('已认领，补上了 {0} 次提交。', { 0: Number(n) || 0 })); onDone(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  return (
    <div className="space-y-2 border-t border-sep px-4 py-3">
      <p className="text-small text-muted-foreground">{t('把你的 Aldine 署名对到正则：这些署名的提交对不上人。是你的，点「这是我」。')}</p>
      <div className="flex flex-wrap gap-2">{names.map((a) => <Button key={a} size="sm" disabled={!!busy} onClick={() => setAsk(a)}>{a} · {t('这是我')}</Button>)}</div>
      {msg && <p className="text-small text-muted-foreground">{msg}</p>}
      {ask && <ActDialog title={t('「{0}」是你在 Aldine 上的署名？', { 0: ask })} hint={t('认领后这个研究单元里署这个名字的提交都算你的。')} submitLabel={t('认领这个署名')} fields={[]}
        onSubmit={() => claim(ask)} onClose={() => setAsk(null)} />}
    </div>
  );
}

// ---------- 基本信息（0300）：编号、状态、Aldine 项目、代码仓库、目标会议 ----------
const Unset = () => <span className="text-muted-foreground">{t('未填')}</span>;
// 绑定、改绑定 Aldine 项目：基本信息和页头的「绑定 Aldine」用同一个
export const bindAct = (u: Project): Act => ({ title: t('绑定 Aldine 项目：{name}', { name: u.name }), submitLabel: t('保存'),
  hint: t('一个研究单元绑定一个 Aldine 项目：阶段稿、录用稿只从这个项目交，本期的提交次数从它读，研讨会质疑写成它上面的批注，名单里的人自动共享。填 Aldine 项目地址 /p/ 后面的编号；留空即解除绑定。只有负责人和中心负责人可以改。'),
  fields: [{ name: 'aldine', label: t('Aldine 项目（编号）'), required: false, value: u.aldine_main ?? '' }],
  run: (v) => rpc('set_unit_aldine', { unit: u.id, aldine: (v.aldine ?? '').trim() || null }) });
export function BasicsPane({ unit: u, me, door, onChange, setAct, banner, rounds }: { unit: Project; rounds: UnitRound[]; me: Me; door: boolean; onChange: () => void; setAct: (a: Act) => void; banner?: ReactNode }) {
  const director = me.role === 'director';
  const ended = u.unit_status === 'ended';
  const canEdit = u.can_edit_basics && (!ended || director);
  // 一次改一项：只提交改动了的，空的即清掉
  const editAct: Act = { title: t('基本项：{name}', { name: u.name }), submitLabel: t('保存'),
    hint: t('负责人、名单里的人和中心负责人可以改。代码仓库只收 https:// 开头的链接；目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间，不能早于今天。目标会议和投稿截止日都填了即算设定投稿目标。留空即清掉。'),
    fields: [{ name: 'repo_url', label: t('代码仓库链接'), required: false, value: u.repo_url ?? '' },
      { name: 'target_venue', label: t('目标会议'), required: false, value: u.target_venue ?? '' },
      { name: 'target_due', label: t('投稿截止日'), type: 'date', required: false, value: u.target_due ? day(u.target_due) : '' }],
    run: async (v) => {
      for (const f of ['repo_url', 'target_venue'] as const) {
        if ((v[f] ?? '').trim() !== (u[f] ?? '')) await rpc('set_unit_basic', { unit: u.id, field: f, value: (v[f] ?? '').trim() || null });
      }
      if ((v.target_due ?? '') !== (u.target_due ? day(u.target_due) : '')) await rpc('set_unit_basic', { unit: u.id, field: 'target_due', value: v.target_due || null });
    } };
  // 还没决定的申请随结束撤回；已通过还没投出的，问留不留
  const undecided = rounds.filter((x) => x.reg && ['fill', 'decide'].includes(x.stage)), passed = rounds.filter((x) => x.reg && !x.sub && !['fill', 'decide'].includes(x.stage));
  const endAct: Act = { title: t('结束「{name}」？', { name: u.name }), submitLabel: t('结束研究单元'), danger: true,
    hint: t('结束后研究单元不再交阶段稿，不计入本期的统计和提醒；名单里的人会收到通知。同时：没用完的名义币作废，API key 和卡时收回，未开的报告申请撤销。已提交的支出申请照常办理。结束后要恢复，须由中心负责人重新开始。') + (undecided.length ? t('还没决定的投稿申请（{0}）自动撤回。', { 0: undecided.map((x) => x.venue).join(t('、')) }) : ''),
    fields: passed.length ? [{ name: 'keep', label: t('已通过的投稿申请：{0}', { 0: passed.map((x) => x.venue).join(t('、')) }), value: 'yes', options: [['yes', t('留着，照常投')], ['no', t('一起撤回')]] }] : [], run: (v) => rpc('end_unit', { unit: u.id, keep: passed.length ? v.keep === 'yes' : null }) };
  const reopenAct: Act = { title: t('重新开始「{name}」？', { name: u.name }), submitLabel: t('重新开始'),
    hint: t('研究单元恢复为进行中。'), fields: [], run: () => rpc('reopen_unit', { unit: u.id }) };
  const set = canEdit || u.can_manage_unit;
  return <div>
    <PaneHead title={t('基本信息')} actions={set ? <>{canEdit && <Button onClick={() => setAct(editAct)}>{t('修改')}</Button>}
      {u.can_manage_unit && !ended && <Button onClick={() => setAct(bindAct(u))}>{u.aldine_main ? t('改绑定') : t('绑定 Aldine 项目')}</Button>}</> : undefined} />
    {banner && <div className="mb-3">{banner}</div>}
    <Facts rows={[
      [t('编号'), <span className="font-mono text-sub">{u.code}</span>],
      [t('所属课题'), u.parent_id ? <a className="text-brand hover:underline" href={topicHref(u.parent_id)}>{u.parent_name}</a> : t('未挂课题')],
      [t('状态'), <>{UNIT_STATUS[u.unit_status as UnitStatus]}{u.unit_status === 'applying' && <span className="ml-2 text-small text-muted-foreground">{t('成立后自动转为进行中')}</span>}</>],
      [t('Aldine 项目'), u.aldine_main && !door ? <span className="font-mono text-sub">{u.aldine_main}</span> : u.aldine_main ? <a className="inline-flex items-center gap-1 font-mono text-sub text-brand hover:underline" href={aldineProjectPath(u.aldine_main)} target="_blank" rel="noreferrer">{u.aldine_main}<OpenIcon className="size-4" /></a> : <span className="text-muted-foreground">{t('未绑定')}</span>],
      [t('代码仓库'), u.repo_url ? <a className="text-brand hover:underline" href={u.repo_url} target="_blank" rel="noreferrer">{u.repo_url}</a> : <Unset />],
      [t('目标会议'), u.target_venue ? <>{u.target_venue}{u.target_due && <span className="ml-2 text-small text-muted-foreground">{t('投稿截止 {0}（北京时间）', { 0: day(u.target_due) })}</span>}</> : u.target_due ? t('投稿截止 {0}（北京时间）', { 0: day(u.target_due) }) : <Unset />],
    ]} />
    <div className="mt-3 overflow-hidden rounded-xl bg-card ring-1 ring-sep has-[dl:empty]:hidden"><dl className="m-0 [&>div]:flex [&>div]:min-h-11 [&>div]:items-baseline [&>div]:gap-3 [&>div]:border-b [&>div]:border-sep [&>div]:px-4 [&>div]:py-3 [&>div:last-child]:border-b-0 [&_dd]:m-0 [&_dd]:flex [&_dd]:min-w-0 [&_dd]:flex-1 [&_dd]:flex-wrap [&_dd]:items-center [&_dd]:gap-2 [&_dt]:w-24 [&_dt]:shrink-0 [&_dt]:text-body [&_dt]:text-muted-foreground"><UnitThesis unit={u} me={me} onChange={onChange} /><NasPath project={u.id} /></dl></div>
    <div className="mt-6"><AldineManual unit={u.id} />
      <ProjectStaffActs me={me} r={u} onChange={onChange} /></div>
    {((u.can_manage_unit && u.unit_status === 'active') || (director && ended)) && <div className="mt-6 flex flex-wrap gap-2 border-t border-sep pt-4">
      {u.can_manage_unit && u.unit_status === 'active' && <Button onClick={() => setAct(endAct)}>{t('结束研究单元')}</Button>}
      {director && ended && <Button onClick={() => setAct(reopenAct)}>{t('重新开始')}</Button>}
    </div>}
  </div>;
}
