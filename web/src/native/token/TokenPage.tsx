// 财务 › 代币（原生 shadcn 版，/token）：发行、兑换、通胀监控，做任务换币，集群算力，预算兑换名义币，代币参数。
// 视图、rpc（publish_coin_quarter、set_token_param）、计算与文字同 token.tsx 的 TokenSystem、ClusterCard、CoinQuarterCard、TokenParams
import { useState, type ReactNode } from 'react';
import { list, rpc, useViews, type BudgetCoinExchange, type ClusterNode, type CoinFlow, type CoinNow, type CoinQuarter, type Me } from '../../api';
import { can, day, money, num } from '../../ui';
import { t, tn, LOCALE } from '../../i18n';
import { qLabel, type TokenParam } from '../../token';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, Loading, Money, PageHeader, Stat, type Field } from '../kit';
import { ActHost, Note, Section, type Act } from '../requests/shared';

const RK: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const pc = (v: number) => `${(v * 100).toFixed(0)}%`;
const R = 'text-right tabular-nums';
const sub = 'text-xs text-muted-foreground';

// 宽表：窄屏横向滑动（13 列的流水表没有合适的卡片形态）
const Wide = ({ children }: { children: ReactNode }) => <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">{children}</div>;

// 一张「键 · 值」表（窄屏上下排）
function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="divide-y rounded-lg border text-sm">
      {rows.map(([k, v], i) => <div key={i} className="grid gap-1 px-3.5 py-2.5 md:grid-cols-[9rem_minmax(0,1fr)] md:gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0">{v}</dd></div>)}
    </dl>
  );
}

