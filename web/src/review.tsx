import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Project, type ReviewSummary as Row, type Submission, type SubmissionReview } from './api';
import { cn } from '@/lib/utils';
import { type Field } from './base';
import { ActHost, Button, Empty, Table, Tag } from './native/kit';
import { SortDownIcon, SortUpIcon } from './native/icons';
import { t, tn } from './i18n';
import { unitHref } from './unitBasics';

// 文章四字：理（为什么要关注这个问题）、据（为什么别人没解决）、体（方法）、用（发现）
export const AXES = ['li', 'ju', 'ti', 'yong'] as const;
export const AXIS: Record<string, [string, string]> = { li: [t('理'), t('为什么要关注这个问题')], ju: [t('据'), t('为什么别人没解决')], ti: [t('体'), t('方法')], yong: [t('用'), t('发现')] };
export const SUB_STATUS: Record<string, string> = { review: t('在审'), resubmitted: t('已重投'), desk_reject: t('未送审退回'), withdrawn: t('已撤稿'), accepted: t('已录用'), rejected: t('未录用') };
const n1 = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
// 重投时作者申请的是沿用上一轮的审稿人，还是换一组；首次投稿没有这一项
const Keep = ({ v, who = t('审稿人') }: { v: boolean | null; who?: string }) => (v == null ? null : <span className={cn('inline-flex h-6 items-center rounded-full px-2 text-small whitespace-nowrap ring-1', v ? 'text-muted-foreground ring-sep' : 'text-bad ring-bad')}>{v ? t('沿用原{who}', { who }) : t('更换{who}', { who })}</span>);
// 四字各一色，原来就这样区分
const AXIS_LOOK: Record<string, string> = { li: 'bg-[#e6effb] text-[#2a5fb8]', ju: 'bg-[#fbeedd] text-[#a4541a]', ti: 'bg-[#e1f5ee] text-[#0f6e56]', yong: 'bg-[#eeedfe] text-[#4a3fa8]' };
export const Q = ({ a }: { a: string }) => <span className={cn('inline-block shrink-0 rounded-md px-2 text-small font-semibold', AXIS_LOOK[a])}>{AXIS[a]?.[0] ?? a}</span>;

