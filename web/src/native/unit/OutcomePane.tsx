// 投稿和成果（12-30）：成果并进研究单元。先是这一轮投稿走到哪一步，再是经过（投稿、评审、结果、里程碑），录用以后要办的（版面费、注册费、宣传），最后是稿件和成果等级；
// 点一行进入下一层，看内容不弹层，只有填写和确认才弹。base 是这个研究单元的稿件地址，每一层的地址接在后面——
//   （空）稿件表　a-<编号> 一份投稿申请（在办的打开那一轮，以前的只看）　<编号> 一篇稿件　s-<编号> 一轮投稿　r-<编号> 一份评审　m-<编号> 一个里程碑　c-<编号> 一份担保　l-<1–4> 一级成果
// 数据、权限、表单和接口调用与原来相同（milestones.tsx、review.tsx、arr.tsx、token.tsx）。
import type { ReactNode } from 'react';
import { rpc, useViews, type Achievement, type Me, type Milestone, type MilestoneKind, type Project, type ProjectMember, type ReviewPoint, type ResearchUnit, type ReviewThread, type Req, type Submission, type SubmissionReview } from '../../api';
import { day, reqBadge, type Field } from '../../base';
import { t } from '../../i18n';
import { AcceptedFromAldine, KIND, sortDesc, achievementAct, cycleText, kindText, linkOf, milestoneAct, milestoneDelAct, periodText, type PaperPostRow, type PromoRow, type Report, type Snap } from '../../milestones';
import { AXES, AXIS, SUB_STATUS, Trend, reviewActs } from '../../review';
import { ARR_ST, arrActs, type ArrClaim, type ArrCycle } from '../../arr';
import { OldRound, oldTitle, LiveRounds } from '../outcome/Rounds';
import { regState, type ArrReg } from '../outcome/arrText';
import { LEVEL, type Outcome, type UnitPool } from '../../token';
import { articlesOf, scoreText, type Article } from '../outcome/articles';
import type { Act } from './parts';
import { type Back, Button, DataTable, Empty, Facts, Group, ListRow, Loading, MenuButton, PaneHead, SectionHead, useCut } from '../kit';

const n1 = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
const round = (s: Submission) => `${s.venue} ${s.cycle.slice(0, 7)}`;
const who = (r: SubmissionReview) => r.reviewer.replace(/^Reviewer_/, t('审稿人 '));
const keep = (s: Submission) => [s.keep_reviewers == null ? '' : s.keep_reviewers ? t('申请沿用原审稿人') : t('申请更换审稿人'), s.keep_ac == null ? '' : s.keep_ac ? t('申请沿用原 AC') : t('申请更换 AC')].filter(Boolean).join('，');
const LEVEL_HINT = ['', t('arXiv 预印本或公开的投稿页'), t('项目网页、演示视频、代码或数据或模型公开'), t('HuggingFace 论文榜排名靠前，星标、下载量过线'), t('会议或期刊录用，口头报告、奖项')];
const OUT_TEXT: Record<Outcome['status'], string> = { pending: t('待核对'), checked: t('已核对'), rejected: t('已退回'), withdrawn: t('录用已撤销') };
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="text-brand hover:underline" href={href} target={/^https?:/.test(href) ? '_blank' : undefined} rel="noreferrer">{children}</a>;

// 各轮评分的走势、跨轮追踪的质疑：分数只在同一会议内比较，一个会议一块
function Rounds({ subs, reviews, points, threads }: { subs: Submission[]; reviews: SubmissionReview[]; points: ReviewPoint[]; threads: ReviewThread[] }) {
  const judged = subs.filter((s) => reviews.some((r) => r.submission_id === s.id)), of = (s: Submission) => points.filter((p) => p.submission_id === s.id);
  const tracked = threads.filter((x) => points.some((p) => p.thread_id === x.id && subs.some((s) => s.id === p.submission_id))).sort((a, b) => a.ord - b.ord);
  const now = (x: ReviewThread) => (judged.length < 2 ? '' : of(judged[judged.length - 1]).some((p) => p.thread_id === x.id) ? t('本轮仍被提出') : t('已回应'));
  return <>
    {judged.length > 0 && <Group className="mt-3"><div className="p-3"><Trend rounds={subs} reviews={reviews} scale={Number(subs[0].scale) || 5} />
      <p className="text-small text-muted-foreground">{t('{0}：圆点是各位审稿人的总评，连线是均分，方块是 AC 总评。', { 0: subs[0].venue })}</p></div></Group>}
    {tracked.length > 0 && <><SectionHead note={judged.length > 1 ? t('最新一轮没有人再提的，记为已回应') : undefined}>{t('跨轮追踪的质疑')}</SectionHead>
      <DataTable label={t('跨轮追踪的质疑')} rows={tracked} id={(x) => x.id} cols={[
        { key: 'q', label: t('质疑'), main: true, cell: (x) => x.label },
        { key: 'axis', label: t('理据体用'), cell: (x) => AXIS[x.axis]?.[0] ?? x.axis, sort: (x) => x.axis },
        { key: 'at', label: t('提出于'), wide: true, cell: (x) => judged.filter((s) => of(s).some((p) => p.thread_id === x.id)).map((s) => s.cycle.slice(0, 7)).join(t('、')) },
        { key: 'now', label: t('状态'), cell: (x) => now(x) || '—' },
      ]} phone={(x) => ({ title: x.label, sub: AXIS[x.axis]?.[0] ?? x.axis, value: now(x) })} /></>}
  </>;
}

