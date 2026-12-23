// 并成一项的页（支出、资源、项目、入账、工资、任务、设置、反馈）：页头是这一项的名字，栏用 shadcn 的 Tabs。
// 已改写成原生页面的栏直接显示；其余栏原样放原来那一页的组件（在 Legacy 容器里，按旧样式显示，组件自己的大标题由 .in-tab 收起）。
// 切栏只换地址（history.replaceState），不重载整页。栏的可见性与改版前相同（nav.ts itemTabs）
import { useState, type ReactNode } from 'react';
import type { Me } from '../api';
import { ITEMS, itemHref, itemTabs, type Item } from '../nav';
import { body as legacyBody } from '../merged';
import { t } from '../i18n';
import { Legacy } from '@/components/legacy';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Empty, PageHeader } from './kit';
import { NativeTasks } from './tasks/TasksPage';
import { NativeAdmin } from './admin/AdminPage';
import { NativeAudit, NativeParams } from './admin/ParamsPage';
import { StackTables } from './stack';
import { NativeAsk, NativePetty, NativeRequests } from './requests/RequestsPage';

// 已改写的栏：`项/栏` → 原生页面
function nativeBody(item: Item, tab: string, arg: string, me: Me): ReactNode | null {
  switch (`${item}/${tab}`) {
    case 'requests/': return <NativeRequests me={me} start={arg} />;
    case 'requests/petty': return <NativePetty me={me} />;
    case 'requests/ask': return <NativeAsk me={me} />;
    case 'tasks/': return <NativeTasks me={me} />;
    case 'admin/': return <NativeAdmin me={me} />;
    case 'admin/params': return <NativeParams me={me} />;
    case 'admin/audit': return <NativeAudit me={me} />;
  }
  return null;
}
const DEFAULT = '__default';   // 默认栏（地址里不写）；不能用 main，任务一项里有「主线」栏叫 main
export const NATIVE_TABS = new Set(['requests/', 'requests/petty', 'requests/ask', 'tasks/', 'admin/', 'admin/params', 'admin/audit']);

export function NativeItemPage({ me, inTopic, item, tab: tab0, arg }: { me: Me; inTopic: boolean; item: Item; tab: string; arg: string }) {
  const tabs = itemTabs(item, me, inTopic, tab0);
  // 看不到地址上的栏（或默认栏）的，进第一个看得到的栏
  const [tab, setTab] = useState(() => (tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0] ?? ''));
  const [sub, setSub] = useState(arg);
  const go = (k: string) => { setTab(k); setSub(''); history.replaceState(null, '', itemHref(item, k).replace(/^#/, '')); };
  if (tabs.length === 0) return <><PageHeader title={ITEMS[item]} /><Empty>{t('没有可看的栏。')}</Empty></>;
  const native = nativeBody(item, tab, sub, me);
  return (
    <>
      <PageHeader title={ITEMS[item]} />
      {tabs.length > 1 && (
        <Tabs value={tab || DEFAULT} onValueChange={(v) => go(v === DEFAULT ? '' : v)} className="mb-4">
          <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
            <TabsList>{tabs.map(([k, label]) => <TabsTrigger key={k || DEFAULT} value={k || DEFAULT}>{label}</TabsTrigger>)}</TabsList>
          </div>
        </Tabs>
      )}
      <div role="tabpanel">
        {native ?? <Legacy className={tab === 'polls' ? undefined : 'in-tab'}>{item === 'admin' ? <div className="mx-auto max-w-[880px]"><StackTables>{legacyBody(item, tab, sub, me)}</StackTables></div> : legacyBody(item, tab, sub, me)}</Legacy>}
      </div>
    </>
  );
}
