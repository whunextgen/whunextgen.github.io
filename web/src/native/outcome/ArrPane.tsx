// 投稿申请和投稿池（0770、0789）。一个会的一轮是一个投稿池，几个池子可以同时开着；研究单元只申请，只看得到自己的；中心负责人决定，审稿的人，ARR 是通过以后由中心分配的担保人，ICML 是申请人自己从作者里填的互审人。
// 四步（0771）：允许投稿、定审稿的人、OpenReview 取号、投前检查，有的会不全用（steps.flow）。走到第几步由数据库算，申请人、投稿池、申请页显示的是同一句（stepLine）。
// 地址：/outcome/arr 开着的和以前的投稿池，看不到全部的人先列自己的申请和分配给自己的；/outcome/arr/p/<编号> 一个投稿池；/outcome/arr/<编号> 一份申请。
// 谁看得到、能不能办都由数据库判断（arr_registration、can_*），问题也由数据库算（issues，说到别人稿子的只给看全部的人）
import { useEffect, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { rpc, useViews, type Me, type Project, type Submission } from '../../api';
import { day } from '../../base';
import { lang, t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { go } from '../../bridge';
import { unitHref } from '../../unitBasics';
import { ARR_ST, type ArrClaim, type ArrCycle, type ArrSponsor, type PoolItem } from '../../arr';
import { PoolForm, type PoolCap } from './PoolForm';
import { freePools, liveIn, nextOf, type UnitAct } from './applyCore';
import { StepButton, StepHost, type StepOpen } from './Apply';
import { ApplyForm, CheckForm, numberAct, poolRuleRows, reviewerAct, NEXT_NAME, regSteps } from './ArrForm';
import { type ArrReg, type Issue, type Person, type Prev, ST, STATE, arrDue, at, authorText, isAuthor, issueText, needReviewer, reviewerText, num, opened, poolAt, poolDates, resubText, revName, rule, scoreOf, shortDates, stateOf, stepLine, stepName, stepSub, trackName, where, ym } from './arrText';
import { BlockedButtons, blocked, type Remind, remindAct, reminded, useReminds } from './Remind';
import { useEntry } from '../entry';
import { type Act, ActHost, Button, type Col, DataTable, Empty, Facts, type Field, FieldInput, Group, GroupRow, ListRow, Loading, MenuButton, Note, type PageInfo, PageScope, PaneHead, SectionHead, Segmented, Stats, StepStrip } from '../kit';

// 不能通过的和要核对的：申请人看到自己稿子的问题，看全部的人还看到名额
function Issues({ r, m }: { r: ArrReg; m?: Remind }) {
  const hard = r.issues.filter((x) => x.block), soft = r.issues.filter((x) => !x.block && (r.status === 'pending' || !x.code.endsWith('_tight')));
  if (!hard.length && !soft.length) return null;
  const list = (xs: Issue[]) => <ul className="list-disc space-y-1 pl-4">{xs.map((x, i) => <li key={i}>{issueText(x)}</li>)}</ul>;
  return <div className="mb-4 space-y-2">{hard.length > 0 && <Note title={t('现在不能通过')}>{list(hard)}{(m?.at || m?.no) && <p className="mt-2 text-small">{[reminded(m), m.no].filter(Boolean).join(t('；'))}</p>}</Note>}{soft.length > 0 && <Note title={t('请核对')}>{list(soft)}</Note>}</div>;
}

// 名额：先看这个。每位要盯的作者三个数
function CapStats({ caps: on, cur }: { caps: PoolCap[]; cur?: ArrCycle }) {
  // 只有一位时三个大数；几位时一人一行，不把申请挤到下面去
  if (on.length > 1) return <div className="mb-3"><Facts rows={on.map((c): [string, ReactNode] => [c.name, <>{t('已通过 {0} / {1} 篇，待决定 {2} 篇，还能通过 {3} 篇', { 0: c.approved, 1: c.cap, 2: c.pending, 3: c.remaining })}{c.pending > c.remaining && <span className="block text-small text-muted-foreground">{t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining })}</span>}</>])} /></div>;
  return <>{on.map((c) => <div key={c.id} className="mb-3"><Stats items={[
    { label: t('{0} 已通过', { 0: c.name }), value: t('{0} / {1} 篇', { 0: c.approved, 1: c.cap }), sub: cur?.title },
    { label: t('待决定'), value: t('{0} 篇', { 0: c.pending }), sub: c.pending > c.remaining ? t('比剩下的名额多 {0} 篇，要排先后', { 0: c.pending - c.remaining }) : undefined },
    { label: t('还能通过'), value: t('{0} 篇', { 0: c.remaining }) }]} /></div>)}</>;
}

// ---------- 决定：通过、建议换会、退回。投稿池、申请页和「决定」页共用 ----------
// 去哪里：开着的投稿池选一个，申请连着转过去；没有这个会的，写会名，只留建议
function MoveTo({ id, value, set }: { id: string; value: string; set: (v: string) => void }) {
  const { data } = useViews<{ cycles: ArrCycle[]; regs: ArrReg[] }>({ cycles: ['arr_cycle'], regs: ['arr_registration'] });
  const own = data?.regs.find((r) => r.id === id)?.cycle, pools = (data?.cycles ?? []).filter((c) => opened(c) && c.name !== own), other = !pools.length || value.startsWith('v:');
  return <>{pools.length > 0 && <FieldInput f={{ name: 'to', label: t('转到哪个投稿池'), options: [...pools.map((c): [string, string] => [`p:${c.name}`, c.title]), ['v:', t('别的会，只写建议')]] }} value={other ? 'v:' : value} set={set} />}
    {other && <FieldInput f={{ name: 'venue', label: t('建议投哪个会') }} value={value.slice(2)} set={(x) => set(`v:${x}`)} />}</>;
}
export const arrMoveAct = (id: string, title: string): Act => ({ title: t('换会：{0}', { 0: title }), submitLabel: t('换会'), hint: t('退出这一轮的名额。转到开着的投稿池，题目、作者和研究单元一起带过去，成为一份待决定的新申请；那边另问的几项由申请人补齐。申请人看得到理由。'),
  fields: [{ name: 'to', label: '', render: (value, set) => <MoveTo id={id} value={value} set={set} /> }, { name: 'note', label: t('理由'), type: 'area' }],
  run: (v) => { const pool = v.to.startsWith('p:') ? v.to.slice(2) : null, venue = v.to.startsWith('v:') ? v.to.slice(2).trim() : ''; if (!pool && !venue) return Promise.reject(new Error(t('请写明转到哪个会'))); return rpc('decide_arr', { id, verdict: 'move', venue: venue || null, note: v.note, pool }); } });
