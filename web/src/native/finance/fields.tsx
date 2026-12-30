// 经费卡、项目的每一格：列表里点格子、卡页和项目页点一行、选几张一起改，用的是同一份（同人员名单）。存走 finedit：只传改了的那一格，规则都在后台。
import { useState, type MouseEvent, type ReactNode } from 'react';
import { cn } from 'cn';
import { saveEdit } from '../../finedit';
import type { Card, FundProject, Template, User } from '../../api';
import { CLOSE_RULE, END_RULE, END_RULE_CHOICES, FUND_KIND, FUND_SOURCE, ROLE, cardGranted, day, money, num } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FormSheet, notify, type Field } from '../kit';
import { Group, GroupRow } from '../group';
import { EditCell, MiniForm, eachOf, type BatchDone } from './cell';

type Vals = Record<string, string>;
const n0 = (v: string | number | null | undefined) => (v != null ? String(num(v)) : ''), d0 = (v: string | null | undefined) => (v ? day(v) : '');

// ---------- 经费卡 ----------
export type CardKey = 'card_no' | 'name' | 'applied' | 'granted' | 'start_date' | 'cutoff_date' | 'settle_date' | 'end_rule' | 'rule_note' | 'received' | 'priority' | 'pooled';
/** 这张卡现在的各格，写法同后台 finance_cells */
export const cardNow = (c: Card): Record<CardKey, string> => ({ card_no: c.card_no, name: c.name, applied: n0(c.applied), granted: n0(c.granted), start_date: d0(c.start_date), cutoff_date: d0(c.cutoff_date), settle_date: d0(c.settle_date),
  end_rule: c.end_rule, rule_note: c.rule_note ?? '', received: n0(c.received), priority: n0(c.priority), pooled: String(c.pooled) });
export const saveCardCell = (c: Card, v: Vals) => saveEdit('card', c.card_id, cardNow(c), v);
interface Spec { label: string; field: Omit<Field, 'name' | 'label' | 'value'>; hint?: (c: Card, v: Vals) => ReactNode }
const CARD: Record<CardKey, Spec> = {
  card_no: { label: t('经费卡号'), field: {}, hint: () => t('按学校财务系统填写，同一下达年度内不得重复。') },
  name: { label: t('经费卡名称'), field: {}, hint: () => t('同一项目同年度有几张时用来区分，如直接费、间接费。') },
  applied: { label: t('申请数'), field: { type: 'number', required: false } },
  granted: { label: t('下达数'), field: { type: 'number', required: false }, hint: (c) => t('不含结转进来的。各科目已分 {0}，下达数不能低于它；空着就按各科目合计。', { 0: money(num(c.orig) - num(c.carried_in)) }) },
  start_date: { label: t('下达日'), field: { type: 'date' } },
  cutoff_date: { label: t('单据截止日'), field: { type: 'date' }, hint: (c, v) => (c.settle_date && v.cutoff_date > day(c.settle_date) ? t('比结清日 {0} 还晚，先把结清日往后改。', { 0: day(c.settle_date) }) : t('这一天以后不能再提单据。')) },
  settle_date: { label: t('结清日'), field: { type: 'date', required: false }, hint: (c, v) => (v.settle_date && v.settle_date < day(c.cutoff_date) ? t('不得早于单据截止日 {0}。', { 0: day(c.cutoff_date) }) : c.settle_date ? t('单据截止日 {0}。到结清日自动提交结清，中心负责人确认后结清。', { 0: day(c.cutoff_date) }) : t('建议填单据截止日 {0}，按实际的改。', { 0: day(c.cutoff_date) })) },
  end_rule: { label: t('到期处理'), field: { options: END_RULE_CHOICES } },
  rule_note: { label: t('备注'), field: { type: 'area', required: false } },
  received: { label: t('已到账'), field: { type: 'number', required: false }, hint: (c) => (c.fund_kind === 'horizontal' ? t('横向经费的支出不得超过已到账。') : t('只作记录，不限制支出。')) },
  priority: { label: t('下达优先级'), field: { type: 'number', required: false }, hint: () => t('填 1 到 99，数小的先用；空着按到期先后。') },
  pooled: { label: t('控制方式'), field: { options: [['false', t('按科目控制')], ['true', t('只控总额')]] }, hint: () => t('学校只管总额、不按科目控制的（明细账里「额度控制分类」为空），选只控总额。') },
};
// 一格里要填的。旧规则「结余上缴」已停用：改基本信息时要一起选新的到期处理，否则后台不收
const BASE: CardKey[] = ['card_no', 'name', 'start_date', 'cutoff_date', 'settle_date', 'rule_note'];
export function cardField(c: Card, k: CardKey): Field[] {
  const now = cardNow(c), s = CARD[k], old = !END_RULE_CHOICES.some(([r]) => r === c.end_rule);
  return [{ name: k, label: s.label, ...s.field, value: k === 'settle_date' ? now.settle_date || now.cutoff_date : old && k === 'end_rule' ? '' : now[k] },
    ...(old && BASE.includes(k) ? [{ name: 'end_rule', label: t('到期处理（原来的「结余上缴」已停用，选一种）'), options: END_RULE_CHOICES, value: '' }] : [])];
}
const cardText = (c: Card, k: CardKey): ReactNode => (k === 'granted' ? money(cardGranted(c)) : k === 'received' ? c.received != null && money(c.received) : k === 'applied' ? c.applied != null && money(c.applied)
  : k === 'end_rule' ? END_RULE[c.end_rule] : k === 'pooled' ? (c.pooled ? t('只控总额') : t('按科目控制')) : cardNow(c)[k]);
