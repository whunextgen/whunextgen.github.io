// 成员常用页的分栏外壳（12-23 铺开）：在 split.tsx 的样式上加三样——目录可以分组、目录里可以带右侧的值、工具栏的标题和返回由这里统一接管。
// 电脑：左边目录一直在，选中的一行高亮，右边直接是内容；手机：先是目录，点一行进入一页，左上返回。
// name 是这一页的对象自己的名字（课题名），写了就当工具栏标题。
// value 是地址里写明的那一项；没写时电脑显示 first（默认那一项），手机停在目录。
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Group, GroupRow } from './group';
import { PageScope, type Back, type PageInfo } from './split';

export interface DirItem { key: string; label: ReactNode; sub?: ReactNode; value?: ReactNode; href: string }
export interface DirGroup { label?: string; note?: ReactNode; items: DirItem[] }

export function DirPage({ title, home, groups, value, first, at, status, name, primary, group, back, top, foot, deps = [], children }: {
  title: string; home: string; groups: DirGroup[]; value: string | null; first?: string | null; at?: string; status?: ReactNode; name?: string; primary?: ReactNode; group?: ReactNode; back?: Back;
  top?: ReactNode; foot?: ReactNode; deps?: unknown[]; children: (key: string) => ReactNode;
}) {
  const mobile = useIsMobile();
  const [page, setPage] = useState<PageInfo | null>(null);
  const shown = groups.filter((g) => g.items.length > 0);
  const on = value ?? (mobile ? null : first ?? shown[0]?.items[0]?.key ?? null);
  // at：这一项里的下一层，换层时也回到页首
  useEffect(() => { window.scrollTo(0, 0); }, [on, at]);
  const inner = mobile && on !== null ? page : null;
  const upTo = !mobile ? undefined : on === null ? back : inner?.back ?? { label: title, href: home };
  useToolbar({ status: inner ? title : status, title: inner?.title ?? name, primary, group, back: upTo }, [mobile, on, inner?.title, name, upTo?.href, title, ...deps]);

  if (mobile) return <PageScope value={setPage}>{on !== null ? <div className="pb-6">{children(on)}</div>
    : <div className="pt-2 pb-6">{top && <div className="mb-5">{top}</div>}
      <nav aria-label={title}>{shown.map((g, i) => <section key={g.label ?? i} className="mb-5 last:mb-0">
        {g.label && <p className="mb-1.5 flex items-baseline gap-2 px-1 text-sub font-semibold text-muted-foreground">{g.label}{g.note && <span className="ml-auto text-small font-normal">{g.note}</span>}</p>}
        <Group>{g.items.map((x) => <a key={x.key} href={x.href} className="flex min-h-12 items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0 active:bg-[var(--zz-fill)]">
          <span className="min-w-0 flex-1"><span className="block text-body font-medium">{x.label}</span>{x.sub && <span className="block text-small text-muted-foreground">{x.sub}</span>}</span>
          {x.value != null && x.value !== '' && <span className="max-w-[45%] shrink-0 text-right text-sub text-muted-foreground tabular-nums">{x.value}</span>}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" /></a>)}</Group>
      </section>)}</nav>{foot}</div>}</PageScope>;

  return (
    <PageScope value={setPage}>
      <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(210px,3fr)_minmax(0,8fr)] items-start gap-6 pt-4 pb-8 xl:gap-8">
        <nav aria-label={title} className="sticky top-17 max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain">
          {shown.map((g, i) => <section key={g.label ?? i} className="mb-4 space-y-0.5 last:mb-0">
            {g.label && <p className="flex items-baseline gap-2 px-3.5 pb-0.5 text-small font-medium text-muted-foreground">{g.label}{g.note && <span className="ml-auto font-normal">{g.note}</span>}</p>}
            {g.items.map((x) => <a key={x.key} href={x.href} data-row="" aria-current={x.key === on ? 'page' : undefined}
              className={cn('flex items-baseline gap-3 rounded-xl px-3.5 py-2.5 transition-colors', x.key === on ? 'bg-[var(--zz-fill-2)]' : 'hover:bg-[var(--zz-fill)]')}>
              <span className="min-w-0 flex-1"><span className={cn('block text-body', x.key === on ? 'font-semibold' : 'font-medium')}>{x.label}</span>{x.sub && <span className="block text-small text-muted-foreground">{x.sub}</span>}</span>
              {x.value != null && x.value !== '' && <span className="shrink-0 text-small text-muted-foreground tabular-nums">{x.value}</span>}
            </a>)}
          </section>)}
        </nav>
        <section className="min-w-0">{on !== null && children(on)}</section>
      </div>
    </PageScope>
  );
}

// 没有目录可选的页：居中一栏
export const OnePage = ({ children, wide }: { children: ReactNode; wide?: boolean }) => <div className={cn('mx-auto pt-4 pb-8', wide ? 'max-w-[1320px]' : 'max-w-[880px]')}>{children}</div>;

// 一行内容，右边是这一行能办的按钮；内容不能点，操作才是按钮
export const ActRow = ({ title, sub, value, children, className }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; children?: ReactNode; className?: string }) => (
  <GroupRow className={cn('min-h-12 flex-wrap gap-y-1.5', className)}>
    <span className="min-w-0 flex-1 basis-40"><span className="block text-body">{title}</span>{sub && <span className="block text-small text-muted-foreground">{sub}</span>}</span>
    {value != null && value !== '' && <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{value}</span>}
    {children && <span className="flex shrink-0 flex-wrap gap-2">{children}</span>}
  </GroupRow>
);

// 行内、表格里的小按钮
export const Mini = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => <Button type="button" size="sm" variant="secondary" onClick={onClick} disabled={disabled}>{children}</Button>;

// 工具栏里主操作旁边的普通按钮
export const Side = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <Button type="button" variant="ghost" className="h-7 rounded-full px-3" onClick={onClick}>{children}</Button>;

// 工具栏末端的主操作（⌘↩ 也点它）；还不能办的时候置灰
export const Main = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => <Button data-primary-action="" className="h-8 rounded-full px-4" disabled={disabled} onClick={onClick}>{children}</Button>;
