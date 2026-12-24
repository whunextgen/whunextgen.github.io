// 一个人的「经过」：按时间列出每一段（学校身份、参与方式、聘期、身份、研究单元、岗位），起始日不详的在最前。
// 更正过的写明，更正前的记录默认收起，点开后接在更正后的那一段下面，划线、写着原因。
import { useState } from 'react';
import { cn } from 'cn';
import { t } from '../../i18n';
import { Group } from '../group';
import type { ListAct } from '../list';
import { Blank, Btn, SectionHead } from '../split';
import { fixAct } from './personActs';
import { PARTS, during, type PersonRow, type Span, type SpanPart } from './data';

const ORDER = Object.keys(PARTS) as SpanPart[];
const byTime = (a: Span, b: Span) => (a.start_on ?? '').localeCompare(b.start_on ?? '') || ORDER.indexOf(a.part) - ORDER.indexOf(b.part);

export function Spans({ who, rows, edit, setAct, head }: { who: Pick<PersonRow, 'id' | 'name'>; rows: Span[]; edit: boolean; setAct: (a: ListAct) => void; head: boolean }) {
  const [open, setOpen] = useState(false);
  const old = new Map(rows.filter((s) => s.voided).map((s) => [s.id, s])), replaced = new Set(rows.map((s) => s.replaces));
  const before = (s: Span): Span[] => { const b = s.replaces ? old.get(s.replaces) : undefined; return b ? [b, ...before(b)] : []; };   // 更正过几次的，一次一行
  const tops = rows.filter((s) => !s.voided || (open && !replaced.has(s.id))).sort(byTime);
  const shown = tops.flatMap((s) => (open ? [s, ...before(s)] : [s]));
  const toggle = old.size > 0 && <Btn onClick={() => setOpen(!open)}>{open ? t('收起更正前的记录') : t('看更正前的记录（{n}）', { n: old.size })}</Btn>;
  if (!head && !rows.length) return <Blank>{t('还没有记录。')}</Blank>;
  if (!rows.length) return null;
  return <>
    {head ? <SectionHead note={t('{n} 段', { n: rows.length - old.size })} actions={toggle || undefined}>{t('经过')}</SectionHead> : toggle && <div className="mb-3">{toggle}</div>}
    <Group>{shown.map((s) => <div key={s.part + s.id} className={cn('flex items-start gap-x-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0', s.voided && 'bg-[var(--zz-fill)]')}>
      <span className="min-w-0 flex-1 md:flex md:gap-3">
        <span className="block shrink-0 text-small text-muted-foreground tabular-nums md:w-46 md:pt-0.5 md:text-sub">{during(s)}</span>
        <span className="block min-w-0 md:flex-1"><span className={cn('block text-body break-words', s.voided && 'text-muted-foreground line-through')}>{s.label || t('没有写明')}</span>
          <span className="block text-small break-words text-muted-foreground">{[PARTS[s.part], s.detail, !s.voided && s.replaces && t('更正过'), s.voided && t('更正前的记录，原因：{0}', { 0: s.void_note ?? '' })].filter(Boolean).join(' · ')}</span></span>
      </span>
      {edit && !s.voided && ['school', 'mode', 'term'].includes(s.part) && <Btn onClick={() => setAct(fixAct(who, s))}>{t('更正')}</Btn>}
    </div>)}</Group>
  </>;
}
