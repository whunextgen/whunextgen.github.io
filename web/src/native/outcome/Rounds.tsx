// 研究单元「投稿和成果」的第一节：这一轮投稿走到哪、要补什么，都在这里看、在这里办。
// 一行一步：题目和作者 → 中心决定 → 填互审人（ARR 是中心定担保人）→ 填编号 → 投前检查。要补齐的，第一步直接铺开填，页头的「提交」就是它；等中心的只列内容，旁边是「修改」。
// 几轮同时在办：要申请人办的那一轮打开，别的收着。看得到谁的申请、能办什么都由数据库判断（arr_registration 的 can_*）。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type Project, type Submission, type UnitRound } from '../../api';
import { day } from '../../base';
import { lang, t } from '../../i18n';
import { bjAt } from '../../mainTask';
import { unitHref } from '../../unitBasics';
import type { ArrClaim, ArrCycle, ArrSponsor } from '../../arr';
import { roundText } from '../research/stage';
import { freePools, nextOf } from './applyCore';
import { StepButton, StepHost, type StepOpen } from './Apply';
import { ApplyForm, applyLine, NEXT_NAME, Rules } from './ArrForm';
import { arrDue, authorText, isAuthor, needReviewer, num, opened, resubText, reviewerText, regState, scoreOf, ST, STATE, stateOf, stepName, trackName, ym, type ArrReg } from './arrText';
import { arrMoveAct, assignAct, backAct, checkBack, checkPass, declineAct, dropAct, Issues, passAct, transferAct } from './ArrPane';
import { BlockedButtons, blocked, useReminds } from './Remind';
import { type Act, Button, Facts, Fold, Group, ListRow, MenuButton, Note, SectionHead, type Step, StepMark } from '../kit';

export interface RoundData { regs: ArrReg[]; cycles: ArrCycle[]; claims: ArrClaim[]; subs: Submission[]; stage: { rounds: UnitRound[] }[] }

function Line({ name, st, children, end }: { name: string; st: Step['state']; children?: ReactNode; end?: ReactNode }) {
  return <div data-line={st} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-sep px-4 py-2 last:border-b-0">
    <StepMark state={st} /><span className={`${lang === 'en' ? 'w-36' : 'w-20'} shrink-0 text-sub ${st === 'todo' ? 'text-muted-foreground' : 'font-medium'}`}>{name}</span>
    <span className="min-w-32 flex-1 text-sub break-words text-muted-foreground">{children}</span>{end}</div>;
}
const Small = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <Button kind="quiet" size="sm" onClick={onClick}>{children}</Button>;

