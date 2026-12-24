// 一条记录的页：设置、财会共用。
import type { ReactNode } from 'react';
import { Btn, Facts, type Back, type Fact } from './split';
import { ObjTitle } from './finance/kit';
import type { SheetAct } from './list';

// 一个人、一条记录的页（不再弹详情）：标题是名字，能办的事是标题右边的按钮，下面是各项
export const ActBtns = ({ acts }: { acts: SheetAct[] }) => <>{acts.map((x) => <Btn key={x.label} href={x.href} onClick={x.onClick}>{x.label}</Btn>)}</>;
export function ObjPage({ title, sub, facts, acts, back, children, split }: { title: string; sub?: ReactNode; facts: Fact[]; acts: SheetAct[]; back: Back; children?: ReactNode; split?: boolean }) {
  const many = acts.length > 3;   // 多于三个的另起一行，标题不被挤窄
  const body = <><ObjTitle desk={!split} title={title} sub={sub} back={back} actions={acts.length && !many ? <ActBtns acts={acts} /> : undefined} />{many && <div className="mb-4 flex flex-wrap gap-2"><ActBtns acts={acts} /></div>}<Facts rows={facts} />{children}</>;
  return split ? body : <div className="mx-auto max-w-[960px] pb-8">{body}</div>;
}
export const Wide = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1320px] pb-8">{children}</div>;
