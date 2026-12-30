import { useState, type ReactNode } from 'react';
import { aldineForm, aldineErrText } from './aldine';
import { list, postForm, rpc, type Achievement, type Milestone, type MilestoneKind, type Project, type ProjectMember } from './api';
import { day, today, type Field } from './base';
import { Button, ConfirmDialog } from './native/kit';
import { t, tn } from './i18n';

// 里程碑与成果（0303）。研究单元只有三个状态；投稿、评审、录用、发表都是迭代时间线上可重复的点。
// 投稿点就是投稿登记（submission）的那一轮：登记投稿、登记评审、改投稿状态都会自动打点，打点也会改投稿登记，两边是同一份数据。
// 平行投稿报备挂在投稿点下，论文支持挂在成果下，组内宣传只放入口链接（第 6 步另做）。录用后铸造实际币不在这里，见研究单元页「资源」里的成果等级。

export const KIND: Record<MilestoneKind, string> = { kickoff: t('开题'), draft: t('完整稿'), submit: t('投稿'), review: t('评审结果'), reject: t('被拒'), withdraw: t('撤稿'), accept: t('录用'), publish: t('发表') };
export const kindText = (m: { kind: MilestoneKind; desk: boolean }) => (m.kind === 'reject' && m.desk ? t('被拒（桌拒）') : KIND[m.kind]);
// 期次两周一期，自 2026-11-23 起为第 1 期（与迭代历史同一口径）；更早的不编期次
const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;
export const periodText = (m: Milestone) => (m.period_start && day(m.period_start) >= '2026-11-23' ? tn('第 {n} 期', { n: periodNo(m.period_start) }) : '');
export const cycleText = (m: { venue: string | null; cycle: string | null }) => [m.venue, m.cycle ? day(m.cycle).slice(0, 7) : null].filter(Boolean).join(' ');
export const sortDesc = (a: Milestone, b: Milestone) => day(b.sort_on).localeCompare(day(a.sort_on)) || b.kind_ord - a.kind_ord || b.created_at.localeCompare(a.created_at);
export const linkOf = (a: Achievement) => a.link ?? (a.doi ? `https://doi.org/${a.doi}` : null);

export type Act = { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> };
export interface Report { id: string; seq: number; status: string; status_label: string; project_name: string; partner: string; milestone_id: string | null; mine: boolean }
export interface PaperPostRow { id: string; seq: number; title: string | null; hf_id: string; status: string; status_label: string; achievement_id: string | null; support_count: number }
// 0319：按成果查已关联的组内宣传（api.promotion_of_achievement）
export interface PromoRow { id: string; seq: number; achievement_id: string; status: string; status_label: string; channels_label: string }
export interface Snap { id: string; seq: number; period_start: string }

// 打点用的表单：按类型给不同的几项
const NEW_HINT: Record<MilestoneKind, string> = {
  kickoff: t('开题：研究问题定下来、开始做的那一天。可以挂上那一期的阶段稿。'),
  draft: t('完整稿：第一次有了能投出去的完整稿。可以挂上那一期的阶段稿。'),
  submit: t('投稿点就是登记一轮投稿：会议、轮次、题目照投稿登记填，登记后评审和分数在下面「投稿与评审」里逐轮登记。重投的另登一轮。'),
  review: t('评审结果出来了。分数和评审原文在下面「投稿与评审」里逐位登记；这里只记哪天出的。'),
  reject: t('被拒（含桌拒，即未送审退回）。那一轮投稿的状态随之改为未录用或未送审退回。'),
  withdraw: t('撤稿。那一轮投稿的状态随之改为已撤稿。'),
  accept: t('录用。登记后自动生成一条成果；同一篇之后发表，再登「发表」补全，不另起一条。没有登记投稿的（如期刊），填去向和题目。'),
  publish: t('发表（正式出版、上线）。已经有录用生成的成果的，选它补全；没有的另起一条成果。'),
};

