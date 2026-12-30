import { useState, type ReactNode } from 'react';
import { rpc, useViews, type PeoplePick } from './api';
import { day, type Field } from './base';
import { NextIcon } from './native/icons';
import { ActHost, Button, Empty, Facts, Foot, Group, ListRow, Loading, Note, Page, PageHeader, SectionHead, Status, StepStrip, Table, toneOf } from './native/kit';
import { AXES, draftOf, sessionOf, type Pitch, type Query, type Snapshot } from './iterate';
import type { Assessment } from './growth';
import { t, tn } from './i18n';
import { SnapshotViewer, ViewerDialog, viewsInZhengze } from './pdfview';
import { unitHref } from './unitBasics';

// 各对象自己的页面：阶段稿、质疑、晋升申请、研讨会，以及训练课程。从列表点进来
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface SnapX extends Snapshot { title: string | null }
interface ReviewNote { id: string; snapshot_id: string; author_name: string; day: string; body: string; adopted_at: string | null }
const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('待接收')], accepted: ['pri', t('接收讨论')], declined: ['', t('未接收')], closed: ['ok', t('讨论结束')] };
// 本人稿件并入研究单元的那几份（0304）带着原来的说明（开题稿、综述），一并写出
const whose = (s: { title: string | null; project_name: string }) => s.title ? t('研究单元 {project_name} · {title}', { project_name: s.project_name, title: s.title }) : t('研究单元 {project_name}', { project_name: s.project_name });
// 路径上各级用箭头隔开，最后一级是本页
const Crumbs = ({ items }: { items: ReactNode[] }) => <span className="flex flex-wrap items-center gap-1 [&_a]:hover:text-brand [&_a]:hover:underline">{items.map((x, i) => <span key={i} className="inline-flex items-center gap-1">{i > 0 && <NextIcon aria-hidden className="size-3" />}{x}</span>)}</span>;
const Say = ({ children }: { children: ReactNode }) => <p className="mt-2 px-1 text-sub text-muted-foreground">{children}</p>;
const Line = ({ children }: { children: ReactNode }) => <Group className="px-4 py-3 text-body">{children}</Group>;
const LINK = 'hover:text-brand hover:underline';

