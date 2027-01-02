// 决定：原来要联席会议表决的事项，提交后都在这里由中心负责人同意或退回（0713）；同意即生效，退回须写理由。
// 电脑上分栏：左边是列表，右边直接是这一件；手机上先是列表，点一件进入一页。填写和确认才弹窗。
// 地址：/decide（待办的一栏）、/decide/<编号>（一件，编号也可以是所指的对象）、/decide/done|mine|check|special|history[/<编号>]。
// 退组先谈一次 1v1、登记后才有「同意」；预算调整先由财务核对经费来源（「待核对」一栏），通过后才到中心负责人（0715）。
// 中心负责人看全部；财务看预算调整；其他人看自己提交的。以前的决议和中心负责人特批的记录，人人可读
import { byAge, byBlock, BLOCKS, blockOf } from './blocks';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { rpc, useViews, type Me, type UnitApply } from '../../api';
import { can, day, today } from '../../base';
import { go } from '../../bridge';
import { MotionPage, catLabel, motionNo, motionStatus, type Motion } from '../../motion';
import { yearHref } from '../../nav';
import { useIsMobile } from '@/hooks/use-mobile';
import { useToolbar } from '@/app/Toolbar';
import { bjAt } from '../../mainTask';
import { t } from '../../i18n';
import { materialOf } from './material';
import { fillJoin, joinFields, termFields } from '../people/joinPlan';
import { FileLinks } from '../../unitFiles';
import { ArrDecideFacts, arrMoveAct } from '../outcome/ArrPane';
import { type ArrReg } from '../outcome/arrText';
import { BlockedButtons, blocked, useReminds } from '../outcome/Remind';
import { type Act, ActHost, Button, Empty, type Fact, Facts, Loading, type MenuAct, MenuButton, notify, type PageInfo, PageScope, PageSegs, PaneHead, type PaneItem, type PaneSection, SectionHead, SplitView } from '../kit';

export interface Decision { id: string; seq: number; kind: string; kind_label: string; ref_id: string; ref_year: number | null; title: string; body: string; proposer_name: string | null; mine: boolean;
  status: 'open' | 'approved' | 'returned' | 'withdrawn'; note: string | null; decided_by_name: string | null; decided_at: string | null; created_at: string;
  from_motion: string | null; from_motion_seq: number | null; ready: boolean; can_decide: boolean; ref_link: string | null;
  needs_talk: boolean; talk_on: string | null; talk_note: string | null; talk_waived: string | null; can_check: boolean; fund_check: { by: string | null; at: string; source: string; note: string | null; self: boolean } | null }
interface Special { id: string; seq: number; kind: 'tier' | 'biweekly'; project_code: string; project_name: string; owner_name: string | null; year: number | null; period: string | null;
  tier_name: string | null; tier_amount: string | null; reason: string; approved_by_name: string | null; approved_at: string }
type Seg = 'check' | 'todo' | 'done' | 'mine' | 'special' | 'history';
const ST: Record<Decision['status'], string> = { open: t('待决定'), approved: t('已同意'), returned: t('已退回'), withdrawn: t('已撤下') };
// 材料之外还有内容的页面；退组、立项的材料已经在右边，不再给链接
const LINK: Record<string, string> = { project_end: t('看研究单元或课题'), period_report: t('看课题'), fixed_change: t('看课题'), card_settle: t('看经费卡'), arr_register: t('看研究单元'), admission: t('看加入申请'), term_review: t('看考核记录'), assist_removal: t('看轮转记录') };
const SEGS: Seg[] = ['check', 'todo', 'done', 'mine', 'special', 'history'];

