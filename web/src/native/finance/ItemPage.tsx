// 财务一组并成一项的页：单据、库、项目、工资。栏放进工具栏的分组按钮（手机在大标题下面用分段控件），
// 栏里的页经 useFinBar 补上状态行和主操作。栏、选中的一项、分段都写在地址里（/funds/cards/<卡>?s=…），前进后退可用；旧地址 /req、/petty、/card、/fund、/res 是同一页。
// 当前栏只从地址取（C6）：地址没写栏时，等权限读回再定（在课题里落「申请」，不在落「咨询」），读回前显示占位，不先落到「咨询」。
// 打开一张单据、一笔备用金、一项资源不看栏的权限（能不能看由后台定），没有权限的那一页自己会说。栏的可见性见 nav.ts itemTabs。
// 各栏的代码打开时才载入（tabs.tsx）；各栏要的数据写在 reads.ts，首屏和指到链接时提前取。
import { useEffect } from 'react';
import { useViews, type Me, type Project, type ProjectTag } from '../../api';
import { ITEMS, itemHref, itemTabs, type Item } from '../../nav';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useRoute } from '@/app/Shell';
import { SectionTab } from './TopActs';
import { UUID, finBody } from './tabs';
import { warmFinance } from './warm';
import { Button, Empty, PageSkeleton } from '../kit';
import { FinTabs } from './kit';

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
  // 在不在课题里都看得到同样几栏的（财务岗、中心负责人），不必等课题名单读回
  const same = itemTabs(item, me, false).length === itemTabs(item, me, true).length;
  const read = useInTopic(), inTopic = read ?? (same ? false : null), query = useRoute().split('?')[1] ?? '';
  const tabs = inTopic == null ? [] : itemTabs(item, me, inTopic);
  const obj = isObj(item, tab0, arg0), seen = tabs.some(([k]) => k === tab0);
  const tab = inTopic == null ? null : obj || seen ? tab0 : tabs[0]?.[0] ?? null, arg = obj || seen ? arg0 : '';
  // 代码和数据同时取，不等代码到了才取数（与页面同一份缓存，不会取两遍）
  useEffect(() => { if (tab != null) warmFinance(itemHref(item, tab, arg).slice(1)); }, [item, tab, arg]);
  if (inTopic == null) return <PageSkeleton rows={3} />;
  if (tab == null) return <Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('没有可看的栏。')}</Empty>;
  const body = finBody(item, tab, arg, query, me);
  return (
    <FinTabs tabs={tabs.map(([k, l]) => [k || '_', l])} value={tab || '_'} onChange={(k) => go(itemHref(item, k === '_' ? '' : k), true)} label={t('{0}的栏', { 0: ITEMS[item] })}>
      <div role="tabpanel" key={tab}>
        {body?.legacy ? <SectionTab native={body.legacy === 'panes'} name={tabs.find(([k]) => k === tab)?.[1] ?? ITEMS[item]}>{body.el}</SectionTab> : body?.el}
      </div>
    </FinTabs>
  );
}
