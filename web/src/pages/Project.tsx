import { type ReactNode } from 'react';
import { rpc, type ResourceRequest, type Me, type Project, type ProjectAllocation, type ProjectAsset, type ProjectMember } from '../api';
import { hostsUnits } from '../hosts';
import { Badge, Scholar } from '../ui';
import { can, day, money, num, today } from '../base';
import { Button, Empty, Foot, SectionHead, Status, Table, toneOf } from '../native/kit';
import { KIND } from './Budget';
import { type Act } from './Caps';
import { topicHref, type TopicTab } from '../nav';
import { type UnitShare } from '../token';
import { KIND as RES_KIND, RES_REQ, qty } from './Resource';
import { t, tn, LOCALE } from '../i18n';
import { unitHref } from '../unitBasics';

const q = (n: string | number | null | undefined, unit?: string | null) => (n == null ? '—' : `${num(n).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`);
export const typeText = (r: Project) => r.layer === 'paper' ? t('研究单元') : r.kind === 'project' ? t('课题') : KIND[r.kind];

// 课题页（第二轮整理第 3 步，12-08 定）：#/topic/<编号或 id>[/budget|spend|units|people][/<年度>]，五个标签，概况为默认。公共课题只有概况、预算、支出；可以挂研究单元的（hosts_units，0776）五个都有。
//   概况     负责人、档次、本年的上限和执行；研究单元本期进度；最近里程碑
//   预算     按年度切换：上限（申请提高上限）、申请延续（Apply.tsx 的 TopicApply）、预算行（核定、调剂、已承诺、已入账、剩余；财务岗多一列经费卡）、
//            明细的填报和提交（Budget.tsx 的 BudgetPage）、调剂、按研究单元分列的执行、兑给研究单元的币、复盘和预算期预算（Review.tsx 的 Review）
//   支出     逐笔支出与报销
//   研究单元 本课题下的研究单元，申请研究单元
//   成员     直属成员、设备、接口额度、资源申领、GPU 卡时
// 课题负责人的年度预算动作都在「预算」一栏办；各块放的是原来的组件，按本课题过滤，业务逻辑和权限不变。
// 课题管钱（元），研究单元管迭代（币）：预算行只在课题上，支出申请记两头——钱从哪条预算行出（必填）、哪个研究单元在用（选填）。
// 旧地址 #/project/<课题>[/<年度>][#sec-<节>] 由 main.tsx 的 movedRoute 换到这里；研究单元有自己的主页（Unit.tsx），打开的是研究单元的换到研究单元主页。
export const TOPIC_TAB_NAMES: [TopicTab, string][] = [['overview', t('概况')], ['budget', t('预算')], ['spend', t('支出')], ['units', t('研究单元')], ['people', t('成员')]];
export const topicTabs = (r: Pick<Project, 'kind' | 'layer'> & { hosts_units?: boolean }): [TopicTab, string][] => !hostsUnits(r) ? TOPIC_TAB_NAMES.slice(0, 3) : TOPIC_TAB_NAMES;
// 本人负责（或副手）的课题：#/topic/mine/… 和成员打开 #/budget、#/plan、#/review 时用。财务岗、中心负责人的 mine 对所有课题都为真，只算本人是负责人的
export const myTopics = (me: Me, projects: Project[]) => projects.filter((p) => p.layer !== 'paper' && p.active
  && (can(me, 'read.finance') ? p.owner_id === me.id : p.mine || p.can_recall)).sort((a, b) => a.code.localeCompare(b.code));

