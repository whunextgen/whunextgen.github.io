import { useState, type ReactNode } from 'react';
import type { Me } from './api';
import { Empty, can } from './ui';
import { ITEMS, itemHref, itemTabs, type Item } from './nav';
import { Requests } from './pages/Requests';
import { PettyPage } from './pages/Petty';
import { Ask } from './pages/Ask';
import { PoolPage, ResourcePage, StockPage } from './pages/Resource';
import { ClusterPage } from './pages/Cluster';
import { ApiPage } from './pages/Api';
import { Funds } from './pages/Funds';
import { Overview } from './pages/Overview';
import { SyncPage } from './pages/Sync';
import { Settle } from './pages/Settle';
import { School } from './pages/School';
import { Procure } from './pages/Procure';
import { StaffPage } from './pages/Staff';
import { SalaryPage } from './pages/Salary';
import { Tasks } from './pages/Tasks';
import { GroupNoticePage } from './pages/GroupNotice';
import { RotationPage } from './pages/Rotation';
import { MainTaskPage } from './mainTask';
import { MeetPage } from './meet';
import { Admin } from './pages/Admin';
import { Rules } from './pages/Rules';
import { History } from './pages/Legacy';
import { PalettePoll } from './pages/Palette';
import { Naming } from './pages/Naming';
import { FeedbackPage } from './feedback';
import { FeedbackRoutePage } from './pages/FeedbackRoute';
import { ReleasesPage } from './pages/Releases';
import { RuleParamsPage } from './pages/RuleParams';
import { AuditPage } from './pages/System';
import { PeopleSettings, RecruitSettings } from './pages/hr/Settings';
import { t } from './i18n';

// 并成一项的页（第二轮整理第 5 步）：支出、资源、项目、入账、工资、任务、设置、反馈。
// 页头是这一项的名字和各栏；栏里原样放原来那一页的组件（流程、权限、数据不变），组件自己的大标题由样式 .in-tab 收起，按钮照旧。
// 集群一栏原样嵌入 ClusterPage，不改它的代码。切栏只换地址（history.replaceState），不重载整页
export function body(item: Item, tab: string, arg: string, me: Me): ReactNode {
  switch (`${item}/${tab}`) {
    case 'requests/': return <Requests me={me} start={arg} />;
    case 'requests/petty': return <PettyPage me={me} />;
    case 'requests/ask': return <Ask me={me} />;
    case 'resource/': return <ResourcePage me={me} />;
    case 'resource/cluster': return <ClusterPage me={me} />;
    case 'resource/api': return <ApiPage me={me} />;
    case 'resource/pool': return <PoolPage me={me} />;
    case 'resource/stock': return <StockPage me={me} />;
    case 'funds/': return <Funds me={me} />;
    case 'funds/cards': return <Overview me={me} />;
    case 'funds/ledger': return <SyncPage />;
    case 'funds/settle': return <Settle me={me} />;
    // 改版第三块（12-16）：入账（原 /school 一页的报销与入账、采购）并进单据的「入账」栏，采购在栏里切换（参数 procure）
    case 'requests/school': return arg === 'procure' ? <Procure me={me} /> : <School me={me} />;
    case 'staff/': return <StaffPage me={me} />;
    case 'staff/salary': return <SalaryPage me={me} />;
    case 'tasks/': return <Tasks me={me} />;
    case 'tasks/notice': return <GroupNoticePage me={me} />;
    case 'tasks/rotation': return <RotationPage me={me} />;
    case 'tasks/main': return <MainTaskPage me={me} />;
    case 'tasks/meet': return <MeetPage me={me} />;
    case 'admin/': return <Admin me={me} />;
    case 'admin/rules': return <Rules me={me} />;
    case 'admin/params': return <RuleParamsPage me={me} />;
    // 招聘的配置（方向、面试官、信的正文、邮件拉取）和人员的配置（网站、ARR、Aldine），12-23 从原来的人事几页挪来
    case 'admin/recruit': return <RecruitSettings me={me} />;
    case 'admin/people': return <PeopleSettings me={me} />;
    case 'admin/audit': return <AuditPage me={me} />;
    case 'admin/history': return <History staff={can(me, 'read.legacy')} />;
    // 配色投票、中台征名已结束：只读看结果，不出投票、提名按钮
    case 'admin/polls': return <><PalettePoll readOnly /><Naming readOnly /></>;
    case 'feedback/': return <FeedbackPage me={me} />;
    case 'feedback/routes': return <FeedbackRoutePage me={me} />;
    case 'feedback/releases': return <ReleasesPage me={me} />;
  }
  return null;
}

export function ItemPage({ me, inTopic, item, tab: tab0, arg }: { me: Me; inTopic: boolean; item: Item; tab: string; arg: string }) {
  const tabs = itemTabs(item, me, inTopic, tab0);
  // 看不到地址上的栏（或默认栏）的，进第一个看得到的栏
  const [tab, setTab] = useState(() => (tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0] ?? ''));
  const [sub, setSub] = useState(arg);
  const go = (k: string) => { setTab(k); setSub(''); history.replaceState(history.state, '', itemHref(item, k)); };
  if (tabs.length === 0) return <><div className="top"><h2>{ITEMS[item]}</h2></div><Empty>{t('没有可看的栏。')}</Empty></>;
  return (
    <>
      <div className="top"><h2>{ITEMS[item]}</h2></div>
      {tabs.length > 1 && <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>{tabs.map(([k, label]) => <button key={k || 'main'} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => go(k)}>{label}</button>)}</div>}
      {/* 投票结果一栏有两块，各自的标题留着 */}
      <div role="tabpanel" className={tab === 'polls' ? undefined : 'in-tab'}>{body(item, tab, sub, me)}</div>
    </>
  );
}
