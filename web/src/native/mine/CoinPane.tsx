// 我的 › 币（12-23 铺开）：名义币、实际币、份额与投入、记录、做任务换币。原来是首页弹出的代币面板，数据、规则和接口调用不变。
import { useEffect, useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type Project, type ProjectTag } from '../../api';
import { day, num, today } from '../../ui';
import { t } from '../../i18n';
import { centerQ, hoursValid, type UnitPool, type UnitShare } from '../../token';
import { unitHref } from '../../unitBasics';
import { Main } from '../dir';
import { n1 } from '../home/parts';
import { Loading, notify } from '../kit';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, PaneHead, SectionHead, Stats } from '../split';
import { DataTable } from '../table';

interface CoinMineFull { balance: string; expiring: string; next_expiry: string | null; price: string | null; rate: string | null; nominal?: string; real?: string; real_frozen?: string }
interface TaskRule { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }
interface TaskAward { id: string; user_id: string; code: string; label?: string; amount: string; q_start: string; note?: string | null; created_at?: string; capped?: string | null }
interface CoinRow { id: string; kind: 'salary' | 'mint' | 'invest' | 'expire' | 'adjust' | 'task'; amount: string; project_name: string | null; note: string | null; created_at: string }
const KIND: Record<CoinRow['kind'], string> = { salary: t('按期发放'), mint: t('成果铸造（实际币）'), invest: t('投给研究单元'), expire: t('到期作废'), adjust: t('调整'), task: t('做任务') };
const bj = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);

