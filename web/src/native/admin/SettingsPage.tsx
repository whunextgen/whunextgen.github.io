// 设置：栏在工具栏里（手机在大标题下面），每一栏左边是这一栏的几项，右边是选中的一项。栏的可见性见 nav.ts itemTabs
import type { ReactNode } from 'react';
import type { Me } from '../../api';
import { can } from '../../base';
import { go } from '../../bridge';
import { itemHref, itemTabs } from '../../nav';
import { t } from '../../i18n';
import { Rules } from '../../pages/Rules';
import { History } from '../../pages/Legacy';
import { PalettePoll } from '../../pages/Palette';
import { Naming } from '../../pages/Naming';
import { PeopleSettings, RecruitSettings } from '../../pages/hr/Settings';
import { Sections } from '../finance/Sections';
import { NativeAdmin } from './AdminPage';
import { NativeAudit, NativeParams } from './ParamsPage';
import { YearSettings } from '../year/YearSettings';
import { Button, Empty } from '../kit';
import { FinTabs } from '../finance/kit';

// 分节的几栏：左边是各节的名字，右边是选中的一节
function sections(tab: string, me: Me): ReactNode {
  switch (tab) {
    case 'rules': return <Rules me={me} />;
    // 招聘的配置（方向、面试官、信的正文、邮件拉取）和人员的配置（网站、ARR、Aldine），12-23 从原来的人事几页挪来
    case 'recruit': return <RecruitSettings me={me} />;
    case 'people': return <PeopleSettings me={me} />;
    case 'history': return <History staff={can(me, 'read.legacy')} />;
    // 配色投票、中台征名已结束：只读看结果，不出投票、提名按钮
    case 'polls': return <><PalettePoll readOnly /><Naming readOnly /></>;
  }
  return null;
}

export function NativeSettings({ me, inTopic, tab: tab0 }: { me: Me; inTopic: boolean; tab: string; arg: string }) {
  const tabs = itemTabs('admin', me, inTopic, tab0), tab = tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0];
  if (tab == null) return <Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('没有可看的栏。')}</Empty>;
  return (
    <FinTabs tabs={tabs.map(([k, l]) => [k || '_', l])} value={tab || '_'} onChange={(k) => go(itemHref('admin', k === '_' ? '' : k), true)} label={t('{0}的栏', { 0: t('设置') })}>
      <div role="tabpanel" key={tab}>
        {tab === '' ? <NativeAdmin me={me} /> : tab === 'params' ? <NativeParams me={me} /> : tab === 'audit' ? <NativeAudit me={me} /> : tab === 'year' ? <YearSettings />
          : <Sections name={tabs.find(([k]) => k === tab)![1]}>{sections(tab, me)}</Sections>}
      </div>
    </FinTabs>
  );
}
