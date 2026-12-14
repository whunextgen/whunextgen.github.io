import { useState } from 'react';
import { rpc, type Project, type ThesisKind, type UnitStatus } from './api';
import { ActionDialog, Badge, type Field } from './ui';
import { t } from './i18n';
import { aldineProjectPath } from './aldine-core';
import { topicHref } from './nav';
import { NasPath } from './nasPath';
import { AldineManual } from './aldineManual';

// 研究单元的基本项（0300）：状态、在招募、绑定的 Aldine 项目（0370：一个研究单元绑一个，负责人设定）、代码仓库、目标会议。在研究单元主页页首；在招募的开关在「名单与招募」。
// 状态由待批、停用算出：申请中、进行中、已结束；投稿、录用不是状态。
export const UNIT_STATUS: Record<UnitStatus, string> = { applying: t('申请中'), active: t('进行中'), ended: t('已结束') };
// 毕业论文的标记（0613）：硕士学位论文、博士学位论文；不标的是普通研究单元
export const THESIS: Record<ThesisKind, string> = { master: t('硕士学位论文'), phd: t('博士学位论文') };
const TONE: Record<UnitStatus, string> = { applying: 'warn', active: 'ok', ended: '' };
// 研究单元主页的地址（Unit.tsx）；tab 为本期、迭代历史、里程碑与成果、名单与招募、资源与代币之一
export type UnitTab = 'now' | 'history' | 'outcome' | 'roster' | 'resource';
// tab 写 biweekly 的打开「本期」并滚到双周表一节（第二轮整理第 4 步，双周表在研究单元主页登）
export const unitHref = (id: string, tab?: UnitTab | 'biweekly') => `#/unit/${id}${tab && tab !== 'now' ? `/${tab}` : ''}`;
// 指向课题或研究单元的链接：研究单元进主页，课题进课题页
export const projectHref = (p: { id: string; layer?: string | null }) => p.layer === 'paper' ? unitHref(p.id) : topicHref(p.id);
export const UnitStatusBadge = ({ s }: { s: UnitStatus | null | undefined }) => s ? <Badge tone={TONE[s]}>{UNIT_STATUS[s]}</Badge> : null;

type Act = { title: string; hint?: string; label: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> };

