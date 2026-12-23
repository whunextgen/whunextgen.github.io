// 研究单元「里程碑」一段（12-23 重做）：时间线、成果、投稿与评审、ARR 担保，一行一项，点进去看明细再办。
// 数据、权限、表单和接口调用与旧组件共用（milestones.tsx、review.tsx、arr.tsx），只改摆法。
import { useState, type ReactNode } from 'react';
import { useViews, type Achievement, type Me, type Milestone, type MilestoneKind, type Project, type ProjectMember, type ReviewPoint, type ReviewThread, type Submission, type SubmissionReview } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { AcceptedFromAldine, KIND, achievementAct, cycleText, kindText, linkOf, milestoneAct, milestoneDelAct, periodText, sortDesc, type PaperPostRow, type PromoRow, type Report, type Snap } from '../../milestones';
import { AXES, AXIS, SUB_STATUS, Trend, reviewActs } from '../../review';
import { ARR_ST, arrActs, type ArrClaim, type ArrCycle, type ArrSponsor } from '../../arr';
import { Legacy } from '@/components/legacy';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { DetailSheet, NavRow, type SheetAct } from '../list';
import type { Act } from './parts';

const n1 = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
const round = (s: Submission) => `${s.venue} ${s.cycle.slice(0, 7)}`;
const who = (r: SubmissionReview) => r.reviewer.replace(/^Reviewer_/, t('审稿人 '));
const keep = (s: Submission) => [s.keep_reviewers == null ? '' : s.keep_reviewers ? t('申请沿用原审稿人') : t('申请更换审稿人'), s.keep_ac == null ? '' : s.keep_ac ? t('申请沿用原 AC') : t('申请更换 AC')].filter(Boolean).join('，');
type Tap = { k: 'mark' | 'arr' } | { k: 'ms' | 'ach' | 'sub' | 'review' | 'claim'; id: string } | { k: 'line'; rel: 'self' | 'prior'; venue: string };

// 同一会议各轮的走势、理据体用的分布、跨轮追踪的质疑
function LineReview({ subs, reviews, points, threads }: { subs: Submission[]; reviews: SubmissionReview[]; points: ReviewPoint[]; threads: ReviewThread[] }) {
  const judged = subs.filter((s) => reviews.some((r) => r.submission_id === s.id)), of = (s: Submission) => points.filter((p) => p.submission_id === s.id);
  const tracked = threads.filter((x) => points.some((p) => p.thread_id === x.id && subs.some((s) => s.id === p.submission_id))).sort((a, b) => a.ord - b.ord);
  return <>
    <Group><div className="p-3"><Legacy><Trend rounds={subs} reviews={reviews} scale={Number(subs[0].scale) || 5} /></Legacy><p className="text-small text-muted-foreground">{t('圆点是各位审稿人的总评，连线是均分，方块是 AC 总评。分数只在同一会议内比较。')}</p></div></Group>
    {subs.some((s) => of(s).length > 0) && <><GroupHead>{t('各轮质疑分布')}</GroupHead>
      <Group>{subs.map((s) => <NavRow key={s.id} title={s.cycle.slice(0, 7)} sub={AXES.map((a) => `${AXIS[a][0]} ${of(s).filter((p) => p.axis === a).length}`).join('　')} value={`${n1(s.mean_overall)} / AC ${n1(s.ac_overall)}`} />)}</Group>
      <p className="px-1 text-small text-muted-foreground">{AXES.map((a) => `${AXIS[a][0]}：${AXIS[a][1]}`).join('　')}</p></>}
    {tracked.length > 0 && <><GroupHead right={judged.length > 1 ? t('最新一轮没有人再提的，记为已回应') : undefined}>{t('跨轮追踪的质疑')}</GroupHead>
      <Group>{tracked.map((x) => { const hit = judged.map((s) => of(s).some((p) => p.thread_id === x.id));
        return <NavRow key={x.id} title={x.label} sub={t('{0} · 提出于 {1}', { 0: AXIS[x.axis]?.[0] ?? x.axis, 1: judged.filter((_, i) => hit[i]).map((s) => s.cycle.slice(0, 7)).join('、') })} value={judged.length > 1 ? hit[hit.length - 1] ? t('本轮仍被提出') : t('已回应') : ''} />; })}</Group></>}
  </>;
}