// 打点、修改的表单和接口调用：研究单元页（原生）和旧页共用
export function milestoneAct({ unit, kind, subs, snaps, achievements, cur, sub }: { unit: Project; kind: MilestoneKind; subs: Milestone[]; snaps: Snap[]; achievements: Achievement[]; cur?: Milestone; sub?: string }): Act {
  const snapOpts: [string, string][] = [['', t('不挂')], ...[...snaps].sort((a, b) => b.seq - a.seq).map((s): [string, string] => [s.id, t('第 {seq} 次阶段稿 · {0}', { seq: s.seq, 0: day(s.period_start) })])];
  const subOpts: [string, string][] = subs.filter((m) => m.kind === 'submit' && m.submission_id).sort(sortDesc)
    .map((m): [string, string] => [m.submission_id!, `${cycleText(m)} · ${m.submission_title ?? ''}${m.relation === 'prior' ? t('（前作）') : ''}`]);
  const base: Field[] = [{ name: 'on', label: t('日期'), type: 'date', value: cur?.on_date ? day(cur.on_date) : cur ? '' : today(), required: !cur }];
  const tail: Field[] = [{ name: 'snapshot', label: t('挂哪一期的阶段稿（选填）'), value: cur?.snapshot_id ?? '', options: snapOpts, required: false },
    { name: 'note', label: t('备注（选填）'), type: 'area', value: cur?.note ?? '', required: false }];
  let fields: Field[];
  if (cur) {
    fields = [...base, ...(cur.submission_id ? [] : [{ name: 'venue', label: t('会议或期刊'), value: cur.venue ?? '', required: false } as Field]),
      ...(cur.kind === 'reject' && !cur.submission_id ? [{ name: 'desk', label: t('桌拒（未送审退回）'), type: 'check', value: String(cur.desk) } as Field] : []), ...tail];
  } else if (kind === 'submit') {
    fields = [...base, { name: 'venue', label: t('会议或期刊，如 ACL ARR、ICLR、NeurIPS') }, { name: 'cycle', label: t('轮次所在的年月'), type: 'month' }, { name: 'title', label: t('稿件题目') },
      { name: 'number', label: t('投稿编号（没有就空着）'), type: 'number', required: false }, { name: 'link', label: t('OpenReview 帖子链接（没有就空着）'), required: false },
      { name: 'scale', label: t('总评的分制'), value: '5', options: [['5', t('5 分制（ACL ARR 等）')], ['6', t('6 分制（NeurIPS 等）')], ['10', t('10 分制（ICLR、ICML 等）')]] }, ...tail];
  } else if (kind === 'review' || kind === 'reject' || kind === 'withdraw') {
    fields = [...base, { name: 'submission', label: t('哪一轮投稿'), value: sub ?? subOpts[0]?.[0] ?? '', options: subOpts },
      ...(kind === 'reject' ? [{ name: 'desk', label: t('桌拒（未送审退回）'), type: 'check', value: 'false' } as Field] : []), ...tail];
  } else if (kind === 'accept') {
    fields = [...base, { name: 'submission', label: t('哪一轮投稿（没有登记投稿的选「没有」）'), value: sub ?? subOpts[0]?.[0] ?? '', options: [...subOpts, ['', t('没有，直接填去向和题目')]], required: false },
      { name: 'venue', label: t('会议或期刊（没有登记投稿的必填）'), required: false }, { name: 'title', label: t('题目（没有登记投稿的必填）'), required: false },
      { name: 'link', label: t('论文链接或 DOI（选填）'), required: false }, ...tail];
  } else if (kind === 'publish') {
    const open = achievements.filter((a) => !a.publish_id);
    fields = [...base, { name: 'achievement', label: t('发表的是哪项成果'), value: open[0]?.id ?? '', options: [...open.map((a): [string, string] => [a.id, `${a.title}${a.venue ? ` · ${a.venue}` : ''}`]), ['', t('新的一项（没有录用记录）')]], required: false },
      { name: 'venue', label: t('发表在哪里（会议、期刊；选填，填了即更新成果的去向）'), required: false }, { name: 'title', label: t('题目（新的一项必填）'), required: false },
      { name: 'link', label: t('论文链接或 DOI（选填）'), required: false }, ...tail];
  } else {
    fields = [...base, ...tail];
  }
  const title = cur ? t('修改：{0} · {1}', { 0: kindText(cur), 1: cur.on_date ? day(cur.on_date) : t('日期未登') }) : t('打点：{0}', { 0: KIND[kind] });
  return { title, hint: cur ? t('只改日期、挂的阶段稿和备注；会议、轮次、题目跟着投稿登记，在下面「投稿与评审」里改。类型不能改，登错了删掉重打。') : NEW_HINT[kind],
    fields, submitLabel: cur ? t('保存') : t('打点'),
    run: (v) => rpc('milestone_save', {
      id: cur?.id ?? null, project_id: unit.id, kind: cur ? null : kind, on: v.on || null, venue: v.venue || null, cycle: v.cycle || null,
      submission_id: v.submission || null, snapshot_id: v.snapshot || null, note: v.note || null, title: v.title || null,
      number: v.number || null, link: v.link || null, scale: v.scale || null, desk: v.desk === 'true' ? true : v.desk === 'false' ? false : null, achievement_id: v.achievement || null,
    }) };
}

