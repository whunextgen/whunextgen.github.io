import { useState, type FormEvent } from 'react';
import { rpc, useViews, type BiweeklyReport, type BiweeklyStatus, type BwStage, type Me, type ProjectMember } from '../api';
import { Badge, Empty, Loading, day } from '../ui';
import { addDays } from '../token';
import { t, tn } from '../i18n';
import { AldineChanges } from '../aldine';
import { SnapshotViewer, ViewerDialog } from '../pdfview';
import type { SnapPdf, Snapshot } from '../iterate';

// 双周表：每个研究单元每两周登记一次，只在每期第一天（登记日）登记，交上一期的结果和这一期的计划；过了当天不补登。期次与名义币相同。
// 上半部分是本人所在研究单元的登记，下半部分按课题列出全部研究单元的登记情况，点研究单元看历次登记。
export const BW_STAGE: [BwStage, string][] = [['idea', t('想法')], ['abstract', t('摘要')], ['first_figure', t('首图')], ['results_table', t('核心结果表')], ['full_draft', t('完整初稿')], ['submitted', t('投稿版')]];
export const bwStage = (s: string | null | undefined) => BW_STAGE.find(([k]) => k === s)?.[1] ?? '—';
// 未登记的期数：一期未登记由联席会议优先过问；连续两期未登记转为停滞（培养路径第二十二条）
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

