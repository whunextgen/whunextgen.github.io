// 决定：原来要联席会议表决的事项，提交后都在这里由中心负责人同意或退回（0713）；同意即生效，退回须写理由。
// 退组先谈一次 1v1、登记后才有「同意」；预算调整先由财务核对经费来源（「待核对」一栏），通过后才到中心负责人（0715）。
// 中心负责人看全部；财务看预算调整；其他人看自己提交的。以前的决议和中心负责人特批的记录，人人可读
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { can, day, today } from '../../ui';
import { go } from '../../bridge';
import { catLabel, motionNo, motionStatus, type Motion } from '../../motion';
import { yearHref } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { bjAt } from '../../mainTask';
import { t } from '../../i18n';
import { Empty, Loading, notify } from '../kit';
import { Group } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, PageSegs, Primary, type ListAct, type SheetAct } from '../list';

export interface Decision { id: string; seq: number; kind: string; kind_label: string; ref_id: string; ref_year: number | null; title: string; body: string; proposer_name: string | null; mine: boolean;
  status: 'open' | 'approved' | 'returned' | 'withdrawn'; note: string | null; decided_by_name: string | null; decided_at: string | null; created_at: string;
  from_motion: string | null; from_motion_seq: number | null; ready: boolean; can_decide: boolean; ref_link: string | null;
  needs_talk: boolean; talk_on: string | null; talk_note: string | null; can_check: boolean; fund_check: { by: string | null; at: string; source: string; note: string | null; self: boolean } | null }
interface Special { id: string; seq: number; kind: 'tier' | 'biweekly'; project_code: string; project_name: string; owner_name: string | null; year: number | null; period: string | null;
  tier_name: string | null; tier_amount: string | null; reason: string; approved_by_name: string | null; approved_at: string }
type Seg = 'check' | 'todo' | 'done' | 'mine' | 'special' | 'history';
const ST: Record<Decision['status'], string> = { open: t('待决定'), approved: t('已同意'), returned: t('已退回'), withdrawn: t('已撤下') };
const isId = (x: string) => /^[0-9a-f-]{36}$/.test(x);

// 同意、退回：首页的待办和这一页共用
export const decideActs = (d: { id: string; title: string }): ListAct[] => [
  { title: t('同意：{0}', { 0: d.title }), submitLabel: t('同意'), hint: t('同意后立即生效。'), fields: [{ name: 'note', label: t('说明'), type: 'area', required: false }], run: (v) => rpc('decide_center', { id: d.id, accept: true, note: v.note || null }) },
  { title: t('退回：{0}', { 0: d.title }), submitLabel: t('退回'), fields: [{ name: 'note', label: t('理由（提交人看得到）'), type: 'area' }], run: (v) => rpc('decide_center', { id: d.id, accept: false, note: v.note }) }];

const talkAct = (d: Decision): ListAct => ({ title: t('登记 1v1'), submitLabel: t('登记'), hint: t('退组前和本人谈一次。纪要只有你和本人看得到。'),
  fields: [{ name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'note', label: t('纪要'), type: 'area', required: false }],
  run: (v) => rpc('log_center_talk', { id: d.id, on: v.on, note: v.note || null }) });