export function NativeToken({ me }: { me: Me }) {
  const { data, error } = useViews<{ flow: CoinFlow[]; now: CoinNow[]; qs: CoinQuarter[]; trules: { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }[]; tawards: { user_id: string; code: string; amount: string; q_start: string }[] }>({ flow: ['coin_flow'], now: ['coin_now'], qs: ['coin_quarter'], trules: ['coin_task_rule'], tawards: ['coin_task_award'] });
  const head = <PageHeader title={t('代币')} description={t('名义币和实际币的发行、兑换和流通。名义币当季作废：做任务、按期发放、回应质疑、课题预算兑换得的，以及研究单元账上的；实际币不过期：成果按池子份额铸造，以后可开放兑换绩效。出：研究单元换 GPU 卡时、换 API 额度、到期作废。投给研究单元只是从个人账转到单元账，总量不变。')} />;
  if (!data) return <>{head}<Loading error={error} /></>;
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
  const warn: string[] = [];
  if (cover != null && cover < 1) warn.push(t('流通的代币（{0}）多于本季度可兑的资源（折合 {1}），覆盖率 {2}：币多于货，有通胀压力。可以下季度提高标价、减少按期发放，或缩短有效期。', { 0: out.toFixed(0), 1: (supply(cur) ?? 0).toFixed(0), 2: pc(cover) }));
  if (!cur) warn.push(t('本季度还没有公布兑换总额和比例，覆盖率无从计算。'));
  else if (cur.gpu_hours == null) warn.push(t('本季度没有填集群可供卡时，覆盖率只算了 API，偏低。'));
  if (growth != null && growth > 0.25) warn.push(t('流通量比上季度增长 {0}，发得多、用得少。', { 0: pc(growth) }));
  if (fc && issued(fc) > 0 && burned(fc) / issued(fc) < 0.3) warn.push(t('本季度新发 {0}，用掉和过期合计 {1}，不到三成，币在积压。', { 0: issued(fc).toFixed(0), 1: burned(fc).toFixed(0) }));

  // 做任务换币：本季度按规则汇总
  const q = cur?.q_start.slice(0, 10); const aw = data.tawards.filter((a) => a.q_start.slice(0, 10) === q);
  const by = new Map<string, { n: number; s: number }>(); for (const a of aw) { const o = by.get(a.code) ?? { n: 0, s: 0 }; o.n += num(a.amount) > 0 ? 1 : 0; o.s += num(a.amount); by.set(a.code, o); }
  const people = new Set(aw.filter((a) => num(a.amount) > 0).map((a) => a.user_id)).size, total = aw.reduce((tv, a) => tv + num(a.amount), 0);
  const rules = [...data.trules].sort((a, b) => a.sort - b.sort);

  return (
    <div className="pb-6">
      {head}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <Stat k={t('流通量')} v={out.toFixed(0)} f={n ? t('个人 {0} · 研究单元 {1}', { 0: num(n.out_person).toFixed(0), 1: num(n.out_unit).toFixed(0) }) : ''} />
        <Stat k={t('本季度新发')} v={fc ? issued(fc).toFixed(0) : '0'} f={fc ? t('做任务 {0} · 发放 {1} · 铸造 {2} · 预算兑换 {3}', { 0: num(fc.issued_task).toFixed(0), 1: num(fc.issued_salary).toFixed(0), 2: num(fc.issued_mint).toFixed(0), 3: num(fc.issued_budget).toFixed(0) }) : ''} />
        <Stat k={t('本季度用掉')} v={fc ? burned(fc).toFixed(0) : '0'} f={fc ? t('换卡时 {0} · 换 API {1} · 过期 {2}', { 0: num(fc.spent_compute).toFixed(0), 1: num(fc.spent_api).toFixed(0), 2: num(fc.expired).toFixed(0) }) : ''} />
        <Stat k={t('可兑资源覆盖率')} v={cover != null ? pc(cover) : '—'} f={t('本季度可兑资源折合币数 ÷ 流通量')} className={cover != null && cover < 1 ? 'border-warn/40' : undefined} />
        <Stat k={t('季末前作废')} v={n ? num(n.expiring_90d).toFixed(0) : '0'} f={n ? t('持币 {holders} 人 · {unit_holders} 个研究单元', { holders: n.holders, unit_holders: n.unit_holders }) : ''} className="col-span-2 lg:col-span-1" />
      </div>

      <Section title={t('通胀监控')} sub={t('按季度')}>
        <div className="space-y-2">{warn.length > 0 ? warn.map((w, i) => <Note key={i} tone="warn">{w}</Note>) : <Note>{t('流通量在可兑资源之内，发行和消耗大致平衡。')}</Note>}</div>
        {flow.length === 0 ? <Empty>{t('还没有代币的流水。')}</Empty> : <Wide><Table>
          <TableHeader><TableRow><TableHead>{t('季度')}</TableHead><TableHead className={R}>{t('做任务')}</TableHead><TableHead className={R}>{t('按期发放')}</TableHead><TableHead className={R}>{t('铸造')}</TableHead><TableHead className={R}>{t('预算兑换')}</TableHead><TableHead className={R}>{t('换卡时')}</TableHead><TableHead className={R}>{t('换 API')}</TableHead><TableHead className={R}>{t('过期')}</TableHead><TableHead className={R}>{t('期末流通')}</TableHead><TableHead className={R}>{t('环比')}</TableHead><TableHead className={R}>{t('可兑资源')}</TableHead><TableHead className={R}>{t('覆盖率')}</TableHead><TableHead>{t('比例（预算·API·卡时）')}</TableHead></TableRow></TableHeader>
          <TableBody>{flow.map((f, i) => { const qq = qOf(f.q_start), s = supply(qq), o = endOut(f), p = flow[i + 1]; return (
            <TableRow key={f.q_start}><TableCell className="min-w-56 whitespace-normal">{qLabel(f.q_start)}</TableCell><TableCell className={R}>{num(f.issued_task).toFixed(0)}</TableCell><TableCell className={R}>{num(f.issued_salary).toFixed(0)}</TableCell><TableCell className={R}>{num(f.issued_mint).toFixed(0)}</TableCell><TableCell className={R}>{num(f.issued_budget).toFixed(0)}</TableCell>
              <TableCell className={R}>{num(f.spent_compute).toFixed(0)}</TableCell><TableCell className={R}>{num(f.spent_api).toFixed(0)}</TableCell><TableCell className={R}>{num(f.expired).toFixed(0)}</TableCell><TableCell className={cn(R, 'font-medium')}>{o.toFixed(0)}</TableCell>
              <TableCell className={R}>{p && endOut(p) > 0 ? pc(o / endOut(p) - 1) : '—'}</TableCell><TableCell className={R}>{s != null ? s.toFixed(0) : '—'}</TableCell>
              <TableCell className={cn(R, s != null && o > 0 && s / o < 1 && 'text-bad')}>{s != null && o > 0 ? pc(s / o) : '—'}</TableCell>
              <TableCell>{qq ? `${num(qq.rate)} · ${num(qq.api_rate)} · ${num(qq.gpu_price)}` : t('未公布')}</TableCell></TableRow>); })}</TableBody>
        </Table></Wide>}
      </Section>

      <Section title={t('做任务换币')} sub={<>{tn('本季度已发 {0}，{people} 人；每人每季度合计最多', { 0: total.toFixed(0), people })} {num(rules[0]?.quarter_total_cap ?? 3000).toFixed(0)}</>}
        hint={t('按在正则上的操作自动发名义币到个人，当季有效、季末作废；只算上线之后的操作，同一件事只发一次。投给研究单元的币记池子份额，成果解锁后按份额铸造实际币。')}>
        <div className="hidden md:block"><Table>
          <TableHeader><TableRow><TableHead>{t('行为')}</TableHead><TableHead className={R}>{t('每次')}</TableHead><TableHead>{t('上限')}</TableHead><TableHead className={R}>{t('本季度次数')}</TableHead><TableHead className={R}>{t('本季度发出')}</TableHead></TableRow></TableHeader>
          <TableBody>{rules.map((r) => { const b = by.get(r.code); return <TableRow key={r.code}><TableCell className="whitespace-normal">{r.label}</TableCell>
            <TableCell className={R}>{perTime(r)}</TableCell>
            <TableCell>{r.quarter_cap ? t('每季度 {quarter_cap} 次', { quarter_cap: r.quarter_cap }) : '—'}</TableCell><TableCell className={R}>{b?.n ?? 0}</TableCell><TableCell className={R}>{(b?.s ?? 0).toFixed(0)}</TableCell></TableRow>; })}</TableBody>
        </Table></div>
        <ul className="divide-y rounded-lg border md:hidden">{rules.map((r) => { const b = by.get(r.code); return (
          <li key={r.code} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm">
            <div className="min-w-0">{r.label}<div className={sub}>{t('每次')} {perTime(r)}{r.quarter_cap ? ` · ${t('每季度 {quarter_cap} 次', { quarter_cap: r.quarter_cap })}` : ''}</div></div>
            <div className="shrink-0 text-right tabular-nums"><b>{(b?.s ?? 0).toFixed(0)}</b><div className={sub}>{b?.n ?? 0} {t('次')}</div></div>
          </li>); })}</ul>
      </Section>
      <ClusterSection />
      <CoinQuarterSection me={me} />
      <TokenParamsSection me={me} />
    </div>
  );
}
const perTime = (r: { amount: string; streak: Record<string, number> | null; unit: string | null }) =>
  r.streak ? Object.entries(r.streak).map(([k, v]) => `${k}${r.unit === 'workday' ? t('天') : t('期')} +${v}`).join(t('，')) : num(r.amount).toFixed(0);

