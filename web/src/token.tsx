import { useState } from 'react';
import { list, rpc, useViews, type ApiQuarter, type BudgetCoinExchange, type ClusterAccount, type ClusterNode, type ClusterQuota, type ClusterRequest, type CoinFlow, type CoinNow, type CoinQuarter, type Me, type Project, type UnitApiKey, type UnitKeyAccess } from './api';
import { ActionDialog, Badge, Empty, Loading, Tile, can, day, money, num, today, type Field } from './ui';
import { yearHref } from './nav';
import { SecretDialog } from './pages/Resource';
import { t, tn, LOCALE } from './i18n';
import { unitHref } from './unitBasics';

// 代币：名义币会过期——做任务、按期发放、回应质疑得的，以及研究单元账上的，都是名义币，当季作废；实际币不过期——成果解锁时按池子份额铸造，以后可开放兑换绩效。池子份额按个人投入研究单元的币记（0182）。
// 代币不另设页面，加在已有的对象上：首页的我的待办、研究单元页、档次表、预算参数。
export interface TokenMe { user_id: string; kind: string | null; nominal: string | null; period_start: string; period_end: string; prev_open: boolean }
export interface TimeLog { id: string; period_start: string; user_id: string; user_name: string; user_kind: string | null; project_id: string; percent: number; coins: string;
  confirmed: boolean; confirmed_by_name: string | null; lapsed: boolean }
export interface UnitPool { project_id: string; parent_id: string | null; pool_cap: string | null; coins: string; people: number; pending: number; level: number }
export interface UnitShare { project_id: string; user_id: string; user_name: string; user_kind: string | null; coins: string; share: string | null }
export interface Outcome { id: string; project_id: string; level: number; link: string; venue: string | null; note: string | null; submitted_by_name: string | null; submitted_at: string;
  status: 'pending' | 'checked' | 'rejected' | 'withdrawn'; checked_by_name: string | null; checked_at: string | null; check_note: string | null; can_check: boolean }
export interface TokenParam { key: string; value: unknown }
export interface TierToken { tier_id: string; year: number; token_amount: string | null }

