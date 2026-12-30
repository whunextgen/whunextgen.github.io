// 投稿这一步的入口：研究单元页、研究页「我负责的」、搜索，都从这里开表。
//   StepButton 一个研究单元现在的投稿动作：还没申请的写「申请投稿」，有在办申请的写它差的那一步；没有要做的不出现
//              要补齐的不弹表，到研究单元的「投稿和成果」里填
//   StepHost   点了以后打开的表，一次一个
import { useState } from 'react';
import { t } from '../../i18n';
import type { ArrCycle } from '../../arr';
import { unitHref } from '../../unitBasics';
import { Button, FormSheet, Group, ListRow, MenuButton } from '../kit';
import { freePools, openPools, type Next, type UnitAct } from './applyCore';
import { ApplyForm, NEXT_NAME, poolWhen, RegStep, type ApplyUnit } from './ArrForm';
import type { ArrReg } from './arrText';

export type StepOpen = { kind: 'apply'; unit: ApplyUnit; pool: string } | { kind: Next; reg: ArrReg };
export function StepButton({ act, unit, onOpen, main }: { act: UnitAct<ArrReg, ArrCycle>; unit: ApplyUnit; onOpen: (o: StepOpen) => void; main?: boolean }) {
  if (!act) return null;
  if (act.kind === 'fill' && act.reg.project_id) return <Button main={main} href={unitHref(act.reg.project_id, 'outcome')}>{NEXT_NAME.fill}</Button>;
  if (act.kind !== 'apply') return <Button main={main} onClick={() => onOpen({ kind: act.kind, reg: act.reg })}>{NEXT_NAME[act.kind]}</Button>;
  if (act.pools.length === 1) return <Button main={main} onClick={() => onOpen({ kind: 'apply', unit, pool: act.pools[0].name })}>{t('申请投稿')}</Button>;
  return <MenuButton main={main} label={t('申请投稿')} acts={act.pools.map((c) => ({ label: c.title, sub: poolWhen(c), onClick: () => onOpen({ kind: 'apply', unit, pool: c.name }) }))} />;
}
export function StepHost({ open, cycles, onClose, onDone }: { open: StepOpen | null; cycles: ArrCycle[]; onClose: () => void; onDone: () => void }) {
  if (!open) return null;
  if (open.kind === 'apply') return <ApplyForm key={`${open.pool}:${open.unit.id}`} unit={open.unit} pool={open.pool} onClose={onClose} onDone={onDone} />;
  return <RegStep r={open.reg} kind={open.kind} items={cycles.find((c) => c.name === open.reg.cycle)?.rules.items ?? []} onClose={onClose} onDone={onDone} />;
}

/** 从搜索里的「申请投稿」开始：几个会在收的先选会，几个研究单元的先选研究单元，只有一个的不问 */
export function PickAndApply({ units, cycles, regs, onClose, onDone }: { units: ApplyUnit[]; cycles: ArrCycle[]; regs: ArrReg[]; onClose: () => void; onDone: () => void }) {
  // 打开时就定下来能选什么：提交以后数据会重取，不能因此把「已提交」换掉
  const [can] = useState(() => openPools(cycles).map((c) => ({ c, us: units.filter((u) => freePools(cycles, regs, u.id).some((x) => x.name === c.name)) }))), left = can.filter((x) => x.us.length);
  const [name, setName] = useState(() => (left.length === 1 ? left[0].c.name : '')), [unit, setUnit] = useState<ApplyUnit | null>(null);
  const at = can.find((x) => x.c.name === name), pick = unit ?? (at?.us.length === 1 ? at.us[0] : null);
  if (at && pick) return <ApplyForm unit={pick} pool={name} onClose={onClose} onDone={onDone} />;
  if (!at) return <FormSheet open onClose={onClose} title={t('申请投稿')} description={t('投哪一个？时间都是北京时间')}><Group>{can.map(({ c, us }) => <ListRow key={c.name} title={c.title} sub={poolWhen(c)} dim={!us.length} value={us.length ? undefined : t('都申请过了')} onClick={us.length ? () => setName(c.name) : undefined} />)}</Group></FormSheet>;
  return <FormSheet open onClose={onClose} title={t('申请投 {0}', { 0: at.c.venue })} description={t('哪个研究单元？')}><Group>{at.us.length ? at.us.map((u) => <ListRow key={u.id} title={u.name} onClick={() => setUnit(u)} />) : <ListRow title={t('你负责的研究单元都申请过了。')} />}</Group></FormSheet>;
}
