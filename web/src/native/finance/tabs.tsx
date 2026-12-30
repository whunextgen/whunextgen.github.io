// 单据、库、项目、工资四项的各栏：打开哪一栏才载入哪一栏的代码。原来 ItemPage 静态引入全部栏（连同 merged.tsx 里的旧页面），打开一栏要下 50 个脚本。
// 指到链接、首屏时先取代码用 finTab（warm.ts、native/registry.tsx）
import type { ComponentType, ReactNode } from 'react';
import type { Me } from '../../api';
import { itemRoute, type Item } from '../../nav';
import { page } from '../page';
import { PageSkeleton } from '../kit';

export const UUID = /^[0-9a-f-]{36}$/;
const tab = <P extends object>(load: () => Promise<ComponentType<P>>) => page(load, <PageSkeleton rows={3} />);
const Requests = tab(() => import('./Requests').then((m) => m.FinRequests));
const Petty = tab(() => import('../requests/Petty').then((m) => m.NativePetty));
const Ask = tab(() => import('../requests/Ask').then((m) => m.NativeAsk));
const School = tab(() => import('./School').then((m) => m.FinSchool));
const Library = tab(() => import('./Library').then((m) => m.FinLibrary));
const ResourceOne = tab(() => import('./ResOne').then((m) => m.FinResource));
const Funds = tab(() => import('./Funds').then((m) => m.FinFunds));
const Cards = tab(() => import('./Cards').then((m) => m.FinCards));
const Ledger = tab(() => import('./Cards').then((m) => m.FinLedger));
const Settle = tab(() => import('./Cards').then((m) => m.FinSettle));
const Salary = tab(() => import('./Salary').then((m) => m.FinSalary));
// 仍是旧组件的几栏，外框由 ItemPage 的 SectionTab 画
const Cluster = tab(() => import('../../pages/Cluster').then((m) => m.ClusterPage));
const Api = tab(() => import('../../pages/Api').then((m) => m.ApiPage));
const Pool = tab(() => import('../../pages/Resource').then((m) => m.PoolPage));
const Stock = tab(() => import('../../pages/Resource').then((m) => m.StockPage));
const Staff = tab(() => import('../../pages/Staff').then((m) => m.StaffPage));

export function finBody(item: Item, tab: string, arg: string, query: string, me: Me): { el: ReactNode; legacy?: boolean | 'panes' } | null {
  switch (`${item}/${tab}`) {
    case 'requests/': return { el: <Requests me={me} arg={arg} query={query} /> };
    case 'requests/petty': return { el: <Petty me={me} only={arg || undefined} query={query} /> };
    case 'requests/ask': return { el: <Ask me={me} arg={arg} /> };
    case 'requests/school': return { el: <School me={me} arg={arg} query={query} /> };
    case 'resource/': return { el: <Library me={me} arg={arg} /> };
    case 'resource/cluster': return { el: <Cluster me={me} />, legacy: 'panes' };
    case 'resource/api': return { el: <Api me={me} />, legacy: 'panes' };
    case 'resource/pool': return { el: <Pool me={me} />, legacy: true };
    case 'resource/stock': return UUID.test(arg) ? { el: <ResourceOne me={me} id={arg} /> } : { el: <Stock me={me} />, legacy: true };
    case 'funds/': return { el: <Funds me={me} arg={arg} query={query} /> };
    case 'funds/cards': return { el: <Cards me={me} arg={arg} query={query} /> };
    case 'funds/ledger': return { el: <Ledger me={me} /> };
    case 'funds/settle': return { el: <Settle me={me} query={query} /> };
    case 'staff/': return { el: <Staff me={me} />, legacy: 'panes' };
    case 'staff/salary': return { el: <Salary me={me} arg={arg} /> };
  }
  return null;
}

// 地址指的是哪一栏（含旧地址 /req、/petty、/res、/card、/fund），只取代码
const OLD: Record<string, [Item, string]> = { req: ['requests', ''], petty: ['requests', 'petty'], res: ['resource', 'stock'], card: ['funds', 'cards'], fund: ['funds', ''] };
export function finTab(path: string): { preload: () => void } | null {
  const [, seg = '', id = ''] = path.split('?')[0].split('/');
  const r = Object.hasOwn(OLD, seg) ? { item: OLD[seg][0], tab: OLD[seg][1], arg: id } : itemRoute(path);
  if (!r) return null;
  const hit = finBody(r.item, r.tab, r.arg, '', null as unknown as Me);
  return hit ? (hit.el as unknown as { type: { preload: () => void } }).type : null;
}
