// 决定：原来要联席会议表决的事项，提交后都在这里由中心负责人同意或退回（0713）；同意即生效，退回须写理由。
// 中心负责人看全部；其他人看自己提交的。以前的决议和中心负责人特批的记录，人人可读
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { day } from '../../ui';
import { go } from '../../bridge';
import { catLabel, motionNo, motionStatus, type Motion } from '../../motion';
import { yearHref } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { t } from '../../i18n';
import { Empty, Loading, notify } from '../kit';
import { Group } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, PageSegs, Primary, type ListAct, type SheetAct } from '../list';

export interface Decision { id: string; seq: number; kind: string; kind_label: string; ref_id: string; ref_year: number | null; title: string; body: string; proposer_name: string | null;
  status: 'open' | 'approved' | 'returned' | 'withdrawn'; note: string | null; decided_by_name: string | null; decided_at: string | null; created_at: string;
  from_motion: string | null; from_motion_seq: number | null; ready: boolean; can_decide: boolean; ref_link: string | null }
interface Special { id: string; seq: number; kind: 'tier' | 'biweekly'; project_code: string; project_name: string; owner_name: string | null; year: number | null; period: string | null;
  tier_name: string | null; tier_amount: string | null; reason: string; approved_by_name: string | null; approved_at: string }
type Seg = 'todo' | 'done' | 'mine' | 'special' | 'history';
const ST: Record<Decision['status'], string> = { open: t('待决定'), approved: t('已同意'), returned: t('已退回'), withdrawn: t('已撤下') };
const isId = (x: string) => /^[0-9a-f-]{36}$/.test(x);

// 同意、退回：首页的待办和这一页共用
export const decideActs = (d: { id: string; title: string }): ListAct[] => [
  { title: t('同意：{0}', { 0: d.title }), submitLabel: t('同意'), hint: t('同意后立即生效。'), fields: [{ name: 'note', label: t('说明（选填）'), type: 'area', required: false }], run: (v) => rpc('decide_center', { id: d.id, accept: true, note: v.note || null }) },
  { title: t('退回：{0}', { 0: d.title }), submitLabel: t('退回'), fields: [{ name: 'note', label: t('理由（提交人看得到）'), type: 'area' }], run: (v) => rpc('decide_center', { id: d.id, accept: false, note: v.note }) }];

