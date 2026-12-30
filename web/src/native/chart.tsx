// 图：总览上的两种，单一系列。竖条看每期、每月的多少，横条看各项走到哪；朱红只给进度和当期，其余灰。
// 每根条上直接写数，手机上也读得到；读屏念的是每一根的名称和数（一张列表），图形本身不念。点得进去的条连到正好是那几条的列表。
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { t } from '../i18n';
import { Bar, Card } from './group';

export interface Mark { key: string; label: string; value: number; text?: string; now?: boolean; href?: string }
const None = ({ children }: { children?: ReactNode }) => <Card className="text-body text-muted-foreground">{children ?? t('还没有数据。')}</Card>;
// 一根：能点的是链接。名称和数写进 aria-label，里面的图形对读屏隐藏
function One({ x, said, className, children }: { x: Mark; said: string; className: string; children: ReactNode }) {
  const inner = <span aria-hidden className="block">{children}</span>;
  return <li className={className}>{x.href ? <a href={x.href} aria-label={said} title={said} className="block rounded-lg transition-colors hover:bg-fill">{inner}</a> : <span role="img" aria-label={said} title={said} className="block">{inner}</span>}</li>;
}

/** 竖条：几期、几个月、几个级别各多少 */
export function Columns({ label, items, empty }: { label: string; items: Mark[]; empty?: ReactNode }) {
  const max = Math.max(0, ...items.map((x) => x.value));
  if (max <= 0) return <None>{empty}</None>;
  return <Card data-chart=""><ul aria-label={label} className="flex items-stretch gap-2 md:gap-3">{items.map((x) => (
    <One key={x.key} x={x} said={`${x.label}${x.now ? t('（当期）') : ''}：${x.text ?? x.value}`} className="min-w-0 flex-1">
      <span className="flex h-32 flex-col justify-end"><span className={cn('mb-1 text-center text-small tabular-nums', x.now ? 'font-semibold' : 'text-muted-foreground')}>{x.text ?? x.value}</span>
        <span className={cn('mx-auto block w-full max-w-8 rounded-t', x.now ? 'bg-brand' : 'bg-label-3')} style={{ height: x.value > 0 ? `max(2px, ${(x.value / max) * 80}%)` : 0 }} /></span>
      <span className="block border-t border-sep pt-2 text-center text-small text-muted-foreground"><span className="-mx-2 block">{x.label}</span></span></One>))}</ul></Card>;
}

/** 横条：几项各走到哪，value 占 max */
export function Rows({ label, items, empty }: { label: string; items: (Mark & { max: number })[]; empty?: ReactNode }) {
  if (!items.length) return <None>{empty}</None>;
  return <Card data-chart=""><ul aria-label={label} className="space-y-3">{items.map((x) => { const n = x.text ?? `${x.value} / ${x.max}`; return (
    <One key={x.key} x={x} said={`${x.label}：${n}`} className="">
      <span className="flex items-baseline gap-3 text-sub"><span className="min-w-0 flex-1 truncate">{x.label}</span><span className="shrink-0 text-muted-foreground tabular-nums">{n}</span></span>
      <Bar value={x.value} max={x.max} className="mt-2" /></One>); })}</ul></Card>;
}
