// 设置：栏在工具栏里（手机在大标题下面），每一栏左边是这一栏的几项，右边是选中的一项。栏的可见性见 nav.ts itemTabs
// 要求、历史数据、投票结果三栏的内容和办理仍是 pages 里原来的组件
import type { Me } from '../../api';
import { go } from '../../bridge';
import { body as legacyBody } from '../../merged';
import { itemHref, itemTabs } from '../../nav';
import { t } from '../../i18n';
import { SectionTab } from '../finance/TopActs';
import { NativeAdmin } from './AdminPage';
import { NativeAudit, NativeParams } from './ParamsPage';
import { Button, Empty } from '../kit';
import { FinTabs } from '../finance/kit';

export function NativeSettings({ me, inTopic, tab: tab0, arg }: { me: Me; inTopic: boolean; tab: string; arg: string }) {
  const tabs = itemTabs('admin', me, inTopic, tab0), tab = tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0];
  if (tab == null) return <Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('没有可看的栏。')}</Empty>;
  return (
    <FinTabs tabs={tabs.map(([k, l]) => [k || '_', l])} value={tab || '_'} onChange={(k) => go(itemHref('admin', k === '_' ? '' : k), true)} label={t('{0}的栏', { 0: t('设置') })}>
      <div role="tabpanel" key={tab}>
        {tab === '' ? <NativeAdmin me={me} /> : tab === 'params' ? <NativeParams me={me} /> : tab === 'audit' ? <NativeAudit me={me} />
          : <SectionTab native={tab !== 'polls' && tab !== 'people'} name={tabs.find(([k]) => k === tab)![1]}>{legacyBody('admin', tab, arg, me)}</SectionTab>}
      </div>
    </FinTabs>
  );
}
