// 工作台上逐级展开的层级：项目 › 经费卡 › 明细，课题 › 研究单元 › 预算行。每一级带一张自己的图。
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { money, pct } from './base';
import { NextIcon } from './native/icons';
import { Status, toneOf } from './native/kit';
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

// 执行图：已入账、已承诺、可用
export function execSegs(total: number, actual: number, commit: number, what: string): Seg[] {
  const rest = Math.max(total - actual - commit, 0);
  return [
    { cls: 'sa', value: actual, tip: t('已入账 {0}，占{what} {1}', { 0: money(actual), what, 1: pct(actual, total) }) },
    { cls: 'sc', value: commit, tip: t('已承诺 {0}，占{what} {1}', { 0: money(commit), what, 1: pct(commit, total) }) },
    { cls: 'sr', value: rest, tip: t('可用 {0}，占{what} {1}', { 0: money(total - actual - commit), what, 1: pct(rest, total) }) },
  ];
}

// 一个层级节点。有下一级的可点击展开；href 给出时标题旁有进入详情页的链接
export function TreeNode({ level, lv, title, meta, href, chart, num, sub, status, open = false, children }: {
  level: 1 | 2 | 3; lv: string; title: string; meta?: string; href?: string; chart: ReactNode; num: ReactNode; sub?: ReactNode;
  status?: [string, string] | null; open?: boolean; children?: ReactNode;
}) {
  const [on, setOn] = useState(open);
  const leaf = !children || (Array.isArray(children) && children.filter(Boolean).length === 0);
  const toggle = () => { if (!leaf) setOn(!on); };
  return (
    <div className={`wb-node l${level}${on && !leaf ? ' open' : ''}`}>
      <div className={`wb-head${leaf ? ' leaf' : ''}`} role={leaf ? undefined : 'button'} tabIndex={leaf ? undefined : 0} aria-expanded={leaf ? undefined : on}
        onClick={toggle} onKeyDown={(e) => { if (!leaf && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); } }}>
        <span className="wb-tw" aria-hidden="true"><NextIcon className="size-4" /></span>
        <div className="wb-name"><span className="wb-lv">{lv}</span><span className="wb-t">{title}</span>
          {href && <a className="wb-go" href={href} onClick={(e) => e.stopPropagation()}>{t('详情')}<NextIcon aria-hidden className="inline size-4" /></a>}
          {meta && <span className="wb-meta">{meta}</span>}</div>
        {chart}
        <div className="wb-num">{num}{sub && <small>{sub}</small>}</div>
        <div className="wb-st">{status && <Status tone={toneOf(status[0])}>{status[1]}</Status>}</div>
      </div>
      {!leaf && on && <div className="wb-kids">{children}</div>}
    </div>
  );
}

// 各级详情页的页头：左边是本级名称和一个大数，右边是一张图和几个数
export function ObjHead({ crumb, eyebrow, title, badge, actions, label, value, unit = t('元'), neg, chart, facts }: {
  crumb: ReactNode; eyebrow: string; title: string; badge?: ReactNode; actions?: ReactNode; label: string; value: number | string; unit?: string; neg?: boolean;
  chart: ReactNode; facts: [string, ReactNode, boolean?][];
}) {
  return (
    <div className="mb-6">
      {/* 年度预算一页里步骤条已经写了年度和这一步，名称不再重复 */}
      <div className="mb-3 text-small text-muted-foreground in-[.zz-budget]:hidden">{crumb}</div>
      <div className="grid gap-6 rounded-xl bg-card p-4 ring-1 ring-sep md:grid-cols-2 md:p-6">
        <div className="min-w-0">
          <div className="text-small text-muted-foreground in-[.zz-budget]:hidden">{eyebrow}</div>
          <h2 className="mt-1 mb-4 flex flex-wrap items-center gap-2 text-title font-semibold tracking-tight in-[.zz-budget]:hidden">{title} {badge && <span className="text-sub font-normal">{badge}</span>}</h2>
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

// 本级的流程：五个环节各带一个数，当前所在环节加重显示
// 带 href 的环节可以点（年度预算一页的步骤条）；sel 是正在看的那一步
export interface Stage { nm: string; ds: string; v: ReactNode; f?: ReactNode; href?: string }
export function Stages({ path, items, at, sel, head = true }: { path: string; items: Stage[]; at: number; sel?: number; head?: boolean }) {
  return (
    <section className="wb-sec">
      {head && <div className="wb-sh"><span className="no">01</span><h2>{t('流程')}</h2><span className="path">{path}</span></div>}
      <div className={items.length === 5 ? 'flowline' : 'flowline n'} style={{ ['--n' as string]: items.length }} aria-label={head ? t('流程') : path}>
        {items.map((g, i) => {
          const cls = `stage${g.href ? '' : ' still'}${i + 1 === at ? ' on' : i + 1 < at ? ' done' : ''}${i + 1 === sel ? ' sel' : ''}`;
          const body = <><span className="no">0{i + 1}</span><span className="nm">{g.nm}</span><span className="ds">{g.ds}</span><span className="v">{g.v}</span><span className="f">{g.f}</span></>;
          return g.href
            ? <a key={g.nm} href={g.href} className={cls} aria-current={i + 1 === sel ? 'page' : i + 1 === at ? 'step' : undefined}>{body}</a>
            : <div key={g.nm} className={cls} aria-current={i + 1 === at ? 'step' : undefined}>{body}</div>;
        })}
      </div>
    </section>
  );
}