// ---------- 阶段稿 ----------
export function SnapshotPage({ id, pitch }: { id: string; pitch?: string }) {
  const [asked, setAsked] = useState<string | false>(false);
  const [viewing, setViewing] = useState(false);
  const { data, error } = useViews<{ s: SnapX[]; pitches: Pitch[]; queries: Query[]; reviews: ReviewNote[]; pdf: { status: string; error: string | null; perm_denied: boolean; ready: boolean; source?: 'export' | 'upload' }[] }>({ s: ['snapshot', { id }], pitches: ['snapshot_pitch', { snapshot_id: id }], queries: ['query'], reviews: ['review_note', { snapshot_id: id }], pdf: ['snapshot_pdf', { snapshot_id: id }] }, id);
  if (!data) return <Loading error={error} />;
  const now = data.s[0];
  if (!now) return <Empty>{t('阶段稿不存在。')}</Empty>;
  // ?p=<一份报告>：报告以后又改过稿的，看报告当时的那一份（0787）
  const then = data.pitches.find((x) => x.id === pitch && x.kept), kept = then?.kept, s: SnapX = kept ? { ...now, ...kept } : now, vid = then?.id ?? now.id;
  const pdf = kept ? (kept.pdf ? { status: 'done', error: null, perm_denied: false, ready: true, source: kept.pdf_source ?? undefined } : undefined) : data.pdf[0];
  const pids = new Set(data.pitches.map((x) => x.id));
  const raised = data.queries.filter((q) => pids.has(q.pitch_id));
  const viewer = <div className="h-[min(82vh,1100px)] overflow-hidden rounded-xl bg-card ring-1 ring-sep"><SnapshotViewer id={vid} ver={s.submitted_at} title={whose(s)} aldineProject={viewsInZhengze(s) ? s.aldine_project : undefined} link={s.link} inline /></div>;
  return (
    <Page wide>
      <PageHeader crumb={<Crumbs items={[<a href="#/iterate">{t('迭代')}</a>, <a href={unitHref(s.project_id, 'history')}>{s.project_name}</a>, t('第 {seq} 次阶段稿', { seq: s.seq })]} />}
        title={t('第 {seq} 次阶段稿', { seq: s.seq })} description={t('{0} · {1} 起一期 · {2} 提交', { 0: whose(s), 1: day(s.period_start), 2: s.submitted_by_name ?? '' })} />
      {then && <Note className="mb-4">{t('这是 {0}（{1}）报告时的稿子，之后又改过。', { 0: then.seminar_name, 1: sessionOf(then) || day(then.closed_at) })}<a className="ml-2 text-brand hover:underline" href={`#/snapshot/${id}`}>{t('看现在的稿子')}</a></Note>}
      <section>
        <SectionHead note={s.aldine_commit && tn('从 Aldine 提交 · 版本 {0}', { 0: s.aldine_commit.slice(0, 7) })}>{t('稿件')}</SectionHead>
        {/* 从 Aldine 交的：提交时编译出的 PDF 存在正则，在这里直接看；之后再改稿不影响这一份（0293） */}
        {viewsInZhengze(s) ? viewer : <>
        <div className="flex flex-wrap items-center gap-2"><Button href={s.link}>{t('打开稿件')}</Button>
          {/* 正则存档的 PDF（导出的或作者上传的，0296）：用看稿组件看 */}
          {pdf?.ready && pdf.source !== 'upload' && <Button onClick={() => setViewing(true)}>{t('看 PDF')}</Button>}
          {/* 稿件是作者自己的飞书文档，打不开时一键提醒作者开放阅读（#167） */}
          <Button disabled={!!asked} onClick={() => rpc('ask_snapshot_access', { snapshot: s.id }).then((n) => setAsked(t('已提醒 {n} 位作者开放阅读权限', { n }))).catch((e) => setAsked((e as Error).message))}>{asked ? t('已提醒作者') : t('打不开？提醒作者开放')}</Button></div>
        {/* 交阶段稿时正则把稿件导出一份 PDF 留存，会上翻页用（0266）；读不到的说明没开放阅读 */}
        {pdf?.perm_denied && <Note tone="bad" className="mt-3">{t('正则读不到这份文档，请把分享设为组织内获得链接的人可阅读。开放以后，作者重新保存一次阶段稿即可。')}</Note>}
        <Say>{t('稿件是作者自己的飞书文档，打不开说明作者还没把分享设为「组织内获得链接的人可阅读」，点上面的按钮提醒作者。')}{asked && typeof asked === 'string' ? t('（{asked}）', { asked }) : ''}
          {pdf ? t(' 会上翻页用的 PDF：{0}。', { 0: pdf.ready ? (pdf.source === 'upload' ? t('作者上传') : t('已导出')) : pdf.perm_denied ? t('读不到') : pdf.status === 'failed' ? t('没能导出（{0}）', { 0: pdf.error ?? '' }) : t('正在导出') }) : ''}</Say>
        {pdf?.ready && <Say>{t('这份 PDF 由正则自动存档到飞书云空间的「正则会议材料」，按期分文件夹，会上翻页用。在飞书云空间看到它不代表又交了一份阶段稿，原链接和提交记录都不动。')}</Say>}
        {/* 贴的链接不是飞书文档、作者上传了本期 PDF 的：在这里直接看（0296） */}
        {pdf?.ready && pdf.source === 'upload' && <div className="mt-3">{viewer}</div>}
        {viewing && <ViewerDialog onClose={() => setViewing(false)}><SnapshotViewer id={vid} ver={s.submitted_at} title={whose(s)} link={s.link} /></ViewerDialog>}
        </>}
        {s.note && <p className="mt-3 px-1 text-sub whitespace-pre-wrap"><span className="text-muted-foreground">{t('本期改了什么：')}</span>{s.note}</p>}
        <Say>{t('本期有改动的成员：')}{s.authors.map((a) => a.name).join(t('、')) || '—'}</Say>
      </section>
      <section>
        <SectionHead note={<>{new Set(data.pitches.map((x) => x.seminar)).size} {t('个')}</>}>{t('提交的研讨会')}</SectionHead>
        {data.pitches.length === 0 ? <Empty>{t('尚未提交报告申请。')}</Empty> : <Table stack label={t('提交的研讨会')} align={['l', 'l', 'r', 'r']} head={[t('研讨会'), t('状态'), t('新记质疑'), t('再次提出')]}
          rows={data.pitches.map((x) => [<><a className={LINK} href={`#/seminar/${x.seminar}`}>{x.seminar_name}</a><span className="mt-1 flex flex-wrap gap-x-2 text-small text-muted-foreground">{x.session_on && <span>{sessionOf(x)}</span>}{x.kept && x.id !== then?.id && <a className="text-brand hover:underline" href={`#${draftOf(x)}`}>{t('看报告时的稿子')}</a>}</span></>,
            <><Status tone={toneOf(PITCH[x.status][0])}>{PITCH[x.status][1]}</Status>{x.note && <span className="mt-1 block text-small text-muted-foreground">{x.note}</span>}</>, x.new_queries, x.again_queries])} />}
      </section>
      <section>
        <SectionHead note={<>{raised.length} {t('条')}</>}>{t('会上记入的质疑')}</SectionHead>
        {raised.length === 0 ? <Empty>{t('还没有记入质疑。')}</Empty> : <Group>{raised.map((q) => <ListRow key={q.id} href={`#/query/${q.parent_id ?? q.id}`} title={q.body} sub={[q.axis_label, q.status === 'again' && t('再次提出'), q.raised_by_name].filter(Boolean).join(' · ')} />)}</Group>}
      </section>
      {data.reviews.length > 0 && <section><SectionHead note={<>{data.reviews.length} {t('条')}</>}>{t('审阅意见')}</SectionHead>
        <Group>{data.reviews.map((r) => <ListRow key={r.id} title={r.body} sub={[day(r.day), r.author_name, r.adopted_at && t('已采纳')].filter(Boolean).join(' · ')} />)}</Group></section>}
    </Page>
  );
}

