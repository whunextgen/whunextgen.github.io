// 改版（12-16）的分组列表：iOS 设置页那样的圆角白底一组，组上方一行小标题，组内一行一项、细分隔线。
// 内容层平实：不用阴影、高光和渐变；颜色只用中性色，朱红留给进度、勾和主操作（由调用方决定）。
// 研究单元页、课题页共用；「我的」页另有一份同样的写法（native/mine）。
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from 'cn';

export const Group = ({ children, className, ...p }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)} {...p}>{children}</div>
);

// 组上方的小标题；right 放右侧的一句（计数、日期）或一个文字按钮
export const GroupHead = ({ children, right, id, className }: { children: ReactNode; right?: ReactNode; id?: string; className?: string }) => (
  <div id={id} className={cn('mt-6 mb-1.5 flex scroll-mt-28 items-baseline gap-2 px-1', className)}>
    <h2 className="text-sub font-semibold text-muted-foreground">{children}</h2>
    {right != null && <span className="ml-auto text-small text-muted-foreground tabular-nums">{right}</span>}
  </div>
);

// 组内一行：最小 44pt 高，可放勾选圈、名称、右侧的值
export const GroupRow = ({ children, className, ...p }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex min-h-11 items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0', className)} {...p}>{children}</div>
);

// 组里没有内容时的一句
export const GroupNone = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('px-3.5 py-3 text-sub text-muted-foreground', className)}>{children}</p>;

// 中性提示条（停滞、只读说明）：灰底，不用红黄
export const Note = ({ children, title, className, icon }: { children?: ReactNode; title: ReactNode; className?: string; icon?: ReactNode }) => (
  <div role="note" className={cn('flex gap-3 rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub', className)}>
    {icon && <span aria-hidden className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>}
    <div className="min-w-0 space-y-1"><b className="block font-semibold">{title}</b>{children && <div className="text-muted-foreground">{children}</div>}</div>
  </div>
);
