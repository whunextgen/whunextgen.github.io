// 资源（12-23 第二次审）：先是几个数，操作是按钮（投入、兑换、申领），下面是支出表；点一个数或一行进入明细，看内容不弹层。
// 地址接在 base 后面：coin 名义币　gpu 卡时　api 接口额度　q-<编号> 一份申领　a-<编号> 一条接口额度　e-<编号> 一件资产
// 数据、权限和接口调用与原来相同（token.tsx、pages/Resource.tsx、pages/Project.tsx）。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type ApiGrant, type ApiQuarter, type ClusterAccount, type ClusterQuota, type ClusterRequest, type LinePick, type Me, type Project, type ProjectAllocation, type ProjectAsset, type ProjectTag, type Req, type ResourcePick, type ResourcePlan, type ResourceRequest, type UnitApiKey, type UnitExec, type UnitKeyAccess } from '../../api';
import { can, day, money, num, reqBadge, today } from '../../base';
import { LOCALE, t } from '../../i18n';
import { topicHref } from '../../nav';
import { clusterRegAct, clusterReqAct, hoursValid, type UnitPool, type UnitShare } from '../../token';
import { KIND as RES_KIND, RES_REQ, SecretDialog, qty, resourceReqActs } from '../../pages/Resource';
import { Legacy } from '@/components/legacy';
import type { Act } from './parts';
import { type Back, Button, DataTable, Empty, type Fact, Facts, Loading, type MenuAct, MenuButton, notify, PaneHead, SectionHead, Stats } from '../kit';

