// 财务 › 代币（/token，12-23 铺开）：左边是流通、做任务换币、集群算力、预算兑换、参数，右边是选中的一项；一个季度的明细进它自己的一页 /token/flow/<季度起始日>。
// 视图、rpc（set_token_param）和计算与 token.tsx 的 TokenSystem、ClusterCard、CoinQuarterCard、TokenParams 相同
import { useState } from 'react';
import { list, rpc, useViews, type BudgetCoinExchange, type ClusterNode, type CoinFlow, type CoinNow, type CoinQuarter, type Me } from '../../api';
import { can, day, money, num, today } from '../../ui';
import { t, tn, LOCALE } from '../../i18n';
import { qFY, qLabel, type TokenParam } from '../../token';
import { yearHref } from '../../nav';
import { ActRow, DirPage, Mini } from '../dir';
import { Group, Note } from '../group';
import { Loading, type Field } from '../kit';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, Facts, PaneHead, SectionHead, Stats } from '../split';
import { DataTable } from '../table';

const RK: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const pc = (v: number) => `${(v * 100).toFixed(0)}%`;
const f0 = (v: string | number | null | undefined) => num(v).toFixed(0);
type Rule = { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string };
type Award = { user_id: string; code: string; amount: string; q_start: string };

export function NativeToken({ me, route }: { me: Me; route: string }) {
  const [, , tab = '', item = ''] = route.split('?')[0].split('/');
  const items = [['flow', t('流通')], ['task', t('做任务换币')], ['cluster', t('集群算力')], ['budget', t('预算兑换')], ['param', t('参数')]].map(([key, label]) => ({ key, label, href: `#/token/${key}` }));
  return <DirPage title={t('代币')} home="#/token" groups={[{ items }]} value={items.some((x) => x.key === tab) ? tab : null} first="flow" at={item}>
    {(k) => (k === 'task' ? <TaskPane /> : k === 'cluster' ? <ClusterPane /> : k === 'budget' ? <BudgetPane me={me} /> : k === 'param' ? <ParamPane me={me} /> : <FlowPane item={item} />)}
  </DirPage>;
}

