// 财务一组并成一项的页：单据、库、项目、工资。栏放进工具栏的分组按钮（手机在大标题下面用分段控件），
// 栏里的页经 useFinBar 补上状态行和主操作。栏、选中的一项、分段都写在地址里（/funds/cards/<卡>?s=…），前进后退可用；旧地址 /req、/petty、/card、/fund、/res 是同一页。
// 当前栏只从地址取（C6）：地址没写栏时，等权限读回再定（在课题里落「申请」，不在落「咨询」），读回前显示占位，不先落到「咨询」。
// 打开一张单据、一笔备用金、一项资源不看栏的权限（能不能看由后台定），没有权限的那一页自己会说。栏的可见性见 nav.ts itemTabs。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useViews, type Me, type Project, type ProjectTag } from '../../api';
import { ITEMS, itemHref, itemTabs, type Item } from '../../nav';
import { body as legacyBody } from '../../merged';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useRoute } from '@/app/Shell';
import { PageSkeleton } from '../kit';
import { Blank, Btn } from '../split';
import { NativePetty } from '../requests/Petty';
import { NativeAsk } from '../requests/Ask';
import { BarBtn, FinTabs, PrimaryBtn, useFinBar } from './kit';
import { FinRequests } from './Requests';
import { FinSchool } from './School';
import { FinFunds } from './Funds';
import { FinCards, FinLedger, FinSettle } from './Cards';
import { FinLibrary } from './Library';
import { FinResource } from './ResOne';
import { FinSalary } from './Salary';
import { Sections } from './Sections';

export const FIN_ITEMS: Item[] = ['requests', 'resource', 'funds', 'staff'];
const UUID = /^[0-9a-f-]{36}$/;

function nativeBody(item: Item, tab: string, arg: string, query: string, me: Me): ReactNode | null {
  switch (`${item}/${tab}`) {
    case 'requests/': return <FinRequests me={me} arg={arg} query={query} />;
    case 'requests/petty': return <NativePetty me={me} only={arg || undefined} query={query} />;
    case 'requests/ask': return <NativeAsk me={me} arg={arg} />;
    case 'requests/school': return <FinSchool me={me} arg={arg} query={query} />;
    case 'resource/': return <FinLibrary me={me} arg={arg} />;
    case 'resource/stock': return UUID.test(arg) ? <FinResource me={me} id={arg} /> : null;
    case 'funds/': return <FinFunds me={me} arg={arg} query={query} />;
    case 'funds/cards': return <FinCards me={me} arg={arg} query={query} />;
    case 'funds/ledger': return <FinLedger />;
    case 'funds/settle': return <FinSettle me={me} query={query} />;
    case 'staff/salary': return <FinSalary me={me} arg={arg} />;
  }
  return null;
}
// 不看栏的权限也能打开的一项
const isObj = (item: Item, tab: string, arg: string) => UUID.test(arg) && ['requests/', 'requests/petty', 'resource/stock', 'funds/cards'].includes(`${item}/${tab}`);

// 本人是否在已立项的课题或研究单元里（与外壳同一判断，同一份缓存）：读回前不定默认栏
function useInTopic(): boolean | null {
  const { data } = useViews<{ projects: Project[]; tags: ProjectTag[] }>({ projects: ['project'], tags: ['project_tag'] });
  if (!data) return null;
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  return data.projects.some((p) => p.active && !waiting.has(p.id) && (p.mine || p.member));
}

export function FinItemPage({ me, item, tab: tab0, arg: arg0 }: { me: Me; inTopic: boolean; item: Item; tab: string; arg: string }) {
  const inTopic = useInTopic(), query = useRoute().split('?')[1] ?? '';
  const tabs = inTopic == null ? [] : itemTabs(item, me, inTopic);
  const obj = isObj(item, tab0, arg0), seen = tabs.some(([k]) => k === tab0);
  const tab = inTopic == null ? null : obj || seen ? tab0 : tabs[0]?.[0] ?? null, arg = obj || seen ? arg0 : '';
  if (inTopic == null) return <PageSkeleton rows={3} />;
  if (tab == null) return <Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('没有可看的栏。')}</Blank>;
  return (
    <FinTabs tabs={tabs.map(([k, l]) => [k || '_', l])} value={tab || '_'} onChange={(k) => go(itemHref(item, k === '_' ? '' : k), true)} label={t('{0}的栏', { 0: ITEMS[item] })}>
      <div role="tabpanel" key={tab}>
        {nativeBody(item, tab, arg, query, me) ?? <SectionTab name={tabs.find(([k]) => k === tab)?.[1] ?? ITEMS[item]}>{legacyBody(item, tab, arg, me)}</SectionTab>}
      </div>
    </FinTabs>
  );
}

// 一页里有好几节的栏（调配、盘点、集群、API、人员经费）：左边是各节的名字，右边是选中那一节；各节的内容和办理不变。
// 原来页头右边的按钮（登记、排布、变更经费卡）搬进工具栏：主要的一个是主操作，点它等于点原来那个
function SectionTab({ name, children }: { name: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [tops, setTops] = useState<{ label: string; ghost: boolean }[]>([]);
  const btns = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('.top button') ?? [])].filter((x) => !x.closest('section.card'));
  useEffect(() => {
    const read = () => { const xs = btns().map((x) => ({ label: x.textContent?.trim() ?? '', ghost: x.classList.contains('ghost') })); setTops((o) => (JSON.stringify(o) === JSON.stringify(xs) ? o : xs)); };
    read();
    const ob = new MutationObserver(read);
    ob.observe(box.current!, { childList: true, subtree: true, characterData: true });
    return () => ob.disconnect();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const main = tops.findIndex((x) => !x.ghost), click = (i: number) => btns()[i]?.click();
  useFinBar({ primary: main >= 0 ? <PrimaryBtn onClick={() => click(main)}>{tops[main].label}</PrimaryBtn> : undefined,
    actions: tops.length > 1 ? <>{tops.map((x, i) => i !== main && <BarBtn key={x.label} onClick={() => click(i)}>{x.label}</BarBtn>)}</> : undefined }, [tops]);
  return <div ref={box} className="zz-hide-top"><Sections label={name} back={name}>{children}</Sections></div>;
}