export const LEVEL = ['', t('一级 · 公开发布'), t('二级 · 完整发布'), t('三级 · 外部反响'), t('四级 · 同行认可')];
const RK: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const LEVEL_HINT = ['', t('arXiv 预印本或公开的投稿页'), t('项目网页、演示视频、代码或数据或模型公开'), t('HuggingFace 论文榜排名靠前，星标、下载量过线'), t('会议或期刊录用，口头报告、奖项')];
const coin = (v: string | number | null | undefined) => (v == null ? '—' : num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
const pctOf = (v: string | number | null | undefined) => (v == null ? '—' : `${Math.round(num(v) * 100)}%`);
export const levelBadge = (level: number) => level >= 4 ? <Badge tone="ok">{t('已录用')}</Badge> : level >= 1 ? <Badge tone="ok">{t('已解锁')}</Badge> : <Badge>{t('锁定中')}</Badge>;
export const addDays = (d: string, n: number) => { const x = new Date(`${day(d)}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 中心季度：11–1 月、2–4 月、5–7 月、8–10 月（0178）。centerQ 给出所在季度第一天，qLabel 写成「2027 年第 1 季度（2026 年 11 月–2027 年 1 月）」
export const centerQ = (d: Date = new Date()) => { const tv = new Date(d.getFullYear(), d.getMonth() - 1, 1); const m = Math.floor(tv.getMonth() / 3) * 3 + 1;
  const s = new Date(tv.getFullYear(), m, 1); return `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}-01`; };
// 年度编号跟年度预算走：11–1 月是下一年度第 1 季度（0181 coin_fy / coin_fq）
export const qFY = (start: string) => { const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)); return m >= 11 ? y + 1 : y; };
export const qNo = (start: string) => Math.floor(((Number(start.slice(5, 7)) + 1) % 12) / 3) + 1;
export const qLabel = (start: string) => { const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)); const em = (m + 1) % 12 + 1, ey = m + 2 > 12 ? y + 1 : y;
  return t('{0} 年第 {1} 季度（{y} 年 {m} 月–{2}{em} 月）', { 0: qFY(start), 1: qNo(start), y, m, 2: ey === y ? '' : t('{ey} 年 ', { ey }), em }); };

// ---------- 首页 · 我的待办：我在各研究单元池子里的份额 ----------
// 研究单元就是池子：个人投入的币按投入数记份额（花掉不减），成果解锁时按份额铸造实际币；回应质疑只是任务，发名义币
// 卡时有效期按参数 hours_days（默认 56 天）显示，整周的写周数
export const hoursValid = (tp: { key: string; value: unknown }[]) => { const d = Number(tp.find((x) => x.key === 'hours_days')?.value ?? 56) || 56; return d % 7 === 0 ? t('{0} 周', { 0: d / 7 }) : t('{d} 天', { d }); };

export function TokenMine({ me }: { me: Me }) {
  const { data, error } = useViews<{ projects: Project[]; shares: UnitShare[]; pools: UnitPool[] }>({ projects: ['project'], shares: ['unit_share'], pools: ['unit_pool'] });
  if (!data) return <Loading error={error} />;
  const myShares = data.shares.filter((s) => s.user_id === me.id);
  return (
    <>
      <p className="hint" style={{ margin: '0 0 10px' }}>{tn('池子份额按投给研究单元的币记：投入多少记多少份额，花掉和季末作废只减余额，不减份额。研究单元取得第一个外部成果时池子解锁，按份额铸造实际币，不过期。回应质疑和其他任务一样发名义币，未回应的质疑在「{0}」。', { 0: <a href="#/iterate">{t('迭代')}</a> })}</p>
      {myShares.length === 0 ? <Empty>{t('本人尚未在任何研究单元的池子里有份额。')}</Empty> : (
        <div className="scroll"><table className="wb-table">
          <thead><tr><th>{t('研究单元')}</th><th>{t('状态')}</th><th className="r">{t('本人的份额')}</th><th className="r">{t('占比')}</th></tr></thead>
          <tbody>{myShares.map((s) => { const u = data.projects.find((p) => p.id === s.project_id); const pool = data.pools.find((p) => p.project_id === s.project_id); return (
            <tr key={s.project_id}><td><a href={unitHref(s.project_id)}>{u?.name ?? t('研究单元')}</a></td><td>{levelBadge(pool?.level ?? 0)}{(pool?.level ?? 0) === 0 && <span className="sub2"> {t('尚未取得外部成果')}</span>}</td>
              <td className="r">{coin(s.coins)}</td><td className="r">{pctOf(s.share)}</td></tr>); })}</tbody>
        </table></div>)}
    </>
  );
}

// ---------- 研究单元页：池子与成果 ----------
export function UnitToken({ me, unit }: { me: Me; unit: Project }) {
  const { data, error, reload } = useViews<{ tp: { key: string; value: unknown }[]; pools: UnitPool[]; shares: UnitShare[]; outs: Outcome[]; grants: { id: string; project_id: string; hours: string; coins: string; bought_by_name: string | null; bought_at: string }[];
    ucoin: { id: string; kind: 'invest' | 'compute' | 'budget' | 'api' | 'expire'; amount: string; user_name: string | null; note: string | null; created_at: string }[]; ubal: { project_id: string; balance: string; hours: string; can_buy: boolean; api_quota: string; api_unit: string | null }[]; cm: { balance: string; price: string | null; real?: string; real_frozen?: string }[];
    aq: ApiQuarter[]; ukey: UnitApiKey[]; kacc: UnitKeyAccess[]; uprog: { project_id: string; stall: 'active' | 'stalled' | 'terminate' }[]; achs: { id: string; title: string; venue: string | null; status: string }[] }>({ tp: ['token_param'], achs: ['achievement', { project_id: unit.id }],
    pools: ['unit_pool'], shares: ['unit_share'], outs: ['outcome'], grants: ['compute_grant', { project_id: unit.id }],
    ucoin: ['unit_coin', { project_id: unit.id }], ubal: ['unit_coin_balance', { project_id: unit.id }], cm: ['coin_mine'],
    aq: ['api_quarter'], ukey: ['unit_api_key', { project_id: unit.id }], kacc: ['unit_key_access', { project_id: unit.id }], uprog: ['unit_progress', { project_id: unit.id }],
  }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  const [showKey, setShowKey] = useState(false);
  if (!data) return <Loading error={error} />;
  const pool = data.pools.find((p) => p.project_id === unit.id);
  if (!pool) return null;
  const lead = unit.mine, recorder = can(me, 'budget.evaluate'), setup = can(me, 'budget.setup');
  const outs = data.outs.filter((o) => o.project_id === unit.id).sort((a, b) => a.level - b.level);
  const achs = data.achs.filter((a) => a.status !== 'withdrawn');
  const shares = data.shares.filter((s) => s.project_id === unit.id).sort((a, b) => num(b.coins) - num(a.coins));
  const outAct = (level: number): Act => { const o = outs.find((x) => x.level === level); return {
    title: t('提交成果：{0}', { 0: LEVEL[level] }), label: t('提交'),
    hint: t('{0}。只认外部可验收的成果：填写可公开访问的链接，由助理核对是否属实，不评价好坏。{1}', { 0: LEVEL_HINT[level], 1: o?.status === 'rejected' ? t('上次被退回：{0}', { 0: o.check_note ?? '' }) : '' }),
    fields: [{ name: 'link', label: level === 1 ? t('arXiv 或公开投稿页的链接') : t('链接'), value: o?.status === 'rejected' ? o.link : '' },
      ...(level === 4 ? [{ name: 'venue', label: t('录用的去向（会议或期刊）'), value: o?.venue ?? '' } as Field] : []),
      { name: 'note', label: t('说明（选填）'), required: false, value: o?.note ?? '' },
      ...(achs.length > 0 ? [{ name: 'ach', label: t('对应的论文（选填，挂到具体成果）'), required: false, value: '',
        options: [['', t('（不挂具体论文）')], ...achs.map((a): [string, string] => [a.id, a.venue ? `${a.title}（${a.venue}）` : a.title])] } as Field] : [])],
    run: (v) => rpc('submit_outcome', { project: unit.id, level, link: v.link, venue: v.venue || null, note: v.note || null, achievement: v.ach || null }) }; };
  const next = [1, 2, 3, 4].filter((lv) => { const o = outs.find((x) => x.level === lv); return (!o || o.status === 'rejected') && (lv === 1 || outs.some((x) => x.level === 1 && x.status !== 'rejected')); });
  const cap = pool.pool_cap == null ? null : num(pool.pool_cap);
  return (
    <section className="card" id="sec-token">
      <h3>{t('池子与成果')} <span className="h3sub">{pool.level >= 1 ? t('已解锁，铸造率挂牌后按份额铸造实际币') : t('锁定中，取得第一个外部成果时解锁')}</span></h3>
      <p className="hint">{t('池子份额按投给研究单元的币记：投入多少记多少份额，花掉和季末作废只减余额，不减份额。研究单元取得第一个外部成果时池子解锁，按份额铸造实际币，不过期。成果只认链接，由助理核对。')}</p>
      <div className="tiles">
        {[1, 2, 3, 4].map((lv) => { const o = outs.find((x) => x.level === lv); return (
          <div className="tile" key={lv}><div className="k">{LEVEL[lv]}</div>
            <div className="v" style={{ fontSize: 15 }}>{!o ? <span className="sub2">{t('尚未达到')}</span> : o.status === 'checked' ? <Badge tone="ok">{t('已核对')}</Badge> : o.status === 'rejected' ? <Badge tone="bad">{t('已退回')}</Badge> : o.status === 'withdrawn' ? <Badge tone="bad">{t('录用已撤销')}</Badge> : <Badge tone="warn">{t('待核对')}</Badge>}</div>
            <div className="f">{o ? <><a href={o.link} target="_blank" rel="noreferrer">{o.venue ?? t('查看链接')}</a>{o.status === 'checked' && o.checked_at && ` · ${day(o.checked_at)}`}{o.status === 'rejected' && o.check_note && ` · ${o.check_note}`}</> : LEVEL_HINT[lv]}</div>
            {o?.status === 'pending' && o.can_check && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}>
              <button className="sm" onClick={() => setAct({ title: t('核对成果：{0}', { 0: LEVEL[lv] }), label: t('属实'), fields: [], hint: t('请打开链接核对：{link}。只核对是否属实、是否属于本研究单元，不评价好坏。', { link: o.link }), run: () => rpc('check_outcome', { id: o.id, ok: true, note: null }) })}>{t('属实')}</button>
              <button className="sm ghost danger" onClick={() => setAct({ title: t('退回成果：{0}', { 0: LEVEL[lv] }), label: t('退回'), danger: true, fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('check_outcome', { id: o.id, ok: false, note: v.note }) })}>{t('退回')}</button></div>}
          </div>); })}
      </div>
      {lead && next.length > 0 && <div className="actions" style={{ justifyContent: 'flex-start' }}>{next.map((lv) => <button key={lv} className="sm ghost" onClick={() => setAct(outAct(lv))}>{tn('提交{0}成果', { 0: LEVEL[lv].slice(0, 2) })}</button>)}</div>}
      <h3 style={{ marginTop: 18 }}>{t('池子')} <span className="h3sub">{tn('份额 {0}{1} · 未回应的质疑 {pending} 条 ·', { 0: coin(pool.coins), 1: cap != null ? t('，核定上限 {0}{1}', { 0: coin(cap), 1: num(pool.coins) > cap ? t('，超出部分不计') : '' }) : '', pending: pool.pending })} {levelBadge(pool.level)}</span></h3>
      {shares.length === 0 ? <Empty>{pool.people > 0 ? t('各人的份额仅本研究单元的成员可见。') : t('还没有人投入。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('成员')}</th><th className="r">{t('份额')}</th><th className="r">{t('占比')}</th></tr></thead>
          <tbody>{shares.map((s) => <tr key={s.user_id}><td>{s.user_name}</td><td className="r">{coin(s.coins)}</td><td className="r">{pctOf(s.share)}</td></tr>)}</tbody>
        </table></div>)}
      {(() => { const ub = data.ubal[0]; const price = data.cm[0]?.price != null ? num(data.cm[0].price) : null; const mine = num(data.cm[0]?.balance); const real = num(data.cm[0]?.real);
        // 研究单元的名义币兑换 API key（0171、0180）：按本季度公布的比例换 API 额度，折成 key 所在资源的计价单位（如美元），全中心本季度换满即止；额度计入研究单元的 key，名单内成员在这里取用
        const aq = data.aq[0], uk = data.ukey[0], room = aq ? Math.max(num(aq.room), 0) : 0;
        const fx = aq?.fx_rate != null ? num(aq.fx_rate) : 1, perCoin = aq ? num(aq.api_rate) / fx : 0;
        // 停滞的研究单元暂停兑换（0637），服务端同样拦
        const stalled = data.uprog.some((x) => x.stall !== 'active'), stallWhy = t('研究单元「{0}」已停滞，暂停兑换 GPU 卡时和 API 额度；下一期开始恢复；连续停滞已列终止议题的，须本期三项推进（双周表、Aldine 提交、专题会讨论）做齐', { 0: unit.name });
        const maxCoins = aq ? Math.min(num(ub?.balance ?? 0), Math.floor(room / perCoin * 100) / 100) : 0;
        // 兑换入口常驻：缺什么条件就置灰、在下方写明原因，而不是把按钮藏起来（#292 投入代币后找不到兑换 GPU/API 的入口）
        const bal = num(ub?.balance ?? 0);
        const gpuMax = price != null && price > 0 ? Math.floor(bal / price) : 0, realGpuMax = price != null && price > 0 ? Math.floor(real / price) : 0;
        const gpuWhy = price == null || price <= 0 ? t('卡时标价未公布，暂不能换 GPU 卡时') : bal < price ? t('研究单元账上的名义币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '';
        const apiWhy = bal <= 0 ? t('研究单元账上没有名义币：投入代币或课题预算兑入后即可换') : !aq ? t('本季度的兑换比例尚未公布') : !aq.resource_id ? t('财务岗尚未指定研究单元的 key 开在哪个接口资源上') : room <= 0 ? t('本季度全中心可换的 API 额度已换满') : '';
        const realGpuWhy = price == null || price <= 0 ? t('卡时标价未公布，暂不能换 GPU 卡时') : real < price ? t('本人的实际币不足一个卡时（每卡时 {0} 币）', { 0: coin(price) }) : '';
        const realApiWhy = !aq ? t('本季度的兑换比例尚未公布') : !aq.resource_id ? t('财务岗尚未指定研究单元的 key 开在哪个接口资源上') : room <= 0 ? t('本季度全中心可换的 API 额度已换满') : '';
        return <>
          <h3 style={{ marginTop: 18 }}>{t('名义币')} <span className="h3sub">{tn('账上 {0}（当季作废） · 已换 GPU 卡时 {1}{2} · 已换 API 额度', { 0: coin(ub?.balance ?? 0), 1: coin(ub?.hours ?? 0), 2: price ? t(' · 标价每卡时 {0}', { 0: coin(price) }) : t(' · 卡时标价未定') })} {money(ub?.api_quota ?? 0)}{ub?.api_unit ? ` ${ub.api_unit}` : ''}</span></h3>
          <p className="hint">{tn('代币不是经费。研究单元账上的都是名义币，当季作废：任何人都可以把自己的名义币或实际币投给研究单元，投入后都成为名义币；课题也可以把「算力与模型接口」的预算兑成名义币记入研究单元的账上；由负责人按标价换 GPU 卡时（买后 {0}内有效，集群按此设定额度）或 API 额度。API 额度计入本研究单元的 key，名单内成员共用，在这里取用。', { 0: hoursValid(data.tp) })}</p>
          {data.ucoin.length > 0 && <ul className="path-hist">{[...data.ucoin].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8).map((c) => <li key={c.id}>{day(c.created_at)} {c.kind === 'invest' ? t('{0} 投入 {1}', { 0: c.user_name ?? '', 1: coin(c.amount) }) : c.kind === 'budget' ? t('课题预算兑入 {0}', { 0: coin(c.amount) }) : c.kind === 'expire' ? t('到期作废 {0}', { 0: coin(-num(c.amount)) }) : t('{0} {1}，用去 {2}', { 0: c.user_name ?? '', 1: c.note ?? t('换卡时'), 2: coin(-num(c.amount)) })}{c.kind === 'invest' && c.note ? t('：{note}', { note: c.note }) : ''}</li>)}</ul>}
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {mine > 0 && <button className="sm ghost" onClick={() => setAct({ title: t('投给研究单元：{name}', { name: unit.name }), label: t('投入'), hint: t('本人余额 {0}（名义币和实际币），先扣快过期的名义币；投入后都成为研究单元的名义币，当季作废。', { 0: coin(mine) }), fields: [{ name: 'amount', label: t('投入数'),  type: 'number' }, { name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('invest_coins', { project: unit.id, amount: v.amount, note: v.note || null }) })}>{t('投入代币')}</button>}
            {ub?.can_buy && <button className="sm" disabled={stalled || !!gpuWhy} title={stalled ? stallWhy : gpuWhy || undefined} onClick={() => setAct({ title: t('换 GPU 卡时：{name}', { name: unit.name }), label: t('换'), hint: t('按标价每卡时 {0} 币，从研究单元的名义币账上扣；账上 {1}，最多可换 {2} 卡时。兑换后到本页「GPU 卡时」查看集群执行回执。确认额度已同步后，已核对的成员可复制本单元的 QOS 参数来提交作业。', { 0: coin(price), 1: coin(ub.balance), 2: gpuMax }), fields: [{ name: 'hours', label: t('卡时'), type: 'number' }], run: (v) => rpc('buy_compute', { project: unit.id, hours: v.hours }) })}>{t('换 GPU 卡时')}</button>}
            {ub?.can_buy && <button className="sm" disabled={stalled || !!apiWhy} title={stalled ? stallWhy : apiWhy || undefined} onClick={() => aq && setAct({ title: t('换 API 额度：{name}', { name: unit.name }), label: t('换'),
              hint: t('本季度 1 币兑 {0} 元 API 额度{1}，从研究单元的账上扣，计入本研究单元的 key（{resource_name}）。全中心本季度还可换 {2} {unit}，换满即止；账上 {3}，这次最多用 {4} 名义币。只能单向兑换。', { 0: num(aq.api_rate), 1: aq.fx_rate != null ? t('，按 1 {unit} = {0} 元折成 {1} {unit}', { unit: aq.unit, 0: num(aq.fx_rate), 1: Math.round(perCoin * 10000) / 10000 }) : '', resource_name: aq.resource_name, 2: money(room), unit: aq.unit, 3: coin(ub.balance), 4: coin(maxCoins) }),
              fields: [{ name: 'coins', label: t('换出的名义币'), type: 'number' }], run: (v) => rpc('buy_api_quota', { project: unit.id, coins: v.coins }) })}>{t('换 API 额度')}</button>}
            {/* 实际币直接换（0520）：本人的实际币给本人所在的研究单元换卡时或 API 额度，价格读本季度公布的兑换数，与名义币同一上限 */}
            {real > 0 && <button className="sm ghost" disabled={stalled || !!realGpuWhy} title={stalled ? stallWhy : realGpuWhy || undefined} onClick={() => setAct({ title: t('用实际币换 GPU 卡时：{name}', { name: unit.name }), label: t('换'), hint: t('按本季度标价每卡时 {0} 币，从本人的实际币扣（不经研究单元账）；本人实际币 {1}，最多可换 {2} 卡时。只能给本人所在的研究单元换，换后不能换回。', { 0: coin(price), 1: coin(real), 2: realGpuMax }), fields: [{ name: 'hours', label: t('卡时'), type: 'number' }], run: (v) => rpc('buy_compute_real', { project: unit.id, hours: v.hours }) })}>{t('用实际币换卡时')}</button>}
            {real > 0 && <button className="sm ghost" disabled={stalled || !!realApiWhy} title={stalled ? stallWhy : realApiWhy || undefined} onClick={() => aq && setAct({ title: t('用实际币换 API 额度：{name}', { name: unit.name }), label: t('换'),
              hint: t('本季度 1 币兑 {0} 元 API 额度，与名义币同一比例、同一全中心上限（还可换 {1} {unit}），从本人的实际币扣，计入本研究单元的 key。本人实际币 {2}。只能给本人所在的研究单元换，换后不能换回。', { 0: num(aq.api_rate), 1: money(room), unit: aq.unit, 2: coin(real) }),
              fields: [{ name: 'coins', label: t('换出的实际币'), type: 'number' }], run: (v) => rpc('buy_api_quota_real', { project: unit.id, coins: v.coins }) })}>{t('用实际币换 API 额度')}</button>}
          </div>
          {!stalled && ub?.can_buy && gpuWhy && <p className="hint">{gpuWhy}</p>}
          {!stalled && ub?.can_buy && apiWhy && <p className="hint">{apiWhy}</p>}
          {!stalled && real > 0 && realGpuWhy && <p className="hint">{realGpuWhy}</p>}
          {!stalled && real > 0 && realApiWhy && <p className="hint">{realApiWhy}</p>}
          {!stalled && !ub?.can_buy && real <= 0 && <p className="hint">{t('研究单元账上的名义币由负责人点「换 GPU 卡时」「换 API 额度」兑换；本人有实际币时，也可点「用实际币换卡时」「用实际币换 API 额度」直接给本研究单元换。')}</p>}
          {stalled && <p className="hint">{t('停滞期间暂停兑换、GPU 和 API；下一期开始恢复，已列终止议题的须本期三项推进做齐。')}</p>}
          {num(data.cm[0]?.real_frozen) > 0 && <p className="hint">{t('本人另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: coin(data.cm[0]?.real_frozen) })}</p>}
          {uk && <>
            <h3 style={{ marginTop: 18 }}>API key <span className="h3sub">{t('本研究单元一个 key，名单内共用 · 已计入')} {money(uk.api_quota)}{uk.api_unit ? ` ${uk.api_unit}` : ''}</span></h3>
            {uk.rotate_since && <div className="msg warn" role="status">{uk.rotate_who} {t('已移出名单，财务岗或资源管理员将更换 key，旧 key 届时作废。')}</div>}
            {!uk.has_key ? <Empty>{t('财务岗或资源管理员尚未发放 key。发放后通知名单内成员，在这里取用。')}</Empty>
              : <p>key <span className="code">{uk.key_hint ?? t('已保存')}</span>{uk.key_set_at && <span className="sub2"> {tn('· {0} 发放', { 0: day(uk.key_set_at) })}</span>}
                {uk.can_get && <button className="sm" style={{ marginLeft: 8 }} onClick={() => setShowKey(true)}>{t('取用 key')}</button>}</p>}
            {data.kacc.length > 0 && <ul className="path-hist">{[...data.kacc].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8).map((x) => <li key={x.id}>{x.at.slice(0, 16).replace('T', ' ')} {tn('{0} 取用', { 0: x.user_name ?? t('系统') })}</li>)}</ul>}
          </>}
          {!uk && <>
            <h3 style={{ marginTop: 18 }}>API key <span className="h3sub">{t('本研究单元一个 key，名单内共用')}</span></h3>
            <Empty>{num(ub?.api_quota ?? 0) > 0 ? t('本研究单元的 API key 仅名单内成员可见。') : t('本研究单元还没有换 API 额度，没有可取用的 key。全中心本季度可换多少只是上限：由负责人点「换 API 额度」用研究单元账上的名义币换，财务岗随后为本研究单元发放 key，名单内成员收到通知后在这里取用。')}</Empty>
          </>}
          {showKey && <SecretDialog kind="unit" id={unit.id} title={t('API key：{name}', { name: unit.name })} onClose={() => { setShowKey(false); reload(); }} />}
        </>; })()}
      {(recorder || setup) && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm ghost" onClick={() => setAct({ title: t('池子上限：{name}', { name: unit.name }), label: t('保存'),
        hint: t('按联席会议立项时核定的数填写；超过上限的不计。不设上限请留空。'), fields: [{ name: 'cap', label: t('上限（份额）'), type: 'number', required: false, value: cap != null ? String(cap) : '' }],
        run: (v) => rpc('set_pool_cap', { project: unit.id, cap: v.cap || null }) })}>{cap != null ? t('修改池子上限') : t('登记池子上限')}</button></div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 代币系统：本季度预算兑换名义币（0164、0180） ----------
// 财务岗每季度开始时公布：本季度全中心可兑换的总额和兑换比例。总额对应的 API 额度从现有库存出；课题兑进来的预算用来买下一季度的 API（兑不满的由谢倩倩老师从自己项目的预算补足），学校执行后能报销多少决定下一期。有人兑换后比例不能改，总额可以追加
export function CoinQuarterCard({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ qs: CoinQuarter[]; xs: BudgetCoinExchange[] }>({ qs: ['coin_quarter'], xs: ['budget_coin_exchange'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const fin = can(me, 'budget.issue');
  const cur = data.qs.find((q) => q.current);
  const qname = qLabel;
  const xs = cur ? data.xs.filter((x) => x.q_start === cur.q_start).sort((a, b) => b.at.localeCompare(a.at)) : [];
  return (
    <section className="card">
      <h3>{t('预算兑换名义币')} <span className="h3sub">{cur ? qname(cur.q_start) : t('本季度尚未公布')}</span></h3>
      <p className="hint">{t('课题把「算力与模型接口」科目的预算兑换成名义币，记入研究单元的账上（当季作废），再换 API 额度或 GPU 卡时。只能单向兑换；兑换比例每季度公布一次，全中心兑满即止。')}</p>
      {cur ? <table><tbody>
        <tr><th scope="row">{t('可兑换总额')}</th><td>{money(cur.total)}{tn('，已兑 {0}，剩余', { 0: money(cur.exchanged) })} <b>{money(num(cur.total) - num(cur.exchanged))}</b></td></tr>
        <tr><th scope="row">{t('兑换比例')}</th><td>{tn('1 元预算 = {0} 名义币；1 币 = {1} 元 API 额度；1 卡时 = {2} 币', { 0: num(cur.rate), 1: num(cur.api_rate), 2: num(cur.gpu_price) })}</td></tr>
        <tr><th scope="row">{t('可供资源')}</th><td>{tn('API：总额 {0} 对应的额度{1}，从现有库存出；课题兑入的预算买下一季度的 API；GPU：', { 0: money(cur.total), 1: cur.api_fx != null ? t('（约 {0} 美元）', { 0: (num(cur.total) / num(cur.api_fx)).toLocaleString(LOCALE, { maximumFractionDigits: 0 }) }) : '' })}{cur.gpu_hours != null ? t('{0} 卡时', { 0: num(cur.gpu_hours) }) : t('未填')}</td></tr>
        <tr><th scope="row">{t('公布')}</th><td>{cur.published_by_name ?? '—'} · {day(cur.published_at)}{cur.note && <div className="sub2" style={{ marginLeft: 0 }}>{cur.note}</div>}</td></tr>
      </tbody></table> : <Empty>{t('本季度的兑换总额和比例尚未公布，课题暂不能兑换。')}</Empty>}
      {xs.length > 0 && <div className="scroll"><table>
        <thead><tr><th>{t('日期')}</th><th>{t('课题')}</th><th>{t('记入研究单元')}</th><th className="r">{t('兑掉的预算')}</th><th className="r">{t('名义币')}</th><th>{t('经办')}</th></tr></thead>
        <tbody>{xs.map((x) => <tr key={x.id}><td>{day(x.at)}</td><td>{x.topic_code} {x.topic_name}</td><td>{x.unit_code} {x.unit_name}</td><td className="r">{money(x.amount)}</td><td className="r">{num(x.coins)}</td><td>{x.by_name ?? '—'}</td></tr>)}</tbody>
      </table></div>}
      {fin && <p className="hint">{tn('价目在年度预算第 07 步公布（{0}），这里只显示。', { 0: <a href={yearHref(qFY(today()), '07')}>{t('去公布')}</a> })}</p>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 代币系统：发行、兑换、通胀监控（0165） ----------
// 流通量 = 个人账 + 研究单元账（名义币加实际币）。可兑资源折合币数 = 总额 ÷ 每币 API 额度 + 可供卡时 × 卡时标价（总额对应的 API 从库存出）。
// 流通量超过可兑资源，就是币多于货：有通胀压力
export function TokenSystem({ me }: { me: Me }) {
  const { data, error } = useViews<{ flow: CoinFlow[]; now: CoinNow[]; qs: CoinQuarter[]; trules: { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string; uncapped?: boolean }[]; tawards: { user_id: string; code: string; amount: string; q_start: string }[] }>({ flow: ['coin_flow'], now: ['coin_now'], qs: ['coin_quarter'], trules: ['coin_task_rule'], tawards: ['coin_task_award'] });
  if (!data) return <Loading error={error} />;
  const n = data.now[0];
  const out = n ? num(n.out_person) + num(n.out_unit) : 0;
  const flow = [...data.flow].sort((a, b) => b.q_start.localeCompare(a.q_start));
  const qOf = (d: string) => data.qs.find((q) => q.q_start === d);
  const issued = (f: CoinFlow) => num(f.issued_salary) + num(f.issued_task) + num(f.issued_mint) + num(f.issued_budget) + num(f.adjusted);
  const burned = (f: CoinFlow) => num(f.spent_compute) + num(f.spent_api) + num(f.expired);
  const endOut = (f: CoinFlow) => num(f.out_person) + num(f.out_unit);
  const cur = data.qs.find((q) => q.current), fc = flow[0], prev = flow[1];
  const supply = (q?: CoinQuarter) => q ? num(q.total) / num(q.api_rate) + (q.gpu_hours != null ? num(q.gpu_hours) * num(q.gpu_price) : 0) : null;
  const cover = cur && out > 0 ? (supply(cur) ?? 0) / out : null;
  const growth = fc && prev && endOut(prev) > 0 ? endOut(fc) / endOut(prev) - 1 : null;
  const qname = qLabel;
  const pc = (v: number) => `${(v * 100).toFixed(0)}%`;
  const warn: string[] = [];
  if (cover != null && cover < 1) warn.push(t('流通的代币（{0}）多于本季度可兑的资源（折合 {1}），覆盖率 {2}：币多于货，有通胀压力。可以下季度提高标价、减少按期发放，或缩短有效期。', { 0: out.toFixed(0), 1: (supply(cur) ?? 0).toFixed(0), 2: pc(cover) }));
  if (!cur) warn.push(t('本季度还没有公布兑换总额和比例，覆盖率无从计算。'));
  else if (cur.gpu_hours == null) warn.push(t('本季度没有填集群可供卡时，覆盖率只算了 API，偏低。'));
  if (growth != null && growth > 0.25) warn.push(t('流通量比上季度增长 {0}，发得多、用得少。', { 0: pc(growth) }));
  if (fc && issued(fc) > 0 && burned(fc) / issued(fc) < 0.3) warn.push(t('本季度新发 {0}，用掉和过期合计 {1}，不到三成，币在积压。', { 0: issued(fc).toFixed(0), 1: burned(fc).toFixed(0) }));
  return (
    <>
      <div className="top"><h2>{t('代币')}</h2></div>
      <p className="lede">{t('名义币和实际币的发行、兑换和流通。名义币当季作废：做任务、按期发放、回应质疑、课题预算兑换得的，以及研究单元账上的；实际币不过期：成果按池子份额铸造，以后可开放兑换绩效。出：研究单元换 GPU 卡时、换 API 额度、到期作废。投给研究单元只是从个人账转到单元账，总量不变。')}</p>
      <div className="tiles">
        <Tile k={t('流通量')} v={out.toFixed(0)} f={n ? t('个人 {0} · 研究单元 {1}', { 0: num(n.out_person).toFixed(0), 1: num(n.out_unit).toFixed(0) }) : ''} />
        <Tile k={t('本季度新发')} v={fc ? issued(fc).toFixed(0) : '0'} f={fc ? t('做任务 {0} · 发放 {1} · 铸造 {2} · 预算兑换 {3}', { 0: num(fc.issued_task).toFixed(0), 1: num(fc.issued_salary).toFixed(0), 2: num(fc.issued_mint).toFixed(0), 3: num(fc.issued_budget).toFixed(0) }) : ''} />
        <Tile k={t('本季度用掉')} v={fc ? burned(fc).toFixed(0) : '0'} f={fc ? t('换卡时 {0} · 换 API {1} · 过期 {2}', { 0: num(fc.spent_compute).toFixed(0), 1: num(fc.spent_api).toFixed(0), 2: num(fc.expired).toFixed(0) }) : ''} />
        <Tile k={t('可兑资源覆盖率')} v={cover != null ? pc(cover) : '—'} f={t('本季度可兑资源折合币数 ÷ 流通量')} tone={cover != null && cover < 1 ? 'warn' : undefined} />
        <Tile k={t('季末前作废')} v={n ? num(n.expiring_90d).toFixed(0) : '0'} f={n ? t('持币 {holders} 人 · {unit_holders} 个研究单元', { holders: n.holders, unit_holders: n.unit_holders }) : ''} />
      </div>
      <section className="card">
        <h3>{t('通胀监控')} <span className="h3sub">{t('按季度')}</span></h3>
        {warn.length > 0 ? warn.map((w, i) => <div key={i} className="msg warn" role="status">{w}</div>) : <div className="msg" role="status">{t('流通量在可兑资源之内，发行和消耗大致平衡。')}</div>}
        {flow.length === 0 ? <Empty>{t('还没有代币的流水。')}</Empty> : <div className="scroll"><table>
          <thead><tr><th>{t('季度')}</th><th className="r">{t('做任务')}</th><th className="r">{t('按期发放')}</th><th className="r">{t('铸造')}</th><th className="r">{t('预算兑换')}</th><th className="r">{t('换卡时')}</th><th className="r">{t('换 API')}</th><th className="r">{t('过期')}</th><th className="r">{t('期末流通')}</th><th className="r">{t('环比')}</th><th className="r">{t('可兑资源')}</th><th className="r">{t('覆盖率')}</th><th>{t('比例（预算·API·卡时）')}</th></tr></thead>
          <tbody>{flow.map((f, i) => { const q = qOf(f.q_start), s = supply(q), o = endOut(f), p = flow[i + 1]; return (
            <tr key={f.q_start}><td>{qname(f.q_start)}</td><td className="r">{num(f.issued_task).toFixed(0)}</td><td className="r">{num(f.issued_salary).toFixed(0)}</td><td className="r">{num(f.issued_mint).toFixed(0)}</td><td className="r">{num(f.issued_budget).toFixed(0)}</td>
              <td className="r">{num(f.spent_compute).toFixed(0)}</td><td className="r">{num(f.spent_api).toFixed(0)}</td><td className="r">{num(f.expired).toFixed(0)}</td><td className="r">{o.toFixed(0)}</td>
              <td className="r">{p && endOut(p) > 0 ? pc(o / endOut(p) - 1) : '—'}</td><td className="r">{s != null ? s.toFixed(0) : '—'}</td>
              <td className={`r ${s != null && o > 0 && s / o < 1 ? 'neg' : ''}`}>{s != null && o > 0 ? pc(s / o) : '—'}</td>
              <td>{q ? `${num(q.rate)} · ${num(q.api_rate)} · ${num(q.gpu_price)}` : t('未公布')}</td></tr>); })}</tbody>
        </table></div>}
      </section>
      {(() => { const q = cur?.q_start.slice(0, 10); const aw = data.tawards.filter((a) => a.q_start.slice(0, 10) === q);
        const by = new Map<string, { n: number; s: number }>(); for (const a of aw) { const o = by.get(a.code) ?? { n: 0, s: 0 }; o.n += num(a.amount) > 0 ? 1 : 0; o.s += num(a.amount); by.set(a.code, o); }
        const people = new Set(aw.filter((a) => num(a.amount) > 0).map((a) => a.user_id)).size, total = aw.reduce((tv, a) => tv + num(a.amount), 0);
        const rules = [...data.trules].sort((a, b) => a.sort - b.sort);
        return <section className="card">
          <h3>{t('做任务换币')} <span className="h3sub">{tn('本季度已发 {0}，{people} 人；每人每季度合计最多', { 0: total.toFixed(0), people })} {num(rules[0]?.quarter_total_cap ?? 3000).toFixed(0)}</span></h3>
          <p className="hint">{t('按在正则上的操作自动发名义币到个人，当季有效、季末作废；只算上线之后的操作，同一件事只发一次。投给研究单元的币记池子份额，成果解锁后按份额铸造实际币。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('行为')}</th><th className="r">{t('每次')}</th><th>{t('上限')}</th><th className="r">{t('本季度次数')}</th><th className="r">{t('本季度发出')}</th></tr></thead>
            <tbody>{rules.map((r) => { const b = by.get(r.code); return <tr key={r.code}><td>{r.label}</td>
              <td className="r">{r.streak ? Object.entries(r.streak).map(([k, v]) => `${k}${r.unit === 'workday' ? t('天') : t('期')} +${v}`).join(t('，')) : num(r.amount).toFixed(0)}</td>
              <td>{r.quarter_cap ? t('每季度 {quarter_cap} 次', { quarter_cap: r.quarter_cap }) : r.uncapped ? t('不占每季上限') : '—'}</td><td className="r">{b?.n ?? 0}</td><td className="r">{(b?.s ?? 0).toFixed(0)}</td></tr>; })}</tbody>
          </table></div>
        </section>; })()}
      <ClusterCard />
      <CoinQuarterCard me={me} />
      <TokenParams me={me} />
    </>
  );
}

// ---------- 代币参数 ----------
type Num = Record<string, number>;
export function TokenParams({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: TokenParam[] }>({ params: ['token_param'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const get = (k: string) => data.params.find((p) => p.key === k)?.value;
  const lv = (get('levels') ?? {}) as Num;
  const sal = (get('salary') ?? {}) as Record<string, number | null>, price = get('price') as number | null;
  const hd = Number(get('hours_days') ?? 56), gcap = Number(get('gpu_cap') ?? 16);
  const valid = Number(get('valid') ?? 0), rate = get('rate') as number | null;
  const director = can(me, 'budget.approve');
  const set = (key: string, value: unknown) => rpc('set_token_param', { key, value });
  const pc = (v: number) => `${Math.round(v * 100)}%`;
  const fold = (v: number) => t('{0}折', { 0: [t('零'), t('一'), t('二'), t('三'), t('四'), t('五'), t('六'), t('七'), t('八'), t('九')][Math.round(v * 10)] ?? v });
  const nf = (name: string, label: string, v: number): Field => ({ name, label, type: 'number', value: String(v) });
  const rows: [string, string, string, Act][] = [
    [t('一级（公开发布）铸造系数'), t('按份额的 {0} 倍乘挂牌铸造率', { 0: lv.r1 ?? 1 }), t('研究单元第一个外部成果核对通过时，按各人在池子里的份额铸造实际币到个人（不过期）。'),
      { title: t('一级的铸造系数'), label: t('保存'), fields: [nf('r1', t('一级'), lv.r1 ?? 1)], run: (v) => set('levels', { ...lv, r1: Number(v.r1) }) }],
    [t('二、三、四级追加'), t('加 {0} 倍、加 {1} 倍、加 {2} 倍', { 0: lv.l2 ?? 0, 1: lv.l3 ?? 0, 2: lv.l4 ?? 0 }), t('在一级之上逐级追加。四级（同行认可）是主要收益。'),
      { title: t('二、三、四级的追加倍数'), label: t('保存'), fields: [nf('l2', t('二级 · 完整发布'), lv.l2 ?? 0), nf('l3', t('三级 · 外部反响'), lv.l3 ?? 0), nf('l4', t('四级 · 同行认可'), lv.l4 ?? 0)],
        run: (v) => set('levels', { ...lv, l2: Number(v.l2), l3: Number(v.l3), l4: Number(v.l4) }) }],
    [t('挂牌铸造率'), rate == null ? t('未挂牌：暂不铸造') : t('每 1 份额铸 {rate} 实际币', { rate }), t('研究单元的成果核对通过后，按各人在池子里的份额乘以这个数铸造；二、三、四级按上面的系数追加。'),
      { title: t('挂牌铸造率'), label: t('保存'), hint: t('留空表示暂不铸造。'), fields: [{ name: 'v', label: t('每 1 点铸多少实际币'), type: 'number', required: false, value: rate == null ? '' : String(rate) }], run: (v) => set('rate', v.v ? Number(v.v) : null) }],
    [t('各身份每期发放的名义币'), RK.map(([k, n]) => `${n} ${sal[k] ?? t('未定')}`).join(t('，')), t('每两周按身份发到个人账户，各身份都有；个人只能投给研究单元。未定的不发。'),
      { title: t('各身份每期发放的名义币'), label: t('保存'), hint: t('每两周发放到个人，当季有效、季末作废；个人只能投给研究单元。留空表示这一身份暂不发放。'), fields: RK.map(([k, n]) => ({ name: k, label: n, type: 'number', required: false, value: sal[k] != null ? String(sal[k]) : '' })),
        run: (v) => set('salary', Object.fromEntries(RK.map(([k]) => [k, v[k] === '' ? null : Number(v[k])]))) }],
    [t('卡时标价'), price == null ? t('未定：暂不能换卡时') : t('每卡时 {price} 币', { price }), t('研究单元的负责人用研究单元账上的名义币换 GPU 卡时，集群按换得的卡时设定额度。'),
      { title: t('卡时标价'), label: t('保存'), hint: t('每卡时多少币。留空表示暂不开放兑换。'), fields: [{ name: 'v', label: t('每卡时的币数'), type: 'number', required: false, value: price == null ? '' : String(price) }], run: (v) => set('price', v.v ? Number(v.v) : null) }],
    [t('卡时的有效期'), t('{hd} 天', { hd }), t('研究单元换得的 GPU 卡时，买后这些天内有效；报给集群的剩余卡时扣掉过期的部分。'),
      { title: t('卡时的有效期'), label: t('保存'), fields: [nf('v', t('天数'), hd)], run: (v) => set('hours_days', Math.round(Number(v.v))) }],
    [t('研究单元的 GPU 并发上限'), t('同时最多 {gcap} 张卡', { gcap }), t('每个研究单元在集群上同时最多占用多少张 GPU，名单内各人合计，超出的作业排队；集群按此设研究单元 QOS 的并发上限。'),
      { title: t('研究单元的 GPU 并发上限'), label: t('保存'), hint: t('1 到 240 之间的整数。集群一侧下次同步时按新的上限设定。'), fields: [nf('v', t('卡数'), gcap)], run: (v) => set('gpu_cap', Math.round(Number(v.v))) }],
    [t('铸造所得的有效期'), t('不过期'), t('成果铸造的实际币不过期（0180），以后可开放兑换绩效；此参数已不使用。'),
      { title: t('铸造所得的有效期'), label: t('保存'), fields: [nf('v', t('月数'), valid)], run: (v) => set('valid', Math.round(Number(v.v))) }],
  ];
  return (
    <section className="card">
      <h3>{t('代币参数')} <span className="h3sub">{t('名义币会过期，实际币不过期')}</span></h3>
      <p className="hint">{t('名义币来自做任务、按期发放、回应质疑和课题预算兑换，当季作废；投给研究单元后由负责人换 API 额度和 GPU 卡时。实际币由成果按池子份额铸造，不过期，以后可开放兑换绩效；要换资源时先投给研究单元，投入后成为名义币。投给研究单元的币按投入数记池子份额，花掉不减。代币只能单向兑换，不能兑回预算或人民币。下面与铸造有关的参数在转入市场经济时期后才起作用，现在先定下来供大家查看。')}</p>
      <div className="scroll"><table>
        <thead><tr><th style={{ width: '18%' }}>{t('参数')}</th><th style={{ width: '34%' }}>{t('现行')}</th><th>{t('说明')}</th>{director && <th />}</tr></thead>
        <tbody>{rows.map(([name, val, note, a]) => <tr key={name}><td>{name}</td><td className="wrap">{val}</td><td className="wrap"><span className="sub2">{note}</span></td>
          {director && <td className="r"><button className="sm ghost" onClick={() => setAct(a)}>{t('修改')}</button></td>}</tr>)}</tbody>
      </table></div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 算力进中台（0190）：集群节点盘点、研究单元的 GPU 卡时与集群用户名、课题汇总 ----------
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按集群登记的邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };
// 北京时间，到分钟
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const ACC: Record<ClusterAccount['status'], [string, string]> = { pending: [t('待集群核对'), 'warn'], ok: [t('已核对'), 'ok'], bad: [t('未通过'), 'bad'] };

// 登记、申请集群账号的动作：研究单元页的「GPU 卡时」（UnitCluster）和「我的待办」（MyCluster）共用。
// 登记不依赖研究单元：还没有研究单元的成员也能先登记，账号在集群上保留，研究单元成立后再挂 QOS
export const clusterRegAct = (mine?: ClusterAccount): Act => ({ title: mine ? t('修改本人的集群用户名') : t('登记本人的集群用户名'), label: t('保存'),
  hint: t('已有集群账号的，填本人在 GPU 集群上的登录用户名（小写）。全中心通用，不必每个研究单元各登一次。集群上有这个用户、并有 Slurm 账户关联，且集群上登记的邮箱就是本人的即生效，其余的待集群管理员核对；集群一侧每天上报用户清单，邮箱一致的会自动对上，不必手填。留空保存即撤销。'),
  fields: [{ name: 'username', label: t('集群用户名'), required: false, value: mine?.username ?? '' }],
  run: (v) => rpc('set_cluster_account', { username: v.username || null }) });
export const clusterReqAct = (): Act => ({ title: t('申请集群账号'), label: t('提交申请'),
  hint: t('没有集群账号的在岗、非编成员可以申请，不经人工审批：集群一侧每天同步时建好账号，建好后正则通知你，用户名随即登记生效。登录用 SSH 公钥，不设密码：在自己电脑上运行 ssh-keygen -t ed25519 生成密钥，把 ~/.ssh/id_ed25519.pub 的整行内容粘贴到下面。私钥只留在自己电脑上，不要粘贴。'),
  fields: [{ name: 'username', label: t('想用的用户名（小写字母开头，最长 32 位）') }, { name: 'ssh_key', label: t('SSH 公钥（.pub 文件整行）'), type: 'area' }],
  run: (v) => rpc('request_cluster_account', { username: v.username, ssh_key: v.ssh_key }) });
type HourKey = 'granted_hours' | 'used_hours' | 'left_hours' | 'expired_hours';

// 代币系统页：集群的存量算力。集群一侧每天整份上报，作为卡时标价和可供卡时的依据
export function ClusterCard() {
  const { data, error } = useViews<{ nodes: ClusterNode[] }>({ nodes: ['cluster_node'] });
  if (!data) return <Loading error={error} />;
  const nodes = [...data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  const total = nodes.reduce((tv, x) => tv + x.gpus, 0), up = nodes.filter((x) => x.usable), usable = up.reduce((tv, x) => tv + x.gpus, 0);
  const last = nodes.reduce((m, x) => (x.reported_at > m ? x.reported_at : m), '');
  const stale = !!last && Date.now() - Date.parse(last) > 2 * 864e5;
  const groups = new Map<string, { model: string; part: string; nodes: number; gpus: number; usable: number }>();
  for (const x of nodes) {
    const model = x.gpu_model ?? t('未标卡型'), part = list(x.partitions).join(t('、')) || '—', k = `${model}|${part}`;
    const g = groups.get(k) ?? { model, part, nodes: 0, gpus: 0, usable: 0 };
    g.nodes++; g.gpus += x.gpus; if (x.usable) g.usable += x.gpus; groups.set(k, g);
  }
  const down = nodes.filter((x) => !x.usable);
  return (
    <section className="card">
      <h3>{t('集群算力')} <span className="h3sub">{last ? t('集群一侧每天上报 · 更新于 {0}', { 0: at(last) }) : t('集群一侧尚未上报')}</span></h3>
      <p className="hint">{t('集群的节点、卡型和卡数由集群一侧每天整份上报，作为卡时标价和本季度可供卡时的依据。可用指节点状态正常（不含宕机、下线维护的），不代表空闲。')}</p>
      {nodes.length === 0 ? <Empty>{t('集群一侧尚未上报节点清单。')}</Empty> : <>
        {stale && <div className="msg warn" role="status">{t('超过两天没有更新，下面的数可能已过时。')}</div>}
        <div className="tiles">
          <Tile k={t('节点')} v={String(nodes.length)} f={t('可用 {length} 个', { length: up.length })} />
          <Tile k={t('GPU 总卡数')} v={String(total)} />
          <Tile k={t('可用卡数')} v={String(usable)} f={total > 0 ? t('占 {0}%', { 0: Math.round(usable / total * 100) }) : ''} tone={usable < total ? 'warn' : undefined} />
          <Tile k={t('每天可供卡时')} v={String(usable * 24)} f={t('可用卡数 × 24')} />
        </div>
        <div className="scroll"><table>
          <thead><tr><th>{t('卡型')}</th><th>{t('分区')}</th><th className="r">{t('节点')}</th><th className="r">{t('卡数')}</th><th className="r">{t('可用卡数')}</th></tr></thead>
          <tbody>{[...groups.values()].map((g) => <tr key={`${g.model}|${g.part}`}><td>{g.model}</td><td>{g.part}</td><td className="r">{g.nodes}</td><td className="r">{g.gpus}</td><td className="r">{g.usable}</td></tr>)}</tbody>
        </table></div>
        {down.length > 0 && <p className="sub2">{t('不可用：')}{down.map((x) => t('{name}（{state}）', { name: x.name, state: x.state })).join(t('、'))}</p>}
      </>}
    </section>
  );
}

// 研究单元页：GPU 卡时的额度和用量、集群上的 QOS、名单内各人的集群用户名。本人在这里登记自己的集群用户名
export function UnitCluster({ me, unit }: { me: Me; unit: Project }) {
  const { data, error, reload } = useViews<{ tp: TokenParam[]; cq: ClusterQuota[]; mine: ClusterAccount[]; reqs: ClusterRequest[]; use: { period_start: string; hours: string; reported_at: string }[] }>({
    tp: ['token_param'], cq: ['cluster_quota', { project_id: unit.id }], mine: ['cluster_account', { user_id: me.id }], reqs: ['cluster_request', { user_id: me.id }], use: ['cluster_usage', { project_id: unit.id }] }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ arg: string; text: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const cq = data.cq[0];
  if (!cq) return null;
  const mine = data.mine[0], inList = cq.members.some((m) => m.user_id === me.id), ack = cq.last_ack;
  const qosArg = `--qos=${cq.qos}`;
  const copyQos = async () => {
    try {
      await navigator.clipboard.writeText(qosArg);
      setCopyFeedback({ arg: qosArg, text: t('已复制') });
    } catch {
      setCopyFeedback({ arg: qosArg, text: t('复制失败，请选中参数手动复制。') });
    }
  };
  const uses = [...data.use].sort((a, b) => b.period_start.localeCompare(a.period_start)).slice(0, 6);
  const regAct = clusterRegAct(mine), reqAct = clusterReqAct();
  const open = data.reqs.find((r) => r.status === 'open'), lastReq = [...data.reqs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const hasAcc = !!mine && mine.status !== 'bad';
  return (
    <section className="card" id="sec-gpu">
      <h3>{t('GPU 卡时')} <span className="h3sub">{tn('集群上的 QOS {0} · 同时最多 {gpu_cap} 张卡', { 0: <span className="code">{cq.qos}</span>, gpu_cap: cq.gpu_cap })}</span></h3>
      <p className="hint">{tn('每笔兑换买后 {0}内有效，先买的卡时先扣。研究单元的额度由名单内、集群账号已核对的成员共享。', { 0: hoursValid(data.tp) })}</p>
      <div className="tiles">
        <Tile k={t('累计换得')} v={coin(cq.granted_hours)} f={t('卡时')} />
        <Tile k={t('已用')} v={coin(cq.used_hours)} f={t('集群报回')} />
        <Tile k={t('剩余')} v={coin(cq.left_hours)} f={cq.next_expiry ? t('最近一笔 {0} 到期', { 0: day(cq.next_expiry) }) : ''} />
        <Tile k={t('已过期')} v={coin(cq.expired_hours)} f={t('到期未用完的')} />
      </div>
      <p>{ack ? <>{tn('集群执行回执：{0} 总额度 {1} 卡时（累计换得减已过期） ·', { 0: ack.ok ? <Badge tone="ok">{t('已执行')}</Badge> : <Badge tone="bad">{t('未执行')}</Badge>, 1: coin(ack.hours) })} {at(ack.at)}{ack.note ? ` · ${ack.note}` : ''}</>
        : <span className="sub2">{t('集群一侧尚未回执，额度还没有在集群上执行。')}</span>}</p>
      <h4>{t('在集群上使用')}</h4>
      <p className="hint">{tn('确认集群回执的总额度已更新后，用本页显示的已核对用户名登录集群。提交作业时加上本单元的 QOS 参数，也可以把它写在脚本开头的 {0} 行。', { 0: <code>#SBATCH</code> })}</p>
      <div className="actions" style={{ justifyContent: 'flex-start', alignItems: 'center', flexWrap: 'wrap' }}>
        <code className="code">{qosArg}</code>
        <button type="button" className="sm ghost" onClick={copyQos}>{t('复制 QOS 参数')}</button>
        <span className="hint" role="status">{copyFeedback?.arg === qosArg ? copyFeedback.text : ''}</span>
      </div>
      <p className="hint">{tn('示例申请 1 张 GPU，时限 1 小时。把 {0} 换成自己的作业脚本，并沿用已获授权的 Slurm 账户和分区。', { 0: <code>job.sh</code> })}</p>
      <pre className="scroll"><code className="code">{`sbatch ${qosArg} \\\n  --gres=gpu:1 --time=01:00:00 \\\n  job.sh`}</code></pre>
      <p className="hint">{t('作业用量记到所选 QOS 对应的研究单元。按实际需求填写卡数和时长，申请的卡数 × 时长超过剩余卡时的作业不会启动。')}</p>
      {uses.length > 0 && <ul className="path-hist">{uses.map((u) => <li key={u.period_start}>{day(u.period_start)} {tn('起一期用了 {0} 卡时', { 0: coin(u.hours) })}<span className="sub2">{t('报回于')} {at(u.reported_at)}</span></li>)}</ul>}
      <div className="scroll"><table>
        <thead><tr><th>{t('名单内')}</th><th>{t('集群用户名')}</th></tr></thead>
        <tbody>{cq.members.map((m) => <tr key={m.user_id}><td>{m.name}{m.owner && <span className="sub2">{t('负责人')}</span>}{m.user_id === me.id && <span className="sub2">{t('本人')}</span>}</td>
          <td>{m.cluster_user ? <span className="code">{m.cluster_user}</span>
            : m.user_id === me.id && mine ? <><span className="code">{mine.username}</span> <Badge tone={ACC[mine.status][1]}>{ACC[mine.status][0]}</Badge>{mine.status === 'bad' && mine.note && <span className="sub2">{mine.note}</span>}</>
            : m.user_id === me.id && open ? <><span className="code">{open.username}</span> <Badge tone="warn">{t('申请待开通')}</Badge></>
            : <span className="sub2">{t('未登记或待核对')}</span>}</td></tr>)}</tbody>
      </table></div>
      {inList && mine?.status === 'ok' && <p className="sub2">{tn('本人的集群用户名来源：{0}。不是你的账号请改正。', { 0: SRC[mine.source] })}</p>}
      {inList && !hasAcc && lastReq?.status === 'failed' && <p className="sub2">{tn('上次申请的 {username} 没有开通：', { username: lastReq.username })}{lastReq.note}</p>}
      {inList && open && <p className="sub2">{tn('已于 {0} 申请集群账号 {1}，等集群一侧同步时开通。', { 0: at(open.created_at), 1: <span className="code">{open.username}</span> })}</p>}
      {inList && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {!hasAcc && !open && <button className="sm" onClick={() => setAct(reqAct)}>{reqAct.title}</button>}
        {open && <button className="sm ghost" onClick={() => { if (confirm(t('撤回这份集群账号申请？'))) rpc('cancel_cluster_request', { id: open.id }).then(reload); }}>{t('撤回申请')}</button>}
        {!open && <button className="sm ghost" onClick={() => setAct(regAct)}>{regAct.title}</button>}</div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// 「我的待办」上的集群账号：不在任何研究单元里也能登记或申请。登记的账号在集群上保留，研究单元成立后自动挂上该单元的 QOS
export function MyCluster({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ mine: ClusterAccount[]; reqs: ClusterRequest[] }>({ mine: ['cluster_account', { user_id: me.id }], reqs: ['cluster_request', { user_id: me.id }] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const mine = data.mine[0], open = data.reqs.find((r) => r.status === 'open');
  const last = [...data.reqs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const hasAcc = !!mine && mine.status !== 'bad';
  const regAct = clusterRegAct(mine), reqAct = clusterReqAct();
  return (
    <>
      <p className="hint">{t('研究单元成立之前也可以登记或申请。登记的账号在集群上保留，研究单元成立后自动挂上该单元的 QOS；没有研究单元的 QOS 时不能提交 GPU 作业。')}</p>
      {mine
        ? <p><span className="code">{mine.username}</span> <Badge tone={ACC[mine.status][1]}>{ACC[mine.status][0]}</Badge>{mine.status === 'bad' && mine.note && <span className="sub2">{mine.note}</span>}<span className="sub2">{t('来源：{0}', { 0: SRC[mine.source] })}</span></p>
        : open ? <p><span className="code">{open.username}</span> <Badge tone="warn">{t('申请待开通')}</Badge><span className="sub2">{t('申请于 {0}，等集群一侧同步时开通。', { 0: at(open.created_at) })}</span></p>
        : last?.status === 'failed' ? <p>{t('上次申请的 {username} 没有开通：', { username: last.username })}{last.note}</p>
        : <p className="hint">{t('尚未登记集群用户名。已有集群账号的点「登记本人的集群用户名」；还没有的点「申请集群账号」。')}</p>}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {!hasAcc && !open && <button className="sm" onClick={() => setAct(reqAct)}>{reqAct.title}</button>}
        {open && <button className="sm ghost" onClick={() => { if (confirm(t('撤回这份集群账号申请？'))) rpc('cancel_cluster_request', { id: open.id }).then(reload); }}>{t('撤回申请')}</button>}
        {!open && <button className="sm ghost" onClick={() => setAct(regAct)}>{regAct.title}</button>}
      </div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}

// 课题页：下属研究单元的 GPU 卡时，合计即课题汇总
export function TopicHours({ topic }: { topic: Project }) {
  const { data, error } = useViews<{ cq: ClusterQuota[] }>({ cq: ['cluster_quota', { topic_id: topic.id }] }, topic.id);
  if (!data) return <Loading error={error} />;
  if (data.cq.length === 0) return null;
  const rows = [...data.cq].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const sum = (k: HourKey) => rows.reduce((tv, r) => tv + num(r[k]), 0);
  return (
    <section className="card" id="sec-gpu">
      <h3>{t('GPU 卡时')} <span className="h3sub">{rows.length} {t('个研究单元')}</span></h3>
      <p className="hint">{t('各研究单元用名义币换得的 GPU 卡时和集群报回的用量，合计即本课题的汇总。剩余不含已过期的；已登记指名单内已核对集群用户名的人数。')}</p>
      <div className="scroll"><table>
        <thead><tr><th>{t('研究单元')}</th><th>QOS</th><th className="r">{t('换得')}</th><th className="r">{t('已用')}</th><th className="r">{t('剩余')}</th><th className="r">{t('已过期')}</th><th className="r">{t('已登记')}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.project_id}><td><a href={unitHref(r.project_id)}>{r.project_name}</a><span className="sub2">{r.project_code}</span></td><td className="code">{r.qos}</td>
          <td className="r">{coin(r.granted_hours)}</td><td className="r">{coin(r.used_hours)}</td><td className="r">{coin(r.left_hours)}</td><td className="r">{coin(r.expired_hours)}</td>
          <td className="r">{list(r.cluster_users).length} / {r.members.length}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{coin(sum('granted_hours'))}</td><td className="r">{coin(sum('used_hours'))}</td><td className="r">{coin(sum('left_hours'))}</td><td className="r">{coin(sum('expired_hours'))}</td><td /></tr></tfoot>
      </table></div>
    </section>
  );
}

// 公布本季度价目（兑换总额和比例、实际币换卡时）：12-16 起只在年度预算第 07 步办（native/finance/Budget.tsx 的主操作「公布第 N 季价目」），代币页只显示
export function coinQuarterAct(cur: CoinQuarter | undefined): Act {
  const nf = (name: string, label: string, v?: string): Field => ({ name, label, type: 'number', value: v ?? '' });
  return { title: cur ? t('修改本季度的兑换总额和比例') : t('公布本季度的兑换总额和比例'), label: t('公布'),
    hint: t('总额是本季度全中心可换 API 额度（按 key 所在资源的汇率折算，从现有库存出），也是课题预算本季度可兑换名义币的上限，换满、兑满即止。课题兑进来的预算作为购买下一季度 API 的预算，兑不满的部分由谢倩倩老师从自己项目的预算补足；学校执行后能报销多少，决定下一期的总额。本季度已有兑换的，比例不能再改，总额只能追加。卡时标价随之更新'),
    fields: [nf('total', t('本季度全中心可兑换总额（元）'), cur?.total), nf('rate', t('1 元预算兑多少名义币'), cur?.rate ?? '1'), nf('api_rate', t('1 币兑多少元 API 额度'), cur?.api_rate ?? '1'), nf('gpu_price', t('1 卡时多少实际币'), cur?.gpu_price ?? '1'), { ...nf('gpu_hours', t('本季度集群可供 GPU 卡时（用于通胀监控，可不填）'), cur?.gpu_hours ?? ''), required: false },
      { name: 'note', label: t('说明（选填）'), required: false, value: cur?.note ?? '' }],
    run: (v) => rpc('publish_coin_quarter', { total: v.total, rate: v.rate, api_rate: v.api_rate, gpu_price: v.gpu_price, gpu_hours: v.gpu_hours || null, note: v.note || null }) };
}
