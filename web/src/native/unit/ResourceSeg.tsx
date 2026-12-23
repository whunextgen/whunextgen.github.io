// 研究单元「资源」一段（12-23 重做）：账上有什么、换什么、成果等级、申领、支出，一行一项，点进去看明细再办。
// 数据、权限和接口调用与原来的池子与成果、GPU 卡时、申领、接口额度、资产几块相同（token.tsx、pages/Resource.tsx、pages/Project.tsx），只改摆法。
// 换不了的那一行不藏：不带箭头，下面写明缺什么条件。
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type ApiGrant, type ApiQuarter, type ClusterAccount, type ClusterQuota, type ClusterRequest, type LinePick, type Me, type Project, type ProjectAllocation, type ProjectAsset, type ProjectTag, type Req, type ResourcePick, type ResourcePlan, type ResourceRequest, type UnitApiKey, type UnitExec, type UnitKeyAccess } from '../../api';
import { can, day, money, num, reqBadge, today, type Field } from '../../ui';
import { LOCALE, t } from '../../i18n';
import { topicHref } from '../../nav';
import { LEVEL, clusterRegAct, clusterReqAct, hoursValid, type Outcome, type UnitPool, type UnitShare } from '../../token';
import { KIND as RES_KIND, RES_REQ, SecretDialog, qty, resourceReqActs } from '../../pages/Resource';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Loading, notify } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { DetailSheet, NavRow, type SheetAct } from '../list';
import type { Act } from './parts';