type Views = {
  ms: Milestone[]; achs: Achievement[]; reps: Report[]; posts: PaperPostRow[]; promos: PromoRow[]; members: ProjectMember[];
  subs: Submission[]; reviews: SubmissionReview[]; points: ReviewPoint[]; threads: ReviewThread[]; cycles: ArrCycle[]; sponsors: ArrSponsor[]; claims: ArrClaim[];
};
export function OutcomeSeg({ me, unit, snaps, arr, setAct }: { me: Me; unit: Project; snaps: Snap[]; arr: boolean; setAct: (a: Act) => void }) {
  const f = { project_id: unit.id };
  const { data, error, reload } = useViews<Views>({
    ms: ['milestone', f], achs: ['achievement', f], reps: ['parallel_report', { unit_id: unit.id }], posts: ['paper_post'], promos: ['promotion_of_achievement'], members: ['project_member', f],
    subs: ['submission', f], reviews: ['submission_review', f], points: ['review_point', f], threads: ['review_thread', f], cycles: ['arr_cycle'], sponsors: ['arr_sponsor'], claims: ['arr_claim'],
  }, unit.id);
  const [tap, setTap] = useState<Tap | null>(null);
  if (!data) return <Loading error={error} />;
  const go = (a: Omit<Act, 'submitLabel'> & { submitLabel?: string; label?: string }) => setAct({ title: a.title, hint: a.hint, fields: a.fields, danger: a.danger, submitLabel: a.submitLabel ?? a.label, run: (v) => a.run(v).then((x) => { reload(); return x; }) });

  // ---------- 时间线、成果 ----------
  const ended = unit.unit_status === 'ended', canMark = me.role === 'director' || !!unit.mine || !!unit.member;
  const ms = [...data.ms].sort(sortDesc);
  const achs = [...data.achs].sort((a, b) => (b.publish_on ?? b.accept_on ?? b.created_at).localeCompare(a.publish_on ?? a.accept_on ?? a.created_at));
  const hasSub = ms.some((m) => m.kind === 'submit' && m.submission_id);
  const kinds: MilestoneKind[] = ended ? ['review', 'reject', 'withdraw', 'accept', 'publish'] : ['submit', 'review', 'reject', 'accept', 'publish', 'withdraw', 'kickoff', 'draft'];
  const needSub = (k: MilestoneKind) => ['review', 'reject', 'withdraw'].includes(k) && !hasSub;
  const mark = (kind: MilestoneKind, sub?: string, cur?: Milestone) => go(milestoneAct({ unit, kind, cur, sub, subs: data.ms, snaps, achievements: data.achs }));
  const achState = (a: Achievement) => a.status === 'withdrawn' ? t('录用已撤销') : a.status === 'published' ? t('已发表') : t('已录用');

  // ---------- 投稿与评审：本稿在前、前作在后，同一类里按会议分开 ----------
  const acts = reviewActs(unit.id);
  const lines = (['self', 'prior'] as const).flatMap((rel) => { const of = data.subs.filter((s) => s.relation === rel);
    return [...new Set(of.map((s) => s.venue))].sort().map((venue) => ({ rel, venue, subs: of.filter((s) => s.venue === venue).sort((a, b) => a.cycle.localeCompare(b.cycle)) })); });
  const reviewsOf = (s: Submission) => data.reviews.filter((r) => r.submission_id === s.id).sort((a, b) => a.reviewer.localeCompare(b.reviewer));

  // ---------- ARR 担保 ----------
  const cur = data.cycles.find((c) => c.current), selfSubs = data.subs.filter((x) => x.relation === 'self');
  const claims = data.claims.filter((c) => c.project_id === unit.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  const open = data.sponsors.filter((s) => s.qualified && s.user_active && s.remaining > 0);
  const A = arrActs(me, unit, cur, open, selfSubs);
  const askable = !!unit.mine && !!cur && !claims.some((c) => c.current && (c.status === 'pending' || c.status === 'agreed'));

  const sheet = (): { title: ReactNode; facts: [string, ReactNode][]; acts: SheetAct[]; body?: ReactNode } | null => {
    if (!tap) return null;
    if (tap.k === 'mark') return { title: t('打点'), facts: [
      [t('说明'), t('投稿、评审结果、被拒、录用、发表都可以重复打点。投稿点就是登记一轮投稿，两边是同一份数据。')],
      [t('先登投稿'), !hasSub && t('评审结果、被拒、撤稿要挂在一轮投稿上，登了投稿才能打。')], [t('已结束'), ended && t('可以补登评审结果、录用、发表，不再登新投稿。')],
    ], acts: kinds.filter((k) => !needSub(k)).map((k) => ({ label: KIND[k], onClick: () => mark(k) })) };
    if (tap.k === 'ms') { const m = data.ms.find((x) => x.id === tap.id); if (!m) return null;
      const same = (ks: string[]) => ms.some((x) => x.submission_id === m.submission_id && ks.includes(x.kind)), a = m.achievement_id ? data.achs.find((x) => x.id === m.achievement_id) : undefined;
      const reps = m.kind === 'submit' ? data.reps.filter((r) => r.milestone_id === m.id) : [], live = m.kind === 'submit' && canMark && !!m.submission_id;
      return { title: kindText(m), facts: [
        [t('日期'), [m.on_date ? day(m.on_date) : t('日期未登'), periodText(m)].filter(Boolean).join(' · ')], [t('去向'), cycleText(m)], [t('稿件'), m.submission_title && `${m.submission_title}${m.relation === 'prior' ? t('（前作）') : ''}`],
        [t('这一轮'), m.kind === 'submit' && m.submission_status && (SUB_STATUS[m.submission_status] ?? m.submission_status)], [t('备注'), m.note],
        [t('阶段稿'), m.snapshot_id && <a className="text-brand hover:underline" href={`#/snapshot/${m.snapshot_id}`}>{t('第 {seq} 次阶段稿', { seq: m.snapshot_seq ?? 0 })}</a>], [t('成果'), a?.title],
        [t('平行投稿'), reps.length > 0 && reps.map((r) => t('第 {0} 号，{1}，{2}', { 0: r.seq, 1: r.partner, 2: r.status_label })).join('\n')],
        [t('登记'), m.source === 'backfill' ? t('由投稿登记回填') : m.source === 'auto' ? t('随投稿登记生成') : m.created_by_name ?? '—'],
      ], acts: [
        ...(live && !same(['review']) ? [{ label: t('登评审结果'), onClick: () => mark('review', m.submission_id!) }] : []),
        ...(live && !same(['reject', 'accept', 'withdraw']) ? [{ label: t('登被拒'), onClick: () => mark('reject', m.submission_id!) }, { label: t('登录用'), onClick: () => mark('accept', m.submission_id!) }] : []),
        ...(live && m.relation === 'self' && !ended ? [{ label: t('报备平行投稿'), href: `#/parallel-report/from/${m.id}` }] : []),
        ...(reps.length > 0 ? [{ label: t('看平行投稿报备'), href: '#/parallel-report' }] : []),
        ...(m.can_edit ? [{ label: t('修改'), onClick: () => mark(m.kind, undefined, m) }] : []), ...(m.can_edit && !(m.kind === 'submit' && m.submission_id) ? [{ label: t('删除'), onClick: () => go(milestoneDelAct(m)) }] : []),
      ], body: live && m.relation === 'self' && unit.aldine_main && !same(['reject', 'withdraw']) ? <Legacy><AcceptedFromAldine submission={m.submission_id!} aldine={unit.aldine_main} onDone={() => { reload(); setTap(null); }} /></Legacy> : undefined }; }
    if (tap.k === 'ach') { const a = data.achs.find((x) => x.id === tap.id); if (!a) return null;
      const posts = data.posts.filter((p) => p.achievement_id === a.id), promos = data.promos.filter((p) => p.achievement_id === a.id).sort((x, y) => y.seq - x.seq), href = linkOf(a);
      return { title: a.title, facts: [
        [t('状态'), achState(a)], [t('说明'), a.status === 'withdrawn' && `${t('录用点已撤销，成果和对应的成果等级标为已撤回；论文支持、组内宣传的记录保留。')}${a.withdrawn_note ?? ''}`],
        [t('去向'), [a.venue, a.year].filter(Boolean).join(' · ')], [t('日期'), [a.accept_on && t('录用 {0}', { 0: day(a.accept_on) }), a.publish_on && t('发表 {0}', { 0: day(a.publish_on) })].filter(Boolean).join('，')],
        [t('作者'), [a.author_names, a.other_authors].filter(Boolean).join('、') || t('未填')], [t('链接'), href && <a className="text-brand hover:underline" href={href} target="_blank" rel="noreferrer">{a.doi ? `DOI ${a.doi}` : t('论文链接')}</a>],
        [t('录用稿'), a.final_aldine_project && t('Aldine {0} · 版本 {1}{2}', { 0: a.final_aldine_project, 1: (a.final_commit ?? '').slice(0, 7), 2: a.final_at ? ` · ${day(a.final_at)}` : '' })],
        [t('论文支持'), posts.length > 0 && posts.map((p) => <a key={p.id} className="block text-brand hover:underline" href={`#/paper-post/${p.seq}`}>{t('第 {seq} 号', { seq: p.seq })} {p.status_label}</a>)],
        [t('组内宣传'), promos.length > 0 && promos.map((p) => <a key={p.id} className="block text-brand hover:underline" href="#/promotion">{t('第 {seq} 号', { seq: p.seq })} {p.status_label}{p.channels_label ? t('（{0}）', { 0: p.channels_label }) : ''}</a>)],
      ], acts: [...(a.can_post ? [{ label: t('发起论文支持'), href: `#/paper-post/from/${a.id}` }, { label: t('发起组内宣传'), href: `#/promotion/from/${a.id}` }] : []),
        { label: t('成果等级与铸造'), href: unitHref(unit.id, 'resource') }, ...(a.can_edit ? [{ label: t('修改成果'), onClick: () => go(achievementAct(a, unit, data.members)) }] : [])] }; }
    if (tap.k === 'line') { const l = lines.find((x) => x.rel === tap.rel && x.venue === tap.venue); return l ? { title: t('各轮评分 · {0}', { 0: l.venue }), facts: [], acts: [],
      body: <LineReview subs={l.subs} reviews={data.reviews} points={data.points} threads={data.threads.filter((x) => x.relation === l.rel)} /> } : null; }
    if (tap.k === 'sub') { const s = data.subs.find((x) => x.id === tap.id); if (!s) return null; const rs = reviewsOf(s), own = s.source === 'manual';
      return { title: round(s), facts: [
        [t('状态'), SUB_STATUS[s.status] ?? s.status], [t('稿件'), s.title], [t('编号'), s.number != null && `#${s.number}`], ['OpenReview', s.forum && <a className="text-brand hover:underline" href={`https://openreview.net/forum?id=${encodeURIComponent(s.forum)}`} target="_blank" rel="noreferrer">{t('在 OpenReview 查看')}</a>],
        [t('均分'), `${n1(s.mean_overall)} / ${Number(s.scale)}`], [t('重投时'), keep(s)], [t('AC 总评'), s.ac_overall == null ? t('未出') : n1(s.ac_overall)], [t('AC 概括'), s.ac_gist], [t('AC 意见'), s.ac_text], [t('修改建议'), s.ac_revisions],
      ], body: rs.length > 0 && <Group>{rs.map((r) => <NavRow key={r.id} title={who(r)} value={t('总评 {0}', { 0: n1(r.overall) })} onClick={() => setTap({ k: 'review', id: r.id })} />)}</Group>,
        acts: s.can_edit ? [...(own ? [{ label: t('登记评审'), onClick: () => go(acts.review(s)) }] : []), { label: own ? t('修改这一轮') : t('更新状态和 AC 意见'), onClick: () => go(acts.sub(s)) }, ...(own ? [{ label: t('删除这一轮'), onClick: () => go(acts.delSub(s)) }] : [])] : [] }; }
    if (tap.k === 'review') { const r = data.reviews.find((x) => x.id === tap.id), s = r && data.subs.find((x) => x.id === r.submission_id); if (!r || !s) return null;
      const ps = data.points.filter((p) => p.review_id === r.id).sort((a, b) => a.ord - b.ord);
      return { title: `${round(s)} · ${who(r)}`, facts: [
        [t('总评'), n1(r.overall)], [t('可靠性'), r.soundness != null && n1(r.soundness)], [t('新意'), r.excitement != null && n1(r.excitement)], [t('把握'), n1(r.confidence)],
        [t('质疑'), ps.length > 0 ? ps.map((p) => <span key={p.id} className="mb-2 block">{AXIS[p.axis]?.[0] ?? p.axis}：{p.gist}{p.quote && <span className="block text-small text-muted-foreground">{p.quote}</span>}</span>) : s.source === 'manual' ? t('质疑尚未按理据体用归类。') : t('没有归出质疑。')],
        [t('概述'), r.summary], [t('优点'), r.strengths], [t('不足'), r.weaknesses], [t('意见与建议'), r.comments],
      ], acts: s.can_edit && s.source === 'manual' ? [{ label: t('修改'), onClick: () => go(acts.review(s, r)) }, { label: t('删除'), onClick: () => go(acts.delReview(r)) }] : [] }; }
    if (tap.k === 'claim') { const c = claims.find((x) => x.id === tap.id); return c ? { title: t('{0} · {1} 担保', { 0: c.cycle, 1: c.sponsor_name }), facts: [
      [t('状态'), ARR_ST[c.status][1]], [t('申请'), `${c.asked_by_name ?? '—'} · ${day(c.asked_at)}`], [t('答复'), c.decided_at && day(c.decided_at)], [t('说明'), c.note], [t('投稿'), c.submission_title],
    ], acts: [...(c.can_answer ? [{ label: t('同意'), onClick: () => go(A.answerAct(c, true)) }, { label: t('不同意'), onClick: () => go(A.answerAct(c, false)) }] : []),
      ...(c.can_link && selfSubs.length > 0 ? [{ label: c.submission_id ? t('改挂投稿') : t('挂投稿'), onClick: () => go(A.linkAct(c)) }] : []), ...(c.can_withdraw ? [{ label: t('撤回'), onClick: () => go(A.withdrawAct(c)) }] : [])] } : null; }
    return null;
  };
  const s = sheet();

  return <div>
    <section id="sec-milestones" className="scroll-mt-28">
      <GroupHead right={ms.length ? t('{n} 个点', { n: ms.length }) : undefined}>{t('迭代时间线')}</GroupHead>
      <Group>
        {canMark && <NavRow title={t('打点')} sub={ended ? t('补登评审结果、录用、发表') : t('投稿、评审结果、录用、发表')} onClick={() => setTap({ k: 'mark' })} />}
        {ms.length === 0 && <GroupNone>{t('还没有里程碑。')}</GroupNone>}
        {ms.map((m) => <NavRow key={m.id} title={kindText(m)} sub={[cycleText(m), m.submission_title, m.relation === 'prior' && t('前作')].filter(Boolean).join(' · ') || m.note || undefined} value={m.on_date ? day(m.on_date) : t('日期未登')} onClick={() => setTap({ k: 'ms', id: m.id })} />)}
      </Group>
    </section>
    <section id="sec-achievements" className="scroll-mt-28">
      <GroupHead right={t('一篇一条')}>{t('成果')}</GroupHead>
      <Group>{achs.length === 0 ? <GroupNone>{t('还没有成果。登「录用」或「发表」点后自动生成。')}</GroupNone>
        : achs.map((a) => <div key={a.id} id={`sec-ach-${a.id}`} className="scroll-mt-28 border-b border-[var(--zz-sep)] last:border-b-0"><NavRow title={a.title} sub={[a.venue, a.year].filter(Boolean).join(' · ') || undefined} value={achState(a)} onClick={() => setTap({ k: 'ach', id: a.id })} /></div>)}</Group>
    </section>
    <section id="sec-reviews" className="scroll-mt-28">
      <GroupHead right={t('仅中心成员可见，不得外传')}>{t('投稿与评审')}</GroupHead>
      {(canMark || data.subs.length === 0) && <Group>{canMark ? <NavRow title={t('登记投稿')} sub={t('重投、改投或补登更早的轮次')} onClick={() => go(acts.sub())} /> : <GroupNone>{t('这个研究单元还没有登记投稿。')}</GroupNone>}</Group>}
      {lines.map((l) => <div key={l.rel + l.venue}>
        <GroupHead right={t('满分 {0}', { 0: Number(l.subs[0].scale) || 5 })}>{l.rel === 'prior' ? t('{0}（前作）', { 0: l.venue }) : l.venue}</GroupHead>
        <Group>
          {[...l.subs].reverse().map((x) => <NavRow key={x.id} title={x.cycle.slice(0, 7)} sub={[SUB_STATUS[x.status] ?? x.status, x.title].join(' · ')} value={x.mean_overall == null ? t('未出分') : `${n1(x.mean_overall)}${x.ac_overall != null ? ` / AC ${n1(x.ac_overall)}` : ''}`} onClick={() => setTap({ k: 'sub', id: x.id })} />)}
          <NavRow title={t('各轮评分和质疑')} onClick={() => setTap({ k: 'line', rel: l.rel, venue: l.venue })} />
        </Group>
      </div>)}
    </section>
    {arr && (cur || claims.length > 0) && <section id="sec-arr" className="scroll-mt-28">
      <GroupHead right={cur ? t('本轮：{name}', { name: cur.name }) : t('尚未开启轮次')}>{t('ARR 担保')}</GroupHead>
      <Group>
        {askable && <NavRow title={t('申请担保')} sub={open.length > 0 ? t('投 ARR 前请一位有余量的担保人，不投的不必办') : t('本轮暂无有余量的担保人，请联系人事岗。')} onClick={open.length > 0 ? () => go(A.askAct) : undefined} />}
        {claims.map((c) => <NavRow key={c.id} title={c.sponsor_name} sub={c.cycle} value={ARR_ST[c.status][1]} onClick={() => setTap({ k: 'claim', id: c.id })} />)}
        {!askable && claims.length === 0 && <GroupNone>{t('本研究单元尚未申请担保。')}</GroupNone>}
      </Group>
    </section>}
    {s && <DetailSheet key={JSON.stringify(tap)} title={s.title} facts={s.facts} acts={s.acts} onClose={() => setTap(null)}>{s.body}</DetailSheet>}
  </div>;
}
