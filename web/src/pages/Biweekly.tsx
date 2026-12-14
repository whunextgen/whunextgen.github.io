import { useEffect, useState, type FormEvent } from 'react';
import { rpc, view, type BiweeklyReport, type BiweeklyStatus, type BwStage, type ProjectMember } from '../api';
import { Badge, Empty, day } from '../ui';
import { addDays } from '../token';
import { t, tn } from '../i18n';
import { AldineChanges } from '../aldine';
import { biweeklyPrefill, type MemoryFile, type PrefillCommit } from '../aldine-core';
import { SnapshotViewer, ViewerDialog } from '../pdfview';
import type { SnapPdf, Snapshot } from '../iterate';

// 双周表：每个研究单元每两周登记一次，只在每期第一天（登记日）登记，交上一期的结果和这一期的计划；过了当天不补登。期次与名义币相同。
// 第二轮整理第 4 步起不再单独成页：登记在研究单元主页「本期」的双周表一节（#/unit/<编号>/biweekly），首页待办链到那里；
// 全部研究单元本期登了没有在研究目录（#/research）和研究纵览（#/s-research）看，历次登记在各研究单元主页。这里留登记表和历次登记两个组件
export const BW_STAGE: [BwStage, string][] = [['idea', t('想法')], ['abstract', t('摘要')], ['first_figure', t('首图')], ['results_table', t('核心结果表')], ['full_draft', t('完整初稿')], ['submitted', t('投稿版')]];
export const bwStage = (s: string | null | undefined) => BW_STAGE.find(([k]) => k === s)?.[1] ?? '—';
// 未登记的期数（0621 起停滞看三项推进：一期没登双周表，这一期就不算有推进，已结束即停滞；停滞以研究单元卡片和 unit_stall 为准）
export const bwMissed = (s: BiweeklyStatus) => s.missed <= 0 ? null
  : s.missed === 1 ? <Badge tone="warn">{t('未登记 1 期')}</Badge>
  : <Badge tone="bad">{tn('停滞 · 连续 {missed} 期未登记', { missed: s.missed })}</Badge>;

const FIELDS: { k: 'question' | 'done' | 'changed' | 'issues' | 'division' | 'next'; label: string; max: number; rows: number; opt?: boolean }[] = [
  { k: 'question', label: t('本轮回答的问题（每轮只回答一个问题）'), max: 300, rows: 3 },
  { k: 'done', label: t('已完成的工作与阶段结果'), max: 2000, rows: 3 },
  { k: 'changed', label: t('本轮改变的判断'), max: 1000, rows: 3 },
  { k: 'issues', label: t('遇到的问题（选填）'), max: 1000, rows: 3, opt: true },
  { k: 'division', label: t('成员分工'), max: 500, rows: 3 },
  { k: 'next', label: t('下一轮安排与预期'), max: 1000, rows: 3 },
];

// 与 Aldine 联动：读研究单元绑定的 Aldine 项目（0370）；还没绑定的退回最近一份从 Aldine 交的阶段稿记着的项目；都没有的不显示
export type AldineLink = { project: string; roster: [string, string][]; me: string; snap: Snapshot | null; snapIsCurrent: boolean };
export function aldineLinkOf(snaps: Snapshot[], pdfs: SnapPdf[], members: ProjectMember[], unit: BiweeklyStatus, period: string, me: string, bound?: string | null): AldineLink | null {
  const mine = snaps.filter((x) => x.project_id === unit.project_id).sort((a, b) => b.period_start.localeCompare(a.period_start) || b.seq - a.seq);
  const project = bound || mine.find((x) => x.aldine_project)?.aldine_project;
  if (!project) return null;
  // 名单：上一期在名单上的都算（期中离开的也算），负责人在前
  const from = addDays(period, -14);
  const m = members.filter((x) => x.project_id === unit.project_id && x.user_id && (!x.left_on || day(x.left_on) >= from)).map((x): [string, string] => [x.user_id!, x.user_name])
    .filter(([id], i, xs) => xs.findIndex(([y]) => y === id) === i);   // 先离开又加回来的只算一行
  const roster = unit.leader_id && !m.some(([id]) => id === unit.leader_id) ? [[unit.leader_id, unit.leader_name ?? t('负责人')] as [string, string], ...m] : m;
  // 本期的阶段稿；本期还没交的，看上一期的。存了 PDF 的（从 Aldine 交的、导出或上传了 PDF 的）才能在正则里看
  const hasPdf = (x: Snapshot) => !!x.aldine_project || pdfs.some((y) => y.snapshot_id === x.id && y.ready);
  const cur = mine.find((x) => day(x.period_start) === period), prev = mine.find((x) => day(x.period_start) === from);
  const snap = cur && hasPdf(cur) ? cur : !cur && prev && hasPdf(prev) ? prev : null;
  return { project, roster, me, snap, snapIsCurrent: !!snap && snap === cur };
}