// ---------- 课题页和研究单元主页共用的几节 ----------
// 成员名单：成员由中心负责人安排（人员 › 安排），这里只看；研究单元另列池子份额
export function ProjectMembers({ r, me, all, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = typeText(r), isUnit = r.layer === 'paper';
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const removeAct = (m: ProjectMember): Act => ({ title: t('移出名单：{user_name}', { user_name: m.user_name }), submitLabel: t('移出'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  return (
  <section className="card" id="sec-members">
    <h3>{isUnit ? t('成员') : t('直属成员（过渡）')} <span className="h3sub">{members.length} {t('人')}</span></h3>
    {!isUnit && <p className="hint">{t('课题不直接加人，人经研究单元进入课题。这里是原有的直属名单，保留待清理，不再新增；去哪个研究单元由中心负责人安排。')}</p>}
    {isUnit && <p className="hint">{tn('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。成员由中心负责人安排。', { un })}</p>}
    {members.length === 0 ? <Empty>{t('名单暂无成员。')}</Empty> : (
      <div className="scroll"><table>
        <thead><tr><th>{t('成员')}</th><th>{t('加入日期')}</th><th>{t('加入人')}</th>{isUnit && <><th className="r">{t('池子份额')}</th><th className="r">{t('占比')}</th></>}<th className="r">{t('名下接口额度')}</th><th /></tr></thead>
        <tbody>{members.map((m) => (
          <tr key={m.id}><td>{m.user_name}{m.user_id === me.id && <span className="sub2">{t('本人')}</span>}{!m.linked && <span className="sub2">{t('未登录')}</span>}<span className="sub2">{[m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? ''].filter(Boolean).join(' · ')}</span><Scholar url={m.scholar_url} /></td><td>{day(m.joined_on)}</td><td>{m.added_by_name ?? '—'}</td>
            {isUnit && (() => { const sh = shares.find((x) => x.project_id === r.id && x.user_id === m.user_id); return <><td className="r">{sh ? num(sh.coins).toLocaleString(LOCALE) : '—'}</td><td className="r">{sh?.share ? `${Math.round(num(sh.share) * 100)}%` : '—'}</td></>; })()}
            <td className="r">{m.holding > 0 ? t('{holding} 条', { holding: m.holding }) : '—'}</td>
            <td className="r">{r.can_roster && <button className="ghost sm danger" onClick={() => setAct(removeAct(m))}>{t('移出')}</button>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
    {gone.length > 0 && <p className="sub2">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
  </section>
  );
}

// 出资购置的设备：用课题的元买，记在课题的资产上，注明哪个研究单元在用（0302），不进研究单元的池子。
// 课题页列本课题的全部设备，课题负责人、财务岗可改在用的研究单元；研究单元主页（inUnit）列课题出资、在本单元用的设备
export function ProjectAssets({ r, rows: assets, hideEmpty, inUnit, units = [], setAct }: { r: Project; rows: ProjectAsset[]; hideEmpty?: boolean; inUnit?: boolean; units?: Project[]; setAct?: (a: Act) => void }) {
  const un = typeText(r);
  if (hideEmpty && assets.length === 0) return null;
  const unitAct = (a: ProjectAsset): Act => ({ title: t('在用的研究单元：{resource_name}', { resource_name: a.resource_name }), submitLabel: t('保存'),
    hint: t('设备记在课题的资产上，这里注明哪个研究单元在用；只能选本课题下的研究单元，空着即课题自身在用。在用研究单元名单里的人申领时优先。'),
    fields: [{ name: 'unit', label: t('在用的研究单元'), required: false, value: a.unit_id ?? '', options: units.map((k): [string, string] => [k.id, `${k.code} ${k.name}`]) }],
    run: (v) => rpc('set_asset_unit', { stock: a.id, unit: v.unit || null }) });
  return (
  <section id="sec-assets">
    <SectionHead note={inUnit ? t('课题出资的设备、在本研究单元用') : tn('本{un}出资购置的设备', { un })}>{t('资产')}</SectionHead>
    {assets.length === 0 ? <Empty>{inUnit ? t('课题还没有注明在本研究单元用的设备。') : tn('本{un}暂无出资购置的设备。', { un })}</Empty>
      : <Table stack label={t('资产')} align={['l', 'l', 'r', 'r']} head={[t('验收日'), t('设备'), t('数量'), t('单价'), t('预算行'), t('供应商'), inUnit ? t('出资课题') : t('在用的研究单元'), t('当前使用人')]}
        rows={assets.map((a) => [<Nw>{day(a.received_on)}</Nw>, <div className="min-w-28">{a.resource_name}{a.spec && <Sub>{a.spec}</Sub>}</div>, <Nw>{q(a.qty, a.unit)}</Nw>, a.unit_price != null ? money(a.unit_price) : '—', <div className="min-w-24">{a.line_purpose ?? '—'}</div>, <div className="min-w-24">{a.supplier ?? '—'}</div>,
          inUnit ? (r.parent_id ? <a className={LINK} href={topicHref(r.parent_id, 'people')}>{r.parent_name}</a> : '—')
            : <span className="flex min-w-32 flex-wrap items-center gap-2">{a.unit_id ? <a className={LINK} href={unitHref(a.unit_id)}>{a.unit_code} {a.unit_name}</a> : <span className="text-muted-foreground">{t('课题自身')}</span>}
              {a.can_set_unit && setAct && r.active && <Button size="sm" onClick={() => setAct(unitAct(a))}>{t('修改')}</Button>}</span>, <Nw>{a.holders ?? t('在库')}</Nw>])} />}
    <Foot>{inUnit ? t('设备用课题的钱买，记在课题的资产上，由课题负责人或财务岗注明在本研究单元用；不进研究单元的池子。设备归中心，由课题的人使用，本研究单元名单里的人申领时优先。')
      : tn('设备用{un}的钱买，记在{un}的资产上，并注明哪个研究单元在用（课题负责人、财务岗可改）；不进研究单元的池子。设备归中心，记入领用台账，由课题的人使用，不按公共设备的规矩；在用研究单元名单里的人申领时优先，没注明研究单元的，{un}名单里的人优先。', { un })}</Foot>
  </section>
  );
}
const LINK = 'hover:text-brand hover:underline';
const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;
const Nw = ({ children }: { children: ReactNode }) => <span className="whitespace-nowrap">{children}</span>;

// 发给名单内成员的接口额度，负责人可收回
export function ProjectAllocs({ r, rows: allocs, setAct, hideEmpty }: { r: Project; rows: ProjectAllocation[]; setAct: (a: Act) => void; hideEmpty?: boolean }) {
  const un = typeText(r);
  if (hideEmpty && allocs.length === 0) return null;
  return (
  <section id="sec-api">
    <SectionHead note={t('已发放给成员')}>{t('接口额度')}</SectionHead>
    {allocs.length === 0 ? <Empty>{tn('本{un}暂无已发放的接口额度。', { un })}</Empty>
      : <Table stack label={t('接口额度')} className="[&_td]:whitespace-nowrap" align={['l', 'l', 'r', 'r', 'l', 'l', 'l', 'r']} head={[t('接口'), t('使用人'), t('额度'), t('已用'), t('起始'), t('到期'), t('状态'), '']}
        rows={allocs.map((a) => [a.resource_name, a.user_name, q(a.quota, a.unit), <>{a.used == null ? t('未回写') : q(a.used, a.unit)}{a.used_on && <Sub>{t('截至')} {day(a.used_on)}</Sub>}</>, day(a.from_date), a.to_date ? day(a.to_date) : t('长期'),
          a.returned_on ? <Status tone="off">{day(a.returned_on)} {t('收回')}</Status> : a.current ? <Status tone="doing">{t('在用')}</Status> : <Status tone="alert">{t('已到期')}</Status>,
          r.can_recall && !a.returned_on && <Button size="sm" kind="danger" onClick={() => setAct({ title: t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), submitLabel: t('收回'), danger: true,
              hint: t('收回日记为当日（{0}）。发放给 {user_name} 的密钥同时从中台删除；服务商侧的密钥须请财务岗另行停用或轮换。', { 0: today(), user_name: a.user_name }), fields: [], run: () => rpc('recall_project_allocation', { id: a.id }) })}>{t('收回')}</Button>])} />}
    <Foot>{tn('接口额度记在{un}名下，仅发放给名单内人员。成员离开或不再需要额度时，由负责人在此收回；收回后发放给该成员的密钥同时从中台删除。', { un })}</Foot>
  </section>
  );
}

// 资源申领记录
export function ResReqList({ rows: resReqs, sub }: { rows: ResourceRequest[]; sub: ReactNode }) {
  return (
    <section id="sec-resreq">
      <SectionHead note={sub} actions={<><Button size="sm" href="#/resource">{t('申领资源')}</Button><Button size="sm" href="#/s-res">{t('资源汇总')}</Button></>}>{t('资源申领')}</SectionHead>
      {resReqs.length === 0 ? <Empty>{t('暂无资源申领记录。')}</Empty>
        : <Table stack label={t('资源申领')} align={['l', 'l', 'l', 'r']} head={[t('提交日期'), t('申请人'), t('资源'), t('申领'), t('用途'), t('状态')]}
          rows={resReqs.map((q) => [<Nw>{day(q.created_at)}</Nw>, <Nw>{q.requester_name}</Nw>, q.resource_id ? <a className={LINK} href={`#/res/${q.resource_id}`}>{q.resource_name}</a> : t('{0}（未指定）', { 0: RES_KIND[q.kind] }), <Nw>{qty(q.amount, q.unit)}</Nw>, <div className="min-w-32">{q.purpose}</div>, <Status tone={toneOf(RES_REQ[q.status][1])}>{RES_REQ[q.status][0]}</Status>])} />}
    </section>
  );
}