// ---------- 集群算力 ----------
function ClusterSection() {
  const { data, error } = useViews<{ nodes: ClusterNode[] }>({ nodes: ['cluster_node'] });
  if (!data) return <Loading error={error} rows={2} />;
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
    <Section title={t('集群算力')} sub={last ? t('集群一侧每天上报 · 更新于 {0}', { 0: at(last) }) : t('集群一侧尚未上报')}
      hint={t('集群的节点、卡型和卡数由集群一侧每天整份上报，作为卡时标价和本季度可供卡时的依据。可用指节点状态正常（不含宕机、下线维护的），不代表空闲。')}>
      {nodes.length === 0 ? <Empty>{t('集群一侧尚未上报节点清单。')}</Empty> : <>
        {stale && <Note tone="warn">{t('超过两天没有更新，下面的数可能已过时。')}</Note>}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Stat k={t('节点')} v={String(nodes.length)} f={t('可用 {length} 个', { length: up.length })} />
          <Stat k={t('GPU 总卡数')} v={String(total)} />
          <Stat k={t('可用卡数')} v={String(usable)} f={total > 0 ? t('占 {0}%', { 0: Math.round(usable / total * 100) }) : ''} className={usable < total ? 'border-warn/40' : undefined} />
          <Stat k={t('每天可供卡时')} v={String(usable * 24)} f={t('可用卡数 × 24')} />
        </div>
        <Wide><Table>
          <TableHeader><TableRow><TableHead>{t('卡型')}</TableHead><TableHead>{t('分区')}</TableHead><TableHead className={R}>{t('节点')}</TableHead><TableHead className={R}>{t('卡数')}</TableHead><TableHead className={R}>{t('可用卡数')}</TableHead></TableRow></TableHeader>
          <TableBody>{[...groups.values()].map((g) => <TableRow key={`${g.model}|${g.part}`}><TableCell>{g.model}</TableCell><TableCell>{g.part}</TableCell><TableCell className={R}>{g.nodes}</TableCell><TableCell className={R}>{g.gpus}</TableCell><TableCell className={R}>{g.usable}</TableCell></TableRow>)}</TableBody>
        </Table></Wide>
        {down.length > 0 && <p className={sub}>{t('不可用：')}{down.map((x) => t('{name}（{state}）', { name: x.name, state: x.state })).join(t('、'))}</p>}
      </>}
    </Section>
  );
}