export const milestoneDelAct = (m: Milestone): Act => ({ title: t('删除：{0}', { 0: kindText(m) }), danger: true, submitLabel: t('删除'), fields: [],
    hint: m.submission_id && ['reject', 'accept', 'withdraw'].includes(m.kind) ? t('那一轮投稿的状态随之改回在审。录用点删掉后，只靠它的成果一并删掉；已经登了发表的成果留下。') : m.kind === 'publish' ? t('只靠这个发表点的成果一并删掉；有录用点的成果留下。') : t('删掉这个点，不能恢复。'),
    run: () => rpc('milestone_delete', { id: m.id }) });

// 修改成果：作者从负责人和名单里选
export function achievementAct(a: Achievement, unit: Project, members: ProjectMember[]): Act {
  const people = (): [string, string][] => {
    const m = new Map<string, string>(); if (unit.owner_id) m.set(unit.owner_id, unit.owner_name ?? t('负责人'));
    for (const x of members) if (x.user_id) m.set(x.user_id, x.user_name + (x.left_on ? t('（已离开）') : ''));
    return [...m.entries()];
  };
  return { title: t('修改成果'), submitLabel: t('保存'),
    hint: t('作者从负责人和名单里选，按点选的先后排署名顺序；中心以外的作者照署名另写。链接和 DOI 选填。'),
    fields: [{ name: 'title', label: t('题目'), value: a.title }, { name: 'venue', label: t('会议或期刊'), value: a.venue ?? '', required: false },
      { name: 'year', label: t('年份'), type: 'number', value: a.year != null ? String(a.year) : '', required: false },
      { name: 'authors', label: t('中心的作者（按署名顺序点选）'), type: 'multi', options: people(), value: list(a.author_ids).join(','), required: false },
      { name: 'other_authors', label: t('中心以外的作者（选填）'), value: a.other_authors ?? '', required: false },
      { name: 'link', label: t('论文链接（选填）'), value: a.link ?? '', required: false }, { name: 'doi', label: t('DOI（选填，10. 开头）'), value: a.doi ?? '', required: false }],
    run: (v) => rpc('achievement_save', { id: a.id, title: v.title, venue: v.venue || null, year: v.year || null, link: v.link || null, doi: v.doi || null, authors: v.authors ? v.authors.split(',').filter(Boolean) : [], other_authors: v.other_authors || null }) };
}

// 从 Aldine 交录用稿（0373）：用本人的 Aldine 登录编译研究单元绑定的项目，PDF 和版本号交给正则；这一轮投稿随之记为录用，生成成果和待核对的成果等级
export function AcceptedFromAldine({ submission, aldine, onDone }: { submission: string; aldine: string; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ReactNode>(null);
  const [ask, setAsk] = useState(false);
  const go = async () => {
    setAsk(false); setErr(null);
    try {
      const fd = await aldineForm(aldine, setBusy, { submission });
      await postForm('/api/accepted-aldine', fd);
      setBusy(null); onDone();
    } catch (e) { setErr(aldineErrText(e, aldine)); setBusy(null); }
  };
  return <>{busy ? <span className="text-small text-muted-foreground" role="status">{busy}</span> : <Button onClick={() => setAsk(true)}>{t('从 Aldine 交录用稿')}</Button>}{err && <span role="alert" className="text-small text-bad">{err}</span>}
    <ConfirmDialog open={ask} title={t('从 Aldine 交录用稿？')} body={t('编译 Aldine 项目 {0} 的 main 分支，作为这一轮投稿的录用稿交上，并记为录用。', { 0: aldine })} action={t('交录用稿')} onConfirm={go} onClose={() => setAsk(false)} /></>;
}