/** 一轮：几行步骤，下面是能办的事 */
function Round({ me, unit, r, d, base, setAct, setOpen, onDone }: { me: Me; unit: Project; base: string; r: ArrReg; d: RoundData; setAct: (a: Act) => void; setOpen: (o: StepOpen) => void; onDone: () => void }) {
  const sponsors = useViews<{ x: ArrSponsor[] }>({ x: ['arr_sponsor'] }).data?.x ?? [], m = useReminds().find((x) => x.reg_id === r.id);
  const c = d.cycles.find((x) => x.name === r.cycle), s = r.steps, k = s.check, n = nextOf(r), fill = n === 'fill', items = c?.rules.items ?? [], author = isAuthor(r.reviewer_mode), hard = blocked(r);
  const claim = d.claims.find((x) => x.id === r.claim_id), job = d.claims.find((x) => x.reg_id === r.id && x.sponsor_id === me.id && x.can_decline), subs = d.subs.filter((x) => x.relation === 'self');
  const st = (i: number): Step['state'] => (s.state === 'done' || (s.step ?? 0) > i ? 'done' : s.step === i && !fill ? 'now' : 'todo');
  const edit = r.can_edit && !fill ? <Small onClick={() => setOpen({ kind: 'edit', reg: r })}>{t('修改')}</Small> : undefined;
  const step = (kind: 'reviewer' | 'number' | 'check') => <Button size="sm" onClick={() => setOpen({ kind, reg: r })}>{NEXT_NAME[kind]}</Button>;
  const wait = (text: ReactNode) => <span className="text-foreground">{text}</span>;
  const again = !r.resub ? resubText(r) : [resubText(r), t('主审分 {0}', { 0: scoreOf(r) }), r.prev_mean != null && t('审稿人均分 {0}', { 0: num(r.prev_mean) }), r.keep_reviewers != null && (r.keep_reviewers ? t('沿用原审稿人') : t('申请更换审稿人')), r.keep_ac != null && (r.keep_ac ? t('沿用原 AC') : t('申请更换 AC'))].filter(Boolean).join(' · ');
  const refused = r.declined?.map((x, i) => <span key={i} className="block">{t('{0} 做不了：{1}', { 0: x.name, 1: x.note ?? '' })}</span>);
  const link: Act = { title: t('挂投稿：{0}', { 0: r.title }), submitLabel: t('保存'), hint: t('登记这一轮的投稿时会自动挂上；没有认出来的，在这里选。'),
    fields: [{ name: 's', label: t('投稿'), required: false, value: r.submission_id ?? '', options: subs.map((x): [string, string] => [x.id, `${x.title}（${x.venue} ${ym(x.cycle)}）`]) }], run: (v) => rpc('link_arr_registration', { id: r.id, submission: v.s || null }) };
  const drop: Act = { title: t('撤回申请：{0}', { 0: r.title }), submitLabel: t('撤回申请'), hint: t('撤回后这一轮就不投了；要投的话须重新申请、重新决定。'), fields: [], run: () => rpc('withdraw_arr_registration', { id: r.id }) };

  const change = (kind: 'reviewer' | 'number') => <Small onClick={() => setOpen({ kind, reg: r })}>{t('修改')}</Small>;
  const reviewerEnd = r.can_reviewer ? (r.reviewer ? change('reviewer') : st(2) === 'now' ? step('reviewer') : undefined)
    : r.can_assign && c ? <Button size="sm" onClick={() => setAct(assignAct(r, sponsors, c))}>{r.declined ? t('另派担保人') : t('分配担保人')}</Button> : claim?.can_withdraw ? <Small onClick={() => setAct(dropAct(r))}>{t('撤回分配')}</Small> : undefined;
  const who = author ? reviewerText(r) : r.sponsor_name;
  const checkEnd = s.can_check ? step('check') : s.can_judge ? <span className="flex gap-2">{s.state === 'checking' && <Button size="sm" onClick={() => setAct(checkPass(r, items))}>{t('检查通过')}</Button>}<Small onClick={() => setAct(checkBack(r))}>{t('检查退回')}</Small></span> : undefined;
  const row = (i: number) => i === 2 ? <Line key={i} name={stepName(2, r.reviewer_mode)} st={st(2)} end={reviewerEnd}>
      {who ?? (st(2) === 'now' ? <>{!author && wait(stateOf(r))}{refused}</> : author && !fill && s.step === 1 && needReviewer(r) ? t('通过以后填') : '')}
      {!author && r.sponsor_name && c?.form_due && <span className="block text-small">{t('北京时间 {0} 前到 OpenReview 填好担保表', { 0: bjAt(c.form_due) })}</span>}</Line>
    : i === 3 ? <Line key={i} name={t('填编号')} st={st(3)} end={!s.can_number ? undefined : s.number == null ? step('number') : change('number')}>
      {s.number == null ? '' : s.link ? <a className="underline" href={s.link} target="_blank" rel="noreferrer">{s.number}</a> : s.number}
      {s.number != null && (s.step ?? 9) < 3 && <span className="block text-small">{t('编号留着，前面办好以后接着用')}</span>}</Line>
    : <Line key={i} name={t('投前检查')} st={st(4)} end={checkEnd}>
      {s.step !== 4 ? '' : s.state === 'done' ? k?.decided_at && t('{0} 通过', { 0: day(k.decided_at).slice(5) }) : s.state !== 'todo' && wait(STATE[s.state])}
      {s.state === 'check_fix' && k?.note && <span className="block">{k.note}</span>}</Line>;

  return <div data-round={r.id}>
    {r.status === 'returned' && <Note className="mb-3" title={t('已退回，请改好后再送')}>{r.decide_note}</Note>}
    {!fill && <Issues r={r} m={m} />}
    <Group>
      {fill ? <div data-fill="" className="border-b border-sep px-4 pt-3 pb-4"><p className="mb-4 flex items-center gap-3 text-sub font-semibold text-brand"><StepMark state="now" />{t('题目和作者')}</p>
        <ApplyForm inline unit={{ id: unit.id, name: unit.name, owner_id: unit.owner_id, owner_name: unit.owner_name }} reg={r} pool={r.cycle} onClose={() => {}} onDone={onDone} /></div>
        : <><Line name={t('题目')} st="done" end={edit}>{r.title}</Line><Line name={t('作者')} st="done" end={edit}>{authorText(r)}</Line><Line name={trackName(r.venue)} st={r.track ? 'done' : 'todo'} end={edit}>{r.track ?? t('还没填')}</Line>
          {c?.rules.resub === 'arr' && <Line name={t('重投')} st={r.resub == null ? 'todo' : 'done'} end={edit}>{again}</Line>}</>}
      <Line name={t('中心决定')} st={st(1)}>{r.status === 'approved' ? [r.decided_at && t('{0} 通过', { 0: day(r.decided_at).slice(5) }), r.decide_note].filter(Boolean).join(' · ') : fill ? '' : t('{0} 提交', { 0: day(r.created_at).slice(5) })}</Line>
      {s.flow.filter((i) => i > 1).map(row)}
      {(r.stage === 'unsent' || r.stage === 'review') && <Line name={t('投出')} st={r.stage === 'review' ? 'done' : 'now'} end={r.can_send ? <Button size="sm" onClick={() => setOpen({ kind: 'sent', reg: r })}>{NEXT_NAME.sent}</Button> : r.submission_id ? <Button size="sm" kind="quiet" href={`${base}/${r.submission_id}`}>{t('评审和结果')}</Button> : undefined}>{r.stage === 'review' ? t('在审') : ''}</Line>}
    </Group>
    <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
      {r.can_decide && r.status === 'pending' && !hard && <Button onClick={() => setAct(passAct(r))}>{t('通过')}</Button>}{r.can_decide && hard && <BlockedButtons r={r} m={m} onAct={setAct} />}
      {r.can_decide && <><Button onClick={() => setAct(arrMoveAct(r.id, r.title))}>{t('换会')}</Button><Button onClick={() => setAct(backAct(r))}>{t('退回')}</Button></>}
      {r.can_edit && <Button onClick={() => setAct(drop)}>{t('撤回申请')}</Button>}
      {r.can_link && subs.length > 0 && <Button onClick={() => setAct(link)}>{r.submission_id ? t('改挂投稿') : t('挂投稿')}</Button>}
      {job && <Button onClick={() => setAct(declineAct(job))}>{author ? t('不能互审') : t('不能担保')}</Button>}</div>
    {c && <div className="mt-3"><Rules c={c} /></div>}
  </div>;
}