function SnapOpen({ snap, current }: { snap: Snapshot; current: boolean }) {
  const [open, setOpen] = useState(false);
  const title = t('第 {seq} 次阶段稿', { seq: snap.seq });
  return <p className="hint">{current ? t('本期阶段稿：') : t('本期还没有交阶段稿，上一期的：')}{title}（{day(snap.submitted_at)}）{' '}
    <button type="button" className="sm ghost" onClick={() => setOpen(true)}>{t('看稿')}</button>
    {open && <ViewerDialog onClose={() => setOpen(false)}><SnapshotViewer id={snap.id} title={title} aldineProject={snap.aldine_project} link={snap.link} /></ViewerDialog>}</p>;
}

export function ReportForm({ unit, period, cur, last, link, onSaved }: { unit: BiweeklyStatus; period: string; cur?: BiweeklyReport; last?: BiweeklyReport; link?: AldineLink | null; onSaved: () => void }) {
  // 本期已登记的按已登记的改；没登记的沿用上一次的写作进度和成员分工，其余按本轮填写
  const [v, setV] = useState({ stage: cur?.stage ?? last?.stage ?? '', question: cur?.question ?? '', done: cur?.done ?? '', changed: cur?.changed_judgment ?? '',
    issues: cur?.issues ?? '', division: cur?.division ?? last?.division ?? '', next: cur?.next_plan ?? '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      await rpc('save_biweekly_report', { project: unit.project_id, period, ...v, issues: v.issues || null });
      setMsg(t('已登记。')); onSaved();
    } catch (err) { setMsg((err as Error).message); }
    setBusy(false);
  };
  // 按 Aldine 预填（0621）：本期还没登记的，读正则每天从 Aldine 记下的提交和项目记忆文件，只填空着的三栏；负责人核对后自己点登记
  const [pre, setPre] = useState<{ files: string[]; commits: number; read_at: string | null } | null>(null);
  useEffect(() => {
    if (cur) return;
    let off = false;
    view<{ project_id: string; since: string; commits: PrefillCommit[]; memory: MemoryFile[] }>('unit_aldine_prefill', { project_id: unit.project_id }).then((rows) => {
      const r = rows[0]; if (off || !r || (!r.commits.length && !r.memory.length)) return;
      const mx = (k: string) => FIELDS.find((f) => f.k === k)!.max;
      const d = biweeklyPrefill(r.commits, r.memory, day(r.since), { done: mx('done'), changed: mx('changed'), next: mx('next') }, {
        commits: (from, n) => t('Aldine main 上的提交（{0} 起，{1} 次）：', { 0: from, 1: n }), more: (n) => t('另有 {0} 次提交，见 Aldine。', { 0: n }), file: (f) => t('摘自 {0}：', { 0: f }) });
      setV((x) => ({ ...x, done: x.done || d.done, changed: x.changed || d.changed, next: x.next || d.next }));
      setPre({ files: d.files, commits: r.commits.length, read_at: r.memory[0]?.read_at ?? null });
    }).catch(() => null);
    return () => { off = true; };
  }, [unit.project_id, !!cur]);   // eslint-disable-line react-hooks/exhaustive-deps
  const divMax = FIELDS.find((f) => f.k === 'division')!.max;
  // 「按 Aldine 改动带入成员分工」：只在点按钮时填，已有内容的先问是否替换；其他栏不动
  const draft = (text: string) => {
    if (v.division.trim() && v.division !== text && !window.confirm(t('「成员分工」已有内容，用按 Aldine 改动生成的初稿替换吗？'))) return;
    setV((x) => ({ ...x, division: text }));
  };
  return (
    <form onSubmit={save}>
      {link && <div className="bw-link">
        <AldineChanges project={link.project} from={addDays(period, -14)} to={period} roster={link.roster} me={link.me} max={divMax} onDraft={draft} />
        {link.snap && <SnapOpen snap={link.snap} current={link.snapIsCurrent} />}
      </div>}
      {pre && <p className="msg up-prefill">{pre.files.length
        ? t('已按 Aldine 预填「已完成的工作与阶段结果」「本轮改变的判断」「下一轮安排与预期」：{0} 次提交，记忆文件 {1}（{2} 读取）。只是初稿，请核对、改好后再点登记。', { 0: pre.commits, 1: pre.files.join(t('、')), 2: pre.read_at ? day(pre.read_at) : '—' })
        : t('已按 Aldine 的 {0} 次提交预填「已完成的工作与阶段结果」；项目里没有记忆文件（TASKS.md、FINDINGS.md、RESULTS.md、DECISIONS.md），其余栏请自己填。只是初稿，请核对后再点登记。', { 0: pre.commits })}</p>}
      {last && !cur && <p className="hint">{tn('上一次登记（{0} 起）：本轮问题「{question}」；下一轮安排与预期：', { 0: day(last.period_start), question: last.question })}{last.next_plan}</p>}
      <div className="grid">
        <label className="field"><span>{t('写作进度')}</span>
          <select required value={v.stage} onChange={(e) => setV({ ...v, stage: e.target.value })}>
            <option value="">{t('请选择')}</option>{BW_STAGE.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select></label>
        {FIELDS.map((f) => (
          <label key={f.k} className="field"><span>{f.label}</span>
            <textarea rows={f.rows} required={!f.opt} maxLength={f.max} value={v[f.k]} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} /></label>))}
      </div>
      <div className="actions" style={{ justifyContent: 'flex-start', alignItems: 'center' }}>
        <button type="submit" className="sm" disabled={busy}>{busy ? t('处理中…') : cur ? t('更新登记') : t('登记')}</button>
        {cur && <span className="sub2">{cur.submitted_by_name} {t('登记于')} {day(cur.submitted_at)}{cur.updated_by_name ? t('，{updated_by_name} 修改于 {0}', { updated_by_name: cur.updated_by_name, 0: day(cur.updated_at) }) : ''}</span>}
        {msg && <span className="sub2">{msg}</span>}
      </div>
    </form>
  );
}

export function BiweeklyHistory({ rows }: { rows: BiweeklyReport[] }) {
  if (rows.length === 0) return <Empty>{t('尚无登记。')}</Empty>;
  return (
    <div className="scroll"><table className="recon">
      <thead><tr><th style={{ width: 110 }}>{t('期次')}</th><th style={{ width: 90 }}>{t('写作进度')}</th><th>{t('本轮问题与结果')}</th><th>{t('本轮改变的判断')}</th><th>{t('问题、分工与下一轮')}</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}><td>{day(r.period_start)}<span className="sub2 blk">{t('至')} {day(r.period_end)}</span><span className="sub2 blk">{r.updated_by_name ?? r.submitted_by_name}</span></td>
          <td>{bwStage(r.stage)}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}><b>{r.question}</b>{'\n'}{r.done}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}>{r.changed_judgment}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}>{r.issues && <>{t('问题：')}{r.issues}{'\n'}</>}{tn('分工：{division}\n下一轮：', { division: r.division })}{r.next_plan}</td></tr>))}</tbody>
    </table></div>
  );
}
