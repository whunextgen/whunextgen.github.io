// 一个人的「经过」：每一段学校身份、参与方式、聘期、级别、研究单元、岗位，新的在上，起始日不详的在最后；分「现在」和「以前」，「以前」默认收起。
// 点一行更正这一段（级别、研究单元、岗位在各自的地方改，不可点）。更正过的写明；更正前的记录默认收起，点开后接在更正后的那一段下面，划线、写着原因。
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { t } from '../../i18n';
import { fixAct } from './personActs';
import { PARTS, tj, during, today, type PersonRow, type Span, type SpanPart } from './data';
import { type Act, Button, Empty, Group, SectionHead, ListRow } from '../kit';
import { DownIcon, NextIcon } from '../icons';

const ORDER = Object.keys(PARTS) as SpanPart[];
const byNew = (a: Span, b: Span) => (b.start_on ?? '').localeCompare(a.start_on ?? '') || ORDER.indexOf(a.part) - ORDER.indexOf(b.part);

export function Spans({ who, rows, edit, setAct, head }: { who: Pick<PersonRow, 'id' | 'name'>; rows: Span[]; edit: boolean; setAct: (a: Act) => void; head: boolean }) {
  const [open, setOpen] = useState(false), [past, setPast] = useState(false);
  if (!rows.length) return head ? null : <Empty>{t('还没有记录。')}</Empty>;
  const old = new Map(rows.filter((s) => s.voided).map((s) => [s.id, s])), replaced = new Set(rows.map((s) => s.replaces)), on = today();
  const before = (s: Span): Span[] => { const b = s.replaces ? old.get(s.replaces) : undefined; return b ? [b, ...before(b)] : []; };   // 更正过几次的，一次一行
  const live = rows.filter((s) => !s.voided).sort(byNew), over = (s: Span) => !!s.end_on && s.end_on.slice(0, 10) < on;
  const now = live.filter((s) => !over(s)), then = live.filter(over);
  const gone = open ? rows.filter((s) => s.voided && !replaced.has(s.id)).sort(byNew) : [];   // 写明本来就没有的，没有更正后的那一段可接，放在「以前」末尾
  const line = (s: Span) => {
    const can = edit && !s.voided && ['school', 'mode', 'term'].includes(s.part);
    const body = <span className="block md:flex md:gap-3">
        <span className="block shrink-0 text-small text-muted-foreground tabular-nums md:w-46 md:text-sub">{during(s)}</span>
        <span className="block min-w-0 md:flex-1"><span className={cn('block text-body break-words', s.voided && 'text-muted-foreground line-through')}>{tj(s.label) || t('没有写明')}</span>
          <span className="block text-small break-words text-muted-foreground">{[PARTS[s.part], tj(s.detail), !s.voided && s.replaces && t('更正过'), s.voided && t('更正前的记录，原因：{0}', { 0: s.void_note ?? '' })].filter(Boolean).join(' · ')}</span></span>
      </span>;
    return <ListRow key={s.part + s.id} title={body} className={s.voided ? 'bg-fill' : undefined} onClick={can ? () => setAct(fixAct(who, s)) : undefined} />;
  };
  const list = (xs: Span[]) => <Group>{xs.flatMap((s) => (open ? [s, ...before(s)] : [s])).map(line)}</Group>;
  const older = then.length + gone.length;
  const toggle = old.size > 0 && <Button onClick={() => { setOpen(!open); if (!open) setPast(true); }}>{open ? t('收起更正前的记录') : t('看更正前的记录（{n}）', { n: old.size })}</Button>;
  const title = 'px-1 text-sub font-semibold text-muted-foreground';
  return <>
    {head ? <SectionHead actions={toggle || undefined}>{t('经过')}</SectionHead> : toggle && <div className="mb-3">{toggle}</div>}
    <div className="space-y-4">
      {now.length > 0 && <section aria-label={t('现在')} className="space-y-2"><h4 className={title}>{t('现在')}</h4>{list(now)}</section>}
      {older > 0 && <section aria-label={t('以前')} className="space-y-2"><Button kind="quiet" aria-expanded={past} onClick={() => setPast(!past)} className="px-1 font-semibold text-muted-foreground max-md:px-1">
        {past ? <DownIcon aria-hidden className="size-4" /> : <NextIcon aria-hidden className="size-4" />}{t('以前')}<span className="font-normal tabular-nums">{t('{n} 段', { n: older })}</span></Button>{past && list([...then, ...gone])}</section>}
    </div>
  </>;
}