// 与 Aldine 联动：研究单元最近一份从 Aldine 交的阶段稿记着哪个 Aldine 项目，就读哪个；没有的不显示（不另设绑定）
export type AldineLink = { project: string; roster: [string, string][]; me: string; snap: Snapshot | null; snapIsCurrent: boolean };
export function aldineLinkOf(snaps: Snapshot[], pdfs: SnapPdf[], members: ProjectMember[], unit: BiweeklyStatus, period: string, me: string): AldineLink | null {
  const mine = snaps.filter((x) => x.project_id === unit.project_id && !x.person_id).sort((a, b) => b.period_start.localeCompare(a.period_start) || b.seq - a.seq);
  const project = mine.find((x) => x.aldine_project)?.aldine_project;
  if (!project) return null;
  // 名单：上一期在名单上的都算（期中离开的也算），负责人在前
  const from = addDays(period, -14);
  const m = members.filter((x) => x.project_id === unit.project_id && (!x.left_on || day(x.left_on) >= from)).map((x): [string, string] => [x.user_id, x.user_name])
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

function ReportForm({ unit, period, cur, last, link, onSaved }: { unit: BiweeklyStatus; period: string; cur?: BiweeklyReport; last?: BiweeklyReport; link?: AldineLink | null; onSaved: () => void }) {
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

export function Biweekly({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ st: BiweeklyStatus[]; reps: BiweeklyReport[]; snaps: Snapshot[]; spdf: SnapPdf[]; members: ProjectMember[] }>({
    st: ['biweekly_status'], reps: ['biweekly_report'], snaps: ['snapshot'], spdf: ['snapshot_pdf'], members: ['project_member'] });
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const all = [...data.st].sort((a, b) => (a.topic_code ?? '').localeCompare(b.topic_code ?? '') || a.unit_code.localeCompare(b.unit_code));
  const reps = [...data.reps].sort((a, b) => b.period_start.localeCompare(a.period_start));
  const of = (id: string) => reps.filter((r) => r.project_id === id);
  const mine = all.filter((s) => s.can_fill);
  const cur = all[0] ? day(all[0].period_start) : '';
  const topics = [...new Map(all.map((s) => [s.topic_id ?? '', s.topic_name ?? t('未挂课题')])).entries()];
  const filled = all.filter((s) => s.filled).length, late = all.filter((s) => s.missed > 0).length;
  return (
    <>
      <div className="top"><h2>{t('双周表')}</h2></div>
      <p className="lede">{tn('每个研究单元每两周登记一次：写作进度、本轮回答的问题、已完成的工作与阶段结果、本轮改变的判断、遇到的问题、成员分工和下一轮安排。双周表只在每期第一天（登记日）登记，交上一期的结果和这一期的计划，当天 24:00 截止，不补登。一期未登记的研究单元由联席会议优先过问，连续两期未登记的转为停滞；未登记双周表的研究单元不参加方向会汇报。 两周一期，与名义币的期次相同。本期的时间去向在{0}登记。', { 0: <a href="#/">{t('首页「我的事项」')}</a> })}</p>
      <section className="card">
        <h3>{t('我的研究单元')} {cur && <span className="h3sub">{tn('本期 {cur} 至', { cur })} {day(all[0].period_end)}</span>}</h3>
        {mine.length === 0 ? <Empty>{t('本人尚不在任何进行中的研究单元里，暂无需登记的双周表。申请中、已结束的研究单元不登记。')}</Empty> : (
          <div className="stack">{mine.map((s) => {
            const p = day(s.period_start);
            const here = of(s.project_id), now = here.find((r) => day(r.period_start) === p), last = here.find((r) => day(r.period_start) < p);
            return (
              <div key={s.project_id}>
                <h4 className="subhd">{s.unit_name}<span className="sub2">{s.unit_code} {tn('· {0} · 负责人', { 0: s.topic_name ?? '—' })} {s.leader_name ?? '—'}</span>{' '}
                  {s.filled ? <Badge tone="ok">{t('本期已登记')}</Badge> : s.open ? <Badge tone="warn">{t('今天是登记日，尚未登记')}</Badge> : <Badge tone="bad">{t('本期逾期未登记')}</Badge>} {bwMissed(s)}</h4>
                {s.open ? <ReportForm key={`${s.project_id}-${p}`} unit={s} period={p} cur={now} last={last} link={aldineLinkOf(data.snaps, data.spdf, data.members, s, p, me.id)} onSaved={reload} />
                  : <p className="hint">{s.filled ? t('本期已登记。') : t('本期的登记日已过，不能补登。')}{tn('下一个登记日是 {0}，届时登记这一期的结果和下一期的计划。', { 0: day(s.register_day) })}{now ? t('本期登记的内容在下方「全部研究单元」里点名称查看。') : ''}</p>}
              </div>); })}</div>
        )}
      </section>
      <section className="card">
        <h3>{t('全部研究单元')} <span className="h3sub">{t('进行中的')} {all.length} {tn('个 · 本期已登记 {filled} 个', { filled })}{late > 0 ? t(' · 未登记 {late} 个，其中停滞 {length} 个', { late, length: all.filter((s) => s.missed >= 2).length }) : ''}</span></h3>
        <p className="hint">{t('点研究单元名称查看历次登记。登记日过了仍未登记的，当期即计为未登记一期；连续两期未登记的转为停滞。研究单元成立之前的期次不计。')}</p>
        {all.length === 0 ? <Empty>{t('暂无已成立的研究单元。')}</Empty> : (
          <div className="stack">{topics.map(([tid, tname]) => (
            <div key={tid}>
              <h4 className="subhd">{tname}</h4>
              <div className="scroll"><table>
                <thead><tr><th>{t('研究单元')}</th><th>{t('负责人')}</th><th>{t('本期')}</th><th>{t('最近写作进度')}</th><th>{t('最近登记')}</th><th>{t('连续未登记')}</th></tr></thead>
                <tbody>{all.filter((s) => (s.topic_id ?? '') === tid).map((s) => [
                  <tr key={s.project_id}>
                    <td><button type="button" className="ghost sm" aria-expanded={open === s.project_id} onClick={() => setOpen(open === s.project_id ? null : s.project_id)}>{s.unit_name}</button><span className="sub2">{s.unit_code}</span></td>
                    <td>{s.leader_name ?? '—'}</td>
                    <td>{s.filled ? <Badge tone="ok">{t('已登记')}</Badge> : <span className="sub2">{t('未登记')}</span>}</td>
                    <td>{bwStage(s.last_stage)}</td>
                    <td>{s.last_period ? day(s.last_period) : '—'}</td>
                    <td>{s.missed > 0 ? <>{s.missed} {t('期')} {bwMissed(s)}</> : '—'}</td></tr>,
                  open === s.project_id && <tr key={`${s.project_id}-h`}><td colSpan={6}><BiweeklyHistory rows={of(s.project_id)} /></td></tr>,
                ])}</tbody>
              </table></div>
            </div>))}</div>
        )}
      </section>
    </>
  );
}