/** focus：地址指到的那一轮，先打开它 */
export function LiveRounds({ me, unit, d, base, focus, setAct, onDone }: { me: Me; unit: Project; d: RoundData; base: string; focus?: string; setAct: (a: Act) => void; onDone: () => void }) {
  const [open, setOpen] = useState<StepOpen | null>(null), [more, setMore] = useState<string[]>([]);
  // 哪几轮、谁在前由数据库排好：要申请人办的在前，再是等中心的、在审的
  const own = unit.owner_id === me.id && unit.unit_status === 'active', live = d.stage[0]?.rounds ?? [], free = own ? freePools(d.cycles, d.regs, unit.id) : [], first = live.find((x) => x.reg && x.reg === focus) ?? live[0], rest = live.filter((x) => x !== first);
  if (!live.length && !free.length) return null;
  const regOf = (x: UnitRound) => d.regs.find((r) => r.id === x.reg), top = first && regOf(first), c = top && d.cycles.find((x) => x.name === top.cycle), one = (r: ArrReg) => <Round me={me} unit={unit} base={base} r={r} d={d} setAct={setAct} setOpen={setOpen} onDone={onDone} />;
  // 没有申请、直接登记的投稿，一行点进那篇稿件
  const line = (x: UnitRound) => <ListRow key={x.sub} title={roundText(x)} sub={x.title} href={`${base}/${x.sub}`} />;
  const fold = (x: UnitRound) => { const r = regOf(x); if (!r) return line(x); const on = more.includes(r.id);
    return <Fold key={r.id} title={roundText(x)} open={on} onToggle={() => setMore((o) => (on ? o.filter((x) => x !== r.id) : [...o, r.id]))}><div className="border-t border-sep p-3">{one(r)}</div></Fold>; };
  return <section>
    <SectionHead note={first ? [first.venue, c && first.stage !== 'review' && arrDue(c)].filter(Boolean).join(' · ') : undefined}>{t('这一轮投稿')}</SectionHead>
    {first && (top ? <div key={top.id}>{one(top)}</div> : <Group>{line(first)}</Group>)}
    {rest.length > 0 && <Group className="mt-4">{rest.map(fold)}</Group>}
    {free.length > 0 && <Group className={first ? 'mt-4' : undefined}>{free.map((x) => <ListRow key={x.name} title={applyLine(x)}><StepButton act={{ kind: 'apply', pools: [x], by: 0 }} unit={unit} onOpen={setOpen} /></ListRow>)}</Group>}
    <StepHost open={open} cycles={d.cycles} onClose={() => setOpen(null)} onDone={onDone} />
  </section>;
}