type Views = {
  ms: Milestone[]; achs: Achievement[]; reps: Report[]; posts: PaperPostRow[]; promos: PromoRow[]; members: ProjectMember[];
  subs: Submission[]; reviews: SubmissionReview[]; points: ReviewPoint[]; threads: ReviewThread[]; claims: ArrClaim[]; outs: Outcome[]; pools: UnitPool[]; regs: ArrReg[]; cycles: ArrCycle[]; reqs: Req[]; stage: ResearchUnit[];
};
interface Page { title: string; sub?: ReactNode; actions?: ReactNode; back: Back; body: ReactNode }
export function OutcomePane({ me, unit, snaps, arr, base, item, setAct }: {
  me: Me; unit: Project; snaps: Snap[]; arr: boolean; base: string; item?: string; setAct: (a: Act) => void;
}) {
  const listBack: Back = { label: t('投稿和成果'), href: base };
  const f = { project_id: unit.id };
  const { data, error, reload } = useViews<Views>({
    ms: ['milestone', f], achs: ['achievement', f], reps: ['parallel_report', { unit_id: unit.id }], posts: ['paper_post'], promos: ['promotion_of_achievement'], members: ['project_member', f],
    subs: ['submission', f], reviews: ['submission_review', f], points: ['review_point', f], threads: ['review_thread', f], claims: ['arr_claim'], outs: ['outcome', f], pools: ['unit_pool', f],
    regs: ['arr_registration'], cycles: ['arr_cycle'], reqs: ['request', f], stage: ['research_unit', { id: unit.id }],
  }, unit.id);
  const cut = useCut();
  const D = data as Views;   // 下面几个函数只在读到数据以后用
  const { articles } = data ? articlesOf(data.subs, data.achs, data.ms) : { articles: [] };
  const active = unit.unit_status === 'active', ended = unit.unit_status === 'ended', canMark = me.role === 'director' || !!unit.mine || !!unit.member;
  const rv = reviewActs(unit.id);
  const reg = item?.startsWith('a-') ? data?.regs.find((r) => r.id === item.slice(2) && r.project_id === unit.id) : undefined, now = !!reg?.stage;
  const page: Page | null = !data || !item || now ? null : reg ? { title: oldTitle(reg)[0], sub: oldTitle(reg)[1], back: listBack, body: <OldRound r={reg} me={me} cycles={data.cycles} setAct={(a) => go(a)} /> } : inner(item);
  if (!data) return <Loading error={error} />;
  if (page) return <div key={item}><PaneHead title={page.title} sub={page.sub} actions={page.actions} back={page.back} />{page.body}</div>;

  const buttons = canMark ? <><Button onClick={() => go(rv.sub())}>{t('登记投稿')}</Button><MenuButton label={t('登记进展')} acts={marks()} /></> : undefined;
  const past = history(), accepted = articles.filter((a) => a.rel === 'self').flatMap((a) => a.achs).filter((a) => a.status !== 'withdrawn'), { list, more } = cut(past, t('经过'), 12);
  return <div>
    <PaneHead title={t('投稿和成果')} />
    {item && !now && <p className="mb-3 text-sub text-muted-foreground">{t('这一条不存在或已删除。')}</p>}
    <LiveRounds me={me} unit={unit} d={D} base={base} focus={now ? reg!.id : undefined} setAct={(a) => go(a)} onDone={reload} />
    <SectionHead note={past.some((e) => e.review) ? t('评审仅中心成员可见，不得外传') : undefined} actions={past.length > 0 ? buttons : undefined}>{t('经过')}</SectionHead>
    {past.length === 0 ? <Empty action={buttons && <div className="flex flex-wrap gap-2">{buttons}</div>}>{D.stage[0]?.rounds.length ? t('还没有结束的投稿。') : t('还没有投稿。')}</Empty>
      : <><Group>{list.map((e) => <ListRow key={e.key} title={e.title} sub={e.sub} value={e.value} href={e.href} />)}</Group>{more}</>}
    <SectionHead>{t('录用以后')}</SectionHead>
    {accepted.length === 0 ? <Empty>{t('还没有录用。')}</Empty> : accepted.map((a) => after(a, accepted.length > 1))}
    {articles.length > 0 && <><SectionHead>{t('稿件')}</SectionHead><DataTable label={t('稿件')} rows={articles} id={(a) => a.key} href={(a) => `${base}/${a.key}`} initial={['date', 'desc']} cols={[
        { key: 'title', label: t('稿件'), main: true, cell: (a) => <>{a.title}{a.rel === 'prior' && <span className="ml-2 text-small text-muted-foreground">{t('前作')}</span>}</>, sort: (a) => a.title },
        { key: 'venue', label: t('去向'), cell: (a) => a.venue, sort: (a) => a.venue },
        { key: 'state', label: t('状态'), cell: (a) => <span className="whitespace-nowrap text-foreground">{a.state}</span>, sort: (a) => a.state },
        { key: 'score', label: t('评分'), right: true, cell: scoreText, sort: (a) => (a.score ? Number(a.score.mean_overall) / Number(a.score.scale) : null) },
        { key: 'date', label: t('日期'), right: true, cell: (a) => a.date ?? '—', sort: (a) => a.date },
      ]} phone={(a) => ({ title: a.title, sub: [a.rel === 'prior' && t('前作'), a.venue, a.score && scoreText(a)].filter(Boolean).join(' · '), value: a.state })} /></>}
    {levels()}
  </div>;

  // ---------- 经过：有了结果的各轮投稿、其他里程碑，新的在前；以前没通过的申请、旧的担保也在这里。在办的那几轮在上面 ----------
  function history() {
    const on = new Set((D.stage[0]?.rounds ?? []).map((x) => x.sub)), past = D.ms.filter((m) => !m.submission_id || !on.has(m.submission_id));
    type Ev = { key: string; on: string; title: string; sub: string; value?: string; href: string; review?: boolean };
    const date = (m: Milestone) => (m.on_date ? day(m.on_date) : t('日期未登')), many = articles.length > 1, prior = (m: Milestone) => m.relation === 'prior' && t('前作');
    const one = (m: Milestone): Ev => { const s = D.subs.find((x) => x.id === m.submission_id), nr = D.reviews.filter((x) => x.submission_id === s?.id).length, common = { key: m.id, on: day(m.sort_on) };
      if (m.kind === 'review' && s) return { ...common, review: true, title: t('评审结果'), value: t('看评审'), href: `${base}/s-${s.id}`,
        sub: [round(s), s.ac_overall != null && t('主审 {0}', { 0: n1(s.ac_overall) }), s.mean_overall != null && t('审稿人均分 {0}', { 0: n1(s.mean_overall) }), nr > 0 && t('{0} 份评审', { 0: nr }), prior(m), date(m)].filter(Boolean).join(' · ') };
      if (m.kind === 'submit' && s) return { ...common, title: t('投 {0}', { 0: round(s) }), href: `${base}/s-${s.id}`, sub: [many && s.title, prior(m), date(m)].filter(Boolean).join(' · ') };
      return { ...common, title: kindText(m), href: `${base}/m-${m.id}`, sub: [cycleText(m) || m.note, prior(m), date(m)].filter(Boolean).join(' · ') }; };
    const seen = new Set(D.ms.filter((m) => m.kind === 'submit').map((m) => m.submission_id));
    return [...[...past].sort(sortDesc).map(one),
      ...D.subs.filter((s) => !seen.has(s.id) && !on.has(s.id)).map((s): Ev => ({ key: s.id, on: day(s.submitted_on ?? s.cycle), title: t('投 {0}', { 0: round(s) }), sub: [many && s.title, SUB_STATUS[s.status]].filter(Boolean).join(' · '), href: `${base}/s-${s.id}` })),
      ...[...D.regs.filter((r) => r.project_id === unit.id && !r.stage).map((r): Ev => ({ key: r.id, on: day(r.created_at), title: t('申请投 {0}', { 0: r.pool_title }), sub: [regState(r), day(r.created_at)].join(' · '), href: `${base}/a-${r.id}` })),
        ...arrOf().claims.filter((c) => !c.reg_id).map((c): Ev => ({ key: c.id, on: day(c.asked_at), title: t('{0} 担保', { 0: c.sponsor_name }), sub: [c.pool_title, ARR_ST[c.status][1], day(c.asked_at)].join(' · '), href: `${base}/c-${c.id}` }))],
    ].map((e, i) => ({ e, i })).sort((a, b) => b.e.on.localeCompare(a.e.on) || a.i - b.i).map((x) => x.e);
  }
  // ---------- 录用以后要办的：版面费、注册费是支出申请，宣传是论文支持和组内宣传 ----------
  function after(a: Achievement, named: boolean) {
    const spend = active && (unit.member || unit.owner_id === me.id), posts = D.posts.filter((p) => p.achievement_id === a.id), promos = D.promos.filter((p) => p.achievement_id === a.id).sort((m, n) => n.seq - m.seq);
    const fee = (kind: string, name: string, word: RegExp) => { const xs = named ? [] : D.reqs.filter((r) => word.test(r.title) && !['rejected', 'released'].includes(r.status)).sort((m, n) => n.created_at.localeCompare(m.created_at)), x = xs[0];
      return x ? <ListRow title={name} sub={x.title} value={reqBadge(x)[0]} href={`#/requests/${x.id}`} /> : spend ? <ListRow title={name}><Button href={`#/requests/new?unit=${unit.id}&fee=${kind}`}>{t('申请支出')}</Button></ListRow> : null; };
    const line = (name: string, done: { id: string; label: string; href: string }[], add: string, href: string) => (done.length || a.can_post
      ? <ListRow title={name} sub={done.length ? done.map((d) => <a key={d.id} className="mr-3 underline" href={d.href}>{d.label}</a>) : undefined}>{a.can_post ? <Button href={href}>{add}</Button> : null}</ListRow> : null);
    return <Group key={a.id} className="mb-3" id={`sec-after-${a.id}`}>
      <ListRow title={a.title} sub={[a.status === 'published' ? t('已发表') : t('已录用'), a.venue, a.year].filter(Boolean).join(' · ')} href={`${base}/${articles.find((x) => x.achs.includes(a))?.key ?? a.id}`} />
      {fee('page', t('版面费'), /版面费|page charge/i)}{fee('conf', t('注册费'), /注册费|registration/i)}
      {line(t('论文支持'), posts.map((p) => ({ id: p.id, label: `${t('第 {seq} 号', { seq: p.seq })} ${p.status_label}`, href: `#/paper-post/${p.seq}` })), t('发起论文支持'), `#/paper-post/from/${a.id}`)}
      {line(t('组内宣传'), promos.map((p) => ({ id: p.id, label: `${t('第 {seq} 号', { seq: p.seq })} ${p.status_label}`, href: `#/promotion/${p.seq}` })), t('发起组内宣传'), `#/promotion/from/${a.id}`)}</Group>;
  }

  // ---------- 能登记的 ----------
  function go(a: Omit<Act, 'submitLabel'> & { submitLabel?: string; label?: string }) {
    setAct({ title: a.title, hint: a.hint, fields: a.fields, danger: a.danger, submitLabel: a.submitLabel ?? a.label, run: (v) => a.run(v).then((x) => { reload(); return x; }) });
  }
  function mark(kind: MilestoneKind, sub?: string, cur?: Milestone) { go(milestoneAct({ unit, kind, cur, sub, subs: D.ms, snaps, achievements: D.achs })); }
  // 已结束的可以补登评审结果、录用、发表；评审结果、被拒、撤稿要挂在一轮投稿上，登了投稿才能登
  function marks() {
    const hasSub = D.ms.some((m) => m.kind === 'submit' && m.submission_id);
    const kinds: MilestoneKind[] = ended ? ['review', 'reject', 'withdraw', 'accept', 'publish'] : ['submit', 'review', 'reject', 'accept', 'publish', 'withdraw', 'kickoff', 'draft'];
    return kinds.map((k) => { const no = ['review', 'reject', 'withdraw'].includes(k) && !hasSub;
      return { label: KIND[k], disabled: no, sub: no ? t('先登记投稿') : k === 'submit' ? t('带日期和阶段稿') : undefined, onClick: () => mark(k) }; });
  }

  // ---------- 里程碑、成果等级、担保 ----------
  function timeline(ms: Milestone[]) {
    const date = (m: Milestone) => (m.on_date ? day(m.on_date) : t('日期未登'));
    return <DataTable label={t('里程碑')} rows={ms} id={(m) => m.id} href={(m) => `${base}/m-${m.id}`} cols={[
      { key: 'kind', label: t('里程碑'), main: true, cell: kindText, sort: (m) => m.kind_ord },
      { key: 'venue', label: t('去向'), cell: (m) => cycleText(m) || '—', sort: cycleText },
      { key: 'note', label: t('备注'), wide: true, wrap: true, cell: (m) => m.note ?? '' },
      { key: 'date', label: t('日期'), right: true, cell: date, sort: (m) => m.on_date },
    ]} phone={(m) => ({ title: kindText(m), sub: cycleText(m) || m.note || undefined, value: date(m) })} />;
  }
  function outOf(lv: number) { return D.outs.find((x) => x.level === lv); }
  function outText(lv: number) { const o = outOf(lv); return o ? OUT_TEXT[o.status] : t('尚未达到'); }
  function levels() {
    const pool = active ? D.pools[0] : undefined;
    if (!pool && !D.outs.length) return null;
    return <><SectionHead note={pool ? (pool.level >= 1 ? t('池子已解锁') : t('取得第一级后解锁池子')) : undefined}>{t('成果等级')}</SectionHead>
      <DataTable label={t('成果等级')} rows={[1, 2, 3, 4]} id={String} href={(lv) => `${base}/l-${lv}`} cols={[
        { key: 'lv', label: t('等级'), main: true, cell: (lv) => LEVEL[lv] }, { key: 'what', label: t('认什么'), wide: true, wrap: true, cell: (lv) => LEVEL_HINT[lv] }, { key: 'st', label: t('状态'), right: true, cell: outText },
      ]} phone={(lv) => ({ title: LEVEL[lv], value: outText(lv) })} /></>;
  }
  function arrOf() {
    const selfSubs = D.subs.filter((x) => x.relation === 'self');
    return { selfSubs, claims: D.claims.filter((c) => c.project_id === unit.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)), A: arrActs(selfSubs) };
  }

  // ---------- 稿件表下面的各层 ----------
  function inner(at: string): Page | null {
    const kind = /^[srmcl]-/.test(at) ? at[0] : 'a', id = kind === 'a' ? at : at.slice(2);
    const up = (a?: Article): Back => (a ? { label: t('稿件'), href: `${base}/${a.key}` } : listBack), latest = articles.find((a) => a.rel === 'self');
    if (kind === 'a') { const a = articles.find((x) => x.subs.some((s) => s.id === id) || x.achs.some((s) => s.id === id)); return a ? article(a) : null; }
    if (kind === 's') return submission(id, up);
    if (kind === 'r') return review(id);
    if (kind === 'm') { const m = D.ms.find((x) => x.id === id); return m ? point(m, up(articles.find((x) => x.ms.includes(m)))) : null; }
    if (kind === 'c') { const c = arrOf().claims.find((x) => x.id === id); return c && arr ? claim(c, up(articles.find((x) => x.subs.some((s) => s.id === c.submission_id)) ?? latest)) : null; }
    return /^[1-4]$/.test(id) ? level(Number(id), up(latest)) : null;
  }

  function point(m: Milestone, back: Back): Page {
    const a = m.achievement_id ? D.achs.find((x) => x.id === m.achievement_id) : undefined, reps = m.kind === 'submit' ? D.reps.filter((r) => r.milestone_id === m.id) : [];
    return { title: kindText(m), back,
      actions: m.can_edit ? <><Button onClick={() => mark(m.kind, undefined, m)}>{t('修改')}</Button>{!(m.kind === 'submit' && m.submission_id) && <Button onClick={() => go(milestoneDelAct(m))}>{t('删除')}</Button>}</> : undefined,
      body: <Facts rows={[
        [t('日期'), [m.on_date ? day(m.on_date) : t('日期未登'), periodText(m)].filter(Boolean).join(' · ')], [t('去向'), cycleText(m)], [t('稿件'), m.submission_title && `${m.submission_title}${m.relation === 'prior' ? t('（前作）') : ''}`],
        [t('这一轮'), m.kind === 'submit' && m.submission_status && (SUB_STATUS[m.submission_status] ?? m.submission_status)], [t('备注'), m.note],
        [t('阶段稿'), m.snapshot_id && <Out href={`#/snapshot/${m.snapshot_id}`}>{t('第 {seq} 次阶段稿', { seq: m.snapshot_seq ?? 0 })}</Out>], [t('成果'), a?.title],
        [t('平行投稿'), reps.length > 0 && <Out href="#/parallel-report">{reps.map((r) => t('第 {0} 号，{1}，{2}', { 0: r.seq, 1: r.partner, 2: r.status_label })).join('\n')}</Out>],
        [t('登记'), m.source === 'backfill' ? t('由投稿登记回填') : m.source === 'auto' ? t('随投稿登记生成') : m.created_by_name ?? '—'],
      ]} /> };
  }

  function submission(id: string, up: (a?: Article) => Back): Page | null {
    const s = D.subs.find((x) => x.id === id); if (!s) return null;
    const rs = D.reviews.filter((r) => r.submission_id === s.id).sort((a, b) => a.reviewer.localeCompare(b.reviewer)), manual = s.source === 'manual', asked = (r: SubmissionReview) => D.points.filter((p) => p.review_id === r.id).length;
    const v = (x: string | null) => (x == null ? null : Number(x));
    return { title: round(s), sub: SUB_STATUS[s.status] ?? s.status, back: up(articles.find((x) => x.subs.includes(s))),
      actions: s.can_edit ? <>{manual && <Button onClick={() => go(rv.review(s))}>{t('登记评审')}</Button>}<Button onClick={() => go(rv.sub(s))}>{manual ? t('修改这一轮') : t('更新状态和 AC 意见')}</Button>{manual && <Button onClick={() => go(rv.delSub(s))}>{t('删除这一轮')}</Button>}</> : undefined,
      body: <>
        <Facts rows={[[t('稿件'), s.title], [t('编号'), s.number != null && `#${s.number}`], ['OpenReview', s.forum && <Out href={`https://openreview.net/forum?id=${encodeURIComponent(s.forum)}`}>{t('在 OpenReview 查看')}</Out>],
          [t('均分'), s.mean_overall == null ? t('未出分') : `${n1(s.mean_overall)} / ${Number(s.scale)}`], [t('重投时'), keep(s)], [t('AC 总评'), s.ac_overall == null ? t('未出') : n1(s.ac_overall)], [t('AC 概括'), s.ac_gist], [t('AC 意见'), s.ac_text], [t('修改建议'), s.ac_revisions]]} />
        <SectionHead note={t('仅中心成员可见，不得外传')}>{t('评审')}</SectionHead>
        {rs.length === 0 ? <Empty>{t('这一轮还没有登记评审。')}</Empty> : <DataTable label={t('评审')} rows={rs} id={(r) => r.id} href={(r) => `${base}/r-${r.id}`} cols={[
          { key: 'who', label: t('审稿人'), main: true, cell: who, sort: who }, { key: 'all', label: t('总评'), right: true, cell: (r) => n1(r.overall), sort: (r) => v(r.overall) },
          { key: 'sound', label: t('可靠性'), right: true, cell: (r) => n1(r.soundness), sort: (r) => v(r.soundness) }, { key: 'exc', label: t('新意'), right: true, wide: true, cell: (r) => n1(r.excitement), sort: (r) => v(r.excitement) },
          { key: 'conf', label: t('把握'), right: true, wide: true, cell: (r) => n1(r.confidence), sort: (r) => v(r.confidence) }, { key: 'n', label: t('质疑'), right: true, cell: (r) => t('{n} 条', { n: asked(r) }), sort: asked },
        ]} phone={(r) => ({ title: who(r), value: t('总评 {0}', { 0: n1(r.overall) }) })} />}
      </> };
  }

  function review(id: string): Page | null {
    const r = D.reviews.find((x) => x.id === id), s = r && D.subs.find((x) => x.id === r.submission_id); if (!r || !s) return null;
    const ps = D.points.filter((p) => p.review_id === r.id).sort((a, b) => a.ord - b.ord);
    return { title: who(r), sub: round(s), back: { label: round(s), href: `${base}/s-${s.id}` },
      actions: s.can_edit && s.source === 'manual' ? <><Button onClick={() => go(rv.review(s, r))}>{t('修改')}</Button><Button onClick={() => go(rv.delReview(r))}>{t('删除')}</Button></> : undefined,
      body: <>
        <Facts rows={[[t('总评'), n1(r.overall)], [t('可靠性'), r.soundness != null && n1(r.soundness)], [t('新意'), r.excitement != null && n1(r.excitement)], [t('把握'), n1(r.confidence)]]} />
        <SectionHead>{t('质疑')}</SectionHead>
        {ps.length === 0 ? <Empty>{s.source === 'manual' ? t('质疑尚未按理据体用归类。') : t('没有归出质疑。')}</Empty>
          : <Facts rows={ps.map((p, i) => [`${i + 1}　${AXIS[p.axis]?.[0] ?? p.axis}`, <>{p.gist}{p.quote && <span className="mt-1 block text-small text-muted-foreground">{p.quote}</span>}</>])} />}
        <Facts className="mt-4" rows={[[t('概述'), r.summary], [t('优点'), r.strengths], [t('不足'), r.weaknesses], [t('意见与建议'), r.comments]]} />
      </> };
  }

  function claim(c: ArrClaim, back: Back): Page {
    const { A, selfSubs } = arrOf(), link = c.can_link && selfSubs.length > 0;
    return { title: t('{0} · {1} 担保', { 0: c.cycle, 1: c.sponsor_name }), sub: ARR_ST[c.status][1], back,
      actions: link || c.can_withdraw ? <>{link && <Button onClick={() => go(A.linkAct(c))}>{c.submission_id ? t('改挂投稿') : t('挂投稿')}</Button>}{c.can_withdraw && <Button onClick={() => go(A.withdrawAct(c))}>{t('撤回')}</Button>}</> : undefined,
      body: <Facts rows={[[t('申请'), `${c.asked_by_name ?? '—'} · ${day(c.asked_at)}`], [t('答复'), c.decided_at && day(c.decided_at)], [t('说明'), c.note], [t('投稿'), c.submission_title]]} /> };
  }

  function level(lv: number, back: Back): Page {
    const o = outOf(lv), live = D.achs.filter((a) => a.status !== 'withdrawn'), check = o?.status === 'pending' && o.can_check;
    const next = active && unit.mine && (!o || o.status === 'rejected') && (lv === 1 || D.outs.some((x) => x.level === 1 && x.status !== 'rejected'));
    const submit: Act = { title: t('提交成果：{0}', { 0: LEVEL[lv] }), submitLabel: t('提交'),
      hint: t('{0}。只认外部可验收的成果：填写可公开访问的链接，由助理核对是否属实，不评价好坏。{1}', { 0: LEVEL_HINT[lv], 1: o?.status === 'rejected' ? t('上次被退回：{0}', { 0: o.check_note ?? '' }) : '' }),
      fields: [{ name: 'link', label: lv === 1 ? t('arXiv 或公开投稿页的链接') : t('链接'), value: o?.status === 'rejected' ? o.link : '' },
        ...(lv === 4 ? [{ name: 'venue', label: t('录用的去向（会议或期刊）'), value: o?.venue ?? '' } as Field] : []),
        { name: 'note', label: t('说明（选填）'), required: false, value: o?.note ?? '' },
        ...(live.length > 0 ? [{ name: 'ach', label: t('对应的论文（选填，挂到具体成果）'), required: false, value: '',
          options: [['', t('（不挂具体论文）')], ...live.map((a): [string, string] => [a.id, a.venue ? `${a.title}（${a.venue}）` : a.title])] } as Field] : [])],
      run: (v) => rpc('submit_outcome', { project: unit.id, level: lv, link: v.link, venue: v.venue || null, note: v.note || null, achievement: v.ach || null }) };
    return { title: LEVEL[lv], sub: `${outText(lv)}${o?.status === 'checked' && o.checked_at ? ` · ${day(o.checked_at)}` : ''}`, back,
      actions: next || check ? <>{next && <Button onClick={() => go(submit)}>{t('提交成果')}</Button>}
        {check && <><Button onClick={() => go({ title: t('核对成果：{0}', { 0: LEVEL[lv] }), submitLabel: t('属实'), fields: [], hint: t('请打开链接核对：{link}。只核对是否属实、是否属于本研究单元，不评价好坏。', { link: o.link }), run: () => rpc('check_outcome', { id: o.id, ok: true, note: null }) })}>{t('属实')}</Button>
          <Button onClick={() => go({ title: t('退回成果：{0}', { 0: LEVEL[lv] }), submitLabel: t('退回'), danger: true, fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('check_outcome', { id: o.id, ok: false, note: v.note }) })}>{t('退回')}</Button></>}</> : undefined,
      body: <Facts rows={[[t('认什么'), LEVEL_HINT[lv]], [t('链接'), o && <Out href={o.link}>{o.venue ?? t('查看链接')}</Out>], [t('说明'), o?.note], [t('退回原因'), o?.status === 'rejected' && o.check_note]]} /> };
  }

  function article(a: Article): Page {
    // 最近一轮还没有的结果从这里登；成果由录用、发表生成
    const s: Submission | undefined = a.subs[a.subs.length - 1], has = (ks: string[]) => !!s && a.ms.some((m) => m.submission_id === s.id && ks.includes(m.kind));
    const sent = s && a.ms.find((m) => m.kind === 'submit' && m.submission_id === s.id), can = canMark && !!sent;
    const results = [
      ...(can && !has(['review']) ? [{ label: t('评审结果'), onClick: () => mark('review', s.id) }] : []),
      ...(can && !has(['reject', 'accept', 'withdraw']) ? [{ label: t('被拒'), onClick: () => mark('reject', s.id) }, { label: t('录用'), onClick: () => mark('accept', s.id) }, { label: t('撤稿'), onClick: () => mark('withdraw', s.id) }] : []),
      ...(canMark && a.achs.some((x) => x.status === 'accepted') ? [{ label: t('发表'), onClick: () => mark('publish') }] : []),
    ];
    const venues = [...new Set(a.subs.map((x) => x.venue))].map((v) => a.subs.filter((x) => x.venue === v)), pts = (x: Submission) => D.points.filter((p) => p.submission_id === x.id);
    const mean = (x: Submission) => (x.mean_overall == null ? t('未出分') : `${n1(x.mean_overall)} / ${Number(x.scale)}`);
    return { title: a.title, sub: [a.state, a.venue, a.rel === 'prior' && t('前作')].filter(Boolean).join(' · '), back: listBack,
      actions: canMark ? <><MenuButton label={t('登记结果')} acts={results} />{!ended && <Button onClick={() => go(rv.sub())}>{t('登记另一轮')}</Button>}
        {can && a.rel === 'self' && !ended && <Button href={`#/parallel-report/from/${sent!.id}`}>{t('报备平行投稿')}</Button>}
        {can && a.rel === 'self' && unit.aldine_main && !has(['reject', 'withdraw']) && <AcceptedFromAldine submission={s.id} aldine={unit.aldine_main} onDone={reload} />}</> : undefined,
      body: <>
        {a.subs.length > 0 && <>
          <SectionHead note={t('仅中心成员可见，不得外传')}>{t('各轮投稿')}</SectionHead>
          <DataTable label={t('各轮投稿')} rows={[...a.subs].reverse()} id={(x) => x.id} href={(x) => `${base}/s-${x.id}`} cols={[
            { key: 'round', label: t('轮次'), main: true, cell: round, sort: (x) => x.cycle }, { key: 'st', label: t('状态'), cell: (x) => SUB_STATUS[x.status] ?? x.status, sort: (x) => x.status },
            ...AXES.map((k) => ({ key: k, label: AXIS[k][0], right: true, wide: true, cell: (x: Submission) => (pts(x).length ? pts(x).filter((p) => p.axis === k).length : '—') })),
            { key: 'mean', label: t('均分'), right: true, cell: mean, sort: (x) => (x.mean_overall == null ? null : Number(x.mean_overall)) },
            { key: 'ac', label: t('AC 总评'), right: true, cell: (x) => n1(x.ac_overall), sort: (x) => (x.ac_overall == null ? null : Number(x.ac_overall)) },
          ]} phone={(x) => ({ title: round(x), sub: SUB_STATUS[x.status] ?? x.status, value: x.mean_overall == null ? t('未出分') : `${n1(x.mean_overall)}${x.ac_overall != null ? ` / AC ${n1(x.ac_overall)}` : ''}` })} />
          {a.subs.some((x) => pts(x).length > 0) && <p className="mt-2 px-1 text-small text-muted-foreground">{t('质疑按理据体用归类。')}{AXES.map((k) => `${AXIS[k][0]}：${AXIS[k][1]}`).join('　')}</p>}
          {venues.map((v) => <Rounds key={v[0].venue} subs={v} reviews={D.reviews} points={D.points} threads={D.threads.filter((x) => x.relation === a.rel)} />)}
        </>}
        {a.achs.map((x) => { const posts = D.posts.filter((p) => p.achievement_id === x.id), promos = D.promos.filter((p) => p.achievement_id === x.id).sort((m, n) => n.seq - m.seq), href = linkOf(x);
          return <div key={x.id}>
            <SectionHead id={`sec-ach-${x.id}`} actions={x.can_post || x.can_edit ? <>{x.can_post && <><Button href={`#/paper-post/from/${x.id}`}>{t('发起论文支持')}</Button><Button href={`#/promotion/from/${x.id}`}>{t('发起组内宣传')}</Button></>}{x.can_edit && <Button onClick={() => go(achievementAct(x, unit, D.members))}>{t('修改成果')}</Button>}</> : undefined}>{t('成果')}</SectionHead>
            <Facts rows={[[t('题目'), x.title !== a.title && x.title], [t('状态'), x.status === 'withdrawn' ? `${t('录用点已撤销，成果和对应的成果等级标为已撤回；论文支持、组内宣传的记录保留。')}${x.withdrawn_note ?? ''}` : x.status === 'published' ? t('已发表') : t('已录用')],
              [t('去向'), [x.venue, x.year].filter(Boolean).join(' · ')], [t('日期'), [x.accept_on && t('录用 {0}', { 0: day(x.accept_on) }), x.publish_on && t('发表 {0}', { 0: day(x.publish_on) })].filter(Boolean).join('，')],
              [t('作者'), [x.author_names, x.other_authors].filter(Boolean).join('、') || t('未填')], [t('链接'), href && <Out href={href}>{x.doi ? `DOI ${x.doi}` : t('论文链接')}</Out>],
              [t('录用稿'), x.final_aldine_project && t('Aldine {0} · 版本 {1}{2}', { 0: x.final_aldine_project, 1: (x.final_commit ?? '').slice(0, 7), 2: x.final_at ? ` · ${day(x.final_at)}` : '' })],
              [t('论文支持'), posts.length > 0 && posts.map((p) => <span key={p.id} className="block"><Out href={`#/paper-post/${p.seq}`}>{t('第 {seq} 号', { seq: p.seq })} {p.status_label}</Out></span>)],
              [t('组内宣传'), promos.length > 0 && promos.map((p) => <span key={p.id} className="block"><Out href="#/promotion">{t('第 {seq} 号', { seq: p.seq })} {p.status_label}{p.channels_label ? t('（{0}）', { 0: p.channels_label }) : ''}</Out></span>)]]} />
          </div>; })}
        {a.ms.length > 0 && <><SectionHead>{t('里程碑')}</SectionHead>{timeline(a.ms)}</>}
        {a.rel === 'self' && levels()}
      </> };
  }
}