export interface ComputeGrant { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string; expires_on: string | null }
interface UnitCoin { id: string; kind: 'invest' | 'compute' | 'budget' | 'api' | 'expire'; amount: string; user_name: string | null; note: string | null; created_at: string }
interface UnitBalance { project_id: string; balance: string; hours: string; can_buy: boolean; api_quota: string; api_unit: string | null }
interface CoinMine { balance: string; price: string | null; real?: string; real_frozen?: string }
type Views = {
  tp: { key: string; value: unknown }[]; pools: UnitPool[]; shares: UnitShare[]; ucoin: UnitCoin[]; ubal: UnitBalance[]; cm: CoinMine[]; aq: ApiQuarter[]; ukey: UnitApiKey[]; kacc: UnitKeyAccess[];
  cq: ClusterQuota[]; mine: ClusterAccount[]; creqs: ClusterRequest[]; use: { period_start: string; hours: string; reported_at: string }[];
  plans: ResourcePlan[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[];
};

const ACC: Record<ClusterAccount['status'], string> = { pending: t('待集群核对'), ok: t('已核对'), bad: t('未通过') };
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按集群登记的邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };
const coin = (v: string | number | null | undefined) => (v == null ? '—' : num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
const pct = (v: string | number | null | undefined) => (v == null ? '—' : `${Math.round(num(v) * 100)}%`);
const at_ = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const Lines = ({ rows }: { rows: ReactNode[] }) => <span className="block space-y-1">{rows.map((x, i) => <span key={i} className="block">{x}</span>)}</span>;
const recent = <T,>(xs: T[], key: (x: T) => string) => [...xs].sort((a, b) => key(b).localeCompare(key(a)));

export function ResourcePane({ me, unit, live, base, item, spends, cgrants, agrants, allocs, assets, resreqs, exec, reqs, setAct, onChange }: {
  me: Me; unit: Project; live: boolean; base: string; item?: string; spends: boolean; cgrants: ComputeGrant[]; agrants: ApiGrant[]; allocs: ProjectAllocation[]; assets: ProjectAsset[]; resreqs: ResourceRequest[]; exec: UnitExec[]; reqs: Req[]; setAct: (a: Act) => void; onChange: () => void;
}) {
  const f = { project_id: unit.id };
  const { data, error, reload } = useViews<Views>({
    tp: ['token_param'], pools: ['unit_pool'], shares: ['unit_share'], ucoin: ['unit_coin', f], ubal: ['unit_coin_balance', f], cm: ['coin_mine'], aq: ['api_quarter'], ukey: ['unit_api_key', f], kacc: ['unit_key_access', f],
    cq: ['cluster_quota', f], mine: ['cluster_account', { user_id: me.id }], creqs: ['cluster_request', { user_id: me.id }], use: ['cluster_usage', f],
    plans: ['resource_plan'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'],
  }, unit.id);
  const [showKey, setShowKey] = useState(false);
  if (!data) return <Loading error={error} />;
  // 办完本段和整页都重读
  const go = (a: Act) => setAct({ ...a, run: (v) => a.run(v).then((x) => { reload(); return x; }) });
  const done = () => { reload(); onChange(); };

  // ---------- 名义币、兑换 ----------
  const pool = live ? data.pools.find((p) => p.project_id === unit.id) : undefined;
  const ub = data.ubal[0], cm = data.cm[0], aq = data.aq[0], uk = data.ukey[0];
  const price = cm?.price != null ? num(cm.price) : null, mine = num(cm?.balance), real = num(cm?.real), bal = num(ub?.balance ?? 0);
  const room = aq ? Math.max(num(aq.room), 0) : 0, fx = aq?.fx_rate != null ? num(aq.fx_rate) : 1, perCoin = aq ? num(aq.api_rate) / fx : 0;
  const maxCoins = aq ? Math.min(bal, Math.floor(room / perCoin * 100) / 100) : 0;
  const noPrice = price == null || price <= 0;
  const gpuMax = noPrice ? 0 : Math.floor(bal / price!), realGpuMax = noPrice ? 0 : Math.floor(real / price!);
  const noApi = !aq ? t('本季度的兑换比例尚未公布') : !aq.resource_id ? t('财务岗尚未指定研究单元的 key 开在哪个接口资源上') : room <= 0 ? t('本季度全中心可换的 API 额度已换满') : '';
  const gpuWhy = noPrice ? t('卡时标价未公布，暂不能换 GPU 卡时') : bal < price! ? t('研究单元账上的名义币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '';
  const apiWhy = bal <= 0 ? t('研究单元账上没有名义币：投入代币或课题预算兑入后即可换') : noApi;
  const realGpuWhy = noPrice ? t('卡时标价未公布，暂不能换 GPU 卡时') : real < price! ? t('本人的实际币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '';
  const realApiWhy = noApi;
  const invest: Act = { title: t('投给研究单元：{name}', { name: unit.name }), submitLabel: t('投入'), hint: t('本人余额 {0}（名义币和实际币），先扣快过期的名义币；投入后都成为研究单元的名义币，当季作废。', { 0: coin(mine) }),
    fields: [{ name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('invest_coins', { project: unit.id, amount: v.amount, note: v.note || null }) };
  const buyGpu: Act = { title: t('换 GPU 卡时：{name}', { name: unit.name }), submitLabel: t('换'), hint: t('按标价每卡时 {0} 币，从研究单元的名义币账上扣；账上 {1}，最多可换 {2} 卡时。兑换后到本页「GPU 卡时」查看集群执行回执。确认额度已同步后，已核对的成员可复制本单元的 QOS 参数来提交作业。', { 0: coin(price), 1: coin(bal), 2: gpuMax }),
    fields: [{ name: 'hours', label: t('卡时'), type: 'number' }], run: (v) => rpc('buy_compute', { project: unit.id, hours: v.hours }) };
  const buyApi: Act | null = aq ? { title: t('换 API 额度：{name}', { name: unit.name }), submitLabel: t('换'),
    hint: t('本季度 1 币兑 {0} 元 API 额度{1}，从研究单元的账上扣，计入本研究单元的 key（{resource_name}）。全中心本季度还可换 {2} {unit}，换满即止；账上 {3}，这次最多用 {4} 名义币。只能单向兑换。', { 0: num(aq.api_rate), 1: aq.fx_rate != null ? t('，按 1 {unit} = {0} 元折成 {1} {unit}', { unit: aq.unit, 0: num(aq.fx_rate), 1: Math.round(perCoin * 10000) / 10000 }) : '', resource_name: aq.resource_name ?? '', 2: money(room), unit: aq.unit, 3: coin(bal), 4: coin(maxCoins) }),
    fields: [{ name: 'coins', label: t('换出的名义币'), type: 'number' }], run: (v) => rpc('buy_api_quota', { project: unit.id, coins: v.coins }) } : null;
  const realGpu: Act = { title: t('用实际币换 GPU 卡时：{name}', { name: unit.name }), submitLabel: t('换'), hint: t('按本季度标价每卡时 {0} 币，从本人的实际币扣（不经研究单元账）；本人实际币 {1}，最多可换 {2} 卡时。只能给本人所在的研究单元换，换后不能换回。', { 0: coin(price), 1: coin(real), 2: realGpuMax }),
    fields: [{ name: 'hours', label: t('卡时'), type: 'number' }], run: (v) => rpc('buy_compute_real', { project: unit.id, hours: v.hours }) };
  const realApi: Act | null = aq ? { title: t('用实际币换 API 额度：{name}', { name: unit.name }), submitLabel: t('换'),
    hint: t('本季度 1 币兑 {0} 元 API 额度，与名义币同一比例、同一全中心上限（还可换 {1} {unit}），从本人的实际币扣，计入本研究单元的 key。本人实际币 {2}。只能给本人所在的研究单元换，换后不能换回。', { 0: num(aq.api_rate), 1: money(room), unit: aq.unit, 2: coin(real) }),
    fields: [{ name: 'coins', label: t('换出的实际币'), type: 'number' }], run: (v) => rpc('buy_api_quota_real', { project: unit.id, coins: v.coins }) } : null;
  const flow = (c: UnitCoin) => c.kind === 'invest' ? `${t('{0} 投入 {1}', { 0: c.user_name ?? '', 1: coin(c.amount) })}${c.note ? t('：{note}', { note: c.note }) : ''}` : c.kind === 'budget' ? t('课题预算兑入 {0}', { 0: coin(c.amount) })
    : c.kind === 'expire' ? t('到期作废 {0}', { 0: coin(-num(c.amount)) }) : t('{0} {1}，用去 {2}', { 0: c.user_name ?? '', 1: c.note ?? t('换卡时'), 2: coin(-num(c.amount)) });
  const quota = (v: string | number, u: string | null | undefined) => `${money(v)}${u ? ` ${u}` : ''}`;

  // ---------- 池子 ----------
  const shares = data.shares.filter((s) => s.project_id === unit.id).sort((a, b) => num(b.coins) - num(a.coins));
  const cap = pool?.pool_cap == null ? null : num(pool.pool_cap);
  const capAct: Act = { title: t('池子上限：{name}', { name: unit.name }), submitLabel: t('保存'), hint: t('按立项时核定的数填写；超过上限的不计。不设上限请留空。'),
    fields: [{ name: 'cap', label: t('上限（份额）'), type: 'number', required: false, value: cap != null ? String(cap) : '' }], run: (v) => rpc('set_pool_cap', { project: unit.id, cap: v.cap || null }) };

  // ---------- 集群 ----------
  const cq = live ? data.cq[0] : undefined, acc = data.mine[0], ack = cq?.last_ack;
  const openReq = data.creqs.find((r) => r.status === 'open'), lastReq = recent(data.creqs, (x) => x.created_at)[0];
  const hasAcc = !!acc && acc.status !== 'bad', inList = !!cq?.members.some((m) => m.user_id === me.id);
  const conv = (a: ReturnType<typeof clusterReqAct>): Act => ({ title: a.title, hint: a.hint, submitLabel: a.label, fields: a.fields, run: a.run });
  const regAct = conv(clusterRegAct(acc)), reqAct = conv(clusterReqAct());
  const qosArg = cq ? `--qos=${cq.qos}` : '';
  const copy = () => navigator.clipboard.writeText(qosArg).then(() => notify.ok(t('已复制')), () => notify.err(t('复制失败，请选中参数手动复制。')));
  const userOf = (m: ClusterQuota['members'][number]) => m.cluster_user ?? (m.user_id === me.id && acc ? `${acc.username}（${ACC[acc.status]}）` : m.user_id === me.id && openReq ? `${openReq.username}（${t('申请待开通')}）` : t('未登记或待核对'));

  // ---------- 申领（只列所挂课题的预算行，直接记在本研究单元名下） ----------
  const inTopic = <T extends { project_id: string }>(xs: T[]) => xs.filter((x) => x.project_id === unit.parent_id);
  const R = resourceReqActs(me, { plans: inTopic(data.plans), lines: inTopic(data.lines), projects: data.projects, tags: data.tags, picks: data.picks });
  const canAsk = live && (unit.member || unit.owner_id === me.id);
  const ask = (kind: 'api' | 'asset') => { const a = R.reqAct(kind); go({ title: a.title, submitLabel: a.label, hint: t('计入所选预算行。本研究单元负责人同意后，由财务岗批准并分发；不要填写任何密钥。'), fields: a.fields.filter((x) => x.name !== 'unit_id'), run: (v) => a.run({ ...v, unit_id: unit.id }) }); };
  const what = (q: ResourceRequest) => q.resource_name ?? t('{0}（未指定）', { 0: RES_KIND[q.kind] });
  const state = (a: ProjectAllocation) => a.returned_on ? t('{0} 收回', { 0: day(a.returned_on) }) : a.current ? t('在用') : t('已到期');

  // ---------- 进入一层的明细 ----------
  const back: Back = { label: t('资源'), href: base };
  const inner = (at: string): { title: string; sub?: ReactNode; actions?: ReactNode; body: ReactNode } | null => {
    const id = at.slice(2);
    if (at === 'coin' && pool) return { title: t('名义币'), sub: t('账上 {0}，当季作废', { 0: coin(bal) }),
      actions: mine > 0 || caps ? <>{mine > 0 && <Button onClick={() => go(invest)}>{t('投入代币')}</Button>}{caps && <Button onClick={() => go(capAct)}>{cap != null ? t('修改池子上限') : t('登记池子上限')}</Button>}</> : undefined,
      body: <>
        <Facts rows={[[t('来源'), t('任何人投入的名义币或实际币，以及课题用「算力与模型接口」预算兑入的，记入后都是名义币。代币不是经费。')],
          [t('本人'), num(cm?.real_frozen) > 0 && t('本人另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: coin(cm?.real_frozen) })]]} />
        <SectionHead note={pool.level >= 1 ? t('已解锁，铸造率挂牌后按份额铸造实际币') : t('锁定中，取得第一个外部成果时解锁')}>{t('池子份额')}</SectionHead>
        <Facts rows={[[t('份额'), `${coin(pool.coins)}${cap != null ? t('，核定上限 {0}{1}', { 0: coin(cap), 1: num(pool.coins) > cap ? t('，超出部分不计') : '' }) : ''}`],
          [t('各人'), shares.length > 0 ? <Lines rows={shares.map((s) => `${s.user_name}　${coin(s.coins)}　${pct(s.share)}`)} /> : pool.people > 0 ? t('各人的份额仅本研究单元的成员可见。') : t('还没有人投入。')],
          [t('怎么算'), t('投入多少记多少份额，花掉和季末作废只减余额，不减份额。解锁后按份额铸造实际币，不过期。')]]} />
        {data.ucoin.length > 0 && <><SectionHead>{t('流水')}</SectionHead>
          <DataTable label={t('流水')} rows={recent(data.ucoin, (x) => x.created_at)} id={(c) => c.id} cols={[
            { key: 'what', label: t('事项'), main: true, cell: flow }, { key: 'on', label: t('日期'), right: true, cell: (c) => day(c.created_at), sort: (c) => c.created_at }]} phone={(c) => ({ title: flow(c), value: day(c.created_at) })} /></>}
      </> };
    if (at === 'gpu' && pool) return { title: t('GPU 卡时'), sub: cq?.next_expiry ? t('剩余 {0}，最近一笔 {1} 到期', { 0: coin(cq.left_hours), 1: day(cq.next_expiry) }) : t('剩余 {0}', { 0: coin(cq?.left_hours ?? ub?.hours ?? 0) }),
      actions: <>{gpuActs.length > 0 && <MenuButton label={t('兑换')} acts={gpuActs} />}{cq && <Button onClick={copy}>{t('复制 QOS 参数')}</Button>}</>,
      body: <>
        <Facts rows={[[t('累计换得'), cq ? coin(cq.granted_hours) : coin(ub?.hours ?? 0)], [t('已用'), cq && coin(cq.used_hours)], [t('已过期'), cq && coin(cq.expired_hours)], [t('有效期'), t('每笔兑换买后 {0}内有效，先买的先扣。', { 0: hoursValid(data.tp) })],
          [t('执行回执'), cq && (ack ? `${ack.ok ? t('已执行') : t('未执行')} · ${t('总额度 {0} 卡时', { 0: coin(ack.hours) })} · ${at_(ack.at)}${ack.note ? ` · ${ack.note}` : ''}` : t('集群一侧尚未回执，额度还没有在集群上执行。'))],
          [t('提交作业'), cq && <><code className="block font-mono text-small break-all">{`sbatch ${qosArg} --gres=gpu:1 --time=01:00:00 job.sh`}</code><span className="mt-1 block text-small text-muted-foreground">{t('同时最多 {0} 张卡', { 0: cq.gpu_cap })}{t('。示例是 1 张卡、1 小时，把 job.sh 换成自己的脚本；卡数 × 时长超过剩余卡时的作业不会启动。')}</span></>],
          [t('各期用量'), data.use.length > 0 && <Lines rows={recent(data.use, (x) => x.period_start).slice(0, 6).map((u) => t('{0} 起一期 {1} 卡时，报回于 {2}', { 0: day(u.period_start), 1: coin(u.hours), 2: at_(u.reported_at) }))} />]]} />
        {inList && <><SectionHead actions={<>{!hasAcc && !openReq && <Button onClick={() => go(reqAct)}>{reqAct.title}</Button>}{!openReq && <Button onClick={() => go(regAct)}>{regAct.title}</Button>}
          {openReq && <Button onClick={() => go({ title: t('撤回这份集群账号申请？'), submitLabel: t('撤回申请'), danger: true, fields: [], run: () => rpc('cancel_cluster_request', { id: openReq.id }) })}>{t('撤回申请')}</Button>}</>}>{t('我的集群用户名')}</SectionHead>
          <Facts rows={[[t('用户名'), acc ? acc.username : openReq?.username ?? t('未登记')], [t('状态'), acc ? `${ACC[acc.status]}${acc.note ? `：${acc.note}` : ''}` : openReq ? t('已于 {0} 申请，等集群一侧同步时开通。', { 0: at_(openReq.created_at) }) : ''],
            [t('来源'), acc?.status === 'ok' && t('{0}。不是你的账号请改正。', { 0: SRC[acc.source] })], [t('上次申请'), !hasAcc && lastReq?.status === 'failed' && t('{0} 没有开通：{1}', { 0: lastReq.username, 1: lastReq.note ?? '' })]]} /></>}
        {cq && <><SectionHead>{t('成员的集群用户名')}</SectionHead><DataTable label={t('成员的集群用户名')} rows={cq.members} id={(m) => m.user_id ?? m.name} cols={[
          { key: 'name', label: t('姓名'), main: true, cell: (m) => m.name, sort: (m) => m.name }, { key: 'user', label: t('用户名'), cell: userOf, sort: userOf }]} phone={(m) => ({ title: m.name, value: userOf(m) })} /></>}
        {cgrants.length > 0 && <><SectionHead>{t('换得记录')}</SectionHead><DataTable label={t('换得记录')} rows={cgrants} id={(g) => g.id} initial={['on', 'desc']} cols={[
          { key: 'on', label: t('日期'), main: true, cell: (g) => day(g.bought_at), sort: (g) => g.bought_at }, { key: 'who', label: t('经手'), cell: (g) => g.bought_by_name ?? '—' }, { key: 'exp', label: t('到期'), cell: (g) => (g.expires_on ? day(g.expires_on) : '—'), sort: (g) => g.expires_on },
          { key: 'coins', label: t('名义币'), right: true, cell: (g) => coin(g.coins), sort: (g) => num(g.coins) }, { key: 'h', label: t('卡时'), right: true, cell: (g) => coin(g.hours), sort: (g) => num(g.hours) }]}
          phone={(g) => ({ title: t('{0} 卡时', { 0: coin(g.hours) }), sub: [day(g.bought_at), g.bought_by_name, g.expires_on && t('{0} 到期', { 0: day(g.expires_on) })].filter(Boolean).join(' · '), value: t('{0} 名义币', { 0: coin(g.coins) }) })} /></>}
      </> };
    if (at === 'api' && pool) return { title: t('API 额度'), sub: apiHas,
      actions: apiActs.length > 0 || (uk?.has_key && uk.can_get) ? <>{uk?.has_key && uk.can_get && <Button onClick={() => setShowKey(true)}>{t('取用 key')}</Button>}{apiActs.length > 0 && <MenuButton label={t('兑换')} acts={apiActs} />}</> : undefined,
      body: <>
        <Facts rows={[['key', uk ? uk.has_key ? `${uk.key_hint ?? t('已保存')}${uk.key_set_at ? ` · ${t('{0} 发放', { 0: day(uk.key_set_at) })}` : ''}` : t('财务岗或资源管理员尚未发放 key。发放后通知名单内成员，在这里取用。')
          : num(ub?.api_quota ?? 0) > 0 ? t('本研究单元的 API key 仅名单内成员可见。') : t('还没有换 API 额度。负责人换得后，财务岗发放 key，名单内成员共用。')],
          [t('换 key'), uk?.rotate_since && `${uk.rotate_who ?? ''} ${t('已移出名单，财务岗或资源管理员将更换 key，旧 key 届时作废。')}`],
          [t('取用记录'), data.kacc.length > 0 && <Lines rows={recent(data.kacc, (x) => x.at).slice(0, 8).map((x) => `${at_(x.at)} ${x.user_name ?? t('系统')}`)} />]]} />
        {agrants.length > 0 && <><SectionHead>{t('换得记录')}</SectionHead><DataTable label={t('换得记录')} rows={agrants} id={(g) => g.id} initial={['on', 'desc']} cols={[
          { key: 'on', label: t('日期'), main: true, cell: (g) => day(g.bought_at), sort: (g) => g.bought_at }, { key: 'who', label: t('经手'), cell: (g) => g.bought_by_name ?? '—' },
          { key: 'coins', label: t('名义币'), right: true, cell: (g) => coin(g.coins), sort: (g) => num(g.coins) }, { key: 'q', label: t('额度'), right: true, cell: (g) => `${coin(g.quota)} ${g.unit ?? ''}`, sort: (g) => num(g.quota) }]}
          phone={(g) => ({ title: `${coin(g.quota)} ${g.unit ?? ''}`, sub: [day(g.bought_at), g.bought_by_name].filter(Boolean).join(' · '), value: t('{0} 名义币', { 0: coin(g.coins) }) })} /></>}
      </> };
    if (at.startsWith('q-')) { const q = resreqs.find((x) => x.id === id); return q ? { title: `${what(q)} ${qty(q.amount, q.unit)}`, sub: RES_REQ[q.status][0], actions: q.resource_id ? <Button href={`#/res/${q.resource_id}`}>{t('打开资源')}</Button> : undefined,
      body: <Facts rows={[[t('申请人'), `${q.requester_name} · ${day(q.created_at)}`], [t('用途'), q.purpose], [t('意见'), q.decide_note]]} /> } : null; }
    if (at.startsWith('a-')) { const a = allocs.find((x) => x.id === id); return a ? { title: `${a.user_name} · ${a.resource_name}`, sub: state(a),
      actions: unit.can_recall && !a.returned_on ? <Button onClick={() => go({ title: t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), submitLabel: t('收回'), danger: true,
        hint: t('收回日记为当日（{0}）。发放给 {user_name} 的密钥同时从中台删除；服务商侧的密钥须请财务岗另行停用或轮换。', { 0: today(), user_name: a.user_name }), fields: [], run: () => rpc('recall_project_allocation', { id: a.id }) })}>{t('收回')}</Button> : undefined,
      body: <Facts rows={[[t('额度'), qty(a.quota, a.unit)], [t('已用'), a.used == null ? t('未回写') : `${qty(a.used, a.unit)}${a.used_on ? t('（截至 {0}）', { 0: day(a.used_on) }) : ''}`], [t('起止'), `${day(a.from_date)} – ${a.to_date ? day(a.to_date) : t('长期')}`]]} /> } : null; }
    if (at.startsWith('e-')) { const a = assets.find((x) => x.id === id); return a ? { title: a.resource_name, sub: a.holders ?? t('在库'),
      body: <Facts rows={[[t('规格'), a.spec], [t('数量'), qty(a.qty, a.unit)], [t('单价'), a.unit_price != null && money(a.unit_price)], [t('验收日'), day(a.received_on)], [t('预算行'), a.line_purpose], [t('供应商'), a.supplier],
        [t('出资课题'), unit.parent_id && <a className="text-brand hover:underline" href={topicHref(unit.parent_id, 'people')}>{unit.parent_name}</a>]] as Fact[]} /> } : null; }
    return null;
  };

  // ---------- 几个数和按钮 ----------
  const caps = can(me, 'budget.evaluate') || can(me, 'budget.setup'), apiHas = quota(uk?.api_quota ?? ub?.api_quota ?? 0, uk?.api_unit ?? ub?.api_unit);
  // 换不了的不藏，写明缺什么
  const buy = (label: string, why: string, a: Act | null, sub: string): MenuAct => ({ label, sub: why || sub, disabled: !!why || !a, onClick: () => a && go(a) });
  const gpuActs = [...(ub?.can_buy ? [buy(t('换 GPU 卡时'), gpuWhy, buyGpu, t('最多可换 {0} 卡时', { 0: gpuMax }))] : []), ...(real > 0 ? [buy(t('用实际币换卡时'), realGpuWhy, realGpu, t('本人实际币 {0}', { 0: coin(real) }))] : [])];
  const apiActs = [...(ub?.can_buy ? [buy(t('换 API 额度'), apiWhy, buyApi, t('最多可用 {0} 名义币', { 0: coin(maxCoins) }))] : []), ...(real > 0 ? [buy(t('用实际币换 API 额度'), realApiWhy, realApi, t('本人实际币 {0}', { 0: coin(real) }))] : [])];
  const askActs = canAsk ? (['asset', 'api'] as const).map((k): MenuAct => { const no = !R.lineOpts(k).length; return { label: k === 'asset' ? t('申领资产') : t('申请接口额度'), sub: no ? R.none(k) : undefined, disabled: no, onClick: () => ask(k) }; }) : [];
  const exch = pool ? [...gpuActs, ...apiActs] : [];
  const actions = (pool && mine > 0) || exch.length || askActs.length ? <>{pool && mine > 0 && <Button onClick={() => go(invest)}>{t('投入')}</Button>}{exch.length > 0 && <MenuButton label={t('兑换')} acts={exch} />}{askActs.length > 0 && <MenuButton label={t('申领')} acts={askActs} />}</> : undefined;
  const used = exec.reduce((n, x) => n + num(x.used), 0), count = exec.reduce((n, x) => n + Number(x.n), 0), posted = exec.reduce((n, x) => n + num(x.actual), 0);
  const canSpend = live && (unit.member || unit.owner_id === me.id), newReq = canSpend ? <Button href="#/requests/new">{t('提交支出申请')}</Button> : undefined;
  const secret = showKey && <Legacy><SecretDialog kind="unit" id={unit.id} title={t('API key：{name}', { name: unit.name })} onClose={() => { setShowKey(false); done(); }} /></Legacy>;

  const page = item ? inner(item) : null;
  if (page) return <div key={item}><PaneHead title={page.title} sub={page.sub} actions={page.actions} back={back} />{page.body}{secret}</div>;
  return <div>
    <PaneHead title={t('资源')} actions={actions} />
    <Stats items={[
      ...(pool ? [{ label: t('名义币'), value: coin(bal), sub: ub?.can_buy ? t('当季作废') : t('由负责人兑换'), href: `${base}/coin` },
        { label: t('GPU 卡时'), value: coin(cq?.left_hours ?? ub?.hours ?? 0), sub: cq?.next_expiry ? t('最近一笔 {0} 到期', { 0: day(cq.next_expiry) }) : price ? t('每卡时 {0} 币', { 0: coin(price) }) : undefined, href: `${base}/gpu` },
        { label: t('API 额度'), value: apiHas, sub: uk?.has_key ? t('名单内共用一个 key') : t('还没有 key'), href: `${base}/api` }] : []),
      ...(spends ? [{ label: t('已用经费'), value: money(used), sub: t('{0} 笔，已入账 {1}', { 0: count, 1: money(posted) }) }] : []),
    ]} />

    {(spends || newReq) && <><SectionHead note={t('钱从所属课题的预算出')} actions={spends && reqs.length > 0 ? <>{newReq}{unit.parent_id && <Button href={topicHref(unit.parent_id, 'budget')}>{t('看课题预算')}</Button>}</> : undefined}>{t('支出')}</SectionHead>
      {!spends ? <Empty action={newReq}>{t('逐笔支出由负责人和有岗位的人看。')}</Empty> : reqs.length === 0 ? <Empty action={<div className="flex flex-wrap gap-2">{newReq}{unit.parent_id && <Button href={topicHref(unit.parent_id, 'budget')}>{t('看课题预算')}</Button>}</div>}>{t('本研究单元名下还没有支出申请。')}</Empty>
        : <DataTable label={t('支出')} rows={reqs} id={(r) => r.id} href={(r) => `#/req/${r.id}`} initial={['on', 'desc']} cols={[
          { key: 'title', label: t('事项'), main: true, cell: (r) => r.title, sort: (r) => r.title }, { key: 'who', label: t('申请人'), wide: true, cell: (r) => r.requester_name ?? '—', sort: (r) => r.requester_name },
          { key: 'st', label: t('状态'), cell: (r) => reqBadge(r)[0], sort: (r) => reqBadge(r)[0] as string }, { key: 'on', label: t('日期'), right: true, cell: (r) => day(r.created_at), sort: (r) => r.created_at },
          { key: 'amt', label: t('金额'), right: true, cell: (r) => <span className="text-foreground">{money(r.amount)}</span>, sort: (r) => num(r.amount) },
        ]} phone={(r) => ({ title: r.title, sub: [r.requester_name, day(r.created_at), reqBadge(r)[0]].filter(Boolean).join(' · '), value: money(r.amount) })} />}</>}

    {resreqs.length > 0 && <><SectionHead>{t('申领记录')}</SectionHead>
      <DataTable label={t('申领记录')} rows={resreqs} id={(q) => q.id} href={(q) => `${base}/q-${q.id}`} initial={['on', 'desc']} cols={[
        { key: 'what', label: t('资源'), main: true, cell: what, sort: what }, { key: 'who', label: t('申请人'), wide: true, cell: (q) => q.requester_name, sort: (q) => q.requester_name }, { key: 'st', label: t('状态'), cell: (q) => RES_REQ[q.status][0], sort: (q) => q.status },
        { key: 'on', label: t('日期'), right: true, cell: (q) => day(q.created_at), sort: (q) => q.created_at }, { key: 'n', label: t('数量'), right: true, cell: (q) => qty(q.amount, q.unit), sort: (q) => num(q.amount) },
      ]} phone={(q) => ({ title: `${what(q)} ${qty(q.amount, q.unit)}`, sub: `${q.requester_name} · ${day(q.created_at)}`, value: RES_REQ[q.status][0] })} /></>}
    {allocs.length > 0 && <><SectionHead note={t('已发放给成员')}>{t('接口额度')}</SectionHead>
      <DataTable label={t('接口额度')} rows={allocs} id={(a) => a.id} href={(a) => `${base}/a-${a.id}`} cols={[
        { key: 'who', label: t('成员'), main: true, cell: (a) => a.user_name, sort: (a) => a.user_name }, { key: 'res', label: t('资源'), cell: (a) => a.resource_name, sort: (a) => a.resource_name },
        { key: 'q', label: t('额度'), right: true, cell: (a) => qty(a.quota, a.unit), sort: (a) => num(a.quota) }, { key: 'st', label: t('状态'), right: true, cell: state, sort: state },
      ]} phone={(a) => ({ title: a.user_name, sub: `${a.resource_name} · ${qty(a.quota, a.unit)}`, value: state(a) })} /></>}
    {assets.length > 0 && <><SectionHead note={t('课题出资，在本研究单元用')}>{t('资产')}</SectionHead>
      <DataTable label={t('资产')} rows={assets} id={(a) => a.id} href={(a) => `${base}/e-${a.id}`} cols={[
        { key: 'name', label: t('资产'), main: true, cell: (a) => a.resource_name, sort: (a) => a.resource_name }, { key: 'who', label: t('当前使用人'), cell: (a) => a.holders ?? t('在库'), sort: (a) => a.holders },
        { key: 'on', label: t('验收日'), wide: true, right: true, cell: (a) => day(a.received_on), sort: (a) => a.received_on }, { key: 'n', label: t('数量'), right: true, cell: (a) => qty(a.qty, a.unit), sort: (a) => num(a.qty) },
      ]} phone={(a) => ({ title: a.resource_name, sub: a.holders ?? t('在库'), value: qty(a.qty, a.unit) })} /></>}
    {secret}
  </div>;
}
