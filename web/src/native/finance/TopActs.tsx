// 旧组件页头（.top）右边的按钮搬进工具栏：主要的一个（不是 ghost 的）是主操作，其余在栏旁边；点它等于点原来那个，办理不变。原来的页头不显示。quiet：打开了一条、或在别的分段里时不放主操作
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Sections } from './Sections';
import { Button } from '../kit';
import { useFinBar } from './kit';

export function TopActs({ children, status, quiet }: { children: ReactNode; status?: ReactNode; quiet?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [tops, setTops] = useState<{ label: string; ghost: boolean }[]>([]);
  const btns = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('.top button') ?? [])].filter((x) => !x.closest('section, article, dialog'));
  useEffect(() => {
    const read = () => { const xs = btns().map((x) => ({ label: (x.textContent ?? '').replace(/^＋\s*/, '').trim(), ghost: x.classList.contains('ghost') })); setTops((o) => (JSON.stringify(o) === JSON.stringify(xs) ? o : xs)); };
    read();
    const ob = new MutationObserver(read);
    ob.observe(box.current!, { childList: true, subtree: true, characterData: true });
    return () => ob.disconnect();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const main = tops.findIndex((x) => !x.ghost), click = (i: number) => btns()[i]?.click();
  useFinBar({ status, primary: main >= 0 && !quiet ? <Button main onClick={() => click(main)}>{tops[main].label}</Button> : undefined,
    actions: tops.some((_, i) => i !== main) ? <>{tops.map((x, i) => i !== main && <Button kind="quiet" key={x.label} onClick={() => click(i)}>{x.label}</Button>)}</> : undefined }, [tops, status, quiet]);
  return <div ref={box} className="zz-hide-top">{children}</div>;
}

// 一页里有好几节的栏（调配、盘点、集群、API、人员经费、设置里的要求和历史数据）：左边是各节的名字，右边是选中那一节；各节的内容和办理不变
// native：页面已经换成新部件（各节是 native/pane 的 Pane，主操作自己经 useFinBar 交上来），不再包旧样式
export const SectionTab = ({ name, native, children }: { name: string; native?: boolean; children: ReactNode }) => (native ? <Sections native label={name} back={name}>{children}</Sections> : <TopActs><Sections label={name} back={name}>{children}</Sections></TopActs>);