// ---------- 质疑 ----------
// 回应、组队的流程已取消：只留内容和再次提出的记录
export function QueryPage({ id }: { id: string }) {
  const { data, error } = useViews<{ q: Query[]; again: Query[] }>({ q: ['query', { id }], again: ['query', { parent_id: id }] }, id);
  if (!data) return <Loading error={error} />;
  const q = data.q[0];
  if (!q) return <Empty>{t('质疑不存在。')}</Empty>;
  const ax = AXES.find(([k]) => k === q.axis);
  return (
    <Page>
      <PageHeader crumb={<Crumbs items={[<a href="#/iterate">{t('迭代')}</a>, <a href={unitHref(q.project_id)}>{q.project_name}</a>, t('质疑')]} />}
        title={`${q.axis_label} · ${q.body.length > 30 ? q.body.slice(0, 30) + '……' : q.body}`} description={t('{0} · 第 {snapshot_seq} 次阶段稿 · {seminar_name} · {1} 起一期{2}', { 0: ax ? ax[2] : '', snapshot_seq: q.snapshot_seq, seminar_name: q.seminar_name, 1: day(q.period_start), 2: q.raised_by_name ? t(' · 提出人 {raised_by_name}', { raised_by_name: q.raised_by_name }) : '' })} />
      <section>
        <SectionHead>{t('质疑')}</SectionHead>
        <Line>{q.body}</Line>
      </section>
      <section>
        <SectionHead note={<>{data.again.length} {t('次')}</>}>{t('再次提出')}</SectionHead>
        {data.again.length === 0 ? <Empty>{t('没有人再次提出。')}</Empty> : <Group>{data.again.map((a) => <ListRow key={a.id} title={a.body} sub={[t('{0} 起一期', { 0: day(a.period_start) }), a.seminar_name, a.raised_by_name].filter(Boolean).join(' · ')} />)}</Group>}
      </section>
    </Page>
  );
}