/** 以前的一份申请：没通过、换了会、撤回的，只看 */
export function OldRound({ r, me, cycles, setAct }: { r: ArrReg; me: Me; cycles: ArrCycle[]; setAct: (a: Act) => void }) {
  const dests = me.role === 'director' && r.status === 'moved' && !r.moved_to ? cycles.filter((c) => opened(c) && c.name !== r.cycle && (!r.transfer_pool || c.name === r.transfer_pool)) : [];
  const to = (id: string, name: string | null) => <a className="hover:text-brand hover:underline" href={unitHref(r.project_id!, 'outcome', `a-${id}`)}>{name}</a>;
  return <><Facts rows={[[t('题目'), r.title], [t('作者'), authorText(r)], [trackName(r.venue), r.track], [t('重投'), r.resub && resubText(r)],
    [t('结果'), r.moved_to ? to(r.moved_to, t('已转到 {0}', { 0: r.moved_title ?? '' })) : r.suggest_venue ? t('建议改投 {0}', { 0: r.suggest_venue }) : ST[r.status]],
    [t('决定的说明'), r.decide_note], [t('换会'), r.from_id && to(r.from_id, t('从 {0} 转来', { 0: r.from_title ?? '' }))], [t('申请'), `${r.created_by_name ?? '—'} · ${day(r.created_at)}`], [t('决定'), r.decided_at && `${r.decided_by_name ?? '—'} · ${day(r.decided_at)}`],
    [t('投稿编号'), r.steps.number != null && String(r.steps.number)], [t('投稿'), r.submission_title]]} />
    {dests.length > 0 && <div className="mt-3"><MenuButton label={t('转到别的会')} acts={dests.map((c) => ({ label: c.title, onClick: () => setAct(transferAct(r, c.name, c.title)) }))} /></div>}</>;
}
export const oldTitle = (r: ArrReg): [string, string] => [t('申请投 {0}', { 0: r.pool_title }), regState(r)];
