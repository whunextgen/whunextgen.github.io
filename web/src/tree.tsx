// 工作台上逐级展开的层级：项目 › 经费卡 › 明细，课题 › 研究单元 › 预算行。每一级带一张自己的图。
import { type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { money } from './base';
import { t, tn } from './i18n';

export interface Seg { cls: string; value: number; text?: string; tip: string }

// 一条分段的图：各段宽度按金额；cap 是图上方的小标题，scale 给出时整条的长度按金额占 scale 的比例
export function Track({ cap, segs, scale, total, mark, legend }: { cap?: string; segs: Seg[]; scale?: number; total?: number; mark?: number; legend?: boolean }) {
  const shown = segs.filter((s) => s.value > 0);
  const sum = total ?? shown.reduce((tv, s) => tv + s.value, 0);
  const at = mark != null ? Math.min(100, Math.max(0, mark * 100)) : 0, look = (cls: string) => SEG[cls.split(' ')[0]] ?? SEG.sr, big = shown.some((s) => s.cls.endsWith(' big'));
  return (
    <div className="min-w-32">
      {cap && <div className="mb-2 text-small text-muted-foreground">{cap}</div>}
      <div className={cn('relative', mark != null && 'pb-6')} style={scale && scale > 0 ? { width: `${Math.max((100 * sum) / scale, 4)}%` } : undefined}>
        <div className={cn('flex gap-1 overflow-hidden rounded-full bg-fill-2', big ? 'h-6 rounded-lg' : 'h-2')} role="img" aria-label={shown.map((s) => s.tip).join(t('；'))}>
          {shown.map((s, i) => <span key={i} className={cn('flex min-w-1 items-center overflow-hidden px-2 text-small whitespace-nowrap', !big && 'px-0', look(s.cls))} style={{ flex: `${s.value} ${s.value} 0` }} title={s.tip}>{big && s.text}</span>)}
        </div>
        {legend && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-muted-foreground">{shown.filter((s) => s.text).map((s, i) => <span key={i} className="inline-flex items-center gap-2"><span aria-hidden className={cn('size-2 shrink-0 rounded-full', look(s.cls))} />{s.text}</span>)}</div>}
        {mark != null && <div className="absolute top-0 h-8 border-l-2 border-foreground" style={{ left: `${at}%` }}><span className={cn('absolute bottom-0 translate-y-full text-small whitespace-nowrap text-muted-foreground', at > 60 ? 'right-1' : 'left-1')}>{tn('时间进度 {0}%', { 0: (mark * 100).toFixed(0) })}</span></div>}
      </div>
    </div>
  );
}
// 各段的颜色，与改版前一致：已用、已承诺、其余；u0–u2、sy0 是并列的几份
const SEG: Record<string, string> = { sa: 'bg-brand text-white', sc: 'bg-[#c9a15c] text-foreground', sr: 'bg-fill-2 text-foreground', u0: 'bg-[#7f3522] text-white', u1: 'bg-[#a8472f] text-white', u2: 'bg-[#c27560] text-white', sy0: 'bg-[#757164] text-white' };

// 各级详情页的页头：左边是本级名称和一个大数，右边是一张图和几个数
export function ObjHead({ crumb, eyebrow, title, badge, actions, label, value, unit = t('元'), neg, chart, facts }: {
  crumb: ReactNode; eyebrow: string; title: string; badge?: ReactNode; actions?: ReactNode; label: string; value: number | string; unit?: string; neg?: boolean;
  chart: ReactNode; facts: [string, ReactNode, boolean?][];
}) {
  return (
    <div className="mb-6">
      {/* 年度预算一页里步骤条已经写了年度和这一步，名称不再重复 */}
      <div className="mb-3 text-small text-muted-foreground in-data-year-body:hidden">{crumb}</div>
      <div className="grid gap-6 rounded-xl bg-card p-4 ring-1 ring-sep md:grid-cols-2 md:p-6">
        <div className="min-w-0">
          <div className="text-small text-muted-foreground in-data-year-body:hidden">{eyebrow}</div>
          <h2 className="mt-1 mb-4 flex flex-wrap items-center gap-2 text-title font-semibold tracking-tight in-data-year-body:hidden">{title} {badge && <span className="text-sub font-normal">{badge}</span>}</h2>
          <div className="text-small text-muted-foreground">{label}</div>
          <div className={cn('mt-1 text-large font-semibold tracking-tight tabular-nums', neg && 'text-bad')}>{typeof value === 'number' ? <>{money(value)} <span className="text-sub font-normal text-muted-foreground">{unit}</span></> : value}</div>
          {actions && <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        <div className="min-w-0">
          {chart}
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sub">{facts.map(([k, v, warn]) => <div key={k} className="min-w-0"><dt className="text-small text-muted-foreground">{k}</dt><dd className={cn('m-0 font-semibold break-words tabular-nums', warn && 'text-bad')}>{v}</dd></div>)}</dl>
        </div>
      </div>
    </div>
  );
}