/** 一格。may：能不能改（财务岗、中心负责人，且卡没结清）；face：不按默认写法显示时用 */
export function CardCell({ c, k, may, done, face, note, right, col, clip }: { c: Card; k: CardKey; may: boolean; done: () => void; face?: ReactNode; note?: ReactNode; right?: boolean; col?: string; clip?: boolean }) {
  const s = CARD[k], raw = face ?? cardText(c, k), text = clip && raw ? <span className="line-clamp-1 max-w-56 whitespace-normal break-all" title={typeof raw === 'string' ? raw : undefined}>{raw}</span> : raw;
  return <EditCell col={col ?? k} name={c.name} label={s.label} text={text || (!may ? '—' : k === 'settle_date' && <span className="text-brand">{t('填结清日')}</span>)} note={note} right={right} blank={k === 'settle_date' && !c.settle_date}
    fields={may ? () => cardField(c, k) : undefined} hint={s.hint && ((v) => s.hint!(c, v))} save={async (v) => { await saveCardCell(c, v); done(); }} />;
}

// ---------- 项目 ----------
export type FundKey = 'name' | 'source' | 'fund_kind' | 'owner_id' | 'quota' | 'period' | 'school_no' | 'end_rule' | 'close_rule' | 'template_id' | 'note';
export const fundNow = (p: FundProject): Vals => ({ name: p.name, source: p.source ?? '', fund_kind: p.fund_kind ?? '', owner_id: p.owner_id ?? '', quota: n0(p.quota), period_start: d0(p.period_start), period_end: d0(p.period_end),
  template_id: p.template_id, end_rule: p.end_rule, close_rule: p.close_rule, note: p.note ?? '', school_no: p.school_no ?? '' });
const FUND: Record<FundKey, string> = { name: t('项目名称'), source: t('来源渠道'), fund_kind: t('经费性质'), owner_id: t('负责人'), quota: t('额度'), period: t('期限'), school_no: t('学校项目号'), end_rule: t('经费卡到期'), close_rule: t('项目结束'), template_id: t('科目模板'), note: t('备注') };
interface Lists { templates: Template[]; users: User[] }
function fundField(p: FundProject, k: FundKey, d: Lists): Field[] {
  const v = fundNow(p), one = (f: Omit<Field, 'name' | 'label' | 'value'>): Field[] => [{ name: k, label: FUND[k], value: v[k], ...f }];
  if (k === 'period') return [{ name: 'period_start', label: t('开始'), type: 'date', required: false, value: v.period_start }, { name: 'period_end', label: t('结束'), type: 'date', required: false, value: v.period_end }];
  if (k === 'owner_id') return one({ required: false, options: d.users.filter((u) => u.active).map((u): [string, string] => [u.id, t('{name}（{0}）', { name: u.name, 0: ROLE[u.role] })]) });
  if (k === 'template_id') return one({ options: d.templates.map((x): [string, string] => [x.id, x.name]) });
  if (k === 'quota') return one({ type: 'number', required: false });
  if (k === 'note') return one({ type: 'area', required: false });
  if (k === 'source') return one({ options: Object.entries(FUND_SOURCE) });
  if (k === 'fund_kind') return one({ options: Object.entries(FUND_KIND) });
  if (k === 'end_rule') return one({ options: END_RULE_CHOICES });
  if (k === 'close_rule') return one({ options: Object.entries(CLOSE_RULE) });
  return one(k === 'school_no' ? { required: false } : {});
}
const fundHint = (p: FundProject, k: FundKey) => (k === 'quota' ? t('按任务书或合同填。历年已下达 {0}，额度不能低于它。', { 0: money(p.granted) }) : k === 'school_no' ? t('学校财务系统里这个项目的编号，两个项目不能用同一个。')
  : k === 'fund_kind' || k === 'owner_id' ? t('名下在用的经费卡跟着改。') : k === 'end_rule' ? t('以后新开的经费卡默认按此；已开的在卡上改。') : k === 'close_rule' ? t('选结余上缴的，结题时额度剩余记为上缴数。') : undefined);
const fundText = (p: FundProject, k: FundKey): ReactNode => (k === 'period' ? (p.period_start || p.period_end) && t('{0} 至 {1}', { 0: day(p.period_start), 1: day(p.period_end) }) : k === 'quota' ? p.quota != null && money(p.quota) : k === 'source' ? p.source && FUND_SOURCE[p.source]
  : k === 'fund_kind' ? p.fund_kind && FUND_KIND[p.fund_kind] : k === 'owner_id' ? p.owner_name : k === 'end_rule' ? END_RULE[p.end_rule] : k === 'close_rule' ? CLOSE_RULE[p.close_rule] : k === 'template_id' ? p.template_name : p[k]);
