import { courseAudience } from './lens';
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { ActionDialog, Badge, Empty, Loading, day, today, type Field } from './ui';
import { AXES, type AttendEvent, type Pitch, type Query, type Seminar, type Snapshot } from './iterate';
import type { Assessment } from './growth';
import { SeminarChat, SessionList } from './schedule';
import { t, tn } from './i18n';
import { SnapshotViewer, ViewerDialog, viewsInZhengze } from './pdfview';
import { unitHref } from './unitBasics';

// 各对象自己的页面：阶段稿、质疑、考核、研讨会，以及训练课程。从列表点进来
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface SnapX extends Snapshot { title: string | null }
// 0450：质疑的入队申请（负责人看全部，申请人看自己的）
interface QueryJoinAsk { query_id: string; user_id: string; user_name: string; note: string | null; asked_at: string }
interface ReviewNote { id: string; snapshot_id: string; author_name: string; day: string; body: string; adopted_at: string | null }
interface Course { code: string; name: string; audience: string; audience_label: string; seq: number; intro: boolean; is_new: boolean; sessions: number; last_on: string | null; mine_done: boolean }
const PITCH: Record<Pitch['status'], [string, string]> = { pending: ['warn', t('待接收')], accepted: ['ok', t('接收讨论')], declined: ['', t('未接收')], closed: ['', t('讨论结束')] };
const QST: Record<Query['status'], [string, string]> = { open: ['warn', t('未回应')], resolved: ['ok', t('已回应')], again: ['', t('再次提出')] };
// 本人稿件并入研究单元的那几份（0304）带着原来的说明（开题稿、综述），一并写出
const whose = (s: { title: string | null; project_name: string }) => s.title ? t('研究单元 {project_name} · {title}', { project_name: s.project_name, title: s.title }) : t('研究单元 {project_name}', { project_name: s.project_name });
const Head = ({ crumb, title, eyebrow }: { crumb: React.ReactNode; title: string; eyebrow: string }) => (
  <><div className="crumb" style={{ fontSize: 12, color: 'var(--mute)', margin: '14px 0 6px' }}>{crumb}</div>
    <div className="top"><h2>{title}</h2></div><p className="lede">{eyebrow}</p></>);

