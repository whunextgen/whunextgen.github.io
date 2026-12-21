// 提交支出申请（原生版）：规则、接口与 pages/Requests.tsx 的 NewRequest 相同——按课题预算（submit_line_request）、按经费卡（submit_request）、分摊（submit_split）
import { useState, type FormEvent } from 'react';
import { rpc, subjectsOf, type BudgetYear, type CardPick, type ExpenseType, type LinePick, type Project, type Subject } from '../../api';
import { PATHS } from '../../pages/Requests';
import { STAGE_TEXT } from '../../pages/Budget';
import { day, money, num, today } from '../../ui';
import { t, tn } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Money } from '../kit';
import { Note, Section, Sel } from './shared';

interface LineSubmit { ok: boolean; id?: string; ids?: string[]; split?: boolean; code?: string; label?: string; reason?: string; holders: { id: string; name: string }[]; task_ids?: string[] }
interface Part { card_id: string; subject_id: string; amount: string }
const blank = (): Part => ({ card_id: '', subject_id: '', amount: '' });
const SYSTEM_TYPES = new Set(['在途补登', '学校明细账', '旧门户导入']);

export function NewRequest({ cards, subjects, types, picks, units, canCard, onDone }: { cards: CardPick[]; subjects: Subject[]; types: ExpenseType[]; picks: LinePick[]; units: Project[]; canCard: boolean; onDone: (msg: string) => void }) {
  const usable = cards.filter((c) => c.status === 'active');
  const [v, setV] = useState({ card_id: '', subject_id: '', expense_type_id: '', title: '', amount: '', eta_date: '', path: '', emergency: false });
  const [split, setSplit] = useState(false);
  const [byLine, setByLine] = useState(picks.length > 0);
  const [line, setLine] = useState({ project: '', id: '' });
  const [item, setItem] = useState('');
  const pickedLine = picks.find((x) => x.id === line.id);
  const [unit, setUnit] = useState('');
  const myUnits = units.filter((u) => u.parent_id === line.project);
  const projects = [...new Map(picks.map((x) => [x.project_id, x])).values()].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const [parts, setParts] = useState<Part[]>([blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [block, setBlock] = useState<LineSubmit | null>(null);
  const card = usable.find((c) => c.id === v.card_id);
  const subsOf = (cardId: string) => { const c = usable.find((x) => x.id === cardId); return subjectsOf(subjects, c); };
  const choosable = types.filter((tv) => !SYSTEM_TYPES.has(tv.name) && (canCard || !tv.finance_only));
  const type = types.find((tv) => tv.id === v.expense_type_id);
  const financeOnly = !!type?.finance_only;
  const blocked = financeOnly && !canCard;
  const held = byLine && !!pickedLine?.hold_note;   // 学校驳回后待重放的行暂停提新支出（0641），原因写在预算行下面
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const setPart = (i: number, patch: Partial<Part>) => setParts(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const total = parts.reduce((s, p) => s + num(p.amount), 0);
  const cutoff = (split ? parts.map((p) => usable.find((c) => c.id === p.card_id)) : [card]).filter(Boolean).map((c) => day(c!.cutoff_date)).sort()[0];
  const cardOpts = usable.map((c): [string, string] => [c.id, `${c.name}${t('（截止 {0}）', { 0: day(c.cutoff_date) })}`]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // shadcn 的下拉不走浏览器的必填检查，这里补上
    const need: [boolean, string][] = byLine ? [[!line.project, t('课题')], [!line.id, t('预算行')], [!!pickedLine?.asset && !item, t('资源计划里的哪一项')]]
      : split ? parts.flatMap((p, i): [boolean, string][] => [[!p.card_id, t('第 {0} 项经费卡', { 0: i + 1 })], [!p.subject_id, t('第 {0} 项科目', { 0: i + 1 })]])
      : [[!v.card_id, t('经费卡')], [!v.subject_id, t('科目')]];
    const miss = [...need, [!v.expense_type_id, t('支出类型')] as [boolean, string]].find(([m]) => m);
    if (miss) { setError(t('请选择{0}', { 0: miss[1] })); return; }
    setBusy(true); setError(''); setBlock(null);
    const path = v.path || type?.required_path || null;
    try {
      if (byLine) {
        const res = (await rpc('submit_line_request', { line_id: line.id, expense_type_id: v.expense_type_id, title: v.title, amount: v.amount, eta_date: v.eta_date, emergency: v.emergency, path, unit_id: unit || null, item_id: pickedLine?.asset ? item || null : null })) as LineSubmit | null;
        if (res && res.ok === false) { setBlock(res); setBusy(false); return; }
        onDone(t('已提交：{title}，{0}，计入「{1}」预算。先由{2}确认，再由财务岗核对；超出预算行的另由中心负责人审批。当前环节可在下方列表查看。', { title: v.title, 0: money(v.amount), 1: picks.find((x) => x.id === line.id)?.project_name ?? '', 2: unit ? t('研究单元负责人') : t('课题负责人') })
          + (res?.split ? t('这一行的预算分放在几张经费卡上，已按卡拆成 {0} 笔。', { 0: res.ids?.length ?? 2 }) : ''));
      } else if (split) {
        await rpc('submit_split', { expense_type_id: v.expense_type_id, title: v.title, eta_date: v.eta_date, path,
          parts: parts.map((p) => ({ card_id: p.card_id, subject_id: p.subject_id, amount: Math.round(num(p.amount) * 100) / 100 })) });
        onDone(t('已提交：{title}，分摊 {length} 项，合计 {0}。后续逐笔确认、核对。', { title: v.title, length: parts.length, 0: money(total) }));
      } else {
        await rpc('submit_request', { ...v, path });
        onDone(t('已提交：{title}，{0}。待研究单元负责人确认、财务岗核对。', { title: v.title, 0: money(v.amount) }));
      }
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Section title={t('提交支出申请')} hint={byLine ? t('先申请、后支出。钱都从课题的预算行出：选课题和预算行（必填），再选哪个研究单元在用（选填；不选就是课题自身的开销），经费来源由财务岗安排。仅可在本人所在名单的课题或研究单元内提交。选了研究单元的先由研究单元负责人确认，没选的先由课题负责人确认，再由财务岗核对；超出该预算行的不拦截，标明超出金额，另由中心负责人审批。')
      : t('先申请、后支出。提交时按可报销规则、可用额度、单据截止日和采购路径检查，不符合的将说明原因。')}>
      <form onSubmit={submit} className="space-y-4">
        {picks.length > 0 && canCard && <div role="group" className="inline-flex flex-wrap gap-1 rounded-lg bg-secondary p-1">
          <Button type="button" size="sm" variant={byLine ? 'outline' : 'ghost'} aria-pressed={byLine} onClick={() => { setByLine(true); setSplit(false); }}>{t('按课题预算')}</Button>
          <Button type="button" size="sm" variant={!byLine ? 'outline' : 'ghost'} aria-pressed={!byLine} onClick={() => setByLine(false)}>{t('未列入年度预算，按经费卡')}</Button></div>}
        <FieldGroup className="grid gap-4 md:grid-cols-2">
          {byLine && <>
            <Field><FieldLabel htmlFor="nr-project">{t('课题')}</FieldLabel>
              <Sel id="nr-project" required value={line.project} onChange={(x) => { setLine({ project: x, id: '' }); setUnit(''); }} options={projects.map((x) => [x.project_id, `${x.project_code} ${x.project_name}`])} /></Field>
            <Field><FieldLabel htmlFor="nr-line">{t('预算行')}</FieldLabel>
              <Sel id="nr-line" required disabled={!line.project} placeholder={line.project ? t('请选择') : t('请先选择课题')} value={line.id} onChange={(x) => { setLine({ ...line, id: x }); setItem(''); }}
                options={picks.filter((x) => x.project_id === line.project).map((x) => [x.id, `${x.category_name} · ${x.purpose}${x.remaining != null ? t('（剩余 {0}）', { 0: money(x.remaining) }) : ''}${x.hold_note ? t('（暂停）') : ''}`])} />
              {pickedLine && (pickedLine.block || pickedLine.issued_at) && <FieldDescription data-block={pickedLine.block ? '1' : undefined}>{[pickedLine.issued_at && t('{0} 核算完成', { 0: day(pickedLine.issued_at) }), pickedLine.block].filter(Boolean).join(t('；'))}</FieldDescription>}</Field>
            {pickedLine?.asset && <Field><FieldLabel htmlFor="nr-item">{t('资源计划里的哪一项')}</FieldLabel>
              <Sel id="nr-item" required value={item} onChange={setItem} placeholder={(pickedLine.items ?? []).length > 0 ? t('请选择') : t('资源计划还没有填，请课题负责人先在课题页填上')}
                options={(pickedLine.items ?? []).map((i) => [i.id, `${i.name}${i.spec ? `（${i.spec}）` : ''} × ${num(i.qty)}${i.received ? t('（已到货）') : ''}`])} /></Field>}
            {myUnits.length > 0 && <Field><FieldLabel htmlFor="nr-unit">{t('在用的研究单元（选填）')}</FieldLabel>
              <Sel id="nr-unit" value={unit} onChange={setUnit} blank={t('不指定（课题自身的开销）')} options={myUnits.map((u) => [u.id, `${u.code} ${u.name}`])} /></Field>}
          </>}
          {!byLine && !split && <>
            <Field><FieldLabel htmlFor="nr-card">{t('经费卡')}</FieldLabel>
              <Sel id="nr-card" required value={v.card_id} onChange={(x) => set({ card_id: x, subject_id: '' })} options={cardOpts} /></Field>
            <Field><FieldLabel htmlFor="nr-subject">{t('科目')}</FieldLabel>
              <Sel id="nr-subject" required disabled={!card} placeholder={card ? t('请选择') : t('请先选择经费卡')} value={v.subject_id} onChange={(x) => set({ subject_id: x })} options={subsOf(v.card_id).map((s) => [s.id, s.name])} /></Field>
          </>}
          <Field><FieldLabel htmlFor="nr-type">{t('支出类型')}</FieldLabel>
            <Sel id="nr-type" required value={v.expense_type_id} onChange={(x) => set({ expense_type_id: x })} options={choosable.map((tv) => [tv.id, tv.name])} />
            {choosable.length === 0 && <FieldDescription>{t('财务岗还没有登记支出类型（如 API 充值、国内差旅），请联系财务岗在「采购与报销要求」中登记。')}</FieldDescription>}</Field>
          {financeOnly && <Note tone={blocked ? 'warn' : ''} className="md:col-span-2">{blocked
            ? <>{tn('「{name}」由财务岗统一办理：中心的接口账户由财务岗充值，课题不提交这类支出。使用接口额度请到「资源申领」点「申请接口额度」，计入课题预算、不动经费卡。', { name: type!.name })} <a className="text-brand underline" href="#/resource">{t('去资源申领')}</a></>
            : <>{tn('「{name}」仅由财务岗办理：从经费卡付款，到账后在资源页把这笔充值入库为额度。', { name: type!.name })}</>}</Note>}
          <Field className="md:col-span-2"><FieldLabel htmlFor="nr-title">{t('事项')}</FieldLabel><Input id="nr-title" required maxLength={200} value={v.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          {!split && <Field><FieldLabel htmlFor="nr-amount">{t('金额（元）')}</FieldLabel><Input id="nr-amount" required type="number" inputMode="decimal" min="0.01" step="0.01" value={v.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>}
          <Field><FieldLabel htmlFor="nr-eta">{t('预计学校入账日')}</FieldLabel><Input id="nr-eta" required type="date" min={today()} max={byLine ? undefined : cutoff} value={v.eta_date} onChange={(e) => set({ eta_date: e.target.value })} /></Field>
          <Field><FieldLabel htmlFor="nr-path">{t('采购路径')}</FieldLabel>
            <Sel id="nr-path" value={type?.required_path ?? v.path} disabled={!!type?.required_path} onChange={(x) => set({ path: x })} blank={t('不涉及采购')} options={PATHS.map((p) => [p, t(p)])} /></Field>
        </FieldGroup>
        <div className="space-y-2.5">
          {!byLine && <Field orientation="horizontal"><Checkbox id="nr-split" checked={split} onCheckedChange={(c) => { setSplit(!!c); if (c) set({ emergency: false }); }} /><FieldLabel htmlFor="nr-split" className="font-normal">{t('一笔支出分摊至多张经费卡或多个科目')}</FieldLabel></Field>}
          {!split && <Field orientation="horizontal"><Checkbox id="nr-emg" checked={v.emergency} onCheckedChange={(c) => set({ emergency: !!c })} /><FieldLabel htmlFor="nr-emg" className="font-normal">{t('使用紧急通道（事后补批，设单笔和全年上限）')}</FieldLabel></Field>}
        </div>
        {split && !byLine && (
          <div className="space-y-3 rounded-xl border bg-secondary/30 p-3">
            <p className="text-[13px] text-muted-foreground">{t('各分摊项分别按对应经费卡的规则和可用额度检查，任一项不通过则整笔不予提交。涉及采购的，各项共用一条采购，直采 5 万上限按合计金额计算。')}</p>
            {parts.map((p, i) => (
              <div key={i} className="grid gap-2 rounded-lg border bg-card p-2.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9rem_auto] md:items-center">
                <Sel required value={p.card_id} onChange={(x) => setPart(i, { card_id: x, subject_id: '' })} options={cardOpts} placeholder={t('第 {0} 项经费卡', { 0: i + 1 })} />
                <Sel required disabled={!p.card_id} value={p.subject_id} onChange={(x) => setPart(i, { subject_id: x })} placeholder={p.card_id ? t('第 {0} 项科目', { 0: i + 1 }) : t('请先选择经费卡')} options={subsOf(p.card_id).map((s) => [s.id, s.name])} />
                <Input required type="number" inputMode="decimal" min="0.01" step="0.01" aria-label={t('第 {0} 项金额', { 0: i + 1 })} placeholder={t('金额（元）')} value={p.amount} onChange={(e) => setPart(i, { amount: e.target.value })} />
                <div className="flex justify-end">{parts.length > 2 && <Button type="button" size="sm" variant="ghost" className="text-bad" onClick={() => setParts(parts.filter((_, j) => j !== i))}>{t('移除')}</Button>}</div>
              </div>))}
            <div className="flex items-center justify-between text-sm">
              {parts.length < 6 ? <Button type="button" size="sm" variant="outline" onClick={() => setParts([...parts, blank()])}>{t('新增分摊项')}</Button> : <span />}
              <span>{t('合计')} <b><Money v={total} /></b></span>
            </div>
          </div>
        )}
        {error && <Note tone="bad" role="alert">{error}</Note>}
        {block && <Note tone="warn" role="alert"><span data-block-code={block.code}><b>{t('没有提交：{0}', { 0: block.label })}</b> {block.reason}</span>
          {block.holders.length > 0 && <div className="mt-1 text-xs text-muted-foreground">{(block.task_ids ?? []).length > 0
            ? t('已转给 {0} 办理（建了任务）。办好后再提交。', { 0: block.holders.map((h) => h.name).join(t('、')) })
            : t('办理人：{0}', { 0: block.holders.map((h) => h.name).join(t('、')) })}</div>}</Note>}
        <div className="flex justify-end"><Button type="submit" disabled={busy || blocked || held} title={blocked ? t('这类支出由财务岗统一办理；使用接口额度请到资源申领') : held ? t('这一行暂停提新支出：学校驳回，等财务岗重放') : undefined} className="w-full md:w-auto">{busy ? t('提交中…') : t('提交申请')}</Button></div>
      </form>
    </Section>
  );
}

// 没有可选的预算行时说明原因（与 pages/Requests.tsx 同）
export function noLineReason(years: BudgetYear[]) {
  const now = Number(today().slice(0, 4));
  if (years.some((y) => y.year === now && y.stage === 'issued')) return t('本人当前不在任何已下达预算的课题或研究单元的成员名单内，无法提交支出申请。请课题负责人或研究单元负责人在「研究目录」里对应的课题页、研究单元页把本人加入名单；加入后即可选择预算行。');
  const next = [...years].sort((a, b) => a.year - b.year).find((y) => y.year >= now && y.stage !== 'closed');
  return t('本人所在的课题还没有已下达的年度预算，或本人不在已下达课题的研究单元成员名单内，暂不能按课题预算提交支出申请。{0}课题的额度在下达之前只是核定数。急需支出的，请联系财务岗。', { 0: next ? t('{year} 年度预算目前为「{0}」，按课题下达：课题负责人提交预算明细，财务岗审核通过即下达，之后就能提交；', { year: next.year, 0: STAGE_TEXT[next.stage] }) : '' });
}
