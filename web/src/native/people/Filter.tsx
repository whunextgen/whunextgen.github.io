// 名单的筛选：一个「筛选」按钮，打开是一张单子，几样可以组合（同一样里选几个是「或」，不同样之间是「并且」）。
// 电脑上从按钮下面展开，手机上是底部的单子，内容相同；选中的写在名单上方，一个一个去掉或一次清掉。
import { useState } from 'react';
import { ListFilter, X } from 'lucide-react';
import { cn } from 'cn';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FormSheet } from '../kit';
import { CAMPUS, LOADS, MODES, ROLES, ROSTER, type Now } from './data';

type Key = 'campus' | 'mode' | 'load' | 'roster' | 'role';
const GROUPS: [Key, string, [string, string][]][] = [['campus', t('校内外'), CAMPUS], ['mode', t('线下线上'), MODES], ['load', t('全职兼职'), LOADS], ['roster', t('编内非编'), ROSTER], ['role', t('学校身份'), ROLES]];
const ALL = new Map(GROUPS.flatMap(([, , o]) => o));   // 各样的取值不重名，选中的只记取值
export const matches = (n: Now | undefined, on: string[]) => GROUPS.every(([key, , o]) => { const want = o.filter(([k]) => on.includes(k)); return !want.length || want.some(([k]) => k === n?.[key]); });

export function FilterButton({ on, set, count }: { on: string[]; set: (v: string[]) => void; count: number }) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false);
  const face = <Button type="button" variant="secondary" className="h-8 shrink-0" onClick={mobile ? () => setOpen(true) : undefined}><ListFilter aria-hidden />{on.length ? t('筛选 {n}', { n: on.length }) : t('筛选')}</Button>;
  const form = <div className="space-y-4">{GROUPS.map(([key, label, opts]) => <fieldset key={key}><legend className="mb-1.5 text-small font-medium text-muted-foreground">{label}</legend>
    <div className="flex flex-wrap gap-1.5">{opts.map(([k, name]) => { const yes = on.includes(k); return (
      <button key={k} type="button" aria-pressed={yes} onClick={() => set(yes ? on.filter((x) => x !== k) : [...on, k])}
        className={cn('rounded-full text-sub transition-colors', mobile ? 'h-10 px-4' : 'h-7 px-3', yes ? 'bg-brand font-medium text-white' : 'bg-[var(--zz-fill)] hover:bg-[var(--zz-fill-2)]')}>{name}</button>); })}</div></fieldset>)}
    <div className="flex items-center gap-3 border-t border-[var(--zz-sep)] pt-3 text-sub text-muted-foreground"><span className="flex-1 tabular-nums">{t('{n} 人', { n: count })}</span>
      <Button type="button" variant="secondary" disabled={!on.length} onClick={() => set([])}>{t('全部清掉')}</Button></div></div>;
  if (mobile) return <>{face}<FormSheet open={open} onClose={() => setOpen(false)} title={t('筛选')}><div className="pt-1">{form}</div></FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild>{face}</PopoverTrigger><PopoverContent align="end" aria-label={t('筛选')} className="w-80 p-4">{form}</PopoverContent></Popover>;
}

export function PickedLine({ on, set, count }: { on: string[]; set: (v: string[]) => void; count: number }) {
  if (!on.length) return null;
  return <div className="flex flex-wrap items-center gap-1.5 text-sub" role="group" aria-label={t('已选的筛选条件')}>
    {[...ALL].filter(([k]) => on.includes(k)).map(([k, name]) => <button key={k} type="button" aria-label={t('去掉「{0}」', { 0: name })} onClick={() => set(on.filter((x) => x !== k))}
      className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--zz-fill)] pr-2 pl-3 hover:bg-[var(--zz-fill-2)] max-md:h-9">{name}<X aria-hidden className="size-3.5 text-muted-foreground" /></button>)}
    <button type="button" onClick={() => set([])} className="h-7 px-2 text-muted-foreground hover:text-foreground max-md:h-9">{t('清掉筛选')}</button>
    <span className="ml-auto text-muted-foreground tabular-nums">{t('{n} 人', { n: count })}</span></div>;
}