export function NativeDecide({ me, arg }: { me: Me; arg: string }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ d: Decision[]; ms: Motion[]; sp: Special[]; info: { am_voter: boolean }[]; targets: { id: string; code: string; name: string; layer: string; owner_name: string | null }[];
    persons: { id: string; name: string; rank_label: string }[]; st: { id: string; code: string; name: string; layer: string }[]; tiers: { id: string; year: number; name: string; amount: string; slots: number }[]; cards: { id: string; card_no: string; name: string; status: string }[]; funds: { id: string; name: string; status: string }[] }>({
    d: ['center_decision'], ms: ['council_motion'], sp: ['special_approval'], info: ['council_info'], targets: ['council_targets'], persons: ['council_people'], st: ['special_targets'], tiers: ['budget_tier'], cards: ['card_pick'], funds: ['fund_project'] });
  const [seg, setSeg] = useState<Seg>(arg === 'history' ? 'history' : arg === 'special' ? 'special' : director ? 'todo' : can(me, 'budget.compile') ? 'check' : 'mine');
  const [open, setOpen] = useState(isId(arg) ? arg : '');
  const [sheet, setSheet] = useState<'propose' | 'special' | null>(null);
  const [act, setAct] = useState<ListAct | null>(null);
  const voter = director || !!data?.info[0]?.am_voter;
  const todo = (data?.d ?? []).filter((x) => x.can_decide && x.status === 'open').sort((a, b) => a.created_at.localeCompare(b.created_at));
  const checks = (data?.d ?? []).filter((x) => x.can_check).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const onSpecial = seg === 'special' && director;
  useToolbar({ status: director && data ? (todo.length ? t('{0} 项待决定', { 0: todo.length }) : t('没有待决定的事项')) : checks.length ? t('{0} 项待核对', { 0: checks.length }) : undefined,
    primary: onSpecial ? <Primary onClick={() => setSheet('special')}>{t('特批')}</Primary> : voter ? <Primary onClick={() => setSheet('propose')}>{t('提议')}</Primary> : undefined }, [todo.length, checks.length, voter, onSpecial, !!data]);
  if (!data) return <Loading error={error} rows={5} />;

  // 地址里的编号可以是这一项，也可以是所指的对象（加入申请、学期考核）
  const cur = open ? data.d.find((x) => x.id === open) ?? data.d.filter((x) => x.ref_id === open).sort((a, b) => b.seq - a.seq)[0] : undefined;
  const checker = !director && can(me, 'budget.compile');
  const rows = data.d.filter((x) => (seg === 'check' ? x.can_check : seg === 'mine' ? x.mine : seg === 'todo' ? x.can_decide && x.status === 'open' : seg === 'done' ? !(x.can_decide && x.status === 'open') : true))
    .sort((a, b) => (seg === 'todo' || seg === 'check' ? a.created_at.localeCompare(b.created_at) : (b.decided_at ?? b.created_at).localeCompare(a.decided_at ?? a.created_at)));
  const past = data.ms.filter((m) => m.mtype === 'main' || m.mtype === 'inquiry').sort((a, b) => b.seq - a.seq);
  const specials = [...data.sp].sort((a, b) => b.seq - a.seq);
  const segs: [Seg, string][] = [...(checker || checks.length ? [['check', t('待核对')]] as [Seg, string][] : []), ...(director ? [['todo', t('待决定')], ['done', t('已办结')]] as [Seg, string][] : [['mine', t('我提交的')]] as [Seg, string][]),
    ...(director || specials.length ? [['special', t('特批')]] as [Seg, string][] : []), ['history', t('历史决议')]];
  const wait = (x: Decision) => (x.status !== 'open' ? ST[x.status] : x.ready ? (x.needs_talk && director && !x.talk_on ? t('待 1v1') : ST.open) : x.kind === 'fixed_change' ? t('等财务核对') : t('等课题负责人同意'));

  const proposeActs: SheetAct[] = [
    { label: t('终止或结项'), onClick: () => setAct({ title: t('提议终止或结项'), submitLabel: t('提交'), hint: t('由中心负责人决定。研究单元同意即停用；课题连同下属研究单元停用，预算行和经费卡由财务收尾。'),
      fields: [{ name: 'p', label: t('研究单元或课题'), options: [...data.targets].sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.owner_name ? t('（{0}）', { 0: x.owner_name }) : ''}`]) },
        { name: 'k', label: t('类别'), options: [['close', t('结项：工作完成')], ['end', t('终止：不再继续')]] }, { name: 'r', label: t('理由'), type: 'area' }],
      run: (v) => rpc('propose_project_end', { project: v.p, kind: v.k, reason: v.r }) }) },
    { label: t('建议退组'), onClick: () => setAct({ title: t('建议退组'), submitLabel: t('提交'), danger: true, hint: t('由中心负责人决定。中心负责人先和本人谈一次 1v1，同意即办理离开。'),
      fields: [{ name: 'p', label: t('成员'), options: [...data.persons].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, t('{name}（{rank_label}）', { name: x.name, rank_label: x.rank_label })]) }, { name: 'r', label: t('依据'), type: 'area' }],
      run: (v) => rpc('propose_removal', { person: v.p, reason: v.r }) }) }];
  const opt = (layer: string) => data.st.filter((x) => x.layer === layer).sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}`]);
  const reason = { name: 'r', label: t('理由（在全员群通报）'), type: 'area' as const };
  const specialActs: SheetAct[] = [
    { label: t('特批课题档次'), onClick: () => setAct({ title: t('特批课题档次'), submitLabel: t('特批'), hint: t('直接定当年档次，占该档次的名额；年度预算已下达的，同时下达课题当年额度。'),
      fields: [{ name: 'p', label: t('课题'), options: opt('big') }, { name: 't', label: t('档次'), options: [...data.tiers].sort((a, b) => b.year - a.year || Number(a.amount) - Number(b.amount)).map((x): [string, string] => [x.id, t('{year} 年度 {name}，{0} 元，{slots} 个名额', { year: x.year, name: x.name, 0: Number(x.amount).toLocaleString('zh-CN'), slots: x.slots })]) }, reason],
      run: (v) => rpc('special_tier', { project: v.p, year: data.tiers.find((x) => x.id === v.t)?.year, tier: v.t, reason: v.r }) }) },
    { label: t('特批双周表登记'), onClick: () => setAct({ title: t('特批双周表登记'), submitLabel: t('特批'), hint: t('准许该研究单元在本期登记日之外登记本期的双周表，并从本期起计登记。'),
      fields: [{ name: 'p', label: t('研究单元'), options: opt('paper') }, reason], run: (v) => rpc('special_biweekly', { unit: v.p, reason: v.r }) }) }];

  // 财务核对：写明经费来源，通过后才到中心负责人
  const sources: [string, string][] = [...data.cards.filter((c) => c.status === 'active').map((c): [string, string] => { const s = t('经费卡 {0}', { 0: `${c.card_no} ${c.name}` }); return [s, s]; }),
    ...data.funds.filter((f) => f.status === 'active').map((f): [string, string] => { const s = t('项目 {0}', { 0: f.name }); return [s, s]; })];
  const checkActs = (x: Decision): ListAct[] => [
    { title: t('核对通过：{0}', { 0: x.title }), submitLabel: t('核对通过'), hint: t('写明这笔钱从哪里出，通过后送中心负责人决定。'),
      fields: [sources.length ? { name: 's', label: t('经费来源'), options: sources } : { name: 's', label: t('经费来源（经费卡或项目）') }, { name: 'n', label: t('说明'), type: 'area', required: false }],
      run: (v) => rpc('check_fixed_change', { id: x.ref_id, ok: true, source: v.s, note: v.n || null }) },
    { title: t('退回：{0}', { 0: x.title }), submitLabel: t('退回'), fields: [{ name: 'n', label: t('理由（提交人看得到）'), type: 'area' }], run: (v) => rpc('check_fixed_change', { id: x.ref_id, ok: false, source: null, note: v.n }) }];
  const acts = (x: Decision): SheetAct[] => [
    ...(x.can_check ? checkActs(x).map((a) => ({ label: a.submitLabel!, onClick: () => setAct(a) })) : []),
    ...(x.can_decide && x.status === 'open' ? (x.needs_talk && !x.talk_on ? [talkAct(x), decideActs(x)[1]] : decideActs(x)).map((a) => ({ label: a.submitLabel === t('登记') ? a.title : a.submitLabel!, onClick: () => setAct(a) })) : []),
    ...(x.can_decide && x.status === 'open' && x.kind === 'tier' ? [{ label: t('改定其他档次'), href: yearHref(x.ref_year, '03') }] : []),
    ...(x.ref_link ? [{ label: t('看材料'), href: x.ref_link }] : []),
    ...(x.from_motion ? [{ label: t('原议题（第 {0} 号）', { 0: x.from_motion_seq ?? '' }), href: `#/motion/${x.from_motion}` }] : [])];

  return <ListPage>
    <PageSegs value={seg} onChange={setSeg} options={segs} label={t('决定')} />
    {seg === 'history' ? (past.length ? <Group>{past.map((m) => <NavRow key={m.id} title={m.title} sub={[motionNo(m), catLabel(m), m.proposer_name ?? t('正则'), day(m.created_at)].join(' · ')} value={motionStatus(m)} href={`#/motion/${m.id}`} />)}</Group> : <Empty>{t('没有以前的决议。')}</Empty>)
      : seg === 'special' ? (specials.length ? <Group>{specials.map((x) => <NavRow key={x.id} title={x.kind === 'tier' ? t('{0}：{1} 年度「{2}」', { 0: x.project_name, 1: x.year ?? '', 2: x.tier_name ?? '' }) : t('{0}：{1} 一期双周表', { 0: x.project_name, 1: x.period ? day(x.period) : '' })}
          sub={x.reason} value={day(x.approved_at)} />)}</Group> : <Empty>{t('还没有特批。')}</Empty>)
        : rows.length ? <Group>{rows.map((x) => <NavRow key={x.id} title={x.title} sub={[x.kind_label, x.proposer_name ?? t('正则'), day(x.created_at)].join(' · ')} value={seg === 'check' || (seg === 'todo' && !(x.needs_talk && !x.talk_on)) ? undefined : wait(x)} onClick={() => setOpen(x.id)} />)}</Group>
          : <Empty>{seg === 'check' ? t('没有待核对的预算调整。') : seg === 'todo' ? t('没有待决定的事项。') : seg === 'done' ? t('还没有办结的事项。') : t('你还没有提交过要中心负责人决定的事项。')}</Empty>}
    {cur && <DetailSheet title={cur.title} onClose={() => { setOpen(''); if (isId(arg)) go('/decide'); }} acts={acts(cur)}
      facts={[[t('类别'), cur.kind_label], [t('提交人'), cur.proposer_name ?? t('正则')], [t('提交日期'), day(cur.created_at)], [t('状态'), wait(cur)],
        [t('经费来源'), cur.fund_check?.source], [t('核对'), cur.fund_check ? [cur.fund_check.self ? t('{0}（本人提交，中心只有一位财务）', { 0: cur.fund_check.by ?? '' }) : cur.fund_check.by, bjAt(cur.fund_check.at)].join(' · ') : ''], [t('核对说明'), cur.fund_check?.note],
        [t('1v1'), cur.needs_talk && director ? (cur.talk_on ? day(cur.talk_on) : t('还没有谈，登记后才能同意')) : ''], [t('纪要'), cur.talk_note],
        [t('决定'), cur.decided_at ? [cur.decided_by_name, day(cur.decided_at)].filter(Boolean).join(' · ') : ''], [t('说明'), cur.note], [t('材料'), cur.body]]} />}
    {open && !cur && <Empty>{t('这一项不存在，或不是你提交的。')}</Empty>}
    {sheet && <DetailSheet title={sheet === 'propose' ? t('提议') : t('特批')} facts={[]} acts={sheet === 'propose' ? proposeActs : specialActs} onClose={() => setSheet(null)} />}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办')); setOpen(''); reload(); }} />
  </ListPage>;
}