// 同意之后会怎样，一句话，写在确认框里
export const effectOf = (d: { kind?: string; title: string; needs_talk?: boolean }): string => {
  const leaves = t('离开日期已到的当场办理：状态改为已离开，账号停用，移出研究单元，并通知本人；日期在以后的，到日子自动办理。');
  switch (d.kind) {
    case 'unit': return t('同意即成立这个研究单元，申请里的名单一起生效，并通知申请人。');
    case 'tier': return t('同意即按申请的档次定档，并通知课题负责人。');
    case 'fixed_change': return / 新增预算行：/.test(d.title) ? t('同意即新增这一行，由财务岗放到项目·科目上以后可以支出。') : t('同意即调整核定数；调增部分另行下达，调减部分超额下达的自动收回。');
    case 'card_settle': return t('同意即结清：各科目的预算、决算和结余固定，这张卡不能再支出。条件会再查一遍，没满足的不能结清。');
    case 'arr_register': return t('同意即占用作者这一轮的名额，之后按这个会的步骤往下办。超过名额或不合会议规定的，不能通过。');
    case 'period_report': return t('同意即记为这一期的复盘结论。');
    case 'project_end': return /^(终止|结项)课题/.test(d.title) ? t('同意即停用课题和下属研究单元；预算行和经费卡由财务收尾。') : t('同意即停用研究单元；成员可以由中心负责人安排到其他研究单元。');
    case 'admission': return t('同意即录用：自动建立人员档案，状态是待入职，入职清单同时开始，并通知推荐人和经办人。');
    case 'term_review': return d.needs_talk ? leaves : t('同意即按这个结论办结考核。');
    case 'removal': return leaves;
    case 'trial_appeal': return t('同意即恢复成员资格，回到原来的名单，并通知本人。');
    case 'assist_removal': return t('同意即移出助理岗名单，不再参加议题轮转。');
    case 'post_removal': return t('同意即免去这个岗位。');
    default: return t('同意后立即生效。');
  }
};
// 录用：同意时可以一并填编内非编、是不是访问、来了以后怎么参加；空着的不改送审时已填的
const hiring = (d: { kind?: string; ref_id?: string }) => d.kind === 'admission' && !!d.ref_id;
// 同意、退回：首页的待办和这一页共用
export const decideActs = (d: { id: string; title: string; kind?: string; needs_talk?: boolean; ref_id?: string }): Act[] => [
  { title: t('同意：{0}', { 0: d.title }), submitLabel: t('同意'), hint: hiring(d) ? `${effectOf(d)}${t('送审时填过的可以空着。')}` : effectOf(d), fields: [{ name: 'note', label: t('说明'), type: 'area', required: false }, ...(hiring(d) ? [...termFields(), ...joinFields()] : [])],
    run: async (v) => { if (hiring(d)) await fillJoin(d.ref_id!, Object.fromEntries(Object.entries(v).filter(([, x]) => x))); return rpc('decide_center', { id: d.id, accept: true, note: v.note || null }); } },
  { title: t('退回：{0}', { 0: d.title }), submitLabel: t('退回'), fields: [{ name: 'note', label: t('理由（提交人看得到）'), type: 'area' }], run: (v) => rpc('decide_center', { id: d.id, accept: false, note: v.note }) }];

const talkAct = (d: Decision): Act => ({ title: t('登记 1v1'), submitLabel: t('登记'), hint: t('退组前和本人谈一次。纪要只有你和本人看得到。'),
  fields: [{ name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'note', label: t('纪要'), type: 'area', required: false }],
  run: (v) => rpc('log_center_talk', { id: d.id, on: v.on, note: v.note || null }) });
// 不谈 1v1：写明理由，当场同意（0812）
const waiveAct = (d: Decision): Act => ({ title: t('不谈 1v1，直接同意：{0}', { 0: d.title }), submitLabel: t('同意'), danger: true, hint: effectOf(d),
  fields: [{ name: 'note', label: t('不谈的理由（本人和提出人看得到）'), type: 'area' }], run: (v) => rpc('decide_without_talk', { id: d.id, note: v.note }) });

// 研究单元申请的附件（0787）
function UnitDecideFiles({ id }: { id: string }) {
  const files = useViews<{ u: UnitApply[] }>({ u: ['unit_apply', { id }] }).data?.u[0]?.files;
  return files?.length ? <Facts className="mt-4" rows={[[t('附件'), <FileLinks files={files} />]]} /> : null;
}

// 列表按研究、财务、人事分组，组里先来的在前；办完跳到下一件也照这个次序
const rank = (x: { kind: string }) => BLOCKS.findIndex(([k]) => k === blockOf(x.kind)), inOrder = (a: Decision, b: Decision) => rank(a) - rank(b) || byAge(a, b);

