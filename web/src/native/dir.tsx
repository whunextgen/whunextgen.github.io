// 成员常用页的分栏外壳（12-23 铺开）：在 split.tsx 的样式上加三样——目录可以分组、目录里可以带右侧的值、工具栏的标题和返回由这里统一接管。
// 电脑：左边目录一直在，选中的一行高亮，右边直接是内容；手机：先是目录，点一行进入一页，左上返回。
// name 是这一页的对象自己的名字（课题名），写了就当工具栏标题。
// value 是地址里写明的那一项；没写时电脑显示 first（默认那一项），手机停在目录。
import { useEffect, useState, type ReactNode } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { type Back, NavGroup, type PageInfo, PageScope, ListRow } from './kit';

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
  const upTo = !mobile ? back : on === null ? back : inner?.back ?? { label: title, href: home };
  useToolbar({ status: inner ? title : status, title: inner?.title ?? name, primary, group, back: upTo }, [mobile, on, inner?.title, name, upTo?.href, title, ...deps]);

  const list = shown.map((g, i) => <NavGroup key={g.label ?? i} title={g.label} note={g.note}>{g.items.map((x) => <ListRow key={x.key} nav strong={mobile} title={x.label} sub={x.sub} value={x.value} href={x.href} selected={!mobile && x.key === on} />)}</NavGroup>);
  if (mobile) return <PageScope value={setPage}>{on !== null ? <div className="pb-8">{children(on)}</div>
    : <div className="pt-2 pb-8">{top && <div className="mb-6">{top}</div>}<nav aria-label={title}>{list}</nav>{foot}</div>}</PageScope>;

  return (
    <PageScope value={setPage}>
      <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(210px,3fr)_minmax(0,8fr)] items-start gap-6 pt-4 pb-8 xl:gap-8">
        <nav aria-label={title} className="sticky top-17 max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain">{list}</nav>
        <section className="min-w-0">{on !== null && children(on)}</section>
      </div>
    </PageScope>
  );
}