// 各轮总评走势：每位审稿人一个点，均分连线，AC 总评另标
export function Trend({ rounds, reviews, scale }: { rounds: Submission[]; reviews: SubmissionReview[]; scale: number }) {
  const W = 840, x = (i: number) => (rounds.length === 1 ? W / 2 : 110 + (i * (W - 240)) / (rounds.length - 1)), y = (v: number) => 175 - ((v - 1) * 152) / Math.max(1, scale - 1);
  const ticks = scale <= 6 ? Array.from({ length: scale }, (_, i) => i + 1) : [1, ...Array.from({ length: Math.floor(scale / 2) }, (_, i) => (i + 1) * 2)];
  const pts = rounds.map((s, i) => (s.mean_overall == null ? null : `${x(i)},${y(Number(s.mean_overall))}`)).filter(Boolean).join(' ');
  return (
    <svg className="block h-auto w-full" viewBox={`0 0 ${W} 210`} role="img" aria-label={t('各轮总评分走势')}>
      {ticks.map((v) => <g key={v}><line x1="60" x2={W - 40} y1={y(v)} y2={y(v)} className="stroke-sep-2" /><text x="48" y={y(v) + 4} className="fill-label-3 text-small" textAnchor="end">{v}</text></g>)}
      {pts.includes(' ') && <polyline points={pts} className="fill-none stroke-brand stroke-2" strokeLinejoin="round" />}
      {rounds.map((s, i) => {
        const seen: Record<string, number> = {};
        return <g key={s.id}>
          {reviews.filter((r) => r.submission_id === s.id && r.overall != null).map((r) => { const k = String(r.overall); seen[k] = (seen[k] ?? 0) + 1;
            return <circle key={r.id} cx={x(i) - 30 + (seen[k] - 1) * 13} cy={y(Number(r.overall))} r="5" className="fill-label-3 stroke-card stroke-2"><title>{t('{reviewer}：{0}', { reviewer: r.reviewer, 0: n1(r.overall) })}</title></circle>; })}
          {s.mean_overall != null && <><circle cx={x(i)} cy={y(Number(s.mean_overall))} r="4.5" className="fill-brand stroke-card stroke-2" /><text x={x(i)} y={y(Number(s.mean_overall)) - 10} className="fill-brand text-small font-semibold" textAnchor="middle">{n1(s.mean_overall)}</text></>}
          {s.ac_overall != null && <><rect x={x(i) + 40} y={y(Number(s.ac_overall)) - 5} width="10" height="10" className="fill-foreground" transform={`rotate(45 ${x(i) + 45} ${y(Number(s.ac_overall))})`} /><text x={x(i) + 58} y={y(Number(s.ac_overall)) + 4} className="fill-foreground text-small">AC {n1(s.ac_overall)}</text></>}
          <text x={x(i)} y="202" className="fill-muted-foreground text-small" textAnchor="middle">{s.cycle.slice(0, 7)}</text>
        </g>;
      })}
    </svg>
  );
}
export interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const REL: [string, string][] = [['self', t('本稿：这个研究单元正在写的稿件')], ['prior', t('前作：这个研究单元所依据的已投稿件')]];
const KEEP: [string, string][] = [['first', t('首次投稿')], ['same', t('重投，申请沿用原审稿人')], ['new', t('重投，申请更换审稿人')]];
const SCALE: [string, string][] = [['5', t('5 分制（ACL ARR 等）')], ['6', t('6 分制（NeurIPS 等）')], ['10', t('10 分制（ICLR、ICML 等）')]];
export const SUB_HINT = t('一轮投稿登记一次；重投的另登一轮，同一会议的各轮会连成一条线。登记后研究单元的迭代时间线上自动打一个投稿点，再逐位登记审稿人的评审。评审是保密材料，仅中心成员可见。');
// 登记或修改一轮自行填报的投稿
export const subFields = (s?: Submission): Field[] => [{ name: 'relation', label: t('这篇稿件是'), value: s?.relation ?? 'self', options: REL }, { name: 'venue', label: t('会议或期刊，如 ACL ARR、ICLR、NeurIPS'), value: s?.venue ?? '' },
  { name: 'cycle', label: t('轮次所在的年月'), type: 'month', value: s?.cycle.slice(0, 7) ?? '' }, { name: 'number', label: t('投稿编号（没有就空着）'), type: 'number', value: s?.number != null ? String(s.number) : '', required: false },
  { name: 'title', label: t('稿件标题'), value: s?.title ?? '' }, { name: 'status', label: t('状态'), value: s?.status ?? 'review', options: Object.entries(SUB_STATUS) },
  { name: 'scale', label: t('总评的分制'), value: s ? String(Number(s.scale)) : '5', options: SCALE }, { name: 'keep', label: t('审稿人'), value: s ? (s.keep_reviewers == null ? 'first' : s.keep_reviewers ? 'same' : 'new') : 'first', options: KEEP },
  { name: 'link', label: t('OpenReview 帖子链接（没有就空着）'), value: s?.forum ? `https://openreview.net/forum?id=${s.forum}` : '', required: false },
  { name: 'ac_overall', label: t('AC 总评（没出就空着）'), type: 'number', value: s?.ac_overall ?? '', required: false }, { name: 'ac_text', label: t('AC 意见原文（没出就空着）'), type: 'area', value: s?.ac_text ?? '', required: false }];

