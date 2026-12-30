import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { ActionDialog, Badge, Empty, Loading, day, today, type Field } from './ui';
import { AXES, draftOf, sessionOf, type AttendEvent, type Pitch, type Query, type Seminar, type Snapshot } from './iterate';
import type { Assessment } from './growth';
import { SeminarChat, SessionList } from './schedule';
import { t, tn } from './i18n';
import { SnapshotViewer, ViewerDialog, viewsInZhengze } from './pdfview';
import { unitHref } from './unitBasics';

// 各对象自己的页面：阶段稿、质疑、晋升申请、研讨会，以及训练课程。从列表点进来
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface SnapX extends Snapshot { title: string | null }
interface ReviewNote { id: string; snapshot_id: string; author_name: string; day: string; body: string; adopted_at: string | null }
const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('待接收')], accepted: ['ok', t('接收讨论')], declined: ['', t('未接收')], closed: ['', t('讨论结束')] };
// 本人稿件并入研究单元的那几份（0304）带着原来的说明（开题稿、综述），一并写出
const whose = (s: { title: string | null; project_name: string }) => s.title ? t('研究单元 {project_name} · {title}', { project_name: s.project_name, title: s.title }) : t('研究单元 {project_name}', { project_name: s.project_name });
const Head = ({ crumb, title, eyebrow }: { crumb: React.ReactNode; title: string; eyebrow: string }) => (
  <><div className="crumb" style={{ fontSize: 12, color: 'var(--mute)', margin: '14px 0 6px' }}>{crumb}</div>
    <div className="top"><h2>{title}</h2></div><p className="lede">{eyebrow}</p></>);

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
  return (
    <div className="wb">
      <Head crumb={<><a href="#/iterate">{t('迭代')}</a> {tn('› {0} › 第 {seq} 次阶段稿', { 0: <a href={unitHref(s.project_id, 'history')}>{s.project_name}</a>, seq: s.seq })}</>}
        title={t('第 {seq} 次阶段稿', { seq: s.seq })} eyebrow={t('{0} · {1} 起一期 · {2} 提交', { 0: whose(s), 1: day(s.period_start), 2: s.submitted_by_name ?? '' })} />
      {then && <p className="hint">{t('这是 {0}（{1}）报告时的稿子，之后又改过。', { 0: then.seminar_name, 1: sessionOf(then) || day(then.closed_at) })}<a href={`#/snapshot/${id}`}>{t('看现在的稿子')}</a></p>}
      <section className="wb-sec">
        <h3>{t('稿件')}{s.aldine_commit && <span className="h3sub">{tn('从 Aldine 提交 · 版本 {0}', { 0: <code key="v">{s.aldine_commit.slice(0, 7)}</code> })}</span>}</h3>
        {viewsInZhengze(s) ? <>
          {/* 从 Aldine 交的：提交时编译出的 PDF 存在正则，在这里直接看；之后再改稿不影响这一份（0293） */}
          <div className="pv-inline"><SnapshotViewer id={vid} ver={s.submitted_at} title={whose(s)} aldineProject={s.aldine_project} link={s.link} inline /></div>
        </> : <>
        <p><a className="btn sm" href={s.link} target="_blank" rel="noreferrer">{t('打开稿件')}</a>{' '}
          {/* 正则存档的 PDF（导出的或作者上传的，0296）：用看稿组件看 */}
          {pdf?.ready && pdf.source !== 'upload' && <><button className="sm ghost" onClick={() => setViewing(true)}>{t('看 PDF')}</button>{' '}</>}
          {/* 稿件是作者自己的飞书文档，打不开时一键提醒作者开放阅读（#167） */}
          <button className="sm ghost" disabled={!!asked} onClick={() => rpc('ask_snapshot_access', { snapshot: s.id }).then((n) => setAsked(t('已提醒 {n} 位作者开放阅读权限', { n }))).catch((e) => setAsked((e as Error).message))}>{asked ? t('已提醒作者') : t('打不开？提醒作者开放')}</button></p>
        {/* 交阶段稿时正则把稿件导出一份 PDF 留存，会上翻页用（0266）；读不到的说明没开放阅读 */}
        {pdf?.perm_denied && <p className="hint" style={{ color: 'var(--bad)' }}>{t('正则读不到这份文档，请把分享设为组织内获得链接的人可阅读。开放以后，作者重新保存一次阶段稿即可。')}</p>}
        <p className="hint">{t('稿件是作者自己的飞书文档，打不开说明作者还没把分享设为「组织内获得链接的人可阅读」，点上面的按钮提醒作者。')}{asked && typeof asked === 'string' ? t('（{asked}）', { asked }) : ''}
          {pdf ? t(' 会上翻页用的 PDF：{0}。', { 0: pdf.ready ? (pdf.source === 'upload' ? t('作者上传') : t('已导出')) : pdf.perm_denied ? t('读不到') : pdf.status === 'failed' ? t('没能导出（{0}）', { 0: pdf.error ?? '' }) : t('正在导出') }) : ''}</p>
        {pdf?.ready && <p className="hint">{t('这份 PDF 由正则自动存档到飞书云空间的「正则会议材料」，按期分文件夹，会上翻页用。在飞书云空间看到它不代表又交了一份阶段稿，原链接和提交记录都不动。')}</p>}
        {/* 贴的链接不是飞书文档、作者上传了本期 PDF 的：在这里直接看（0296） */}
        {pdf?.ready && pdf.source === 'upload' && <div className="pv-inline"><SnapshotViewer id={vid} ver={s.submitted_at} title={whose(s)} link={s.link} inline /></div>}
        {viewing && <ViewerDialog onClose={() => setViewing(false)}><SnapshotViewer id={vid} ver={s.submitted_at} title={whose(s)} link={s.link} /></ViewerDialog>}
        </>}
        {s.note && <p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{t('本期改了什么：')}{s.note}</p>}
        <p className="hint">{t('本期有改动的成员：')}{s.authors.map((a) => a.name).join(t('、')) || '—'}</p>
      </section>
      <section className="wb-sec">
        <h3>{t('提交的研讨会')} <span className="h3sub">{new Set(data.pitches.map((x) => x.seminar)).size} {t('个')}</span></h3>
        {data.pitches.length === 0 ? <Empty>{t('尚未提交报告申请。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('研讨会')}</th><th>{t('状态')}</th><th className="r">{t('新记质疑')}</th><th className="r">{t('再次提出')}</th></tr></thead>
          <tbody>{data.pitches.map((x) => <tr key={x.id}><td><a href={`#/seminar/${x.seminar}`}>{x.seminar_name}</a>{x.session_on && <span className="sub2">{sessionOf(x)}</span>}{x.kept && x.id !== then?.id && <span className="sub2"><a href={`#${draftOf(x)}`}>{t('看报告时的稿子')}</a></span>}</td><td><Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge>{x.note && <span className="sub2">{x.note}</span>}</td>
            <td className="r">{x.new_queries}</td><td className="r">{x.again_queries}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="wb-sec">
        <h3>{t('会上记入的质疑')} <span className="h3sub">{raised.length} {t('条')}</span></h3>
        {raised.length === 0 ? <Empty>{t('还没有记入质疑。')}</Empty> : <ol className="path-hist">{raised.map((q) => <li key={q.id}><b>{q.axis_label}</b> <a href={`#/query/${q.parent_id ?? q.id}`}>{q.body}</a>{q.status === 'again' && t('（再次提出）')}{q.raised_by_name && ` · ${q.raised_by_name}`}</li>)}</ol>}
      </section>
      {data.reviews.length > 0 && <section className="wb-sec"><h3>{t('审阅意见')} <span className="h3sub">{data.reviews.length} {t('条')}</span></h3>
        <ul className="path-hist">{data.reviews.map((r) => <li key={r.id}>{day(r.day)} {tn('{author_name}：', { author_name: r.author_name })}{r.body}{r.adopted_at ? t('（已采纳）') : ''}</li>)}</ul></section>}
    </div>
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
    <div className="wb">
      <Head crumb={<><a href="#/iterate">{t('迭代')}</a> {tn('› {0} › 质疑', { 0: <a href={unitHref(q.project_id)}>{q.project_name}</a> })}</>}
        title={`${q.axis_label} · ${q.body.length > 30 ? q.body.slice(0, 30) + '……' : q.body}`} eyebrow={t('{0} · 第 {snapshot_seq} 次阶段稿 · {seminar_name} · {1} 起一期{2}', { 0: ax ? ax[2] : '', snapshot_seq: q.snapshot_seq, seminar_name: q.seminar_name, 1: day(q.period_start), 2: q.raised_by_name ? t(' · 提出人 {raised_by_name}', { raised_by_name: q.raised_by_name }) : '' })} />
      <section className="wb-sec">
        <h3>{t('质疑')}</h3>
        <p style={{ fontSize: 16 }}>{q.body}</p>
      </section>
      <section className="wb-sec">
        <h3>{t('再次提出')} <span className="h3sub">{data.again.length} {t('次')}</span></h3>
        {data.again.length === 0 ? <Empty>{t('没有人再次提出。')}</Empty> : <ul className="path-hist">{data.again.map((a) => <li key={a.id}>{day(a.period_start)} {tn('起一期 · {seminar_name}：', { seminar_name: a.seminar_name })}{a.body}{a.raised_by_name ? ` · ${a.raised_by_name}` : ''}</li>)}</ul>}
      </section>
    </div>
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
  return (
    <div className="wb">
      <Head crumb={<><a href="#/path">{t('成长主线')}</a> {now ? t('› 晋升') : t('› 考核')}</>} title={`${a.person_name} · ${t(a.kind_label)}`} eyebrow={t('{0} 申请 · {1}', { 0: day(a.applied_at), 1: { applied: now ? t('待认定') : t('已申请'), examining: t('考核中'), recommended: t('待中心负责人决定'), passed: t('通过'), failed: t('未通过'), withdrawn: t('已撤回') }[a.status] })} />
      <section className="wb-sec">
        <ol className="path-ladder">{steps.map((s, i) => <li key={s} className={i < at ? 'past' : i === at && !['passed', 'failed', 'withdrawn'].includes(a.status) ? 'now' : ''}><b>{s}</b></li>)}</ol>
        {a.link && <p><a className="btn sm ghost" href={a.link} target="_blank" rel="noreferrer">{now ? t('打开成果') : a.kind === 'researcher' ? t('课题提案') : a.kind === 'rising_star' ? t('研究报告') : t('材料')}</a></p>}
        {a.grant_type && <p className="hint">{[a.grant_type === 'national' ? t('国家级') : t('横向'), t('{0} 万元', { 0: Number(a.grant_wan) }), a.grant_role === 'lead' ? t('牵头') : t('联合')].join(' · ')}</p>}
        {a.papers && <p className="hint">{Number(a.papers.split(' ')[0]) < 3 ? t('会议和期刊论文 {0}，还差 {1} 篇。', { 0: a.papers, 1: 3 - Number(a.papers.split(' ')[0]) }) : t('会议和期刊论文 {0}。', { 0: a.papers })}</p>}
        {a.note && <p className="hint">{t('申请说明：')}{a.note}</p>}
      </section>
      {!now && open && <p className="hint">{t('这是调整前提交的考核。小任务和表决已经取消，由中心负责人直接决定。')}</p>}
      {!now && a.kind === 'ra' && <section className="wb-sec"><h3>{t('小任务')}</h3>
        {a.task_title ? <><p><b>{a.task_title}</b>{tn('，{0} 前向两名考核人汇报', { 0: day(a.task_due) })}</p><p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{a.task_detail}</p></> : <Empty>{t('没有布置。')}</Empty>}
        <h3 style={{ marginTop: 14 }}>{t('考核人')}</h3>
        {a.examiners.length === 0 ? <Empty>{t('没有考核人。')}</Empty> : <ul className="path-hist">{a.examiners.map((e) => <li key={e.id}>{e.name}{t('：')}{e.verdict === 'pass' ? t('通过') : e.verdict === 'fail' ? t('未通过') : t('尚未认定')}{e.note ? t('。{note}', { note: e.note }) : ''}</li>)}</ul>}
      </section>}
      {(a.council_on || a.decided_at) && <section className="wb-sec"><h3>{now ? t('认定') : t('决定')}</h3>
        {a.council_on && <p className="hint">{t('联席会议 {0} 表决{1}', { 0: day(a.council_on), 1: a.council_note ? t('：{council_note}', { council_note: a.council_note }) : '' })}</p>}
        {a.decided_at && <p className="hint">{a.decided_by_name ? `${a.decided_by_name} ` : ''}{day(a.decided_at)} {t('决定')}{a.decision_note ? t('：{decision_note}', { decision_note: a.decision_note }) : ''}</p>}
      </section>}
      {a.mentor_name && <p className="hint">{t('带出此人的：{mentor_name}（计入其「元」）。', { mentor_name: a.mentor_name })}</p>}
      {(a.can_decide || (a.mine && open)) && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {a.can_decide && <button className="sm" onClick={() => setAct({ title: t('认定：{person_name} · {kind_label}', { person_name: a.person_name, kind_label: t(a.kind_label) }), label: t('认定'), hint: a.task_code ? t('独立岗位和获批项目两项都认定后，即晋升 PI。未通过的，本人可在下一期重新申请。') : t('认定通过即晋升，并通知本人。未通过的，本人可在下一期重新申请。'),
          fields: [{ name: 'pass', label: t('结论'), options: [['true', t('通过')], ['false', t('不通过')]] }, { name: 'mentor', label: t('带出此人的人（选填）'), options: people, required: false }, { name: 'note', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('decide_assessment', { id: a.id, pass: v.pass === 'true', note: v.note || null, mentor: v.mentor || null }) })}>{t('认定')}</button>}
        {a.mine && open && <button className="ghost sm" onClick={() => setAct({ title: t('撤回申请'), label: t('撤回'), fields: [], run: () => rpc('withdraw_assessment', { id: a.id }) })}>{t('撤回申请')}</button>}
      </div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// ---------- 研讨会 ----------
export function SeminarPage({ code }: { code: string }) {
  const { data, error, reload } = useViews<{ s: Seminar[]; pitches: Pitch[]; events: AttendEvent[] }>({ s: ['seminar', { code }], pitches: ['snapshot_pitch', { seminar: code }], events: ['attend_event', { seminar: code }] }, code);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const s = data.s[0];
  if (!s) return <Empty>{t('研讨会不存在。')}</Empty>;
  const meetOf = (x: Pitch) => day(x.meet_period ?? x.period_start);   // 提前申请的按本场那一期（0276）
  const byPeriod = [...new Set(data.pitches.map(meetOf))].sort().reverse();
  return (
    <div className="wb">
      <Head crumb={<><a href="#/iterate">{t('迭代')}</a> {t('› 主题研讨会')}</>} title={t('{name}主题研讨会', { name: s.name })} eyebrow={t('组织者 {0} · 主题只是开会的名目，研究单元和课题不固定归入某一个', { 0: s.organizer_name ?? t('尚未指定') })} />
      <SeminarChat code={s.code} chatName={s.chat_name ?? null} hasChat={!!s.has_chat} mine={s.mine} onCalendar={s.on_calendar !== false} />
      <SessionList kind="seminar" seminar={s.code} canSchedule={s.mine} title={t('下一次与排期')} />
      {byPeriod.length === 0 ? <Empty>{t('还没有阶段稿提交给这个研讨会。')}</Empty> : byPeriod.map((p) => { const rows = data.pitches.filter((x) => meetOf(x) === p); return (
        <section className="wb-sec" key={p}>
          <h3>{day(p)} {t('起一期')} <span className="h3sub">{rows.length} {tn('份 · 接收 {length} 份', { length: rows.filter((x) => x.status === 'accepted' || x.status === 'closed').length })}</span></h3>
          <div className="scroll"><table className="wb-table">
            <thead><tr><th>{t('稿件')}</th><th>{t('阶段稿')}</th><th>{t('状态')}</th><th className="r">{t('新记质疑')}</th><th className="r">{t('再次提出')}</th><th /></tr></thead>
            <tbody>{rows.map((x) => { return <tr key={x.id}><td>{x.project_name}<span className="sub2">{x.project_code}</span></td>
              <td><a href={`#${draftOf(x)}`}>{tn('第 {seq} 次', { seq: x.seq })}</a>{x.session_on && <span className="sub2">{sessionOf(x)}</span>}</td><td><Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge></td>
              <td className="r">{x.new_queries}</td><td className="r">{x.again_queries}</td>
              <td>{x.status === 'accepted' && <button className="ghost sm" onClick={() => setAct({ title: t('写质疑：{0}', { 0: x.project_name }), label: t('交卡'),
                hint: <>{tn('先读阶段稿：{0}。会前写的卡和会上写的一样，组织者整理后，结束讨论时记在你名下（记入「利」）。', { 0: <a href={x.link} target="_blank" rel="noreferrer">{t('打开稿件')}</a> })}</>,
                fields: [{ name: 'axis', label: t('针对哪一问'), options: AXES.map(([k, n, d]): [string, string] => [k, t('{n}：{d}', { n, d })]) }, { name: 'body', label: t('质疑'), type: 'area' }],
                run: (v) => rpc('submit_query_draft', { pitch: x.id, axis: v.axis, body: v.body, parent: null }) })}>{t('写质疑')}</button>}</td></tr>; })}</tbody>
          </table></div>
        </section>); })}
      {data.events.length > 0 && <section className="wb-sec"><h3>{t('出勤')} <span className="h3sub">{data.events.length} {t('次会')}</span></h3>
        <ul className="path-hist">{[...data.events].sort((a, b) => b.held_on.localeCompare(a.held_on)).map((e) => <li key={e.id}>{day(e.held_on)}{e.title ? ` · ${e.title}` : ''}{tn('：签到 {present} 人', { present: e.present })}</li>)}</ul></section>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

