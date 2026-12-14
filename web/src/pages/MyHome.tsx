import { useViews, type Me, type MyTodo, type PettyCash, type Req, type ResourceRequest } from '../api';
import { Badge, Empty, Flow, Loading, day, money, num, reqBadge, today } from '../ui';
import { SignIn } from '../live';
import { t, LOCALE } from '../i18n';
import { unitHref } from '../unitBasics';

// 个人首页（0617，中心负责人 2026-12-14 定）：两部分——待办、结算。
//   待办：统一待办（api.my_todo，各 todo_src_* 视图；主线任务、面谈也从这里来），另留签到一栏。
//   结算：代币（本期名义币按研究单元分列、实际币余额和可换的 GPU 卡时）、报销与支出（本人的申请走到哪一步）。不含工资（工资只在工资页凭证件读）。
// 只取这几张视图；筛选、分组、排序、格式都在页面里做（前端能做的前端做）。原来的个人卡片（当日三项、属性、嘉许、份额等）在「我的 › 卡片」（#/me）。
// 财务岗、人事岗的汇总页照旧在财务、人事两组的纵览页
interface CoinMine { balance: string; price: string | null; rate: string | null; nominal?: string; real?: string; real_frozen?: string; next_expiry: string | null }
interface Award { id: string; user_id: string; code: string; label: string; amount: string; note: string | null; created_at: string; project_id?: string | null; project_name?: string | null }
const OPEN = ['pending', 'committed', 'at_school', 'returned'];
const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
// 期次两周一期，自 2026-11-23 起（与库里 token_period 同）
export const periodStart = (d: string) => { const k = Math.floor((Date.parse(`${d}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)); return new Date(Date.parse('2026-11-23T00:00:00Z') + k * 14 * 864e5).toISOString().slice(0, 10); };
const bjDay = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);

export function MyHome({ me, canUse = true }: { me: Me; canUse?: boolean }) {
  const { data, error, reload } = useViews<{ todos: MyTodo[]; reqs: Req[]; petty: PettyCash[]; res: ResourceRequest[]; coin: CoinMine[]; awards: Award[] }>({
    todos: ['my_todo'], reqs: ['request_live'], petty: ['petty_cash'], res: ['resource_request'], coin: ['coin_mine'], awards: ['coin_task_award', { user_id: me.id }] }, 'my-home');
  if (!data) return <Loading error={error} />;
  const per = periodStart(today());
  // 待办：同一类超过 3 条的并成一行（双周表各单元分列）
  const byKind = new Map<string, MyTodo[]>();
  for (const x of data.todos) byKind.set(x.kind, [...(byKind.get(x.kind) ?? []), x]);
  const todo: { tone: string; tag: string; text: string; go: string; href: string; due: string | null }[] = [];
  for (const xs of byKind.values()) {
    if (xs.length > 3 && !/\/biweekly$/.test(xs[0].link) && !xs[0].link.startsWith('#/card/')) todo.push({ tone: xs[0].tone, tag: xs[0].tag, go: xs[0].go, href: xs[0].link, due: xs[0].due, text: t('{n} 项：{0} 等', { n: xs.length, 0: xs.slice(0, 2).map((x) => x.title).join(t('；')) }) });
    else for (const x of xs) todo.push({ tone: x.tone, tag: x.tag, go: x.go, href: x.link, due: x.due, text: x.title });
  }
  // 结算 · 代币
  const coin = data.coin[0];
  const price = coin?.price != null ? num(coin.price) : 0;
  const mineAw = data.awards.filter((a) => a.user_id === me.id && num(a.amount) > 0 && bjDay(a.created_at) >= per);
  const byUnit = new Map<string, { id: string | null; name: string; sum: number; items: Award[] }>();
  for (const a of mineAw) {
    const k = a.project_id ?? '';
    const g = byUnit.get(k) ?? { id: a.project_id ?? null, name: a.project_name ?? t('不归研究单元（签到、质疑、点评、主线任务等）'), sum: 0, items: [] };
    g.sum += num(a.amount); g.items.push(a); byUnit.set(k, g);
  }
  const groups = [...byUnit.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || b.sum - a.sum);
  const perSum = mineAw.reduce((s, a) => s + num(a.amount), 0);
  // 结算 · 报销与支出
  const reqs = data.reqs.filter((r) => r.requested_by === me.id && OPEN.includes(r.status)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const petty = data.petty.filter((r) => r.requested_by === me.id && (r.status === 'pending' || r.status === 'approved'));
  const res = data.res.filter((r) => r.requested_by === me.id && ['pending', 'reviewed', 'approved'].includes(r.status));

  return <div className="wb my-home">
    <section className="wb-sec">
      <div className="wb-sh"><span className="no">01</span><h2>{t('待办')}</h2><span className="path">{t('只列轮到本人办的事项 · 时间均为北京时间 · {n} 项', { n: data.todos.length })}</span></div>
      {todo.length === 0 ? <Empty>{t('暂无待办事项。')}</Empty> : <div className="scroll"><table className="wb-table">
        <thead><tr><th>{t('类型')}</th><th>{t('事项')}</th><th>{t('截止')}</th><th /></tr></thead>
        <tbody>{todo.map((x, i) => <tr key={i}><td><Badge tone={x.tone}>{x.tag}</Badge></td><td className="wrap"><a className="wb-row" href={x.href}>{x.text}</a></td><td>{x.due ? day(x.due).slice(5) : '—'}</td><td className="r"><a className="wb-op" href={x.href}>{x.go}</a></td></tr>)}</tbody>
      </table></div>}
      <div className="card" style={{ marginTop: 12 }}><div className="ir-mono"><span>{t('签到、自建会议')}</span></div><SignIn onDone={reload} /></div>
    </section>

    <section className="wb-sec">
      <div className="wb-sh"><span className="no">02</span><h2>{t('结算')}</h2><span className="path">{t('代币 · 报销与支出')}</span></div>
      <div className="wb-facts">
        <span>{t('本期（{0} 起）名义币', { 0: per.slice(5) })}<b>{n1(perSum)}</b></span>
        <span>{t('名义币余额')}<b>{n1(coin?.nominal)}</b></span>
        <span>{t('实际币余额')}<b>{n1(coin?.real)}</b></span>
        <span>{t('可换 GPU 卡时')}<b>{price > 0 ? n1(num(coin?.real) / price) : '—'}</b></span>
        {coin?.next_expiry && <span>{t('名义币最近到期')}<b>{day(coin.next_expiry)}</b></span>}
      </div>
      {num(coin?.real_frozen) > 0 && <p className="hint">{t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) })}</p>}
      <h3>{t('本期名义币 · 按研究单元')}</h3>
      {groups.length === 0 ? <Empty>{t('本期还没有得到名义币。')}</Empty> : <div className="scroll"><table className="wb-table">
        <thead><tr><th>{t('研究单元')}</th><th>{t('来源')}</th><th className="r">{t('名义币')}</th></tr></thead>
        <tbody>{groups.map((g) => <tr key={g.id ?? '-'}><td>{g.id ? <a href={unitHref(g.id)}>{g.name}</a> : g.name}</td>
          <td className="wrap">{[...new Map(g.items.map((a) => [a.label, g.items.filter((b) => b.label === a.label).length])).entries()].map(([l, c]) => c > 1 ? `${l} ×${c}` : l).join(t('；'))}</td>
          <td className="r">{n1(g.sum)}</td></tr>)}</tbody></table></div>}
      <p className="hint">{t('实际币按当季卡时标价{0}折算可换的 GPU 卡时，在研究单元「资源与代币」里兑换。名义币当季有效，季末作废。全部流水和投入研究单元在', { 0: price > 0 ? t('（{0} / 卡时）', { 0: n1(price) }) : '' })} <a href="#/me">{t('我的 › 卡片')}</a>{t('。')}</p>

      <h3>{t('报销与支出')}</h3>
      {reqs.length + petty.length + res.length === 0 ? <Empty>{t('暂无在办的支出申请、备用金和资源申领。')} <a href="#/requests/posted">{t('查看已入账申请')}</a></Empty> : <div className="scroll"><table className="wb-table">
        <thead><tr><th>{t('事项')}</th><th>{t('所属')}</th><th className="r">{t('金额')}</th><th>{t('走到哪一步')}</th><th /></tr></thead>
        <tbody>
          {reqs.map((r) => <tr key={r.id}><td className="wrap">{r.title}<span className="sub2">{[r.code, t('预计 {0} 入账', { 0: day(r.eta_date) })].filter(Boolean).join(' · ')}</span></td>
            <td>{r.project_name ?? '—'}</td><td className="r">{money(r.amount)}</td><td><Badge tone={reqBadge(r)[1]}>{reqBadge(r)[0]}</Badge> <Flow status={r.status} /></td><td className="r"><a className="wb-op" href={`#/req/${r.id}`}>{t('查看')}</a></td></tr>)}
          {petty.map((r) => <tr key={r.id}><td className="wrap">{t('备用金：')}{r.purpose}</td><td>{r.project_name ?? '—'}</td><td className="r">{money(r.amount)}</td><td><Badge tone={r.status === 'pending' ? 'warn' : 'pri'}>{r.status === 'pending' ? t('待审批') : t('待核销')}</Badge></td><td className="r"><a className="wb-op" href={`#/petty/${r.id}`}>{t('查看')}</a></td></tr>)}
          {res.map((r) => <tr key={r.id}><td className="wrap">{t('资源申领：')}{r.resource_name ?? t('资源')}{t('，')}{r.purpose}</td><td>{r.project_name ?? '—'}</td><td className="r">{r.amount}{r.unit ?? ''}</td><td><Badge tone="warn">{r.status === 'pending' ? t('待批示') : r.status === 'reviewed' ? t('待批准') : t('待分发')}</Badge></td><td className="r"><a className="wb-op" href="#/resource">{t('查看')}</a></td></tr>)}
        </tbody></table></div>}
      {canUse ? <div className="ir-acts"><a className="btn sm" href="#/requests/new">{t('提交支出申请')}</a><a className="btn sm ghost" href="#/requests/petty">{t('申请备用金')}</a><a className="btn sm ghost" href="#/resource">{t('申领资源')}</a></div>
        : <p className="hint">{t('本人尚不在已立项的课题或研究单元中，暂不能提交支出申请、申领资源和申请备用金。可请研究单元负责人将本人加入名单。')}</p>}
      <p className="hint">{t('结算不含工资：本人的工资条在「我的 › 工资」凭证件查看。')}</p>
    </section>
  </div>;
}