const transferAct = (r: ArrReg, pool: string, title: string): Act => ({ title: t('转到 {0}：{1}', { 0: title, 1: r.title }), submitLabel: t('转过去'), hint: t('题目、作者、联系人和研究单元带过去，成为一份待决定的新申请，方向和作者的审稿资格一类由申请人补齐。原来的申请留着。'), fields: [], run: () => rpc('transfer_arr', { id: r.id, pool }) });
const passAct = (r: ArrReg): Act => ({ title: t('通过：{0}', { 0: r.title }), submitLabel: t('通过'), hint: <>{t('通过即占用作者这一轮的名额。')}{r.authors.some((a) => a.eligible != null) && <span className="block">{t('同时确认审稿资格：{0}', { 0: r.authors.map((a) => t(a.eligible ? '{0} 有' : '{0} 没有', { 0: a.name })).join(t('、')) })}</span>}{needReviewer(r) && <span className="block">{r.reviewer ? t('互审人：{0}', { 0: reviewerText(r) ?? '' }) : t('互审人还没填。通过以后由申请人填，填了才能登记投稿编号。')}</span>}</>, fields: [], run: () => rpc('decide_arr', { id: r.id, verdict: 'approve', venue: null, note: null }) });
const backAct = (r: ArrReg): Act => ({ title: t('退回：{0}', { 0: r.title }), submitLabel: t('退回'), hint: t('退回补信息，申请人改好后再送来。'), fields: [{ name: 'note', label: t('要补什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr', { id: r.id, verdict: 'return', venue: null, note: v.note }) });

const dropAct = (r: ArrReg): Act => ({ title: t('撤回分配：{0}', { 0: r.sponsor_name ?? '' }), submitLabel: t('撤回分配'), hint: t('撤回后 {0} 的名额退回，这篇要另派担保人。稿子已经投出的，担保在 ARR 那边已经用掉，不要撤回。', { 0: r.sponsor_name ?? '' }), fields: [], run: () => rpc('withdraw_arr', { id: r.claim_id }) });
// 分配担保人：分配即生效。选有余量的人；中心以外的投稿可以写系统外的人
function assignAct(r: ArrReg, sponsors: ArrSponsor[], cur: ArrCycle): Act {
  const open = sponsors.filter((s) => s.qualified && s.user_active && ((s.remaining ?? 0) > 0 || s.user_id === r.earlier?.user_id));
  const opts = open.map((s): [string, string] => [s.user_id, [t('{user_name} · 余 {remaining} 个', { user_name: s.user_name, remaining: s.remaining ?? 0 }), s.tracks && t('限 {0}', { 0: s.tracks })].filter(Boolean).join(' · ')]);
  return { title: t('分配担保人：{0}', { 0: r.title }), submitLabel: t('分配'),
    hint: <>{t('分配即生效。方向是 {0}。一个人一轮最多担保 2 篇；有限定方向的，只能担保对应方向的投稿。', { 0: r.track ?? '' })}{cur.form_due && <span className="block">{t('担保人要在北京时间 {0} 前到 OpenReview 填好担保表。', { 0: bjAt(cur.form_due) })}</span>}
      {r.earlier && <span className="block">{t('研究单元以前自己请过 {0}，选同一人不另占名额，换人则原来的退掉。', { 0: r.earlier.name })}</span>}{!opts.length && <span className="block">{t('现在没有还有余量的担保人。')}</span>}</>,
    fields: [{ name: 'sponsor', label: r.project_id ? t('担保人') : t('担保人（系统里的）'), options: opts, required: !!r.project_id, value: open.some((s) => s.user_id === r.earlier?.user_id) ? r.earlier!.user_id : '' }, ...(r.project_id ? [] : [{ name: 'name', label: t('或者写系统外的担保人'), required: false } as Field])],
    run: (v) => { if (!v.sponsor && !v.name) return Promise.reject(new Error(t('请选择担保人'))); if (v.sponsor && v.name) return Promise.reject(new Error(t('系统里的和系统外的只填一个'))); return rpc('assign_arr', { registration: r.id, sponsor: v.sponsor || null, sponsor_name: v.sponsor ? null : v.name }); } };
}
// 担保人本人：做不了的写明原因，名额退回
const declineAct = (c: ArrClaim): Act => ({ title: isAuthor(c.reviewer_mode) ? t('不能互审：{0}', { 0: c.title ?? c.unit_name }) : t('不能担保：{0}', { 0: c.title ?? c.unit_name }), submitLabel: t('提交'), hint: isAuthor(c.reviewer_mode) ? t('写明原因，由申请人另填一位。') : t('写明原因，名额退回，由中心负责人另派。稿子已经投出的，担保在 ARR 那边已经用掉，不要退。'),
  fields: [{ name: 'note', label: t('原因'), type: 'area' }], run: (v) => rpc('decline_arr', { id: c.id, note: v.note }) });
const claimState = (c: ArrClaim) => (isAuthor(c.reviewer_mode) ? { ...ARR_ST, agreed: ['pri', t('互审中')], declined: ['bad', t('不能互审')] } : ARR_ST)[c.status][1];
const claimFacts = (c: ArrClaim) => [[trackName(c.pool_title), c.track], [t('投稿编号'), c.number != null && String(c.number)], [t('状态'), claimState(c)], [t('填表时限'), c.status === 'agreed' && c.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表，过时不填，这篇稿子要抽签决定审不审。', { 0: bjAt(c.form_due) })], [t('说明'), c.note]] as [string, ReactNode][];

// ---------- 第 3、4 步：OpenReview 取号，投前检查 ----------
const checkPass = (r: ArrReg, items: PoolItem[]): Act => ({ title: t('投前检查通过：{0}', { 0: r.title }), submitLabel: t('检查通过'), fields: [], run: () => rpc('decide_arr_check', { id: r.id, pass: true, note: null }),
  hint: <>{t('投稿编号 {0}。申请人已经逐项核对：', { 0: r.steps.number ?? '—' })}{items.filter((x) => r.steps.check?.items.includes(x.code)).map((x) => t(x.label)).join(t('、'))}{r.steps.link && <a className="mt-1 block underline" href={r.steps.link} target="_blank" rel="noreferrer">{t('在 OpenReview 上看稿子')}</a>}</> });
const checkBack = (r: ArrReg): Act => ({ title: t('投前检查退回：{0}', { 0: r.title }), submitLabel: t('检查退回'), hint: t('申请人改好以后重新提交检查。'), fields: [{ name: 'note', label: t('要改什么（申请人看得到）'), type: 'area' }], run: (v) => rpc('decide_arr_check', { id: r.id, pass: false, note: v.note }) });
// 申请页上的四步：一步一行，走到哪一步写哪一步的情况，没到的写「—」；编号退回前面的步骤也留着
function StepFacts({ r }: { r: ArrReg }) {
  const s = r.steps, k = s.check, at4 = s.step === 4;
  if (s.step == null) return null;
  const now = (i: number, done: ReactNode) => (s.step! > i || s.state === 'done' ? done : s.step === i ? stateOf(r) : '—');
  const when = (who: string | null, on: string | null) => [who, on && day(on)].filter(Boolean).join(' · ');
  const no = (n: number, name = stepName(n, r.reviewer_mode)) => `${s.flow.indexOf(n) + 1} ${name}`;
  const rows: Record<number, [string, ReactNode]> = { 1: [no(1), now(1, <>{ST.approved}<span className="ml-2 text-small text-muted-foreground">{when(r.decided_by_name, r.decided_at)}</span></>)], 2: [no(2), now(2, r.sponsor_name)],
    3: [no(3, t('取号')), s.number == null ? now(3, '—') : <>{s.link ? <a className="underline" href={s.link} target="_blank" rel="noreferrer">{s.number}</a> : s.number}{s.step < 3 && <span className="ml-2 text-small text-muted-foreground">{t('编号留着，前面办好以后接着用')}</span>}</>],
    4: [no(4), <>{at4 ? STATE[s.state] : '—'}{at4 && k && s.state !== 'changed' && <span className="ml-2 text-small text-muted-foreground">{k.decided_at ? when(k.decided_by, k.decided_at) : t('{0} 提交', { 0: when(k.submitted_by, k.submitted_at) })}</span>}{at4 && k?.note && s.state !== 'changed' && <span className="block">{k.note}</span>}<span className="block text-small text-muted-foreground">{t('查会不会被直接拒稿')}</span></>] };
  return <Facts rows={s.flow.map((n) => rows[n])} />;
}

type Base = { regs: ArrReg[]; caps: PoolCap[]; cycles: ArrCycle[] };
const BASE = { regs: ['arr_registration'], caps: ['arr_pool_cap'], cycles: ['arr_cycle'] } as { regs: [string]; caps: [string]; cycles: [string] };
const byDue = (a: ArrCycle, b: ArrCycle) => (a.deadline ?? '').localeCompare(b.deadline ?? '');

// ---------- 成果 › 投稿池（看全部的人）或投稿申请（其余的人） ----------
export function ArrCycleView({ me }: { me: Me }) {
  const { data, error } = useViews<Base & { claims: ArrClaim[] }>({ ...BASE, claims: ['arr_claim'] });
  const [add, setAdd] = useState(false), director = me.role === 'director';
  useToolbar({ group: <Button kind="quiet" size="sm" href="#/parallel-report">{t('平行投稿报备')}</Button>, primary: director ? <Button main onClick={() => setAdd(true)}>{t('开投稿池')}</Button> : undefined }, [director]);
  if (!data) return <Loading error={error} />;
  const open = data.cycles.filter((c) => !c.over).sort(byDue), past = data.cycles.filter((c) => c.over).sort((a, b) => byDue(b, a));
  const row = (c: ArrCycle) => { const rs = data.regs.filter((r) => r.cycle === c.name), n = rs.filter((r) => r.can_decide && r.status === 'pending').length;
    return <ListRow key={c.name} title={c.title} sub={shortDates(c)} value={!c.can_pool ? undefined : n ? t('待决定 {0} · 共 {1} 篇', { 0: n, 1: rs.length }) : t('共 {0} 篇', { 0: rs.length })} href={`#${poolAt(c.name)}`} />; };
  return <div>
    {data.cycles.some((c) => !c.can_pool) && <Mine data={data} me={me} />}
    <SectionHead note={t('都是北京时间')}>{t('开着的投稿池')}</SectionHead>
    {open.length ? <Group>{open.map(row)}</Group> : <Empty action={director ? <Button onClick={() => setAdd(true)}>{t('开投稿池')}</Button> : undefined}>{t('现在没有开着的投稿池。')}</Empty>}
    {past.length > 0 && <><SectionHead>{t('以前的')}</SectionHead><Group>{past.map(row)}</Group></>}
    {add && <PoolForm onClose={() => setAdd(false)} onDone={(name) => go(poolAt(name))} />}
  </div>;
}

// ---------- 一个投稿池 ----------
export function PoolPage({ me, name }: { me: Me; name: string }) {
  const { data, error, reload } = useViews<Base & { people: Person[]; sponsors: ArrSponsor[]; claims: ArrClaim[]; units: Project[]; prevs: Prev[] }>({ ...BASE, people: ['person_pick'], sponsors: ['arr_sponsor'], claims: ['arr_claim'], units: ['project'], prevs: ['arr_prev'] });
  const [add, setAdd] = useState<Project | true | null>(null), [edit, setEdit] = useState(false), [act, setAct] = useState<Act | null>(null), [page, setPage] = useState<PageInfo | null>(null);
  const c = data?.cycles.find((x) => x.name === name), director = me.role === 'director', mobile = useIsMobile(), may = !!c?.live && !!c.month && (!c.closed || director), outside = may && !!c?.can_outside;
  const back = { label: data?.cycles.some((x) => x.can_pool) ? t('投稿池') : t('投稿申请'), href: '#/outcome/arr' };
  useToolbar({ title: mobile ? page?.title : undefined, back: mobile ? back : undefined, primary: outside ? <Button main onClick={() => setAdd(true)}>{t('登记中心以外的投稿')}</Button> : undefined }, [mobile, page?.title, back.label, outside]);
  if (!data) return <Loading error={error} />;
  if (!c) return <Empty>{t('没有这个投稿池。')}</Empty>;
  const rs = data.regs.filter((r) => r.cycle === c.name);
  const units = may ? data.units.filter((u) => u.owner_id === me.id && u.layer === 'paper' && u.unit_status === 'active' && !rs.some((r) => r.project_id === u.id && ['pending', 'approved', 'returned'].includes(r.status))) : [];
  const apply = units.length > 0 && <MenuButton label={t('申请投 {0}', { 0: c.venue })} acts={units.map((u) => ({ label: u.name, sub: u.code, onClick: () => setAdd(u) }))} />;
  // 以前建议投这个会、那时还没有池子的：在这里一份一份转过来
  const come = director && opened(c) ? data.regs.filter((r) => r.transfer_pool === c.name) : [];
  const unit = add && add !== true ? add : undefined;
  return <PageScope value={setPage}><div>
    <PaneHead title={c.title} sub={poolDates(c)} back={back} actions={apply || (director && c.live) ? <>{apply}{director && c.live && <Button onClick={() => setEdit(true)}>{t('修改')}</Button>}</> : undefined} />
    {c.can_pool ? <Pool data={data} rs={rs} cur={c} director={director} act={setAct} edit={() => setEdit(true)} /> : <>
      <SectionHead>{t('我在这个投稿池的申请')}</SectionHead>
      {rs.length ? <Group>{rs.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Empty>{!c.live ? t('没有你的申请。') : c.closed ? t('申请已经截止，确实要投的请找中心负责人。') : `${rule(c)}${units.length ? '' : t('由研究单元负责人申请。')}`}</Empty>}</>}
    {come.length > 0 && <><SectionHead note={t('以前建议投 {0} 的', { 0: c.venue })}>{t('可以转过来')}</SectionHead><Group>{come.map((r) => <GroupRow key={r.id} className="items-start py-3"><span className="min-w-0 flex-1"><a className="block text-body break-words hover:underline" href={`#${at(r.id)}`}>{r.title}</a><span className="block text-small text-muted-foreground">{[r.pool_title, where(r), r.decide_note].filter(Boolean).join(' · ')}</span></span><Button onClick={() => setAct(transferAct(r, c.name, c.title))}>{t('转过来')}</Button></GroupRow>)}</Group></>}
    <PoolRulesFacts c={c} />
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    {add && <ApplyForm unit={unit} pool={c.name} onClose={() => setAdd(null)} onDone={reload} />}
    {edit && <PoolForm pool={c} onClose={() => setEdit(false)} onDone={reload} />}
  </div></PageScope>;
}
function PoolRulesFacts({ c }: { c: ArrCycle }) {
  const rows = poolRuleRows(c);
  return rows.some(([, v]) => v) ? <><SectionHead note={c.rules.dates.length ? t('日期都是北京时间') : undefined}>{t('日期和规则')}</SectionHead><Facts rows={rows} /></> : null;
}

// 投稿池：上面一行名额，下面一张表；决定和分配都在行里办，不用一篇一篇点进去
function Pool({ data, rs: all, cur, director, act, edit }: { data: Base & { sponsors: ArrSponsor[] }; rs: ArrReg[]; cur: ArrCycle; director: boolean; act: (a: Act) => void; edit: () => void }) {
  const [seg0, setSeg] = useEntry<string>('arr-step', new URLSearchParams(useRoute().split('?')[1] ?? '').get('step') ?? 'all'), caps = data.caps.filter((c) => c.cycle === cur.name), R = cur.rules, items = R.items;
  const flow = [1, ...(R.reviewer !== 'none' ? [2] : []), ...(R.number ? [3] : []), ...(R.check ? [4] : [])];
  // 按走到第几步筛：办完的单列
  const segOf = (r: ArrReg) => (r.steps.state === 'done' ? 'done' : String(r.steps.step ?? 'x')), count = (k: string) => all.filter((r) => segOf(r) === k).length;
  const segs: [string, string][] = [['all', t('全部 {0}', { 0: all.length })], ...flow.map((n, i): [string, string] => [String(n), `${i + 1} ${stepName(n, R.reviewer)} ${count(String(n))}`]), ['done', t('已办完 {0}', { 0: count('done') })]];
  const seg = segs.some(([k]) => k === seg0) ? seg0 : 'all', rows = seg === 'all' ? all : all.filter((r) => segOf(r) === seg);
  const part = (key: string, title: string, sts: ArrReg['status'][]) => ({ key, title, rows: rows.filter((r) => sts.includes(r.status)) });
  const groups = [part('p', t('待决定'), ['pending']), part('a', t('已通过'), ['approved']), part('r', t('已退回，待修改'), ['returned']), part('x', t('换会和撤回'), ['moved', 'withdrawn', 'expired'])].filter((g) => g.rows.length).map((g) => ({ ...g, note: t('{0} 篇', { 0: g.rows.length }) }));
  // 要盯的作者名额紧，页首已经写了，不在每一行重复；已经通过的也不再提醒名额紧
  const watched = caps.map((c) => c.name), hard = (r: ArrReg) => r.issues.some((x) => x.block);
  const reminds = useReminds(), told = (id: string) => reminds.find((m) => m.reg_id === id);
  const warn = (r: ArrReg) => r.issues.filter((x) => !(x.code === 'none_elig' && r.status !== 'pending') && !(x.code === 'cap_tight' && watched.includes(x.who ?? '')) && !(r.status !== 'pending' && x.code.endsWith('_tight'))).map(issueText).join(t('；'));
  const other = (r: ArrReg) => [{ label: t('换会'), sub: t('转到别的投稿池，或只写建议'), onClick: () => act(arrMoveAct(r.id, r.title)) }, { label: t('退回'), onClick: () => act(backAct(r)) }];
  const ask = R.resub === 'arr';   // 重投和分数的几列只有 ARR 有
  const titleOf = (name: string) => data.cycles.find((c) => c.name === name)?.title ?? name;
  const decide = (r: ArrReg) => (r.can_decide ? <span className="flex items-center gap-2">{r.status !== 'pending' ? null : !hard(r) ? <Button kind="primary" onClick={() => act(passAct(r))}>{t('通过')}</Button> : told(r.id)?.text && <Button disabled={!!told(r.id)!.no} title={told(r.id)!.no ?? undefined} onClick={() => act(remindAct(told(r.id)!))}>{t('私信提醒')}</Button>}<MenuButton label={r.status === 'pending' ? t('不通过') : t('改决定')} acts={other(r)} /></span>
    : <>{r.status === 'moved' ? <Moved r={r} /> : ST[r.status]}{r.decide_note && <span className="block text-small whitespace-normal">{r.decide_note}</span>}
      {r.transfer_pool && <span className="mt-1 block"><Button onClick={() => act(transferAct(r, r.transfer_pool!, titleOf(r.transfer_pool!)))}>{t('转到 {0}', { 0: titleOf(r.transfer_pool) })}</Button></span>}</>);
  const refused = (r: ArrReg) => r.declined?.map((x, i) => <span key={i} className="mt-1 block text-small whitespace-normal">{t('{0} 做不了：{1}', { 0: x.name, 1: x.note ?? '' })}</span>);
  const sponsor = (r: ArrReg) => (isAuthor(R.reviewer) ? (r.reviewer ? <>{r.reviewer.name}<span className="block text-small text-muted-foreground">{t('共 {0} 篇', { 0: r.reviewer.n ?? 1 })}</span></> : !r.steps.flow.includes(2) ? t('不用') : ['pending', 'approved', 'returned'].includes(r.status) ? <>{t('等申请人填')}{refused(r)}</> : '—') : r.sponsor_name ? <span className="flex max-w-44 flex-wrap items-center gap-2 whitespace-normal">{r.sponsor_name}{director && r.live && <MenuButton label={t('更换')} acts={[{ label: t('撤回分配'), sub: t('撤回后再分配别人'), onClick: () => act(dropAct(r)) }]} />}</span>
    : r.status !== 'approved' ? '—' : !r.steps.flow.includes(2) ? t('不用') : <>{r.can_assign ? <Button onClick={() => act(assignAct(r, data.sponsors, cur))}>{r.declined ? t('另派担保人') : t('分配担保人')}</Button> : t('还没有')}{refused(r)}</>);
  return <>
    {cur.live && !caps.length && <Note className="mb-3" title={t('还没有设置要盯名额的作者。')}>{director && <Button kind="link" onClick={edit}>{t('去设置')}</Button>}</Note>}
    <CapStats caps={caps} cur={cur} />
    {all.length > 0 && <div className="mb-3 max-w-full overflow-x-auto"><Segmented label={t('按进度筛选')} value={seg} onChange={setSeg} options={segs} /></div>}
    {all.length > 0 && rows.length === 0 ? <Empty>{t('现在没有停在这一步的。')}</Empty> : rows.length === 0 ? <Empty>{t('还没有申请。研究单元的投稿，由负责人在研究单元页「投稿和成果」或这一页申请。')}</Empty>
      : <div className="overflow-x-auto p-px"><div className={lang === 'en' ? 'md:min-w-[78rem]' : 'md:min-w-[60rem]'}>{/* 列多，窄窗口里横着滚，不把最后一列切掉 */}<DataTable label={t('投稿池')} rows={rows} groups={groups} id={(r) => r.id} href={(r) => `#${at(r.id)}`} initial={ask ? ['score', 'desc'] : ['title', 'asc']} cols={[
        { key: 'title', label: t('稿件'), main: true, cell: (r) => <>{r.title}<span className="block text-small text-muted-foreground">{[where(r), r.authors[0]?.name, !r.tracked_names ? t('不占名额') : watched.length > 1 && t('占 {0} 的名额', { 0: r.tracked_names })].filter(Boolean).join(' · ')}</span></>, sort: (r) => r.title },
        ...(ask ? [{ key: 'resub', label: t('重投'), cell: (r) => (r.resub ? ym(r.prev_cycle) : r.resub == null ? t('还没填') : t('不是')), sort: (r) => (r.resub ? r.prev_cycle : '') },
        { key: 'score', label: t('上轮主审分'), right: true, cell: scoreOf, sort: (r) => (r.prev_score == null ? null : Number(r.prev_score)) },
        { key: 'mean', label: t('审稿人均分'), right: true, cell: (r) => (r.resub ? num(r.prev_mean) : '—'), sort: (r) => (r.prev_mean == null ? null : Number(r.prev_mean)) }] as Col<ArrReg>[] : []),
        { key: 'warn', label: t('提醒'), wrap: true, cell: (r) => (hard(r) ? <><b className="font-medium text-foreground">{t('不能通过')}</b> {warn(r)}</> : warn(r) || '—') },
        { key: 'decide', label: t('决定'), cell: decide },
        ...(R.reviewer !== 'none' ? [{ key: 'spon', label: revName(R.reviewer), cell: sponsor, sort: (r) => r.sponsor_name }] as Col<ArrReg>[] : []),
        { key: 'step', label: t('进度'), wrap: true, cell: (r) => <><span className="block min-w-32">{stepLine(r)}</span>{r.steps.number != null && <span className="block text-small">{t('编号 {0}', { 0: r.steps.number })}</span>}
          {r.steps.can_judge && r.steps.state === 'checking' && <span className="mt-1 block"><MenuButton label={t('看检查')} acts={[{ label: t('检查通过'), onClick: () => act(checkPass(r, items)) }, { label: t('检查退回'), sub: t('写明要改什么'), onClick: () => act(checkBack(r)) }]} /></span>}</>, sort: (r) => (r.steps.state === 'done' ? 5 : r.steps.step) },
      ]} phone={(r) => ({ title: r.title, sub: stepSub(r, [where(r), ask && resubText(r), hard(r) && t('不能通过'), r.sponsor_name]), value: r.resub ? scoreOf(r) : '' })} /></div></div>}
  </>;
}

const RegRow = ({ r }: { r: ArrReg }) => <ListRow title={r.title} sub={stepSub(r, [r.pool_title, where(r), r.sponsor_name && `${revName(r.reviewer_mode)} ${r.sponsor_name}`])} href={`#${at(r.id)}`} />;
// 换会去了哪里：转过去的连到那边的新申请，没转的写建议
const Moved = ({ r }: { r: ArrReg }) => (r.moved_to ? <a className="underline" href={`#${at(r.moved_to)}`}>{t('已转到 {0}', { 0: r.moved_title ?? '' })}</a> : <>{t('建议改投 {0}', { 0: r.suggest_venue ?? '' })}</>);

// 看不到全部的池子：各个池子里自己的申请、分配给自己的；没有名额，也没有别人的
function Mine({ data, me }: { data: Base & { claims: ArrClaim[] }; me: Me }) {
  const mineIn = data.cycles.filter((c) => !c.can_pool), outside = mineIn.some((c) => c.can_outside), closed = !mineIn.some((c) => c.live && !c.closed);
  const regs = data.regs.filter((r) => mineIn.some((c) => c.name === r.cycle)).sort((a, b) => b.created_at.localeCompare(a.created_at)), out = outside ? regs.filter((r) => !r.project_id) : [], own = regs.filter((r) => !out.includes(r));
  const jobs = data.claims.filter((c) => c.sponsor_id === me.id && c.reg_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  return <>
    <SectionHead>{t('我的申请')}</SectionHead>
    {own.length ? <Group>{own.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Empty action={closed ? undefined : <Button href="#/research">{t('去研究单元')}</Button>}>{closed ? t('你没有投稿申请。现在没有还在收申请的投稿池，确实要投的请找中心负责人。') : t('你还没有投稿申请。由研究单元负责人在下面的投稿池里，或在研究单元的「投稿和成果」里申请；提交后由中心决定，结果写在这里。')}</Empty>}
    {outside && <><SectionHead>{t('中心以外的投稿')}</SectionHead>{out.length ? <Group>{out.map((r) => <RegRow key={r.id} r={r} />)}</Group> : <Empty>{t('还没有中心以外的投稿。')}</Empty>}</>}
    {jobs.length > 0 && <><SectionHead>{t('我担保和互审的')}</SectionHead><Group>{jobs.map((c) => <ListRow key={c.id} title={c.title ?? c.unit_name} sub={[revName(c.reviewer_mode), c.pool_title, c.track].filter(Boolean).join(' · ')} value={claimState(c)} href={`#${at(c.reg_id!)}`} />)}</Group></>}
  </>;
}

// ---------- 一份申请 ----------
export function ArrOne({ me, id }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<Base & { sponsors: ArrSponsor[]; claims: ArrClaim[]; prevs: Prev[]; people: Person[]; subs: Submission[] }>({ ...BASE, sponsors: ['arr_sponsor'], claims: ['arr_claim'], prevs: ['arr_prev'], people: ['person_pick'], subs: ['submission'] });
  const [act, setAct] = useState<Act | null>(null), [edit, setEdit] = useState(false), [check, setCheck] = useState(false), [page, setPage] = useState<PageInfo | null>(null);
  const m = useReminds().find((x) => x.reg_id === id), mobile = useIsMobile(), r = data?.regs.find((x) => x.id === id), home = data?.cycles.find((c) => c.name === r?.cycle);
  // 看得到这个池子全部的，返回到池子；别人返回到自己的申请
  const back = home?.can_pool ? { label: home.title, href: `#${poolAt(home.name)}` } : { label: t('投稿申请'), href: '#/outcome/arr' };
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  useToolbar({ title: mobile ? page?.title : undefined, back: mobile ? back : undefined, status: r ? r.pool_title : undefined }, [mobile, page?.title, r?.cycle, back.label, back.href]);
  if (!data) return <Loading error={error} />;
  const mine = data.claims.filter((c) => c.reg_id === id && c.sponsor_id === me.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)), job = mine.find((c) => c.status === 'agreed') ?? mine[0];
  const host = <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />, cannot = job?.can_decline && <Button onClick={() => setAct(declineAct(job))}>{isAuthor(job.reviewer_mode) ? t('不能互审') : t('不能担保')}</Button>;
  // 分配到的担保人：只有题目、方向、时限和自己这一项
  if (!r && job) return <PageScope value={setPage}><div><PaneHead title={job.title ?? job.unit_name} sub={`${job.pool_title} · ${revName(job.reviewer_mode)}`} back={back} actions={cannot || undefined} /><Facts rows={claimFacts(job)} />{host}</div></PageScope>;
  if (!r) return <Empty>{t('这份申请不存在，或你没有权限查看。')}</Empty>;
  const cycle = data.cycles.find((c) => c.name === r.cycle), pool = !!cycle?.can_pool, items = cycle?.rules.items ?? [], caps = data.caps.filter((c) => c.cycle === r.cycle), author = isAuthor(r.reviewer_mode), ask = cycle?.rules.resub === 'arr', reviewed = r.steps.step == null || r.steps.flow.includes(2), claim = data.claims.find((c) => c.id === r.claim_id), past = pool ? data.claims.filter((c) => c.reg_id === r.id && c.id !== r.claim_id).sort((a, b) => b.asked_at.localeCompare(a.asked_at)) : [];
  const subs = data.subs.filter((s) => s.project_id === r.project_id && s.relation === 'self'), hard = r.issues.some((x) => x.block);
  // 建议过换会、还没转的：写的会正开着，一个按钮；写法对不上的，自己选
  const director = me.role === 'director', dests = data.cycles.filter((c) => opened(c) && c.name !== r.cycle && (!r.transfer_pool || c.name === r.transfer_pool));
  const drop: Act = { title: t('撤回申请：{0}', { 0: r.title }), submitLabel: t('撤回申请'), hint: t('撤回后这一轮就不投了；要投的话须重新申请、重新决定。'), fields: [], run: () => rpc('withdraw_arr_registration', { id: r.id }) };
  const link: Act = { title: t('挂投稿：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('登记这一轮的投稿时会自动挂上；没有认出来的，在这里选。'),
    fields: [{ name: 's', label: t('投稿'), required: false, value: r.submission_id ?? '', options: subs.map((s): [string, string] => [s.id, `${s.title}（${s.venue} ${ym(s.cycle)}）`]) }], run: (v) => rpc('link_arr_registration', { id: r.id, submission: v.s || null }) };
  return <PageScope value={setPage}><div>
    <PaneHead title={r.title} sub={`${where(r)} · ${stepLine(r)}`} back={back} actions={r.can_decide || r.can_edit || (r.status === 'moved' && !r.moved_to && director && dests.length > 0) ? <>
      {r.can_decide && r.status === 'pending' && !hard && <Button onClick={() => setAct(passAct(r))}>{t('通过')}</Button>}
      {r.can_decide && <><Button onClick={() => setAct(arrMoveAct(r.id, r.title))}>{t('换会')}</Button><Button onClick={() => setAct(backAct(r))}>{t('退回')}</Button></>}{r.can_decide && blocked(r) && <BlockedButtons r={r} m={m} onAct={setAct} />}
      {r.can_edit && <><Button onClick={() => setEdit(true)}>{t('修改')}</Button><Button onClick={() => setAct(drop)}>{t('撤回申请')}</Button></>}
      {r.status === 'moved' && !r.moved_to && director && (dests.length === 1 && r.transfer_pool ? <Button onClick={() => setAct(transferAct(r, dests[0].name, dests[0].title))}>{t('转到 {0}', { 0: dests[0].title })}</Button>
        : <MenuButton label={t('转到投稿池')} acts={dests.map((c) => ({ label: c.title, onClick: () => setAct(transferAct(r, c.name, c.title)) }))} />)}</> : undefined} />
    {r.status === 'moved' && <Note className="mb-4" title={<Moved r={r} />}>{r.decide_note}</Note>}
    {r.status === 'returned' && <Note className="mb-4" title={t('已退回，请改好后再送')}>{r.decide_note}</Note>}
    <Issues r={r} m={m} />
    {r.can_decide && <CapStats caps={caps} cur={cycle} />}
    {r.steps.step != null && <><SectionHead note={t('做完这几步才算投好')} actions={<>{r.steps.can_number && <Button onClick={() => setAct(numberAct(r))}>{r.steps.number == null ? t('填投稿编号') : t('改投稿编号')}</Button>}
      {r.steps.can_check && <Button onClick={() => setCheck(true)}>{t('做投前检查')}</Button>}{r.steps.can_judge && r.steps.state === 'checking' && <Button onClick={() => setAct(checkPass(r, items))}>{t('检查通过')}</Button>}{r.steps.can_judge && <Button onClick={() => setAct(checkBack(r))}>{t('检查退回')}</Button>}</>}>{t('进度')}</SectionHead><StepFacts r={r} />
      <SectionHead>{t('申请内容')}</SectionHead></>}
    <Facts rows={[[t('投稿池'), <><a className="hover:text-brand hover:underline" href={`#${poolAt(r.cycle)}`}>{r.pool_title}</a>{cycle && <span className="block text-small text-muted-foreground">{poolDates(cycle)}</span>}</>], [t('换会'), r.from_id && <a className="hover:text-brand hover:underline" href={`#${at(r.from_id)}`}>{t('从 {0} 转来', { 0: r.from_title ?? '' })}</a>], [t('研究单元'), r.project_id && <a className="hover:text-brand hover:underline" href={unitHref(r.project_id, 'outcome')}>{r.unit_name}</a>], [t('联系人'), r.contact], [trackName(r.venue), r.track ?? t('还没填')], [t('作者'), authorText(r)],
      [t('占名额'), pool && r.tracked_names], [t('重投'), ask && resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && (r.prev_mean != null ? num(r.prev_mean) : t('未出分'))],
      [t('审稿人'), r.resub && (r.keep_reviewers ? t('沿用原审稿人') : t('申请更换审稿人'))], ['AC', r.resub && (r.keep_ac ? t('沿用原 AC') : t('申请更换 AC'))],
      [t('申请'), `${r.created_by_name ?? '—'} · ${day(r.created_at)}`], [t('决定'), r.decided_at && `${r.decided_by_name ?? '—'} · ${day(r.decided_at)}`], [t('决定的说明'), r.status === 'approved' && r.decide_note], [t('投稿'), r.submission_title]]} />
    {r.can_link && subs.length > 0 && <div className="mt-2"><Button onClick={() => setAct(link)}>{r.submission_id ? t('改挂投稿') : t('挂投稿')}</Button></div>}
    {reviewed && r.reviewer_mode !== 'none' && <><SectionHead note={author ? t('由申请人填，一个人最多互审 {0} 篇', { 0: cycle?.rules.reviewer_cap ?? 0 }) : !pool ? t('由中心负责人分配') : t('一人一轮最多担保 2 篇')} actions={<>{r.can_reviewer && <Button onClick={() => setAct(reviewerAct(r))}>{r.reviewer ? t('换互审人') : t('填互审人')}</Button>}{r.can_assign && cycle && <Button onClick={() => setAct(assignAct(r, data.sponsors, cycle))}>{t('分配担保人')}</Button>}{claim?.can_withdraw && <Button onClick={() => setAct(dropAct(r))}>{t('撤回分配')}</Button>}{cannot}</>}>{revName(r.reviewer_mode)}</SectionHead>
    {r.sponsor_name ? <Facts rows={[[revName(r.reviewer_mode), reviewerText(r) ?? r.sponsor_name], [t('限定方向'), r.sponsor_tracks && t('{0}（稿件方向是 {1}，请核对）', { 0: r.sponsor_tracks, 1: r.track ?? '' })], [t('填表时限'), cycle?.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表', { 0: bjAt(cycle.form_due) })]]} />
      : <Empty>{author ? <>{t('还没填。填了互审人才能登记投稿编号。')}{r.declined?.map((x, i) => <span key={i} className="block">{t('{0} 做不了：{1}', { 0: x.name, 1: x.note ?? '' })}</span>)}</> : r.status !== 'approved' ? t('通过以后由中心负责人分配担保人。') : pool ? t('还没有担保人。每篇投稿都要有一位合格的担保人，没有的要抽签决定审不审。') : t('已通过，担保人还没有分配，分配后写在这里。')}</Empty>}</>}
    {past.length > 0 && <Group className="mt-2">{past.map((c) => <ListRow key={c.id} title={c.sponsor_name} sub={[day(c.asked_at), c.note].filter(Boolean).join(' · ')} value={claimState(c)} />)}</Group>}
    {host}
    {check && <CheckForm r={r} items={items} onClose={() => setCheck(false)} onDone={reload} />}
    {edit && cycle && <ApplyForm reg={r} unit={r.project_id ? { id: r.project_id, name: r.unit_name ?? '' } : undefined} pool={cycle.name} onClose={() => setEdit(false)} onDone={reload} />}
  </div></PageScope>;
}

// ---------- 研究单元页「投稿和成果」的第一节：这一轮投稿走到第几步，该谁办 ----------
export function RoundNow({ me, unit, regs, cycles, onDone }: { me: Me; unit: Project; regs: ArrReg[]; cycles: ArrCycle[]; onDone: () => void }) {
  const [open, setOpen] = useState<StepOpen | null>(null);
  const lead = unit.owner_id === me.id || me.role === 'director', live = liveIn(regs, unit.id).sort((a, b) => b.created_at.localeCompare(a.created_at)), free = lead ? freePools(cycles, regs, unit.id) : [];
  const pools = cycles.filter((c) => c.live && c.month && !c.over).sort(byDue);
  if (!live.length && !(lead && pools.length)) return null;
  const apply: UnitAct<ArrReg, ArrCycle> = free.length ? { kind: 'apply', pools: free, by: 0 } : null, more = live.length > 0 && apply;
  return <>{live.map((r, i) => { const c = cycles.find((x) => x.name === r.cycle), n = nextOf(r);
      return <section key={r.id} data-round={r.id}><SectionHead note={c ? <>{r.pool_title} · {arrDue(c)}</> : r.pool_title} actions={i === 0 && more ? <StepButton act={apply} unit={unit} onOpen={setOpen} /> : undefined}>{t('这一轮投稿')}</SectionHead>
        <StepStrip label={t('投稿的几步')} steps={regSteps(r, `#${at(r.id)}`)} />
        {r.status === 'returned' && r.decide_note && <p className="mt-2 px-1 text-sub">{r.decide_note}</p>}
        <div className="mt-3 flex flex-wrap gap-2">{n && <Button kind="primary" onClick={() => setOpen({ kind: n, reg: r })}>{NEXT_NAME[n]}</Button>}
          {r.can_reviewer && n !== 'reviewer' && <Button onClick={() => setOpen({ kind: 'reviewer', reg: r })}>{r.reviewer ? t('换互审人') : t('填互审人')}</Button>}{r.can_edit && n !== 'fill' && <Button onClick={() => setOpen({ kind: 'fill', reg: r })}>{t('改申请')}</Button>}<Button href={`#${at(r.id)}`}>{t('看这份申请')}</Button></div></section>; })}
    {!live.length && <><SectionHead note={pools.length === 1 ? <>{pools[0].title} · {arrDue(pools[0])}</> : undefined}>{t('这一轮投稿')}</SectionHead>
      <Empty action={apply ? <StepButton act={apply} unit={unit} onOpen={setOpen} /> : undefined}>{apply ? t('先申请，由中心决定投不投。') : t('申请已经截止，确实要投的请找中心负责人。')}</Empty></>}
    <StepHost open={open} cycles={cycles} onClose={() => setOpen(null)} onDone={onDone} /></>;
}

// 「决定」页的一件：名额、提醒和分数，和投稿池读的是同一份
export function ArrDecideFacts({ id, pass }: { id: string; pass?: boolean }) {   // pass：手机上按不动的「通过」放在原因旁边，工具栏放不下
  const { data } = useViews<Base>(BASE);
  const m = useReminds().find((x) => x.reg_id === id), r = data?.regs.find((x) => x.id === id), c = data?.cycles.find((x) => x.name === r?.cycle);
  if (!data || !r) return null;
  const caps = data.caps.filter((x) => x.cycle === r.cycle);
  return <div className="mt-4"><Issues r={r} m={m} />{pass && <div className="mb-4"><BlockedButtons r={r} m={m} only="pass" onAct={() => {}} /></div>}{r.live && <CapStats caps={caps} cur={c} />}
    <Facts rows={[[t('投稿池'), r.pool_title], [t('重投'), c?.rules.resub === 'arr' && resubText(r)], [t('上轮主审分'), r.resub && scoreOf(r)], [t('审稿人均分'), r.resub && r.prev_mean != null && num(r.prev_mean)], [t('占名额'), caps.length > 0 && r.tracked_names], [t('互审人'), needReviewer(r) && (reviewerText(r) ?? t('还没填，通过以后也可以填'))]]} /></div>;
}