// ---------- 流通：发行、消耗、通胀监控 ----------
function FlowPane({ item }: { item: string }) {
  const { data, error } = useViews<{ flow: CoinFlow[]; now: CoinNow[]; qs: CoinQuarter[] }>({ flow: ['coin_flow'], now: ['coin_now'], qs: ['coin_quarter'] });
  if (!data) return <Loading error={error} rows={4} />;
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


  const prevOf = (f: CoinFlow) => flow[flow.indexOf(f) + 1], grow = (f: CoinFlow) => { const p = prevOf(f); return p && endOut(p) > 0 ? endOut(f) / endOut(p) - 1 : null; };
  const coverOf = (f: CoinFlow) => { const s = supply(qOf(f.q_start)), o = endOut(f); return s != null && o > 0 ? s / o : null; }, pct = (v: number | null) => (v == null ? '—' : pc(v));
  const cov = (f: CoinFlow) => { const c = coverOf(f); return <span className={c != null && c < 1 ? 'text-bad' : undefined}>{pct(c)}</span>; }, key = (f: CoinFlow) => f.q_start.slice(0, 10);
  if (item) {
    const f = flow.find((x) => key(x) === item), qq = f && qOf(f.q_start);
    return !f ? <Blank action={<Btn href="#/token/flow">{t('看全部季度')}</Btn>}>{t('没有这个季度的流水。')}</Blank> : <div>
      <PaneHead title={qLabel(f.q_start)} back={{ label: t('流通'), href: '#/token/flow' }} />
      <Stats items={[{ label: t('新发'), value: issued(f).toFixed(0) }, { label: t('用掉'), value: burned(f).toFixed(0) }, { label: t('期末流通'), value: endOut(f).toFixed(0), sub: grow(f) != null && t('环比 {0}', { 0: pct(grow(f)) }) }]} />
      <SectionHead>{t('新发')}</SectionHead><Facts rows={[[t('做任务'), f0(f.issued_task)], [t('按期发放'), f0(f.issued_salary)], [t('铸造'), f0(f.issued_mint)], [t('预算兑换'), f0(f.issued_budget)], [t('调整'), num(f.adjusted) !== 0 && f0(f.adjusted)]]} />
      <SectionHead>{t('用掉')}</SectionHead><Facts rows={[[t('换卡时'), f0(f.spent_compute)], [t('换 API'), f0(f.spent_api)], [t('过期'), f0(f.expired)]]} />
      <SectionHead>{t('可兑资源')}</SectionHead><Facts rows={[[t('折合币数'), supply(qq)?.toFixed(0) ?? '—'], [t('覆盖率'), cov(f)], [t('比例'), qq ? t('1 元预算 {0} 币 · 1 币 {1} 元 API · 1 卡时 {2} 币', { 0: num(qq.rate), 1: num(qq.api_rate), 2: num(qq.gpu_price) }) : t('未公布')]]} />
    </div>;
  }
  return <div>
    <PaneHead title={t('流通')} />
    <Stats items={[
      { label: t('流通量'), value: out.toFixed(0), sub: n && t('个人 {0} · 研究单元 {1}', { 0: f0(n.out_person), 1: f0(n.out_unit) }) }, { label: t('本季度新发'), value: fc ? issued(fc).toFixed(0) : '0' }, { label: t('本季度用掉'), value: fc ? burned(fc).toFixed(0) : '0' },
      { label: t('可兑资源覆盖率'), value: cover != null ? pc(cover) : '—', sub: t('本季度可兑资源折合币数 ÷ 流通量') }, { label: t('季末前作废'), value: n ? f0(n.expiring_90d) : '0', sub: n && t('持币 {holders} 人 · {unit_holders} 个研究单元', { holders: n.holders, unit_holders: n.unit_holders }) }]} />
    <SectionHead>{t('通胀监控')}</SectionHead>
    <div className="space-y-2">{warn.length > 0 ? warn.map((w) => <Note key={w} title={w} />) : <Note title={t('流通量在可兑资源之内，发行和消耗大致平衡。')} />}</div>
    <SectionHead>{t('各季度')}</SectionHead>
    {flow.length === 0 ? <Blank action={<Btn href="#/token/task">{t('看怎样得币')}</Btn>}>{t('还没有代币的流水。')}</Blank> : <DataTable label={t('各季度')} rows={flow} id={key} href={(f) => `#/token/flow/${key(f)}`} initial={['q', 'desc']} cols={[
      { key: 'q', label: t('季度'), main: true, cell: (f) => qLabel(f.q_start), sort: (f) => f.q_start }, { key: 'i', label: t('新发'), right: true, cell: (f) => issued(f).toFixed(0), sort: issued }, { key: 'b', label: t('用掉'), right: true, cell: (f) => burned(f).toFixed(0), sort: burned },
      { key: 'o', label: t('期末流通'), right: true, cell: (f) => endOut(f).toFixed(0), sort: endOut }, { key: 'g', label: t('环比'), right: true, wide: true, cell: (f) => pct(grow(f)), sort: grow }, { key: 'c', label: t('覆盖率'), right: true, cell: cov, sort: coverOf },
    ]} phone={(f) => ({ title: qLabel(f.q_start), sub: t('新发 {0} · 用掉 {1} · 覆盖率 {2}', { 0: issued(f).toFixed(0), 1: burned(f).toFixed(0), 2: pct(coverOf(f)) }), value: endOut(f).toFixed(0) })} />}
  </div>;
}