export interface ComputeGrant { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string; expires_on: string | null }
interface UnitCoin { id: string; kind: 'invest' | 'compute' | 'budget' | 'api' | 'expire'; amount: string; user_name: string | null; note: string | null; created_at: string }
interface UnitBalance { project_id: string; balance: string; hours: string; can_buy: boolean; api_quota: string; api_unit: string | null }
interface CoinMine { balance: string; price: string | null; real?: string; real_frozen?: string }
type Views = {
  tp: { key: string; value: unknown }[]; pools: UnitPool[]; shares: UnitShare[]; outs: Outcome[]; ucoin: UnitCoin[]; ubal: UnitBalance[]; cm: CoinMine[]; aq: ApiQuarter[]; ukey: UnitApiKey[]; kacc: UnitKeyAccess[];
  uprog: { project_id: string; stall: 'active' | 'stalled' | 'terminate' }[]; achs: { id: string; title: string; venue: string | null; status: string }[];
  cq: ClusterQuota[]; mine: ClusterAccount[]; creqs: ClusterRequest[]; use: { period_start: string; hours: string; reported_at: string }[];
  plans: ResourcePlan[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[];
};

const LEVEL_HINT = ['', t('arXiv 预印本或公开的投稿页'), t('项目网页、演示视频、代码或数据或模型公开'), t('HuggingFace 论文榜排名靠前，星标、下载量过线'), t('会议或期刊录用，口头报告、奖项')];
const OUT_TEXT: Record<Outcome['status'], string> = { pending: t('待核对'), checked: t('已核对'), rejected: t('已退回'), withdrawn: t('录用已撤销') };
const ACC: Record<ClusterAccount['status'], string> = { pending: t('待集群核对'), ok: t('已核对'), bad: t('未通过') };
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按集群登记的邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };
const coin = (v: string | number | null | undefined) => (v == null ? '—' : num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
const pct = (v: string | number | null | undefined) => (v == null ? '—' : `${Math.round(num(v) * 100)}%`);
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const Lines = ({ rows }: { rows: ReactNode[] }) => <span className="block space-y-1">{rows.map((x, i) => <span key={i} className="block">{x}</span>)}</span>;
const recent = <T,>(xs: T[], key: (x: T) => string) => [...xs].sort((a, b) => key(b).localeCompare(key(a)));

type Tap = { k: 'coin' | 'gpu' | 'api' | 'pool' | 'account' } | { k: 'level'; level: number } | { k: 'req'; id: string } | { k: 'alloc'; id: string } | { k: 'asset'; id: string };

export function ResourceSeg({ me, unit, live, cgrants, agrants, allocs, assets, resreqs, exec, reqs, setAct, onChange }: {
  me: Me; unit: Project; live: boolean; cgrants: ComputeGrant[]; agrants: ApiGrant[]; allocs: ProjectAllocation[]; assets: ProjectAsset[]; resreqs: ResourceRequest[]; exec: UnitExec[]; reqs: Req[]; setAct: (a: Act) => void; onChange: () => void;
}) {
  const f = { project_id: unit.id };
  const { data, error, reload } = useViews<Views>({
    tp: ['token_param'], pools: ['unit_pool'], shares: ['unit_share'], outs: ['outcome'], ucoin: ['unit_coin', f], ubal: ['unit_coin_balance', f], cm: ['coin_mine'], aq: ['api_quarter'], ukey: ['unit_api_key', f], kacc: ['unit_key_access', f],
    uprog: ['unit_progress', f], achs: ['achievement', f], cq: ['cluster_quota', f], mine: ['cluster_account', { user_id: me.id }], creqs: ['cluster_request', { user_id: me.id }], use: ['cluster_usage', f],
    plans: ['resource_plan'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'],
  }, unit.id);
  const [tap, setTap] = useState<Tap | null>(null);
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
  // 停滞的研究单元暂停兑换（0637），服务端同样拦
  const stalled = data.uprog.some((x) => x.stall !== 'active');
  const noPrice = price == null || price <= 0;
  const gpuMax = noPrice ? 0 : Math.floor(bal / price!), realGpuMax = noPrice ? 0 : Math.floor(real / price!);
  const noApi = !aq ? t('本季度的兑换比例尚未公布') : !aq.resource_id ? t('财务岗尚未指定研究单元的 key 开在哪个接口资源上') : room <= 0 ? t('本季度全中心可换的 API 额度已换满') : '';
  const paused = stalled ? t('停滞期间暂停') : '';
  const gpuWhy = paused || (noPrice ? t('卡时标价未公布，暂不能换 GPU 卡时') : bal < price! ? t('研究单元账上的名义币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '');
  const apiWhy = paused || (bal <= 0 ? t('研究单元账上没有名义币：投入代币或课题预算兑入后即可换') : noApi);
  const realGpuWhy = paused || (noPrice ? t('卡时标价未公布，暂不能换 GPU 卡时') : real < price! ? t('本人的实际币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '');
  const realApiWhy = paused || noApi;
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

  // ---------- 成果等级、池子 ----------
  const outs = data.outs.filter((o) => o.project_id === unit.id).sort((a, b) => a.level - b.level);
  const outOf = (lv: number) => outs.find((x) => x.level === lv);
  const achs = data.achs.filter((a) => a.status !== 'withdrawn');
  const shares = data.shares.filter((s) => s.project_id === unit.id).sort((a, b) => num(b.coins) - num(a.coins));
  const cap = pool?.pool_cap == null ? null : num(pool.pool_cap);
  const canNext = (lv: number) => { const o = outOf(lv); return unit.mine && (!o || o.status === 'rejected') && (lv === 1 || outs.some((x) => x.level === 1 && x.status !== 'rejected')); };
  const outAct = (level: number): Act => { const o = outOf(level); return {
    title: t('提交成果：{0}', { 0: LEVEL[level] }), submitLabel: t('提交'),
    hint: t('{0}。只认外部可验收的成果：填写可公开访问的链接，由助理核对是否属实，不评价好坏。{1}', { 0: LEVEL_HINT[level], 1: o?.status === 'rejected' ? t('上次被退回：{0}', { 0: o.check_note ?? '' }) : '' }),
    fields: [{ name: 'link', label: level === 1 ? t('arXiv 或公开投稿页的链接') : t('链接'), value: o?.status === 'rejected' ? o.link : '' },
      ...(level === 4 ? [{ name: 'venue', label: t('录用的去向（会议或期刊）'), value: o?.venue ?? '' } as Field] : []),
      { name: 'note', label: t('说明（选填）'), required: false, value: o?.note ?? '' },
      ...(achs.length > 0 ? [{ name: 'ach', label: t('对应的论文（选填，挂到具体成果）'), required: false, value: '',
        options: [['', t('（不挂具体论文）')], ...achs.map((a): [string, string] => [a.id, a.venue ? `${a.title}（${a.venue}）` : a.title])] } as Field] : [])],
    run: (v) => rpc('submit_outcome', { project: unit.id, level, link: v.link, venue: v.venue || null, note: v.note || null, achievement: v.ach || null }) }; };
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

  // ---------- 点开的明细 ----------
  const sheet = (): { title: ReactNode; facts: [string, ReactNode][]; acts: SheetAct[] } | null => {
    if (!tap) return null;
    if (tap.k === 'coin') return { title: t('名义币'), facts: [
      [t('账上'), t('{0}，当季作废', { 0: coin(bal) })],
      [t('来源'), t('任何人投入的名义币或实际币，以及课题用「算力与模型接口」预算兑入的，记入后都是名义币。代币不是经费。')],
      [t('本人'), num(cm?.real_frozen) > 0 && t('本人另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: coin(cm?.real_frozen) })],
      [t('流水'), data.ucoin.length > 0 && <Lines rows={recent(data.ucoin, (x) => x.created_at).slice(0, 8).map((c) => `${day(c.created_at)} ${flow(c)}`)} />],
    ], acts: mine > 0 ? [{ label: t('投入代币'), onClick: () => go(invest) }] : [] };
    if (tap.k === 'gpu') return { title: t('GPU 卡时'), facts: [
      [t('剩余'), cq && `${coin(cq.left_hours)}${cq.next_expiry ? t('，最近一笔 {0} 到期', { 0: day(cq.next_expiry) }) : ''}`],
      [t('累计换得'), cq ? coin(cq.granted_hours) : coin(ub?.hours ?? 0)], [t('已用'), cq && coin(cq.used_hours)], [t('已过期'), cq && coin(cq.expired_hours)],
      [t('有效期'), t('每笔兑换买后 {0}内有效，先买的先扣。', { 0: hoursValid(data.tp) })],
      [t('执行回执'), cq && (ack ? `${ack.ok ? t('已执行') : t('未执行')} · ${t('总额度 {0} 卡时', { 0: coin(ack.hours) })} · ${at(ack.at)}${ack.note ? ` · ${ack.note}` : ''}` : t('集群一侧尚未回执，额度还没有在集群上执行。'))],
      ['QOS', cq && <span className="flex flex-wrap items-center gap-2"><code className="font-mono text-small">{qosArg}</code><Button size="xs" variant="secondary" onClick={copy}>{t('复制 QOS 参数')}</Button><span className="text-small text-muted-foreground">{t('同时最多 {0} 张卡', { 0: cq.gpu_cap })}</span></span>],
      [t('提交作业'), cq && <><code className="block font-mono text-small break-all">{`sbatch ${qosArg} --gres=gpu:1 --time=01:00:00 job.sh`}</code><span className="mt-1 block text-small text-muted-foreground">{t('示例是 1 张卡、1 小时，把 job.sh 换成自己的脚本，沿用已获授权的 Slurm 账户和分区。卡数 × 时长超过剩余卡时的作业不会启动。')}</span></>],
      [t('集群用户名'), cq && <Lines rows={cq.members.map((m) => `${m.name}　${userOf(m)}`)} />],
      [t('各期用量'), data.use.length > 0 && <Lines rows={recent(data.use, (x) => x.period_start).slice(0, 6).map((u) => t('{0} 起一期 {1} 卡时，报回于 {2}', { 0: day(u.period_start), 1: coin(u.hours), 2: at(u.reported_at) }))} />],
      [t('换得记录'), cgrants.length > 0 && <Lines rows={recent(cgrants, (x) => x.bought_at).map((g) => t('{0} {1} 卡时，用 {2} 名义币，{3}', { 0: day(g.bought_at), 1: coin(g.hours), 2: coin(g.coins), 3: [g.bought_by_name, g.expires_on && t('{0} 到期', { 0: day(g.expires_on) })].filter(Boolean).join('，') }))} />],
    ], acts: [] };
    if (tap.k === 'api') return { title: 'API key', facts: [
      [t('额度'), quota(uk?.api_quota ?? ub?.api_quota ?? 0, uk?.api_unit ?? ub?.api_unit)],
      ['key', uk ? uk.has_key ? `${uk.key_hint ?? t('已保存')}${uk.key_set_at ? ` · ${t('{0} 发放', { 0: day(uk.key_set_at) })}` : ''}` : t('财务岗或资源管理员尚未发放 key。发放后通知名单内成员，在这里取用。')
        : num(ub?.api_quota ?? 0) > 0 ? t('本研究单元的 API key 仅名单内成员可见。') : t('还没有换 API 额度。负责人换得后，财务岗发放 key，名单内成员共用。')],
      [t('换 key'), uk?.rotate_since && `${uk.rotate_who ?? ''} ${t('已移出名单，财务岗或资源管理员将更换 key，旧 key 届时作废。')}`],
      [t('取用记录'), data.kacc.length > 0 && <Lines rows={recent(data.kacc, (x) => x.at).slice(0, 8).map((x) => `${at(x.at)} ${x.user_name ?? t('系统')}`)} />],
      [t('换得记录'), agrants.length > 0 && <Lines rows={recent(agrants, (x) => x.bought_at).map((g) => t('{0} {1}，用 {2} 名义币，{3}', { 0: day(g.bought_at), 1: `${coin(g.quota)} ${g.unit ?? ''}`.trim(), 2: coin(g.coins), 3: g.bought_by_name ?? '—' }))} />],
    ], acts: uk?.has_key && uk.can_get ? [{ label: t('取用 key'), onClick: () => setShowKey(true) }] : [] };
    if (tap.k === 'account') return { title: t('我的集群用户名'), facts: [
      [t('用户名'), acc ? acc.username : openReq?.username ?? t('未登记')], [t('状态'), acc ? `${ACC[acc.status]}${acc.note ? `：${acc.note}` : ''}` : openReq ? t('已于 {0} 申请，等集群一侧同步时开通。', { 0: at(openReq.created_at) }) : ''],
      [t('来源'), acc?.status === 'ok' && t('{0}。不是你的账号请改正。', { 0: SRC[acc.source] })],
      [t('上次申请'), !hasAcc && lastReq?.status === 'failed' && t('{0} 没有开通：{1}', { 0: lastReq.username, 1: lastReq.note ?? '' })],
    ], acts: [...(!hasAcc && !openReq ? [{ label: reqAct.title, onClick: () => go(reqAct) }] : []), ...(!openReq ? [{ label: regAct.title, onClick: () => go(regAct) }] : []),
      ...(openReq ? [{ label: t('撤回申请'), onClick: () => go({ title: t('撤回这份集群账号申请？'), submitLabel: t('撤回申请'), danger: true, fields: [], run: () => rpc('cancel_cluster_request', { id: openReq.id }) }) }] : [])] };
    if (tap.k === 'pool' && pool) return { title: t('池子份额'), facts: [
      [t('状态'), pool.level >= 1 ? t('已解锁，铸造率挂牌后按份额铸造实际币') : t('锁定中，取得第一个外部成果时解锁')],
      [t('份额'), `${coin(pool.coins)}${cap != null ? t('，核定上限 {0}{1}', { 0: coin(cap), 1: num(pool.coins) > cap ? t('，超出部分不计') : '' }) : ''}`],
      [t('各人'), shares.length > 0 ? <Lines rows={shares.map((s) => `${s.user_name}　${coin(s.coins)}　${pct(s.share)}`)} /> : pool.people > 0 ? t('各人的份额仅本研究单元的成员可见。') : t('还没有人投入。')],
      [t('怎么算'), t('投入多少记多少份额，花掉和季末作废只减余额，不减份额。解锁后按份额铸造实际币，不过期。')],
      [t('未回应的质疑'), t('{0} 条', { 0: pool.pending })],
    ], acts: can(me, 'budget.evaluate') || can(me, 'budget.setup') ? [{ label: cap != null ? t('修改池子上限') : t('登记池子上限'), onClick: () => go(capAct) }] : [] };
    if (tap.k === 'level') { const lv = tap.level, o = outOf(lv); return { title: LEVEL[lv], facts: [
      [t('认什么'), LEVEL_HINT[lv]], [t('状态'), o ? `${OUT_TEXT[o.status]}${o.status === 'checked' && o.checked_at ? ` · ${day(o.checked_at)}` : ''}` : t('尚未达到')],
      [t('链接'), o && <a className="text-brand hover:underline" href={o.link} target="_blank" rel="noreferrer">{o.venue ?? t('查看链接')}</a>], [t('说明'), o?.note], [t('退回原因'), o?.status === 'rejected' && o.check_note],
    ], acts: [...(canNext(lv) ? [{ label: t('提交成果'), onClick: () => go(outAct(lv)) }] : []),
      ...(o?.status === 'pending' && o.can_check ? [{ label: t('属实'), onClick: () => go({ title: t('核对成果：{0}', { 0: LEVEL[lv] }), submitLabel: t('属实'), fields: [], hint: t('请打开链接核对：{link}。只核对是否属实、是否属于本研究单元，不评价好坏。', { link: o.link }), run: () => rpc('check_outcome', { id: o.id, ok: true, note: null }) }) },
        { label: t('退回'), onClick: () => go({ title: t('退回成果：{0}', { 0: LEVEL[lv] }), submitLabel: t('退回'), danger: true, fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('check_outcome', { id: o.id, ok: false, note: v.note }) }) }] : [])] }; }
    if (tap.k === 'req') { const q = resreqs.find((x) => x.id === tap.id); return q ? { title: what(q), facts: [
      [t('状态'), RES_REQ[q.status][0]], [t('申领'), qty(q.amount, q.unit)], [t('申请人'), `${q.requester_name} · ${day(q.created_at)}`], [t('用途'), q.purpose], [t('意见'), q.decide_note],
    ], acts: q.resource_id ? [{ label: t('打开资源'), href: `#/res/${q.resource_id}` }] : [] } : null; }
    if (tap.k === 'alloc') { const a = allocs.find((x) => x.id === tap.id); return a ? { title: `${a.user_name} · ${a.resource_name}`, facts: [
      [t('状态'), state(a)], [t('额度'), qty(a.quota, a.unit)], [t('已用'), a.used == null ? t('未回写') : `${qty(a.used, a.unit)}${a.used_on ? t('（截至 {0}）', { 0: day(a.used_on) }) : ''}`], [t('起止'), `${day(a.from_date)} – ${a.to_date ? day(a.to_date) : t('长期')}`],
    ], acts: unit.can_roster && !a.returned_on ? [{ label: t('收回'), onClick: () => go({ title: t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), submitLabel: t('收回'), danger: true,
      hint: t('收回日记为当日（{0}）。发放给 {user_name} 的密钥同时从中台删除；服务商侧的密钥须请财务岗另行停用或轮换。', { 0: today(), user_name: a.user_name }), fields: [], run: () => rpc('recall_project_allocation', { id: a.id }) }) }] : [] } : null; }
    if (tap.k === 'asset') { const a = assets.find((x) => x.id === tap.id); return a ? { title: a.resource_name, facts: [
      [t('规格'), a.spec], [t('数量'), qty(a.qty, a.unit)], [t('单价'), a.unit_price != null && money(a.unit_price)], [t('验收日'), day(a.received_on)], [t('预算行'), a.line_purpose], [t('供应商'), a.supplier],
      [t('出资课题'), unit.parent_id && <a className="text-brand hover:underline" href={topicHref(unit.parent_id, 'people')}>{unit.parent_name}</a>], [t('当前使用人'), a.holders ?? t('在库')],
    ], acts: [] } : null; }
    return null;
  };
  const s = sheet();
  // 能换的带箭头；换不了的不带箭头，下面写原因
  const buyRow = (title: string, why: string, a: Act | null, sub: string) => <NavRow title={title} sub={why || sub} onClick={why || !a ? undefined : () => go(a)} />;
  const years = [...exec].sort((a, b) => b.year - a.year), spend = recent(reqs, (x) => x.created_at);

  return <div>
    {pool && <section id="sec-token" className="scroll-mt-28">
      <GroupHead>{t('账上')}</GroupHead>
      <Group>
        <NavRow title={t('名义币')} sub={t('当季作废')} value={coin(bal)} onClick={() => setTap({ k: 'coin' })} />
        <div id="sec-gpu" className="scroll-mt-28 border-b border-[var(--zz-sep)]"><NavRow title={t('GPU 卡时')} sub={cq?.next_expiry ? t('最近一笔 {0} 到期', { 0: day(cq.next_expiry) }) : undefined} value={coin(cq?.left_hours ?? ub?.hours ?? 0)} onClick={() => setTap({ k: 'gpu' })} /></div>
        <NavRow title="API key" sub={uk?.has_key ? t('名单内共用一个') : undefined} value={quota(uk?.api_quota ?? ub?.api_quota ?? 0, uk?.api_unit ?? ub?.api_unit)} onClick={() => setTap({ k: 'api' })} />
        {inList && <NavRow title={t('我的集群用户名')} value={acc ? acc.username : openReq ? t('申请待开通') : t('未登记')} onClick={() => setTap({ k: 'account' })} />}
      </Group>
      {(mine > 0 || real > 0 || ub?.can_buy) && <>
        <GroupHead right={stalled ? t('本期三项推进做齐即恢复') : price ? t('每卡时 {0} 币', { 0: coin(price) }) : undefined}>{t('兑换')}</GroupHead>
        <Group>
          {mine > 0 && <NavRow title={t('投入代币')} sub={t('本人余额 {0}', { 0: coin(mine) })} onClick={() => go(invest)} />}
          {ub?.can_buy && buyRow(t('换 GPU 卡时'), gpuWhy, buyGpu, t('最多可换 {0} 卡时', { 0: gpuMax }))}
          {ub?.can_buy && buyRow(t('换 API 额度'), apiWhy, buyApi, t('最多可用 {0} 名义币', { 0: coin(maxCoins) }))}
          {real > 0 && buyRow(t('用实际币换卡时'), realGpuWhy, realGpu, t('本人实际币 {0}', { 0: coin(real) }))}
          {real > 0 && buyRow(t('用实际币换 API 额度'), realApiWhy, realApi, t('本人实际币 {0}', { 0: coin(real) }))}
        </Group>
      </>}
      {!ub?.can_buy && <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('账上的名义币由负责人兑换。')}</p>}
      <GroupHead right={pool.level >= 1 ? t('已解锁') : t('锁定中')}>{t('成果等级')}</GroupHead>
      <Group>
        {[1, 2, 3, 4].map((lv) => { const o = outOf(lv); return <NavRow key={lv} title={LEVEL[lv]} value={o ? OUT_TEXT[o.status] : t('尚未达到')} onClick={() => setTap({ k: 'level', level: lv })} />; })}
        <NavRow title={t('池子份额')} value={coin(pool.coins)} onClick={() => setTap({ k: 'pool' })} />
      </Group>
    </section>}

    {(canAsk || resreqs.length > 0 || allocs.length > 0 || assets.length > 0) && <section id="sec-resreq" className="scroll-mt-28">
      <GroupHead>{t('申领')}</GroupHead>
      <Group>
        {canAsk && (['asset', 'api'] as const).map((k) => { const no = !R.lineOpts(k).length; return <NavRow key={k} title={k === 'asset' ? t('申领资产') : t('申请接口额度')} sub={no ? R.none(k) : undefined} onClick={no ? undefined : () => ask(k)} />; })}
        {recent(resreqs, (x) => x.created_at).map((q) => <NavRow key={q.id} title={`${what(q)} ${qty(q.amount, q.unit)}`} sub={`${q.requester_name} · ${day(q.created_at)}`} value={RES_REQ[q.status][0]} onClick={() => setTap({ k: 'req', id: q.id })} />)}
      </Group>
    </section>}
    {allocs.length > 0 && <section id="sec-api" className="scroll-mt-28">
      <GroupHead right={t('已发放给成员')}>{t('接口额度')}</GroupHead>
      <Group>{allocs.map((a) => <NavRow key={a.id} title={a.user_name} sub={`${a.resource_name} · ${qty(a.quota, a.unit)}`} value={state(a)} onClick={() => setTap({ k: 'alloc', id: a.id })} />)}</Group>
    </section>}
    {assets.length > 0 && <section id="sec-assets" className="scroll-mt-28">
      <GroupHead right={t('课题出资，在本研究单元用')}>{t('资产')}</GroupHead>
      <Group>{assets.map((a) => <NavRow key={a.id} title={a.resource_name} sub={a.holders ?? t('在库')} value={qty(a.qty, a.unit)} onClick={() => setTap({ k: 'asset', id: a.id })} />)}</Group>
    </section>}

    {reqs.length > 0 && <section id="sec-spend" className="scroll-mt-28">
      <GroupHead right={t('钱从所属课题的预算出')}>{t('用了课题多少元')}</GroupHead>
      <Group>
        {years.map((x) => <NavRow key={`${x.year}-${x.topic_id}`} title={t('{0} 年度', { 0: x.year })} sub={t('{0} 笔，已入账 {1}', { 0: x.n, 1: money(x.actual) })} value={money(x.used)} />)}
        {years.length === 0 && <GroupNone>{t('本研究单元名下还没有支出申请。')}</GroupNone>}
      </Group>
      <Group className="mt-3">
        {spend.map((r) => <NavRow key={r.id} title={r.title} sub={[r.requester_name, day(r.created_at), reqBadge(r)[0]].filter(Boolean).join(' · ')} value={money(r.amount)} href={`#/req/${r.id}`} />)}
        {unit.parent_id && <NavRow title={t('到课题页看预算')} href={topicHref(unit.parent_id, 'budget')} />}
        {(unit.member || unit.owner_id === me.id) && live && <NavRow title={t('提交支出申请')} href="#/requests/new" />}
      </Group>
    </section>}
    {s && <DetailSheet title={s.title} facts={s.facts} acts={s.acts} onClose={() => setTap(null)} />}
    {showKey && <Legacy><SecretDialog kind="unit" id={unit.id} title={t('API key：{name}', { name: unit.name })} onClose={() => { setShowKey(false); done(); }} /></Legacy>}
  </div>;
}
