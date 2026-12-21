// 财务一组并成一项的页（改版第三块，12-16）：单据、库、项目、工资。栏放进工具栏的分组按钮（手机在大标题下面用分段控件），
// 栏里的页经 useFinBar 补上状态行、旁边的按钮组和主操作。没有改写的栏原样放原来那一页的组件（Legacy 容器里）。
// 当前栏只从地址取（C6）：地址没写栏时，等权限读回再定（在课题里落「申请」，不在落「咨询」），读回前显示占位，不先落到「咨询」。
// 切栏只换地址（history.replaceState），不重载整页。栏的可见性见 nav.ts itemTabs。
import { useState, type ReactNode } from 'react';
import { useViews, type Me, type Project, type ProjectTag } from '../../api';
import { ITEMS, itemHref, itemTabs, type Item } from '../../nav';
import { body as legacyBody } from '../../merged';
import { School } from '../../pages/School';
import { Procure } from '../../pages/Procure';
import { t } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Empty, PageSkeleton, Segmented } from '../kit';
import { NativeAsk, NativePetty } from '../requests/RequestsPage';
import { FinTabs, useFinBar } from './kit';
import { FinRequests } from './Requests';
import { FinFunds } from './Funds';
import { FinLibrary } from './Library';
import { FinSalary } from './Salary';

export const FIN_ITEMS: Item[] = ['requests', 'resource', 'funds', 'staff'];

function nativeBody(item: Item, tab: string, arg: string, me: Me): ReactNode | null {
  switch (`${item}/${tab}`) {
    case 'requests/': return <FinRequests me={me} start={arg} />;
    case 'requests/petty': return <NativePetty me={me} />;
    case 'requests/ask': return <NativeAsk me={me} />;
    case 'requests/school': return <SchoolTab me={me} start={arg} />;
    case 'resource/': return <FinLibrary me={me} start={arg} />;
    case 'funds/': return <FinFunds me={me} start={arg} />;
    case 'staff/salary': return <FinSalary me={me} start={arg} />;
  }
  return null;
}

// 本人是否在已立项的课题或研究单元里（与外壳同一判断，同一份缓存）：读回前不定默认栏
function useInTopic(): boolean | null {
  const { data } = useViews<{ projects: Project[]; tags: ProjectTag[] }>({ projects: ['project'], tags: ['project_tag'] });
  if (!data) return null;
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  return data.projects.some((p) => p.active && !waiting.has(p.id) && (p.mine || p.member));
}

export function FinItemPage({ me, item, tab: tab0, arg }: { me: Me; inTopic: boolean; item: Item; tab: string; arg: string }) {
  const inTopic = useInTopic();
  const [picked, setPicked] = useState<string | null>(null);
  const [sub, setSub] = useState(arg);
  const tabs = inTopic == null ? [] : itemTabs(item, me, inTopic);
  const want = picked ?? tab0;
  const tab = inTopic == null ? null : tabs.some(([k]) => k === want) ? want : tabs[0]?.[0] ?? null;
  const go = (k: string) => { setPicked(k); setSub(''); history.replaceState(null, '', itemHref(item, k).replace(/^#/, '')); };
  if (inTopic == null) return <PageSkeleton rows={3} />;
  if (tab == null) return <Empty className="py-6">{t('没有可看的栏。')}</Empty>;
  const native = nativeBody(item, tab, sub, me);
  return (
    <FinTabs tabs={tabs.map(([k, l]) => [k || '_', l])} value={tab || '_'} onChange={(k) => go(k === '_' ? '' : k)} label={t('{0}的栏', { 0: ITEMS[item] })}>
      <div role="tabpanel" key={tab}>
        {native ?? <LegacyTab>{legacyBody(item, tab, sub, me)}</LegacyTab>}
      </div>
    </FinTabs>
  );
}

// 还没改写的栏：原来那一页的组件，按旧样式显示；工具栏只留栏
function LegacyTab({ children }: { children: ReactNode }) {
  useFinBar({}, []);
  return <Legacy className="in-tab">{children}</Legacy>;
}

// 单据 › 入账（原 /school 一页的报销与入账、采购两栏）：只给财务岗和中心负责人；采购用分段切换
function SchoolTab({ me, start }: { me: Me; start: string }) {
  const [part, setPart] = useState<'post' | 'procure'>(start === 'procure' ? 'procure' : 'post');
  useFinBar({ status: t('报销在途和学校入账') }, []);
  const pick = (k: 'post' | 'procure') => { setPart(k); history.replaceState(null, '', k === 'procure' ? '/requests/school/procure' : '/requests/school'); };
  return (
    <>
      <Segmented value={part} onChange={pick} options={[['post', t('报销')], ['procure', t('采购')]]} label={t('入账的范围')} size="sm" className="mb-3" />
      <Legacy className="in-tab">{part === 'procure' ? <Procure me={me} /> : <School me={me} />}</Legacy>
    </>
  );
}