export function UnitBasics({ unit: u, director, onChange, members }: { unit: Project; director: boolean; onChange: () => void; members?: number }) {
  const [act, setAct] = useState<Act | null>(null);
  if (u.layer !== 'paper' || !u.unit_status) return null;
  const ended = u.unit_status === 'ended';
  const canEdit = u.can_edit_basics && (!ended || director);
  // 一次改一项：只提交改动了的，空的即清掉
  const editAct: Act = { title: t('基本项：{name}', { name: u.name }), label: t('保存'),
    hint: t('负责人、名单里的人和中心负责人可以改。代码仓库只收 https:// 开头的链接；目标会议写简称和年份，如 ACL 2027。留空即清掉。'),
    fields: [{ name: 'repo_url', label: t('代码仓库链接'), required: false, value: u.repo_url ?? '' },
      { name: 'target_venue', label: t('目标会议'), required: false, value: u.target_venue ?? '' }],
    run: async (v) => {
      for (const f of ['repo_url', 'target_venue'] as const) {
        if ((v[f] ?? '').trim() !== (u[f] ?? '')) await rpc('set_unit_basic', { unit: u.id, field: f, value: (v[f] ?? '').trim() || null });
      }
    } };
  const bindAct: Act = { title: t('绑定 Aldine 项目：{name}', { name: u.name }), label: t('保存'),
    hint: t('一个研究单元绑定一个 Aldine 项目：阶段稿、录用稿只从这个项目交，双周表按它读提交记录，研讨会质疑写成它上面的批注，名单里的人自动共享。填 Aldine 项目地址 /p/ 后面的编号；留空即解除绑定。只有负责人和中心负责人可以改。'),
    fields: [{ name: 'aldine', label: t('Aldine 项目（编号）'), required: false, value: u.aldine_main ?? '' }],
    run: (v) => rpc('set_unit_aldine', { unit: u.id, aldine: (v.aldine ?? '').trim() || null }) };
  const thesisAct: Act = { title: t('毕业论文：{name}', { name: u.name }), label: t('保存'),
    hint: t('只在读硕士、博士研究生的学位论文标为毕业论文，每人只能有一个；研究单元的负责人须是学生本人。标记由研究单元负责人、中心负责人或人事岗设置；不标即普通研究单元。'),
    fields: [{ name: 'thesis', label: t('毕业论文'), value: u.thesis ?? '', options: [['', t('不标：普通研究单元')], ['master', THESIS.master], ['phd', THESIS.phd]] }],
    run: (v) => rpc('set_unit_thesis', { unit: u.id, thesis: v.thesis || null }) };
  const endAct: Act = { title: t('结束研究单元：{name}', { name: u.name }), label: t('结束'), danger: true,
    hint: t('结束后研究单元不再登记双周表、交阶段稿，也不再招募，不计入本期的统计和提醒；名单里的人会收到通知。同时：没用完的名义币作废，API key 和卡时收回，未开的报告申请撤销，进行中的试做终止，未处理的意向关闭。已提交的支出申请照常办理。结束后要恢复，须由中心负责人重新开始。'),
    fields: [], run: () => rpc('end_unit', { unit: u.id }) };
  const reopenAct: Act = { title: t('重新开始：{name}', { name: u.name }), label: t('重新开始'),
    hint: t('研究单元恢复为进行中，在招募保持结束前的设置。'), fields: [], run: () => rpc('reopen_unit', { unit: u.id }) };
  const dash = <span className="sub2" style={{ marginLeft: 0 }}>{t('未填')}</span>;
  return (
    <div className="card unit-basics">
      <h3>{t('研究单元基本项')} <UnitStatusBadge s={u.unit_status} />{u.unit_status === 'active' && <> <Badge tone={u.recruiting ? 'ok' : ''}>{u.recruiting ? t('在招募') : t('不招募')}</Badge></>}</h3>
      <dl className="kv">
        <div><dt>{t('状态')}</dt><dd>{UNIT_STATUS[u.unit_status]}{u.unit_status === 'applying' && <span className="sub2">{t('成立后自动转为进行中')}</span>}</dd></div>
        {u.unit_status === 'active' && <div><dt>{t('在招募')}</dt><dd><a href={unitHref(u.id, 'roster')}>{u.recruiting ? t('打开：出现在双选里，可以表达意向') : t('关上：不收新的意向')}</a></dd></div>}
        <div><dt>{t('毕业论文')}</dt><dd>{u.thesis ? <Badge tone="pri">{THESIS[u.thesis]}</Badge> : <span className="sub2" style={{ marginLeft: 0 }}>{t('不标：普通研究单元')}</span>}</dd></div>
        <div><dt>{t('Aldine 项目')}</dt><dd>{u.aldine_main ? <a href={aldineProjectPath(u.aldine_main)} target="_blank" rel="noreferrer">{u.aldine_main}</a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未绑定')}</span>}</dd></div>
        <div><dt>{t('代码仓库')}</dt><dd>{u.repo_url ? <a href={u.repo_url} target="_blank" rel="noreferrer">{u.repo_url}</a> : dash}</dd></div>
        <div><dt>{t('目标会议')}</dt><dd>{u.target_venue ?? dash}</dd></div>
        <NasPath project={u.id} />
        {members != null && <div><dt>{t('名单人数')}</dt><dd><a href={unitHref(u.id, 'roster')}>{t('{n} 人', { n: members })}</a></dd></div>}
      </dl>
      <AldineManual unit={u.id} />
      <div className="ir-acts">
        {canEdit && <button className="sm ghost" onClick={() => setAct(editAct)}>{t('修改基本项')}</button>}
        {u.can_manage_unit && !ended && <button className="sm ghost" onClick={() => setAct(bindAct)}>{u.aldine_main ? t('改绑定') : t('绑定 Aldine 项目')}</button>}
        {u.can_set_thesis && (!ended || director) && <button className="sm ghost" onClick={() => setAct(thesisAct)}>{u.thesis ? t('改毕业论文标记') : t('标记毕业论文')}</button>}
        {u.can_manage_unit && u.unit_status === 'active' && <button className="sm ghost" onClick={() => setAct(endAct)}>{t('结束研究单元')}</button>}
        {director && ended && <button className="sm ghost" onClick={() => setAct(reopenAct)}>{t('重新开始')}</button>}
      </div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(onChange)} onClose={() => setAct(null)} />}
    </div>
  );
}