export function NativeDecide({ me, arg }: { me: Me; arg: string }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ d: Decision[]; ms: Motion[]; sp: Special[]; info: { am_voter: boolean }[]; targets: { id: string; code: string; name: string; layer: string; owner_name: string | null }[];
    persons: { id: string; name: string; rank_label: string }[]; st: { id: string; code: string; name: string; layer: string }[]; tiers: { id: string; year: number; name: string; amount: string; slots: number }[] }>({
    d: ['center_decision'], ms: ['council_motion'], sp: ['special_approval'], info: ['council_info'], targets: ['council_targets'], persons: ['council_people'], st: ['special_targets'], tiers: ['budget_tier'] });
  const [seg, setSeg] = useState<Seg>(arg === 'history' ? 'history' : arg === 'special' ? 'special' : director ? 'todo' : 'mine');
  const [open, setOpen] = useState(isId(arg) ? arg : '');
  const [sheet, setSheet] = useState<'propose' | 'special' | null>(null);
  const [act, setAct] = useState<ListAct | null>(null);
  const voter = director || !!data?.info[0]?.am_voter;
  const todo = (data?.d ?? []).filter((x) => x.can_decide && x.status === 'open').sort((a, b) => a.created_at.localeCompare(b.created_at));
  const onSpecial = seg === 'special' && director;
  useToolbar({ status: director && data ? (todo.length ? t('{0} 项待决定', { 0: todo.length }) : t('没有待决定的事项')) : undefined,
    primary: onSpecial ? <Primary onClick={() => setSheet('special')}>{t('特批')}</Primary> : voter ? <Primary onClick={() => setSheet('propose')}>{t('提议')}</Primary> : undefined }, [todo.length, voter, onSpecial, !!data]);
  if (!data) return <Loading error={error} rows={5} />;

  // 地址里的编号可以是这一项，也可以是所指的对象（加入申请、学期考核）
  const cur = open ? data.d.find((x) => x.id === open) ?? data.d.filter((x) => x.ref_id === open).sort((a, b) => b.seq - a.seq)[0] : undefined;
  const rows = data.d.filter((x) => (seg === 'todo' ? x.can_decide && x.status === 'open' : seg === 'done' ? !(x.can_decide && x.status === 'open') : true))
    .sort((a, b) => (seg === 'todo' ? a.created_at.localeCompare(b.created_at) : (b.decided_at ?? b.created_at).localeCompare(a.decided_at ?? a.created_at)));
  const past = data.ms.filter((m) => m.mtype === 'main' || m.mtype === 'inquiry').sort((a, b) => b.seq - a.seq);
  const specials = [...data.sp].sort((a, b) => b.seq - a.seq);
  const segs: [Seg, string][] = [...(director ? [['todo', t('待决定')], ['done', t('已办结')]] as [Seg, string][] : [['mine', t('我提交的')]] as [Seg, string][]),
    ...(director || specials.length ? [['special', t('特批')]] as [Seg, string][] : []), ['history', t('历史决议')]];
  const wait = (x: Decision) => (x.status !== 'open' ? ST[x.status] : x.ready ? ST.open : t('等课题负责人同意'));

  const proposeActs: SheetAct[] = [
    { label: t('终止或结项'), onClick: () => setAct({ title: t('提议终止或结项'), submitLabel: t('提交'), hint: t('由中心负责人决定。研究单元同意即停用；课题连同下属研究单元停用，预算行和经费卡由财务收尾。'),
      fields: [{ name: 'p', label: t('研究单元或课题'), options: [...data.targets].sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.owner_name ? t('（{0}）', { 0: x.owner_name }) : ''}`]) },
        { name: 'k', label: t('类别'), options: [['close', t('结项：工作完成')], ['end', t('终止：不再继续')]] }, { name: 'r', label: t('理由'), type: 'area' }],
      run: (v) => rpc('propose_project_end', { project: v.p, kind: v.k, reason: v.r }) }) },
    { label: t('建议退组'), onClick: () => setAct({ title: t('建议退组'), submitLabel: t('提交'), danger: true, hint: t('由中心负责人决定，同意即办理离开。'),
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

  const acts = (x: Decision): SheetAct[] => [
    ...(x.can_decide && x.status === 'open' ? decideActs(x).map((a) => ({ label: a.submitLabel!, onClick: () => setAct(a) })) : []),
    ...(x.can_decide && x.status === 'open' && x.kind === 'tier' ? [{ label: t('改定其他档次'), href: yearHref(x.ref_year, '03') }] : []),
    ...(x.ref_link ? [{ label: t('看材料'), href: x.ref_link }] : []),
    ...(x.from_motion ? [{ label: t('原议题（第 {0} 号）', { 0: x.from_motion_seq ?? '' }), href: `#/motion/${x.from_motion}` }] : [])];

  return <ListPage>
    <PageSegs value={seg} onChange={setSeg} options={segs} label={t('决定')} />
    {seg === 'history' ? (past.length ? <Group>{past.map((m) => <NavRow key={m.id} title={m.title} sub={[motionNo(m), catLabel(m), m.proposer_name ?? t('正则'), day(m.created_at)].join(' · ')} value={motionStatus(m)} href={`#/motion/${m.id}`} />)}</Group> : <Empty>{t('没有以前的决议。')}</Empty>)
      : seg === 'special' ? (specials.length ? <Group>{specials.map((x) => <NavRow key={x.id} title={x.kind === 'tier' ? t('{0}：{1} 年度「{2}」', { 0: x.project_name, 1: x.year ?? '', 2: x.tier_name ?? '' }) : t('{0}：{1} 一期双周表', { 0: x.project_name, 1: x.period ? day(x.period) : '' })}
          sub={x.reason} value={day(x.approved_at)} />)}</Group> : <Empty>{t('还没有特批。')}</Empty>)
        : rows.length ? <Group>{rows.map((x) => <NavRow key={x.id} title={x.title} sub={[x.kind_label, x.proposer_name ?? t('正则'), day(x.created_at)].join(' · ')} value={seg === 'todo' ? undefined : wait(x)} onClick={() => setOpen(x.id)} />)}</Group>
          : <Empty>{seg === 'todo' ? t('没有待决定的事项。') : seg === 'done' ? t('还没有办结的事项。') : t('你还没有提交过要中心负责人决定的事项。')}</Empty>}
    {cur && <DetailSheet title={cur.title} onClose={() => { setOpen(''); if (isId(arg)) go('/decide'); }} acts={acts(cur)}
      facts={[[t('类别'), cur.kind_label], [t('提交人'), cur.proposer_name ?? t('正则')], [t('提交日期'), day(cur.created_at)], [t('状态'), wait(cur)],
        [t('决定'), cur.decided_at ? [cur.decided_by_name, day(cur.decided_at)].filter(Boolean).join(' · ') : ''], [t('说明'), cur.note], [t('材料'), cur.body]]} />}
    {open && !cur && <Empty>{t('这一项不存在，或不是你提交的。')}</Empty>}
    {sheet && <DetailSheet title={sheet === 'propose' ? t('提议') : t('特批')} facts={[]} acts={sheet === 'propose' ? proposeActs : specialActs} onClose={() => setSheet(null)} />}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办')); setOpen(''); reload(); }} />
  </ListPage>;
}
