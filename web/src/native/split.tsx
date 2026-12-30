// 分栏页的共用部件（12-23 第二次审）：电脑上左边是目录、右边直接是内容，选中的一行保持高亮；
// 手机上先是目录，点一行进入一页，左上返回，不弹层。每一项、每一层都有自己的地址，浏览器的返回键照常可用。
//   SplitView  目录加内容；value 为空表示停在目录这一层（只有手机会停在这里，电脑显示默认那一项）
//   PaneHead   内容的标题和按钮；back 是上一层（电脑上写在标题上方，手机上由工具栏左上角的返回承担）
//   MenuButton 一个按钮里的几种办法；Acts 一排能办的事
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { backTo, goBack, nameStep } from '../bridge';
import { Empty, NavGroup, ListRow } from './group';
import { BackIcon, DownIcon } from './icons';

// 手机上每一层都写自己的标题、左上角返回：内容页经 PaneHead 报上来，页面（研究单元、成果）放进工具栏
export interface PageInfo { title: string; back?: Back }
const PageCtx = createContext<(p: PageInfo | null) => void>(() => {});
export const PageScope = PageCtx.Provider;

export interface PaneItem { key: string; label: string; sub?: ReactNode; href: string }
// 目录分段（安排页的名单）：每段一个小标题、一个数，右边可放一个按钮；head 放在最上面（搜索框）
export interface PaneSection { label: string; note?: ReactNode; action?: ReactNode; items: PaneItem[]; empty: ReactNode }
export interface Back { label: string; href: string }

export function SplitView({ items, sections, value, label, top, head, children }: { items: PaneItem[]; sections?: PaneSection[]; value: string | null; label: string; top?: ReactNode; head?: ReactNode; children: ReactNode }) {
  const mobile = useIsMobile();
  if (mobile && value !== null) return <div className="pb-8">{children}</div>;
  const line = (x: PaneItem) => <ListRow key={x.key} nav strong={mobile} title={x.label} sub={x.sub} href={x.href} selected={!mobile && x.key === value} />;
  const list = sections ? sections.map((s) => <NavGroup key={s.label} title={s.label} note={s.note} actions={s.action}>{s.items.length ? s.items.map(line) : <Empty plain className="md:px-3 md:py-2">{s.empty}</Empty>}</NavGroup>)
    : <NavGroup>{items.map(line)}</NavGroup>;
  if (mobile) return <div className="space-y-4 pt-2 pb-8">{top}{head}<nav aria-label={label}>{list}</nav></div>;
  return (
    <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(210px,3fr)_minmax(0,8fr)] items-start gap-6 pt-4 pb-8 xl:gap-8">
      {/* 名单长的（分段的）自己滚动，选中的人始终在右边 */}
      <nav aria-label={label} className={cn('sticky top-17', sections && 'max-h-[calc(100dvh-5.5rem-var(--split-above,0rem))] overflow-y-auto p-1 pr-2')}>
        {head && <div className="mb-4">{head}</div>}
        {list}
      </nav>
      <section aria-label={(sections ? sections.flatMap((s) => s.items) : items).find((x) => x.key === value)?.label} className="min-w-0">{children}</section>
    </div>
  );
}

// 返回：从哪一页来就写哪一页的名字，回去还是原样（见 bridge.ts）；直接打开的回上一层
const BackLink = ({ back }: { back: Back }) => {
  const [to] = useState(() => backTo(back));
  return <a href={to.href} data-back="" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); goBack(back.href); }}
    className="-ml-1 mb-2 inline-flex items-center gap-1 text-sub text-muted-foreground hover:text-foreground"><BackIcon aria-hidden className="size-4" />{to.label}</a>;
};

// 手机上标题已在工具栏里，这里只留说明和按钮
export function PaneHead({ title, sub, actions, back }: { title: string; sub?: ReactNode; actions?: ReactNode; back?: Back }) {
  const mobile = useIsMobile(), report = useContext(PageCtx);
  useEffect(() => { if (back) nameStep({ name: title }); report({ title, back }); return () => report(null); }, [title, back?.href]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (mobile && !sub && !actions) return null;
  return (
    <header className="mb-4">
      {!mobile && back && <BackLink key={back.href} back={back} />}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        {!mobile && <h2 className="flex min-h-8 min-w-0 flex-1 items-center text-title font-semibold">{title}</h2>}
        {mobile && sub && <p className="w-full text-sub text-muted-foreground">{sub}</p>}
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {!mobile && sub && <p className="mt-1 text-sub text-muted-foreground">{sub}</p>}
    </header>
  );
}

// 同一件事有几种办法：一个按钮，按下去选；办不了的那一种写明原因
export interface MenuAct { label: string; sub?: ReactNode; onClick?: () => void; disabled?: boolean }
export function MenuButton({ label, acts, main }: { label: string; acts: MenuAct[]; main?: boolean }) {
  if (!acts.length) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button main={main}>{label}<DownIcon aria-hidden /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-52">
        {acts.map((a) => <DropdownMenuItem key={a.label} disabled={a.disabled} onSelect={a.onClick}>
          <span><span className="block text-body">{a.label}</span>{a.sub && <span className="block text-small text-muted-foreground">{a.sub}</span>}</span>
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// 能办的事：写成按钮放在标题右边，常用的在前；放不下的归到一个写明名字的按钮里（menu，不用「…」）；没写 menu 的都列出来
export interface ObjAct { label: string; onClick?: () => void; href?: string; disabled?: boolean; sub?: ReactNode }
export function Acts({ items, menu, max = 3 }: { items: (ObjAct | false | null | undefined)[]; menu?: string; max?: number }) {
  const xs = items.filter(Boolean) as ObjAct[];
  const top = xs.length > max && menu ? xs.slice(0, max - 1) : xs, rest = xs.slice(top.length);
  return <>{top.map((a) => <Button key={a.label} href={a.href} onClick={a.onClick} disabled={a.disabled}>{a.label}</Button>)}{rest.length > 0 && <MenuButton label={menu!} acts={rest} />}</>;
}
