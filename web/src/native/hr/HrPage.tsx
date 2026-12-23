// 人事四项（招录、入职、考核、离职，12-23 重做）：地址、各角色看得到的栏与 nav.ts 的 hrTabs 相同，切栏只换地址。
// 人才库、面试、面试日历三栏正文仍是原来的组件（流程长、分支多），只换外框、去掉重复的标题，手机上的表改成一行一叠。
import { useState } from 'react';
import { Legacy } from '@/components/legacy';
import type { Me } from '../../api';
import { hrHref, hrTabs, type HrItem, type HrNav } from '../../nav';
import { hrBody } from '../../merged';
import { t } from '../../i18n';
import { Empty } from '../kit';
import { ListPage, PageSegs } from '../list';
import { StackTables } from '../stack';
import { NativeAssess } from './AssessPage';
import { NativeCandidates } from './CandidatesPage';
import { NativeExit } from './ExitPage';
import { NativeOnboard } from './OnboardPage';

export function NativeHr({ me, hr, item, tab: tab0 }: { me: Me; hr: HrNav; item: HrItem; tab: string; arg: string }) {
  // api.hr_navigation 是登录后另取的，先到时还没有栏：地址上的栏看不到就落到第一个看得到的栏
  const tabs = hrTabs(item, me, hr);
  const [want, setWant] = useState(tab0);
  const tab = tabs.some(([k]) => k === want) ? want : tabs[0]?.[0] ?? '';
  if (tabs.length === 0) return <Empty>{t('没有可看的栏。')}</Empty>;
  if (item === 'exit') return <NativeExit me={me} />;
  if (item === 'onboard') return <NativeOnboard me={me} />;
  if (item === 'assess') return <NativeAssess me={me} />;
  const go = (k: string) => { setWant(k); history.replaceState(null, '', hrHref(item, k).replace(/^#/, '')); };
  return <>
    <div className="mx-auto max-w-[880px] pt-4"><PageSegs value={tab || 'main'} onChange={(k) => go(k === 'main' ? '' : k)} options={tabs.map(([k, l]): [string, string] => [k || 'main', l])} label={t('招录的分段')} /></div>
    {tab === 'candidate' ? <NativeCandidates me={me} /> : <ListPage><Legacy className="in-tab hire-tab"><StackTables>{hrBody(item, tab, me)}</StackTables></Legacy></ListPage>}
  </>;
}