// ---------- 阶段稿 ----------
export function SnapshotPage({ id }: { id: string }) {
  const [asked, setAsked] = useState<string | false>(false);
  const [viewing, setViewing] = useState(false);
  const { data, error } = useViews<{ s: SnapX[]; pitches: Pitch[]; queries: Query[]; reviews: ReviewNote[]; pdf: { status: string; error: string | null; perm_denied: boolean; ready: boolean; source?: 'export' | 'upload' }[] }>({ s: ['snapshot', { id }], pitches: ['snapshot_pitch', { snapshot_id: id }], queries: ['query'], reviews: ['review_note', { snapshot_id: id }], pdf: ['snapshot_pdf', { snapshot_id: id }] }, id);
  if (!data) return <Loading error={error} />;
  const s = data.s[0];
  if (!s) return <Empty>{t('阶段稿不存在。')}</Empty>;
  const pids = new Set(data.pitches.map((x) => x.id));
  const raised = data.queries.filter((q) => pids.has(q.pitch_id));
  const settled = data.queries.filter((q) => q.resolved_period === s.period_start && q.project_id === s.project_id && q.status === 'resolved');
  return (
    <div className="wb">
      <Head crumb={<><a href="#/iterate">{t('迭代')}</a> {tn('› {0} › 第 {seq} 次阶段稿', { 0: <a href={unitHref(s.project_id, 'history')}>{s.project_name}</a>, seq: s.seq })}</>}
        title={t('第 {seq} 次阶段稿', { seq: s.seq })} eyebrow={t('{0} · {1} 起一期 · {2} 提交', { 0: whose(s), 1: day(s.period_start), 2: s.submitted_by_name ?? '' })} />
      <section className="wb-sec">
        <h3>{t('稿件')}{s.aldine_commit && <span className="h3sub">{tn('从 Aldine 提交 · 版本 {0}', { 0: <code key="v">{s.aldine_commit.slice(0, 7)}</code> })}</span>}</h3>
        {viewsInZhengze(s) ? <>
          {/* 从 Aldine 交的：提交时编译出的 PDF 存在正则，在这里直接看；之后再改稿不影响这一份（0293） */}
          <div className="pv-inline"><SnapshotViewer id={s.id} title={whose(s)} aldineProject={s.aldine_project} link={s.link} inline /></div>
        </> : <>
        <p><a className="btn sm" href={s.link} target="_blank" rel="noreferrer">{t('打开稿件')}</a>{' '}
          {/* 正则存档的 PDF（导出的或作者上传的，0296）：用看稿组件看 */}
          {data.pdf[0]?.ready && data.pdf[0].source !== 'upload' && <><button className="sm ghost" onClick={() => setViewing(true)}>{t('看 PDF')}</button>{' '}</>}
          {/* 稿件是作者自己的飞书文档，打不开时一键提醒作者开放阅读（#167） */}
          <button className="sm ghost" disabled={!!asked} onClick={() => rpc('ask_snapshot_access', { snapshot: s.id }).then((n) => setAsked(t('已提醒 {n} 位作者开放阅读权限', { n }))).catch((e) => setAsked((e as Error).message))}>{asked ? t('已提醒作者') : t('打不开？提醒作者开放')}</button></p>
        {/* 交阶段稿时正则把稿件导出一份 PDF 留存，会上翻页用（0266）；读不到的说明没开放阅读 */}
        {data.pdf[0]?.perm_denied && <p className="hint" style={{ color: 'var(--bad)' }}>{t('正则读不到这份文档，请把分享设为组织内获得链接的人可阅读。开放以后，作者重新保存一次阶段稿即可。')}</p>}
        <p className="hint">{t('稿件是作者自己的飞书文档，打不开说明作者还没把分享设为「组织内获得链接的人可阅读」，点上面的按钮提醒作者。')}{asked && typeof asked === 'string' ? t('（{asked}）', { asked }) : ''}
          {data.pdf[0] ? t(' 会上翻页用的 PDF：{0}。', { 0: data.pdf[0].ready ? (data.pdf[0].source === 'upload' ? t('作者上传') : t('已导出')) : data.pdf[0].perm_denied ? t('读不到') : data.pdf[0].status === 'failed' ? t('没能导出（{0}）', { 0: data.pdf[0].error ?? '' }) : t('正在导出') }) : ''}</p>
        {data.pdf[0]?.ready && <p className="hint">{t('这份 PDF 由正则自动存档到飞书云空间的「正则会议材料」，按期分文件夹，会上翻页用。在飞书云空间看到它不代表又交了一份阶段稿，原链接和提交记录都不动。')}</p>}
        {/* 贴的链接不是飞书文档、作者上传了本期 PDF 的：在这里直接看（0296） */}
        {data.pdf[0]?.ready && data.pdf[0].source === 'upload' && <div className="pv-inline"><SnapshotViewer id={s.id} title={whose(s)} link={s.link} inline /></div>}
        {viewing && <ViewerDialog onClose={() => setViewing(false)}><SnapshotViewer id={s.id} title={whose(s)} link={s.link} /></ViewerDialog>}
        </>}
        {s.note && <p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{t('本期改了什么：')}{s.note}</p>}
        <p className="hint">{t('本期有改动的成员：')}{s.authors.map((a) => a.name).join(t('、')) || '—'}</p>
      </section>
      <section className="wb-sec">
        <h3>{t('提交的研讨会')} <span className="h3sub">{data.pitches.length} {t('个')}</span></h3>
        {data.pitches.length === 0 ? <Empty>{t('尚未提交报告申请。')}</Empty> : <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('研讨会')}</th><th>{t('状态')}</th><th className="r">{t('新记质疑')}</th><th className="r">{t('再次提出')}</th><th className="r">{t('已回应')}</th></tr></thead>
          <tbody>{data.pitches.map((x) => <tr key={x.id}><td><a href={`#/seminar/${x.seminar}`}>{x.seminar_name}</a></td><td><Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge>{x.note && <span className="sub2">{x.note}</span>}</td>
            <td className="r">{x.new_queries}</td><td className="r">{x.again_queries}</td><td className="r">{x.resolved}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="wb-sec">
        <h3>{t('会上记入的质疑')} <span className="h3sub">{raised.length} {t('条')}</span></h3>
        {raised.length === 0 ? <Empty>{t('还没有记入质疑。')}</Empty> : <ol className="path-hist">{raised.map((q) => <li key={q.id}><b>{q.axis_label}</b> <a href={`#/query/${q.parent_id ?? q.id}`}>{q.body}</a>{q.status === 'again' && t('（再次提出）')}{q.raised_by_name && ` · ${q.raised_by_name}`}</li>)}</ol>}
        {settled.length > 0 && <p className="hint">{tn('本期办结时已回应的质疑 {length} 条，每条 16 名义币。', { length: settled.length })}</p>}
      </section>
      {data.reviews.length > 0 && <section className="wb-sec"><h3>{t('审阅意见')} <span className="h3sub">{data.reviews.length} {t('条')}</span></h3>
        <ul className="path-hist">{data.reviews.map((r) => <li key={r.id}>{day(r.day)} {tn('{author_name}：', { author_name: r.author_name })}{r.body}{r.adopted_at ? t('（已采纳）') : ''}</li>)}</ul></section>}
    </div>
  );
}

// ---------- 质疑 ----------
export function QueryPage({ id }: { id: string }) {
  const { data, error, reload } = useViews<{ q: Query[]; again: Query[]; people: PeoplePick[]; asks: QueryJoinAsk[] }>({ q: ['query', { id }], again: ['query', { parent_id: id }], people: ['people_pick'], asks: ['query_join_ask', { query_id: id }] }, id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const q = data.q[0];
  if (!q) return <Empty>{t('质疑不存在。')}</Empty>;
  const ax = AXES.find(([k]) => k === q.axis);
  const people = [...data.people].filter((p) => !q.team.some((m) => m.id === p.id)).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  return (
    <div className="wb">
      <Head crumb={<><a href="#/iterate">{t('迭代')}</a> {tn('› {0} › 质疑', { 0: <a href={unitHref(q.project_id)}>{q.project_name}</a> })}</>}
        title={`${q.axis_label} · ${q.body.length > 30 ? q.body.slice(0, 30) + '……' : q.body}`} eyebrow={t('{0} · 第 {snapshot_seq} 次阶段稿 · {seminar_name} · {1} 起一期{2}', { 0: ax ? ax[2] : '', snapshot_seq: q.snapshot_seq, seminar_name: q.seminar_name, 1: day(q.period_start), 2: q.raised_by_name ? t(' · 提出人 {raised_by_name}', { raised_by_name: q.raised_by_name }) : '' })} />
      <section className="wb-sec">
        <h3>{t('状态')} <Badge tone={QST[q.status][0]}>{QST[q.status][1]}</Badge></h3>
        <p style={{ fontSize: 16 }}>{q.body}</p>
        <p className="hint">{q.status === 'resolved' ? t('{0} 起一期的会上无人再提，已回应，记 16 名义币由当期有分配资格的队员平分。', { 0: day(q.resolved_period) }) : t('队伍把回应写进稿件，随下一次阶段稿在会上展示；那一期的会上没有人再提相同或类似的质疑，即为已回应。')}</p>
      </section>
      <section className="wb-sec">
        <h3>{t('再次提出')} <span className="h3sub">{data.again.length} {t('次')}</span></h3>
        {data.again.length === 0 ? <Empty>{t('没有人再次提出。')}</Empty> : <ul className="path-hist">{data.again.map((a) => <li key={a.id}>{day(a.period_start)} {tn('起一期 · {seminar_name}：', { seminar_name: a.seminar_name })}{a.body}{a.raised_by_name ? ` · ${a.raised_by_name}` : ''}</li>)}</ul>}
      </section>
      <section className="wb-sec">
        <h3>{t('队伍')} <span className="h3sub">{q.team.length} {t('人')}</span></h3>
        {q.team.length === 0 ? <Empty>{t('尚无队员。')}</Empty> : <ul className="path-hist">{q.team.map((m) => <li key={m.id}>{m.name} {tn('· {from} 起参与分配', { from: m.from })}
          {q.can_team && q.status === 'open' && <> <button className="ghost sm danger" onClick={() => setAct({ title: t('移出队伍：{name}', { name: m.name }), label: t('移出'), danger: true, fields: [], run: () => rpc('remove_query_member', { query: q.id, user: m.id }) })}>{t('移出')}</button></>}</li>)}</ul>}
        {q.status === 'open' && q.can_team && data.asks.length > 0 && <><p className="hint">{t('入队申请')}</p><ul className="path-hist">{data.asks.map((a) => <li key={a.user_id}>{a.user_name}{a.note ? ` · ${a.note}` : ''} <span className="sub2">{day(a.asked_at)}</span>
          {' '}<button className="ghost sm" onClick={() => setAct({ title: t('加入队伍：{name}', { name: a.user_name }), label: t('加入'), hint: t('新入队的自下一期起参与分配。'), fields: [], run: () => rpc('add_query_member', { query: q.id, user: a.user_id }) })}>{t('加入')}</button>
          {' '}<button className="ghost sm" onClick={() => setAct({ title: t('不加：{name}', { name: a.user_name }), label: t('不加'), fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('decline_query_join', { query: q.id, user: a.user_id, note: v.note || null }) })}>{t('不加')}</button></li>)}</ul></>}
        {q.status === 'open' && !q.can_team && !q.in_team && data.asks.length > 0 && <p className="hint">{t('已申请入队，等负责人办理。')}</p>}
        {q.status === 'open' && <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {q.can_team ? <button className="sm" onClick={() => setAct({ title: t('加入队伍'), label: t('加入'), hint: t('新入队的自下一期起参与分配。'), fields: [{ name: 'user', label: t('成员'), options: people }], run: (v) => rpc('add_query_member', { query: q.id, user: v.user }) })}>{t('加人')}</button>
            : !q.in_team && data.asks.length === 0 && <button className="sm ghost" onClick={() => setAct({ title: t('申请入队'), label: t('申请'), hint: t('由 {0} 加人。', { 0: q.owner_name ?? t('负责人') }), fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('ask_join_query', { query: q.id, note: v.note || null }) })}>{t('申请入队')}</button>}
        </div>}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// ---------- 考核 ----------
export function AssessmentPage({ id }: { id: string }) {
  const { data, error } = useViews<{ a: Assessment[] }>({ a: ['assessment', { id }] }, id);
  if (!data) return <Loading error={error} />;
  const a = data.a[0];
  if (!a) return <Empty>{t('考核不存在，或本人无权查看。')}</Empty>;
  const steps = a.kind === 'ra' ? [t('申请'), t('两名考核人认领'), t('布置小任务'), t('两周后认定')] : [t('申请'), t('联席会议表决'), t('中心负责人决定')];
  const at = a.kind === 'ra' ? (a.status === 'applied' ? (a.examiners.length < 2 ? 1 : 2) : a.status === 'examining' ? 3 : 4) : (a.status === 'applied' ? 1 : a.status === 'recommended' ? 2 : 3);
  return (
    <div className="wb">
      <Head crumb={<><a href="#/path">{t('成长主线')}</a> {t('› 考核')}</>} title={`${a.person_name} · ${a.kind_label}`} eyebrow={t('{0} 申请 · {1}', { 0: day(a.applied_at), 1: { applied: t('已申请'), examining: t('考核中'), recommended: t('待中心负责人决定'), passed: t('通过'), failed: t('未通过'), withdrawn: t('已撤回') }[a.status] })} />
      <section className="wb-sec">
        <ol className="path-ladder">{steps.map((s, i) => <li key={s} className={i < at ? 'past' : i === at && !['passed', 'failed', 'withdrawn'].includes(a.status) ? 'now' : ''}><b>{s}</b></li>)}</ol>
        {a.link && <p><a className="btn sm ghost" href={a.link} target="_blank" rel="noreferrer">{a.kind === 'researcher' ? t('课题提案') : a.kind === 'rising_star' ? t('研究报告') : t('材料')}</a></p>}
        {a.note && <p className="hint">{t('申请说明：')}{a.note}</p>}
      </section>
      {a.kind === 'ra' && <section className="wb-sec"><h3>{t('小任务')}</h3>
        {a.task_title ? <><p><b>{a.task_title}</b>{tn('，{0} 前向两名考核人汇报', { 0: day(a.task_due) })}</p><p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{a.task_detail}</p></> : <Empty>{t('两名考核人齐了之后由其中一人布置。')}</Empty>}
        <h3 style={{ marginTop: 14 }}>{t('考核人')}</h3>
        {a.examiners.length === 0 ? <Empty>{t('尚无 Researcher 认领。')}</Empty> : <ul className="path-hist">{a.examiners.map((e) => <li key={e.id}>{e.name}{t('：')}{e.verdict === 'pass' ? t('通过') : e.verdict === 'fail' ? t('未通过') : t('尚未认定')}{e.note ? t('。{note}', { note: e.note }) : ''}</li>)}</ul>}
      </section>}
      {a.kind !== 'ra' && <section className="wb-sec"><h3>{t('表决与决定')}</h3>
        <p className="hint">{a.council_on ? t('联席会议 {0} 表决{1}', { 0: day(a.council_on), 1: a.council_note ? t('：{council_note}', { council_note: a.council_note }) : '' }) : t('待联席会议表决，由中心助理录入。')}</p>
        {a.decided_at && <p className="hint">{a.decided_by_name ? `${a.decided_by_name} ` : ''}{day(a.decided_at)} {t('决定')}{a.decision_note ? t('：{decision_note}', { decision_note: a.decision_note }) : ''}</p>}
      </section>}
      {a.mentor_name && <p className="hint">{tn('带出此人的：{mentor_name}（计入其「元」和带人类主线任务）。', { mentor_name: a.mentor_name })}</p>}
      <p className="hint">{tn('办理（认领、布置、认定、表决、决定）在「{0}」页的「考核」一节。', { 0: <a href="#/path">{t('成长主线')}</a> })}</p>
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
            <thead><tr><th>{t('稿件')}</th><th>{t('阶段稿')}</th><th>{t('状态')}</th><th className="r">{t('新记质疑')}</th><th className="r">{t('再次提出')}</th><th className="r">{t('已回应')}</th><th /></tr></thead>
            <tbody>{rows.map((x) => { return <tr key={x.id}><td>{x.project_name}<span className="sub2">{x.project_code}</span></td>
              <td><a href={`#/snapshot/${x.snapshot_id}`}>{tn('第 {seq} 次', { seq: x.seq })}</a></td><td><Badge tone={PITCH[x.status][0]}>{PITCH[x.status][1]}</Badge></td>
              <td className="r">{x.new_queries}</td><td className="r">{x.again_queries}</td><td className="r">{x.resolved}</td>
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

// ---------- 训练课程 ----------
export function CoursesPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ courses: Course[]; people: PeoplePick[] }>({ courses: ['course'], people: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  const [allC, setAllC] = useState(false);
  if (!data) return <Loading error={error} />;
  const hr = me.perms?.includes('people.manage') || me.role === 'director';
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const aud = courseAudience(me);   // 按身份只列本人的课，其他身份的点开看
  const groups: [string, string][] = [['intern', t('Intern（RI）')], ['assistant', t('Assistant（RA）')], ['researcher', 'Researcher']];
  return (
    <div className="wb">
      <div className="top"><h2>{t('课程')}</h2></div>
      <p className="lede">{t('课程为完成任务提供方法上的支持，按身份开设，自愿参加。除 Intern 的三项入门训练外，课程不是取得身份的条件。入门训练（T101、T102、T103）按签到出勤由中台自动认定。')}</p>
      {groups.filter(([k]) => hr || allC || !aud || k === aud).map(([k, n]) => { const rows = data.courses.filter((c) => c.audience === k).sort((a, b) => a.seq - b.seq); return (
        <section className="wb-sec" key={k}>
          <h3>{tn('面向 {n}', { n })} <span className="h3sub">{rows.length} {t('门')}</span></h3>
          <div className="scroll"><table className="wb-table">
            <thead><tr><th>{t('课程')}</th><th className="r">{t('已开')}</th><th>{t('最近一次')}</th><th>{t('本人')}</th>{hr && <th />}</tr></thead>
            <tbody>{rows.map((c) => <tr key={c.code}><td><span className="mono">{c.code}</span> {c.name}{c.intro && <> <Badge tone="warn">{t('入门训练')}</Badge></>}{c.is_new && <span className="sub2">{t('新设')}</span>}</td>
              <td className="r">{c.sessions} {t('次')}</td><td>{c.last_on ? day(c.last_on) : '—'}</td><td>{c.mine_done ? <Badge tone="ok">{t('已完成')}</Badge> : <span className="sub2">—</span>}</td>
              {hr && <td className="r"><button className="ghost sm" onClick={() => setAct({ title: t('登记出勤：{code} {name}', { code: c.code, name: c.name }), label: t('登记'),
                hint: t('课没在正则开、事后补登的用这里。授课币记给讲者。'),
                fields: [{ name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'speaker', label: t('讲者'), options: people, required: false, value: '' },
                  { name: 'present', label: t('签到了的人'), type: 'multi', options: people, value: '' }],
                run: (v) => rpc('record_training', { course: c.code, on: v.on, present: v.present.split(',').filter(Boolean), leave: null, speaker: v.speaker || null }) })}>{t('登记出勤')}</button>
                <button className="ghost sm" onClick={() => setAct({ title: t('排课：{code} {name}', { code: c.code, name: c.name }), label: t('排期'),
                  hint: t('排期后写到中心日历上；到点正则自动开课、发签到通知，签到即记课程出勤。讲者可以现在写，也可以开课前在下面的排期里写。'),
                  fields: [{ name: 'on', label: t('日期（北京时间）'), type: 'date', value: '' }, { name: 'time', label: t('开始时间（北京时间）'), type: 'time', value: '' },
                    { name: 'minutes', label: t('时长（分钟）'), type: 'number', value: '120' }, { name: 'theme', label: t('本次内容（选填，空着即课程名）'), required: false, value: '' },
                    { name: 'speaker', label: t('讲者（选填）'), options: people, required: false, value: '' }, { name: 'note', label: t('说明（选填）'), type: 'area', required: false, value: '' }],
                  run: async (v) => { const id = await rpc('schedule_session', { kind: 'training', seminar: c.code, on: v.on, time: v.time, minutes: v.minutes, cfp_on: null, cfp_time: null, theme: v.theme || null, note: v.note || null });
                    if (v.speaker && typeof id === 'string') await rpc('set_session_speaker', { session: id, user: v.speaker, name: null }); } })}>{t('排课')}</button></td>}</tr>)}</tbody>
          </table></div>
        </section>); })}
      {!hr && !!aud && <button className="ghost sm" onClick={() => setAllC(!allC)}>{allC ? t('只看我的课程') : t('看其他身份的课程')}</button>}
      <SessionList kind="training" canSchedule={false} title={t('课程排期')} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}
