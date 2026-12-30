// 一页里有好几节的旧组件（调配、盘点、集群、API、人员经费、经费卡的明细……）改成分栏：左边是各节的名字，右边是选中那一节；手机上先列名字，点进去是一页。
// 组件本身不动：各节取自它的 section.card，名字取自节里的 h3；没选中的节只是不显示，表单里填了一半的内容还在。选中哪一节写在地址的 s 里。
// 点按钮后新冒出来的一节（如人员经费的「收款信息」）自动选中。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { go } from '../../bridge';
import { StackTables } from '../stack';
import { ListRow } from '../kit';
import { InPanes } from '../pane';
import { ObjTitle, Split } from './kit';

interface Sec { key: string; sub: string; el: HTMLElement }
// 已换成新部件的节是 native/pane 的 Pane，名字和说明写在 data-pane 上；没换的取 section.card
const cards = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('section.card, section[data-pane]')].filter((x) => !x.parentElement!.closest('section.card, section[data-pane]') && (x.dataset.pane || x.querySelector('h3')));
const nameOf = (el: HTMLElement) => { if (el.dataset.pane) return el.dataset.pane; const h = el.querySelector('h3')!; const own = [...h.childNodes].filter((n) => n.nodeType === 3 || (n as Element).tagName === 'A').map((n) => n.textContent).join('').trim(); return own.replace(/^[·\s]+|[·\s]+$/g, '') || (h.textContent ?? '').trim(); };

// back：手机上从一节回到目录的名字；first 是排在前面的原生的节；list 是目录上方的内容
export function Sections({ children, back, label, first = [], list: top, native }: { children: ReactNode; native?: boolean; back: string; label: string; first?: { key: string; sub?: string; body: ReactNode }[]; list?: ReactNode }) {
  const mobile = useIsMobile(), route = useRoute(), [path, query = ''] = route.split('?');
  const want = new URLSearchParams(query).get('s');
  const box = useRef<HTMLDivElement>(null), clicked = useRef(0);
  const [secs, setSecs] = useState<Sec[]>([]);
  const href = (k: string) => `#${path}?s=${encodeURIComponent(k)}`;
  useEffect(() => {
    const root = box.current!;
    let last = '', lastSub = '';
    const read = () => {
      const now = cards(root).map((el) => ({ key: nameOf(el), sub: el.dataset.paneNote ?? el.querySelector('h3 .h3sub')?.textContent?.trim() ?? '', el }));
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
    const root = box.current!;
    secs.forEach((x) => { x.el.style.display = x.key === cur ? '' : 'none'; const h = x.el.dataset.pane ? null : x.el.querySelector<HTMLElement>('h3'); if (h) { const act = !!h.querySelector('button, .btn, select, input'); h.toggleAttribute('data-acts', act); h.style.display = act ? '' : 'none'; } });   // 标题里带按钮的，只藏字、留按钮
    // 几个数、说明和切换只跟着第一节（手机上在目录上方）；切换（.tabs）电脑上每一节都留着
    const lead = mobile ? !cur : cur === secs[0]?.key;
    root.querySelectorAll<HTMLElement>('[data-pane-lead]').forEach((el) => { el.style.display = lead ? '' : 'none'; });
    root.querySelectorAll<HTMLElement>('.tiles, .lede, .tabs').forEach((el) => { if (!el.closest('section.card')) el.style.display = lead || (!mobile && !own && el.classList.contains('tabs')) ? '' : 'none'; });
  });
  useEffect(() => { window.scrollTo(0, 0); }, [cur]);
  const nav = <>{top}<nav aria-label={label} className={mobile ? 'overflow-hidden rounded-xl bg-card ring-1 ring-sep' : 'space-y-1'}>
    {items.map((x) => <ListRow nav key={x.key} title={x.key} sub={x.sub} selected={x.key === cur} href={href(x.key)} />)}</nav></>;
  const body = <div ref={box} onClickCapture={() => { clicked.current = Date.now(); }} className={own ? 'hidden' : native ? 'space-y-4' : 'zz-sections'}><InPanes.Provider value>{native ? children : <Legacy className="in-tab"><StackTables>{children}</StackTables></Legacy>}</InPanes.Provider></div>;
  // 组件只挂一次：手机上目录和内容在同一棵树里，换的只是显示
  return (
    <Split slim list={nav} open detail={<div className={mobile && !cur ? 'flex flex-col gap-4' : undefined}>
      {mobile && !cur && <div className="order-last">{nav}</div>}
      {cur && <ObjTitle title={cur} sub={own ? undefined : sec?.sub} back={{ label: back, href: `#${path}` }} />}
      {own?.body}{body}
    </div>} />
  );
}