// 登记和修改投稿、评审的表单和接口调用：研究单元页（原生）和旧页共用
export const reviewActs = (unitId: string) => ({
    sub: (s?: Submission): Act => (s && s.source === 'import' ? {
      title: t('更新状态和 AC 意见'), hint: t('{venue} {0}。这一轮是导入的，页面上只能改状态和 AC 的总评、意见。', { venue: s.venue, 0: s.cycle.slice(0, 7) }),
      fields: [{ name: 'status', label: t('状态'), value: s.status, options: Object.entries(SUB_STATUS) }, { name: 'ac_overall', label: t('AC 总评（满分 {0}，没出就空着）', { 0: Number(s.scale) }), type: 'number', value: s.ac_overall ?? '', required: false },
        { name: 'ac_text', label: t('AC 意见原文（没出就空着）'), type: 'area', value: s.ac_text ?? '', required: false }],
      run: (v) => rpc('submission_save', { id: s.id, venue: s.venue, cycle: s.cycle, title: s.title, ...v }),
    } : {
      title: s ? t('修改这一轮投稿') : t('登记投稿'), hint: SUB_HINT, fields: subFields(s),
      run: (v) => rpc('submission_save', { id: s?.id ?? null, project_id: unitId, ...v }),
    }),
    review: (s: Submission, r?: SubmissionReview): Act => ({
      title: r ? t('修改评审') : t('登记评审'), hint: t('{venue} {0}，满分 {1}。一位审稿人登记一份，原文照贴，不要改写。质疑按理据体用的归类由济民统一做。', { venue: s.venue, 0: s.cycle.slice(0, 7), 1: Number(s.scale) }),
      fields: [{ name: 'reviewer', label: t('审稿人代号，如 Reviewer_a1B2 或 R1'), value: r?.reviewer ?? '' }, { name: 'overall', label: t('总评'), type: 'number', value: r?.overall ?? '' },
        { name: 'confidence', label: t('把握（审稿人自评的置信度，没有就空着）'), type: 'number', value: r?.confidence ?? '', required: false },
        { name: 'soundness', label: t('可靠性（ARR 的 Soundness，别的会议空着）'), type: 'number', value: r?.soundness ?? '', required: false }, { name: 'excitement', label: t('新意（ARR 的 Excitement，别的会议空着）'), type: 'number', value: r?.excitement ?? '', required: false },
        { name: 'strengths', label: t('优点，原文'), type: 'area', value: r?.strengths ?? '', required: false }, { name: 'weaknesses', label: t('不足，原文'), type: 'area', value: r?.weaknesses ?? '', required: false },
        { name: 'comments', label: t('意见与建议，原文'), type: 'area', value: r?.comments ?? '', required: false }],
      run: (v) => rpc('review_save', { id: r?.id ?? null, submission_id: s.id, ...v }),
    }),
    delSub: (s: Submission): Act => ({ title: t('删除这一轮投稿'), hint: t('{venue} {0}「{title}」连同它名下的评审一并删除，不能恢复。', { venue: s.venue, 0: s.cycle.slice(0, 7), title: s.title }), fields: [], submitLabel: t('删除'), danger: true, run: () => rpc('submission_delete', { id: s.id }) }),
    delReview: (r: SubmissionReview): Act => ({ title: t('删除评审'), hint: t('删除 {reviewer} 的这份评审，不能恢复。', { reviewer: r.reviewer }), fields: [], submitLabel: t('删除'), danger: true, run: () => rpc('review_delete', { id: r.id }) }),
  });