// ---------- 预算兑换名义币（财务岗公布本季度总额和比例） ----------
function CoinQuarterSection({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ qs: CoinQuarter[]; xs: BudgetCoinExchange[] }>({ qs: ['coin_quarter'], xs: ['budget_coin_exchange'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} rows={2} />;
  const fin = can(me, 'budget.issue');
  const cur = data.qs.find((q) => q.current);
  const xs = cur ? data.xs.filter((x) => x.q_start === cur.q_start).sort((a, b) => b.at.localeCompare(a.at)) : [];
  const nf = (name: string, label: string, v?: string): Field => ({ name, label, type: 'number', value: v ?? '' });
  const pub: Act = { title: cur ? t('修改本季度的兑换总额和比例') : t('公布本季度的兑换总额和比例'), label: t('公布'),
    hint: t('总额是本季度全中心可换 API 额度（按 key 所在资源的汇率折算，从现有库存出），也是课题预算本季度可兑换名义币的上限，换满、兑满即止。课题兑进来的预算作为购买下一季度 API 的预算，兑不满的部分由谢倩倩老师从自己项目的预算补足；学校执行后能报销多少，决定下一期的总额。本季度已有兑换的，比例不能再改，总额只能追加。卡时标价随之更新'),
    fields: [nf('total', t('本季度全中心可兑换总额（元）'), cur?.total), nf('rate', t('1 元预算兑多少名义币'), cur?.rate ?? '1'), nf('api_rate', t('1 币兑多少元 API 额度'), cur?.api_rate ?? '1'), nf('gpu_price', t('1 卡时多少实际币'), cur?.gpu_price ?? '1'), { ...nf('gpu_hours', t('本季度集群可供 GPU 卡时（用于通胀监控，可不填）'), cur?.gpu_hours ?? ''), required: false },
      { name: 'note', label: t('说明（选填）'), required: false, value: cur?.note ?? '' }],
    run: (v) => rpc('publish_coin_quarter', { total: v.total, rate: v.rate, api_rate: v.api_rate, gpu_price: v.gpu_price, gpu_hours: v.gpu_hours || null, note: v.note || null }) };
  return (
    <Section title={t('预算兑换名义币')} sub={cur ? qLabel(cur.q_start) : t('本季度尚未公布')}
      hint={t('课题把「算力与模型接口」科目的预算兑换成名义币，记入研究单元的账上（当季作废），再换 API 额度或 GPU 卡时。只能单向兑换；兑换比例每季度公布一次，全中心兑满即止。')}
      action={fin && <Button size="sm" onClick={() => setAct(pub)}>{cur ? t('修改本季度') : t('公布本季度')}</Button>}>
      {cur ? <KV rows={[
        [t('可兑换总额'), <>{money(cur.total)}{tn('，已兑 {0}，剩余', { 0: money(cur.exchanged) })} <b>{money(num(cur.total) - num(cur.exchanged))}</b></>],
        [t('兑换比例'), tn('1 元预算 = {0} 名义币；1 币 = {1} 元 API 额度；1 卡时 = {2} 币', { 0: num(cur.rate), 1: num(cur.api_rate), 2: num(cur.gpu_price) })],
        [t('可供资源'), <>{tn('API：总额 {0} 对应的额度{1}，从现有库存出；课题兑入的预算买下一季度的 API；GPU：', { 0: money(cur.total), 1: cur.api_fx != null ? t('（约 {0} 美元）', { 0: (num(cur.total) / num(cur.api_fx)).toLocaleString(LOCALE, { maximumFractionDigits: 0 }) }) : '' })}{cur.gpu_hours != null ? t('{0} 卡时', { 0: num(cur.gpu_hours) }) : t('未填')}</>],
        [t('公布'), <>{cur.published_by_name ?? '—'} · {day(cur.published_at)}{cur.note && <div className={sub}>{cur.note}</div>}</>],
      ]} /> : <Empty>{t('本季度的兑换总额和比例尚未公布，课题暂不能兑换。')}</Empty>}
      {xs.length > 0 && <Wide><Table>
        <TableHeader><TableRow><TableHead>{t('日期')}</TableHead><TableHead>{t('课题')}</TableHead><TableHead>{t('记入研究单元')}</TableHead><TableHead className={R}>{t('兑掉的预算')}</TableHead><TableHead className={R}>{t('名义币')}</TableHead><TableHead>{t('经办')}</TableHead></TableRow></TableHeader>
        <TableBody>{xs.map((x) => <TableRow key={x.id}><TableCell>{day(x.at)}</TableCell><TableCell>{x.topic_code} {x.topic_name}</TableCell><TableCell>{x.unit_code} {x.unit_name}</TableCell><TableCell className={R}><Money v={x.amount} /></TableCell><TableCell className={R}>{num(x.coins)}</TableCell><TableCell>{x.by_name ?? '—'}</TableCell></TableRow>)}</TableBody>
      </Table></Wide>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Section>
  );
}

// ---------- 代币参数（中心负责人可改） ----------
type Num = Record<string, number>;
function TokenParamsSection({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: TokenParam[] }>({ params: ['token_param'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} rows={2} />;
  const get = (k: string) => data.params.find((p) => p.key === k)?.value;
  const lv = (get('levels') ?? {}) as Num;
  const sal = (get('salary') ?? {}) as Record<string, number | null>, price = get('price') as number | null;
  const hd = Number(get('hours_days') ?? 56), gcap = Number(get('gpu_cap') ?? 16);
  const valid = Number(get('valid') ?? 0), rate = get('rate') as number | null;
  const director = can(me, 'budget.approve');
  const set = (key: string, value: unknown) => rpc('set_token_param', { key, value });
  const nf = (name: string, label: string, v: number): Field => ({ name, label, type: 'number', value: String(v) });
  const rows: [string, string, string, Act][] = [
    [t('一级（公开发布）铸造系数'), t('按份额的 {0} 倍乘挂牌铸造率', { 0: lv.r1 ?? 1 }), t('研究单元第一个外部成果核对通过时，按各人在池子里的份额铸造实际币到个人（不过期）。'),
      { title: t('一级的铸造系数'), label: t('保存'), fields: [nf('r1', t('一级'), lv.r1 ?? 1)], run: (v) => set('levels', { ...lv, r1: Number(v.r1) }) }],
    [t('二、三、四级追加'), t('加 {0} 倍、加 {1} 倍、加 {2} 倍', { 0: lv.l2 ?? 0, 1: lv.l3 ?? 0, 2: lv.l4 ?? 0 }), t('在一级之上逐级追加。四级（同行认可）是主要收益。'),
      { title: t('二、三、四级的追加倍数'), label: t('保存'), fields: [nf('l2', t('二级 · 完整发布'), lv.l2 ?? 0), nf('l3', t('三级 · 外部反响'), lv.l3 ?? 0), nf('l4', t('四级 · 同行认可'), lv.l4 ?? 0)],
        run: (v) => set('levels', { ...lv, l2: Number(v.l2), l3: Number(v.l3), l4: Number(v.l4) }) }],
    [t('挂牌铸造率'), rate == null ? t('未挂牌：暂不铸造') : t('每 1 份额铸 {rate} 实际币', { rate }), t('研究单元的成果核对通过后，按各人在池子里的份额乘以这个数铸造；二、三、四级按上面的系数追加。'),
      { title: t('挂牌铸造率'), label: t('保存'), hint: t('留空表示暂不铸造。'), fields: [{ name: 'v', label: t('每 1 点铸多少实际币'), type: 'number', required: false, value: rate == null ? '' : String(rate) }], run: (v) => set('rate', v.v ? Number(v.v) : null) }],
    [t('各身份每期发放的名义币'), RK.map(([k, nm]) => `${nm} ${sal[k] ?? t('未定')}`).join(t('，')), t('每两周按身份发到个人账户，各身份都有；个人只能投给研究单元。未定的不发。'),
      { title: t('各身份每期发放的名义币'), label: t('保存'), hint: t('每两周发放到个人，当季有效、季末作废；个人只能投给研究单元。留空表示这一身份暂不发放。'), fields: RK.map(([k, nm]) => ({ name: k, label: nm, type: 'number' as const, required: false, value: sal[k] != null ? String(sal[k]) : '' })),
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
    <Section title={t('代币参数')} sub={t('名义币会过期，实际币不过期')}
      hint={t('名义币来自做任务、按期发放、回应质疑和课题预算兑换，当季作废；投给研究单元后由负责人换 API 额度和 GPU 卡时。实际币由成果按池子份额铸造，不过期，以后可开放兑换绩效；要换资源时先投给研究单元，投入后成为名义币。投给研究单元的币按投入数记池子份额，花掉不减。代币只能单向兑换，不能兑回预算或人民币。下面与铸造有关的参数在转入市场经济时期后才起作用，现在先定下来供大家查看。')}>
      <div className="hidden md:block"><Table>
        <TableHeader><TableRow><TableHead className="w-[18%]">{t('参数')}</TableHead><TableHead className="w-[34%]">{t('现行')}</TableHead><TableHead>{t('说明')}</TableHead>{director && <TableHead />}</TableRow></TableHeader>
        <TableBody>{rows.map(([name, val, note, a]) => <TableRow key={name} className="align-top"><TableCell className="whitespace-normal font-medium">{name}</TableCell><TableCell className="whitespace-normal">{val}</TableCell><TableCell className="whitespace-normal text-muted-foreground">{note}</TableCell>
          {director && <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setAct(a)}>{t('修改')}</Button></TableCell>}</TableRow>)}</TableBody>
      </Table></div>
      <ul className="space-y-2 md:hidden">{rows.map(([name, val, note, a]) => (
        <li key={name}><Card size="sm"><CardContent className="space-y-1">
          <div className="flex items-start justify-between gap-2"><div className="font-medium">{name}</div>{director && <Button size="sm" variant="outline" onClick={() => setAct(a)}>{t('修改')}</Button>}</div>
          <div className="text-sm">{val}</div><div className={sub}>{note}</div>
        </CardContent></Card></li>))}</ul>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Section>
  );
}
