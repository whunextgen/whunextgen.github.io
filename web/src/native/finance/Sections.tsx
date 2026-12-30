// 一页里有好几节的（集群、API、人员经费、经费卡的明细、设置里的几栏）改成分栏：左边是各节的名字，右边是选中那一节；手机上先列名字，点进去是一页。
// 每一节是 native/pane 的 Pane，名字和一句说明写在它的 data-pane 上；没选中的节只是不显示，表单里填了一半的内容还在。选中哪一节写在地址的 s 里。
// 点按钮后新冒出来的一节（如人员经费的「收款信息」）自动选中。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { go } from '../../bridge';
import { ListRow } from '../kit';
import { InPanes } from '../pane';
import { ObjTitle, Split } from './kit';

interface Sec { key: string; sub: string; el: HTMLElement }
const panes = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('section[data-pane]')].filter((x) => !x.parentElement!.closest('section[data-pane]'));

// name：手机上从一节回到目录的名字；first 是排在前面、由外面给内容的节
export function Sections({ children, name, first = [] }: { children: ReactNode; name: string; first?: { key: string; sub?: string; body: ReactNode }[] }) {
  const mobile = useIsMobile(), route = useRoute(), [path, query = ''] = route.split('?');
  const want = new URLSearchParams(query).get('s');
  const box = useRef<HTMLDivElement>(null), clicked = useRef(0);
  const [secs, setSecs] = useState<Sec[]>([]);
  const href = (k: string) => `#${path}?s=${encodeURIComponent(k)}`;
  useEffect(() => {
    const root = box.current!;
    let last = '', lastSub = '';
    const read = () => {
      const now = panes(root).map((el) => ({ key: el.dataset.pane!, sub: el.dataset.paneNote ?? '', el }));
      const sig = now.map((x) => x.key).join('|'), subs = now.map((x) => x.sub).join('|');
      if (sig === last && subs === lastSub && now.every((x) => x.el.isConnected && x.el.dataset.sec === x.key)) return;
      const before = last ? last.split('|') : [], fresh = now.filter((x) => !before.includes(x.key));
      now.forEach((x) => { x.el.dataset.sec = x.key; });
      last = sig; lastSub = subs; setSecs(now);
      if (before.length && fresh.length === 1 && Date.now() - clicked.current < 4000) go(`${location.pathname}?s=${encodeURIComponent(fresh[0].key)}`, innerWidth >= 768);
    };
    read();
    const ob = new MutationObserver(read);
    ob.observe(root, { childList: true, subtree: true, attributeFilter: ['data-pane-note'] });
    return () => ob.disconnect();
  }, []);
  const items = [...first.map((x) => ({ key: x.key, sub: x.sub })), ...secs.map((x) => ({ key: x.key, sub: undefined as string | undefined }))];
  const cur = items.find((x) => x.key === want)?.key ?? (mobile ? undefined : items[0]?.key);
  const own = first.find((x) => x.key === cur), sec = secs.find((x) => x.key === cur);
  useLayoutEffect(() => {
    secs.forEach((x) => { x.el.style.display = x.key === cur ? '' : 'none'; });
    // 几个数和说明（data-pane-lead）只跟着第一节，手机上在目录上方
    const lead = mobile ? !cur : cur === secs[0]?.key;
    box.current!.querySelectorAll<HTMLElement>('[data-pane-lead]').forEach((el) => { el.style.display = lead ? '' : 'none'; });
  });
  useEffect(() => { window.scrollTo(0, 0); }, [cur]);
  const nav = <nav aria-label={name} className={mobile ? 'overflow-hidden rounded-xl bg-card ring-1 ring-sep' : 'space-y-1'}>
    {items.map((x) => <ListRow nav key={x.key} title={x.key} sub={x.sub} selected={x.key === cur} href={href(x.key)} />)}</nav>;
  // 组件只挂一次：手机上目录和内容在同一棵树里，换的只是显示
  return (
    <Split slim list={nav} open detail={<div className={mobile && !cur ? 'flex flex-col gap-4' : undefined}>
      {mobile && !cur && <div className="order-last">{nav}</div>}
      {cur && <ObjTitle title={cur} sub={own ? undefined : sec?.sub} back={{ label: name, href: `#${path}` }} />}
      {own?.body}<div ref={box} onClickCapture={() => { clicked.current = Date.now(); }} className={own ? 'hidden' : 'space-y-4'}><InPanes.Provider value>{children}</InPanes.Provider></div>
    </div>} />
  );
}
