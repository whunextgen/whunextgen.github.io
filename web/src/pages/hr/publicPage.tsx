// 两张不用登录的表（面试时间、个人资料）共用的外框：单独的页头、浅底、绿色主色；里面的部件和站内一样
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
export function PublicPage({ brand, note, children, footer }: { brand: ReactNode; note?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return <div className="min-h-dvh bg-[#f5f6f0] text-body text-foreground [--brand:#2f624b] [--primary:#2f624b] [--ring:#2f624b] dark:bg-background dark:[--brand:#5d9c80] dark:[--primary:#3d7a60] dark:[--ring:#5d9c80]">
    <div className="mx-auto max-w-[1080px] px-6 pb-12 max-md:px-4">
      <header className="flex items-center gap-3 border-b border-sep py-6 max-md:py-4">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-title font-semibold text-white">C</span>
        <span className="min-w-0 flex-1 text-title font-semibold">{brand}</span>
        {note && <span className="shrink-0 text-small text-muted-foreground">{note}</span>}
      </header>
      {children}
      {footer && <footer className="mt-12 flex flex-wrap justify-between gap-3 border-t border-sep pt-6 text-small text-muted-foreground">{footer}</footer>}
    </div></div>;
}
export const Hero = ({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children: ReactNode }) => <section className="max-w-[800px] pt-12 pb-8 max-md:pt-8 max-md:pb-6">
  <p className="mb-3 text-small text-muted-foreground">{eyebrow}</p><h1 className="text-large leading-snug font-bold">{title}</h1><div className="mt-3 space-y-3 text-body leading-relaxed text-muted-foreground">{children}</div></section>;
// 表里的一步：编号、标题和一行灰字
export const Step = ({ n, title, note, className }: { n: string; title: string; note?: ReactNode; className?: string }) => <h2 className={cn('mb-4 flex items-start gap-3 text-title font-semibold', className)}>
  <span className="text-label-3 tabular-nums">{n}</span><span className="min-w-0">{title}{note && <span className="mt-1 block text-small font-normal text-muted-foreground">{note}</span>}</span></h2>;