// ---------- 做任务换币：本季度按规则汇总 ----------
function TaskPane() {
  const { data, error } = useViews<{ qs: CoinQuarter[]; trules: Rule[]; tawards: Award[] }>({ qs: ['coin_quarter'], trules: ['coin_task_rule'], tawards: ['coin_task_award'] });
  if (!data) return <Loading error={error} rows={4} />;
  const cur = data.qs.find((x) => x.current);
  const q = cur?.q_start.slice(0, 10); const aw = data.tawards.filter((a) => a.q_start.slice(0, 10) === q);
  const by = new Map<string, { n: number; s: number }>(); for (const a of aw) { const o = by.get(a.code) ?? { n: 0, s: 0 }; o.n += num(a.amount) > 0 ? 1 : 0; o.s += num(a.amount); by.set(a.code, o); }
  const people = new Set(aw.filter((a) => num(a.amount) > 0).map((a) => a.user_id)).size, total = aw.reduce((tv, a) => tv + num(a.amount), 0);
  const rules = data.trules.filter((r) => !r.code.startsWith('course_') && r.code !== 'duty_vote').sort((a, b) => a.sort - b.sort);

  const n = (r: Rule) => by.get(r.code)?.n ?? 0, sum = (r: Rule) => by.get(r.code)?.s ?? 0, limit = (r: Rule) => (r.quarter_cap ? t('每季度 {quarter_cap} 次', { quarter_cap: r.quarter_cap }) : '—');
  return <div>
    <PaneHead title={t('做任务换币')} sub={<>{tn('本季度已发 {0}，{people} 人；每人每季度合计最多', { 0: total.toFixed(0), people })} {f0(rules[0]?.quarter_total_cap ?? 3000)}</>} />
    <DataTable label={t('做任务换币')} rows={rules} id={(r) => r.code} cols={[
      { key: 'l', label: t('行为'), main: true, cell: (r) => r.label, sort: (r) => r.sort }, { key: 'a', label: t('每次'), right: true, wrap: true, cell: perTime, sort: (r) => num(r.amount) }, { key: 'c', label: t('上限'), wide: true, cell: limit, sort: (r) => r.quarter_cap },
      { key: 'n', label: t('次数'), right: true, cell: n, sort: n }, { key: 's', label: t('发出'), right: true, cell: (r) => sum(r).toFixed(0), sort: sum },
    ]} phone={(r) => ({ title: r.label, sub: [`${t('每次')} ${perTime(r)}`, r.quarter_cap && limit(r), t('{0} 次', { 0: n(r) })].filter(Boolean).join(' · '), value: sum(r).toFixed(0) })} />
  </div>;
}
const perTime = (r: { amount: string; streak: Record<string, number> | null; unit: string | null }) =>
  r.streak ? Object.entries(r.streak).map(([k, v]) => `${k}${r.unit === 'workday' ? t('天') : t('期')} +${v}`).join(t('，')) : num(r.amount).toFixed(0);

// ---------- 集群算力 ----------
function ClusterPane() {
  const { data, error } = useViews<{ nodes: ClusterNode[] }>({ nodes: ['cluster_node'] });
  if (!data) return <Loading error={error} rows={3} />;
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
  const kinds = [...groups.values()];
  return <div>
    <PaneHead title={t('集群算力')} sub={last ? t('集群一侧每天上报 · 更新于 {0}', { 0: at(last) }) : undefined} />
    {nodes.length === 0 ? <Blank action={<Btn href="#/account">{t('看我的集群账号')}</Btn>}>{t('集群一侧尚未上报节点清单。')}</Blank> : <>
      {stale && <Note className="mb-3" title={t('超过两天没有更新，下面的数可能已过时。')} />}
      <Stats items={[{ label: t('节点'), value: nodes.length, sub: t('可用 {length} 个', { length: up.length }) }, { label: t('GPU 总卡数'), value: total }, { label: t('可用卡数'), value: usable, sub: total > 0 && t('占 {0}%', { 0: Math.round(usable / total * 100) }) }, { label: t('每天可供卡时'), value: usable * 24, sub: t('可用卡数 × 24') }]} />
      <SectionHead>{t('卡型')}</SectionHead>
      <DataTable label={t('卡型')} rows={kinds} id={(g) => `${g.model}|${g.part}`} cols={[{ key: 'm', label: t('卡型'), main: true, cell: (g) => g.model, sort: (g) => g.model }, { key: 'p', label: t('分区'), wrap: true, cell: (g) => g.part, sort: (g) => g.part }, { key: 'n', label: t('节点'), right: true, cell: (g) => g.nodes, sort: (g) => g.nodes },
        { key: 'g', label: t('卡数'), right: true, cell: (g) => g.gpus, sort: (g) => g.gpus }, { key: 'u', label: t('可用卡数'), right: true, cell: (g) => g.usable, sort: (g) => g.usable }]} phone={(g) => ({ title: g.model, sub: `${g.part} · ${t('{0} 个节点', { 0: g.nodes })}`, value: `${g.usable} / ${g.gpus}` })} />
      {down.length > 0 && <><SectionHead note={t('{0} 个', { 0: down.length })}>{t('不可用的节点')}</SectionHead><Group>{down.map((x) => <ActRow key={x.name} title={x.name} value={x.state} />)}</Group></>}
    </>}
  </div>;
}