// ---------- 晋升申请（12-23 起凭成果、由中心负责人认定；以前的考核记录照样打开）----------
export function AssessmentPage({ id }: { id: string }) {
  const { data, error, reload } = useViews<{ a: Assessment[]; people: PeoplePick[] }>({ a: ['assessment', { id }], people: ['people_pick'] }, id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const a = data.a[0];
  if (!a) return <Empty>{t('申请不存在，或本人无权查看。')}</Empty>;
  const open = ['applied', 'examining', 'recommended'].includes(a.status), now = a.by_outcome;
  const people = [...data.people].sort((x, y) => x.name.localeCompare(y.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const steps = now ? [t('申请'), t('中心负责人认定')] : a.kind === 'ra' ? [t('申请'), t('两名考核人认领'), t('布置小任务'), t('两周后认定')] : [t('申请'), t('考核'), t('中心负责人决定')];
  const at = now ? (open ? 1 : 2) : a.kind === 'ra' ? (a.status === 'applied' ? (a.examiners.length < 2 ? 1 : 2) : a.status === 'examining' ? 3 : 4) : (a.status === 'applied' ? 1 : a.status === 'recommended' ? 2 : 3);
  const closed = ['passed', 'failed', 'withdrawn'].includes(a.status), few = a.papers ? Number(a.papers.split(' ')[0]) : 0;
  return (
    <Page>
      <PageHeader crumb={<Crumbs items={[<a href="#/path">{t('成长主线')}</a>, now ? t('晋升') : t('考核')]} />} title={`${a.person_name} · ${t(a.kind_label)}`} description={t('{0} 申请 · {1}', { 0: day(a.applied_at), 1: { applied: now ? t('待认定') : t('已申请'), examining: t('考核中'), recommended: t('待中心负责人决定'), passed: t('通过'), failed: t('未通过'), withdrawn: t('已撤回') }[a.status] })}
        actions={(a.can_decide || (a.mine && open)) && <>
          {a.can_decide && <Button main onClick={() => setAct({ title: t('认定：{person_name} · {kind_label}', { person_name: a.person_name, kind_label: t(a.kind_label) }), label: t('认定'), hint: a.task_code ? t('独立岗位和获批项目两项都认定后，即晋升 PI。未通过的，本人可在下一期重新申请。') : t('认定通过即晋升，并通知本人。未通过的，本人可在下一期重新申请。'),
          fields: [{ name: 'pass', label: t('结论'), options: [['true', t('通过')], ['false', t('不通过')]] }, { name: 'mentor', label: t('带出此人的人（选填）'), options: people, required: false }, { name: 'note', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('decide_assessment', { id: a.id, pass: v.pass === 'true', note: v.note || null, mentor: v.mentor || null }) })}>{t('认定')}</Button>}
          {a.mine && open && <Button onClick={() => setAct({ title: t('撤回申请'), label: t('撤回'), fields: [], run: () => rpc('withdraw_assessment', { id: a.id }) })}>{t('撤回申请')}</Button>}</>} />
      <StepStrip label={t('办到哪一步')} steps={steps.map((s, i) => ({ name: s, state: i < at ? 'done' : i === at && !closed ? 'now' : 'todo', selected: i === at && !closed }))} />
      {a.link && <p className="mt-3"><Button href={a.link}>{now ? t('打开成果') : a.kind === 'researcher' ? t('课题提案') : a.kind === 'rising_star' ? t('研究报告') : t('材料')}</Button></p>}
      <Facts className="mt-4" rows={[
        [t('项目'), a.grant_type && [a.grant_type === 'national' ? t('国家级') : t('横向'), t('{0} 万元', { 0: Number(a.grant_wan) }), a.grant_role === 'lead' ? t('牵头') : t('联合')].join(' · ')],
        [t('论文'), a.papers && (few < 3 ? t('会议和期刊论文 {0}，还差 {1} 篇。', { 0: a.papers, 1: 3 - few }) : t('会议和期刊论文 {0}。', { 0: a.papers }))],
        [t('申请说明'), a.note]]} />
      {!now && open && <Say>{t('这是调整前提交的考核。小任务和表决已经取消，由中心负责人直接决定。')}</Say>}
      {!now && a.kind === 'ra' && <>
        <section><SectionHead>{t('小任务')}</SectionHead>
          {a.task_title ? <Line><b className="font-semibold">{a.task_title}</b>{tn('，{0} 前向两名考核人汇报', { 0: day(a.task_due) })}<p className="mt-2 text-sub whitespace-pre-wrap text-muted-foreground">{a.task_detail}</p></Line> : <Empty>{t('没有布置。')}</Empty>}</section>
        <section><SectionHead>{t('考核人')}</SectionHead>
          {a.examiners.length === 0 ? <Empty>{t('没有考核人。')}</Empty> : <Group>{a.examiners.map((e) => <ListRow key={e.id} title={e.name} sub={e.note} value={e.verdict === 'pass' ? t('通过') : e.verdict === 'fail' ? t('未通过') : t('尚未认定')} />)}</Group>}</section>
      </>}
      {(a.council_on || a.decided_at) && <section><SectionHead>{now ? t('认定') : t('决定')}</SectionHead>
        <Line><div className="space-y-2 text-sub">
        {a.council_on && <p>{t('联席会议 {0} 表决{1}', { 0: day(a.council_on), 1: a.council_note ? t('：{council_note}', { council_note: a.council_note }) : '' })}</p>}
        {a.decided_at && <p>{a.decided_by_name ? `${a.decided_by_name} ` : ''}{day(a.decided_at)} {t('决定')}{a.decision_note ? t('：{decision_note}', { decision_note: a.decision_note }) : ''}</p>}</div></Line>
      </section>}
      {a.mentor_name && <Foot>{t('带出此人的：{mentor_name}（计入其「元」）。', { mentor_name: a.mentor_name })}</Foot>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
}