// 「研究」汇总页和「里程碑与成果」的投稿与评审：每个研究单元的每篇稿件一行，分数和质疑取最近一轮有评审的。
// units 是本人能填报的研究单元，可以在这里登记投稿；逐轮修改、登记评审在研究单元页
export function ReviewSummary({ units: mine = [] }: { units?: Project[] }) {
  const { data, reload } = useViews<{ rows: Row[] }>({ rows: ['review_summary'] });
  const [adding, setAdding] = useState(false);
  if (!data) return null;
  const rows = [...data.rows].sort((a, b) => a.code.localeCompare(b.code) || b.relation.localeCompare(a.relation) || a.venue.localeCompare(b.venue));
  const add = mine.length > 0 && <>
    <div className="mb-4 flex flex-wrap items-center gap-3"><Button onClick={() => setAdding(true)}>{t('登记投稿')}</Button><span className="min-w-0 flex-1 basis-64 text-small text-muted-foreground">{t('名单内成员、负责人可以自行填报；已登记的在研究单元页逐轮修改、登记评审')}</span></div>
    <ActHost act={adding ? { title: t('登记投稿'), hint: SUB_HINT, fields: [{ name: 'project_id', label: t('研究单元'), value: mine.length === 1 ? mine[0].id : '', options: [...mine].sort((a, b) => a.code.localeCompare(b.code)).map((u) => [u.id, `${u.code} ${u.name}`]) }, ...subFields()], run: (v) => rpc('submission_save', { id: null, ...v }) } : null} onClose={() => setAdding(false)} onDone={reload} />
  </>;
  if (rows.length === 0) return <>{add}<Empty>{t('暂无投稿记录。')}</Empty></>;
  const units = new Set(rows.map((r) => r.project_id)).size, live = rows.filter((r) => r.status === 'review').length;
  const open = rows.reduce((tv, r) => tv + r.threads_open, 0), editable = rows.some((r) => r.can_edit);
  return <>
    {add}
    <p className="px-1 text-sub text-muted-foreground">{units} {tn('个研究单元、{length} 条投稿线（同一稿件投不同会议的各算一条），{live} 条在审；追踪的质疑中有 {open} 条在最近一轮评审里仍被提出。各会议分制不同，分数只在同一会议内比较；分数和质疑取最近一轮有评审的那一轮。「审稿人」一列是重投时提出的申请：沿用上一轮的，还是换一组。评审是保密材料，仅中心成员可见，不得外传。', { length: rows.length, live, open })}</p>
    <div className="my-3 flex flex-wrap gap-x-4 gap-y-2 px-1 text-sub text-muted-foreground">{AXES.map((a) => <span key={a} className="inline-flex items-center gap-2"><Q a={a} />{AXIS[a][1]}</span>)}</div>
    <Table stack label={t('投稿与评审')} className="[&_td]:align-top [&_td]:whitespace-nowrap" align={['l', 'l', 'l', 'l', 'r', 'r', 'r', 'l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'l']}
      head={[t('研究单元'), t('稿件'), t('会议'), t('状态'), t('轮次'), t('本轮均分'), t('上一轮均分'), t('审稿人'), 'AC', ...AXES.map((a) => <Q key={a} a={a} />), t('仍被提出'), t('已回应'), ...(editable ? [''] : [])]}
      rows={rows.map((r) => { const d = r.mean != null && r.prev_mean != null ? Number(r.mean) - Number(r.prev_mean) : 0, I = d < 0 ? SortDownIcon : SortUpIcon;
        return [
          <div className="min-w-40 whitespace-normal"><a className="hover:text-brand hover:underline" href={unitHref(r.project_id)}>{r.name}</a><Sub>{r.code}{r.owner_name ? ` · ${r.owner_name}` : ''}</Sub></div>,
          <div className="w-72 whitespace-normal">{r.relation === 'prior' && <><Tag>{t('前作')}</Tag> </>}{r.title}<Sub>{r.cycle.slice(0, 7)}{r.number != null ? ` · #${r.number}` : ''}{r.judged_cycle && r.judged_cycle !== r.cycle ? t(' · 评审取自 {0}', { 0: r.judged_cycle.slice(0, 7) }) : ''}</Sub></div>,
          <>{r.venue}<Sub>{t('满分')} {Number(r.scale)}</Sub></>, SUB_STATUS[r.status] ?? r.status, r.rounds,
          <span className="inline-flex items-center justify-end gap-1">{n1(r.mean)}{d !== 0 ? <small className={cn('inline-flex items-center text-small', d < 0 ? 'text-bad' : 'text-ok')}><I className="size-3" aria-label={d < 0 ? t('下降') : t('上升')} />{n1(Math.abs(d).toFixed(2))}</small> : r.judged_rounds > 1 && <small className="text-small text-muted-foreground">{t('持平')}</small>}</span>,
          r.judged_rounds > 1 ? n1(r.prev_mean) : <Mute>{t('首轮')}</Mute>,
          r.keep_reviewers == null ? <Mute>{r.judged_rounds > 1 ? t('未注明') : t('首轮')}</Mute> : <Keep v={r.keep_reviewers} />, n1(r.ac_overall),
          ...AXES.map((a) => r[a] || '·'), r.threads_open ? <b className="font-semibold text-bad">{r.threads_open}</b> : '·', r.judged_rounds > 1 ? r.threads - r.threads_open || '·' : '—',
          ...(editable ? [r.can_edit && <a className="text-brand hover:underline" href={unitHref(r.project_id, 'outcome')} title={t('在研究单元页修改各轮投稿、登记评审')}>{t('修改')}</a>] : [])]; })} />
  </>;
}
const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;
const Mute = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>;