// ---------- 预算兑换名义币（财务岗在预算第 07 步公布本季度总额和比例） ----------
function BudgetPane({ me }: { me: Me }) {
  const { data, error } = useViews<{ qs: CoinQuarter[]; xs: BudgetCoinExchange[] }>({ qs: ['coin_quarter'], xs: ['budget_coin_exchange'] });
  if (!data) return <Loading error={error} rows={3} />;
  const cur = data.qs.find((q) => q.current), xs = cur ? data.xs.filter((x) => x.q_start === cur.q_start) : [];
  const pub = can(me, 'budget.issue') && <Btn href={yearHref(qFY(today()), '07')}>{t('在预算第 07 步公布')}</Btn>;
  return <div>
    <PaneHead title={t('预算兑换')} sub={cur ? qLabel(cur.q_start) : undefined} actions={cur && pub} />
    {!cur ? <Blank action={pub || <Btn href="#/token/flow">{t('看流通')}</Btn>}>{t('本季度的兑换总额和比例尚未公布，课题暂不能兑换。')}</Blank> : <>
      <Stats items={[{ label: t('可兑换总额'), value: money(cur.total) }, { label: t('已兑'), value: money(cur.exchanged) }, { label: t('剩余'), value: money(num(cur.total) - num(cur.exchanged)) }]} />
      <Facts className="mt-3" rows={[
        [t('兑换比例'), tn('1 元预算 = {0} 名义币；1 币 = {1} 元 API 额度；1 卡时 = {2} 币', { 0: num(cur.rate), 1: num(cur.api_rate), 2: num(cur.gpu_price) })],
        [t('API'), <>{money(cur.total)}{cur.api_fx != null && t('（约 {0} 美元）', { 0: (num(cur.total) / num(cur.api_fx)).toLocaleString(LOCALE, { maximumFractionDigits: 0 }) })}</>],
        ['GPU', cur.gpu_hours != null ? t('{0} 卡时', { 0: num(cur.gpu_hours) }) : t('未填')], [t('公布'), `${cur.published_by_name ?? '—'} · ${day(cur.published_at)}`], [t('说明'), cur.note]]} /></>}
    {xs.length > 0 && <><SectionHead>{t('兑换记录')}</SectionHead><DataTable label={t('兑换记录')} rows={xs} id={(x) => x.id} initial={['d', 'desc']} cols={[
      { key: 'd', label: t('日期'), cell: (x) => day(x.at), sort: (x) => x.at }, { key: 't', label: t('课题'), wrap: true, cell: (x) => `${x.topic_code} ${x.topic_name}`, sort: (x) => x.topic_name }, { key: 'u', label: t('记入研究单元'), main: true, cell: (x) => `${x.unit_code} ${x.unit_name}`, sort: (x) => x.unit_name },
      { key: 'm', label: t('兑掉的预算'), right: true, cell: (x) => money(x.amount), sort: (x) => num(x.amount) }, { key: 'c', label: t('名义币'), right: true, cell: (x) => num(x.coins), sort: (x) => num(x.coins) }, { key: 'b', label: t('经办'), wide: true, cell: (x) => x.by_name ?? '—', sort: (x) => x.by_name },
    ]} phone={(x) => ({ title: x.unit_name, sub: `${x.topic_name} · ${day(x.at)} · ${x.by_name ?? '—'}`, value: `${money(x.amount)} → ${num(x.coins)}` })} /></>}
  </div>;
}