/** 项目的一格：结了题的只有学校项目号还能改；开过卡的不能换科目模板 */
export function FundCell({ p, k, staff, data, done, face, right, col, clip, cards = 0 }: { p: FundProject; k: FundKey; staff: boolean; data: Lists; done: () => void; face?: ReactNode; right?: boolean; col?: string; clip?: boolean; cards?: number }) {
  const may = staff && (p.status === 'active' || k === 'school_no') && !(k === 'template_id' && cards > 0), raw = face ?? fundText(p, k);
  return <EditCell col={col ?? k} name={p.name} label={FUND[k]} text={(clip && raw ? <span className="line-clamp-1 max-w-56 whitespace-normal break-all" title={typeof raw === 'string' ? raw : undefined}>{raw}</span> : raw) || (may ? '' : '—')} right={right}
    note={staff && k === 'template_id' && cards > 0 && p.status === 'active' ? <span className="block text-small text-muted-foreground">{t('已开经费卡，不能换模板。')}</span> : undefined}
    fields={may ? () => fundField(p, k, data) : undefined} hint={fundHint(p, k)} save={async (v) => { await saveEdit('fund_project', p.id, fundNow(p), v); done(); }} />;
}
export const FUND_LABEL = FUND;

// ---------- 一行一样，点哪一行改哪一行 ----------
/** 能改的那一行整行可点（点到名字也算）；改不了的只写内容和原因 */
export function FactRows({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  const press = (e: MouseEvent<HTMLDivElement>) => { const at = e.target as Element; if (!e.currentTarget.contains(at) || at.closest('a, button')) return; e.currentTarget.querySelector<HTMLElement>('[data-fin-cell]')?.click(); };
  return <Group className={className}>{rows.filter(([, v]) => v != null && v !== false && v !== '').map(([k, v]) => <GroupRow key={k} onClick={press} className="items-start py-2 max-md:has-[[data-fin-cell]]:[&>span]:pt-1.5 has-[[data-fin-cell]]:cursor-pointer has-[[data-fin-cell]]:hover:bg-[var(--zz-fill)]">
    <span className="w-24 shrink-0 py-0.5 text-muted-foreground">{k}</span><div className="min-w-0 flex-1 py-0.5 break-words whitespace-pre-wrap">{v}</div></GroupRow>)}</Group>;
}

// ---------- 选几条一起改 ----------
/** 工具条上的一个按钮：点开填一次，选中的一条一条存，没改成的逐条写原因 */
export function BatchBtn<T>({ label, rows, name, fields, hint, run, done }: { label: string; rows: T[]; name: (r: T) => string; fields: Field[]; hint?: ReactNode; run: (r: T, v: Vals) => Promise<unknown>; done: (r: BatchDone) => void }) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false), title = t('{0}（{1} 条）', { 0: label, 1: rows.length });
  const body = open && <MiniForm blank ask fields={fields} hint={hint} submit={t('改这 {0} 条', { 0: rows.length })} save={async (v) => { const r = await eachOf(rows, name, (x) => run(x, v)); setOpen(false); if (!r.bad.length) notify.ok(t('办好 {0} 条', { 0: r.ok })); done(r); }} />;
  if (mobile) return <><Button type="button" className="h-11" onClick={() => setOpen(true)}>{label}</Button><FormSheet open={open} onClose={() => setOpen(false)} title={title}><div className="pt-1 pb-2">{body}</div></FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button type="button">{label}</Button></PopoverTrigger>{open && <PopoverContent align="end" aria-label={title} className="w-80 gap-3 rounded-xl p-3.5"><p className="text-sub font-semibold">{title}</p>{body}</PopoverContent>}</Popover>;
}
/** 选中几张经费卡能一起改的两样 */
export function CardBatch({ rows, done }: { rows: Card[]; done: (r: BatchDone) => void }) {
  const last = rows.reduce((x, c) => (day(c.cutoff_date) > x ? day(c.cutoff_date) : x), ''), name = (c: Card) => `${c.name} ${c.card_no}`;
  return <><BatchBtn label={t('改结清日')} rows={rows} name={name} run={saveCardCell} done={done} fields={[{ name: 'settle_date', label: t('结清日'), type: 'date', value: last }]} hint={t('先填的是选中的卡里最晚的单据截止日，按实际的改。')} />
    <BatchBtn label={t('改到期处理')} rows={rows} name={name} run={saveCardCell} done={done} fields={[{ name: 'end_rule', label: t('到期处理'), options: END_RULE_CHOICES }]} /></>;
}
export const DangerZone = ({ children, note }: { children: ReactNode; note?: ReactNode }) => <div className={cn('mt-10 flex flex-wrap items-center gap-3 border-t border-[var(--zz-sep)] pt-4')}>{children}{note && <span className="text-small text-muted-foreground">{note}</span>}</div>;
