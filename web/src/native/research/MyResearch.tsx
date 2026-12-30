// 科研 › 研究：只有自己的。我负责的、我参与的、我申请的，一行一个，行上只有下一步要做的那一件；还能投哪个会、哪天截止，写在自己的研究单元那一行。
// 分给自己担保、互审的稿子也列在这里（1.20.37 起投稿池只在后台）。
// 全中心的目录在后台；别人的研究单元从搜索（⌘K）和会议进去。
import { useState } from 'react';
import { useViews, type Achievement, type Me, type Milestone, type ResearchUnit, type Submission, type UnitApply } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { researchHref } from '../../nav';
import { unitHref } from '../../unitBasics';
import { unitStage } from '../../pages/Apply';
import { type ArrClaim, type ArrCycle } from '../../arr';
import { bjAt } from '../../mainTask';
import { useToolbar } from '@/app/Toolbar';
import { type Act, ActHost, Button, Empty, Fold, Group, ListRow, Loading, Page, SectionHead } from '../kit';
import { claimState, declineAct } from '../outcome/ArrPane';
import { draftBy, openPools, subFirst, unitAct } from '../outcome/applyCore';
import { PickAndApply, StepButton, StepHost, type StepOpen } from '../outcome/Apply';
import { applyLine } from '../outcome/ArrForm';
import { at, isAuthor, revName, stepLine, type ArrReg } from '../outcome/arrText';
import { stagesOf } from './stage';

type Views = { units: ResearchUnit[]; apps: UnitApply[]; regs: ArrReg[]; cycles: ArrCycle[]; subs: Submission[]; achs: Achievement[]; ms: Milestone[]; claims: ArrClaim[] };
export function MyResearch({ me, start }: { me: Me; start?: string | null }) {
  const { data, error, reload } = useViews<Views>({ units: ['research_unit', { mine: 'true' }], apps: ['unit_apply'], regs: ['arr_registration'], cycles: ['arr_cycle'], subs: ['submission'], achs: ['achievement'], ms: ['milestone'], claims: ['arr_claim'] });
  const [open, setOpen] = useState<StepOpen | null>(null), [apply, setApply] = useState(!!start), [act, setAct] = useState<Act | null>(null), [ended, setEnded] = useState(false);
  const mine = (data?.units ?? []).filter((u) => u.mine).sort((a, b) => a.code.localeCompare(b.code)), live = mine.filter((u) => u.unit_status === 'active');
  useToolbar({ status: data ? t('{0} 个研究单元', { 0: live.length }) : undefined, primary: <Button main href={researchHref('apply', 'new')}>{t('申请研究单元')}</Button> }, [!!data, live.length]);
  if (!data) return <Loading error={error} rows={4} />;
  const stage = stagesOf(data), own = live.filter((u) => u.owner_id === me.id), join = live.filter((u) => u.owner_id !== me.id), past = mine.filter((u) => u.unit_status === 'ended');
  const apps = data.apps.filter((a) => a.mine && a.proposed);
  const close = () => { setApply(false); if (start) history.replaceState(history.state, '', '/research'); };
  const topic = (u: ResearchUnit) => u.topic_name ?? t('未挂课题'), draft = (u: ResearchUnit) => (u.snapshot_in ? t('本期已交') : t('本期未交'));
  const asUnit = (u: ResearchUnit) => ({ id: u.id, name: u.name, owner_id: u.owner_id, owner_name: u.owner_name, aldine_main: u.aldine_main });
  // 分给自己的：先办到期早的。填担保表的期限、「不能担保」都在这一行
  const jobs = data.claims.filter((c) => c.sponsor_id === me.id && c.reg_id && data.cycles.some((x) => x.name === c.cycle && x.live)).sort((a, b) => Number(b.can_decline) - Number(a.can_decline) || (a.form_due ?? '9').localeCompare(b.form_due ?? '9'));
  const outside = data.regs.filter((r) => !r.project_id && r.created_by_name === me.name && r.live);
  const row = (u: ResearchUnit) => {
    // 行上只有一件：阶段稿和投稿那一步，先截止的在前；没有更急的才出「申请投稿」
    const now = unitAct(data.regs, data.cycles, u.id), act = now?.kind === 'edit' ? null : now, todo = !u.snapshot_in, step = !!act && (!todo || (act.kind !== 'apply' && subFirst(act, draftBy(day(u.period_start)))));
    return <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), draft(u), stage(u.id).text, act?.kind === 'apply' && act.pools.map(applyLine).join(t('；'))].filter(Boolean).join(' · ')}>
      {step ? <StepButton act={act} unit={asUnit(u)} onOpen={setOpen} /> : todo ? <Button href={unitHref(u.id, 'history')}>{t('交阶段稿')}</Button> : null}</ListRow>;
  };
  return <Page>
    <SectionHead>{t('我负责的')}</SectionHead>
    {own.length ? <Group>{own.map(row)}</Group> : <Empty action={<Button href={researchHref('apply', 'new')}>{t('申请研究单元')}</Button>}>{t('你现在没有负责的研究单元。')}</Empty>}
    {join.length > 0 && <><SectionHead>{t('我参与的')}</SectionHead><Group>{join.map((u) => <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), u.owner_name, draft(u), stage(u.id).text].filter(Boolean).join(' · ')} />)}</Group></>}
    {jobs.length > 0 && <><SectionHead>{t('我担保和互审的')}</SectionHead><Group>{jobs.map((c) => <ListRow key={c.id} href={`#${at(c.reg_id!)}`} title={c.title ?? c.unit_name} value={claimState(c)}
      sub={[revName(c.reviewer_mode), c.pool_title, c.status === 'agreed' && c.form_due && t('北京时间 {0} 前到 OpenReview 填好担保表', { 0: bjAt(c.form_due) })].filter(Boolean).join(' · ')}>{c.can_decline ? <Button onClick={() => setAct(declineAct(c))}>{isAuthor(c.reviewer_mode) ? t('不能互审') : t('不能担保')}</Button> : null}</ListRow>)}</Group></>}
    {outside.length > 0 && <><SectionHead>{t('中心以外的投稿')}</SectionHead><Group>{outside.map((r) => <ListRow key={r.id} href={`#${at(r.id)}`} title={r.title} sub={[r.pool_title, stepLine(r)].join(' · ')} />)}</Group></>}
    {apps.length > 0 && <><SectionHead>{t('我申请的')}</SectionHead><Group>{apps.map((a) => <ListRow key={a.id} href={researchHref('apply', a.id)} title={a.name} sub={[t('立项'), a.parent_name, day(a.applied_at).slice(5)].join(' · ')} value={unitStage(a)[0]} />)}</Group></>}
    {past.length > 0 && <Group className="mt-4"><Fold title={t('已结束')} value={t('{0} 个', { 0: past.length })} open={ended} onToggle={() => setEnded(!ended)}>{past.map((u) => <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), stage(u.id).text].filter(Boolean).join(' · ')} />)}</Fold></Group>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    <StepHost open={open} cycles={data.cycles} onClose={() => setOpen(null)} onDone={reload} />
    {apply && own.length > 0 && openPools(data.cycles).length > 0 && <PickAndApply units={own.map(asUnit)} cycles={data.cycles} regs={data.regs} onClose={close} onDone={reload} />}
  </Page>;
}