// ---------- 代币参数（中心负责人可改） ----------
type Num = Record<string, number>;
function ParamPane({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: TokenParam[] }>({ params: ['token_param'] });
  const [act, setAct] = useState<ListAct | null>(null);
  if (!data) return <Loading error={error} rows={4} />;
  const get = (k: string) => data.params.find((p) => p.key === k)?.value;
  const lv = (get('levels') ?? {}) as Num;
  const sal = (get('salary') ?? {}) as Record<string, number | null>, price = get('price') as number | null;
  const hd = Number(get('hours_days') ?? 56), gcap = Number(get('gpu_cap') ?? 16);
  const valid = Number(get('valid') ?? 0), rate = get('rate') as number | null;
  const director = can(me, 'budget.approve');
  const set = (key: string, value: unknown) => rpc('set_token_param', { key, value });
  const nf = (name: string, label: string, v: number): Field => ({ name, label, type: 'number', value: String(v) });
  const rows: [string, string, string, ListAct][] = [
    [t('一级（公开发布）铸造系数'), t('按份额的 {0} 倍乘挂牌铸造率', { 0: lv.r1 ?? 1 }), t('研究单元第一个外部成果核对通过时，按各人在池子里的份额铸造实际币到个人（不过期）。'),
      { title: t('一级的铸造系数'), submitLabel: t('保存'), fields: [nf('r1', t('一级'), lv.r1 ?? 1)], run: (v) => set('levels', { ...lv, r1: Number(v.r1) }) }],
    [t('二、三、四级追加'), t('加 {0} 倍、加 {1} 倍、加 {2} 倍', { 0: lv.l2 ?? 0, 1: lv.l3 ?? 0, 2: lv.l4 ?? 0 }), t('在一级之上逐级追加。四级（同行认可）是主要收益。'),
      { title: t('二、三、四级的追加倍数'), submitLabel: t('保存'), fields: [nf('l2', t('二级 · 完整发布'), lv.l2 ?? 0), nf('l3', t('三级 · 外部反响'), lv.l3 ?? 0), nf('l4', t('四级 · 同行认可'), lv.l4 ?? 0)],
        run: (v) => set('levels', { ...lv, l2: Number(v.l2), l3: Number(v.l3), l4: Number(v.l4) }) }],
    [t('挂牌铸造率'), rate == null ? t('未挂牌：暂不铸造') : t('每 1 份额铸 {rate} 实际币', { rate }), t('研究单元的成果核对通过后，按各人在池子里的份额乘以这个数铸造；二、三、四级按上面的系数追加。'),
      { title: t('挂牌铸造率'), submitLabel: t('保存'), hint: t('留空表示暂不铸造。'), fields: [{ name: 'v', label: t('每 1 点铸多少实际币'), type: 'number', required: false, value: rate == null ? '' : String(rate) }], run: (v) => set('rate', v.v ? Number(v.v) : null) }],
    [t('各级别每期发放的名义币'), RK.map(([k, nm]) => `${nm} ${sal[k] ?? t('未定')}`).join(t('，')), t('每两周按级别发到个人账户，各级别都有；个人只能投给研究单元。未定的不发。'),
      { title: t('各级别每期发放的名义币'), submitLabel: t('保存'), hint: t('每两周发放到个人，当季有效、季末作废；个人只能投给研究单元。留空表示这一级别暂不发放。'), fields: RK.map(([k, nm]) => ({ name: k, label: nm, type: 'number' as const, required: false, value: sal[k] != null ? String(sal[k]) : '' })),
        run: (v) => set('salary', Object.fromEntries(RK.map(([k]) => [k, v[k] === '' ? null : Number(v[k])]))) }],
    [t('卡时标价'), price == null ? t('未定：暂不能换卡时') : t('每卡时 {price} 币', { price }), t('研究单元的负责人用研究单元账上的名义币换 GPU 卡时，集群按换得的卡时设定额度。'),
      { title: t('卡时标价'), submitLabel: t('保存'), hint: t('每卡时多少币。留空表示暂不开放兑换。'), fields: [{ name: 'v', label: t('每卡时的币数'), type: 'number', required: false, value: price == null ? '' : String(price) }], run: (v) => set('price', v.v ? Number(v.v) : null) }],
    [t('卡时的有效期'), t('{hd} 天', { hd }), t('研究单元换得的 GPU 卡时，买后这些天内有效；报给集群的剩余卡时扣掉过期的部分。'),
      { title: t('卡时的有效期'), submitLabel: t('保存'), fields: [nf('v', t('天数'), hd)], run: (v) => set('hours_days', Math.round(Number(v.v))) }],
    [t('研究单元的 GPU 并发上限'), t('同时最多 {gcap} 张卡', { gcap }), t('每个研究单元在集群上同时最多占用多少张 GPU，名单内各人合计，超出的作业排队；集群按此设研究单元 QOS 的并发上限。'),
      { title: t('研究单元的 GPU 并发上限'), submitLabel: t('保存'), hint: t('1 到 240 之间的整数。集群一侧下次同步时按新的上限设定。'), fields: [nf('v', t('卡数'), gcap)], run: (v) => set('gpu_cap', Math.round(Number(v.v))) }],
    [t('铸造所得的有效期'), t('不过期'), t('成果铸造的实际币不过期（0180），以后可开放兑换绩效；此参数已不使用。'),
      { title: t('铸造所得的有效期'), submitLabel: t('保存'), fields: [nf('v', t('月数'), valid)], run: (v) => set('valid', Math.round(Number(v.v))) }],
  ];
  return <div>
    <PaneHead title={t('参数')} sub={t('名义币会过期，实际币不过期')} />
    <Group>{rows.map(([name, val, note, a]) => <ActRow key={name} title={name} sub={<><span className="block text-foreground">{val}</span>{note}</>}>{director && <Mini onClick={() => setAct(a)}>{t('修改')}</Mini>}</ActRow>)}</Group>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}
