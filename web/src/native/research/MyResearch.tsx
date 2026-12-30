// 科研 › 研究：只有自己的。正在收投稿的投稿池、我负责的、我参与的、我申请的，一行一个，行上只有下一步要做的那一件。
// 全中心的目录在后台；别人的研究单元从搜索（⌘K）和会议进去。
import { useState } from 'react';
import { useViews, type Achievement, type Me, type Milestone, type ResearchUnit, type Submission, type UnitApply } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import { researchHref } from '../../nav';
import { unitHref } from '../../unitBasics';
import { unitStage } from '../../pages/Apply';
import type { ArrCycle } from '../../arr';
import { useToolbar } from '@/app/Toolbar';
import { Button, Empty, Fold, Group, ListRow, Loading, Page, SectionHead } from '../kit';
import { draftBy, freePools, openPools, subFirst, unitAct } from '../outcome/applyCore';
import { PickAndApply, StepButton, StepHost, type StepOpen } from '../outcome/Apply';
import { poolWhen } from '../outcome/ArrForm';
import { poolAt, type ArrReg } from '../outcome/arrText';
import { stagesOf } from './stage';

type Views = { units: ResearchUnit[]; apps: UnitApply[]; regs: ArrReg[]; cycles: ArrCycle[]; subs: Submission[]; achs: Achievement[]; ms: Milestone[] };
export function MyResearch({ me, start }: { me: Me; start?: string | null }) {
  const { data, error, reload } = useViews<Views>({ units: ['research_unit', { mine: 'true' }], apps: ['unit_apply'], regs: ['arr_registration'], cycles: ['arr_cycle'], subs: ['submission'], achs: ['achievement'], ms: ['milestone'] });
  const [open, setOpen] = useState<StepOpen | null>(null), [apply, setApply] = useState<{ pool?: string } | null>(start ? { pool: start === '1' ? undefined : start } : null), [ended, setEnded] = useState(false);
  const mine = (data?.units ?? []).filter((u) => u.mine).sort((a, b) => a.code.localeCompare(b.code)), live = mine.filter((u) => u.unit_status === 'active');
  useToolbar({ status: data ? t('{0} 个研究单元', { 0: live.length }) : undefined, primary: <Button main href={researchHref('apply', 'new')}>{t('申请研究单元')}</Button> }, [!!data, live.length]);
  if (!data) return <Loading error={error} rows={4} />;
  const stage = stagesOf(data), own = live.filter((u) => u.owner_id === me.id), join = live.filter((u) => u.owner_id !== me.id), past = mine.filter((u) => u.unit_status === 'ended');
  const pools = own.length ? openPools(data.cycles) : [], apps = data.apps.filter((a) => a.mine && a.proposed);
  const close = () => { setApply(null); if (start) history.replaceState(history.state, '', '/research'); };
  const topic = (u: ResearchUnit) => u.topic_name ?? t('未挂课题'), draft = (u: ResearchUnit) => (u.snapshot_in ? t('本期已交') : t('本期未交'));
  const asUnit = (u: ResearchUnit) => ({ id: u.id, name: u.name, owner_id: u.owner_id, owner_name: u.owner_name, aldine_main: u.aldine_main });
  // 能登记中心以外投稿的人自己没有研究单元，也要找得到
  const outside = !own.length && data.cycles.some((c) => c.live && !c.over && c.can_outside);
  const row = (u: ResearchUnit) => {
    // 行上只有一件：阶段稿和投稿那一步，先截止的在前；没有更急的才出「申请投稿」
    const now = unitAct(data.regs, data.cycles, u.id), act = now?.kind === 'edit' ? null : now, todo = !u.snapshot_in, step = !!act && (!todo || (act.kind !== 'apply' && subFirst(act, draftBy(day(u.period_start)))));
    return <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), draft(u), stage(u.id).text].filter(Boolean).join(' · ')}>
      {step ? <StepButton act={act} unit={asUnit(u)} onOpen={setOpen} /> : todo ? <Button href={unitHref(u.id, 'history')}>{t('交阶段稿')}</Button> : null}</ListRow>;
  };
  return <Page>
    {pools.length > 0 && <><SectionHead note={t('北京时间')} actions={<Button kind="link" href="#/outcome/arr">{t('投稿申请')}</Button>}>{t('正在收投稿')}</SectionHead>
      <Group>{pools.map((c) => { const can = own.some((u) => freePools(data.cycles, data.regs, u.id).some((x) => x.name === c.name));
        return <ListRow key={c.name} href={`#${poolAt(c.name)}`} title={c.title} sub={poolWhen(c)} value={can ? undefined : t('都申请过了')}>{can ? <Button onClick={() => setApply({ pool: c.name })}>{t('申请')}</Button> : null}</ListRow>; })}</Group></>}
    {outside && <Group className="mb-4"><ListRow title={t('投稿申请')} href="#/outcome/arr" /></Group>}
    <SectionHead>{t('我负责的')}</SectionHead>
    {own.length ? <Group>{own.map(row)}</Group> : <Empty action={<Button href={researchHref('apply', 'new')}>{t('申请研究单元')}</Button>}>{t('你现在没有负责的研究单元。')}</Empty>}
    {join.length > 0 && <><SectionHead>{t('我参与的')}</SectionHead><Group>{join.map((u) => <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), u.owner_name, draft(u), stage(u.id).text].filter(Boolean).join(' · ')} />)}</Group></>}
    {apps.length > 0 && <><SectionHead>{t('我申请的')}</SectionHead><Group>{apps.map((a) => <ListRow key={a.id} href={researchHref('apply', a.id)} title={a.name} sub={[t('立项'), a.parent_name, day(a.applied_at).slice(5)].join(' · ')} value={unitStage(a)[0]} />)}</Group></>}
    {past.length > 0 && <Group className="mt-4"><Fold title={t('已结束')} value={t('{0} 个', { 0: past.length })} open={ended} onToggle={() => setEnded(!ended)}>{past.map((u) => <ListRow key={u.id} href={unitHref(u.id)} title={u.name} sub={[topic(u), stage(u.id).text].filter(Boolean).join(' · ')} />)}</Fold></Group>}
    <StepHost open={open} cycles={data.cycles} onClose={() => setOpen(null)} onDone={reload} />
    {apply && own.length > 0 && <PickAndApply pool={apply.pool && pools.some((c) => c.name === apply.pool) ? apply.pool : undefined} units={own.map(asUnit)} cycles={data.cycles} regs={data.regs} onClose={close} onDone={reload} />}
  </Page>;
}