export function CoinPane({ me, lead }: { me: Me; lead: (node: ReactNode) => void }) {
  const { data, error, reload } = useViews<{ coin: CoinMineFull[]; ledger: CoinRow[]; shares: UnitShare[]; pools: UnitPool[]; projects: Project[]; tags: ProjectTag[]; tp: { key: string; value: unknown }[]; rules: TaskRule[]; awards: TaskAward[] }>({
    coin: ['coin_mine'], ledger: ['coin_ledger'], shares: ['unit_share'], pools: ['unit_pool'], projects: ['project'], tags: ['project_tag'], tp: ['token_param'], rules: ['coin_task_rule'], awards: ['coin_task_award', { user_id: me.id }] }, 'home-token');
  const [act, setAct] = useState<ListAct | null>(null);
  const [all, setAll] = useState(false);
  const has = num(data?.coin[0]?.balance) > 0;
  const invest = () => { const waiting = new Set(data!.tags.filter((x) => x.proposed).map((x) => x.id)); setAct({ title: t('投给研究单元'), submitLabel: t('投入'),
    hint: t('名义币和实际币都只能投给研究单元换资源，投入后都成为研究单元的名义币，当季作废，由负责人换 GPU 卡时或 API 额度。先扣快过期的名义币，再扣实际币。投给哪个研究单元不限。'),
    fields: [{ name: 'project', label: t('研究单元'), options: data!.projects.filter((x) => x.layer === 'paper' && x.active && !waiting.has(x.id)).sort((a, b) => Number(b.member || b.owner_id === me.id) - Number(a.member || a.owner_id === me.id) || a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.member || x.owner_id === me.id ? t('（本人所在）') : ''}`]) },
      { name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明'), required: false }],
    run: (v) => rpc('invest_coins', { project: v.project, amount: v.amount, note: v.note || null }).then(() => notify.ok(t('已投入 {0} 币', { 0: v.amount }))) }); };
  useEffect(() => { lead(has ? <Main onClick={invest}>{t('投给研究单元')}</Main> : null); return () => lead(null); }, [has, data]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} rows={4} />;
  const coin = data.coin[0], q = centerQ(), rate = coin?.rate != null ? num(coin.rate) : null, price = coin?.price != null ? num(coin.price) : null;
  const shares = data.shares.filter((s) => s.user_id === me.id), inPool = shares.reduce((x, s) => x + num(s.coins), 0);
  const mine = data.awards.filter((a) => a.user_id === me.id && a.q_start.slice(0, 10) === q), got = mine.reduce((s, a) => s + num(a.amount), 0), cap = num(data.rules[0]?.quarter_total_cap ?? 3000);
  const rules = data.rules.filter((r) => !r.code.startsWith('course_') && r.code !== 'duty_vote').sort((a, b) => a.sort - b.sort);
  // 今天已得：今天（北京时间）做任务得的名义币，同一件事做了几次的并成一行
  const todayGot: { label: string; n: number; sum: number }[] = [];
  for (const a of data.awards.filter((x) => x.user_id === me.id && x.created_at && bj(x.created_at) === today()).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))) {
    const label = (a.note && a.note !== a.label ? a.note : a.label ?? '').replace(/\s+\d{2}-\d{2}$/, ''), g = todayGot.find((y) => y.label === label);
    if (g) { g.n++; g.sum += num(a.amount); } else todayGot.push({ label, n: 1, sum: num(a.amount) });
  }
  const unit = (s: UnitShare) => data.projects.find((x) => x.id === s.project_id)?.name ?? t('研究单元'), open = (s: UnitShare) => (data.pools.find((x) => x.project_id === s.project_id)?.level ?? 0) >= 1, lock = (s: UnitShare) => (open(s) ? t('已解锁') : t('锁定中'));
  const pct = (s: UnitShare) => `${Math.round(num(s.share) * 100)}%`, sign = (v: string | number) => `${num(v) > 0 ? '+' : ''}${n1(v)}`;
  const each = (r: TaskRule) => (r.streak ? Object.entries(r.streak).map(([k, v]) => `${k}${r.unit === 'workday' ? t(' 天') : t(' 期')} +${v}`).join(t('，')) : `+${n1(r.amount)}`), times = (r: TaskRule) => (r.quarter_cap ? t('每季度 {quarter_cap} 次', { quarter_cap: r.quarter_cap }) : '—');
  const ledger = [...data.ledger].sort((a, b) => b.created_at.localeCompare(a.created_at)), what = (l: CoinRow) => [l.kind === 'task' && l.note ? l.note : l.project_name, l.kind !== 'task' && l.note].filter(Boolean).join(' · ');
  const capped = mine.filter((a) => a.capped).slice(-3);
  return <div>
    <PaneHead title={t('币')} sub={num(coin?.real_frozen) > 0 ? t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) }) : undefined} />
    <Stats items={[{ label: t('名义币'), value: n1(coin?.nominal), sub: coin?.next_expiry ? t('{0} 作废', { 0: day(coin.next_expiry) }) : t('季末作废') }, { label: t('实际币'), value: <span className="text-gold">{n1(coin?.real)}</span>, sub: t('不过期') },
      { label: t('卡时标价'), value: price ? n1(price) : '—', sub: t('每卡时 · 换得后 {0}内有效', { 0: hoursValid(data.tp) }) }]} />
    {todayGot.length > 0 && <><SectionHead note={t('{0} 项 · +{1}', { 0: todayGot.reduce((x, g) => x + g.n, 0), 1: n1(todayGot.reduce((x, g) => x + g.sum, 0)) })}>{t('今天已得')}</SectionHead>
      <DataTable label={t('今天已得')} rows={todayGot} id={(g) => g.label} cols={[{ key: 'l', label: t('事项'), main: true, cell: (g) => g.label, sort: (g) => g.label }, { key: 'n', label: t('次数'), right: true, cell: (g) => g.n, sort: (g) => g.n }, { key: 's', label: t('名义币'), right: true, cell: (g) => sign(g.sum), sort: (g) => g.sum }]}
        phone={(g) => ({ title: g.label, value: `${g.n > 1 ? `×${g.n} ` : ''}${sign(g.sum)}` })} /></>}
    <SectionHead note={rate != null ? t('铸造率 {0}', { 0: rate }) : t('铸造率未挂牌')}>{t('份额与投入')}</SectionHead>
    {shares.length === 0 ? <Blank action={has ? <Btn onClick={invest}>{t('投给研究单元')}</Btn> : <Btn href="#/tasks">{t('去做任务')}</Btn>}>{t('还没有投过。投给研究单元的币记池子份额，成果解锁后按份额铸造实际币。')}</Blank> : <>
      <DataTable label={t('份额与投入')} rows={shares} id={(s) => s.project_id} href={(s) => unitHref(s.project_id)} initial={['c', 'desc']} cols={[{ key: 'u', label: t('研究单元'), main: true, cell: unit, sort: unit }, { key: 'l', label: t('池子'), cell: lock, sort: lock },
        { key: 'c', label: t('投入'), right: true, cell: (s) => n1(s.coins), sort: (s) => num(s.coins) }, { key: 'p', label: t('占比'), right: true, cell: pct, sort: (s) => num(s.share) }]} phone={(s) => ({ title: unit(s), sub: lock(s), value: `${n1(s.coins)} · ${pct(s)}` })} />
      <div className="mt-3"><Stats items={[{ label: t('累计投入'), value: n1(inPool) }, { label: t('解锁后期望铸造'), value: rate != null ? n1(inPool * rate) : '—' }, { label: t('可换卡时'), value: rate != null && price ? n1(inPool * rate / price) : '—' }]} /></div></>}
    {ledger.length > 0 && <><SectionHead actions={ledger.length > 12 && <Btn onClick={() => setAll(!all)}>{all ? t('只看最近 12 笔') : t('看全部 {0} 笔', { 0: ledger.length })}</Btn>}>{t('记录')}</SectionHead>
      <DataTable label={t('记录')} rows={all ? ledger : ledger.slice(0, 12)} id={(l) => l.id} initial={['at', 'desc']} cols={[{ key: 'k', label: t('类别'), cell: (l) => KIND[l.kind], sort: (l) => KIND[l.kind] }, { key: 'w', label: t('事项'), main: true, cell: (l) => what(l) || '—', sort: what },
        { key: 'a', label: t('数量'), right: true, cell: (l) => sign(l.amount), sort: (l) => num(l.amount) }, { key: 'at', label: t('日期'), right: true, cell: (l) => bj(l.created_at), sort: (l) => l.created_at }]} phone={(l) => ({ title: what(l) || KIND[l.kind], sub: `${KIND[l.kind]} · ${bj(l.created_at)}`, value: sign(l.amount) })} /></>}
    {rules.length > 0 && <><SectionHead note={t('本季度已得 {0} / 上限 {1}', { 0: n1(got), 1: n1(cap) })} actions={<Btn href="#/token">{t('代币规则')}</Btn>}>{t('做任务换币')}</SectionHead>
      <DataTable label={t('做任务换币')} rows={rules} id={(r) => r.code} cols={[{ key: 'l', label: t('事项'), main: true, cell: (r) => r.label, sort: (r) => r.sort }, { key: 't', label: t('上限'), cell: times, sort: (r) => r.quarter_cap }, { key: 'a', label: t('每次'), right: true, cell: each, sort: (r) => num(r.amount) }]}
        phone={(r) => ({ title: r.label, sub: r.quarter_cap ? times(r) : undefined, value: each(r) })} />
      {capped.map((a) => <p key={a.id} className="mt-1.5 px-1 text-small text-muted-foreground">{a.capped}</p>)}</>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}
