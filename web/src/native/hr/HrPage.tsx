// 人事四项（招录、入职、考核、离职）：地址、各角色看得到的栏与 nav.ts 的 hrTabs 相同；栏在工具栏里，手机上在大标题下面。
// 一个人、一条记录都有自己的地址（/hire/candidate/<编号>、/onboard/<编号>……），旧链接的 ?case=<编号> 是同一页。
// 人才库、面试、面试日历见 HirePages.tsx
import { useRoute } from '@/app/Shell';
import type { Me } from '../../api';
import { go } from '../../bridge';
import { HR_ITEMS, hrHref, hrTabs, type HrItem, type HrNav } from '../../nav';
import { t } from '../../i18n';
import { Blank, Btn } from '../split';
import { FinTabs } from '../finance/kit';
import { NativeAssess } from './AssessPage';
import { NativeCandidates } from './CandidatesPage';
import { NativeExit } from './ExitPage';
import { NativeOnboard } from './OnboardPage';
import { HireTab } from './HirePages';
import { caseOf } from './bits';

export function NativeHr({ me, hr, item, tab: tab0, arg }: { me: Me; hr: HrNav; item: HrItem; tab: string; arg: string }) {
  const id = caseOf(useRoute(), arg);
  // api.hr_navigation 是登录后另取的，先到时还没有栏：地址上的栏看不到就落到第一个看得到的栏
  const tabs = hrTabs(item, me, hr), tab = tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0] ?? '';
  if (tabs.length === 0) return <div className="max-w-2xl pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('没有可看的栏。')}</Blank></div>;
  if (item === 'exit') return <NativeExit me={me} id={id} />;
  if (item === 'onboard') return <NativeOnboard me={me} id={id} />;
  if (item === 'assess') return <NativeAssess me={me} id={id} />;
  return (
    <FinTabs tabs={tabs.map(([k, l]): [string, string] => [k || 'main', l])} value={tab || 'main'} onChange={(k) => go(hrHref(item, k === 'main' ? '' : k), true)} label={t('{0}的栏', { 0: HR_ITEMS[item] })}>
      {tab === 'candidate' ? <NativeCandidates me={me} id={id} /> : <HireTab key={tab} me={me} tab={tab as '' | 'interview' | 'calendar'} id={id} />}
    </FinTabs>
  );
}