export function NativeDecide({ me, arg }: { me: Me; arg: string }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ d: Decision[]; ms: Motion[]; sp: Special[]; fc: { id: string; project_id: string; amount_from: string; amount_to: string }[]; info: { am_voter: boolean }[]; targets: { id: string; code: string; name: string; layer: string; owner_name: string | null }[];
    persons: { id: string; name: string; rank_label: string }[]; st: { id: string; code: string; name: string; layer: string }[]; tiers: { id: string; year: number; name: string; amount: string; slots: number }[]; cards: { id: string; card_no: string; name: string; status: string }[]; funds: { id: string; name: string; status: string }[] }>({
    d: ['center_decision'], ms: ['council_motion'], sp: ['special_approval'], fc: ['fixed_change'], info: ['council_info'], targets: ['council_targets'], persons: ['council_people'], st: ['special_targets'], tiers: ['budget_tier'], cards: ['card_pick'], funds: ['fund_project'] });
  const regs = useViews<{ r: ArrReg[] }>({ r: ['arr_registration'] }).data?.r, reminds = useReminds();
  const mobile = useIsMobile();
  const [act, setAct] = useState<{ a: Act; next?: boolean; stay?: boolean } | null>(null);   // next：办完这一件，选中下一件
  const [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [arg]);
  const [a0 = '', a1 = ''] = arg.split('/');
  const named = SEGS.find((x) => x === a0), id = named ? a1 : a0;
  const d = data?.d ?? [], late = (a: Decision, b: Decision) => (b.decided_at ?? b.created_at).localeCompare(a.decided_at ?? a.created_at);
  const todo = d.filter((x) => x.can_decide && x.status === 'open').sort(inOrder), checks = d.filter((x) => x.can_check).sort(inOrder);
  const checker = !director && can(me, 'budget.compile'), base: Seg = director ? 'todo' : checker ? 'check' : 'mine';
  // 地址里的编号可以是这一项，也可以是所指的对象（加入申请、学期考核）
  const at = id && named !== 'special' && named !== 'history' ? d.find((x) => x.id === id) ?? d.filter((x) => x.ref_id === id).sort((a, b) => b.seq - a.seq)[0] : undefined;
  const seg: Seg = named ?? (!at ? base : director ? (at.can_check ? 'check' : at.status === 'open' ? 'todo' : 'done') : at.mine && !at.can_check ? 'mine' : checker ? 'check' : 'mine');
  const past = (data?.ms ?? []).filter((m) => m.mtype === 'main' || m.mtype === 'inquiry').sort((a, b) => b.seq - a.seq), specials = [...(data?.sp ?? [])].sort((a, b) => b.seq - a.seq);
  const mine = d.filter((x) => x.mine).sort(late), done = d.filter((x) => x.status !== 'open').sort(late), later = d.filter((x) => x.status === 'open' && !x.can_decide && !x.can_check).sort(byAge), checked = d.filter((x) => x.kind === 'fixed_change' && !x.can_check && !x.mine && (!!x.fund_check || x.status !== 'open')).sort(late);
  // 电脑上不带编号的地址显示这一栏的第一件；手机上停在列表
  const first = <T,>(xs: T[]) => (id || mobile ? undefined : xs[0]);
  const cur = at ?? (seg === 'todo' ? first([...todo, ...later]) : seg === 'check' ? first([...checks, ...checked]) : seg === 'done' ? first(done) : seg === 'mine' ? first(mine) : undefined);
  const sp = seg === 'special' ? specials.find((x) => x.id === id) ?? first(specials) : undefined;
  const mo = seg === 'history' ? (data?.ms ?? []).find((x) => x.id === id) ?? first(past) : undefined;
  const atList = mobile && !id, listHref = `#/decide${seg === base ? '' : `/${seg}`}`, voter = director || !!data?.info[0]?.am_voter;
  const wait = (x: Decision) => (x.status !== 'open' ? ST[x.status] : x.ready ? (x.needs_talk && director && !x.talk_on ? t('待 1v1') : ST.open) : x.kind === 'fixed_change' ? t('等财务核对') : ST.open);

  // 财务核对：写明经费来源，通过后才到中心负责人
  const sources: [string, string][] = [...(data?.cards ?? []).filter((c) => c.status === 'active').map((c): [string, string] => { const s = t('经费卡 {0}', { 0: `${c.card_no} ${c.name}` }); return [s, s]; }),
    ...(data?.funds ?? []).filter((f) => f.status === 'active').map((f): [string, string] => { const s = t('项目 {0}', { 0: f.name }); return [s, s]; })];
  const checkActs = (x: Decision): Act[] => [
    { title: t('核对通过：{0}', { 0: x.title }), submitLabel: t('核对通过'), hint: t('写明这笔钱从哪里出，通过后送中心负责人决定。'),
      fields: [sources.length ? { name: 's', label: t('经费来源'), options: sources } : { name: 's', label: t('经费来源（经费卡或项目）') }, { name: 'n', label: t('说明'), type: 'area', required: false }],
      run: (v) => rpc('check_fixed_change', { id: x.ref_id, ok: true, source: v.s, note: v.n || null }) },
    { title: t('退回：{0}', { 0: x.title }), submitLabel: t('退回'), fields: [{ name: 'n', label: t('理由（提交人看得到）'), type: 'area' }], run: (v) => rpc('check_fixed_change', { id: x.ref_id, ok: false, source: null, note: v.n }) }];
  // 这一件能办的：一个主操作、一个退回，放在工具栏里，滚动时一直看得到。没谈 1v1 的退组，主操作是登记
  const pair = !cur ? undefined : cur.can_check ? checkActs(cur) : cur.can_decide && cur.status === 'open' ? [cur.needs_talk && !cur.talk_on ? talkAct(cur) : decideActs(cur)[0], decideActs(cur)[1]] : undefined;
  const reg = cur?.kind === 'arr_register' && cur.can_decide && cur.status === 'open' ? regs?.find((r) => r.id === cur.ref_id) : undefined, stuck = blocked(reg);   // 不能通过的投稿申请：主操作换成私信提醒
  const talk = !!cur && !cur.can_check && cur.needs_talk && !cur.talk_on;
  const buttons = pair && <div className="flex items-center gap-2">
    {talk && mobile ? <MenuButton label={t('不登记')} acts={[{ label: t('不谈直接同意'), onClick: () => setAct({ a: waiveAct(cur!), next: true }) }, { label: t('退回'), onClick: () => setAct({ a: pair[1], next: true }) }]} /> : cur?.kind === 'arr_register' && mobile ? <MenuButton label={t('不通过')} acts={[{ label: t('换会'), onClick: () => setAct({ a: arrMoveAct(cur!.ref_id, cur!.title), next: true }) }, { label: t('退回'), onClick: () => setAct({ a: pair[1], next: true }) }]} /> : <><Button className="glass" onClick={() => setAct({ a: pair[1], next: true })}>{t('退回')}</Button>
    {talk && <Button className="glass" onClick={() => setAct({ a: waiveAct(cur!), next: true })}>{t('不谈直接同意')}</Button>}
    {cur?.kind === 'arr_register' && <Button className="glass" onClick={() => setAct({ a: arrMoveAct(cur.ref_id, cur.title), next: true })}>{t('换会')}</Button>}</>}
    {stuck ? <BlockedButtons r={reg!} m={reminds.find((m) => m.reg_id === reg!.id)} glass only={mobile ? 'remind' : undefined} onAct={(a) => setAct({ a, stay: true })} /> : <Button main onClick={() => setAct({ a: pair[0], next: !talk })}>{talk ? pair[0].title : pair[0].submitLabel}</Button>}</div>;
  const form = (a: Act) => setAct({ a });
  const specialActs = (): MenuAct[] => {
  if (!data) return [];
  const topics = data.st.filter((x) => x.layer === 'big').sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}`]);
  const reason = { name: 'r', label: t('理由（记录全中心可见）'), type: 'area' as const };
  return [
    { label: t('特批课题档次'), onClick: () => form({ title: t('特批课题档次'), submitLabel: t('特批'), hint: t('直接定当年档次，占该档次的名额；年度预算已下达的，同时下达课题当年额度。'),
      fields: [{ name: 'p', label: t('课题'), options: topics }, { name: 't', label: t('档次'), options: [...data.tiers].sort((a, b) => b.year - a.year || Number(a.amount) - Number(b.amount)).map((x): [string, string] => [x.id, t('{year} 年度 {name}，{0} 元，{slots} 个名额', { year: x.year, name: x.name, 0: Number(x.amount).toLocaleString('zh-CN'), slots: x.slots })]) }, reason],
      run: (v) => rpc('special_tier', { project: v.p, year: data.tiers.find((x) => x.id === v.t)?.year, tier: v.t, reason: v.r }) }) }];
  };
  // 办完跳到下一件、从首页直接打开的：选中的一行滚到列表中间（只滚列表，不动整页）
  useEffect(() => {
    const a = cur && !mobile ? document.querySelector<HTMLElement>(`nav a[aria-current="page"][href$="${cur.id}"]`) : null, box = a?.closest('nav');
    if (!a || !box) return;
    const r = a.getBoundingClientRect(), b = box.getBoundingClientRect(), end = Math.min(b.bottom, window.innerHeight);
    if (r.top < b.top || r.bottom > end) box.scrollTop += r.top - b.top - (end - b.top - r.height) / 2;
  }, [cur?.id, mobile, !!data]);   // eslint-disable-line react-hooks/exhaustive-deps
  const inside = mobile && !atList;
  useToolbar({ title: inside ? page?.title : undefined, back: inside ? { label: t('决定'), href: listHref } : undefined,
    status: !data ? undefined : inside ? (cur ? [cur.kind_label, wait(cur)].join(' · ') : sp ? t('特批') : t('历史决议')) : director ? (todo.length ? t('{0} 项待决定', { 0: todo.length }) : t('没有待决定的事项')) : checks.length ? t('{0} 项待核对', { 0: checks.length }) : undefined,
    primary: buttons ?? (seg === 'special' && director && data && !inside ? <MenuButton main label={t('特批')} acts={specialActs()} /> : undefined) },
  [data, arg, mobile, atList, page?.title, cur?.id, cur?.talk_on, stuck, reminds]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} rows={5} />;

  const proposeActs: MenuAct[] = [
    { label: t('终止或结项'), onClick: () => form({ title: t('提议终止或结项'), submitLabel: t('提交'), hint: t('由中心负责人决定。研究单元同意即停用；课题连同下属研究单元停用，预算行和经费卡由财务收尾。'),
      fields: [{ name: 'p', label: t('研究单元或课题'), options: [...data.targets].sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.owner_name ? t('（{0}）', { 0: x.owner_name }) : ''}`]) },
        { name: 'k', label: t('类别'), options: [['close', t('结项：工作完成')], ['end', t('终止：不再继续')]] }, { name: 'r', label: t('理由'), type: 'area' }],
      run: (v) => rpc('propose_project_end', { project: v.p, kind: v.k, reason: v.r }) }) },
    { label: t('建议退组'), onClick: () => form({ title: t('建议退组'), submitLabel: t('提交'), danger: true, hint: t('由中心负责人决定。中心负责人先和本人谈一次 1v1，不谈的写明理由；同意即办理离开。'),
      fields: [{ name: 'p', label: t('成员'), options: [...data.persons].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, t('{name}（{rank_label}）', { name: x.name, rank_label: x.rank_label })]) }, { name: 'r', label: t('依据'), type: 'area' }],
      run: (v) => rpc('propose_removal', { person: v.p, reason: v.r }) }) }];

  const active = seg === 'check' ? checks : todo;
  // 办完一件，选中下一件；地址换掉，不在返回里留下已办的
  const after = () => {
    if (!act?.stay) notify.ok(t('已办'));
    if (act?.next && cur) { const k = active.findIndex((x) => x.id === cur.id), rest = active.filter((x) => x.id !== cur.id), n = rest[Math.min(Math.max(k, 0), rest.length - 1)]; go(n ? `/decide/${n.id}` : listHref.slice(1), true); }
    reload();
  };
  const count = (s: string, xs: unknown[]) => (xs.length ? `${s} ${xs.length}` : s);
  const segs: [Seg, string][] = [...(checker || checks.length || named === 'check' ? [['check', count(t('待核对'), checks)]] as [Seg, string][] : []), ...(director ? [['todo', count(t('等你'), todo)], ['done', t('已办')]] as [Seg, string][] : [['mine', t('我提交的')]] as [Seg, string][]),
    ...(director || specials.length ? [['special', t('特批')]] as [Seg, string][] : []), ['history', t('历史决议')]];
  const own = (x: Decision): string => { const s: Seg = director ? (x.can_check ? 'check' : x.status === 'open' ? 'todo' : 'done') : x.mine && !x.can_check ? 'mine' : checker ? 'check' : 'mine'; return s === seg ? `#/decide/${x.id}` : `#/decide/${seg}/${x.id}`; };
  const line = (x: Decision): PaneItem => ({ key: x.id, label: x.title, href: own(x), sub: [x.kind_label, x.proposer_name ?? t('正则'), day(x.created_at), x.status !== 'open' || !(x.can_check || x.can_decide) || (x.needs_talk && !x.talk_on) ? wait(x) : ''].filter(Boolean).join(' · ') });
  const spTitle = (x: Special) => (x.kind === 'tier' ? t('{0}：{1} 年度「{2}」', { 0: x.project_name, 1: x.year ?? '', 2: x.tier_name ?? '' }) : t('{0}：{1} 一期双周表', { 0: x.project_name, 1: x.period ? day(x.period) : '' }));
  const n = (xs: unknown[]) => (xs.length ? t('{0} 项', { 0: xs.length }) : undefined);
  const propose = voter && (seg === 'todo' || seg === 'mine' || seg === 'check') ? <MenuButton label={t('提议')} acts={proposeActs} /> : undefined;
  // 按哪一块分组；「提议」放在第一组上
  const grouped = (xs: Decision[], none: string): PaneSection[] => (xs.length ? byBlock(xs).map((g, i) => ({ label: g.label, note: n(g.items), action: i ? undefined : propose, items: g.items.map(line), empty: '' })) : [{ label: t('等你'), action: propose, items: [], empty: none }]);
  const sections: PaneSection[] = seg === 'todo' ? [...grouped(todo, t('没有待决定的事项。')), ...(later.length ? [{ label: t('还没到你这里'), note: n(later), items: later.map(line), empty: '' }] : [])]
    : seg === 'check' ? [...grouped(checks, t('没有待核对的预算调整。')), ...(checked.length ? [{ label: t('已核对'), note: n(checked), items: checked.map(line), empty: '' }] : [])]
      : seg === 'done' ? [{ label: t('已办结'), note: n(done), items: done.map(line), empty: t('还没有办结的事项。') }]
        : seg === 'mine' ? [{ label: t('我提交的'), note: n(mine), action: propose, items: mine.map(line), empty: t('你还没有提交过要中心负责人决定的事项。') }]
          : seg === 'special' ? [{ label: t('特批'), note: n(specials), items: specials.map((x) => ({ key: x.id, label: spTitle(x), href: `#/decide/special/${x.id}`, sub: [x.kind === 'tier' ? t('课题档次') : t('双周表登记'), day(x.approved_at)].join(' · ') })), empty: t('还没有特批。') }]
            : [{ label: t('历史决议'), note: n(past), items: past.map((m) => ({ key: m.id, label: m.title, href: `#/decide/history/${m.id}`, sub: [motionNo(m), catLabel(m), motionStatus(m), day(m.created_at)].join(' · ') })), empty: t('没有以前的决议。') }];

  const back = mobile ? { label: t('决定'), href: listHref } : undefined;
  const money = (v: string | number) => t('{0} 元', { 0: Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2 }) });
  const to = (href: string, text: string): ReactNode => <a className="underline underline-offset-2 hover:text-brand" href={href.startsWith('#') ? href : `#${href}`}>{text}</a>;
  const facts = (x: Decision): Fact[] => {
    const f = x.kind === 'fixed_change' ? data.fc.find((y) => y.id === x.ref_id) : undefined, diff = f ? Number(f.amount_to) - Number(f.amount_from) : 0, even = Math.abs(diff) < 0.005, c = x.fund_check;
    return [[t('类别'), x.kind_label], [t('提交人'), x.proposer_name ?? t('正则')], [t('提交日期'), day(x.created_at)], [t('状态'), wait(x)],
      [t('原核定数'), f && money(f.amount_from)], [t('新核定数'), f && money(f.amount_to)], [t('差额'), f && (even ? t('合计不变，只换季度') : diff > 0 ? t('增加 {0}', { 0: money(diff) }) : t('减少 {0}', { 0: money(-diff) }))],
      [t('经费来源'), c ? c.source : f && x.status === 'open' && t('财务还没有核对')], [t('核对'), c && [c.self ? t('{0}（本人提交，中心只有一位财务）', { 0: c.by ?? '' }) : c.by, bjAt(c.at)].join(' · ')], [t('核对说明'), c?.note],
      [t('1v1'), x.needs_talk && director && (x.talk_on ? t('{0} 已谈', { 0: day(x.talk_on) }) : x.status === 'open' ? t('还没有谈。登记后再同意，或写明理由直接同意') : x.talk_waived && t('没有谈，理由见说明'))], [t('纪要'), x.talk_note],
      [t('决定'), x.decided_at && [x.decided_by_name, day(x.decided_at)].filter(Boolean).join(' · ')], [t('说明'), x.note],
      // 对应的页面：只列右边没有的内容
      [t('相关页面'), x.kind === 'tier' && x.can_decide ? to(yearHref(x.ref_year, '03'), t('改定其他档次'))
        : x.kind === 'unit' && x.mine && x.status === 'returned' && !data.d.some((y) => y.kind === 'unit' && y.ref_id === x.ref_id && y.seq > x.seq) && x.ref_link ? to(x.ref_link, t('改好重新提交')) : x.ref_link && LINK[x.kind] && to(x.ref_link, LINK[x.kind])],
      [t('原议题'), x.from_motion && to(`#/decide/history/${x.from_motion}`, t('第 {0} 号', { 0: x.from_motion_seq ?? '' }))]];
  };
  // 电脑上空的一栏，话写在右边；手机上没有右边，写在列表里
  const empty = sections[0].empty; if (!mobile) sections[0].empty = '';
  const none = id ? t('这一项不存在，或不是你提交的。') : empty;
  return <PageScope value={setPage}>
    {!inside && <div className="pt-4"><PageSegs value={seg} onChange={(v) => go(v === base ? '/decide' : `/decide/${v}`)} options={segs} label={t('决定')} /></div>}
    {/* 左栏上面多一排分段，高度让出来，最后一行才滚得进来 */}
    <div style={{ '--split-above': '4rem' } as CSSProperties}>
    <SplitView items={[]} sections={sections} value={atList ? null : cur?.id ?? sp?.id ?? mo?.id ?? ''} label={t('决定')}>
      {cur ? <>
        <PaneHead title={cur.title} back={back} /><Facts rows={facts(cur)} />{cur.kind === 'arr_register' && <ArrDecideFacts id={cur.ref_id} pass={stuck && mobile} />}{cur.kind === 'unit' && <UnitDecideFiles id={cur.ref_id} />}
        <SectionHead>{t('材料')}</SectionHead><p className="rounded-xl bg-card px-4 py-4 text-body leading-relaxed break-words whitespace-pre-wrap ring-1 ring-sep">{materialOf(cur)}</p>
      </> : sp ? <>
        <PaneHead title={spTitle(sp)} back={back} />
        <Facts rows={[[t('类别'), sp.kind === 'tier' ? t('课题档次') : t('双周表登记')], [sp.kind === 'tier' ? t('课题') : t('研究单元'), `${sp.project_code} ${sp.project_name}`], [t('负责人'), sp.owner_name], [t('年度'), sp.year], [t('档次'), sp.tier_name && [sp.tier_name, sp.tier_amount && money(sp.tier_amount)].filter(Boolean).join(' · ')],
          [t('期'), sp.period && t('{0} 起', { 0: day(sp.period) })], [t('特批人'), sp.approved_by_name], [t('日期'), day(sp.approved_at)], [t('理由'), sp.reason]]} />
      </> : mo ? <><PaneHead title={mo.title} back={back} /><MotionPage id={mo.id} me={me} inline /></>
        : <Empty action={id ? <Button href={listHref}>{t('回到列表')}</Button> : seg === 'history' ? undefined : <Button href={seg === 'done' ? '#/decide' : '#/decide/history'}>{seg === 'done' ? t('看待决定的') : t('看历史决议')}</Button>}>{none}</Empty>}
    </SplitView></div>
    <ActHost act={act?.a ?? null} onClose={() => setAct(null)} onDone={after} />
  </PageScope>;
}
